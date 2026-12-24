import { webCheckpointCreationRevalidator, webCheckpointEnvironment } from "./checkpoints.ts";
import { checkpointArtworkSourceRevision } from "./artwork-source-checkpoint.ts";
import { createAnimationAuthoring, asAnimationDocument, createDocumentIdentity, projectLayoutOwnerForDocumentPath, type AnimationCommand, createCheckpointGroups, createDocumentWorkspace, createPreferences, editorPreferencesFrom, previewBoard, programPreferencesFrom, previewTileAnimation, previewTileBitmap, resolveDocumentPath, type AnyDocument, type CheckpointGroups, type DocumentViewLease, type DocumentWorkspace, type Preferences, type ProjectLayout, type ProjectLayoutOwner, type WorkspaceOpenResult, boardPreviewRootForLayout } from "@tk-reawakened/editor-model";
import { createTileDestinationService, growTilesetSheet, saveTilesetSheetBrush, type TileDestinationService, type TilesetArtDocument, type TilesetSheetBrushAction, type TilesetSheetGrowthAction } from "@tk-reawakened/editor-model";
import type { AudioOutputApi, Capability, ClipboardService, DialogService, FileSystemService, ImageExportService, LanguageService, NativeMenuService, OutsideFile, PackageExportService, PlatformResult, PlatformServices, ProjectHandle, ReadSignal } from "@tk-reawakened/platform-services";
import { audioOutputFromApi, bindProjectFileSystem, clipboardFromApi, createGitScmService, platformError, platformOk } from "@tk-reawakened/platform-services";
import { createBrowserSession, mount, type AnimationViewDocument, type ArtworkSourceViewDocument, type AuditionPanel, type BattleBackgroundViewDocument, type BoardPreferencesSource, type BoardViewDocument, type BrowserSession, type NativeClipViewDocument, type NativeGeometryViewDocument, type NativeSkinViewDocument, type ProgramPreferencesSource, type ProgramViewDocument, type SourceVisit, type SpecialMoveViewDocument, type SpriteViewDocument, type StatusEffectViewDocument, type TextSurfaceFactory, type TileAnimationViewDocument, type TileBitmapViewDocument, type TilesetArtViewDocument, type ViewContext, type ViewDocument, type ViewHandle } from "@tk-reawakened/editor-ui";
import { createWebNativeRegionBrushAuthoring } from "./native-region-brush-authoring.ts";
import { createArtworkPixelAuthoring } from "@tk-reawakened/editor-model";
import type { ArtworkSourceDocument } from "@tk-reawakened/editor-model";
import { canPickFile, canPickFileWithInput, createPageDialogs, pickOutsideFile } from "./dialogs.ts";
import { createWebFileSystem, readBoundedWebProjectFile } from "./filesystem.ts";
import { createWebLanguageService, notifyOnChange, type WebLanguageService } from "./language.ts";
import { createWebSettings, type UserSettingsStorage } from "./settings.ts";
import { createBrowserProjectStore, isBrowserProjectId } from "./browser-storage.ts";
import { recentWebProjects, registerWebProject, restoreWebProject } from "./projects.ts";
import { createWebRunService, type RunPresenter } from "./run.ts";
import { historyPolicyFrom, type HistoryPolicy, type HistoryResult } from "@tk-reawakened/editor-model";
import { asTerrainSceneDocument } from "@tk-reawakened/editor-model";
import { mountWebTerrainScene } from "./terrain-scene.ts";
import { webTilesetCurationPort } from "./tileset-curation.ts";
import type { FontViewDocument } from "@tk-reawakened/editor-ui";

/**
 * A project open in the browser host. Its `workspace` is the host's workbench: one model per document, undo by `editId`,
 * save all, close and revert that ask first, and Save As (ADR 0022 D3). The browser keeps no backup of unsaved work and
 * cannot watch files, so neither `backup` nor `fileWatch` is declared: a change another program makes is found when the
 * document is saved (D3.5, D11.3).
 */
export interface WebProject {
  readonly services: PlatformServices;
  readonly project: ProjectHandle;
  readonly sessionCopy: boolean;
  readonly workspace: DocumentWorkspace;
  /** Whether this host session still owns the project, including across in-flight recovery writes. */
  isCurrent(): boolean;
  /** Default browser state for views without an owning game; game views use `browserSessionForGame`. */
  readonly browserSession: BrowserSession;
  /** Browser navigation and marks, retained separately for each owning main game in this project. */
  browserSessionForGame(mainPath: string | null): BrowserSession;
  /** The code editor program views use (Monaco on the editor page); a plain text area when the page gives none. */
  readonly codeEditor: TextSurfaceFactory | null;
  /** Where this project's runs show their player; a workbench sets its own tab, and `null` floats the player over the page. */
  setRunPresenter(presenter: RunPresenter | null): void;
  /** Retire this project from its host session; accepted operations remain bound to their original project. */
  deactivate(): void;
  /**
   * Be told the path of every project write, delete and rename that succeeds, so a view of the whole project (TOOL-13
   * Problems) can check it again. Present when the session has a language server. The returned function stops it.
   */
  onWritten?(listener: (path: string) => void): () => void;
}

