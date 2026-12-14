/**
 * `host-desktop` — the **editor's** Electron main process (15.1; ADR 0013 decisions 1 to 3). It is its own application,
 * with its own name and data directory, and shares no code with the player.
 *
 * It serves the bundled editor and isolated player pages over separate `app://` origins (never `loadFile`, no service
 * worker). It alone holds file authority: one project folder, chosen by the user through the picker or `--project`
 * argument. The editor page can ask for files inside it through the preload's named calls and can never name a folder.
 *
 * `guardrail-exception: G6 ADR-0013` — the Electron binary embeds a Chromium inventory with two licences our gate blocks;
 * the exception and its inventory check are recorded once for both applications in ADR 0013.
 */

import { app, BrowserWindow, dialog, ipcMain, protocol, shell, type IpcMainInvokeEvent, type WebContents } from "electron";

import { createHash, randomUUID } from "node:crypto";
import { existsSync, lstatSync, readFileSync } from "node:fs";
import { basename, dirname, extname, join, resolve } from "node:path";

import { readGameMain } from "@tk-reawakened/editor-model";

import { platformError, platformOk, type PlatformResult, type ProjectHandle } from "@tk-reawakened/platform-services";

import { ActivationArbiter } from "./activation-arbiter.ts";
import { ProjectEntryValidation } from "./project-entry-validation.ts";
import {
  CHANNELS,
  type FsValue,
  type ProjectAssociationGuidance,
  type ProjectEntryCandidate,
  type ProjectEntryNotice,
  type ProjectFileChange,
} from "./ipc.ts";
import { appImageHasAssociationEntry, gameFilesFromArguments, nativePathFromLaunchTarget, projectAssociationGuidance, projectMainLocation } from "./project-entry.ts";
import { createProjectFiles, type ProjectFiles } from "./project-files.ts";
import { projectRootIdentity, readRecentProjects, recentProjectSummaries, recordRecentProject, type RecentProjectRecord } from "./recent-projects.ts";
import { installNativeMenu, type AttachNativeMenu } from "./native-menu-install.ts";
import { watchProject, type ProjectWatch } from "./project-watch.ts";
import {
  EDITOR_DOCUMENT_URL,
  PLAYER_SECURITY_HEADERS,
  SECURITY_HEADERS,
  appAssetPath,
  isAllowedAboutLink,
  isAllowedPermission,
  isEditorDocumentUrl,
  validateFsRequest,
  validateProjectRequest,
} from "./security.ts";

protocol.registerSchemesAsPrivileged([
  { scheme: "app", privileges: { standard: true, secure: true, supportFetchAPI: true, corsEnabled: true } },
]);

function argument(name: string): string | null {
  const at = process.argv.indexOf(name);
  return at >= 0 ? process.argv[at + 1] ?? null : null;
}

app.setName("TK Reawakened Editor");
const userData = argument("--user-data-dir");
if (userData !== null) app.setPath("userData", resolve(userData));
const ownsInstanceLock = app.requestSingleInstanceLock();

const TYPES: Readonly<Record<string, string>> = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".png": "image/png",
  ".ttf": "font/ttf",
};

/** The active project alone may write. Staged projects are read-only until the user commits the switch. */
let current: { readonly handle: ProjectHandle; readonly files: ProjectFiles; readonly mainPath: string } | null = null;

interface StagedProject {
  readonly candidate: ProjectEntryCandidate;
  readonly files: ProjectFiles;
  readonly ownerWindowId: number;
  readonly sourcePathKey: string | null;
  /** Absent on a filesystem that cannot provide a stable identity; the folder still opens, it just cannot be a recent. */
  readonly rootIdentity: string | null;
  readonly validation: ProjectEntryValidation;
}

const staged = new Map<string, StagedProject>();
const stagedFilesByProjectId = new Map<string, ProjectFiles>();
const sourceCandidateByPath = new Map<string, string>();
const sourcePathsInFlight = new Map<string, number>();
let mainWindow: BrowserWindow | null = null;
let windowReady = false;
const activationArbiter = new ActivationArbiter();
const queuedEntryNotices: { readonly ownerWindowId: number; readonly notice: ProjectEntryNotice }[] = [];
const queuedOpenPaths: string[] = [];

/** The window's one watch. Each adapter holds a lease, so retiring one cannot stop a replacement's watch. */
let watching: {
  readonly projectId: string;
  readonly ownerWindowId: number;
  readonly leases: Set<string>;
  readonly started: Promise<ProjectWatch>;
} | null = null;

function isCurrentEditorWindow(ownerWindowId: number): boolean {
  return mainWindow !== null && !mainWindow.isDestroyed() && mainWindow.webContents.id === ownerWindowId;
}

