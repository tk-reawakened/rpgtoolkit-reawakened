import { canStoreBrowserProjects, createBrowserProjectStore, createPageDialogs, isBrowserProjectId, createSessionCopy, createWebSettings, createWorkbench, listRecentWebProjects, mountDocumentView, newWebProject, openWebProject, reopenWebProject, webStarterDefinitions, type DocumentView, type UserSettingsStorage, type WebProject, type WebProjectOptions, type Workbench } from "@tk-reawakened/host-web";
import { PAGE_COMMANDS, PROJECT_OPEN_COMMANDS, STORED_PROJECT_COMMANDS, bindCommands, createCommandRegistry, createDocumentIdentity, importProjectArchive, type PageCommandContext, type ProjectOpenCommandContext, type StoredProjectCommandContext, type AnyDocument, type ProjectLayout, projectLayoutOfMain } from "@tk-reawakened/editor-model";
import { firstBoardHelpCommands, mountFirstBoardTutorial, readFirstBoardTipsEnabled, type FirstBoardHelpSurface, type ViewHandle } from "@tk-reawakened/editor-ui";
import type { ProjectHandle, SettingsService } from "@tk-reawakened/platform-services";
import { createWebAudioOutput } from "./audition-output.ts";

const persistentUserSettings: Storage | null = (() => {
  try {
    if (typeof localStorage !== "undefined") return localStorage;
  } catch {
    // This browser does not expose storage to this origin.
  }
  return null;
})();
const userSettingsStorage: UserSettingsStorage = persistentUserSettings ?? (() => {
  const memory = new Map<string, string>();
  return {
    getItem: (key) => memory.get(key) ?? null,
    setItem: (key, value) => { memory.set(key, value); },
    removeItem: (key) => { memory.delete(key); },
  };
})();
const helpSettings: Pick<SettingsService, "get" | "set"> = createWebSettings(null, userSettingsStorage, false);

/**
 * Launching needs this deployment's same-origin runner-web player page (ADR 0022 D8). Programs edit in Monaco with a
 * same-origin classic worker, and the language server runs in another one (story 11.7, ADR 0029): both are scripts the
 * build emits next to this page, so nothing is fetched from another origin and no `blob:` worker is needed.
 */
/** The code editor the page entry (`page.ts`) chose before this module ran; none leaves programs in a plain text area. */
const codeEditor = (globalThis as { __tkrCodeEditor?: WebProjectOptions["codeEditor"] }).__tkrCodeEditor;
const playerOptions = {
  playerUrl: "/packages/runner-web/app/index.html",
  languageWorkerUrl: "./dist/language-worker.js",
  userSettings: userSettingsStorage,
  createAudioOutput: () => createWebAudioOutput({
    audioWorkletUrl: "./dist/audio-worklet.js",
    bundledSoundFontUrl: "./dist/TK-16.sf2",
  }),
  ...(codeEditor === undefined ? {} : { codeEditor }),
};
const status = document.querySelector<HTMLElement>("#host-status")!;
const openingControls = document.querySelector<HTMLFieldSetElement>("#project-open-controls")!;
const settings = document.querySelector<HTMLElement>("#settings")!;
const welcomeHelp = document.querySelector<HTMLElement>("#welcome-help");
const tutorialPanel = document.querySelector<HTMLElement>("#first-board-tutorial");
const tutorialContent = document.querySelector<HTMLElement>("#first-board-tutorial-content");
document.querySelector("#first-board-session-settings")?.toggleAttribute("hidden", persistentUserSettings !== null);
const hostLayout = document.querySelector<HTMLElement>("#editor-host-layout");
const tutorialGuideButton = document.querySelector<HTMLButtonElement>("#first-board-guide");
const dailyTipButton = document.querySelector<HTMLButtonElement>("#daily-tip");
const folderButton = document.querySelector<HTMLButtonElement>("#open-project")!;
const newProjectButton = document.querySelector<HTMLButtonElement>("#new-project")!;
const fileInput = document.querySelector<HTMLInputElement>("#open-session")!;
const gameLabel = document.querySelector<HTMLLabelElement>("#project-game-label")!;
const gameSelect = document.querySelector<HTMLSelectElement>("#project-game")!;
const openSelectedGame = document.querySelector<HTMLButtonElement>("#open-selected-game")!;
const recentLabel = document.querySelector<HTMLLabelElement>("#recent-project-label")!;
const recentSelect = document.querySelector<HTMLSelectElement>("#recent-project")!;
const reopenButton = document.querySelector<HTMLButtonElement>("#reopen-project")!;
const deleteStoredButton = document.querySelector<HTMLButtonElement>("#delete-project")!;
const importButton = document.querySelector<HTMLButtonElement>("#import-project")!;
const importInput = document.querySelector<HTMLInputElement>("#import-project-file")!;
/** A browser that cannot open folders keeps projects in its own storage (ADR 0048); others are unchanged. */
const browserStorage = typeof (window as { showDirectoryPicker?: unknown }).showDirectoryPicker !== "function" && canStoreBrowserProjects();
let storedProjects: readonly ProjectHandle[] = [];
if (browserStorage) {
  folderButton.hidden = true;
  importButton.hidden = false;
  newProjectButton.classList.add("tkr-web-primary-open");
  document.querySelector<HTMLElement>(".tkr-web-workspace")!.dataset.tkrBrowserStorage = "";
  document.querySelector<HTMLElement>("#welcome-text")!.textContent = "Looks like you don't have a game open yet. This browser cannot open folders, so projects are kept in its own storage: create one, reopen one, import a project ZIP, or open one game as a session copy.";
}
const actions = document.querySelector<HTMLElement>("#document-actions")!;
const mirrorElement = document.querySelector<HTMLElement>("#mirror")!;
const mirrorButton = document.querySelector<HTMLButtonElement>("#mirror-view")!;
/** The one project this page shows: its workspace, tabs and mounted workbench. */
interface Shown {
  readonly project: WebProject;
  readonly workbench: Workbench;
  readonly element: HTMLElement;
  readonly unsubscribeTabs: () => void;
  /** Project context shared with every mounted view, including the second view. */
  readonly projectLayout: ProjectLayout;
  readonly main: string;
}
let shown: Shown | null = null;
const mirrors = new Map<AnyDocument, { readonly view: DocumentView; readonly element: HTMLElement }>();
const pendingMirrors = new Set<AnyDocument>();
let mirroredProject: WebProject | null = null;
let mirrorRequested = false;
let mirrorGeneration = 0;
let tutorialView: ViewHandle | null = null;
let tutorialSurface: FirstBoardHelpSurface | null = null;
let tutorialReturnTarget: HTMLElement | null = null;