function browserSessionResolver(projectId: string, fallback: BrowserSession): (mainPath: string | null) => BrowserSession {
  const sessions = new Map<string, BrowserSession>();
  return (mainPath) => {
    if (mainPath === null) return fallback;
    const key = createDocumentIdentity(projectId, mainPath).key;
    let session = sessions.get(key);
    if (session === undefined) {
      session = createBrowserSession();
      sessions.set(key, session);
    }
    return session;
  };
}
/** What a browser project is made with; `dialogs` defaults to the page's own modal dialogs. */
export interface WebProjectOptions {
  readonly dialogs?: DialogService;
  /** URL of this deployment's runner-web player page. Without it, launching is unavailable. */
  readonly playerUrl?: string;
  /** Exact player origin when it differs from this editor page's origin. */
  readonly playerOrigin?: string;
  /**
   * URL of this deployment's same-origin classic worker that runs the language server (`language-worker.js`). Without
   * it the host declares no `languageServer` capability and programs edit without language features.
   */
  readonly languageWorkerUrl?: string;
  /** The page's browser audio adapter, created for each project. Without it the host declares no audio output. */
  readonly createAudioOutput?: () => AudioOutputApi | null;
  /**
   * The language service to use instead of starting this deployment's worker. A host that runs the server another way,
   * and a cross-package test that runs it in process, supply it here; `languageWorkerUrl` is then ignored.
   */
  readonly language?: LanguageService;
  /** The code editor for programs, made by the page (it imports Monaco); a plain text area when absent. */
  readonly codeEditor?: TextSurfaceFactory;
  /** Where the user layer of the editor settings is kept; the page's `localStorage` by default, memory when there is none. */
  readonly userSettings?: UserSettingsStorage | null;
}

type DirectoryPickerWindow = Window & {
  showDirectoryPicker?: (this: Window, options: { readonly mode: "readwrite" }) => Promise<FileSystemDirectoryHandle>;
};

/** The capabilities of a folder the File System Access API opened and the browser registered as a stable project. */
const FOLDER_CAPABILITIES: readonly Capability[] = ["folderWrite", "stableProjectHandle", "conflictReload", "conflictAutoSave", "scm"];

/** Open a directory with the browser's native picker; stable identity requires successful IndexedDB registration. */
export async function openWebProject(options: WebProjectOptions = {}): Promise<WebProject | null> {
  const picker = (window as DirectoryPickerWindow).showDirectoryPicker;
  if (typeof picker !== "function") return null;
  try {
    const root = await picker.call(window, { mode: "readwrite" });
    const project = await registerWebProject(root);
    return project ? createFolderProject(root, project, options) : null;
  } catch (error) {
    if (error instanceof DOMException && error.name === "AbortError") return null;
    throw error;
  }
}

/** Restore a recent folder only from an explicit user action, allowing permission prompts at that point. */
export async function reopenWebProject(id: string, options: WebProjectOptions = {}): Promise<WebProject | null> {
  const restored = isBrowserProjectId(id) ? await createBrowserProjectStore().open(id) : await restoreWebProject(id);
  return restored ? createFolderProject(restored.root, restored.handle, options) : null;
}

/** Read recent projects without prompting; null means browser persistence is unavailable. */
export async function listRecentWebProjects(): Promise<readonly ProjectHandle[] | null> {
  return recentWebProjects();
}

/**
 * The page's dialogs, made on the first question. A host built without a page (a Node test, or a document opened before
 * anything is asked) never touches a global `document`.
 */
function pageDialogs(): DialogService {
  let made: DialogService | null = null;
  return {
    ask: (question) => (made ??= createPageDialogs(document)).ask(question),
    pickSavePath: (request) => (made ??= createPageDialogs(document)).pickSavePath(request),
    // Present wherever this page can choose a file (the native picker, or its own file input), so `pickFile` is honest (T-05).
    ...(typeof window !== "undefined" && (canPickFile(window) || canPickFileWithInput(window)) ? { pickFile: (request: Parameters<NonNullable<DialogService["pickFile"]>>[0]) => pickOutsideFile(window, request) } : {}),
  };
}

export function webPackageExport(doc: Document | null): PackageExportService {
  return {
    async sha256(bytes) {
      try {
        const crypto = doc?.defaultView?.crypto;
        if (crypto === undefined || crypto.subtle === undefined) return platformError("unavailable", "Web Crypto is unavailable for the package digest.");
        const hash = new Uint8Array(await crypto.subtle.digest("SHA-256", bytes.slice().buffer as ArrayBuffer));
        const hex = [...hash].map((byte) => byte.toString(16).padStart(2, "0")).join("");
        return platformOk(hex);
      } catch {
        return platformError("io-error", "Could not calculate the package SHA-256 digest.");
      }
    },
    async downloadFile(fileName, bytes) {
      if (fileName.includes("/") || fileName.includes(String.fromCharCode(92))) return platformError("invalid-path", "The download name must be a file name.");
      if (doc === null) return platformError("unavailable", "Browser downloads are unavailable in this document.");
      const view = doc.defaultView;
      if (view === null) return platformError("unavailable", "Browser downloads are unavailable in this document.");
      let url: string | null = null;
      try {
        url = view.URL.createObjectURL(new view.Blob([bytes.slice().buffer as ArrayBuffer], { type: "application/octet-stream" }));
        const anchor = doc.createElement("a");
        anchor.href = url;
        anchor.download = fileName;
        anchor.hidden = true;
        doc.body.append(anchor);
        anchor.click();
        anchor.remove();
        view.setTimeout(() => { if (url !== null) view.URL.revokeObjectURL(url); }, 0);
        return platformOk(undefined);
      } catch {
        if (url !== null) view.URL.revokeObjectURL(url);
        return platformError("io-error", `Could not start the download for ${fileName}.`);
      }
    },
  };
}
function webImageExport(doc: Document | null): ImageExportService {
  return {
    completion: "started",
    async saveFile(fileName, bytes) {
      if (fileName.includes("/") || fileName.includes(String.fromCharCode(92))) return platformError("invalid-path", "The download name must be a file name.");
      if (doc === null) return platformError("unavailable", "Browser downloads are unavailable in this document.");
      const view = doc.defaultView;
      if (view === null) return platformError("unavailable", "Browser downloads are unavailable in this document.");
      let url: string | null = null;
      try {
        url = view.URL.createObjectURL(new view.Blob([bytes.slice().buffer as ArrayBuffer], {
          type: fileName.toLowerCase().endsWith(".iso") ? "application/octet-stream" : "image/png",
        }));
        const anchor = doc.createElement("a");
        anchor.href = url;
        anchor.download = fileName;
        anchor.hidden = true;
        doc.body.append(anchor);
        anchor.click();
        anchor.remove();
        view.setTimeout(() => { if (url !== null) view.URL.revokeObjectURL(url); }, 0);
        return platformOk(true);
      } catch {
        if (url !== null) view.URL.revokeObjectURL(url);
        return platformError("io-error", `Could not start the download for ${fileName}.`);
      }
    },
  };
}