function stopWatching(): void {
  const ended = watching;
  watching = null;
  ended?.leases.clear();
  ended?.started.then((watch) => watch.dispose(), () => undefined);
}

async function startWatching(sender: WebContents, projectId: string, root: string): Promise<PlatformResult<string>> {
  const ownerWindowId = sender.id;
  if (!isCurrentEditorWindow(ownerWindowId)) return platformError("unavailable", "The project window is no longer available.");
  if (watching?.projectId !== projectId || watching.ownerWindowId !== ownerWindowId) stopWatching();
  if (watching === null) {
    const mine = {
      projectId,
      ownerWindowId,
      leases: new Set<string>(),
      started: watchProject(root, (change) => {
        // A watch that was replaced may still have a report in flight.
        if (watching !== mine || sender.isDestroyed() || !isCurrentEditorWindow(ownerWindowId)) return;
        sender.send(CHANNELS.fileChange, { projectId, change } satisfies ProjectFileChange);
      }),
    };
    watching = mine;
  }
  const asked = watching;
  const watchId = randomUUID();
  asked.leases.add(watchId);
  try {
    await asked.started;
    if (watching !== asked || !asked.leases.has(watchId) || !isCurrentEditorWindow(ownerWindowId)) {
      if (watching === asked) {
        asked.leases.delete(watchId);
        if (asked.leases.size === 0) stopWatching();
      }
      return platformError("unavailable", "The project window closed before watching began.");
    }
    return platformOk(watchId);
  } catch {
    if (watching === asked) {
      watching = null;
      asked.leases.clear();
    }
    return platformError("unavailable", "The system could not watch the project folder; changes are found when you save.");
  }
}

/** The system's save window, held to the project folder. */
async function pickSavePath(window: BrowserWindow, files: ProjectFiles, suggested: string): Promise<PlatformResult<string | null>> {
  // Start in the suggested folder when it is there, and in the nearest folder above it when it is not yet.
  const target = join(files.root, ...suggested.split("/"));
  let folder = dirname(target);
  while (folder !== files.root && !existsSync(folder)) folder = dirname(folder);
  const picked = await dialog.showSaveDialog(window, {
    title: "Save in the project",
    defaultPath: join(folder, basename(target)),
    properties: ["createDirectory", "showOverwriteConfirmation"],
  });
  if (picked.canceled || picked.filePath === "") return platformOk(null);
  const path = await files.relative(picked.filePath);
  if (path !== null) return platformOk(path);
  await dialog.showMessageBox(window, {
    type: "error",
    message: "Choose a place inside the project folder.",
    detail: "Nothing was saved. The editor writes only inside the open project and does not follow links.",
  });
  return platformOk(null);
}

function projectIdForRoot(root: string): string {
  return `desktop:${createHash("sha256").update(root).digest("hex").slice(0, 32)}`;
}

async function stageRecentProject(
  record: RecentProjectRecord,
  ownerWindowId: number,
): Promise<PlatformResult<ProjectEntryCandidate>> {
  if (projectIdForRoot(record.rootPath) !== record.project.id || projectRootIdentity(record.rootPath) !== record.rootIdentity) {
    return platformError("unavailable", "This recent project's folder was replaced or moved. Open the folder again to restore it.");
  }
  const stagedProject = await stageFolder(record.rootPath, record.mainPath, ownerWindowId, null, record.rootIdentity);
  if (stagedProject.ok && stagedProject.value.project.id !== record.project.id) {
    clearStaged(stagedProject.value.candidateId);
    return platformError("unavailable", "This recent project's folder identity changed. Open the folder again to restore it.");
  }
  return stagedProject;
}

async function mainPaths(files: ProjectFiles, requestedMainPath: string | null = null): Promise<PlatformResult<readonly string[]>> {
  if (requestedMainPath !== null) {
    const separator = requestedMainPath.lastIndexOf("/");
    if (separator < 1) return platformError("invalid-path", "The selected main path is not inside a project folder.");
    const folder = requestedMainPath.slice(0, separator);
    const name = requestedMainPath.slice(separator + 1);
    const listed = await files.list(folder);
    if (!listed.ok) return listed;
    return platformOk(listed.value.some((entry) => entry.kind === "file" && entry.name === name) ? [requestedMainPath] : []);
  }

  const pending = [""];
  const found: string[] = [];
  while (pending.length > 0) {
    const folder = pending.pop()!;
    const listed = await files.list(folder);
    if (!listed.ok) return listed;
    for (const entry of listed.value) {
      const path = folder === "" ? entry.name : `${folder}/${entry.name}`;
      if (entry.kind === "directory") pending.push(path);
      else if (entry.kind === "file" && extname(entry.name).toLowerCase() === ".gam"
        && path.split("/").at(-2)?.toLowerCase() === "main") found.push(path);
    }
  }
  return platformOk(found.sort());
}

