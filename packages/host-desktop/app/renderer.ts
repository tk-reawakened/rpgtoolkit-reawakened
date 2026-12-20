// The desktop editor page: host chrome around the shared workbench. It opens a project folder and hands it to the same
// workbench the browser editor runs, so the panels, tabs, editors and commands are one implementation.

import {
  bindCommands,
  createCommandRegistry,
  createDocumentIdentity,
  defineCommands,
  createSessionMessageLog,
  createSessionNotificationCenter,
  PAGE_COMMANDS,
  PROJECT_OPEN_COMMANDS,
  declaredProjectLayoutOfMainFromBytes,
  type ProjectLayout,
} from "@tk-reawakened/editor-model";
import { createDocumentActions, createStoredFolderProject, createWorkbench, type WebProject, type Workbench } from "@tk-reawakened/host-web";
import { ABOUT_COMMAND_ID, ABOUT_LINKS, createNotificationCommands, createOpenOutputCommand, mountAboutDialog, mountNotifications, type NotificationFocusReturn, type ViewHandle } from "@tk-reawakened/editor-ui";
import { createMonacoSurfaceFactory } from "@tk-reawakened/editor-ui/monaco";
import type { EditorBridge, ProjectEntryCandidate, ProjectEntryNotice, RecentProjectSummary } from "../src/ipc.ts";
import { bindDesktopDocumentActions } from "./document-command-context.ts";
import { registerDesktopAboutCommand } from "./about-command.ts";
import { createDesktopStorage } from "../src/services.ts";

interface NativeMenuCommands {
  onCommand(listener: (invocation: { readonly id: string; readonly revision: number }) => void): () => void;
}

declare global {
  interface Window {
    readonly tkrEditor: EditorBridge;
  }
}

const bridge = window.tkrEditor;
const workbenchRoot = document.querySelector<HTMLElement>("#settings")!;
const aboutElement = document.querySelector<HTMLElement>("#about-dialog")!;
const codeEditor = createMonacoSurfaceFactory({ workerUrl: "./monaco-editor.worker.js" });
const openButton = document.querySelector<HTMLButtonElement>("#open-project")!;
const gameLabel = document.querySelector<HTMLLabelElement>("#project-game-label")!;
const gameSelect = document.querySelector<HTMLSelectElement>("#project-game")!;
const openGameButton = document.querySelector<HTMLButtonElement>("#open-selected-game")!;
const cancelGameChoiceButton = document.querySelector<HTMLButtonElement>("#cancel-game-choice")!;
const status = document.querySelector<HTMLElement>("#host-status")!;
const outputLog = createSessionMessageLog();
const notificationCenter = createSessionNotificationCenter(outputLog);
const notificationsElement = document.querySelector<HTMLElement>("#host-notifications")!;
function recordOutputMessage(message: string, severity: "info" | "warning" | "error"): void {
  outputLog.append({ text: message, severity, source: "Desktop editor" });
}
function reportMessage(message: string, severity: "info" | "warning" | "error" = "info"): void {
  status.textContent = message;
  recordOutputMessage(message, severity);
}
const recentSelect = document.querySelector<HTMLSelectElement>("#recent-project")!;
const reopenButton = document.querySelector<HTMLButtonElement>("#reopen-project")!;

interface Shown {
  readonly project: WebProject;
  readonly workbench: Workbench;
  activeViewKey: string | null;
  readonly element: HTMLElement;
  readonly deactivate: () => void;
  stopWatchingTabs: () => void;
}

interface PreparedProject {
  readonly candidate: ProjectEntryCandidate;
  readonly project: WebProject;
  readonly workbench: Workbench;
  readonly activeViewKey: string | null;
  readonly element: HTMLElement;
  readonly mainPath: string;
  readonly digest: string;
  readonly projectLayout: ProjectLayout;
  readonly deactivate: () => void;
  readonly activateWatches: () => Promise<string | null>;
  readonly activateNativeMenu: () => void;
}