function webUserStorage(options: WebProjectOptions): UserSettingsStorage | null {
  if (options.userSettings !== undefined) return options.userSettings;
  return typeof localStorage === "undefined" ? null : localStorage;
}

/** The page's system clipboard, when the browser offers one (`navigator.clipboard` exists only in a secure context); copy and paste are not offered without it (T-28). */
function pageClipboard(): ClipboardService | null {
  return clipboardFromApi(typeof navigator === "undefined" ? null : navigator.clipboard);
}

/**
 * What a project over a writable folder needs from whoever holds the folder. A browser tab holds a folder handle; a
 * shell that keeps file authority elsewhere (the desktop editor's main process) supplies the same operations.
 */
export interface ProjectFolderStorage {
  /** The folder's files, bound to the project; it writes what it is asked to and creates missing parent folders. */
  readonly files: FileSystemService;
  /** Read at most `maxBytes` of a project file, throwing when it is larger or cannot be read. */
  readBytes(path: string, maxBytes: number): Promise<Uint8Array>;
  /** The projects the host remembers. */
  recent(): Promise<PlatformResult<readonly ProjectHandle[]>>;
  /** What this holder can do beyond a writable folder, such as watching it. */
  readonly capabilities?: readonly Capability[];
  /** Keep document history outside the selected folder; beta originals use page-memory history. */
  readonly historyStorage?: { readonly fs: Pick<FileSystemService, "read" | "write" | "createFolder" | "list" | "delete">; readonly description: string };
  /** Replace some of the page's dialogs with the holder's own, such as a system save window. */
  readonly dialogs?: (page: DialogService) => DialogService;
  /** Native application-menu service, when the folder is hosted in an Electron shell. */
  readonly nativeMenu?: NativeMenuService;
  /** The host's native path convention for symbolic-link targets read by the confined filesystem. */
  readonly symlinkTargetStyle?: "posix" | "windows";
}

/** A project over a folder handle the host has already registered under `project` (or a test's own handle). */
export function createFolderProject(root: FileSystemDirectoryHandle, project: ProjectHandle, options: WebProjectOptions = {}): WebProject {
  return createStoredFolderProject({
    files: createWebFileSystem(root, project.id),
    readBytes: (path, maxBytes) => readBoundedWebProjectFile(root, path, maxBytes),
    recent: async () => {
      const recent = await recentWebProjects();
      return recent ? platformOk(recent) : platformError("unavailable", "Browser project persistence is unavailable.");
    },
    capabilities: ["artworkSourceRecipeEditing"],
  }, project, options);
}