function sourcePathKey(hostPath: string): string {
  const absolute = resolve(hostPath);
  return process.platform === "win32" ? absolute.toLowerCase() : absolute;
}

function clearStaged(candidateId: string): void {
  const entry = staged.get(candidateId);
  if (entry === undefined) return;
  activationArbiter.invalidateCandidate(candidateId);
  staged.delete(candidateId);
  if (![...staged.values()].some(({ candidate }) => candidate.project.id === entry.candidate.project.id)) {
    stagedFilesByProjectId.delete(entry.candidate.project.id);
  }
  if (entry.sourcePathKey !== null && sourceCandidateByPath.get(entry.sourcePathKey) === candidateId) {
    sourceCandidateByPath.delete(entry.sourcePathKey);
  }
}

function clearWindowState(ownerWindowId: number): void {
  for (const [candidateId, entry] of staged) {
    if (entry.ownerWindowId === ownerWindowId) clearStaged(candidateId);
  }
  for (const [key, owner] of sourcePathsInFlight) {
    if (owner === ownerWindowId) sourcePathsInFlight.delete(key);
  }
  for (let index = queuedEntryNotices.length - 1; index >= 0; index -= 1) {
    const queued = queuedEntryNotices[index]!;
    if (queued.ownerWindowId !== ownerWindowId) continue;
    if (queued.notice.kind === "candidate") clearStaged(queued.notice.candidate.candidateId);
    queuedEntryNotices.splice(index, 1);
  }
  if (watching?.ownerWindowId === ownerWindowId) stopWatching();
}

async function stageFolder(
  folder: string,
  requestedMainPath: string | null,
  ownerWindowId: number,
  sourcePath: string | null = null,
  expectedRootIdentity: string | null = null,
): Promise<PlatformResult<ProjectEntryCandidate>> {
  if (!isCurrentEditorWindow(ownerWindowId)) return platformError("unavailable", "The project window is no longer available.");
  try {
    const details = lstatSync(folder);
    if (details.isSymbolicLink()) return platformError("invalid-path", "The chosen project folder is a link. Choose its actual folder instead.");
    if (!details.isDirectory()) return platformError("not-a-directory", "The chosen project is not a folder.");
    const files = await createProjectFiles(folder);
    const rootIdentity = projectRootIdentity(files.root);
    // Only a recent-project reopen has an identity to compare: a chosen folder opens even where the filesystem cannot
    // report one, and a folder with no identity is simply not remembered for later.
    if (expectedRootIdentity !== null && rootIdentity !== expectedRootIdentity) {
      return platformError("unavailable", "The project folder identity changed while opening. Choose the actual folder again.");
    }
    const listed = await mainPaths(files, requestedMainPath);
    if (!listed.ok) return listed;
    if (!isCurrentEditorWindow(ownerWindowId)) return platformError("unavailable", "The project window is no longer available.");
    if (requestedMainPath !== null && !listed.value.includes(requestedMainPath)) {
      return platformError("invalid-request", "The selected .gam file is not a readable main directly inside this project.");
    }

    const id = projectIdForRoot(files.root);
    const candidate: ProjectEntryCandidate = {
      candidateId: `desktop-entry:${randomUUID()}`,
      project: { id, name: basename(files.root) || "Project" },
      mainPaths: listed.value,
      requestedMainPath,
    };
    const key = sourcePath === null ? null : sourcePathKey(sourcePath);
    staged.set(candidate.candidateId, {
      candidate, files, ownerWindowId, sourcePathKey: key, rootIdentity, validation: new ProjectEntryValidation(),
    });
    stagedFilesByProjectId.set(id, files);
    if (key !== null) sourceCandidateByPath.set(key, candidate.candidateId);
    return platformOk(candidate);
  } catch {
    return platformError("not-found", "The project folder could not be opened.");
  }
}