let shown: Shown | null = null;
let switchingProject = false;
const projectNameLabel = document.querySelector<HTMLElement>("#project-name");
const pageTitle = document.title;
/** The open project's name at the left of the status bar and in the window title; hidden while none is open. */
function showProjectName(name: string | null): void {
  document.title = name === null ? pageTitle : `${name} — ${pageTitle}`;
  if (projectNameLabel === null) return;
  projectNameLabel.textContent = name ?? "";
  projectNameLabel.title = name === null ? "" : `Open project: ${name}`;
  projectNameLabel.hidden = name === null;
}
let projectSwitchPromptOpen = false;
let openingProject = false;
let recentProjects: readonly RecentProjectSummary[] = [];
let recentProjectsRefreshes = 0;
let pendingGameChoice: ((path: string | null) => void) | null = null;
const entryQueue: Array<{ readonly notice: ProjectEntryNotice; readonly done: () => void }> = [];
let drainingEntryQueue = false;

function hasUnsavedWork(): boolean {
  const workspace = shown?.project.workspace;
  if (workspace === undefined) return false;
  // Text a field holds and its document does not is unsaved work too, even when the document itself is clean.
  return workspace.documents().some((document) => document.getSnapshot().dirty || workspace.pendingEdits(document).holdsDraft());
}

const report = (error: unknown): void => reportMessage(error instanceof Error ? error.message : String(error), "error");
let aboutView: ViewHandle | null = null;
let aboutOpening = false;
async function showAbout(): Promise<void> {
  if (aboutView !== null || aboutOpening) return;
  aboutOpening = true;
  try {
    let version: string | undefined;
    try {
      const result = await bridge.aboutVersion();
      if (result.ok) {
        if (result.value !== "" && result.value !== "0.0.0") version = result.value;
      } else reportMessage(result.error.message, "error");
    } catch (error) {
      report(error);
    }
    aboutView = mountAboutDialog(aboutElement, {
      build: version === undefined ? { channel: "development" } : { channel: "release", version },
      licenseUrl: ABOUT_LINKS.license,
      noticesUrl: ABOUT_LINKS.notices,
      commandRegistry: commands,
      onClose: () => {
        const view = aboutView;
        aboutView = null;
        view?.dispose();
      },
    });
  } finally {
    aboutOpening = false;
  }
}
function openAbout(): void { void showAbout().catch(report); }
function openAboutExternalLink(url: string): void {
  void bridge.openAboutLink(url).then((result) => {
    if (!result.ok) reportMessage(result.error.message, "error");
  }).catch(report);
}
const hasBlockingModal = (allowCommandPalette = false): boolean => document.querySelector(
  allowCommandPalette
    ? '[role="dialog"][aria-modal="true"]:not(.tkr-command-palette-overlay), dialog[open]'
    : '[role="dialog"][aria-modal="true"], dialog[open]',
) !== null;

// The document actions are the browser editor's own: they follow the focused pane and say what happened.
const documentActions = createDocumentActions({
  current: () => shown,
  report: (message, severity) => reportMessage(message, severity),
  recordOutput: (message, severity) => recordOutputMessage(message, severity),
  failed: report,
});