/** A project over a writable folder, wherever the folder is held (ADR 0013: the desktop editor runs this workbench). */
export function createStoredFolderProject(storage: ProjectFolderStorage, project: ProjectHandle, options: WebProjectOptions = {}): WebProject {
  let active = true;
  const capabilities = new Set<Capability>([...FOLDER_CAPABILITIES, ...(storage.capabilities ?? [])]);
  // The language service learns of every write through the same door the documents save through.
  let written: (path: string) => void = () => {};
  const writeListeners = new Set<(path: string) => void>();
  const { files } = storage;
  // A language service, supplied or worker-backed, learns of writes through the same door the documents save through. A
  // supplied one may not watch them (a test's in-process server reads a fresh project per request), so only the worker's
  // own service is told.
  const fromWorker = options.language === undefined && options.languageWorkerUrl !== undefined;
  const watchedFiles = fromWorker || options.language !== undefined
    ? notifyOnChange(files, (path) => {
      written(path);
      for (const listener of [...writeListeners]) listener(path);
    })
    : files;
  const fs = bindProjectFileSystem(project.id, {
    ...watchedFiles,
    readBounded: (path, maxBytes, signal) => files.readProjectBounded(project.id, path, maxBytes, signal),
  }, () => active);
  const language = options.language ?? (options.languageWorkerUrl === undefined ? undefined : createWebLanguageService(fs, { workerUrl: options.languageWorkerUrl }));
  if (language !== undefined) {
    capabilities.add("languageServer");
    if (fromWorker) written = (language as WebLanguageService).notifyWritten;
  }
  let runPresenter: RunPresenter | null = null;
  const page = options.dialogs ?? pageDialogs();
  const dialogs = storage.dialogs?.(page) ?? page;
  const clipboard = pageClipboard();
  if (clipboard !== null) capabilities.add("clipboard");
  const audioOutput = audioOutputFromApi(options.createAudioOutput?.());
  if (audioOutput !== null) capabilities.add("audioOutput");
  // The browser cannot hand a file to the operating system's default application, so `openExternal` is not declared: the
  // file tree says so instead of pretending (T-03).
  if (dialogs.pickFile !== undefined) capabilities.add("pickFile");
  if (options.playerUrl !== undefined) {
    capabilities.add("runGame");
    capabilities.add("runBoard");
    capabilities.add("runProgram");
  }
  const settings = createWebSettings(fs, webUserStorage(options), capabilities.has("folderWrite"));
  // One preferences model per project (shared with the Preferences panel), and the history policy follows its effective
  // values live, so a retention change made in the panel takes effect without reopening the project (D6.3, D12.8).
  const preferences = createPreferences({ settings, projectLayer: capabilities.has("folderWrite") });
  let policy = historyPolicyOf(preferences);
  preferences.subscribe(() => { policy = historyPolicyOf(preferences); });
  void preferences.refresh().then(() => { policy = historyPolicyOf(preferences); });
  let made!: WebProject;
  let artworkCheckpoints: CheckpointGroups | null = null;
  const workspace = createDocumentWorkspace({
    projectId: project.id,
    services: { fs, dialogs, capabilities },
    ...(storage.historyStorage === undefined ? {} : { historyStorage: storage.historyStorage }),
    historyPolicy: () => policy,
    revalidateCheckpointCreation: (creationPolicy, targets) => webCheckpointCreationRevalidator(made)(creationPolicy, targets),
    beforeDocumentWrite: async (path, previous, reason, groupId) => {
      if (groupId !== null || (reason !== "checkpoint" && reason !== "before-conflict-resolution") || !/\.tkrart$/i.test(path)) return { ok: true };
      const checkpoints = artworkCheckpoints;
      if (checkpoints === null) return { ok: false, message: "The browser project recovery store is not ready; nothing was saved." };
      const captured = await checkpointArtworkSourceRevision(path, previous, {
        async resolveProjectPath(dependency) {
          const resolved = await resolveDocumentPath(fs, dependency);
          if (!resolved.ok) {
            const detail = resolved.kind === "case-conflict" ? resolved.message : resolved.error.message;
            throw new Error(`Could not resolve artwork dependency ${dependency}: ${detail}`);
          }
          return { path: resolved.path, exists: resolved.exists };
        },
        async statProject(dependency) {
          const stat = await fs.statProject(project.id, dependency);
          if (stat.ok) return stat.value;
          if (stat.error.code === "not-found") return null;
          throw new Error(`Could not stat artwork dependency ${dependency}: ${stat.error.message}`);
        },
        readProjectBounded: (dependency, maxBytes) => storage.readBytes(dependency, maxBytes),
        createNamedCheckpoint: (name, targets) => checkpoints.createNamedCheckpoint(name, targets),
      });
      return captured;
    },
  });
  const services: PlatformServices = {
    capabilities,
    fs,
    project: {
      open: async () => platformOk(project),
      recent: () => storage.recent(),
    },
    settings,
    document: workspace.document,
    dialogs,
    imageExport: webImageExport(typeof document === "undefined" ? null : document),
    packageExport: webPackageExport(typeof document === "undefined" ? null : document),
    ...(clipboard === null ? {} : { clipboard }),
    ...(audioOutput === null ? {} : { audioOutput }),
    ...(options.playerUrl === undefined ? {} : { run: createWebRunService(fs, project.id, options.playerUrl, () => runPresenter, options.playerOrigin) }),
    ...(language === undefined ? {} : { language }),
    scm: createGitScmService(fs, { symlinkTargetStyle: storage.symlinkTargetStyle ?? "posix" }),
    ...(storage.nativeMenu === undefined ? {} : { nativeMenu: storage.nativeMenu }),
  };
  const browserSession = createBrowserSession();
  made = {
    services, project, sessionCopy: false, workspace, browserSession, browserSessionForGame: browserSessionResolver(project.id, browserSession), codeEditor: options.codeEditor ?? null, isCurrent: () => active, setRunPresenter: (presenter: RunPresenter | null) => { runPresenter = presenter; }, deactivate: () => { active = false; workspace.dispose(); },
    ...(language === undefined ? {} : {
      onWritten: (listener: (path: string) => void) => {
        writeListeners.add(listener);
        return () => void writeListeners.delete(listener);
      },
    }),
  };
  // Use a disk-backed checkpoint environment: the workspace's history view may expose the open document's unsaved text.
  artworkCheckpoints = createCheckpointGroups(webCheckpointEnvironment(made));
  projectPreferenceModels.set(made, preferences);
  return made;
}