if (tutorialPanel !== null) {
  tutorialPanel.addEventListener("focusin", (event) => {
    const previous = event.relatedTarget;
    if (previous instanceof HTMLElement && previous !== document.body && !tutorialPanel.contains(previous)) {
      tutorialReturnTarget = previous;
    }
  });
}

function focusTutorialReturnTarget(element: HTMLElement | null): boolean {
  if (element === null || element === document.body || !element.isConnected) return false;
  element.focus();
  return document.activeElement === element;
}

function closeFirstBoardHelp(): void {
  const active = document.activeElement;
  const restoreFocus = active === null || active === document.body || tutorialPanel?.contains(active) === true;
  const target = tutorialReturnTarget;
  tutorialReturnTarget = null;
  tutorialView?.dispose();
  tutorialView = null;
  tutorialSurface = null;
  if (tutorialPanel !== null) tutorialPanel.hidden = true;
  hostLayout?.classList.remove("tkr-web-host-layout-help-open");
  if (!restoreFocus || focusTutorialReturnTarget(target)) return;
  const palette = shown?.element.querySelector<HTMLElement>(".tkr-command-palette-trigger") ?? null;
  if (!focusTutorialReturnTarget(palette)) focusTutorialReturnTarget(tutorialGuideButton);
}

function openFirstBoardHelp(surface: FirstBoardHelpSurface, autofocus = true): void {
  if (tutorialPanel === null || tutorialContent === null) return;
  if (tutorialView !== null && tutorialSurface === surface) return;
  if (tutorialView !== null) tutorialView.dispose();
  const active = document.activeElement;
  if (autofocus && active instanceof HTMLElement && !tutorialPanel.contains(active)) tutorialReturnTarget = active;
  tutorialSurface = surface;
  tutorialPanel.hidden = false;
  hostLayout?.classList.add("tkr-web-host-layout-help-open");
  tutorialView = mountFirstBoardTutorial(tutorialContent, {
    host: "browser",
    surface,
    settings: helpSettings,
    commandRegistry: pageCommands,
    canWrite: shown?.project.services.capabilities.has("folderWrite") ?? false,
    canRun: shown?.project.services.capabilities.has("runGame") ?? false,
    autofocus,
    onClose: closeFirstBoardHelp,
  });
}
void readFirstBoardTipsEnabled(helpSettings).then((enabled) => {
  if (enabled && tutorialView === null) openFirstBoardHelp("tip", false);
});

const pageCommands = createCommandRegistry(firstBoardHelpCommands(openFirstBoardHelp));
tutorialGuideButton?.addEventListener("click", () => { pageCommands.execute("help.firstBoard"); });
dailyTipButton?.addEventListener("click", () => { pageCommands.execute("help.dailyTip"); });


let projectWithChoices: WebProject | null = null;
let openRequest = 0;
interface PendingDocumentOpen {
  count: number;
  closing: Promise<void> | undefined;
  readonly abandonedDocuments: AnyDocument[];
}
/** Opens are scoped to a workspace instance, not just its stable project id. */
const pendingDocumentOpens = new WeakMap<WebProject["workspace"], Map<string, PendingDocumentOpen>>();
const pendingProjectUses = new WeakMap<WebProject["workspace"], number>();
const retiredProjects = new WeakSet<WebProject>();
let commitQueue: Promise<void> = Promise.resolve();
interface PendingShownOpen {
  count: number;
  restoreActive: string | null;
  readonly retainedKeys: Set<string>;
  readonly openCounts: Map<string, number>;
  readonly deferredWorkbench: Shown[];
}
/** Same-workspace opens mutate the visible tabs; retain a stable rollback target across overlap. */
const pendingShownOpens = new WeakMap<WebProject["workspace"], PendingShownOpen>();

function retainProjectUse(project: WebProject): void {
  const workspace = project.workspace;
  pendingProjectUses.set(workspace, (pendingProjectUses.get(workspace) ?? 0) + 1);
}

function releaseProjectUse(project: WebProject): void {
  const workspace = project.workspace;
  const remaining = (pendingProjectUses.get(workspace) ?? 1) - 1;
  if (remaining > 0) pendingProjectUses.set(workspace, remaining);
  else pendingProjectUses.delete(workspace);
  retireProjectIfUnowned(project);
}

function retireProjectIfUnowned(project: WebProject): void {
  if (retiredProjects.has(project) || pendingProjectUses.has(project.workspace)) return;
  if (shown?.project.workspace === project.workspace || projectWithChoices?.workspace === project.workspace) return;
  retiredProjects.add(project);
  project.deactivate();
}
function beginShownOpen(current: Shown, identityKey: string): PendingShownOpen {
  const workspace = current.project.workspace;
  let pending = pendingShownOpens.get(workspace);
  if (pending === undefined) {
    const snapshot = current.workbench.tabs.getSnapshot();
    pending = {
      count: 0,
      restoreActive: snapshot.active,
      retainedKeys: new Set(snapshot.tabs.map((tab) => tab.key)),
      openCounts: new Map(),
      deferredWorkbench: [],
    };
    pendingShownOpens.set(workspace, pending);
  }
  pending.count += 1;
  pending.openCounts.set(identityKey, (pending.openCounts.get(identityKey) ?? 0) + 1);
  return pending;
}