// Host actions live in the palette and menu beside the workbench's own, and replace its generic ones (ADR 0038).
const commands = createCommandRegistry();
const getNotificationLayout = () => shown?.workbench.layout ?? null;
registerDesktopAboutCommand(commands, openAbout, openAboutExternalLink);
const getNotificationWorkbenchElement = () => shown?.element ?? null;
const notificationFocusReturn: NotificationFocusReturn = { current: null, focusPopover: null, focusOutput: null };
commands.registerMany(createNotificationCommands(notificationCenter, getNotificationLayout, notificationFocusReturn, getNotificationWorkbenchElement));
let notificationOutputAvailable = getNotificationLayout() !== null;
function refreshNotificationCommands(): void {
  const available = getNotificationLayout() !== null;
  if (available === notificationOutputAvailable) return;
  notificationOutputAvailable = available;
  commands.registerMany([createOpenOutputCommand(getNotificationLayout, notificationCenter, notificationFocusReturn, getNotificationWorkbenchElement)]);
}
mountNotifications(notificationsElement, { center: notificationCenter, commands, focusReturn: notificationFocusReturn });
const HOST_COMMANDS: ReadonlySet<string> = new Set(["file.openProject", "file.reopenProject"]);
const hostCommandSet = defineCommands(PROJECT_OPEN_COMMANDS.definitions.filter((command) => HOST_COMMANDS.has(command.id)));
// `bindCommands` decides `disabled` when it binds, so Reopen must be bound again whenever the recent list or its
// selection changes; otherwise the command Palette keeps the "choose a recent project" state it started with.
function registerHostCommands(): void {
  commands.registerMany(bindCommands(hostCommandSet, () => ({
    canOpenFolder: true as const,
    canReopen: recentProjects.some(({ project }) => project.id === recentSelect.value) ? true as const : "Choose a recent project first.",
    openFolder: () => { openFolder().catch(report); },
    newProject: () => {},
    reopenProject: () => { void reopenRecentProject().catch(report); },
  })));
}
registerHostCommands();
const DOCUMENT_COMMANDS: ReadonlySet<string> = new Set(["file.saveAll", "file.saveAs", "file.revert", "file.close", "edit.undo", "edit.redo", "game.openSelected"]);
const documentCommandSet = defineCommands(PAGE_COMMANDS.definitions.filter((command) => DOCUMENT_COMMANDS.has(command.id)));
let documentCommandsEnabled: boolean | null = null;
let gameChoiceCommandEnabled: boolean | null = null;
let documentCommandsOwner: Shown | null = null;
let documentCommandsViewKey: string | null = null;
function refreshDocumentCommands(): void {
  const owner = shown;
  const viewKey = owner?.activeViewKey ?? null;
  const enabled = owner !== null && owner.workbench.activeDocument() !== null;
  const canOpenSelectedGame = pendingGameChoice !== null;
  if (documentCommandsEnabled === enabled && gameChoiceCommandEnabled === canOpenSelectedGame
    && documentCommandsOwner === owner && documentCommandsViewKey === viewKey) return;
  documentCommandsEnabled = enabled;
  gameChoiceCommandEnabled = canOpenSelectedGame;
  documentCommandsOwner = owner;
  documentCommandsViewKey = viewKey;
  const unavailable = "Open a game first.";
  const currentOwner = (): object | null => shown;
  const currentViewKey = (): string | null => shown?.activeViewKey ?? null;
  const boundActions = bindDesktopDocumentActions(documentActions, owner, viewKey, currentOwner, currentViewKey);
  commands.registerMany(bindCommands(documentCommandSet, () => ({
    canSaveAll: enabled ? true as const : unavailable, canSaveAs: enabled ? true as const : unavailable, canRevert: enabled ? true as const : unavailable,
    canClose: enabled ? true as const : unavailable, canUndo: enabled ? true as const : unavailable, canRedo: enabled ? true as const : unavailable,
    canOpenSelectedGame: canOpenSelectedGame ? true as const : "There is no pending game choice.",
    saveAll: boundActions.saveAll, saveAs: boundActions.saveAs, revert: boundActions.revert, close: boundActions.close,
    undo: boundActions.undo, redo: boundActions.redo,
    toggleSecondView: () => {}, openSelectedGame,
  })));
  refreshNotificationCommands();
}
refreshDocumentCommands();
commands.registerMany(bindCommands(defineCommands([
  {
    id: "file.associationGuide",
    label: "Learn about .gam file opening",
    description: "See how to make this editor an option for .gam files. The operating system keeps control of the choice; this command never changes it.",
    category: "File",
    run: showAssociationGuidance,
  },
  {
    id: "file.cancelProjectOpen",
    label: "Cancel choosing a game",
    description: "Cancel a pending game choice without switching projects or discarding the current workbench.",
    category: "File",
    run: cancelGameChoice,
  },
]), () => ({})));
const nativeMenu = (window as Window & { readonly tkrNativeMenu?: NativeMenuCommands }).tkrNativeMenu;
nativeMenu?.onCommand(({ id, revision }) => {
  if (switchingProject || projectSwitchPromptOpen || hasBlockingModal()) return;
  if (id === ABOUT_COMMAND_ID && revision === 0) {
    void commands.execute(ABOUT_COMMAND_ID);
    return;
  }
  if (revision !== 0) return;
  if (id === "file.openProject") void commands.execute("file.openProject");
  else if (id === "file.reopenProject") void commands.execute("file.reopenProject");
});
documentActions.bindKeyboard(window, (id) => {
  if (!switchingProject && !projectSwitchPromptOpen) void commands.execute(id);
});

function offerGames(paths: readonly string[]): Promise<string | null> {
  gameSelect.replaceChildren(...paths.map((path) => new Option(path, path)));
  const visible = paths.length > 1;
  gameLabel.hidden = gameSelect.hidden = openGameButton.hidden = cancelGameChoiceButton.hidden = !visible;
  if (!visible) return Promise.resolve(paths[0] ?? null);
  reportMessage(`This project has ${paths.length} games. Choose one to open.`);
  return new Promise((resolve) => {
    pendingGameChoice = resolve;
    refreshDocumentCommands();
  });
}