/** A file-only browser session is explicitly a copy: writes stay in this page's memory, never in the source file. */
export function createSessionCopy(fileName: string, bytes: Uint8Array, options: WebProjectOptions = {}): WebProject {
  const memory = new Map<string, Uint8Array>([[fileName, bytes.slice()]]);
  let active = true;
  const project: ProjectHandle = { id: `session:${crypto.randomUUID()}`, name: `${fileName} (session copy)` };
  const valid = (path: string, allowRoot = false): boolean => path === "" ? allowRoot : !path.startsWith("/") && !path.includes("\\") && path.split("/").every((part) => part !== "" && part !== "." && part !== "..");
  const invalid = (path: string) => platformError("invalid-path", `Invalid project path: ${path}`);
  const unavailable = () => platformError("unavailable", "This session copy does not support folder watching or persistent writes.");
  const capabilities = new Set<Capability>();
  const fs = bindProjectFileSystem(project.id, {
    list: async (path) => {
      if (!valid(path, true)) return invalid(path);
      if (memory.has(path)) return platformError("not-a-directory", `Not a directory: ${path}`);
      const prefix = path === "" ? "" : `${path}/`;
      const found = new Map<string, "file" | "directory">();
      for (const key of memory.keys()) {
        if (!key.startsWith(prefix)) continue;
        const rest = key.slice(prefix.length);
        const slash = rest.indexOf("/");
        found.set(slash === -1 ? rest : rest.slice(0, slash), slash === -1 ? "file" : "directory");
      }
      return found.size === 0 ? platformError("not-found", `Folder not found: ${path || "."}`) : platformOk([...found].map(([name, kind]) => ({ name, kind })));
    },
    read: async (path) => !valid(path) ? invalid(path) : memory.has(path) ? platformOk(memory.get(path)!.slice()) : platformError("not-found", `File not found: ${path}`),
    write: async (path, data) => {
      if (!valid(path)) return invalid(path);
      memory.set(path, data.slice());
      return platformOk(undefined);
    },
    stat: async (path) => {
      if (!valid(path, true)) return invalid(path);
      if (path === "") return platformOk({ kind: "directory", size: 0, modifiedMs: 0, executable: false });
      const data = memory.get(path);
      return data ? platformOk({ kind: "file", size: data.length, modifiedMs: 0, executable: false }) : platformError("not-found", `File not found: ${path}`);
    },
    createFolder: async (path) => !valid(path) ? invalid(path) : unavailable(),
    delete: async (path) => {
      if (!valid(path)) return invalid(path);
      return memory.delete(path) ? platformOk(undefined) : platformError("not-found", `File not found: ${path}`);
    },
    rename: async (from, to) => !valid(from) ? invalid(from) : !valid(to) ? invalid(to) : unavailable(),
    watch: async (path) => !valid(path, true) ? invalid(path) : unavailable(),
  }, () => active);
  const dialogs = options.dialogs ?? pageDialogs();
  const clipboard = pageClipboard();
  if (clipboard !== null) capabilities.add("clipboard");
  const audioOutput = audioOutputFromApi(options.createAudioOutput?.());
  if (audioOutput !== null) capabilities.add("audioOutput");
  const settings = createWebSettings(fs, webUserStorage(options), false);
  // A session copy keeps history in this page, under the same user-only retention settings, live from one shared model.
  const preferences = createPreferences({ settings, projectLayer: false });
  let policy = historyPolicyOf(preferences);
  preferences.subscribe(() => { policy = historyPolicyOf(preferences); });
  void preferences.refresh().then(() => { policy = historyPolicyOf(preferences); });
  let made!: WebProject;
  const workspace = createDocumentWorkspace({ projectId: project.id, services: { fs, dialogs, capabilities }, historyPolicy: () => policy,
    revalidateCheckpointCreation: (creationPolicy, targets) => webCheckpointCreationRevalidator(made)(creationPolicy, targets),
  });
  const services: PlatformServices = {
    capabilities,
    fs,
    project: { open: async () => platformOk(project), recent: async () => platformOk([project]) },
    settings,
    document: workspace.document,
    dialogs,
    imageExport: webImageExport(typeof document === "undefined" ? null : document),
    packageExport: webPackageExport(typeof document === "undefined" ? null : document),
    ...(clipboard === null ? {} : { clipboard }),
    ...(audioOutput === null ? {} : { audioOutput }),
  };
  const browserSession = createBrowserSession();
  made = { services, project, sessionCopy: true, workspace, browserSession, browserSessionForGame: browserSessionResolver(project.id, browserSession), codeEditor: options.codeEditor ?? null, isCurrent: () => active, setRunPresenter: () => {}, deactivate: () => { active = false; workspace.dispose(); } };
  projectPreferenceModels.set(made, preferences);
  return made;
}

/** One editor tab owns a lease even while its mounted view is hidden. */
export interface EditorView extends ViewHandle, DocumentViewLease {
  hide(): void;
  show(element: HTMLElement): void;
}

/** @deprecated The first editor was the game settings; the same view handle serves every kind (ADR 0026). */
export type GameSettingsView = EditorView;

/** A mounted view over a workspace document, or why the document did not open. */
export type EditorOpenResult =
  | Exclude<WorkspaceOpenResult, { readonly ok: true }>
  | { readonly ok: true; readonly document: AnyDocument; readonly view: EditorView };

/** @deprecated Use `EditorOpenResult`. */
export type GameSettingsOpenResult = EditorOpenResult;

/**
 * Open `path` in the project's workspace (one model per document, D1.2) and mount the view of its kind. Hide destroys
 * only the mounted UI; closing the tab goes through its lease, and disposing an abandoned tab releases its ownership (D3.7).
 */
export async function openEditor(project: WebProject, path: string, element: HTMLElement): Promise<EditorOpenResult> {
  const opened = await project.workspace.open(path);
  if (!opened.ok) return opened;
  return { ok: true, document: opened.document, view: mountEditor(project, opened.document, element) };
}

/** @deprecated The name of the first editor; it opens a document of any registered kind. */
export const openGameSettings = openEditor;

/**
 * What a view binds to for `document`: the workspace's document itself, with a board's picture composed from this
 * project's files by the one board compositor (AD-29). The workspace types a document by its lifecycle only, so the
 * kind is what says which command and snapshot types it has.
 */
/** The workspace's own undo/redo result, as the font view reports it. */
function historyOutcome(result: HistoryResult): { readonly ok: true } | { readonly ok: false; readonly message: string } {
  return result.ok ? { ok: true } : { ok: false, message: `There is nothing to ${result.reason === "read-only" ? "change: the font is read-only" : result.reason === "nothing-to-undo" ? "undo" : "redo"}.` };
}

