/**
 * `host-desktop` — the **editor's** Electron main process (15.1; ADR 0013 decisions 1 to 3). It is its own application,
 * with its own name and data directory, and shares no code with the player.
 *
 * It serves only the bundled editor page over `app://` (never `loadFile`, no service worker), and it alone holds file
 * authority: one project folder, chosen by the user through the picker or the `--project` argument. The page can ask for
 * files inside it through the preload's named calls and can never name a folder itself.
 *
 * `guardrail-exception: G6 ADR-0013` — the Electron binary embeds a Chromium inventory with two licences our gate blocks;
 * the exception and its inventory check are recorded once for both applications in ADR 0013.
 */

import { app, BrowserWindow, dialog, ipcMain, protocol, type IpcMainInvokeEvent, type WebContents } from "electron";

import { createHash } from "node:crypto";
import { existsSync, readFileSync, statSync } from "node:fs";
import { basename, dirname, extname, join, resolve } from "node:path";

import { platformError, platformOk, type PlatformResult, type ProjectHandle } from "@tk-reawakened/platform-services";

import { CHANNELS, type FsValue, type ProjectFileChange } from "./ipc.ts";
import { createProjectFiles, type ProjectFiles } from "./project-files.ts";
import { installNativeMenu } from "./native-menu-install.ts";
import { watchProject, type ProjectWatch } from "./project-watch.ts";
import {
  EDITOR_DOCUMENT_URL,
  SECURITY_HEADERS,
  appAssetPath,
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

const TYPES: Readonly<Record<string, string>> = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".png": "image/png",
};

/** The one project this window may touch. A request for any other id is refused. */
let current: { readonly handle: ProjectHandle; readonly files: ProjectFiles } | null = null;

/** The window's one watch. It belongs to a project and ends with it. */
let watching: { readonly projectId: string; readonly started: Promise<ProjectWatch> } | null = null;

function stopWatching(): void {
  const ended = watching;
  watching = null;
  ended?.started.then((watch) => watch.dispose(), () => undefined);
}

async function startWatching(sender: WebContents, projectId: string, root: string): Promise<PlatformResult<void>> {
  if (watching?.projectId !== projectId) {
    stopWatching();
    const mine = {
      projectId,
      started: watchProject(root, (change) => {
        // A watch that was replaced may still have a report in flight.
        if (watching !== mine || sender.isDestroyed()) return;
        sender.send(CHANNELS.fileChange, { projectId, change } satisfies ProjectFileChange);
      }),
    };
    watching = mine;
  }
  const asked = watching;
  try {
    await asked.started;
    return platformOk(undefined);
  } catch {
    if (watching === asked) watching = null;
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

async function useProject(folder: string): Promise<PlatformResult<ProjectHandle>> {
  try {
    if (!statSync(folder).isDirectory()) return platformError("not-a-directory", "The chosen project is not a folder.");
    const files = await createProjectFiles(folder);
    const id = `desktop:${createHash("sha256").update(files.root).digest("hex").slice(0, 32)}`;
    if (watching?.projectId !== id) stopWatching();
    current = { handle: { id, name: basename(files.root) }, files };
    return platformOk(current.handle);
  } catch {
    return platformError("not-found", "The project folder could not be opened.");
  }
}

function fromEditor(event: IpcMainInvokeEvent): boolean {
  const frame = event.senderFrame;
  // Only the top frame of the editor document itself may call. A child frame gets no Node access and no request here;
  // the policy refuses frames as well, so this is the second lock on the same door.
  return frame !== null && frame.parent === null && isEditorDocumentUrl(frame.url);
}

function refused(): PlatformResult<never> {
  return platformError("permission-denied", "The request did not come from the editor.");
}

async function fsRequest(value: unknown): Promise<PlatformResult<FsValue>> {
  // Bound once: a project switch cannot redirect a request that is already running.
  const project = current;
  if (project === null) return platformError("unavailable", "The document's project is unavailable.");
  const checked = validateFsRequest(value, project.handle.id);
  if (!checked.ok) return platformError(checked.code, checked.message);
  const { files } = project;
  const request = checked.request;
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
    const named = argument("--project");
    if (current !== null) return platformOk(current.handle);
    return named === null ? null : useProject(resolve(named));
  });
  ipcMain.handle(CHANNELS.openProject, async (event) => {
    const window = BrowserWindow.fromWebContents(event.sender);
    if (!fromEditor(event) || window === null) return refused();
    const picked = await dialog.showOpenDialog(window, { title: "Open project folder", properties: ["openDirectory"] });
    const folder = picked.filePaths[0];
    return picked.canceled || folder === undefined ? platformError("unavailable", "No folder was chosen.") : useProject(folder);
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
    const checked = validateProjectRequest(request, current?.handle.id ?? null, ["projectId"]);
    if (!checked.ok) return platformError(checked.code, checked.message);
    stopWatching();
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
  const root = resolve(__dirname, "renderer");
  protocol.handle("app", (request) => {
    // A service worker script is refused at the door as well as by the policy, so no worker can be installed even if a
    // future edit relaxed `worker-src`.
    if (String(request.destination) === "serviceworker") {
      return new Response("Forbidden", { status: 403, headers: SECURITY_HEADERS });
    }
    const asset = appAssetPath(root, request.url);
    if (!asset.ok) return new Response("Forbidden", { status: 403, headers: SECURITY_HEADERS });
    try {
      return new Response(new Uint8Array(readFileSync(asset.file)), {
        headers: { ...SECURITY_HEADERS, "content-type": TYPES[extname(asset.file)] ?? "application/octet-stream" },
      });
    } catch {
      return new Response("Not found", { status: 404, headers: SECURITY_HEADERS });
    }
  });
}

function createWindow(retireNativeMenu: () => void): void {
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
  // The window opens nothing, navigates nowhere else and carries no webview; the policy refuses frames and workers too.
  window.webContents.setWindowOpenHandler(() => ({ action: "deny" }));
  window.webContents.on("did-start-navigation", (_event, url, isInPlace, isMainFrame) => {
    if (isMainFrame && !isInPlace && isEditorDocumentUrl(url)) retireNativeMenu();
  });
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
  });
  window.on("closed", () => {
    stopWatching();
    retireNativeMenu();
  });
  void window.loadURL(EDITOR_DOCUMENT_URL);
}

void app.whenReady().then(() => {
  serve();
  handle();
  const retireNativeMenu = installNativeMenu(isEditorDocumentUrl);
  createWindow(retireNativeMenu);
  app.on("activate", () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow(retireNativeMenu);
  });
});

app.on("window-all-closed", () => {
  if (process.platform !== "darwin") app.quit();
});