function openSelectedGame(): void {
  if (pendingGameChoice === null) {
    reportMessage("Choose a project game before opening one.", "warning");
    return;
  }
  const finish = pendingGameChoice;
  pendingGameChoice = null;
  refreshDocumentCommands();
  gameLabel.hidden = gameSelect.hidden = openGameButton.hidden = cancelGameChoiceButton.hidden = true;
  finish(gameSelect.value);
}

function cancelGameChoice(): void {
  if (pendingGameChoice === null) return;
  const finish = pendingGameChoice;
  pendingGameChoice = null;
  refreshDocumentCommands();
  gameLabel.hidden = gameSelect.hidden = openGameButton.hidden = cancelGameChoiceButton.hidden = true;
  finish(null);
}

async function showAssociationGuidance(): Promise<void> {
  const guidance = await bridge.associationGuidance();
  reportMessage(guidance.ok ? guidance.value.message : guidance.error.message, guidance.ok ? "info" : "error");
}

async function digestBytes(bytes: Uint8Array): Promise<string> {
  const input = bytes.buffer instanceof ArrayBuffer
    ? new Uint8Array(bytes.buffer, bytes.byteOffset, bytes.byteLength)
    : Uint8Array.from(bytes);
  const digest = await crypto.subtle.digest("SHA-256", input);
  return Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, "0")).join("");
}

function retire(): void {
  if (shown === null) return;
  shown.stopWatchingTabs();
  shown.deactivate();
  shown.workbench.dispose();
  shown.element.remove();
  shown = null;
  showProjectName(null);
  refreshDocumentCommands();
}

async function prepareProject(candidate: ProjectEntryCandidate, mainPath: string): Promise<PreparedProject | null> {
  let active = true;
  const storage = createDesktopStorage(bridge, candidate.project, () => active, true, true);
  const project = createStoredFolderProject(storage, candidate.project, {
    languageWorkerUrl: "./language-worker.js",
    playerUrl: "app://player/index.html",
    playerOrigin: "app://player",
    codeEditor,
  });
  const deactivate = (): void => {
    if (!active) return;
    active = false;
    project.deactivate();
    storage.deactivateNativeMenu();
  };
  let activeViewKey: string | null = null;
  let candidateWorkbench: Workbench | null = null;
  const fail = async (message: string): Promise<null> => {
    candidateWorkbench?.dispose();
    deactivate();
    await bridge.discardProjectEntry({ candidateId: candidate.candidateId });
    reportMessage(message, "error");
    return null;
  };

  try {
    const read = await project.services.fs.readProject(candidate.project.id, mainPath);
    if (!read.ok) return fail(read.error.message);
    const projectLayout = await declaredProjectLayoutOfMainFromBytes(project.services.fs, read.value, mainPath);
    if (projectLayout === null) return fail(`${mainPath} is not a readable game main.`);
    const verified = await bridge.verifyProjectEntry({ candidateId: candidate.candidateId, mainPath });
    if (!verified.ok) return fail(verified.error.message);
    const digest = await digestBytes(read.value);
    if (digest !== verified.value.digest) return fail(`${mainPath} changed while opening. No project was switched; try again.`);
    const opened = await project.workspace.open(mainPath);
    if (!opened.ok) {
      const reason = "message" in opened.error ? opened.error.message : opened.error.error.message;
      return fail(`${mainPath}: ${reason}`);
    }
    const element = document.createElement("section");
    const workbench = createWorkbench(project, element, {
      projectLayout,
      main: mainPath,
      helpCommands: commands,
      outputLog,
      onActiveBoardView: ({ viewKey }) => {
        activeViewKey = viewKey;
        if (shown?.workbench !== candidateWorkbench || candidateWorkbench === null) return;
        shown.activeViewKey = viewKey;
        refreshDocumentCommands();
      },
    });
    candidateWorkbench = workbench;
    await workbench.openPath(mainPath);
    const key = createDocumentIdentity(candidate.project.id, mainPath).key;
    if (!workbench.tabs.getSnapshot().tabs.some((tab) => tab.key === key)) {
      return fail(`Could not open ${mainPath} before switching projects.`);
    }
    return {
      candidate, project, workbench, element, mainPath, digest, projectLayout, activeViewKey, deactivate,
      activateWatches: storage.activateWatches,
      activateNativeMenu: storage.activateNativeMenu,
    };
  } catch (error) {
    return fail(error instanceof Error ? error.message : String(error));
  }
}