async function stageNativePath(hostPath: string, ownerWindowId: number): Promise<ProjectEntryNotice | null> {
  if (!isCurrentEditorWindow(ownerWindowId)) return null;
  const nativePath = nativePathFromLaunchTarget(hostPath);
  if (nativePath === null) return { kind: "rejected", message: "That file URL is not a local path." };
  const key = sourcePathKey(nativePath);
  const existingId = sourceCandidateByPath.get(key);
  if (existingId !== undefined) {
    const existing = staged.get(existingId);
    if (existing?.ownerWindowId === ownerWindowId) return null;
    if (existing === undefined) sourceCandidateByPath.delete(key);
    else clearStaged(existingId);
  }
  const inFlightOwner = sourcePathsInFlight.get(key);
  if (inFlightOwner === ownerWindowId) return null;
  if (inFlightOwner !== undefined) {
    if (isCurrentEditorWindow(inFlightOwner)) return null;
    sourcePathsInFlight.delete(key);
  }
  sourcePathsInFlight.set(key, ownerWindowId);
  try {
    const details = lstatSync(nativePath);
    if (details.isSymbolicLink()) return { kind: "rejected", message: "Linked project folders and .gam files cannot be opened. Choose the actual item instead." };
    let folder: string;
    let requestedMainPath: string | null = null;
    if (details.isDirectory()) {
      folder = nativePath;
    } else if (details.isFile()) {
      const location = projectMainLocation(nativePath);
      if (location === null) {
        return { kind: "rejected", message: "A .gam file must be directly inside its project's Main folder. Choose that project folder instead." };
      }
      folder = location.folder;
      requestedMainPath = location.mainPath;
    } else {
      return { kind: "rejected", message: "Choose a project folder or one .gam main file." };
    }
    const result = await stageFolder(folder, requestedMainPath, ownerWindowId, nativePath);
    return result.ok ? { kind: "candidate", candidate: result.value } : { kind: "rejected", message: result.error.message };
  } catch {
    return { kind: "rejected", message: "The dropped or opened item could not be read." };
  } finally {
    if (sourcePathsInFlight.get(key) === ownerWindowId) sourcePathsInFlight.delete(key);
  }
}


function deliverEntryNotice(notice: ProjectEntryNotice, ownerWindowId: number): void {
  if (!isCurrentEditorWindow(ownerWindowId)) {
    if (notice.kind === "candidate") clearStaged(notice.candidate.candidateId);
    return;
  }
  const window = mainWindow!;
  if (!windowReady) {
    queuedEntryNotices.push({ ownerWindowId, notice });
    return;
  }
  window.webContents.send(CHANNELS.projectEntryNotice, notice);
}

function flushEntryNotices(window: BrowserWindow): void {
  windowReady = true;
  for (const queued of queuedEntryNotices.splice(0)) {
    if (window.isDestroyed()) return;
    if (window.webContents.id !== queued.ownerWindowId) {
      if (queued.notice.kind === "candidate") clearStaged(queued.notice.candidate.candidateId);
      continue;
    }
    window.webContents.send(CHANNELS.projectEntryNotice, queued.notice);
  }
}

function rejected(): PlatformResult<never> {
  return platformError("invalid-request", "The project entry request is malformed or no longer available.");
}

function entryFields(value: unknown, fields: readonly string[]): ReadonlyMap<string, unknown> | null {
  if (typeof value !== "object" || value === null || Array.isArray(value)) return null;
  const entries = Object.entries(value);
  if (entries.length !== fields.length || fields.some((field) => !entries.some(([key]) => key === field))) return null;
  return new Map(entries);
}

function validateEntryMain(
  value: unknown,
  fields: readonly string[],
  ownerWindowId: number,
): { readonly entry: StagedProject; readonly candidateId: string; readonly mainPath: string } | null {
  const record = entryFields(value, fields);
  const candidateId = record?.get("candidateId");
  const mainPath = record?.get("mainPath");
  if (typeof candidateId !== "string" || typeof mainPath !== "string") return null;
  const entry = staged.get(candidateId);
  if (entry === undefined || entry.ownerWindowId !== ownerWindowId || !isCurrentEditorWindow(ownerWindowId)
    || !entry.candidate.mainPaths.includes(mainPath)) return null;
  const segments = mainPath.split("/");
  if (segments.length < 2 || segments.some((segment) => segment === "" || segment === "." || segment === "..")
    || segments.at(-2)?.toLowerCase() !== "main" || extname(segments.at(-1) ?? "").toLowerCase() !== ".gam") return null;
  return { entry, candidateId, mainPath };
}

function stagedEntryIsCurrent(candidateId: string, entry: StagedProject, ownerWindowId: number): boolean {
  return staged.get(candidateId) === entry && entry.ownerWindowId === ownerWindowId && isCurrentEditorWindow(ownerWindowId);
}

async function validMainDigest(files: ProjectFiles, mainPath: string): Promise<PlatformResult<string>> {
  const bytes = await files.read(mainPath);
  if (!bytes.ok) return bytes;
  const main = readGameMain(bytes.value, mainPath);
  if (!main.ok) return platformError("invalid-request", "The selected .gam file is not a valid game main.");
  return platformOk(createHash("sha256").update(bytes.value).digest("hex"));
}

function invalidateValidatedActivation(
  candidateId: string,
  entry: StagedProject,
  mainPath: string,
  digest: string,
  verificationGeneration: number,
): void {
  if (!entry.validation.invalidate(mainPath, digest, verificationGeneration)) return;
  activationArbiter.invalidateCandidate(candidateId);
}