function finishShownOpen(workspace: WebProject["workspace"], identityKey: string, pending: PendingShownOpen): void {
  const openCount = (pending.openCounts.get(identityKey) ?? 1) - 1;
  if (openCount > 0) pending.openCounts.set(identityKey, openCount);
  else pending.openCounts.delete(identityKey);
  pending.count -= 1;
  if (pending.count > 0) return;
  pendingShownOpens.delete(workspace);
  for (const deferred of pending.deferredWorkbench) disposeShown(deferred);
}

async function rollbackShownOpen(current: Shown, identityKey: string, pending: PendingShownOpen): Promise<boolean> {
  const tabs = current.workbench.tabs;
  let canAbandonDocument = !tabs.getSnapshot().tabs.some((tab) => tab.key === identityKey);
  if (!canAbandonDocument
    && !pending.retainedKeys.has(identityKey)
    && pending.openCounts.get(identityKey) === 1) {
    try {
      await tabs.close(identityKey);
    } catch {}
  }
  const snapshot = tabs.getSnapshot();
  const restoreKey = snapshot.tabs.some((tab) => tab.key === pending.restoreActive)
    ? pending.restoreActive
    : snapshot.tabs.find((tab) => pending.retainedKeys.has(tab.key))?.key ?? null;
  if (restoreKey !== null) tabs.activate(restoreKey);
  return canAbandonDocument;
}

async function serializeCommit(commit: () => Promise<void>): Promise<void> {
  const previous = commitQueue;
  let release!: () => void;
  commitQueue = new Promise<void>((resolve) => { release = resolve; });
  await previous;
  try {
    await commit();
  } finally {
    release();
  }
}

function beginProjectOpen(message: string): number {
  const request = ++openRequest;
  openingControls.disabled = true;
  openingControls.ariaBusy = "true";
  status.textContent = message;
  publishPageCommands();
  return request;
}

function finishProjectOpen(request: number): void {
  if (request !== openRequest) return;
  openingControls.disabled = false;
  openingControls.ariaBusy = "false";
  publishPageCommands();
}

/** Open a project folder. The welcome button and the palette run it as `file.openProject` (ADR 0038). */
function runOpenProjectFolder(): void {
  const request = beginProjectOpen("Opening project folder…");
  void (async () => {
    const project = await openWebProject(playerOptions);
    if (request !== openRequest) {
      if (project) retireProjectIfUnowned(project);
      return;
    }
    if (!project) {
      status.textContent = "A persistent project folder could not be registered. Open a .gam session copy instead; folder changes will not be saved.";
      return;
    }
    await openProjectGame(project, request);
  })().catch((error: unknown) => { if (request === openRequest) showFailure(error); })
    .finally(() => finishProjectOpen(request));
}

/** Make a new project with the wizard. The welcome button and the palette run it as `file.newProject` (ADR 0038). */
function runNewProject(): void {
  const request = beginProjectOpen("Opening new-project setup…");
  void (async () => {
    const result = await newWebProject({ ...playerOptions, element: document.querySelector("main")!, starters: webStarterDefinitions() });
    if (request !== openRequest) {
      if (result.ok) retireProjectIfUnowned(result.project);
      return;
    }
    if (!result.ok) {
      status.textContent = result.message;
      return;
    }
    await openCreatedProject(result.project, result.mainPath, request);
    void keepStoredProject(result.project);
  })().catch((error: unknown) => { if (request === openRequest) showFailure(error); })
    .finally(() => finishProjectOpen(request));
}

/** Reopen the chosen recent project. The welcome button and the palette run it as `file.reopenProject` (ADR 0038). */
function runReopenProject(): void {
  const request = beginProjectOpen("Reopening project…");
  void (async () => {
    const project = await reopenWebProject(recentSelect.value, playerOptions);
    if (request !== openRequest) {
      if (project) retireProjectIfUnowned(project);
      return;
    }
    if (!project) {
      status.textContent = "This project could not be reopened. Select its folder again or open a .gam session copy.";
      return;
    }
    await openProjectGame(project, request);
  })().catch((error: unknown) => { if (request === openRequest) showFailure(error); })
    .finally(() => finishProjectOpen(request));
}

folderButton.addEventListener("click", () => { pageCommands.execute("file.openProject"); });
newProjectButton.addEventListener("click", () => { pageCommands.execute("file.newProject"); });
reopenButton.addEventListener("click", () => { pageCommands.execute("file.reopenProject"); });

recentSelect.addEventListener("change", showDeleteStored);

/** The welcome screen's project actions, bound to what the page can do now (ADR 0038). */
function projectOpenContext(): ProjectOpenCommandContext {
  return {
    canOpenFolder: browserStorage ? "This browser cannot open folders; reopen a project from its storage or make a new one" : true,
    canReopen: recentSelect.options.length > 0 || "No project has been opened here yet",
    openFolder: runOpenProjectFolder,
    newProject: runNewProject,
    reopenProject: runReopenProject,
  };
}