async function showCandidate(candidate: ProjectEntryCandidate): Promise<void> {
  if (candidate.mainPaths.length === 0) {
    await bridge.discardProjectEntry({ candidateId: candidate.candidateId });
    reportMessage(`${candidate.project.name} has no readable main (.gam) file.`, "error");
    return;
  }
  let mainPath = candidate.requestedMainPath;
  if (mainPath === null) mainPath = await offerGames(candidate.mainPaths);
  if (mainPath === null) {
    await bridge.discardProjectEntry({ candidateId: candidate.candidateId });
    reportMessage("Project opening cancelled; the current project is unchanged.");
    return;
  }

  const prepared = await prepareProject(candidate, mainPath);
  if (prepared === null) return;
  if (shown !== null && hasUnsavedWork()) {
    workbenchRoot.inert = true;
    projectSwitchPromptOpen = true;
    let answer: string;
    try {
      answer = await shown.project.services.dialogs.ask({
        message: "Discard unsaved changes?",
        detail: "Keep editing to save them first, or discard them and open another project.",
        choices: [{ id: "keep", label: "Keep editing" }, { id: "discard", label: "Discard changes" }],
        cancel: "keep",
      });
    } catch (error) {
      workbenchRoot.inert = false;
      prepared.workbench.dispose();
      prepared.deactivate();
      await bridge.discardProjectEntry({ candidateId: candidate.candidateId });
      report(error);
      return;
    } finally {
      projectSwitchPromptOpen = false;
    }
    if (answer !== "discard") {
      workbenchRoot.inert = false;
      prepared.workbench.dispose();
      prepared.deactivate();
      await bridge.discardProjectEntry({ candidateId: candidate.candidateId });
      reportMessage("Kept editing; the staged project was not opened.");
      return;
    }
  }

  switchingProject = true;
  workbenchRoot.inert = true;
  let activated: Awaited<ReturnType<EditorBridge["activateProject"]>>;
  try {
    activated = await bridge.activateProject({ candidateId: candidate.candidateId, mainPath, digest: prepared.digest });
  } catch (error) {
    switchingProject = false;
    workbenchRoot.inert = false;
    prepared.workbench.dispose();
    prepared.deactivate();
    await bridge.discardProjectEntry({ candidateId: candidate.candidateId });
    report(error);
    return;
  }
  if (!activated.ok) {
    switchingProject = false;
    workbenchRoot.inert = false;
    prepared.workbench.dispose();
    prepared.deactivate();
    await bridge.discardProjectEntry({ candidateId: candidate.candidateId });
    reportMessage(activated.error.message, "error");
    return;
  }

  const watchWarning = await prepared.activateWatches();
  retire();
  workbenchRoot.append(prepared.element);
  const opening: Shown = {
    project: prepared.project, workbench: prepared.workbench, element: prepared.element,
    activeViewKey: prepared.activeViewKey,
    deactivate: prepared.deactivate, stopWatchingTabs: () => {},
  };
  shown = opening;
  showProjectName(prepared.candidate.project.name);
  opening.stopWatchingTabs = opening.workbench.tabs.subscribe(refreshDocumentCommands);
  refreshDocumentCommands();
  prepared.activateNativeMenu();
  reportMessage(watchWarning ?? `Opened ${prepared.mainPath}.`, watchWarning === null ? "info" : "warning");
  switchingProject = false;
  workbenchRoot.inert = false;
  void refreshRecentProjects().catch(report);
}

async function showEntryNotice(notice: ProjectEntryNotice): Promise<void> {
  if (notice.kind === "rejected") {
    reportMessage(notice.message, "error");
    return;
  }
  await showCandidate(notice.candidate);
}

async function drainEntryQueue(): Promise<void> {
  if (drainingEntryQueue) return;
  drainingEntryQueue = true;
  try {
    while (entryQueue.length > 0) {
      const next = entryQueue.shift()!;
      try { await showEntryNotice(next.notice); }
      catch (error) { report(error); }
      finally { next.done(); }
    }
  } finally {
    drainingEntryQueue = false;
    if (entryQueue.length > 0) void drainEntryQueue();
  }
}