function viewDocumentFor(project: WebProject, document: AnyDocument, projectLayout: ProjectLayout, importBoard?: (path: string) => Promise<PlatformResult<void>>, runUpgradeCommand?: BoardViewDocument["runUpgradeCommand"]): ViewContext["document"] {
  if (document.kind === "main") return document as unknown as ViewDocument;
  if (document.kind === "font") {
    // The browser workbench owns no stack of its own: Undo and Redo are the document's, as they are for a board.
    const font = document as unknown as Required<Pick<FontViewDocument, "undo" | "redo">> & FontViewDocument;
    const view: FontViewDocument = {
      kind: font.kind,
      identity: font.identity,
      getSnapshot: () => font.getSnapshot(),
      subscribe: (listener) => font.subscribe(listener),
      apply: (command) => font.apply(command),
      save: () => font.save(),
      resolveConflict: (choice) => font.resolveConflict(choice),
      // The workbench keeps the undo and redo stacks (its menu and palette use them), so the view asks the workbench.
      undo: () => historyOutcome(project.workspace.undo(document)),
      redo: () => historyOutcome(project.workspace.redo(document)),
    };
    return view;
  }
  if (document.kind === "tileset") return document as unknown as TilesetArtViewDocument;
  if (document.kind === "character" || document.kind === "item" || document.kind === "enemy") return document as unknown as SpriteViewDocument;
  if (document.kind === "native-clip") return document as unknown as NativeClipViewDocument;
  if (document.kind === "artwork-source") return document as unknown as ArtworkSourceViewDocument;
  if (document.kind === "skin") return document as unknown as NativeSkinViewDocument;
  if (document.kind === "battle-background") return document as unknown as BattleBackgroundViewDocument;
  if (document.kind === "native-tile" || document.kind === "native-asset-pack") return document as unknown as NativeGeometryViewDocument;
  if (document.kind === "special-move") return document as unknown as SpecialMoveViewDocument;
  if (document.kind === "status-effect") return document as unknown as StatusEffectViewDocument;
  if (document.kind === "animation") {
    const animation = asAnimationDocument(document);
    const view: AnimationViewDocument = {
      kind: animation.kind,
      identity: animation.identity,
      getSnapshot: () => animation.getSnapshot(),
      subscribe: (listener) => animation.subscribe(listener),
      apply: (command: AnimationCommand) => animation.apply(command),
      save: () => animation.save(),
      resolveConflict: (choice) => animation.resolveConflict(choice),
    };
    return view;
  }
  if (document.kind === "tile-bitmap") {
    const bitmap = document as unknown as Omit<TileBitmapViewDocument, "preview">;
    const view: TileBitmapViewDocument = {
      kind: bitmap.kind,
      identity: bitmap.identity,
      getSnapshot: () => bitmap.getSnapshot(),
      subscribe: (listener) => bitmap.subscribe(listener),
      apply: (command) => bitmap.apply(command),
      save: () => bitmap.save(),
      resolveConflict: (choice) => bitmap.resolveConflict(choice),
      preview: () => previewTileBitmap(project.services.fs, project.project.id, document.serialize(), document.identity.path),
    };
    return view;
  }
  if (document.kind === "tile-animation") {
    const animation = document as unknown as Omit<TileAnimationViewDocument, "preview">;
    const view: TileAnimationViewDocument = {
      kind: animation.kind,
      identity: animation.identity,
      getSnapshot: () => animation.getSnapshot(),
      subscribe: (listener) => animation.subscribe(listener),
      apply: (command) => animation.apply(command),
      save: () => animation.save(),
      resolveConflict: (choice) => animation.resolveConflict(choice),
      preview: () => previewTileAnimation(project.services.fs, project.project.id, animation.getSnapshot().frames, document.identity.path),
    };
    return view;
  }
  if (document.kind === "program") {
    const program = document as unknown as Required<Pick<ProgramViewDocument, "undo" | "redo">> & Omit<ProgramViewDocument, "undo" | "redo">;
    // Explicit forwarding: a document's methods read its private fields, so they are called on the document itself.
    const view: ProgramViewDocument = {
      kind: program.kind,
      identity: program.identity,
      getSnapshot: () => program.getSnapshot(),
      subscribe: (listener) => program.subscribe(listener),
      apply: (command) => program.apply(command),
      save: () => program.save(),
      resolveConflict: (choice) => program.resolveConflict(choice),
      // The program owns its edit history; the browser toolbar uses this same document history.
      undo: () => program.undo(),
      redo: () => program.redo(),
    };
    return view;
  }
  if (document.kind !== "board") throw new Error(`No browser view is registered for document kind "${document.kind}".`);
  const board = document as unknown as Omit<BoardViewDocument, "preview" | "undo" | "redo"> & Required<Pick<BoardViewDocument, "undo" | "redo">>;
  const previewRoot = boardPreviewRootForLayout(projectLayout);
  // Explicit forwarding: a document's methods read its private fields, so they are called on the document itself.
  const view: BoardViewDocument = {
    kind: board.kind,
    identity: board.identity,
    getSnapshot: () => board.getSnapshot(),
    subscribe: (listener) => board.subscribe(listener),
    apply: (command, options) => board.apply(command, options),
    save: () => board.save(),
    resolveConflict: (choice) => board.resolveConflict(choice),
    preview: async (request) => {
      const preview = await previewBoard(project.services.fs, project.project.id, document.serialize(), { ...request, root: previewRoot });
      return preview.ok ? { ok: true as const, width: preview.width, height: preview.height, rgba: preview.rgba, warnings: preview.warnings, objectBounds: preview.objectBounds } : preview;
    },
    // The workspace keeps no stack of its own for the view: Undo and Redo are the document's.
    undo: () => board.undo(),
    redo: () => board.redo(),
    // Live board tabs and Files panels use the same workbench import route; previews do not offer it.
    ...(importBoard === undefined ? {} : { importAsScene: () => importBoard(board.identity.path) }),
    ...(runUpgradeCommand === undefined ? {} : { runUpgradeCommand }),
  };
  return view;
}

const boardPreferenceSources = new WeakMap<WebProject, BoardPreferencesSource>();

/** The board-editor preferences of a project, read from its settings (T-33) once and shared by every board view of it. */
function boardPreferencesFor(project: WebProject): BoardPreferencesSource {
  const known = boardPreferenceSources.get(project);
  if (known !== undefined) return known;
  const preferences = programPreferencesModelFor(project);
  let snapshot = preferences.getSnapshot();
  let board = editorPreferencesFrom(snapshot);
  const source: BoardPreferencesSource = {
    get() {
      const current = preferences.getSnapshot();
      if (current !== snapshot) {
        snapshot = current;
        board = editorPreferencesFrom(current);
      }
      return board;
    },
    subscribe: (listener) => preferences.subscribe(listener),
  };
  boardPreferenceSources.set(project, source);
  return source;
}

const projectPreferenceModels = new WeakMap<WebProject, Preferences>();