/** The actions on browser storage projects, in the palette with the help commands whether or not a project is open. */
function storeContext(): StoredProjectCommandContext {
  return {
    offered: browserStorage || "This browser opens folders, so your projects are folders on your computer",
    busy: openingControls.disabled,
    storedProjects: storedProjects.length,
    importArchive: () => importInput.click(),
    deleteProject: () => { void deleteStoredProject().catch(showFailure); },
  };
}
/** The page's frame actions, bound to the open project and active document now (ADR 0038). */
function pageCommandContext(): PageCommandContext {
  const current = shown;
  const hasDocument = current !== null && activeDocument(current) !== null;
  const noDocument = "No document is open";
  return {
    // The visible fieldset blocks competing clicks. Opens are still allowed to overlap deliberately: the page tracks
    // each request and rolls the older candidate back, so this command has no "already opening" guard.
    canOpenSelectedGame: projectWithChoices === null ? "No project with a game list is open"
      : gameSelect.value === "" ? "Select a game to open first" : true,
    canSaveAll: current === null ? "No project is open" : true,
    canSaveAs: hasDocument ? true : noDocument,
    canRevert: hasDocument ? true : noDocument,
    canClose: hasDocument ? true : noDocument,
    canUndo: hasDocument ? true : noDocument,
    canRedo: hasDocument ? true : noDocument,
    openSelectedGame: runOpenSelectedGame,
    saveAll: runSaveAll,
    saveAs: runSaveAs,
    revert: runRevert,
    close: runClose,
    undo: runUndo,
    redo: runRedo,
    toggleSecondView: runToggleSecondView,
  };
}
function publishPageCommands(): void {
  pageCommands.registerMany(bindCommands(STORED_PROJECT_COMMANDS, storeContext));
  pageCommands.registerMany(bindCommands(PROJECT_OPEN_COMMANDS, projectOpenContext));
  pageCommands.registerMany(bindCommands(PAGE_COMMANDS, pageCommandContext));
}
publishPageCommands();
importButton.addEventListener("click", () => { pageCommands.execute("project.importArchive"); });
deleteStoredButton.addEventListener("click", () => { pageCommands.execute("project.deleteStored"); });

importInput.addEventListener("change", () => {
  const file = importInput.files?.[0];
  if (!file) return;
  importInput.value = "";
  const request = beginProjectOpen(`Importing ${file.name}…`);
  void (async () => {
    const imported = await importProjectArchive({ store: createBrowserProjectStore(), fileName: file.name, bytes: new Uint8Array(await file.arrayBuffer()) });
    // The list is read again first: it is what reopening finds the new project in.
    await refreshRecentProjects();
    if (request !== openRequest) return;
    if (!imported.ok) {
      status.textContent = imported.message;
      return;
    }
    const project = await reopenWebProject(imported.project.id, playerOptions);
    if (!project) {
      status.textContent = `${imported.project.name} was imported but could not be opened. Reopen it from Recent project.`;
      return;
    }
    await openProjectGame(project, request);
    void keepStoredProject(project);
  })().catch((error: unknown) => { if (request === openRequest) showFailure(error); })
    .finally(() => finishProjectOpen(request));
});

/** The open project is never offered: deleting it would leave its editors writing to nothing. */
async function deleteStoredProject(): Promise<void> {
  const store = createBrowserProjectStore();
  const listed = await store.list();
  if (!listed.ok) {
    status.textContent = listed.error.message;
    return;
  }
  const openId = shown?.project.project.id ?? projectWithChoices?.project.id;
  const others = listed.value.filter((project) => project.id !== openId);
  if (others.length === 0) {
    status.textContent = "The only project in browser storage is the open one. Reload the page, then delete it.";
    return;
  }
  const dialogs = createPageDialogs(document);
  // On the welcome page the selected recent project is the one meant; with a project open, ask which.
  let target = shown === null ? others.find((project) => project.id === recentSelect.value) : undefined;
  if (target === undefined) {
    const chosen = await dialogs.ask({
      message: "Delete which browser project?",
      detail: "Projects kept in this browser's storage. You are asked again before anything is removed.",
      choices: [...others.map((project) => ({ id: project.id, label: project.name })), { id: "", label: "Cancel" }],
      cancel: "",
    });
    target = others.find((project) => project.id === chosen);
  }
  if (target === undefined) return;
  const answer = await dialogs.ask({
    message: `Delete "${target.name}" from this browser?`,
    detail: "Every file in the project is removed, here and in any other tab. This cannot be undone. To keep a copy, cancel, open the project and download a project ZIP first.",
    choices: [{ id: "delete", label: "Delete project" }, { id: "cancel", label: "Cancel" }],
    cancel: "cancel",
  });
  if (answer !== "delete") return;
  const removed = await store.remove(target.id);
  await refreshRecentProjects();
  status.textContent = removed.ok ? `Deleted ${target.name}.` : removed.error.message;
}

/**
 * Ask the browser not to delete its storage, and say so when it will not promise. Nothing waits for the answer: a browser
 * may ask the person, who may never reply.
 */
async function keepStoredProject(project: WebProject): Promise<void> {
  if (!isBrowserProjectId(project.project.id)) return;
  const kept = await createBrowserProjectStore().keep();
  if (shown?.project !== project || (kept.ok && kept.value)) return;
  status.textContent = `This browser may delete ${project.project.name} from its storage. Download a project ZIP (project menu) to keep a copy.`;
}

void refreshRecentProjects().catch(showFailure);