function enqueueEntryNotice(notice: ProjectEntryNotice): Promise<void> {
  return new Promise((done) => {
    const queued = { notice, done };
    if (notice.kind === "candidate" && notice.candidate.requestedMainPath !== null) {
      cancelGameChoice();
      entryQueue.unshift(queued);
    } else {
      entryQueue.push(queued);
    }
    void drainEntryQueue();
  });
}

async function refreshRecentProjects(): Promise<void> {
  recentProjectsRefreshes++;
  recentSelect.setAttribute("aria-busy", "true");
  try {
    const result = await bridge.recentProjects();
    if (!result.ok) {
      reportMessage(result.error.message, "error");
      recentProjects = [];
      recentSelect.replaceChildren(new Option("Choose a recent project…", ""));
      reopenButton.disabled = true;
      return;
    }
    recentProjects = result.value;
    recentSelect.replaceChildren(
      new Option("Choose a recent project…", ""),
      ...recentProjects.map(({ project, label }) => new Option(label, project.id)),
    );
    reopenButton.disabled = true;
    registerHostCommands();
  } finally {
    recentProjectsRefreshes--;
    recentSelect.setAttribute("aria-busy", String(recentProjectsRefreshes > 0));
  }
}

async function reopenRecentProject(): Promise<void> {
  if (switchingProject || projectSwitchPromptOpen || openingProject || hasBlockingModal(true)) return;
  const projectId = recentSelect.value;
  if (!recentProjects.some(({ project }) => project.id === projectId)) {
    reportMessage("Choose a recent project first.", "warning");
    return;
  }
  openingProject = true;
  try {
    const result = await bridge.reopenProject({ projectId });
    if (result.ok) await enqueueEntryNotice({ kind: "candidate", candidate: result.value });
    else reportMessage(result.error.message, "error");
  } finally {
    openingProject = false;
  }
}

async function openFolder(): Promise<void> {
  // A palette command closes the overlay before running, but Preact removes it on the next render.
  if (switchingProject || projectSwitchPromptOpen || openingProject || hasBlockingModal(true)) return;
  openingProject = true;
  try {
    const chosen = await bridge.openProject();
    if (chosen.ok) await enqueueEntryNotice({ kind: "candidate", candidate: chosen.value });
    else if (chosen.error.code !== "unavailable") reportMessage(chosen.error.message, "error");
  } finally {
    openingProject = false;
  }
}

openButton.addEventListener("click", () => {
  if (!switchingProject && !projectSwitchPromptOpen && !hasBlockingModal()) commands.execute("file.openProject");
});
recentSelect.addEventListener("change", () => {
  reopenButton.disabled = !recentProjects.some(({ project }) => project.id === recentSelect.value);
  registerHostCommands();
});
reopenButton.addEventListener("click", () => {
  if (!switchingProject && !projectSwitchPromptOpen && !openingProject && !hasBlockingModal()) commands.execute("file.reopenProject");
});
openGameButton.addEventListener("click", () => { if (!switchingProject && !projectSwitchPromptOpen) commands.execute("game.openSelected"); });
cancelGameChoiceButton.addEventListener("click", () => { if (!switchingProject && !projectSwitchPromptOpen) commands.execute("file.cancelProjectOpen"); });

window.addEventListener("beforeunload", (event) => {
  if (hasUnsavedWork()) event.preventDefault();
});

let initialEntryResolved = false;
let pendingInitialEntryNotices: ProjectEntryNotice[] = [];
bridge.onProjectEntryNotice((notice) => {
  if (!initialEntryResolved) {
    pendingInitialEntryNotices.push(notice);
    return;
  }
  void enqueueEntryNotice(notice).catch(report);
});

void refreshRecentProjects().catch(report);

void bridge.initialProject().then((initial) => {
  if (initial !== null) {
    if (initial.ok) void enqueueEntryNotice({ kind: "candidate", candidate: initial.value }).catch(report);
    else reportMessage(initial.error.message, "error");
  }
}).catch(report).finally(() => {
  initialEntryResolved = true;
  const queued = pendingInitialEntryNotices;
  pendingInitialEntryNotices = [];
  for (const notice of queued) void enqueueEntryNotice(notice).catch(report);
});
