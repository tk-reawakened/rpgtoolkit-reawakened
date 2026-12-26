import { SCRIPT_TRANSFORM_REQUEST } from "@tk-reawakened/lsp/protocol";
import { registerDeclaredProjectOwnerResolver } from "./project-owner-resolver.ts";
import { webCheckpointEnvironment } from "./checkpoints.ts";
import {
  createAnimationFile, createCheckpointGroups,
  asMainDocument,
  asProgramDocument,
  createScriptReview,
  planScriptWorkflow,
  SCRIPT_TRANSFORM_IDS,
  SCRIPT_TRANSFORM_INFO,
  scriptProviderOver,
  type OpenScriptProgram,
  type ScriptTransformId,
  type ScriptTransformProvider,
  type ScriptWorkflowEnvironment,
  type WorkbenchCommand,
  asksBeforeCreating,
  createAssetPicker,
  createBoardFile,
  createDocumentIdentity,
  createLauncher,
  type AssetKind,
  createLayoutModel,
  createPreferences,
  createWizardHistory,
  HISTORY_SETTING_IDS,
  createProgramFile,
  createFontFile,
  createTileAnimationFile,
  suggestTileAnimationPath,
  suggestFontPath,
  createProjectTree,
  createTabs,
  createVisits,
  reservedFolder,
  listCandidates,
  linkFor,
  kindForPath,
  referencePath,
  resolveDocumentPath,
  newBoardSettingsFrom,
  prepareGamePackage,
  programPreferencesFrom,
  readBoardTemplate,
  rememberNewBoard,
  suggestProgramPath,
  uniqueBoardName,
  importSavedBoardAsScene,
  type AnyDocument,
  type BattleBackgroundDocument,
  type BoardDocumentSnapshot,
  type CreateBoardResult,
  type NewBoardSettings,
  type LayoutModel,
  type AssetContent,
  type CreateReferenceOutcome,
  type PickOutcome,
  type ProjectLayout,
  type ReferenceCreateRequest,
  type ProjectTree,
  type ReturnResult,
  type SavedLayout,
  createSessionMessageLog,
  type SessionMessageLog,
  type Tabs,
  type VisitResult,
  type Visits,
  createBoardCoordinateUpgradeCommand,
  projectLayoutOfMain,
  projectLayoutOfMainFromBytes,
  declaredProjectLayoutOfMainFromBytes,
  projectLayoutOwnerForDocumentPath,
  resolveReservedFolderPath,
  createCommandRegistry,
  prepareProjectArchive,
  type CommandRegistry,
  DEFAULT_WORKBENCH_PANELS,
  upgradeBoardCopy,
  type ProjectLayoutOwner,
  foldPath,
  imageViewName,
  admittedAudioContentOf,
  applyGameSoundFont,
  audioPlayerName,
  type DocumentViewLease,
  type CloseResult,
  type GameSoundFontOutcome,
  type VisitEntry,
} from "@tk-reawakened/editor-model";
import { createProblemsController, createAuditionCommands, createBattleBackgroundAuditionCommands, createAuditionControls, createCreatorTestsController, leaseLanguageClient, listAudioPlayerMidiSongs, loadAudioPlayerBanks, mountCheckpoints, mountAssetPicker, mountAudioPlayer, mountImageView, mountNewBoard, mountPreferences, mountRunStatus, mountScriptWorkflow, mountShell, mountTilesetCuration, readAuthorSoundFont, readGameSoundFontPath, type AuditionControls, type AuditionPanel, type AuditionPathResolution, type AudioPreviewOutcome, type BattleBackgroundAuditionTarget, type LanguageLease, type OpenCurationReview, type SourceVisit, type ViewHandle } from "@tk-reawakened/editor-ui";
import { mountDocumentView, programPreferencesModelFor, type DocumentView, type WebProject } from "./index.ts";
import { webTilesetCurationPort } from "./tileset-curation.ts";
import { projectFilePath, rootFolderOf } from "./language.ts";

import { createBrowserSplitState } from "./browser-split.ts";
import { DOCUMENT_FIELDS_ATTRIBUTE, mountBoardInspectorDock, type BoardInspectorDock, type BoardWorkspacePort } from "@tk-reawakened/editor-ui";
import { platformError, platformOk, type PlatformResult } from "@tk-reawakened/platform-services";

/** The setting that keeps the layout: panel identifiers, sides, visibility and sizes only (ADR 0022 D7.1). */
const LAYOUT_SETTING = "workbench.layout";
/** Which saved run setup the Run button runs, in the user settings layer (ADR 0022 D8.7). */
const RUN_SETUP_SETTING = "run.setup";

export interface WorkbenchOptions {
  /** Where the project's type folders are; the project root by default. */
  readonly projectLayout?: ProjectLayout;
  /** The running project's main file (`.gam`), so program editors give the language server the project; none by default. */
  readonly main?: string;
  /** Live host Help commands, including commands registered by the currently mounted help panel. */
  readonly helpCommands?: CommandRegistry;
  /** Shared in-memory output log for the host page session. */
  readonly outputLog?: SessionMessageLog;
  /** The host's app icon, shown on the application menu button in place of ☰. */
  readonly menuIconUrl?: string;
  /** The shared browser workbench's focus-following inspector slot. */
  readonly onInspectorElement?: (element: HTMLElement | null) => void;
  readonly onCharacterInspectorElement?: (element: HTMLElement | null) => void;
  /** The active mounted browser editor, or its non-board document, follows actual pane focus. */
  readonly onActiveBoardView?: (view: { readonly viewKey: string; readonly document: AnyDocument | null }) => void;
  /** Creates a per-pane board workspace port; forwarded as the final argument of that pane's mount. */
  readonly boardWorkspaceForView?: (viewKey: string, document: AnyDocument) => BoardWorkspacePort | undefined;
  /** Optional per-mount customization; called once for each independently mounted editor view. */
  readonly mountDocumentView?: typeof mountDocumentView;
}

/** The kinds whose files a linked Open can show in their own editor tab here; a picture or sound file is not one of them. */
const LINKED_EDITOR_KINDS = ["board", "program", "item", "character", "enemy", "tile-bitmap", "tile-animation", "animation", "special-move", "status-effect"] as const;
type LinkedEditorKind = (typeof LINKED_EDITOR_KINDS)[number];
const isLinkedEditorKind = (kind: string | undefined): kind is LinkedEditorKind => (LINKED_EDITOR_KINDS as readonly (string | undefined)[]).includes(kind);

/** What an asset picker is asked for: a folder (by asset kind), the extensions the field takes, and what the field is called. */
export interface PickAssetRequest {
  readonly kind: AssetKind;
  readonly extensions: readonly string[];
  /** Also offer files outside `extensions` whose own bytes the field accepts (audio: a WAV or MIDI header). */
  readonly content?: AssetContent;
  readonly field: string;
  /** The picker's title, when it should say more than the field. */
  readonly title?: string;
}

export interface Workbench {
  readonly tree: ProjectTree;
  readonly tabs: Tabs;
  readonly layout: LayoutModel;
  readonly visits: Visits;
  /** The document in the pane that currently owns editor focus. */
  activeDocument(): AnyDocument | null;
  /** Capture the precise view owning focus so an async action can close that same view later. */
  activeView(): { readonly document: AnyDocument; close(): Promise<CloseResult> } | null;
  /** The document attached to the split pane, independently of which pane owns focus. */
  splitDocument(): AnyDocument | null;
  /** Close the optional split view through its view lease, asking before its last view loses unsaved work. */
  closeSplitView(): Promise<CloseResult>;
  /** Open the file the way its route says; a Toolkit document opens in a tab (or comes to the front, if it is open). */
  openPath(path: string): Promise<void>;
  /** Open an already loaded document after resolving and caching its owning game layout. */
  openDocument(document: AnyDocument): Promise<string | null>;
  /** Follow a link from `origin` to `path` in a tab, remembering where it came from. */
  visit(origin: AnyDocument, path: string): Promise<VisitResult>;
  /** Go back to where the latest visit started, opening it again if it was closed. */
  returnFromVisit(): Promise<ReturnResult>;
  /** Resolve the declared owner and type-folder layout for any project-relative document path. */
  ownerForDocumentPath(path: string): Promise<ProjectLayoutOwner>;
  /** Make the board-audition panel owned by this workbench for an additional view of its document. */
  auditionForDocument(document: AnyDocument): DocumentView["audition"];
  /** Show a folder-aware picker over the workbench and resolve with its outcome; unchosen leaves the field as it was. */
  pickAsset(request: PickAssetRequest, originPath?: string): Promise<PickOutcome>;
  /**
   * Make a new file for a reference row (issue #4972) with the New command for its kind, and resolve with the reference
   * to store. `created: false` means the author cancelled or the host refused (a refusal is said in a dialog) and the
   * row keeps what it had; the file is written where that kind's New command writes, never over an existing file.
   */
  createReference(request: ReferenceCreateRequest): Promise<CreateReferenceOutcome>;
  /**
   * Show the editor preferences over the workbench (T-08). They are read from and saved to the host's settings (the
   * browser's storage for the user layer, `.tkr/editor-settings.json` for the project layer) and never to the game.
   * Escape or the Close button closes them and gives focus back to where it was. Opening them twice shows one.
   */
  openPreferences(): void;
  /**
   * Make a new board (T-20) and open it in a tab. With "Ask before creating a board" on, the new-board questions are shown
   * over the workbench, starting from the last choices; with it off, the board is made from those choices with the first
   * free name. A board is never made over a file. Resolves with the new board's path, or `null` when nothing was made
   * (cancelled, refused or failed; a refusal is said in a dialog).
   */
  newBoard(): Promise<string | null>;
  /**
   * Make a new program (T-40) and open it in a tab. The author names it in the Save dialog, which starts from the first free
   * name in the programs folder; the file starts with the header template of the preferences and is never made over a file.
   * Resolves with the new program's path, or `null` when nothing was made (cancelled, refused or failed; a refusal is said in a dialog).
   */
  newProgram(): Promise<string | null>;
  newAnimation(): Promise<string | null>;
  /**
   * Review and apply a script workflow (story 13.16, T-42, T-43, T-44, T-46): format, normalise capitalisation, update
   * older syntax or clean up, over the program in front or every program in the project. The language server's result for
   * each program is shown beside the original, the author can leave any program out or cancel, and nothing is written
   * until Apply (docs/spec/engine/rpgcode-tooling.md#tool-11). Resolves when the review closes.
   */
  reviewScripts(transform: ScriptTransformId): Promise<void>;
  /**
   * Make a new bitmap font (T-65) and open it in a tab. The author names it in the Save dialog, which starts from the first
   * free name in the project's Font folder; the file is version 2.0 with all 256 glyphs empty and is never made over a file.
   * Resolves with the new font's path, or `null` when nothing was made.
   */
  newFont(): Promise<string | null>;
  newAnimatedTile(): Promise<string | null>;
  /** The layout as identifiers and numbers. */
  saveLayout(): SavedLayout;
  dispose(): void;
}