function fromEditor(event: IpcMainInvokeEvent): boolean {
  const frame = event.senderFrame;
  // Only the top frame of the editor document itself may call. A child frame gets no Node access and no request here;
  // the policy refuses frames as well, so this is the second lock on the same door.
  const window = BrowserWindow.fromWebContents(event.sender);
  return frame !== null && frame.parent === null && isEditorDocumentUrl(frame.url)
    && window !== null && window === mainWindow && !window.isDestroyed();
}

function refused(): PlatformResult<never> {
  return platformError("permission-denied", "The request did not come from the editor.");
}

async function fsRequest(value: unknown): Promise<PlatformResult<FsValue>> {
  // Bind each operation to one project object before awaiting, so a switch cannot redirect an in-flight request.
  if (typeof value !== "object" || value === null || Array.isArray(value) || !("projectId" in value) || typeof value.projectId !== "string") {
    return platformError("invalid-request", "Malformed file request.");
  }
  const projectId = value.projectId;
  const active = current?.handle.id === projectId;
  const files = active ? current?.files : stagedFilesByProjectId.get(projectId);
  if (files === undefined) return platformError("unavailable", "The document's project is unavailable.");
  const checked = validateFsRequest(value, projectId);
  if (!checked.ok) return platformError(checked.code, checked.message);
  const request = checked.request;
  if (!active && (request.op === "write" || request.op === "createFolder" || request.op === "delete" || request.op === "rename")) {
    return platformError("permission-denied", "A staged project is read-only until it is opened.");
  }
  switch (request.op) {
    case "list": return files.list(request.path);
    case "read": return files.read(request.path);
    case "readBounded": return files.readBounded(request.path, request.maxBytes);
    case "write": return files.write(request.path, request.bytes);
    case "createFolder": return files.createFolder(request.path);
    case "stat": return files.stat(request.path);
    case "delete": return files.delete(request.path);
    case "rename": return files.rename(request.path, request.to);
    default: return platformError("invalid-request", "Malformed file request.");
  }
}