function runOpenSelectedGame(): void {
  const project = projectWithChoices;
  const path = gameSelect.value;
  if (!project || !path) return;
  const request = beginProjectOpen(`Opening ${path}…`);
  void show(project, path, request).then(() => { if (request === openRequest) hideProjectChoices(); })
    .catch((error: unknown) => { if (request === openRequest) showFailure(error); })
    .finally(() => finishProjectOpen(request));
}
openSelectedGame.addEventListener("click", () => { pageCommands.execute("game.openSelected"); });
async function refreshRecentProjects(): Promise<void> {
  const projects = await listRecentWebProjects();
  recentSelect.replaceChildren();
  if (!projects) {
    recentLabel.hidden = true;
    recentSelect.hidden = true;
    reopenButton.hidden = true;
    deleteStoredButton.hidden = true;
    return;
  }
  recentSelect.replaceChildren(...projects.map((project: ProjectHandle) => {
    const option = document.createElement("option");
    option.value = project.id;
    option.textContent = isBrowserProjectId(project.id) ? `${project.name} (browser storage)` : project.name;
    return option;
  }));
  const hasProjects = projects.length > 0;
  recentLabel.hidden = !hasProjects;
  recentSelect.hidden = !hasProjects;
  reopenButton.hidden = !hasProjects;
  storedProjects = projects.filter((project) => isBrowserProjectId(project.id));
  showDeleteStored();
  publishPageCommands();
}

function showDeleteStored(): void {
  deleteStoredButton.hidden = !isBrowserProjectId(recentSelect.value);
}

/** Open the main file a new project was just made with; the project holds nothing else the person has not seen. */
async function openCreatedProject(project: WebProject, mainPath: string, request: number): Promise<void> {
  retainProjectUse(project);
  try {
    hideProjectChoices();
    await refreshRecentProjects();
    if (request !== openRequest) return;
    await show(project, mainPath, request);
  } finally {
    releaseProjectUse(project);
  }
}

async function openProjectGame(project: WebProject, request: number): Promise<void> {
  retainProjectUse(project);
  try {
    hideProjectChoices();
    await refreshRecentProjects();
    if (request !== openRequest) return;
    const paths = await projectGames(project);
    if (request !== openRequest) return;
    if (paths.length === 0) {
      status.textContent = "The selected folder has no .gam files.";
      return;
    }
    if (paths.length > 1) {
      projectWithChoices = project;
      gameSelect.replaceChildren(...paths.map((path) => {
        const option = document.createElement("option");
        option.value = path;
        option.textContent = path;
        return option;
      }));
      gameLabel.hidden = false;
      gameSelect.hidden = false;
      openSelectedGame.hidden = false;
      status.textContent = `${paths.length} games found; select the game to open.`;
      return;
    }
    await show(project, paths[0]!, request);
  } finally {
    releaseProjectUse(project);
  }
}


fileInput.addEventListener("change", () => {
  const file = fileInput.files?.[0];
  if (!file) return;
  // Retrying the same file after declining an unsaved-changes prompt must fire change again.
  fileInput.value = "";
  const request = beginProjectOpen(`Opening ${file.name}…`);
  void (async () => {
    const bytes = new Uint8Array(await file.arrayBuffer());
    if (request !== openRequest) return;
    hideProjectChoices();
    await show(createSessionCopy(file.name, bytes, playerOptions), file.name, request);
  })().catch((error: unknown) => { if (request === openRequest) showFailure(error); })
    .finally(() => finishProjectOpen(request));
});

async function projectGames(project: WebProject): Promise<string[]> {
  const pending = [""];
  const games: string[] = [];
  while (pending.length > 0) {
    const folder = pending.pop()!;
    const listed = await project.services.fs.list(folder);
    if (!listed.ok) throw new Error(listed.error.message);
    for (const entry of listed.value) {
      const path = folder === "" ? entry.name : `${folder}/${entry.name}`;
      if (entry.kind === "directory") pending.push(path);
      else if (entry.kind === "file" && entry.name.toLowerCase().endsWith(".gam")) games.push(path);
    }
  }
  return games.sort();
}

function hideProjectChoices(): void {
  const previous = projectWithChoices;
  projectWithChoices = null;
  gameLabel.hidden = true;
  gameSelect.hidden = true;
  openSelectedGame.hidden = true;
  gameSelect.replaceChildren();
  if (previous !== null) retireProjectIfUnowned(previous);
}

async function show(project: WebProject, path: string, request: number): Promise<void> {
  retainProjectUse(project);
  try {
    if (request === openRequest) await showProject(project, path, request);
  } finally {
    releaseProjectUse(project);
  }
}