/** One preferences model is shared by the browser views, the Preferences panel and the history policy of this project. */
export function programPreferencesModelFor(project: WebProject): Preferences {
  const known = projectPreferenceModels.get(project);
  if (known !== undefined) return known;
  const preferences = createPreferences({ settings: project.services.settings, projectLayer: project.services.capabilities.has("folderWrite") });
  void preferences.refresh();
  projectPreferenceModels.set(project, preferences);
  return preferences;
}

/** The history policy a project's shared preferences model describes right now. */
function historyPolicyOf(preferences: Preferences): HistoryPolicy {
  return historyPolicyFrom((id) => preferences.getSnapshot().rows.find((row) => row.entry.id === id)?.effective);
}

function programPreferencesFor(project: WebProject): ProgramPreferencesSource {
  const preferences = programPreferencesModelFor(project);
  return { get: () => programPreferencesFrom(preferences.getSnapshot()), subscribe: (listener) => preferences.subscribe(listener) };
}

/** A mounted view with no ownership of its document: whoever mounted it holds the document's lease. */
export interface DocumentView extends ViewHandle {
  hide(): void;
  show(element: HTMLElement): void;
  /** The board's background-music audition and its palette commands; `mountDocumentView` hands them to the board and `dispose` stops the audition. */
  readonly audition?: AuditionPanel;
}

/** Mount the view of `document`'s kind into `element`. It holds no lease: the caller (a tab, or `mountEditor`) does. */
export function mountDocumentView(
  project: WebProject,
  document: AnyDocument,
  element: HTMLElement,
  projectLayout: ProjectLayout = { projectFolder: "" },
  openSource?: (visit: SourceVisit) => Promise<string | null>,
  navigation?: ViewContext["navigation"],
  /** The running project's main file (`.gam`), which the language server reads the project from; `null` when none. */
  main: string | null = null,
  /** Only live editors may import; history and snapshot mounts do not pass this action. */
  importBoard?: (path: string) => Promise<PlatformResult<void>>,
  runUpgradeCommand?: BoardViewDocument["runUpgradeCommand"],
  /** The board's background-music audition and its palette commands, created by the caller; the view disposes the audition with itself. */
  audition?: AuditionPanel,
  /** Where this document's folders are now; the host re-resolves them when a mounted view is refreshed. */
  resolveLayout?: () => Promise<ProjectLayout>,
  boardWorkspace?: ViewContext["boardWorkspace"],
  projectOwner: ProjectLayoutOwner | null = null,
  resolveOwner?: (path: string) => Promise<ProjectLayoutOwner | null>,
  characterInspector?: HTMLElement,
  /** The view stands under a tab that shows whether the document has unsaved changes, so it repeats nothing. */
  tabShowsState = false,
): DocumentView {
  const dialogs = project.services.dialogs;
  // A session copy can read the selected image without enabling asset copies into project folders.
  const pickOutside = dialogs.pickFile;
  const pickTileImage = async (): Promise<PlatformResult<OutsideFile | null>> => {
    if (pickOutside === undefined) return platformError("unavailable", "This host cannot choose an image from outside the project.");
    try {
      return platformOk(await pickOutside.call(dialogs, { title: "Choose tile image", extensions: [] }));
    } catch (error) {
      return platformError("io-error", error instanceof Error ? error.message : "Could not choose or read the tile image.");
    }
  };
  const browserLayout = projectLayout;
  let mounted: ViewHandle | null = null;
  let notice: HTMLElement | null = null;
  let disposed = false;
  let destinationAuthority: { readonly projectFolder: string; readonly service: TileDestinationService } | undefined;
  const tileDestination: TileDestinationService | undefined = document.kind === "tileset" && project.services.capabilities.has("folderWrite")
    && document.getSnapshot().readOnly === null && project.workspace.documents().includes(document)
    ? async (request) => {
      const layout = resolveLayout === undefined ? browserLayout : await resolveLayout();
      if (destinationAuthority?.projectFolder !== layout.projectFolder) {
        const destinationRefusal = (path: string): string | null => {
          const key = createDocumentIdentity(project.project.id, path).key;
          return project.workspace.documents().some((open) => open.identity.key === key)
            ? `Close ${path} before saving a tile into it.` : null;
        };
        destinationAuthority = {
          projectFolder: layout.projectFolder,
          service: createTileDestinationService({
            checkpoint: webCheckpointEnvironment(project),
            layout,
            source: document as unknown as TilesetArtDocument,
            isCurrent: () => !disposed && project.workspace.documents().includes(document),
            destinationRefusal,
          }),
        };
      }
      return destinationAuthority.service(request);
    }
    : undefined;
  const growSheet: TilesetSheetGrowthAction | undefined = tileDestination === undefined ? undefined : async (bitmapPath, width, height) => {
    const layout = resolveLayout === undefined ? browserLayout : await resolveLayout();
    if (disposed || !project.workspace.documents().includes(document)) return platformError("unavailable", "This tileset is no longer open.");
    return growTilesetSheet({
      fs: project.services.fs, projectId: project.project.id, layout, checkpoints: project.workspace.checkpoints,
      request: { tilesetPath: document.identity.path, bitmapPath, width, height },
    });
  };
  const saveSheetBrush: TilesetSheetBrushAction | undefined = tileDestination === undefined ? undefined : async (bitmapPath, fileName, selection, references) => {
    const layout = resolveLayout === undefined ? browserLayout : await resolveLayout();
    if (disposed || !project.workspace.documents().includes(document)) return platformError("unavailable", "This tileset is no longer open.");
    return saveTilesetSheetBrush({
      fs: project.services.fs, projectId: project.project.id, layout, checkpoints: project.workspace.checkpoints,
      tilesetPath: document.identity.path, bitmapPath, fileName, selection, references,
    });
  };
  let sourceRequest: { readonly line: number; readonly column: number } | null = null;
  const revealSource = (line: number, column: number): void => {
    if (disposed) return;
    if (mounted?.revealSource === undefined) sourceRequest = { line, column };
    else mounted.revealSource(line, column);
  };
  const hide = (): void => {
    mounted?.dispose();
    mounted = null;
    notice?.remove();
    notice = null;
  };
  const show = (container: HTMLElement): void => {
    if (disposed || mounted !== null) throw new Error("Cannot show a disposed or already mounted editor view.");
    mounted = document.kind === "terrain-scene"
      ? mountWebTerrainScene(container, project, asTerrainSceneDocument(document), main, browserLayout.projectFolder, projectOwner, resolveOwner, openSource === undefined ? undefined : (path) => openSource({ path, tile: null, context: null }))
      : mount(container, {
      document: viewDocumentFor(project, document, browserLayout, importBoard, runUpgradeCommand),
      services: project.services,
      browser: {
        session: project.browserSessionForGame(main), fs: project.services.fs, layout: browserLayout,
        curationPort: webTilesetCurationPort(project, projectOwner, resolveOwner),
        ...(openSource === undefined ? {} : { openSource, editsAnimatedTiles: true }),
        ...(growSheet === undefined ? {} : { growSheet }),
        ...(saveSheetBrush === undefined ? {} : { saveSheetBrush }),
      },
      boardPreferences: boardPreferencesFor(project),
      tabShowsState,
      ...(resolveLayout === undefined ? {} : { resolveLayout }),
      ...(document.kind !== "animation" ? {} : { animationAuthoring: createAnimationAuthoring(webCheckpointEnvironment(project, document.identity.key), asAnimationDocument(document), async () => {
        const saved = await document.save();
        return saved.ok ? platformOk(undefined) : platformError("io-error", saved.failure.message);
      }, (editId) => project.services.document.edited({ document: document.identity.key, editId, label: "Create animation frames" })) }),
      codeEditor: {
        ...(project.codeEditor === null ? {} : { createSurface: project.codeEditor }),
        project: main === null ? null : { main },
        preferences: programPreferencesFor(project),
      },
      // The workspace waits for these edits before Save All, close, revert and Save As read the document (#2613).
      pendingEdits: project.workspace.pendingEdits(document),
      nativeRegionBrushAuthoring: createWebNativeRegionBrushAuthoring(project, document, main, () => disposed, resolveOwner),
      ...(document.kind === "artwork-source" ? {
        nativeArtworkPixelAuthoring: createArtworkPixelAuthoring(document as ArtworkSourceDocument, { fs: project.services.fs }),
      } : {}),
      ...(navigation === undefined ? {} : { navigation }),
      ...(audition === undefined ? {} : { audition }),
      ...(boardWorkspace === undefined ? {} : { boardWorkspace }),
      ...(characterInspector === undefined ? {} : { characterInspector }),
      ...(document.kind === "tileset" && pickOutside !== undefined ? { pickTileImage } : {}),
      ...(tileDestination === undefined ? {} : { tileDestination }),
    });
    if (sourceRequest !== null && mounted.revealSource !== undefined) {
      const request = sourceRequest;
      sourceRequest = null;
      mounted.revealSource(request.line, request.column);
    }
    notice = project.sessionCopy ? container.ownerDocument.createElement("p") : null;
    if (notice) {
      notice.setAttribute("role", "status");
      notice.textContent = `${project.project.name} is a session copy. Changes stay in this browser session and are not saved to the original file.`;
      container.append(notice);
    }
  };
  show(element);
  return {
    hide, show,
    refreshAssets: () => mounted?.refreshAssets?.(),
    ...(document.kind === "program" ? { revealSource } : {}),
    ...(document.kind === "tileset" ? { revealTile: (tile: number, context: SourceVisit["context"]) => mounted?.revealTile?.(tile, context) } : {}),
    ...(document.kind === "board" ? { requestArrivalPick: () => mounted?.requestArrivalPick?.() ?? Promise.resolve({ picked: false as const, message: "This board view is not available for picking." }) } : {}),
    ...(audition === undefined ? {} : { audition }),
    dispose: () => { hide(); disposed = true; audition?.controls.dispose(); },
  };
}