function handle(): void {
  ipcMain.handle(CHANNELS.initialProject, async (event) => {
    if (!fromEditor(event)) return refused();
    if (current !== null) return stageFolder(current.files.root, current.mainPath, event.sender.id);
    const games = gameFilesFromArguments(process.argv);
    if (games.length > 1) return platformError("invalid-request", "Open one .gam file at a time.");
    if (games.length === 1) {
      const path = games[0]!;
      const key = sourcePathKey(path);
      const existing = sourceCandidateByPath.get(key);
      const existingCandidate = existing === undefined ? undefined : staged.get(existing)?.candidate;
      if (existingCandidate !== undefined) return platformOk(existingCandidate);
      const notice = await stageNativePath(path, event.sender.id);
      if (notice?.kind === "candidate") return platformOk(notice.candidate);
      return notice?.kind === "rejected" ? platformError("invalid-request", notice.message) : null;
    }
    const named = argument("--project");
    if (named !== null) return stageFolder(resolve(named), null, event.sender.id);
    // A recent-projects file the profile cannot read must not stop the editor from starting: no project opens here and
    // the person can still choose one.
    const recent = readRecentProjects(app.getPath("userData"));
    const latest = recent.ok ? recent.value[0] : undefined;
    return latest === undefined ? null : stageRecentProject(latest, event.sender.id);
  });
  ipcMain.handle(CHANNELS.recentProjects, async (event) => {
    if (!fromEditor(event)) return refused();
    const recent = readRecentProjects(app.getPath("userData"));
    return recent.ok ? platformOk(recentProjectSummaries(recent.value)) : recent;
  });
  ipcMain.handle(CHANNELS.reopenProject, async (event, value: unknown) => {
    if (!fromEditor(event)) return refused();
    const request = entryFields(value, ["projectId"]);
    const projectId = request?.get("projectId");
    if (typeof projectId !== "string") return rejected();
    const recent = readRecentProjects(app.getPath("userData"));
    if (!recent.ok) return recent;
    const record = recent.value.find(({ project }) => project.id === projectId);
    return record === undefined
      ? platformError("unavailable", "That project is not in the recent-project list. Open its folder again.")
      : stageRecentProject(record, event.sender.id);
  });
  ipcMain.handle(CHANNELS.openProject, async (event) => {
    const window = BrowserWindow.fromWebContents(event.sender);
    if (!fromEditor(event) || window === null) return refused();
    const picked = await dialog.showOpenDialog(window, { title: "Open project folder", properties: ["openDirectory"] });
    const folder = picked.filePaths[0];
    return picked.canceled || folder === undefined ? platformError("unavailable", "No folder was chosen.") : stageFolder(folder, null, event.sender.id);
  });
  ipcMain.handle(CHANNELS.stageDroppedProject, async (event, hostPath: unknown) => {
    if (!fromEditor(event)) return refused();
    if (typeof hostPath !== "string" || hostPath === "") return platformError("invalid-request", "The dropped item is not a local path.");
    const notice = await stageNativePath(hostPath, event.sender.id);
    if (notice?.kind === "candidate") return platformOk(notice.candidate);
    return notice?.kind === "rejected" ? platformError("invalid-request", notice.message) : platformError("unavailable", "That item is already being opened.");
  });
  ipcMain.handle(CHANNELS.verifyProjectEntry, async (event, value: unknown) => {
    if (!fromEditor(event)) return refused();
    const checked = validateEntryMain(value, ["candidateId", "mainPath"], event.sender.id);
    if (checked === null) return rejected();
    activationArbiter.invalidateCandidate(checked.candidateId);
    const generation = checked.entry.validation.begin();
    const digest = await validMainDigest(checked.entry.files, checked.mainPath);
    if (!digest.ok) return digest;
    if (!stagedEntryIsCurrent(checked.candidateId, checked.entry, event.sender.id)
      || !checked.entry.validation.publish(generation, checked.mainPath, digest.value)) return rejected();
    return platformOk({ digest: digest.value });
  });
  ipcMain.handle(CHANNELS.activateProject, async (event, value: unknown) => {
    if (!fromEditor(event)) return refused();
    const request = entryFields(value, ["candidateId", "mainPath", "digest"]);
    const checked = validateEntryMain(value, ["candidateId", "mainPath", "digest"], event.sender.id);
    const digest = request?.get("digest");
    if (checked === null || typeof digest !== "string") return rejected();
    const validation = checked.entry.validation.current();
    if (validation === null || validation.mainPath !== checked.mainPath || validation.digest !== digest) return rejected();
    const verificationGeneration = validation.generation;
    const activation = activationArbiter.begin(checked.candidateId);
    try {
      const outcome = await activationArbiter.run(
        activation,
        () => validMainDigest(checked.entry.files, checked.mainPath),
        (reread) => reread.ok && reread.value === digest,
        () => stagedEntryIsCurrent(checked.candidateId, checked.entry, event.sender.id)
          && checked.entry.validation.matches(checked.mainPath, digest, verificationGeneration),
      );
      if (outcome.kind === "rejected") return rejected();
      if (outcome.kind === "invalid") {
        invalidateValidatedActivation(checked.candidateId, checked.entry, checked.mainPath, digest, verificationGeneration);
        if (!outcome.value.ok) return outcome.value;
        return platformError("unavailable", "The selected game changed while opening. No project was switched; try again.");
      }

      const rootIdentity = projectRootIdentity(checked.entry.files.root);
      if (checked.entry.rootIdentity !== null && rootIdentity !== checked.entry.rootIdentity) {
        return platformError("unavailable", "The project folder changed while opening. No project was switched; try again.");
      }
      // Remembering the project is a convenience: a read-only or broken profile must never deny the folder the person
      // chose, and a folder with no filesystem identity cannot be remembered without risking a replacement inheriting it.
      if (rootIdentity !== null) {
        recordRecentProject(app.getPath("userData"), {
          project: checked.entry.candidate.project,
          rootPath: checked.entry.files.root,
          mainPath: checked.mainPath,
          rootIdentity,
        });
      }

      if (current?.handle.id !== checked.entry.candidate.project.id) stopWatching();
      current = { handle: checked.entry.candidate.project, files: checked.entry.files, mainPath: checked.mainPath };
      clearStaged(checked.candidateId);
      return platformOk(current.handle);
    } finally {
      activationArbiter.finish(activation);
    }
  });
  ipcMain.handle(CHANNELS.discardProjectEntry, async (event, value: unknown) => {
    if (!fromEditor(event)) return refused();
    const request = entryFields(value, ["candidateId"]);
    const candidateId = request?.get("candidateId");
    if (typeof candidateId !== "string" || staged.get(candidateId)?.ownerWindowId !== event.sender.id) return rejected();
    clearStaged(candidateId);
    return platformOk(undefined);
  });
  ipcMain.handle(CHANNELS.aboutVersion, async (event) => {
    if (!fromEditor(event)) return refused();
    return platformOk(app.getVersion());
  });
  ipcMain.handle(CHANNELS.openAboutLink, async (event, value: unknown) => {
    if (!fromEditor(event)) return refused();
    if (!isAllowedAboutLink(value)) return platformError("invalid-request", "That About link is not approved.");
    try {
      await shell.openExternal(value);
      return platformOk(undefined);
    } catch {
      return platformError("unavailable", "The About link could not be opened.");
    }
  });
  ipcMain.handle(CHANNELS.associationGuidance, async (event) => {
    if (!fromEditor(event)) return refused();
    const xdgDataHome = process.env.XDG_DATA_HOME || join(app.getPath("home"), ".local", "share");
    const xdgDataDirectories = [xdgDataHome, ...(process.env.XDG_DATA_DIRS || "/usr/local/share:/usr/share").split(":")]
      .filter((directory) => directory !== "")
      .map((directory) => join(directory, "applications"));
    const appImageIntegrated = process.platform === "linux"
      && appImageHasAssociationEntry(process.env.APPIMAGE, xdgDataDirectories);
    const guidance: ProjectAssociationGuidance = projectAssociationGuidance(
      process.platform,
      app.isPackaged,
      process.env.PORTABLE_EXECUTABLE_DIR !== undefined,
      appImageIntegrated,
    );
    return platformOk(guidance);
  });
  ipcMain.handle(CHANNELS.fs, async (event, request: unknown) => (fromEditor(event) ? fsRequest(request) : refused()));
  ipcMain.handle(CHANNELS.watch, async (event, request: unknown) => {
    if (!fromEditor(event)) return refused();
    const project = current;
    const checked = validateProjectRequest(request, project?.handle.id ?? null, ["projectId"]);
    if (!checked.ok) return platformError(checked.code, checked.message);
    return startWatching(event.sender, project!.handle.id, project!.files.root);
  });
  ipcMain.handle(CHANNELS.unwatch, async (event, request: unknown) => {
    if (!fromEditor(event)) return refused();
    const fields = entryFields(request, ["projectId", "watchId"]);
    const projectId = fields?.get("projectId");
    const watchId = fields?.get("watchId");
    if (typeof projectId !== "string" || typeof watchId !== "string") return rejected();
    const checked = validateProjectRequest({ projectId }, current?.handle.id ?? null, ["projectId"]);
    if (!checked.ok) return platformError(checked.code, checked.message);
    const activeWatch = watching;
    if (activeWatch?.projectId === projectId && activeWatch.ownerWindowId === event.sender.id) {
      activeWatch.leases.delete(watchId);
      if (activeWatch.leases.size === 0) stopWatching();
    }
    return platformOk(undefined);
  });
  ipcMain.handle(CHANNELS.pickSavePath, async (event, request: unknown) => {
    const window = BrowserWindow.fromWebContents(event.sender);
    if (!fromEditor(event) || window === null) return refused();
    const project = current;
    const checked = validateProjectRequest(request, project?.handle.id ?? null, ["projectId", "suggested"]);
    if (!checked.ok) return platformError(checked.code, checked.message);
    return pickSavePath(window, project!.files, (request as { readonly suggested: string }).suggested);
  });
}