async function showProject(project: WebProject, path: string, request: number): Promise<void> {
  const identityKey = createDocumentIdentity(project.project.id, path).key;
  const previousAtStart = shown;
  if (previousAtStart?.project.workspace === project.workspace) {
    await showInShownWorkbench(previousAtStart, project, path, request, identityKey);
    return;
  }

  const element = document.createElement("section");
  element.hidden = true;
  settings.append(element);
  const projectLayout = await projectLayoutOfMain(project.services.fs, project.project.id, path);
  const workbench = createWorkbench(project, element, {
    projectLayout,
    main: path,
    helpCommands: pageCommands,
    onActiveBoardView: () => {
      if (shown?.project.workspace === project.workspace) updateActions(shown);
    },
  });
  let candidate!: Shown;
  const unsubscribeTabs = workbench.tabs.subscribe(() => updateActions(candidate));
  candidate = { project, workbench, element, unsubscribeTabs, projectLayout, main: path };
  let openedDocument: AnyDocument | undefined;
  try {
    await beginDocumentOpen(project.workspace, identityKey);
    if (request === openRequest) await workbench.openPath(path);
    openedDocument = project.workspace.documents().find((item) => item.identity.key === identityKey);
    if (request === openRequest && !workbench.tabs.getSnapshot().tabs.some((tab) => tab.key === identityKey)) {
      throw new Error(`Could not open ${path} as a registered Toolkit document.`);
    }
  } catch (error) {
    openedDocument ??= project.workspace.documents().find((item) => item.identity.key === identityKey);
    await discardCandidate(candidate, openedDocument, identityKey);
    throw error;
  }
  if (request !== openRequest) {
    await discardCandidate(candidate, openedDocument, identityKey);
    return;
  }

  let committed = false;
  try {
    await serializeCommit(async () => {
      if (request !== openRequest) return;
      const previous = shown;
      if (previous !== null && previous.project.workspace === project.workspace) {
        for (const tab of previous.workbench.tabs.getSnapshot().tabs) {
          if (workbench.tabs.getSnapshot().tabs.some((candidateTab) => candidateTab.key === tab.key)) continue;
          await workbench.openPath(tab.path);
          if (request !== openRequest) return;
          if (!workbench.tabs.getSnapshot().tabs.some((candidateTab) => candidateTab.key === tab.key)) {
            throw new Error(`Could not preserve open document ${tab.path}.`);
          }
        }
        workbench.tabs.activate(identityKey);
      }

      if (previous !== null) {
        const splitPath = previous.workbench.splitDocument()?.identity.path ?? path;
        const closedPaths: string[] = [];
        try {
          for (const tab of [...previous.workbench.tabs.getSnapshot().tabs]) {
            const closed = await previous.workbench.tabs.close(tab.key);
            if (!closed.closed || request !== openRequest) {
              await restoreClosedTabs(previous, closedPaths);
              if (request === openRequest && !closed.closed) {
                const previousPath = previous.workbench.tabs.getSnapshot().tabs[0]?.path ?? tab.path;
                status.textContent = closed.reason === "cancelled"
                  ? `${previousPath} is still open; ${path} was not opened.`
                  : `${previousPath} is still open: ${closed.failure.message}`;
              }
              return;
            }
            closedPaths.push(tab.path);
          }
          const splitClosed = await previous.workbench.closeSplitView();
          if (!splitClosed.closed || request !== openRequest) {
            await restoreClosedTabs(previous, closedPaths);
            if (request === openRequest && !splitClosed.closed) {
              status.textContent = splitClosed.reason === "cancelled"
                ? `${splitPath} is still open; ${path} was not opened.`
                : `${splitPath} is still open: ${splitClosed.failure.message}`;
            }
            return;
          }
        } catch (error) {
          await restoreClosedTabs(previous, closedPaths);
          throw error;
        }
      }
      if (request !== openRequest) return;
      replaceShown(candidate);
      status.textContent = projectStatus(project, path);
      committed = true;
    });
  } catch (error) {
    await discardCandidate(candidate, openedDocument, identityKey);
    throw error;
  }
  if (!committed) {
    await discardCandidate(candidate, openedDocument, identityKey);
    return;
  }
  await finishDocumentOpen(project.workspace, identityKey);
}

async function showInShownWorkbench(
  current: Shown,
  project: WebProject,
  path: string,
  request: number,
  identityKey: string,
): Promise<void> {
  const workspace = current.project.workspace;
  const pending = beginShownOpen(current, identityKey);
  let openedDocument: AnyDocument | undefined;
  try {
    await beginDocumentOpen(workspace, identityKey);
    if (request !== openRequest) return;
    await current.workbench.openPath(path);
    openedDocument = workspace.documents().find((item) => item.identity.key === identityKey);
    if (!current.workbench.tabs.getSnapshot().tabs.some((tab) => tab.key === identityKey)) {
      throw new Error(`Could not open ${path} as a registered Toolkit document.`);
    }
    if (request !== openRequest) {
      if (await rollbackShownOpen(current, identityKey, pending) && openedDocument !== undefined) {
        abandonCandidate(project, openedDocument, identityKey);
      }
      return;
    }
    pending.retainedKeys.add(identityKey);
    pending.restoreActive = identityKey;
    status.textContent = projectStatus(project, path);
  } catch (error) {
    openedDocument ??= workspace.documents().find((item) => item.identity.key === identityKey);
    if (await rollbackShownOpen(current, identityKey, pending) && openedDocument !== undefined) {
      abandonCandidate(project, openedDocument, identityKey);
    }
    throw error;
  } finally {
    finishShownOpen(workspace, identityKey, pending);
    await finishDocumentOpen(workspace, identityKey);
  }
}

async function discardCandidate(candidate: Shown, openedDocument: AnyDocument | undefined, identityKey: string): Promise<void> {
  candidate.unsubscribeTabs();
  candidate.workbench.dispose();
  candidate.element.remove();
  if (openedDocument !== undefined) abandonCandidate(candidate.project, openedDocument, identityKey);
  await finishDocumentOpen(candidate.project.workspace, identityKey);
}

/**
 * The status message after a document opens (story 11.30). The project's name is on the header's project menu, so the
 * line says only what happened; a session copy keeps its warning, because its changes are not written anywhere.
 */
function projectStatus(project: WebProject, path: string): string {
  if (project.sessionCopy) return `Opened ${path} as a session copy; changes stay in memory.`;
  return isBrowserProjectId(project.project.id) ? `Opened ${path}. It is kept in browser storage.` : `Opened ${path}.`;
}

async function beginDocumentOpen(workspace: WebProject["workspace"], identityKey: string): Promise<void> {
  let opens = pendingDocumentOpens.get(workspace);
  if (opens === undefined) {
    opens = new Map();
    pendingDocumentOpens.set(workspace, opens);
  }
  let pending = opens.get(identityKey);
  if (pending === undefined) {
    pending = { count: 0, closing: undefined, abandonedDocuments: [] };
    opens.set(identityKey, pending);
  }
  pending.count += 1;
  if (pending.closing !== undefined) await pending.closing.catch(() => {});
}

function shownOwnsDocument(workspace: WebProject["workspace"], identityKey: string): boolean {
  return shown?.project.workspace === workspace
    && shown.workbench.tabs.getSnapshot().tabs.some((tab) => tab.key === identityKey);
}