export interface BrowserProjectLayoutOwner extends ProjectLayoutOwner {
  readonly prospectiveLayout: ProjectLayout | null;
}
export async function declaredProjectLayouts(
  project: WebProject,
  selectedMain: string | null,
  mode: "loose" | "readable" | "declared" = "loose",
): Promise<readonly BrowserProjectLayoutOwner[]> {
  const requireReadable = mode !== "loose";
  const paths = new Set<string>();
  if (selectedMain !== null) paths.add(selectedMain);
  const visit = async (folder: string): Promise<void> => {
    const listed = await project.services.fs.list(folder);
    if (!listed.ok) {
      if (listed.error.code === "not-found") return;
      if (requireReadable) throw new Error(`Could not list ${folder || "."}: ${listed.error.message}`);
      return;
    }
    for (const entry of listed.value) {
      const path = folder === "" ? entry.name : `${folder}/${entry.name}`;
      if (entry.kind === "directory") await visit(path);
      else if (entry.kind === "file" && /\.gam$/i.test(entry.name)) paths.add(path);
    }
  };
  await visit("");
  const owners = await Promise.all([...paths].map(async (mainPath): Promise<BrowserProjectLayoutOwner | null> => {
    const readable = await project.services.fs.readProject(project.project.id, mainPath);
    if (!readable.ok) {
      if (readable.error.code === "not-found") return null;
      if (requireReadable) throw new Error(`Could not read ${mainPath}: ${readable.error.message}`);
      return { mainPath, layout: { projectFolder: "" }, prospectiveLayout: null };
    }
    const layout = await (mode === "declared" ? declaredProjectLayoutOfMainFromBytes : projectLayoutOfMainFromBytes)(project.services.fs, readable.value, mainPath);
    if (layout === null) return null;
    const prospective = mode === "readable"
      ? await projectLayoutOfMainFromBytes(project.services.fs, readable.value, mainPath, true)
      : null;
    return {
      mainPath,
      layout,
      prospectiveLayout: prospective !== null
        && foldPath(prospective.projectFolder) !== foldPath(layout.projectFolder) ? prospective : null,
    };
  }));
  return owners.filter((owner): owner is BrowserProjectLayoutOwner => owner !== null);
}

/**
 * The browser host's workbench (stories 11.4, T-01 to T-05): the shell of Files and Game panels and document tabs over
 * one project, the editors mounted into the shell's editor slot, linked visits, and the asset picker. Tabs hold the
 * documents' view leases; the editors it mounts hold none, so closing a tab is the one place unsaved work is asked about.
 */