function serve(): void {
  const roots = {
    editor: resolve(__dirname, "renderer"),
    player: resolve(__dirname, "player"),
  } as const;
  protocol.handle("app", (request) => {
    // A service worker script is refused at the door as well as by the policy, so no worker can be installed even if a
    // future edit relaxed `worker-src`.
    if (String(request.destination) === "serviceworker") {
      return new Response("Forbidden", { status: 403, headers: SECURITY_HEADERS });
    }
    let host: "editor" | "player";
    try {
      const url = new URL(request.url);
      if (url.protocol !== "app:" || url.username !== "" || url.password !== "" || url.port !== ""
        || (url.host !== "editor" && url.host !== "player")) {
        return new Response("Forbidden", { status: 403, headers: SECURITY_HEADERS });
      }
      host = url.host;
    } catch {
      return new Response("Forbidden", { status: 403, headers: SECURITY_HEADERS });
    }
    const headers = host === "editor" ? SECURITY_HEADERS : PLAYER_SECURITY_HEADERS;
    const asset = appAssetPath(roots[host], request.url, host);
    if (!asset.ok) return new Response("Forbidden", { status: 403, headers });
    try {
      return new Response(new Uint8Array(readFileSync(asset.file)), {
        headers: { ...headers, "content-type": TYPES[extname(asset.file)] ?? "application/octet-stream" },
      });
    } catch {
      return new Response("Not found", { status: 404, headers });
    }
  });
}

let attachNativeMenu: AttachNativeMenu | null = null;

function ensureWindow(): BrowserWindow {
  const existing = BrowserWindow.getFocusedWindow() ?? BrowserWindow.getAllWindows().at(0);
  if (existing !== undefined && !existing.isDestroyed()) {
    existing.show();
    existing.focus();
    return existing;
  }
  return createWindow();
}