async function finishDocumentOpen(workspace: WebProject["workspace"], identityKey: string): Promise<void> {
  const opens = pendingDocumentOpens.get(workspace);
  const pending = opens?.get(identityKey);
  if (opens === undefined || pending === undefined) return;
  pending.count -= 1;
  if (pending.count > 0) return;
  while (pending.abandonedDocuments.length > 0) {
    const abandoned = pending.abandonedDocuments.pop()!;
    if (shownOwnsDocument(workspace, identityKey)) {
      // Let the workspace confirm the new view lease before discarding this stale cleanup entry.
      try { await workspace.close(abandoned); } catch {}
      continue;
    }
    const closing = workspace.close(abandoned).then((result) => {
      if (!result.closed) throw new Error(`Could not close abandoned document ${abandoned.identity.path}.`);
    });
    pending.closing = closing;
    try {
      await closing;
    } catch {
      pending.abandonedDocuments.push(abandoned);
      return;
    } finally {
      pending.closing = undefined;
    }
    if (pending.count > 0) return;
  }
  opens.delete(identityKey);
  if (opens.size === 0) pendingDocumentOpens.delete(workspace);
}

function abandonCandidate(project: WebProject, document: AnyDocument, identityKey: string): void {
  const pending = pendingDocumentOpens.get(project.workspace)?.get(identityKey);
  if (pending !== undefined && !pending.abandonedDocuments.includes(document)) {
    pending.abandonedDocuments.push(document);
  }
}

async function restoreClosedTabs(previous: Shown, paths: readonly string[]): Promise<void> {
  for (const path of paths) await previous.workbench.openPath(path);
}



function disposeShown(current: Shown): void {
  current.unsubscribeTabs();
  current.workbench.dispose();
  current.element.remove();
}

function replaceShown(next: Shown | null): void {
  const previous = shown;
  shown = next;
  syncMirror();

  if (next !== null) next.element.hidden = false;
  actions.hidden = activeDocument(next) === null;
  if (previous !== null && previous !== next) {
    const pending = pendingShownOpens.get(previous.project.workspace);
    if (pending !== undefined && pending.count > 0) {
      previous.element.hidden = true;
      pending.deferredWorkbench.push(previous);
    } else {
      disposeShown(previous);
    }
    if (next?.project.workspace !== previous.project.workspace) retireProjectIfUnowned(previous.project);
  }
  if (previous !== next) {
    if (welcomeHelp !== null) welcomeHelp.hidden = next !== null;
    if (tutorialView !== null) closeFirstBoardHelp();
  }
  publishPageCommands();
}

function activeDocument(current: Shown | null): AnyDocument | null {
  return current?.workbench.activeDocument() ?? null;
}

function updateActions(current: Shown): void {
  if (shown !== current) return;
  actions.hidden = activeDocument(current) === null;
  syncMirror();
  publishPageCommands();
}

function syncMirror(): void {
  const current = shown;
  const active = activeDocument(current);
  const project = current?.project ?? null;
  const visible = active !== null && project !== null && mirrorRequested;
  mirrorElement.hidden = !visible;
  mirrorButton.setAttribute("aria-pressed", String(mirrorRequested));
  // Drafts belong to the mounted form, not its shared document. Keep battle forms mounted when their second view is
  // hidden or another tab is selected; detach their container so hidden controls are neither focusable nor discoverable.
  const documents = mirrors.size === 0 || mirroredProject !== project ? undefined : project?.workspace.documents();
  for (const [document, mirror] of mirrors) {
    const draftForm = document.kind === "special-move" || document.kind === "status-effect";
    if (documents?.includes(document) !== true ||
        (!draftForm && (!visible || document !== active))) {
      mirror.view.dispose();
      mirror.element.remove();
      mirrors.delete(document);
    }
  }
  mirroredProject = project;
  if (!visible || current === null || active === null || project === null) {
    mirrorGeneration += 1;
    mirrorElement.replaceChildren();
    return;
  }
  const mirror = mirrors.get(active);
  if (mirror === undefined) {
    if (pendingMirrors.has(active)) return;
    const element = mirrorElement.ownerDocument.createElement("div");
    mirrorElement.replaceChildren(element);
    pendingMirrors.add(active);
    const generation = ++mirrorGeneration;
    void current.workbench.ownerForDocumentPath(active.identity.path).then((owner) => {
      pendingMirrors.delete(active);
      if (generation !== mirrorGeneration || shown !== current || !mirrorRequested ||
          activeDocument(current) !== active || mirrors.has(active)) {
        element.remove();
        if (shown === current && mirrorRequested && activeDocument(current) === active && !mirrors.has(active)) syncMirror();
        return;
      }
      const view = mountDocumentView(project, active, element, owner.layout, undefined, undefined, owner.mainPath,
        undefined, undefined, current.workbench.auditionForDocument(active));
      mirrors.set(active, { view, element });
      syncMirror();
    }).catch((error: unknown) => {
      pendingMirrors.delete(active);
      element.remove();
      if (shown === current) showFailure(error);
    });
  } else if (mirror.element.parentElement !== mirrorElement) {
    mirrorElement.replaceChildren(mirror.element);
    mirror.view.refreshAssets?.();
  }
}

function runToggleSecondView(): void {
  mirrorRequested = !mirrorRequested;
  syncMirror();
}
mirrorButton.addEventListener("click", () => { pageCommands.execute("view.secondView"); });

function activeCommand(action: (current: Shown, document: AnyDocument) => Promise<string | null> | string | null): () => void {
  return () => {
    const current = shown;
    const active = activeDocument(current);
    if (current === null || active === null) return;
    void Promise.resolve(action(current, active))
      .then((message) => { if (message !== null && shown === current) status.textContent = message; })
      .catch((error: unknown) => { if (shown === current) showFailure(error); });
  };
}