/** Make a view owner over a document the project already has open. */
export function mountEditor(project: WebProject, document: AnyDocument, element: HTMLElement): EditorView {
  const lease = project.workspace.attachView(document);
  const view = mountDocumentView(project, document, element);
  return { close: () => lease.close(), hide: view.hide, show: view.show, ...(view.refreshAssets === undefined ? {} : { refreshAssets: view.refreshAssets }), ...(view.revealSource === undefined ? {} : { revealSource: view.revealSource }), dispose: () => { view.dispose(); lease.dispose(); } };
}

/** @deprecated The name of the first editor; it mounts a document of any registered kind. */
export const mountGameSettings = mountEditor;

export { createPageDialogs } from "./dialogs.ts";
export { createDocumentActions, type DocumentActions, type DocumentActionsHost, type ShownWorkbench } from "./document-actions.ts";
export type { RunPresenter } from "./run.ts";
export { createWorkbench, type Workbench, type WorkbenchOptions } from "./workbench.ts";
export { newWebProject, type NewWebProjectOptions, type NewWebProjectResult } from "./new-project.ts";
export { openBetaOriginal } from "./beta-original.ts";
export { canStoreBrowserProjects, createBrowserProjectStore, isBrowserProjectId, type BrowserProjectStore, type BrowserStorageEnvironment } from "./browser-storage.ts";
export { createFetchPayloadReader, webStarterDefinitions } from "./content-payloads.ts";
export { createWebFileSystem } from "./filesystem.ts";
export { createWebLanguageService, projectFileUri, readProjectSnapshot, type WebLanguageOptions, type WebLanguageService } from "./language.ts";
export { createWebSettings, PROJECT_SETTINGS_PATH, type UserSettingsStorage } from "./settings.ts";