function createWindow(): BrowserWindow {
  const window = new BrowserWindow({
    width: 1440,
    height: 900,
    title: "TK Reawakened Editor",
    webPreferences: {
      preload: join(__dirname, "preload.js"),
      contextIsolation: true,
      nodeIntegration: false,
      nodeIntegrationInWorker: false,
      nodeIntegrationInSubFrames: false,
      sandbox: true,
      webSecurity: true,
      allowRunningInsecureContent: false,
      experimentalFeatures: false,
      webviewTag: false,
    },
  });
  mainWindow = window;
  windowReady = false;
  const ownerWindowId = window.webContents.id;
  window.webContents.once("did-finish-load", () => flushEntryNotices(window));
  window.on("closed", () => {
    windowReady = false;
    if (mainWindow === window) mainWindow = null;
    clearWindowState(ownerWindowId);
  });
  // The window opens nothing, navigates nowhere else and carries no webview; the policy refuses frames and workers too.
  window.webContents.setWindowOpenHandler(() => ({ action: "deny" }));
  const detachNativeMenu = attachNativeMenu?.(window);
  const stay = (event: Electron.Event, url: string): void => {
    if (!isEditorDocumentUrl(url)) event.preventDefault();
  };
  window.webContents.on("will-navigate", stay);
  window.webContents.on("will-redirect", stay);
  window.webContents.on("will-attach-webview", (event) => event.preventDefault());
  // The editor's own page may use the clipboard, for copy and paste on boards and in forms; nothing else is granted.
  window.webContents.session.setPermissionRequestHandler((_contents, permission, callback, details) => {
    callback(isAllowedPermission(permission, details.requestingUrl));
  });
  window.webContents.session.setPermissionCheckHandler((_contents, permission, origin, details) => {
    return isAllowedPermission(permission, details.requestingUrl ?? origin);
  });
  // The page asks to stay while it holds unsaved work. Closing or quitting then needs the user's word.
  window.webContents.on("will-prevent-unload", (event) => {
    const answer = dialog.showMessageBoxSync(window, {
      type: "warning",
      message: "Discard unsaved changes?",
      detail: "Changes you have not saved will be lost.",
      buttons: ["Keep editing", "Discard changes"],
      cancelId: 0,
      defaultId: 0,
    });
    if (answer === 1) event.preventDefault();
    else quitRequested = false;
  });
  window.on("closed", () => {
    detachNativeMenu?.();
  });
  void window.loadURL(EDITOR_DOCUMENT_URL);
  return window;
}

function focusEditorWindow(): void {
  const window = BrowserWindow.getAllWindows()[0];
  if (window === undefined) {
    createWindow();
    return;
  }
  if (window.isMinimized()) window.restore();
  window.focus();
}

async function deliverNativePath(hostPath: string, ownerWindowId: number): Promise<void> {
  const notice = await stageNativePath(hostPath, ownerWindowId);
  if (notice !== null) deliverEntryNotice(notice, ownerWindowId);
}

app.on("open-file", (event, hostPath) => {
  event.preventDefault();
  if (!ownsInstanceLock) return;
  if (!app.isReady()) queuedOpenPaths.push(hostPath);
  else {
    focusEditorWindow();
    const ownerWindowId = mainWindow?.webContents.id;
    if (ownerWindowId !== undefined) void deliverNativePath(hostPath, ownerWindowId);
  }
});

app.on("second-instance", (_event, argv) => {
  if (!ownsInstanceLock) return;
  focusEditorWindow();
  const ownerWindowId = mainWindow?.webContents.id;
  if (ownerWindowId === undefined) return;
  const games = gameFilesFromArguments(argv);
  if (games.length > 1) {
    deliverEntryNotice({ kind: "rejected", message: "Open one .gam file at a time." }, ownerWindowId);
  } else if (games.length === 1) {
    void deliverNativePath(games[0]!, ownerWindowId);
  }
});

let quitRequested = false;
let resumeQuit = false;

app.on("before-quit", (event) => {
  if (resumeQuit || BrowserWindow.getAllWindows().length === 0) {
    resumeQuit = false;
    return;
  }
  event.preventDefault();
  quitRequested = true;
  for (const window of BrowserWindow.getAllWindows()) window.close();
});

void app.whenReady().then(() => {
  if (!ownsInstanceLock) return app.quit();
  serve();
  handle();
  attachNativeMenu = installNativeMenu(isEditorDocumentUrl, ensureWindow);
  createWindow();
  for (const path of queuedOpenPaths.splice(0)) {
    const ownerWindowId = mainWindow?.webContents.id;
    if (ownerWindowId !== undefined) void deliverNativePath(path, ownerWindowId);
  }
  app.on("activate", () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow();
  });
});

app.on("window-all-closed", () => {
  if (quitRequested) {
    quitRequested = false;
    resumeQuit = true;
    app.quit();
  } else if (process.platform !== "darwin") {
    app.quit();
  }
});