const undoActive = activeCommand(async ({ project }, active) => {
  if (active.kind === "program") await project.workspace.pendingEdits(active).settle();
  const undone = active.kind === "program" ? active.undo() : project.workspace.undo(active);
  return undone.ok ? null : "Nothing to undo.";
});
const redoActive = activeCommand(async ({ project }, active) => {
  if (active.kind === "program") await project.workspace.pendingEdits(active).settle();
  const redone = active.kind === "program" ? active.redo() : project.workspace.redo(active);
  return redone.ok ? null : "Nothing to redo.";
});
const saveActive = activeCommand(async (current, active) => {
  // Typing a code editor has buffered is handed to the document first (#2613): a save never leaves out the last words.
  await current.project.workspace.pendingEdits(active).settle();
  const saved = await active.save();
  return saved.ok ? null : saved.failure.message;
});

function runUndo(): void { undoActive(); }
function runRedo(): void { redoActive(); }

window.addEventListener("keydown", (event) => {
  if (event.defaultPrevented || event.isComposing || event.altKey || !(event.ctrlKey || event.metaKey)) return;
  const key = event.key.toLowerCase();
  const save = key === "s" && !event.shiftKey;
  const undo = key === "z" && !event.shiftKey;
  const redo = key === "z" && event.shiftKey || key === "y" && !event.shiftKey;
  if (!save && !undo && !redo) return;
  // A window listener receives keys from modal overlays even though the background workbench is inert.
  if (document.querySelector('[role="dialog"][aria-modal="true"], dialog:modal') !== null) {
    if (save) event.preventDefault();
    return;
  }
  const target = event.target;
  if (!save && target instanceof HTMLElement
    && (target instanceof HTMLInputElement || target instanceof HTMLTextAreaElement || target.isContentEditable)) return;
  if (activeDocument(shown) === null) return;
  event.preventDefault();
  if (save) saveActive();
  else if (undo) pageCommands.execute("edit.undo");
  else pageCommands.execute("edit.redo");
});
const saveAsActive = activeCommand(async (current, active) => {
  const sourceView = current.workbench.activeView();
  if (sourceView === null || sourceView.document !== active) return "The active document view is no longer available.";
  const saved = await current.project.workspace.saveAs(active);
  if (!saved.ok) return saved.reason === "cancelled" ? null : saved.failure.message;
  if (shown !== current) return null;
  const sourceClosed = saved.document === active
    ? { closed: true }
    : await sourceView.close();
  if (shown !== current) return null;
  const openProblem = await current.workbench.openDocument(saved.document);
  if (openProblem !== null) return openProblem;
  const sourceNotice = sourceClosed.closed ? "" : ` The source ${active.identity.path} remains open.`;
  return `${current.project.project.name}: ${saved.document.identity.path} (saved as a copy of ${active.identity.path}).${sourceNotice}`;
});
function runSaveAs(): void { saveAsActive(); }

function runSaveAll(): void {
  const current = shown;
  if (current === null) return;
  void current.project.workspace.saveAll().then((results) => {
    if (shown !== current) return;
    if (results.length === 0) {
      status.textContent = "Nothing to save.";
      return;
    }
    status.textContent = results.map(({ document, result }) => (result.ok ? `Saved ${document}.` : result.failure.message)).join(" ");
  }).catch((error: unknown) => { if (shown === current) showFailure(error); });
}

const revertActive = activeCommand(async (current, active) => {
  const reverted = await current.project.workspace.revert(active);
  if (reverted.ok) return `Reverted ${active.identity.path} to the version on disk.`;
  return reverted.reason === "cancelled" ? null : reverted.failure.message;
});
function runRevert(): void { revertActive(); }

function runClose(): void {
  const current = shown;
  const view = current?.workbench.activeView() ?? null;
  if (current === null || view === null) return;
  const active = view.document;
  void view.close().then((closed) => {
    if (shown !== current) return;
    if (!closed.closed) {
      if (closed.reason !== "cancelled") status.textContent = `${active.identity.path} is still open: ${closed.failure.message}`;
      return;
    }
    updateActions(current);
    if (current.workbench.activeDocument() === null) status.textContent = "No document open.";
  }).catch((error: unknown) => { if (shown === current) showFailure(error); });
}

document.querySelector<HTMLButtonElement>("#undo")!.addEventListener("click", () => { pageCommands.execute("edit.undo"); });
document.querySelector<HTMLButtonElement>("#redo")!.addEventListener("click", () => { pageCommands.execute("edit.redo"); });
document.querySelector<HTMLButtonElement>("#save-as")!.addEventListener("click", () => { pageCommands.execute("file.saveAs"); });
document.querySelector<HTMLButtonElement>("#save-all")!.addEventListener("click", () => { pageCommands.execute("file.saveAll"); });
document.querySelector<HTMLButtonElement>("#revert")!.addEventListener("click", () => { pageCommands.execute("file.revert"); });
document.querySelector<HTMLButtonElement>("#close")!.addEventListener("click", () => { pageCommands.execute("file.close"); });

// Leaving the page closes the document too: the browser asks first while there is unsaved work (D3.6).
window.addEventListener("beforeunload", (event) => {
  // Text a field holds and its document does not is unsaved work too, even when the document itself is clean.
  if (shown?.project.workspace.documents().some((document) => document.getSnapshot().dirty || shown?.project.workspace.pendingEdits(document).holdsDraft())) event.preventDefault();
});

function showFailure(error: unknown): void {
  status.textContent = error instanceof Error ? error.message : String(error);
}

window.addEventListener("pagehide", () => {
  openRequest += 1;
  finishProjectOpen(openRequest);
  replaceShown(null);
}, { once: true });