export function createWorkbench(project: WebProject, element: HTMLElement, options: WorkbenchOptions = {}): Workbench {
  const projectLayout = options.projectLayout ?? { projectFolder: "" };
  const main = options.main ?? null;
  const { workspace, services } = project;
  const outputLog = options.outputLog ?? createSessionMessageLog();
  const tree = createProjectTree({ services, workspace });
  const tabs = createTabs(workspace);
  const visits = createVisits(workspace);
  const layoutPanels = services.nativeMenu === undefined && options.menuIconUrl !== undefined
    ? DEFAULT_WORKBENCH_PANELS
    : DEFAULT_WORKBENCH_PANELS.map((panel) => panel.id === "tileset" ? { ...panel, visible: true } : panel);
  const layout = createLayoutModel(layoutPanels);
  let slot: HTMLElement | null = null;
  let splitSlot: HTMLElement | null = null;
  const splitState = createBrowserSplitState();
  let splitEntry: { readonly viewKey: string; readonly document: AnyDocument; readonly view: DocumentView; readonly lease: DocumentViewLease; readonly container: HTMLElement } | null = null;
  let focusedPane: "primary" | "split" = "primary";
  let lastPrimaryTab: string | null = null;
  let nextViewId = 1;
  const views = new Map<string, { readonly viewKey: string; readonly document: AnyDocument; readonly view: DocumentView; shownIn: HTMLElement | null }>();
  const activeDocument = (): AnyDocument | null => {
    if (focusedPane === "split") return splitEntry?.document ?? null;
    const active = tabs.getSnapshot().active;
    return active === null ? null : views.get(active)?.document
      ?? workspace.documents().find((candidate) => candidate.identity.key === active)
      ?? null;
  };
  const mountView = options.mountDocumentView ?? mountDocumentView;
  const boardInspectorElements = new Map<string, HTMLElement>();
  const characterInspectorElements = new Map<string, HTMLElement>();
  let boardInspectorDock: BoardInspectorDock | null = null;
  let characterInspectorSlot: HTMLElement | null = null;
  let activeBoardViewKey: string | null = null;
  const boardWorkspaceFor = (key: string, document: AnyDocument): BoardWorkspacePort | undefined => {
    if (document.kind !== "board") return undefined;
    const supplied = options.boardWorkspaceForView?.(key, document);
    if (supplied !== undefined) return supplied;
    const inspector = element.ownerDocument.createElement("div");
    inspector.setAttribute(DOCUMENT_FIELDS_ATTRIBUTE, "");
    boardInspectorElements.set(key, inspector);
    return { kind: "local", inspector, reveal: () => {
      if (activeBoardViewKey === key) boardInspectorDock?.reveal();
    }, reportNotice: (message) => {
      if (boardInspectorDock?.reportNotice(message) !== true) void tell(message);
    } };
  };
  let declaredLayouts: Promise<readonly BrowserProjectLayoutOwner[]> | null = null;
  let declaredAssetLayouts: Promise<readonly BrowserProjectLayoutOwner[]> | null = null;
  let knownLayouts: readonly BrowserProjectLayoutOwner[] | null = null;
  const layouts = (): Promise<readonly BrowserProjectLayoutOwner[]> => {
    declaredLayouts ??= declaredProjectLayouts(project, main).then((owners) => {
      knownLayouts = owners;
      return owners;
    });
    return declaredLayouts;
  };
  const refreshLayouts = async (requireReadable = false): Promise<readonly BrowserProjectLayoutOwner[]> => {
    const owners = await declaredProjectLayouts(project, main, requireReadable ? "readable" : "loose");
    knownLayouts = owners;
    declaredLayouts = Promise.resolve(owners);
    declaredAssetLayouts = null;
    return owners;
  };
  const assetLayouts = (): Promise<readonly BrowserProjectLayoutOwner[]> => {
    declaredAssetLayouts ??= declaredProjectLayouts(project, main, "declared");
    return declaredAssetLayouts;
  };
  const fallbackOwnerForPath = (path: string): ProjectLayoutOwner => {
    const selectedFolder = foldPath(projectLayout.projectFolder).replace(/^\/+|\/+$/g, "");
    const foldedPath = foldPath(path);
    if (selectedFolder !== "" && (foldedPath === selectedFolder || foldedPath.startsWith(`${selectedFolder}/`))) {
      return { mainPath: main, layout: projectLayout };
    }
    if (selectedFolder === "" && main !== null) return { mainPath: main, layout: projectLayout };
    return { mainPath: null, layout: { projectFolder: "" } };
  };
  const ownerForPathSync = (path: string): ProjectLayoutOwner =>
    (knownLayouts === null ? null : projectLayoutOwnerForDocumentPath(path, knownLayouts)) ?? fallbackOwnerForPath(path);
  const ownersByDocument = new Map<string, ProjectLayoutOwner>();
  const ownerForPath = async (path: string): Promise<ProjectLayoutOwner> => {
    // A mounted fight background's links and audition controls share one layout. Refreshing the list of
    // declared games must not make its picker or Run menu point at a different recording (#3619).
    if (kindForPath(path)?.id === "battle-background") {
      const { key } = createDocumentIdentity(project.project.id, path);
      const mountedOwner = views.has(key) ? ownersByDocument.get(key) : undefined;
      if (mountedOwner !== undefined) return mountedOwner;
    }
    const owner = projectLayoutOwnerForDocumentPath(path, await layouts());
    return owner ?? fallbackOwnerForPath(path);
  };
  const activeAssetLayout = async (): Promise<ProjectLayout> => {
    const document = activeDocument();
    if (document === null) return projectLayout;
    if (document.kind === "main") {
      return (await layouts()).find((owner) => owner.mainPath === document.identity.path)?.layout ?? projectLayout;
    }
    const path = document.identity.path;
    if (kindForPath(path)?.id === "battle-background") {
      const { key } = createDocumentIdentity(project.project.id, path);
      const mountedOwner = views.has(key) ? ownersByDocument.get(key) : undefined;
      if (mountedOwner !== undefined) return mountedOwner.mainPath === null ? projectLayout : mountedOwner.layout;
    }
    const owner = projectLayoutOwnerForDocumentPath(path, await assetLayouts());
    if (owner === null) return fallbackOwnerForPath(path).layout;
    return owner.mainPath === null ? projectLayout : owner.layout;
  };
  // Fight backgrounds keep the same mounted owner for their assets, the shell dock and the Run menu (#3619, #3621).
  const shellOwnerForPath = (path: string): ProjectLayoutOwner => {
    const active = tabs.getSnapshot().active;
    const entry = active === null ? undefined : views.get(active);
    if (entry?.document.kind === "battle-background" && entry.document.identity.path === path) {
      const owner = ownersByDocument.get(entry.document.identity.key);
      if (owner !== undefined) return owner;
    }
    return ownerForPathSync(path);
  };
  // The focused document owns the browser shelf's layout and curation port.
  const activeOwnerForPath = (path: string): ProjectLayoutOwner => {
    const document = activeDocument();
    if (document?.kind === "battle-background" && document.identity.path === path) {
      const owner = ownersByDocument.get(document.identity.key);
      if (owner !== undefined) return owner;
    }
    return shellOwnerForPath(path);
  };

  const backgroundTarget = (document: BattleBackgroundDocument, controls: AuditionControls, layout: ProjectLayout): BattleBackgroundAuditionTarget => ({
    controls,
    reference: (field) => document.getSnapshot()[field],
    resolvePath: async (reference) => {
      const requested = referencePath(layout, "media", reference);
      try {
        const resolved = await resolveDocumentPath(services.fs, requested);
        if (!resolved.ok) return { ok: false, message: resolved.kind === "case-conflict" ? resolved.message : `Could not check ${requested}: ${resolved.error.message}` };
        if (!resolved.exists) return { ok: false, message: `${requested} is not in the project, so there is nothing to audition.` };
        const separator = resolved.path.lastIndexOf("/");
        const parent = separator < 0 ? "" : resolved.path.slice(0, separator);
        const name = separator < 0 ? resolved.path : resolved.path.slice(separator + 1);
        const listed = await services.fs.list(parent);
        if (!listed.ok) return { ok: false, message: `Could not check ${resolved.path}: ${listed.error.message}` };
        if (!listed.value.some((entry) => entry.name === name && entry.kind === "file")) {
          return { ok: false, message: `${resolved.path} is not a file, so there is nothing to audition.` };
        }
        return { ok: true, path: resolved.path };
      } catch (error) {
        return { ok: false, message: `Could not resolve "${reference}": ${error instanceof Error ? error.message : String(error)}` };
      }
    },
  });
  /**
   * Resolve current game declarations without replacing the layouts already in use by mounted editors.
   * Native skins use this for both picking and refreshing their preview (#3536).
   */
  const freshOwnerForPath = async (path: string): Promise<ProjectLayoutOwner> => {
    const owner = projectLayoutOwnerForDocumentPath(path, await declaredProjectLayouts(project, main));
    // No game declares this path any more, so it is loose and its folders are the project root. The startup layout is
    // deliberately not restored here: a skin whose game went away must read the root folders, and the picker with it.
    return owner ?? { mainPath: null, layout: { projectFolder: "" } };
  };
  const resolveCurationOwner = async (path: string): Promise<ProjectLayoutOwner | null> =>
    projectLayoutOwnerForDocumentPath(path, await declaredProjectLayouts(project, main, "declared"));
  /**
   * A curation capture asks for every project path's owner. Resolving them in one batch walks the declared
   * layout once instead of once per path (#5041); `verify` re-walks and proves no path changed hands.
   */
  const resolveCurationOwners = async (paths: readonly string[]): Promise<{
    readonly owners: ReadonlyMap<string, ProjectLayoutOwner | null>;
    readonly verify: () => Promise<string | null>;
  }> => {
    const declared = paths.length === 0 ? [] : await declaredProjectLayouts(project, main, "declared");
    const owners = new Map<string, ProjectLayoutOwner | null>();
    for (const path of paths) owners.set(path, projectLayoutOwnerForDocumentPath(path, declared));
    return {
      owners,
      verify: async () => {
        if (paths.length === 0) return null;
        const fresh = await declaredProjectLayouts(project, main, "declared");
        for (const path of paths) {
          const before = projectLayoutOwnerForDocumentPath(path, declared);
          const after = projectLayoutOwnerForDocumentPath(path, fresh);
          if (before?.mainPath !== after?.mainPath
            || before?.layout.projectFolder !== after?.layout.projectFolder) {
            return "The declared game ownership inventory changed during curation. Review again.";
          }
        }
        return null;
      },
    };
  };
  registerDeclaredProjectOwnerResolver(project, resolveCurationOwner);
  /** The audition controls of the board tab in front, or none when the front tab is not a board. */
  const activeAudition = (): AuditionControls | null => {
    if (focusedPane === "split") return splitEntry?.document.kind === "board" ? splitEntry.view.audition?.controls ?? null : null;
    const active = tabs.getSnapshot().active;
    const entry = active === null ? undefined : views.get(active);
    return entry?.document.kind === "board" ? entry.view.audition?.controls ?? null : null;
  };
  const auditionCommands = createAuditionCommands(activeAudition);
  /** The registry the board buttons execute through. The palette receives the same commands via `extraCommands`. */
  const auditionRegistry = createCommandRegistry(auditionCommands);
  let focusedBackground: { readonly identityKey: string; readonly target: BattleBackgroundAuditionTarget; readonly controls: AuditionControls } | null = null;
  const activeBackground = (): BattleBackgroundAuditionTarget | null => {
    const active = tabs.getSnapshot().active;
    if (focusedBackground?.identityKey === active) return focusedBackground.target;
    const entry = active === null ? undefined : views.get(active);
    if (entry?.document.kind !== "battle-background") return null;
    const background = entry.document as BattleBackgroundDocument;
    const controls = entry.view.audition?.controls;
    if (controls === undefined) return null;
    const owner = ownersByDocument.get(entry.document.identity.key) ?? fallbackOwnerForPath(entry.document.identity.path);
    return backgroundTarget(background, controls, owner.layout);
  };
  const battleBackgroundCommands = createBattleBackgroundAuditionCommands(activeBackground);
  /** An audition owned by a board or fight-background document. */
  const auditionFor = (document: AnyDocument): AuditionPanel | undefined => {
    if ((document.kind !== "board" && document.kind !== "battle-background") || services.audioOutput === undefined) return undefined;
    const owner = ownersByDocument.get(document.identity.key) ?? fallbackOwnerForPath(document.identity.path);
    const controls = createAuditionControls({ audioOutput: services.audioOutput, fs: services.fs, projectId: document.identity.projectId, layout: owner.layout, main: owner.mainPath });
    if (document.kind === "board") return { controls, commands: auditionRegistry };
    const background = document as BattleBackgroundDocument;
    const target = backgroundTarget(background, controls, owner.layout);
    return {
      controls,
      commands: createCommandRegistry(createBattleBackgroundAuditionCommands(() => target)),
      onFocus: () => { focusedBackground = { identityKey: document.identity.key, target, controls }; },
      onDispose: () => {
        if (focusedBackground?.controls === controls) focusedBackground = null;
      },
    };
  };
  const auditionForDocument = (document: AnyDocument): AuditionPanel | undefined => {
    const panel = auditionFor(document);
    if (panel === undefined || document.kind === "battle-background") return panel;
    return { controls: panel.controls, commands: createCommandRegistry(createAuditionCommands(() => panel.controls)) };
  };
  let version = 0;
  let disposed = false;
  const packageReads = new AbortController();
  let openPrefs: (() => void) | null = null;
  let openNewBoard: (() => void) | null = null;
  let closeRecovery: (() => void) | null = null;
  let closeCurationReview: (() => void) | null = null;
  let curationReviewOrigin: HTMLDialogElement | null = null;
  let closePicker: (() => void) | null = null;
  /** The open read-only image viewer (T-83), so a second image replaces the first instead of stacking dialogs. */
  /** Each run's pane, by its tab key. A pane is hidden, never detached, while another tab is in front: moving the player's frame would reload it. */
  const runPanes = new Map<string, HTMLElement>();
  let runs = 0;
  /** The right drawer as a view sees it; the layout keeps whether it is open. */
  const inspectorDrawer = {
    isOpen: () => layout.getPanels().find((panel) => panel.id === "tileset")?.visible ?? true,
    show: () => layout.show("tileset"),
    hide: () => layout.hide("tileset"),
    subscribe: (listener: () => void) => layout.subscribe(listener),
  };
  const programInspectorDrawer = {
    ...inspectorDrawer,
    isOpen: () => inspectorDrawer.isOpen() || !layout.isVisibilityExplicit("tileset"),
  };
  /** Each open image viewer (T-83), by its tab key, so opening the same picture again reads it again in its own tab. */
  const imageViews = new Map<string, ViewHandle>();
  /** Each read-only viewer's pane (T-80, T-83), by its tab key; a viewer holds no document and saves nothing. */
  const playerPanes = new Map<string, HTMLElement>();
  let players = 0;

  // Restore the saved layout without waiting for it: the defaults show until it arrives.
  void services.settings.get("user", LAYOUT_SETTING).then((saved) => {
    if (disposed || !saved.ok || typeof saved.value !== "string") return;
    try {
      layout.restore(JSON.parse(saved.value));
    } catch {
      // A layout that is not JSON is ignored; the defaults stay.
    }
  });
  const saveLayout = (): SavedLayout => layout.save();
  const unsubscribeLayout = layout.subscribe(() => {
    void services.settings.set("user", LAYOUT_SETTING, JSON.stringify(saveLayout()));
  });

  /**
   * Select a visit's one-based tile in the artwork editor already open for `document`, without changing its document,
   * drafts or history. A view still to be mounted is told by `sync` through the same handle before anything else touches it.
   */
  const revealSourceTile = (document: AnyDocument, tile: number | null, context: SourceVisit["context"]): void => {
    if (tile === null || document.kind !== "tileset") return;
    views.get(document.identity.key)?.view.revealTile?.(tile, context);
  };
  const primaryDocument = (): AnyDocument | null => {
    const active = tabs.getSnapshot().active;
    return active === null ? null : views.get(active)?.document ?? workspace.documents().find((candidate) => candidate.identity.key === active) ?? null;
  };
  const publishActiveView = (): void => {
    const primary = primaryDocument();
    const active = focusedPane === "split" && splitEntry !== null
      ? { viewKey: splitEntry.viewKey, document: splitEntry.document }
      : { viewKey: views.get(tabs.getSnapshot().active ?? "")?.viewKey ?? `browser-tab:${tabs.getSnapshot().active ?? "none"}`, document: primary };
    activeBoardViewKey = active.document?.kind === "board" ? active.viewKey : null;
    const boardVisible = activeBoardViewKey !== null;
    boardInspectorDock?.setTarget(
      activeBoardViewKey === null ? null : boardInspectorElements.get(activeBoardViewKey) ?? null,
      boardVisible,
    );
    const characterInspector = characterInspectorElements.get(active.viewKey) ?? null;
    if (characterInspectorSlot !== null && characterInspectorSlot.firstElementChild !== characterInspector) {
      characterInspectorSlot.replaceChildren(...(characterInspector === null ? [] : [characterInspector]));
    }
    options.onActiveBoardView?.(active);
  };

  const mountLiveView = (document: AnyDocument, container: HTMLElement, owner: ProjectLayoutOwner, viewKey: string, underTab: boolean): DocumentView => {
    const boardWorkspace = boardWorkspaceFor(viewKey, document);
    // These views provide content for the same focus-following drawer.
    const characterInspector = document.kind === "character" || document.kind === "item" || document.kind === "enemy" || document.kind === "program" || document.kind === "tileset"
      ? element.ownerDocument.createElement("div")
      : undefined;
    characterInspector?.setAttribute(DOCUMENT_FIELDS_ATTRIBUTE, "");
    if (characterInspector !== undefined) characterInspectorElements.set(viewKey, characterInspector);
    return mountView(project, document, container, owner.layout, async (visit) => {
      const result = await visitFrom(document, visit.path, viewKey);
      if (!result.ok) return "message" in result.error ? result.error.message : result.error.error.message;
      await show(result.document);
      revealSourceTile(result.document, visit.tile, visit.context);
      return null;
    }, {
      pickAsset: (request) => workbench.pickAsset(request, document.identity.path),
      referenceCreation: { kinds: ["programs", "animations"], create: (request) => workbench.createReference(request) },
      imageExists: async (reference) => {
        const listed = await listCandidates(services.fs, owner.layout, "bitmaps", []);
        const wanted = foldPath(reference.trim());
        return listed.candidates.some((candidate) => foldPath(candidate.reference) === wanted);
      },
      describeBoard: async (path) => {
        const target = referencePath(owner.layout, "boards", path);
        try {
          const opened = await workspace.open(target);
          if (!opened.ok) return { ok: false as const, message: "message" in opened.error ? opened.error.message : opened.error.error.message };
          if (opened.document.kind !== "board") return { ok: false as const, message: `${target} is not a board.` };
          const board = opened.document.getSnapshot() as BoardDocumentSnapshot;
          return { ok: true as const, target: { path: target, coordType: board.coordType, sizeX: board.sizeX, sizeY: board.sizeY, layers: board.layers } };
        } catch (error) {
          return { ok: false as const, message: error instanceof Error ? error.message : String(error) };
        }
      },
      pickArrival: async (request) => {
        const target = referencePath(owner.layout, "boards", request.destination);
        try {
          const opened = await workspace.open(target);
          if (!opened.ok) return { picked: false as const, message: "message" in opened.error ? opened.error.message : opened.error.error.message };
          if (opened.document.kind !== "board") return { picked: false as const, message: `${target} is not a board.` };
          if (disposed) return { picked: false as const, message: "The project closed before the destination board opened." };
          const problem = await show(opened.document);
          if (problem !== null) return { picked: false as const, message: problem };
          const view = views.get(opened.document.identity.key)?.view;
          if (view?.requestArrivalPick === undefined) return { picked: false as const, message: `${target} is not open as a board editor in this host.` };
          const outcome = await view.requestArrivalPick();
          // The task returns to the interaction that opened it; applying or cancelling happens there.
          const origin = workspace.documents().find((candidate) => candidate.identity.key === request.originKey);
          if (origin !== undefined && !disposed) await show(origin);
          return outcome;
        } catch (error) {
          return { picked: false as const, message: error instanceof Error ? error.message : String(error) };
        }
      },
      layout: owner.layout,
      mainPath: owner.mainPath,
      // TOOL-14: a definition or reference in another program opens it in its own tab, at the position.
      openProgramLocation: (uri, line, character) => {
        const path = projectFilePath(uri);
        if (path === null) {
          void tell(`${uri} is not a program of this project, so it cannot be opened here.`);
          return;
        }
        void openProgramSource(path, line + 1, character + 1).then((opened) => {
          if (!opened.ok) void tell(opened.error.message);
        });
      },
      inspectorDrawer: document.kind === "program" ? programInspectorDrawer : inspectorDrawer,
      canOpen: (path) => isLinkedEditorKind(kindForPath(path)?.id),
      openGameSettings: async (path) => {
        const opened = await workspace.open(path);
        if (!opened.ok) return "message" in opened.error ? opened.error.message : opened.error.error.message;
        return show(opened.document);
      },
      open: async (path) => {
        const kind = kindForPath(path)?.id;
        const layout = document.kind === "main" ? projectLayout : owner.layout;
        if (!isLinkedEditorKind(kind)) return "This value is inline code or has no linked asset editor. Its text has not been changed.";
        // Battle-data forms pass an already-resolved project path; other callers pass stored references.
        if (document.kind === "special-move" || document.kind === "status-effect" || document.kind === "battle-background") {
          const checked = await visitFrom(document, path, viewKey);
          if (!checked.ok) return "message" in checked.error ? checked.error.message : checked.error.error.message;
          await show(checked.document);
          return null;
        }
        const folder = kind === "board" ? "boards" : kind === "program" ? "programs" : kind === "item" ? "items" : kind === "character" ? "characters" : kind === "enemy" ? "enemies" : kind === "tile-bitmap" ? "bitmaps" : kind === "tile-animation" ? "tiles" : kind === "special-move" ? "specialMoves" : kind === "status-effect" ? "statusEffects" : "animations";
        const inFolder = path.toLowerCase().startsWith(referencePath(layout, folder, "").toLowerCase());
        const target = kind === "animation" || ((kind === "tile-bitmap" || kind === "tile-animation") && inFolder) || ((kind === "special-move" || kind === "status-effect" || kind === "program") && inFolder) ? path : referencePath(layout, folder, path);
        const visited = await visitFrom(document, target, viewKey);
        if (!visited.ok) return "message" in visited.error ? visited.error.message : visited.error.error.message;
        await show(visited.document);
        return null;
      },
      visits,
      returnFromVisit: async () => {
        let problem: string | null = null;
        const returned = await visits.returnFromVisit(undefined, async (document, visit) => {
          problem = await showReturnedVisit(document, visit);
        });
        if (!returned.ok) return returned.message;
        return problem ?? returned.message;
      },
      setInitialBoard: async (boardPath) => {
        if (owner.mainPath === null) return "No owning main game file is available, so this board cannot be made the initial board.";
        const link = linkFor(owner.layout, "boards", boardPath);
        if (!link.inside) return "This board is outside the owning game's Boards folder. The initial board has not changed.";
        const opened = await workspace.open(owner.mainPath);
        if (disposed || boardWorkspace?.kind === "local" && boardInspectorElements.get(viewKey) !== boardWorkspace.inspector) {
          return "The original board view closed. The initial board was not changed.";
        }
        if (!opened.ok) return "message" in opened.error ? opened.error.message : opened.error.error.message;
        if (opened.document.kind !== "main") return `${owner.mainPath} is not a main game document.`;
        const result = asMainDocument(opened.document).apply({ type: "apply-settings", changes: { initBoard: link.reference } });
        if (!result.ok) return result.rejection.message;
        const edit = opened.document.getSnapshot().edits.find((entry) => entry.editId === result.editId);
        services.document.edited({ document: opened.document.identity.key, editId: result.editId, label: edit?.label ?? "Set initial board" });
        return "Initial board changed in the main game file. Save that file separately.";
      },
      ...(owner.mainPath === null ? {} : {
        get initialBoardPath() {
          const mainDocument = workspace.documents().find((candidate) => candidate.identity.path === owner.mainPath && candidate.kind === "main");
          const reference = mainDocument === undefined ? "" : asMainDocument(mainDocument).getSnapshot().settings.initBoard;
          return reference === "" ? "" : referencePath(owner.layout, "boards", reference);
        },
      }),
    }, owner.mainPath, importBoard, (operation) => {
      const command = boardUpgradeCommands.find(({ id }) => id === `board.upgrade.${operation}`);
      if (command !== undefined) void command.run();
    }, auditionFor(document), () => freshOwnerForPath(document.identity.path).then((current) => current.layout), boardWorkspace, owner,
    resolveCurationOwner, characterInspector, underTab);
  };

  /** Bring the editors in line with the tabs: the active tab's editor is in the slot, the others are hidden, a closed tab's is gone. */
  const sync = (): void => {
    if (disposed) return;
    const snapshot = tabs.getSnapshot();
    if (snapshot.active !== lastPrimaryTab) {
      lastPrimaryTab = snapshot.active;
      focusedPane = snapshot.active === null && splitEntry !== null ? "split" : "primary";
    }
    const open = new Set(snapshot.tabs.map((tab) => tab.key));
    for (const [key, entry] of [...views]) {
      if (!open.has(key)) {
        entry.view.dispose();
        boardInspectorElements.delete(entry.viewKey);
        characterInspectorElements.delete(entry.viewKey);
        views.delete(key);
      }
    }
    if (slot === null) return;
    for (const tab of snapshot.tabs) {
      const pane = runPanes.get(tab.key) ?? playerPanes.get(tab.key);
      if (pane !== undefined) {
        if (pane.parentElement !== slot) slot.append(pane);
        pane.hidden = tab.key !== snapshot.active;
        continue;
      }
      const document = workspace.documents().find((candidate) => candidate.identity.key === tab.key);
      if (document === undefined) continue;
      const owner = ownersByDocument.get(tab.key) ?? { mainPath: main, layout: projectLayout };
      let entry = views.get(tab.key);
      if (tab.key === snapshot.active) {
        if (entry === undefined) {
          const viewKey = `browser-view:${nextViewId++}`;
          const container = slot.ownerDocument.createElement("div");
          container.className = "tkr-editor-pane";
          slot.append(container);
          entry = { viewKey, document, view: mountLiveView(document, container, owner, viewKey, true), shownIn: container };
          views.set(tab.key, entry);
        } else if (entry.shownIn === null) {
          const container = slot.ownerDocument.createElement("div");
          container.className = "tkr-editor-pane";
          slot.append(container);
          entry.view.show(container);
          entry.shownIn = container;
        } else if (entry.shownIn.hidden) {
          entry.shownIn.hidden = false;
          entry.view.refreshAssets?.();
        }
      } else if (entry !== undefined && entry.shownIn !== null) {
        // Retain the document's mounted view so a linked visit returns to its cursor, selection and draft.
        entry.shownIn.hidden = true;
      }
    }
    const split = splitState.getSnapshot();
    if (splitEntry !== null && splitEntry.viewKey !== split?.viewKey) {
      splitEntry.view.dispose();
      boardInspectorElements.delete(splitEntry.viewKey);
      characterInspectorElements.delete(splitEntry.viewKey);
      splitEntry.lease.dispose();
      splitEntry.container.remove();
      splitEntry = null;
    }
    if (splitSlot !== null && split !== null) {
      const document = workspace.documents().find((candidate) => candidate.identity.key === split.documentKey);
      if (document !== undefined) {
        if (splitEntry === null) {
          const owner = ownersByDocument.get(document.identity.key) ?? fallbackOwnerForPath(document.identity.path);
          const container = splitSlot.ownerDocument.createElement("div");
          container.className = "tkr-editor-pane";
          const lease = workspace.attachView(document);
          // The second pane has no tab above it, and its document's tab may be closed: this view says so itself.
          const view = mountLiveView(document, container, owner, split.viewKey, false);
          splitEntry = { viewKey: split.viewKey, document, view, lease, container };
        }
        if (splitEntry.container.parentElement !== splitSlot) splitSlot.append(splitEntry.container);
      }
    }
    if (splitSlot !== null && split === null) splitSlot.replaceChildren();
    if (focusedPane === "split" && splitEntry === null) focusedPane = "primary";
    markActivePane();
    splitState.setFocused(focusedPane === "split");
    publishActiveView();
    for (const pane of [...slot.children]) if (pane.childNodes.length === 0) pane.remove();
  };
  const unsubscribeTabs = tabs.subscribe(sync);
  const unsubscribeSplit = splitState.subscribe(sync);
  const markActivePane = (): void => {
    if (focusedPane === "split" && splitSlot !== null) {
      splitSlot.setAttribute("data-active-editor-pane", "true");
      slot?.removeAttribute("data-active-editor-pane");
    } else {
      slot?.setAttribute("data-active-editor-pane", "true");
      splitSlot?.removeAttribute("data-active-editor-pane");
    }
  };
  const setFocusedPane = (pane: "primary" | "split"): void => {
    focusedPane = pane;
    markActivePane();
    splitState.setFocused(pane === "split");
    publishActiveView();
  };

  const show = async (document: AnyDocument): Promise<string | null> => {
    try {
      ownersByDocument.set(document.identity.key, await ownerForPath(document.identity.path));
    } catch (error) {
      return `Could not resolve the owning game's layout for ${document.identity.path}: ${error instanceof Error ? error.message : String(error)}`;
    }
    if (disposed) return "The workbench is closed.";
    if (splitEntry?.document === document && !tabs.getSnapshot().tabs.some((tab) => tab.key === document.identity.key)) {
      setFocusedPane("split");
      splitSlot?.focus();
      return null;
    }
    tabs.open(document);
    setFocusedPane("primary");
    version += 1;
    return null;
  };
  // The control that opened a linked file, so Return puts a keyboard user back on it. The application
  // menu runs its commands from its own button, which is not a place in the document: Return then goes to the pane.
  // It belongs to the visit, not to the document, so a chain that passes one document twice keeps each control.
  const visitOpeners = new WeakMap<VisitEntry, HTMLElement>();
  const visitFrom = async (...[origin, path, viewKey]: Parameters<typeof visits.visit>): ReturnType<typeof visits.visit> => {
    const opener = element.ownerDocument.activeElement;
    const result = await visits.visit(origin, path, viewKey);
    const entry = visits.getSnapshot().stack.at(-1);
    // A visit to the origin itself is not recorded, so the last entry can be an older visit.
    if (result.ok && entry?.originPath === origin.identity.path && entry.targetPath === result.document.identity.path) {
      // Return from a linked board goes to the pane around the board, not to the link's Open button.
      const betweenBoards = origin.kind === "board" && result.document.kind === "board";
      if (!betweenBoards && opener instanceof HTMLElement && (slot?.contains(opener) === true || splitSlot?.contains(opener) === true || opener.closest(".tkr-workbench-inspector") !== null)) visitOpeners.set(entry, opener);
      else visitOpeners.delete(entry);
    }
    return result;
  };
  const focusReturned = (visit: VisitEntry, pane: HTMLElement | null): void => {
    const opener = visitOpeners.get(visit);
    if (opener?.isConnected === true) {
      opener.focus();
      if (element.ownerDocument.activeElement === opener) return;
    }
    pane?.focus({ preventScroll: true });
  };
  const showReturnedVisit = async (document: AnyDocument, visit: VisitEntry): Promise<string | null> => {
    const { originViewKey } = visit;
    const primaryOriginView = views.get(document.identity.key);
    const capturedPrimaryViewClosed = originViewKey !== null
      && originViewKey !== splitEntry?.viewKey
      && primaryOriginView?.viewKey !== originViewKey;
    const splitIsOnlyOrigin = originViewKey === null
      && !tabs.getSnapshot().tabs.some((tab) => tab.key === document.identity.key);
    if (splitEntry?.document === document && (originViewKey === splitEntry.viewKey || capturedPrimaryViewClosed || splitIsOnlyOrigin)) {
      focusedPane = "split";
      markActivePane();
      splitState.setFocused(true);
      publishActiveView();
      focusReturned(visit, splitSlot);
      return null;
    }
    const problem = await show(document);
    if (problem === null) focusReturned(visit, slot);
    return problem;
  };
  const openDocument = async (document: AnyDocument): Promise<string | null> => {
    try {
      await refreshLayouts();
    } catch (error) {
      return `Could not refresh the owning game's layout for ${document.identity.path}: ${error instanceof Error ? error.message : String(error)}`;
    }
    return show(document);
  };
  /** Open an image asset read-only in its own tab (T-83). The viewer holds the bytes it read and never writes them back. */
  const showImageViewer = (path: string): void => {
    if (disposed) return;
    const key = `image:${path}`;
    let pane = playerPanes.get(key);
    if (pane === undefined) {
      pane = element.ownerDocument.createElement("div");
      pane.className = "tkr-editor-pane tkr-image-viewer-pane";
      playerPanes.set(key, pane);
    }
    imageViews.get(key)?.dispose();
    imageViews.set(key, mountImageView(pane, {
      path,
      readBytes: (requested) => services.fs.readProject(project.project.id, requested),
      onClose: () => { void tabs.close(key); },
    }));
    tabs.openView({
      key,
      title: path,
      kind: "image-viewer",
      file: path,
      close: () => {
        imageViews.get(key)?.dispose();
        imageViews.delete(key);
        playerPanes.get(key)?.remove();
        playerPanes.delete(key);
      },
    });
  };
  /**
   * Make a bank the owning game's default through its game-settings document (T-80, story 14.22). The edit is ordinary:
   * it is undoable there and reaches disk only when that document is saved. The bank file is only read.
   */
  const useAsGameSoundFont = async (bankPath: string): Promise<GameSoundFontOutcome> => {
    const owner = await freshOwnerForPath(bankPath);
    if (owner.mainPath === null) {
      return { status: "not-applied", message: `No game declares ${bankPath}, so there is no game file to change.` };
    }
    const bytes = await services.fs.readProject(project.project.id, bankPath);
    if (!bytes.ok) {
      return { status: "not-applied", message: `"${audioPlayerName(bankPath)}" could not be read: ${bytes.error.message}` };
    }
    const opened = await workspace.open(owner.mainPath);
    if (!opened.ok) return { status: "not-applied", message: "message" in opened.error ? opened.error.message : opened.error.error.message };
    if (opened.document.kind !== "main") return { status: "not-applied", message: `${owner.mainPath} is not a main game document.` };
    const outcome = applyGameSoundFont(asMainDocument(opened.document), owner.layout, bankPath, bytes.value);
    if (outcome.status !== "applied") return outcome;
    const edit = opened.document.getSnapshot().edits.find((entry) => entry.editId === outcome.editId);
    services.document.edited({ document: opened.document.identity.key, editId: outcome.editId, label: edit?.label ?? "Use this SoundFont for the game" });
    const problem = await show(opened.document);
    return problem === null ? outcome : { ...outcome, message: `${outcome.message} ${problem}` };
  };
  /**
   * Open an audio asset read-only in its own tab (T-80, story 14.17). It plays, stops and loops and never writes the
   * asset or the game's settings. The game's owning layout supplies the banks; no document is opened or saved.
   */
  const showAudioPlayer = async (path: string): Promise<void> => {
    if (disposed) return;
    const owner = await freshOwnerForPath(path);
    if (disposed) return;
    players += 1;
    const key = `audio:${players}`;
    const pane = element.ownerDocument.createElement("div");
    pane.className = "tkr-editor-pane tkr-audio-player-pane";
    const projectId = project.project.id;
    const handle = mountAudioPlayer(pane, {
      path,
      readBytes: (requested) => services.fs.readProject(projectId, requested),
      loadBanks: () => loadAudioPlayerBanks({ fs: services.fs, projectId, layout: owner.layout, main: owner.mainPath }),
      listMidiSongs: () => listAudioPlayerMidiSongs({ fs: services.fs, projectId, layout: owner.layout, main: owner.mainPath }),
      gameDefaultBank: await readGameSoundFontPath({ fs: services.fs, projectId, layout: owner.layout, main: owner.mainPath }),
      useAsGameSoundFont,
      audioOutput: services.audioOutput ?? null,
      onClose: () => { void tabs.close(key); },
    });
    playerPanes.set(key, pane);
    tabs.openView({
      key,
      title: `Audio: ${audioPlayerName(path)}`,
      kind: "audio-player",
      file: path,
      close: () => {
        playerPanes.delete(key);
        handle.dispose();
        pane.remove();
      },
    });
  };
  const openPath = async (path: string): Promise<void> => {
    const result = await tree.open(path);
    if (result.ok && result.via === "document") {
      const problem = await show(result.document);
      if (problem !== null) throw new Error(`Could not open ${path}: ${problem}`, { cause: problem });
    } else if (result.ok && result.via === "viewer") {
      showImageViewer(result.path);
    } else if (result.ok && result.via === "audio") {
      await showAudioPlayer(result.path);
    } else if (!result.ok) {
      const message = "message" in result.error ? result.error.message : result.error.error.message;
      throw new Error(`Could not open ${path}: ${message}`, { cause: message });
    }
  };
  /** What the tileset browser's "edit source" asks for: the file in a tab at its tile, or why it did not open. */
  const openSource = async (visit: SourceVisit): Promise<string | null> => {
    const result = await tree.open(visit.path);
    if (!result.ok) return "message" in result.error ? result.error.message : result.error.error.message;
    if (result.via !== "document") return null;
    const problem = await show(result.document);
    if (problem !== null) return problem;
    revealSourceTile(result.document, visit.tile, visit.context);
    return null;
  };

  /**
   * Import the file selected in Files as a same-stem scene and open it through the ordinary open route. Older boards
   * reach this even when their legacy view refuses them; a board open in a tab is refused while it has unsaved edits.
   */
  const importBoard = async (path: string) => {
    const { key } = createDocumentIdentity(project.project.id, path);
    const imported = await importSavedBoardAsScene({
      fs: services.fs,
      dialogs: services.dialogs,
      projectId: project.project.id,
      boardPath: path,
      hasPendingEdits: () => {
        const live = workspace.documents().find((candidate) => candidate.identity.key === key);
        if (live === undefined) return false;
        const snapshot = live.getSnapshot();
        return snapshot.dirty || snapshot.saving || snapshot.conflict !== null || workspace.pendingEdits(live).busy();
      },
    });
    if (!imported.ok) return imported;
    if (imported.value === null) return platformOk(undefined);
    // Both the board and Files routes update the tree before opening the new scene.
    await tree.refresh();
    const reason = await openSource({ path: imported.value, tile: null, context: null });
    return reason === null ? platformOk(undefined) : platformError("io-error", `${imported.value} was created but could not be opened: ${reason}`);
  };

  /** Say why something did not happen. Another project may be on screen once this one has closed, so then it goes to the output log. */
  const tell = async (message: string): Promise<void> => {
    if (disposed) outputLog.append({ text: `${project.project.name}: ${message}`, severity: "warning", source: "Editor" });
    else await services.dialogs.ask({ message, detail: "Nothing else was changed.", choices: [{ id: "ok", label: "OK" }], cancel: "ok" });
  };

  let closeScripts: (() => void) | null = null;
  let scriptsBusy = false;

  /** The programs open in a tab, as the workflow reads and edits them; a compiled program has no text and is not one. */
  const openScriptPrograms = (): readonly OpenScriptProgram[] =>
    workspace.documents().filter((document) => document.kind === "program").flatMap((document) => {
      const program = asProgramDocument(document);
      if (program.getSnapshot().compiled) return [];
      return [{
        path: program.identity.path,
        text: () => program.getSnapshot().text,
        busy: () => workspace.pendingEdits(document).busy(),
        replace: async (label, next) => {
          if (workspace.pendingEdits(document).busy()) return { ok: false as const, message: "it has typing that is still being applied; try again in a moment" };
          const result = program.apply({ type: "edit-text", label, edits: [{ from: 0, to: program.getSnapshot().text.length, text: next }] });
          return result.ok ? { ok: true as const } : { ok: false as const, message: result.rejection.message };
        },
      }];
    });

  const runScriptReview = async (transform: ScriptTransformId): Promise<void> => {
    // Typing a view has sent but the document has not answered is settled first, so the plan reads what the author sees.
    for (const document of workspace.documents()) if (document.kind === "program") await workspace.pendingEdits(document).settle();
    let lease: LanguageLease | null = null;
    let provider: ScriptTransformProvider | null = null;
    let mainUri: string | undefined;
    let unavailableReason: string | undefined;
    if (services.language === undefined || !services.capabilities.has("languageServer")) {
      unavailableReason = "This host has no language server, so programs cannot be formatted or updated here.";
    } else {
      const leased = await leaseLanguageClient(services.language, main === null ? null : { main });
      if (leased.ok) {
        lease = leased.lease;
        const { client } = leased.lease;
        provider = scriptProviderOver((params) => client.request(SCRIPT_TRANSFORM_REQUEST, params), (path) => client.uriOf(path));
        mainUri = main === null ? undefined : client.uriOf(main);
      } else unavailableReason = `The language server did not start: ${leased.message}.`;
    }
    if (disposed) {
      lease?.release();
      return;
    }
    const environment: ScriptWorkflowEnvironment = {
      fs: { ...services.fs, write: (path, bytes, expected) => services.fs.writeProject(project.project.id, path, bytes, expected) },
      provider,
      ...(unavailableReason === undefined ? {} : { unavailableReason }),
      history: createWizardHistory(workspace.checkpoints),
      openPrograms: openScriptPrograms,
      root: main === null ? "" : rootFolderOf(main),
      ...(mainUri === undefined ? {} : { projectMainUri: mainUri }),
      ...(main === null ? {} : { projectMainPath: main }),
      isProjectCurrent: () => !disposed,
    };
    const snapshot = tabs.getSnapshot();
    const activePath = snapshot.tabs.find((tab) => tab.key === snapshot.active)?.path ?? null;
    const doc = element.ownerDocument;
    const before = doc.activeElement;
    const overlay = doc.createElement("div");
    overlay.className = "tkr-picker-overlay";
    overlay.setAttribute("role", "dialog");
    overlay.setAttribute("aria-modal", "true");
    overlay.setAttribute("aria-label", `${SCRIPT_TRANSFORM_INFO[transform].name} (reviewed)`);
    // The page, not the workbench element: a re-render of the shell must never take the open review away.
    doc.body.append(overlay);
    const wasInert = element.hasAttribute("inert");
    element.setAttribute("inert", "");
    await new Promise<void>((resolve) => {
      const close = (): void => {
        // Only the review that owns the overlay may close it: a late callback from a cancelled review must never tear
        // down a review opened after it.
        if (closeScripts !== close) return;
        closeScripts = null;
        handle.dispose();
        lease?.release();
        overlay.remove();
        if (!wasInert) element.removeAttribute("inert");
        void tree.refresh();
        if (before instanceof HTMLElement) before.focus();
        resolve();
      };
      const handle = mountScriptWorkflow(overlay, {
        transform,
        activeProgram: activePath !== null && /\.(prg|rnc)$/i.test(activePath) ? activePath : null,
        plan: (scope, control) => planScriptWorkflow(environment, transform, scope, control),
        review: (plan) => createScriptReview(environment, plan),
        onClose: close,
      });
      closeScripts = close;
    });
  };

  const reviewScripts = async (transform: ScriptTransformId): Promise<void> => {
    if (scriptsBusy || disposed) return;
    scriptsBusy = true;
    try {
      await runScriptReview(transform);
    } finally {
      scriptsBusy = false;
    }
  };

  /** Every reviewed script workflow is a command of the menu and the palette (ADR 0038). */
  const scriptCommands: readonly WorkbenchCommand[] = SCRIPT_TRANSFORM_IDS.map((id) => ({
    id: `script.${id}`,
    category: "Edit",
    label: `${SCRIPT_TRANSFORM_INFO[id].name} (reviewed)…`,
    // Every review comes from the language server, so a host without one offers none.
    disabled: services.language === undefined,
    run: () => reviewScripts(id),
  }));

  const pendingBoardEdits = (boardPath: string): boolean => {
    const document = workspace.documents().find((candidate) => candidate.kind === "board" && candidate.identity.path === boardPath);
    if (document === undefined) return false;
    const snapshot = document.getSnapshot();
    return snapshot.dirty || snapshot.saving || snapshot.conflict !== null || workspace.pendingEdits(document).busy();
  };
  const activeBoardDocument = (): AnyDocument | null => {
    const document = activeDocument();
    return document?.kind === "board" ? document : null;
  };
  const upgradeCopy = async (boardPath: string, operation: "stacked-to-rotated" | "tile-to-pixel" | "pre-vector", isPending: () => boolean): Promise<void> => {
    const owner = await ownerForPath(boardPath).catch(async (error: unknown) => {
      await tell(`Could not resolve the board's game owner: ${error instanceof Error ? error.message : String(error)}`);
      return null;
    });
    if (owner === null) return;
    const result = await upgradeBoardCopy({
      fs: services.fs,
      dialogs: services.dialogs,
      projectId: project.project.id,
      boardPath,
      boardsRoot: reservedFolder(owner.layout, "boards"),
      operation,
      hasPendingEdits: isPending,
      hasPendingEditsNow: isPending,
      isDestinationOpen: (destination) => workspace.documents().some((document) => document.identity.path === destination),
      isDestinationOwnedBySource: async (destination) => {
        const freshOwners = await refreshLayouts(true);
        const sourceOwner = projectLayoutOwnerForDocumentPath(boardPath, freshOwners);
        const destinationOwners = freshOwners.map((candidate) => ({
          ...candidate,
          layout: candidate.prospectiveLayout !== null
            && foldPath(destination).startsWith(`${foldPath(candidate.prospectiveLayout.projectFolder).replace(/\/+$/g, "")}/`)
            ? candidate.prospectiveLayout : candidate.layout,
        }));
        const destinationOwner = projectLayoutOwnerForDocumentPath(destination, destinationOwners);
        if (sourceOwner === null || destinationOwner === null
          || sourceOwner.mainPath !== owner.mainPath
          || foldPath(sourceOwner.layout.projectFolder) !== foldPath(owner.layout.projectFolder)
          || destinationOwner.mainPath !== sourceOwner.mainPath
          || foldPath(destinationOwner.layout.projectFolder) !== foldPath(sourceOwner.layout.projectFolder)) return false;
        const sourceBoardsRoot = await resolveReservedFolderPath(services.fs, reservedFolder(sourceOwner.layout, "boards"));
        if (sourceBoardsRoot.failure !== null) return false;
        const rootPrefix = `${foldPath(sourceBoardsRoot.path).replace(/\/+$/g, "")}/`;
        return foldPath(boardPath).startsWith(rootPrefix)
          && foldPath(destination).startsWith(rootPrefix);
      },
      createExclusive: null,
    }).catch(async (error: unknown) => {
      await tell(`Could not validate board ownership: ${error instanceof Error ? error.message : String(error)}`);
      return null;
    });
    if (result === null) return;
    if (!result.ok) {
      await tell(result.error.message);
      return;
    }
    if (result.value === null) return;
    const { destination, bytes } = result.value;
    await tree.refresh();
    const opened = await tree.open(destination);
    if (!opened.ok) {
      await tell("message" in opened.error ? opened.error.message : opened.error.error.message);
      return;
    }
    if (opened.via !== "document") return;
    const problem = await show(opened.document);
    if (problem !== null) {
      await tell(problem);
      return;
    }
    const reopened = opened.document.serialize();
    const snapshot = opened.document.getSnapshot();
    if (reopened.length !== bytes.length || reopened.some((value, index) => value !== bytes[index])
      || snapshot.dirty || snapshot.saving || snapshot.conflict !== null) {
      await tell(`The copy ${destination} did not reopen as the reviewed, clean baseline. No conversion was applied.`);
      return;
    }
    if (operation === "pre-vector") return;
    if (opened.document.kind !== "board") {
      await tell(`The upgraded copy ${destination} did not reopen as a board.`);
      return;
    }
    const command = createBoardCoordinateUpgradeCommand(reopened, operation);
    if (!command.ok) {
      await tell(`The copy ${destination} was opened but its coordinate conversion was refused: ${command.message}`);
      return;
    }
    const applied = opened.document.apply(command.value);
    if (!applied.ok) {
      await tell(`The copy ${destination} was opened but its coordinate conversion was refused: ${applied.rejection.message}`);
      return;
    }
    const saved = await opened.document.save();
    if (!saved.ok) await tell(saved.failure.message);
  };
  const coordinateUpgradeCommand = (operation: "stacked-to-rotated" | "tile-to-pixel", label: string): WorkbenchCommand => ({
    id: `board.upgrade.${operation}`,
    category: "Edit",
    label,
    run: async () => {
      const document = activeBoardDocument();
      if (document === null) {
        await tell("Open a saved board before choosing a coordinate upgrade.");
        return;
      }
      await upgradeCopy(document.identity.path, operation, () => pendingBoardEdits(document.identity.path));
    },
  });
  const boardUpgradeCommands: readonly WorkbenchCommand[] = [
    coordinateUpgradeCommand("stacked-to-rotated", "Convert active board from iso-stacked to iso-rotated…"),
    coordinateUpgradeCommand("tile-to-pixel", "Convert active board from tile to pixel coordinates…"),
    {
      id: "board.upgrade.pre-vector",
      category: "File",
      label: "Upgrade a pre-vector board…",
      run: async () => {
        let owners: readonly ProjectLayoutOwner[];
        try {
          owners = await refreshLayouts(true);
        } catch (error) {
          await tell(`Could not refresh game ownership: ${error instanceof Error ? error.message : String(error)}`);
          return;
        }
        const candidateLayouts = [{ projectFolder: "" }, projectLayout, ...owners.map(({ layout }) => layout)];
        const byPath = new Map<string, { readonly path: string; readonly reference: string }>();
        const failures: { readonly path: string; readonly error: { readonly message: string } }[] = [];
        for (const candidateLayout of candidateLayouts) {
          const found = await listCandidates(services.fs, candidateLayout, "boards", [".brd"]);
          failures.push(...found.failures);
          for (const candidate of found.candidates) {
            const key = foldPath(candidate.path);
            const previous = byPath.get(key);
            if (previous !== undefined && previous.path !== candidate.path) {
              failures.push({
                path: candidate.path,
                error: { message: `Case-fold collision with ${previous.path}; board selection is ambiguous.` },
              });
              continue;
            }
            byPath.set(key, candidate);
          }
        }
        if (failures.length > 0) {
          await tell(`Could not list all board files: ${failures.map(({ path, error }) => `${path}: ${error.message}`).join("; ")}`);
          return;
        }
        const candidates = [...byPath.values()].sort((left, right) => left.path.localeCompare(right.path));
        if (candidates.length === 0) {
          await tell("This project has no boards to upgrade.");
          return;
        }
        const choices = [
          ...candidates.map(({ path }) => ({ id: path, label: path })),
          { id: "cancel", label: "Cancel" },
        ];
        const selected = await services.dialogs.ask<string>({
          message: "Choose a board to upgrade",
          detail: "Only minor-2 or minor-3 pre-vector boards are accepted. The original is retained.",
          choices,
          cancel: "cancel",
        });
        if (selected === "cancel") return;
        await upgradeCopy(selected, "pre-vector", () => pendingBoardEdits(selected));
      },
    },
  ];

  /** Opens a file that New has just written. The file stays when that fails, so say so: nothing was rolled back. */
  const openCreated = async (path: string): Promise<void> => {
    // Opening does not need the list, so a list that cannot be read must not stop it.
    await tree.refresh().catch(() => undefined);
    if (disposed) return;
    try {
      await openPath(path);
    } catch (error) {
      if (disposed) return;
      // The title already names the file, so give only the reason.
      const reason = error instanceof Error ? typeof error.cause === "string" ? error.cause : error.message : String(error);
      await services.dialogs.ask({
        message: `${path} saved · Not opened`,
        detail: `Open it from Files. ${reason}`,
        choices: [{ id: "ok", label: "OK" }],
        cancel: "ok",
      });
    }
  };

  const newBoard = async (): Promise<string | null> => {
    if (openNewBoard !== null || disposed) return null;
    const preferences = createPreferences({ settings: services.settings, projectLayer: services.capabilities.has("folderWrite") });
    await preferences.refresh();
    const remembered = newBoardSettingsFrom(preferences.getSnapshot());
    const finish = async (settings: NewBoardSettings): Promise<CreateBoardResult> => {
      const result = await createBoardFile(services.fs, projectLayout, settings, createWizardHistory(workspace.checkpoints), project.project.id);
      if (!result.ok) return result;
      const problem = await rememberNewBoard(preferences, settings);
      await openCreated(result.path);
      if (problem !== null) await tell(problem);
      return result;
    };
    if (!asksBeforeCreating(preferences.getSnapshot())) {
      const result = await finish({ ...remembered, name: await uniqueBoardName(services.fs, projectLayout) });
      preferences.dispose();
      if (result.ok) return result.path;
      await tell(result.message);
      return null;
    }
    const candidates = await listCandidates(services.fs, projectLayout, "boards", [".brd"]);
    const doc = element.ownerDocument;
    const before = doc.activeElement;
    const overlay = doc.createElement("div");
    overlay.className = "tkr-picker-overlay";
    overlay.setAttribute("role", "dialog");
    overlay.setAttribute("aria-modal", "true");
    overlay.setAttribute("aria-label", "New board");
    doc.body.append(overlay);
    return new Promise<string | null>((resolve) => {
      const close = (path: string | null): void => {
        if (openNewBoard === null) return;
        openNewBoard = null;
        handle.dispose();
        preferences.dispose();
        overlay.remove();
        if (before instanceof HTMLElement) before.focus();
        resolve(path);
      };
      const handle = mountNewBoard(overlay, {
        initial: remembered,
        templates: candidates.candidates.map((candidate) => ({ path: candidate.path, name: candidate.reference })),
        describeTemplate: async (path) => {
          const described = await readBoardTemplate(services.fs, path);
          return described.ok ? described.settings : described.message;
        },
        onCreate: async (settings) => {
          const result = await finish(settings);
          if (!result.ok) return result;
          close(result.path);
          return { ok: true };
        },
        onCancel: () => close(null),
      });
      openNewBoard = () => close(null);
    });
  };

  const newProgram = async (): Promise<string | null> => {
    if (disposed) return null;
    await tell("New program checks for an existing path before writing. If another application creates the same path after that check, the write may replace that file.");
    if (disposed) return null;
    const chosen = await services.dialogs.pickSavePath({ document: "the new program", suggested: await suggestProgramPath(services.fs, projectLayout) });
    if (chosen === null || disposed) return null;
    const preferences = createPreferences({ settings: services.settings, projectLayer: services.capabilities.has("folderWrite") });
    await preferences.refresh();
    const { headerTemplate } = programPreferencesFrom(preferences.getSnapshot());
    preferences.dispose();
    const result = await createProgramFile(services.fs, chosen, headerTemplate);
    if (!result.ok) {
      await tell(result.message);
      return null;
    }
    await openCreated(result.path);
    return result.path;
  };

  const newAnimation = async (): Promise<string | null> => {
    const path = await services.dialogs.pickSavePath({ document: "the new animation", suggested: "Misc/new-animation.anm" });
    if (path === null || disposed) return null;
    const result = await createAnimationFile(webCheckpointEnvironment(project), path);
    if (!result.ok) { await tell(result.error.message); return null; }
    if (result.value.files.some((file) => file.status !== "written")) { await tell("Animation creation stopped. Open Project recovery to review and retry."); return null; }
    await openCreated(result.value.files[0]!.path);
    return result.value.files[0]!.path;
  };
  const newFont = async (): Promise<string | null> => {
    const ownerLayout = await activeAssetLayout();
    if (disposed) return null;
    await tell("New font checks for an existing path before writing. If another application creates the same path after that check, the write may replace that file.");
    if (disposed) return null;
    const chosen = await services.dialogs.pickSavePath({ document: "the new font", suggested: await suggestFontPath(services.fs, ownerLayout) });
    if (chosen === null || disposed) return null;
    const result = await createFontFile(services.fs, chosen, ownerLayout);
    if (!result.ok) {
      await tell(result.message);
      return null;
    }
    await openCreated(result.path);
    return result.path;
  };

  const newAnimatedTile = async (): Promise<string | null> => {
    const ownerLayout = await activeAssetLayout();
    if (disposed) return null;
    await tell("New animated tile checks for an existing path before writing. If another application creates the same path after that check, the write may replace that file.");
    if (disposed) return null;
    const chosen = await services.dialogs.pickSavePath({ document: "the new animated tile", suggested: await suggestTileAnimationPath(services.fs, ownerLayout) });
    if (chosen === null || disposed) return null;
    const result = await createTileAnimationFile(services.fs, chosen, ownerLayout);
    if (!result.ok) {
      await tell(result.message);
      return null;
    }
    await openCreated(result.path);
    return result.path;
  };


  const openCurationReview = async (...[recorded, request, origin]: [...Parameters<OpenCurationReview>, origin?: HTMLDialogElement]): Promise<string | null> => {
    const canOpen = (): boolean => !disposed && project.isCurrent() && (origin === undefined || origin.open);
    if (!canOpen()) return "The recovery view closed before the review could open.";
    const owners = await declaredProjectLayouts(project, null, "declared");
    if (!canOpen()) return "The recovery view closed before the review could open.";
    const owner = owners.find((candidate) => candidate.mainPath === recorded.mainPath && candidate.layout.projectFolder === recorded.projectFolder);
    if (owner === undefined) return `The original game ${recorded.mainPath} no longer declares the recorded folder (${recorded.projectFolder || "the project root"}). Nothing was changed.`;
    if (closeCurationReview !== null) return "Finish the open tileset review first.";
    const port = webTilesetCurationPort(project, owner, resolveCurationOwner, resolveCurationOwners);
    if (port === null) return "The original game's Tileset Curator is unavailable.";
    const dialog = element.ownerDocument.createElement("dialog");
    dialog.setAttribute("aria-label", "Tileset recovery review");
    element.append(dialog);
    // ES2022 host libs do not include Promise.withResolvers.
    return new Promise((resolve) => {
      let published = false;
      const view = mountTilesetCuration(dialog, {
        port,
        initialRequest: request,
        onClose: () => dialog.close(),
        onPublished: () => { published = true; },
      });
      const close = (): void => {
        if (closeCurationReview !== close) return;
        closeCurationReview = null;
        if (curationReviewOrigin === origin) curationReviewOrigin = null;
        if (dialog.open) dialog.close();
        view.dispose();
        dialog.remove();
        if (published && !disposed) {
          views.get(tabs.getSnapshot().active ?? "")?.view.refreshAssets?.();
          splitEntry?.view.refreshAssets?.();
          void tree.refresh();
        }
        resolve(null);
      };
      closeCurationReview = close;
      curationReviewOrigin = origin ?? null;
      dialog.addEventListener("cancel", (event) => {
        event.preventDefault();
        dialog.querySelector<HTMLButtonElement>('[data-command="tilesetCuration.cancel"]')?.click();
      });
      dialog.addEventListener("close", close, { once: true });
      dialog.showModal();
    });
  };

  const recovery = (): void => {
    if (disposed || closeRecovery !== null) return;
    const doc = element.ownerDocument;
    const dialog = doc.createElement("dialog");
    dialog.setAttribute("aria-label", "Project recovery");
    const content = doc.createElement("div");
    const close = doc.createElement("button"); close.textContent = "Close recovery";
    dialog.append(content, close); doc.body.append(dialog);
    const view = mountCheckpoints(content, createCheckpointGroups(webCheckpointEnvironment(project)), (owner, request) =>
      openCurationReview(owner, request, dialog), () => dialog.close());
    const dispose = (): void => {
      if (closeRecovery !== dispose) return;
      closeRecovery = null;
      if (curationReviewOrigin === dialog) closeCurationReview?.();
      if (dialog.open) dialog.close();
      view.dispose();
      dialog.remove();
      if (!disposed) void tree.refresh();
    };
    closeRecovery = dispose;
    close.addEventListener("click", () => dialog.close());
    dialog.addEventListener("cancel", (event) => {
      event.preventDefault();
      dispose();
    });
    dialog.addEventListener("close", dispose, { once: true });
    dialog.showModal();
  };

  /** Open the program at `path` in a tab with the cursor at one-based `line` and `column`. */
  const openProgramSource = async (path: string, line: number, column: number): Promise<PlatformResult<void>> => {
    if (disposed) return platformError("unavailable", "The project was closed; its program cannot be opened here.");
    const result = await tree.open(path);
    if (disposed) return platformError("unavailable", "The project was closed; its program cannot be opened here.");
    if (!result.ok) return platformError("io-error", "message" in result.error ? result.error.message : result.error.error.message);
    if (result.via !== "document" || result.document.kind !== "program") return platformError("unavailable", `${path} did not open as a program in this workspace.`);
    const problem = await show(result.document);
    if (problem !== null) return platformError("unavailable", problem);
    const view = views.get(result.document.identity.key)?.view;
    if (view?.revealSource === undefined) return platformError("unavailable", "The program editor is not available for source navigation.");
    view.revealSource(line, column);
    return platformOk(undefined);
  };
  // Problems and Bookmarks (TOOL-13): one check of every program, asked for only while a tab that shows it is open.
  const languageService = services.capabilities.has("languageServer") ? services.language : undefined;
  const problems = languageService === undefined ? undefined : createProblemsController({
    lease: async (game) => {
      // A document outside every game (or one whose game is not known yet) checks the project's first game, as Run does.
      const target = game ?? (await layouts()).find((owner) => owner.mainPath !== null)?.mainPath ?? null;
      const leased = await leaseLanguageClient(languageService, target === null ? null : { main: target });
      return leased.ok
        ? { ok: true, client: leased.lease.client, release: () => leased.lease.release() }
        : { ok: false, message: `The language server did not start: ${leased.message}.` };
    },
    pathOf: projectFilePath,
    open: (path, line, column) => {
      void openProgramSource(path, line, column).then((opened) => {
        if (!opened.ok) void tell(opened.error.message);
      });
    },
  });
  const stopProblemsWatch = problems === undefined ? undefined : project.onWritten?.(() => problems.projectChanged());

  const creatorTests = createCreatorTestsController({
    fs: services.fs,
    host: {
      project: project.project.id,
      async prepare() {
        for (const entry of await workspace.saveAll()) {
          if (!entry.result.ok) return platformError("io-error", `${entry.document} could not be saved (${entry.result.failure.message}), so no saved tests were started.`);
        }
        if (disposed) return platformError("unavailable", "The project was closed, so no saved tests were started.");
        const dirty = workspace.documents().find((document) => document.getSnapshot().dirty || workspace.pendingEdits(document).busy());
        if (dirty !== undefined) return platformError("unavailable", `${dirty.identity.path} changed while saving; save it and run saved tests again.`);
        const saved = workspace.documents().map((document) => ({ document, snapshot: document.getSnapshot() }));
        return platformOk({
          check: () => {
            if (disposed) return platformError("unavailable", "The project was closed, so no saved tests were started.");
            const current = workspace.documents();
            const changed = saved.find(({ document, snapshot }) => !current.includes(document) || document.getSnapshot() !== snapshot)?.document
              ?? current.find((document) => document.getSnapshot().dirty || workspace.pendingEdits(document).busy());
            return changed === undefined ? platformOk(undefined)
              : platformError("unavailable", `${changed.identity.path} changed while saved test files were being read; save it and run again.`);
          },
          signal: null,
        });
      },
      openSource: openProgramSource,
    },
  });


  // A run shows its player and its status in a "Running game" tab (ADR 0022 D8.7). When the run is over the player goes
  // and the status stays, saying how it ended, until the tab is closed or the next run replaces it. Closing the tab stops
  // the run.
  project.setRunPresenter({
    show(frame, run) {
      for (const key of [...runPanes.keys()]) void tabs.close(key);
      runs += 1;
      const key = `run:${runs}`;
      const doc = element.ownerDocument;
      const pane = doc.createElement("div");
      pane.className = "tkr-editor-pane tkr-run-pane";
      const status = doc.createElement("div");
      status.className = "tkr-run-pane-status";
      pane.append(frame, status);
      const statusView = mountRunStatus(status, run);
      runPanes.set(key, pane);
      tabs.openView({
        key,
        title: "Running game",
        kind: "run",
        close: () => {
          runPanes.delete(key);
          statusView.dispose();
          pane.remove();
          run.stop();
        },
      });
      return () => { frame.remove(); };
    },
  });
  const launcher = createLauncher({ services, workspace });
  const closeSplitView = async (): Promise<CloseResult> => {
    const entry = splitEntry;
    const result = entry === null ? { closed: true as const } : await entry.lease.close();
    if (!result.closed) return result;
    if (entry !== null && splitEntry !== entry) return result;
    focusedPane = "primary";
    splitState.close();
    slot?.focus();
    publishActiveView();
    return result;
  };
  const activeView = (): { readonly document: AnyDocument; close(): Promise<CloseResult> } | null => {
    const document = activeDocument();
    if (document === null) return null;
    if (focusedPane === "split") {
      const entry = splitEntry;
      if (entry === null || entry.document !== document) return null;
      return {
        document,
        close: async () => splitEntry === entry ? closeSplitView() : { closed: true },
      };
    }
    const key = tabs.getSnapshot().active;
    const entry = key === null ? undefined : views.get(key);
    if (key === null || entry === undefined || entry.document !== document) return null;
    return {
      document,
      close: async () => views.get(key) === entry ? tabs.close(key) : { closed: true },
    };
  };
  const splitDocument = (): AnyDocument | null => splitEntry?.document ?? null;
  const closeSplitPane = async (): Promise<void> => {
    const result = await closeSplitView();
    if (!result.closed) {
      await tell(result.reason === "cancelled" ? "The split view was not closed." : `The split view was not closed: ${result.failure.message}`);
    }
  };
  const splitCommands: readonly WorkbenchCommand[] = [
    {
      id: "browser.splitView",
      category: "View",
      label: "Split editor",
      icon: "split",
      run: async () => {
        if (splitState.getSnapshot() !== null) return;
        const current = activeDocument();
        if (current === null) {
          await tell("Open a document before splitting the editor.");
          return;
        }
        focusedPane = "primary";
        splitState.open(current.identity.key, current.identity.path);
      },
    },
    {
      id: "browser.closeSplitView",
      category: "View",
      label: "Close split editor",
      run: closeSplitPane,
    },
  ];
  const selectSplitDocument = async (key: string): Promise<void> => {
    const document = workspace.documents().find((candidate) => candidate.identity.key === key);
    if (document === undefined || document.identity.key === splitEntry?.document.identity.key) return;
    if (splitEntry !== null) {
      const result = await splitEntry.lease.close();
      if (!result.closed) {
        await tell(result.reason === "cancelled" ? "The split view was not changed." : `The split view was not changed: ${result.failure.message}`);
        return;
      }
    }
    splitState.open(document.identity.key, document.identity.path);
  };
  const shellWorkspace = {
    ...workspace,
    historyPanel: {
      files: services.fs,
      scm: services.scm,
      projectName: project.project.name,
      openCurationReview,
      mountPreview: async (previewElement: HTMLElement, previewDocument: AnyDocument) => {
        const owner = await ownerForPath(previewDocument.identity.path);
        return mountDocumentView(project, previewDocument, previewElement, owner.layout, openSource, undefined, owner.mainPath);
      },
      offer: {
        isEnabled: async () => {
          const stored = await services.settings.get("user", HISTORY_SETTING_IDS.offerIgnore);
          return !(stored.ok && stored.value === false);
        },
        onNever: () => { void services.settings.set("user", HISTORY_SETTING_IDS.offerIgnore, false); },
      },
    },
  };
  const downloadProject = async (): Promise<void> => {
    const archive = await prepareProjectArchive({ workspace, fs: services.fs, name: project.project.name, signal: packageReads.signal });
    if (!archive.ok) {
      await tell(archive.message);
      return;
    }
    const saved = await services.packageExport?.downloadFile(archive.fileName, archive.bytes);
    if (saved === undefined) await tell("This host provides no way to save files, so the project cannot be downloaded from here.");
    else if (!saved.ok) await tell(saved.error.message);
  };
  const shell: ViewHandle = mountShell(element, {
    layout,
    tabs,
    tree,
    projectLayout,
    projectLayoutForPath: (path) => path === null ? projectLayout : activeOwnerForPath(path).layout,
    mainForPath: (path) => path === null ? main : activeOwnerForPath(path).mainPath,
    fs: services.fs,
    ...(services.nativeMenu === undefined ? {} : { nativeMenu: services.nativeMenu }),
    projectName: project.project.name,
    workspace: shellWorkspace,
    outputLog,
    launcher,
    extraCommands: [...splitCommands, ...auditionCommands, ...battleBackgroundCommands, ...scriptCommands, ...boardUpgradeCommands],
    ...(options.helpCommands === undefined ? {} : { contextCommands: options.helpCommands }),
    ...(options.menuIconUrl === undefined ? {} : { menuIconUrl: options.menuIconUrl }),
    splitState,
    visits,
    onSelectSplitDocument: selectSplitDocument,
    onEditorFocus: setFocusedPane,
    creatorTests,
    ...(problems === undefined ? {} : { problems }),
    ...(options.main === undefined ? {} : { main: options.main }),
    runSetups: {
      fs: services.fs,
      readOnly: services.capabilities.has("folderWrite") ? null : "This is a session copy, so run setups cannot be saved to the project.",
    },
    runMemory: {
      get: async () => {
        const saved = await services.settings.get("user", RUN_SETUP_SETTING);
        return saved.ok && typeof saved.value === "string" ? saved.value : null;
      },
      set: (name) => { void services.settings.set("user", RUN_SETUP_SETTING, name); },
    },
    browser: { session: project.browserSessionForGame(main), fs: services.fs, layout: projectLayout, openSource, editsAnimatedTiles: true, curationPort: webTilesetCurationPort(project, { mainPath: main, layout: projectLayout }, resolveCurationOwner, resolveCurationOwners) },
    browserContextForPath: (path) => {
      const owner = path === null ? { mainPath: main, layout: projectLayout } : activeOwnerForPath(path);
      return {
        session: project.browserSessionForGame(owner.mainPath),
        fs: services.fs,
        layout: owner.layout,
        openSource,
        editsAnimatedTiles: true,
        curationPort: webTilesetCurationPort(project, owner, resolveCurationOwner, resolveCurationOwners),
      };
    },
    onReturnFromVisit: async () => {
      let problem: string | null = null;
      const returned = await visits.returnFromVisit(undefined, async (document, visit) => {
        problem = await showReturnedVisit(document, visit);
      });
      if (!returned.ok) return returned.message;
      return problem ?? returned.message;
    },
    version,
    onOpened: (result) => {
      if (result.via === "document") void show(result.document).then((problem) => problem === null ? undefined : tell(problem));
      else if (result.via === "viewer") showImageViewer(result.path);
      else if (result.via === "audio") void showAudioPlayer(result.path);
    },
    onOpenPath: (path) => {
      void openPath(path).catch((error: unknown) => {
        void tell(error instanceof Error ? error.message : String(error));
      });
    },
    onImportBoard: async (path) => {
      const result = await importBoard(path);
      return result.ok ? null : result.error.message;
    },
    onUseAsGameSoundFont: async (path) => (await useAsGameSoundFont(path)).message,
    onPackage: async (mainPath, releaseVersion) => {
      const prepared = await prepareGamePackage({
        workspace, services, mainPath, version: releaseVersion, projectId: project.project.id,
        signal: packageReads.signal, checkInputState: null,
      });
      return prepared.ok ? { ok: true, prepared: prepared.value } : prepared;
    },
    onDownload: async (artifact) => {
      const result = await services.packageExport?.downloadFile(artifact.fileName, artifact.bytes);
      return result === undefined ? { ok: false, message: "This host provides no way to save package files, so the package cannot be exported from here." }
        : result.ok ? { ok: true } : { ok: false, message: result.error.message };
    },
    onNewBoard: () => { void newBoard(); },
    onNewAnimation: () => { void newAnimation(); },
    onRecovery: recovery,
    ...(project.sessionCopy ? {} : { onDownloadProject: () => { void downloadProject(); } }),
    onNewProgram: () => { void newProgram(); },
    onNewFont: () => { void newFont(); },
    onNewAnimatedTile: () => { void newAnimatedTile(); },
    onOpenPreferences: () => { workbench.openPreferences(); },
    onEditorElement: (editorElement) => {
      slot = editorElement;
      sync();
    },
    onSplitEditorElement: (editorElement) => {
      splitSlot = editorElement;
      sync();
    },
    onInspectorElement: (editorElement) => {
      boardInspectorDock?.dispose();
      boardInspectorDock = editorElement === null ? null : mountBoardInspectorDock(editorElement, {
        showHideButton: options.menuIconUrl === undefined,
      });
      if (editorElement !== null) publishActiveView();
      options.onInspectorElement?.(editorElement);
    },
    onCharacterInspectorElement: (editorElement) => {
      characterInspectorSlot = editorElement;
      if (editorElement !== null) publishActiveView();
      options.onCharacterInspectorElement?.(editorElement);
    },
    onToggleBoardInspector: () => boardInspectorDock?.toggle(),
  });

  const workbench: Workbench = {
    tree,
    tabs,
    layout,
    visits,
    activeDocument,
    activeView,
    splitDocument,
    closeSplitView,
    openPath,
    openDocument,
    ownerForDocumentPath: ownerForPath,
    auditionForDocument,
    async visit(origin, path) {
      const originViewKey = activeDocument() === origin
        ? focusedPane === "split" ? splitEntry?.viewKey : views.get(origin.identity.key)?.viewKey
        : undefined;
      const result = await visitFrom(origin, path, originViewKey);
      if (result.ok) {
        const problem = await show(result.document);
        if (problem !== null) await tell(problem);
      }
      return result;
    },
    async returnFromVisit() {
      let problem: string | null = null;
      const result = await visits.returnFromVisit(undefined, async (document, visit) => {
        problem = await showReturnedVisit(document, visit);
      });
      if (problem !== null) await tell(problem);
      return result;
    },
    async pickAsset(request, originPath) {
      const path = originPath ?? main ?? "";
      const owner = kindForPath(path)?.id === "battle-background" ? await ownerForPath(path) : await freshOwnerForPath(path);
      const doc = element.ownerDocument;
      const before = doc.activeElement;
      const picker = createAssetPicker({
        services: { fs: services.fs, dialogs: services.dialogs, capabilities: services.capabilities },
        layout: owner.layout,
        kind: request.kind,
        extensions: request.extensions,
        ...(request.content === undefined ? {} : { content: request.content }),
        field: request.field,
      });
      const overlay = doc.createElement("div");
      overlay.className = "tkr-picker-overlay";
      overlay.setAttribute("role", "dialog");
      overlay.setAttribute("aria-modal", "true");
      overlay.setAttribute("aria-label", request.title ?? `Choose ${request.field}`);
      doc.body.append(overlay);
      return new Promise<PickOutcome>((resolve) => {
        let settled = false;
        let handle: { dispose(): void } | null = null;
        const finish = (outcome: PickOutcome): void => {
          if (settled) return;
          settled = true;
          if (closePicker === cancelPicker) closePicker = null;
          handle?.dispose();
          overlay.remove();
          // Focus goes back to where the user was, so a keyboard user is not dropped at the top of the page.
          if (before instanceof HTMLElement) before.focus();
          resolve(outcome);
        };
        const cancelPicker = (): void => finish({ chosen: false });
        closePicker = cancelPicker;
        handle = mountAssetPicker(overlay, {
          picker,
          title: request.title ?? `Choose ${request.field}`,
          onDone: finish,
          readImage: async (path) => {
            const bytes = await services.fs.read(path);
            return bytes.ok ? bytes.value : null;
          },
          ...(request.content === "audio" ? {
            // Audition a selected sound before choosing it (T-80, 14.16). The bytes select an admitted format; a MIDI
            // file plays the game's own default bank; nothing is written and the field is untouched.
            previewAudio: async (path: string): Promise<AudioPreviewOutcome> => {
              const output = services.audioOutput;
              if (output === undefined) return { ok: false, message: "This host has no audio output, so sounds cannot be previewed." };
              const bytes = await services.fs.read(path);
              if (!bytes.ok) return { ok: false, message: `"${path}" could not be read: ${bytes.error.message}` };
              const admitted = admittedAudioContentOf(bytes.value);
              if (!admitted.ok) return { ok: false, message: `"${path}" cannot be auditioned. ${admitted.message}` };
              const soundFont = admitted.content === "midi"
                ? await readAuthorSoundFont({ fs: services.fs, projectId: project.project.id, layout: owner.layout, main: owner.mainPath })
                : null;
              const played = await output.play(bytes.value, admitted.content, { loop: false, soundFont });
              if (!played.ok) return { ok: false, message: played.error.message };
              return { ok: true, stop: async () => { await output.stop(); } };
            },
          } : {}),
        });
        if (settled) handle.dispose();
      });
    },
    async createReference(request) {
      const path = request.kind === "programs" ? await newProgram()
        : request.kind === "animations" ? await newAnimation()
          : null;
      if (path === null) return { created: false };
      const owner = await freshOwnerForPath(path);
      const link = linkFor(owner.layout, request.kind, path);
      return link.inside ? { created: true, reference: link.reference }
        : { created: false, message: `The new file is outside this game's ${reservedFolder(owner.layout, request.kind)} folder, so the item cannot reference it.` };
    },
    openPreferences() {
      if (openPrefs !== null) return;
      const doc = element.ownerDocument;
      const before = doc.activeElement;
      const overlay = doc.createElement("div");
      overlay.className = "tkr-picker-overlay";
      overlay.setAttribute("role", "dialog");
      overlay.setAttribute("aria-modal", "true");
      overlay.setAttribute("aria-label", "Editor preferences");
      const panel = doc.createElement("div");
      panel.className = "tkr-picker";
      const body = doc.createElement("div");
      const close = doc.createElement("button");
      close.type = "button";
      close.textContent = "Close";
      panel.append(close, body);
      overlay.append(panel);
      doc.body.append(overlay);
      const preferences = programPreferencesModelFor(project);
      const handle = mountPreferences(body, { preferences });
      const closePreferences = (): void => {
        if (openPrefs === null) return;
        openPrefs = null;
        handle.dispose();
        overlay.remove();
        if (before instanceof HTMLElement) before.focus();
      };
      overlay.addEventListener("keydown", (event) => {
        if (event.key === "Escape") closePreferences();
      });
      close.addEventListener("click", closePreferences);
      openPrefs = closePreferences;
      close.focus();
    },
    newBoard,
    newProgram,
    newAnimation,
    reviewScripts,
    newFont,
    newAnimatedTile,
    saveLayout,
    dispose() {
      disposed = true;
      closeCurationReview?.();
      closeRecovery?.();
      openPrefs?.();
      openNewBoard?.();
      closeScripts?.();
      closePicker?.();
      packageReads.abort();
      project.setRunPresenter(null);
      launcher.dispose();
      creatorTests.dispose();
      stopProblemsWatch?.();
      problems?.dispose();
      unsubscribeTabs();
      unsubscribeSplit();
      unsubscribeLayout();
      splitEntry?.view.dispose();
      splitEntry?.lease.dispose();
      splitEntry = null;
      for (const entry of views.values()) entry.view.dispose();
      views.clear();
      boardInspectorElements.clear();
      shell.dispose();
      tabs.dispose();
      tree.dispose();
    },
  };
  return workbench;
}
