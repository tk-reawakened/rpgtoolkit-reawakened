import { bindCommands, createCommandRegistry, defineCommands, kindForPath, PROJECT_COMMANDS, type AnyDocument, type AssetPresentations, type CommandRegistry, type DocumentWorkspace, type Launcher, type LayoutModel, type PackageArtifact, type ProjectCommandContext, type ProjectLayout, type ProjectTree, type SessionMessageLog, type Tabs, type TreeOpenResult, type TreeRow, type Visits, type WorkbenchCommand } from "@tk-reawakened/editor-model";
import { PANEL_SIZE_STEP } from "@tk-reawakened/editor-model";
import type { FileSystemService, NativeMenuService, RunHandle } from "@tk-reawakened/platform-services";
import { useCallback, useEffect, useMemo, useRef, useState } from "preact/hooks";
import type { ViewHandle } from "./mount.ts";
import { useDocumentSnapshot } from "./use-document.ts";
import { CommandButton, CommandMenuButton, CommandProvider, CommandScope, useEditorCommands } from "./command-scope.tsx";
import { FilesView } from "./files-view.tsx";
import { PackageGameView, type PackageActionOutcome } from "./package-game-view.tsx";
import { GameView } from "./game-view.tsx";
import { TabStrip } from "./tab-strip.tsx";
import { RunControl, type RunSetupMemory } from "./run-control.tsx";
import type { RunSetupStore } from "./run-view.tsx";
import type { CreatorTestsController } from "./creator-tests-controller.ts";
import { TestsView } from "./tests-view.tsx";
import { TilesetBrowser, type TilesetBrowserContext } from "./tileset-browser.tsx";
import { WorkbenchCommandBar, type PaletteSymbolSource } from "./command-palette.tsx";
import { DocumentHistoryView } from "./document-history-view.tsx";
import { OutputView } from "./output-view.tsx";
import type { ProblemsController } from "./problems-controller.ts";
import { BookmarksView, PROBLEMS_COMMANDS, ProblemsCounts, ProblemsView } from "./problems-view.tsx";
import type { OpenCurationReview } from "./curation-history.ts";
import { PanelResizeHandle, Workbench } from "./workbench.tsx";
import type { ScmService } from "@tk-reawakened/platform-services";

interface ShellHistoryPanel {
  readonly files: Pick<FileSystemService, "list" | "read" | "write">;
  readonly scm?: ScmService;
  readonly projectName?: string;
  readonly mountPreview?: (element: HTMLElement, document: AnyDocument) => ViewHandle | Promise<ViewHandle>;
  readonly offer?: { readonly isEnabled: () => Promise<boolean>; readonly onNever: () => void };
  readonly openCurationReview?: OpenCurationReview | null;
}
type ShellWorkspace = DocumentWorkspace & { readonly historyPanel?: ShellHistoryPanel };
interface SplitPaneState {
  readonly viewKey: string;
  readonly documentKey: string;
  readonly documentPath: string | null;
  readonly focused: boolean;
}
interface SplitPaneSource {
  getSnapshot(): SplitPaneState | null;
  subscribe(listener: () => void): () => void;
}
interface ShellCommandContext {
  readonly canReturn: true | string;
  returnToBoard(): void;
}
interface OutputCommandContext {
  clearOutput(): void;
}

const SHELL_COMMANDS = defineCommands<ShellCommandContext>([
  { id: "shell.returnToBoard", label: "Return to board", description: "Go back from the visited board to the board that opened it, and say if it could not be remembered.", category: "Go",
    enabled: (context) => context.canReturn, run: (context) => context.returnToBoard() },
]);
const OUTPUT_COMMANDS = defineCommands<OutputCommandContext>([
  { id: "view.clearOutput", label: "Clear output", description: "Remove the messages shown in Output for this page session. This does not change project files.", category: "View",
    run: (context) => context.clearOutput() },
]);

const EMPTY_SPLIT_PANE: SplitPaneSource = { getSnapshot: () => null, subscribe: () => () => {} };
const EMPTY_VISIT_SNAPSHOT = { stack: [], canReturn: false } as const;
const EMPTY_VISITS: Pick<Visits, "getSnapshot" | "subscribe"> = {
  getSnapshot: () => EMPTY_VISIT_SNAPSHOT,
  subscribe: () => () => {},
};

export interface ShellProps {
  readonly layout: LayoutModel;
  readonly tabs: Tabs;
  readonly tree: ProjectTree;
  readonly projectLayout: ProjectLayout;
  /** Resolve the active document's owning game layout for shared browser surfaces. */
  readonly projectLayoutForPath?: (path: string | null) => ProjectLayout;
  /** Resolve the active document's main game file for run controls. */
  readonly mainForPath?: (path: string | null) => string | null;
  readonly fs: Pick<FileSystemService, "list" | "read" | "readLink">;
  /** The open project's name, shown in the application menu button's tooltip. */
  readonly projectName?: string;
  /** Optional document workspace for Undo/Redo/SaveAll/Revert commands in the application menu and command palette. */
  readonly workspace?: DocumentWorkspace;
  /** The page-session message log shown in the Output panel; never stored in the project. */
  readonly outputLog?: SessionMessageLog;
  /** Optional shared command registry for the application menu and command palette (#2703). */
  readonly commands?: CommandRegistry;
  /** When present, replaces the browser-style menu button with the host's native application menu. */
  readonly nativeMenu?: NativeMenuService;
  /** Host commands added to the default menu and palette beside the built-ins (ADR 0038), such as the reviewed script workflows and the audition. */
  readonly extraCommands?: readonly WorkbenchCommand[];
  readonly contextCommands?: CommandRegistry;
  /** The host's app icon for the application menu button; ☰ when absent. */
  readonly menuIconUrl?: string;
  /** A file was opened from the Files panel (a document, or the OS took it). */
  readonly onOpened: (result: Extract<TreeOpenResult, { readonly ok: true }>, row: TreeRow) => void;
  /** The Game panel asks for a file to be opened; the host opens it through the tree, as Files does. */
  readonly onOpenPath: (path: string) => void;
  /** Import the board selected in Files as a same-stem scene; resolves to a person-facing failure, or `null` on success or cancel. */
  readonly onImportBoard?: (path: string) => Promise<string | null>;
  /** Friendly names and descriptions for the Game panel; without it the panel shows file names. */
  readonly presentations?: AssetPresentations;
  /** Make the selected SoundFont the owning game's default; resolves to the sentence to show, or `null`. */
  readonly onUseAsGameSoundFont?: (path: string) => Promise<string | null>;
  /** The Files panel preflights and constructs an immutable package proposal; nothing is written. */
  readonly onPackage: (mainPath: string, version: string) => Promise<PackageActionOutcome>;
  /** Downloads an already prepared artifact through the host's normal download path after an explicit user click. */
  readonly onDownload: (artifact: PackageArtifact) => Promise<{ readonly ok: true } | { readonly ok: false; readonly message: string }>;
  /** The host mounts the active primary editor and receives each real editor pane element. */
  readonly onEditorElement: (element: HTMLElement | null) => void;
  readonly onSplitEditorElement?: (element: HTMLElement | null) => void;
  readonly onInspectorElement?: (element: HTMLElement | null) => void;
  readonly onCharacterInspectorElement?: (element: HTMLElement | null) => void;
  /** Toggle the active board's host-mounted inspector shelf. */
  readonly onToggleBoardInspector?: () => void;
  /** State for the independently mounted second browser pane. */
  readonly splitState?: SplitPaneSource;
  readonly onSelectSplitDocument?: (key: string) => void;
  readonly onEditorFocus?: (pane: "primary" | "split") => void;
  readonly onNewBoard?: () => void;
  readonly onNewAnimation?: () => void;
  readonly onRecovery?: () => void;
  /** Download the whole project as a ZIP; absent where the host has no project folder to give. */
  readonly onDownloadProject?: () => void;
  readonly onNewProgram?: () => void;
  /** Make a new bitmap font (T-65); the host asks for its name in the project's Font folder and opens it. */
  readonly onNewFont?: () => void;
  readonly onNewAnimatedTile?: () => void;
  /** Open the editor preferences dialog (T-08) when offered by the host. */
  readonly onOpenPreferences?: () => void;
  /** Shared tileset browser context for the right inspector dock (T-24). */
  readonly browser?: TilesetBrowserContext;
  /** Resolve the complete browser context for the game that owns the active editor. */
  readonly browserContextForPath?: (path: string | null) => TilesetBrowserContext;
  /** Resolve the curation session for the game that owns the primary inspector shelf. */
  readonly browserCurationPortForPath?: (path: string | null) => TilesetBrowserContext["curationPort"];
  /** Changes when the project's files may have, so the Game panel reads them again. */
  readonly version?: unknown;
  /** Starts runs through the host's `run` service; with it the header has a Run button (T-07, T-41; ADR 0022 D8.7). */
  readonly launcher?: Launcher;
  /** Saved TOOL-5 tests (ADR 0022 D9); with it the left sidebar has a Tests section. */
  readonly creatorTests?: CreatorTestsController;
  /** The project's problems and bookmarks (TOOL-13); without it the bottom panel has no Problems or Bookmarks tab. */
  readonly problems?: ProblemsController;
  /** The main file of the game open in the editor, which a saved setup without its own runs. */
  readonly main?: string;
  /** Where saved run setups are read and written (`.tkr/launch.json`). */
  readonly runSetups?: RunSetupStore;
  /** Which setup the Run button runs, remembered per user. */
  readonly runMemory?: RunSetupMemory;
  /** The live visit stack, which gates the Return to board action. */
  readonly visits?: Pick<Visits, "getSnapshot" | "subscribe">;
  /** Return to the origin board from a linked document. */
  readonly onReturnFromVisit?: () => Promise<string | null>;
  /** Told about each run the Run button starts. */
  readonly onRun?: (handle: RunHandle) => void;
}

/** The editor slots are host-owned; this component exposes their live elements without drawing editor UI into them. */
function EditorSlot({ onElement, className = "tkr-editor-slot", onFocus }: {
  readonly onElement: (element: HTMLElement | null) => void;
  readonly className?: string;
  readonly onFocus?: () => void;
}) {
  const element = useRef<HTMLDivElement>(null);
  useEffect(() => {
    onElement(element.current);
    return () => onElement(null);
  }, [onElement]);
  return <div ref={element} class={className} tabIndex={-1} onFocusCapture={onFocus} />;
}

function InspectorSlot({ id, label = "Board inspector", closed, onElement, onVisibilityChange }: {
  readonly id: string;
  /** Hide the drawer; its content stays mounted, so reopening keeps what it showed. The board's dock hides its own slot. */
  readonly closed?: boolean;
  readonly label?: string;
  readonly onElement?: (element: HTMLElement | null) => void;
  readonly onVisibilityChange?: (visible: boolean) => void;
}) {
  const element = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const slot = element.current;
    if (slot === null) return undefined;
    const observer = new MutationObserver(() => onVisibilityChange?.(!slot.hidden));
    observer.observe(slot, { attributes: true, attributeFilter: ["hidden"] });
    onElement?.(slot);
    onVisibilityChange?.(!slot.hidden);
    return () => {
      observer.disconnect();
      onElement?.(null);
      onVisibilityChange?.(false);
    };
  }, [onElement, onVisibilityChange]);
  return <aside id={id} ref={element} class="tkr-workbench-inspector" aria-label={label} {...(closed === undefined ? {} : { hidden: closed })} />;
}

/**
 * Package Game as a modal dialog. It stays mounted after its first opening, so closing and reopening keeps what was typed
 * (the release version); each opening lists the main files again. Escape or Close closes it, and focus returns where it
 * was.
 */
function PackageDialog(props: { readonly open: boolean; readonly opened: number; readonly fs: Pick<FileSystemService, "list" | "readLink">; readonly onPackage: ShellProps["onPackage"]; readonly onDownload: ShellProps["onDownload"]; readonly onClose: () => void }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const invoker = useRef<HTMLElement | null>(null);
  useEffect(() => {
    const element = dialog.current;
    if (element === null) return;
    if (props.open && !element.open) {
      invoker.current = document.activeElement instanceof HTMLElement ? document.activeElement : null;
      if (typeof element.showModal === "function") element.showModal();
      else element.setAttribute("open", "");
    } else if (!props.open && element.open) {
      if (typeof element.close === "function") element.close();
      else element.removeAttribute("open");
      if (invoker.current !== null && invoker.current.isConnected) invoker.current.focus();
    }
  }, [props.open]);
  return <dialog ref={dialog} class="tkr-package-dialog" aria-label="Package game" onCancel={(event) => { event.preventDefault(); props.onClose(); }}>
    <PackageGameView opened={props.opened} fs={props.fs} onPackage={props.onPackage} onDownload={props.onDownload} onClose={props.onClose} />
  </dialog>;
}

/** The New menu's commands, in the navigator header (story 11.30). */
const NEW_MENU = ["file.new.board", "file.new.animation", "file.new.program", "file.new.font", "file.new.animatedTile"] as const;

/**
 * The browser and desktop shell (T-01, T-02, T-03; story 11.30): a header with the application menu, palette and Run;
 * one navigator that shows Game or Files; and the document tabs. Project actions are `PROJECT_COMMANDS` (ADR 0038), so
 * the New menu, the application menu's File list and the palette all run the same commands.
 */
export function Shell({ layout, tabs, tree, projectLayout, projectLayoutForPath, mainForPath, browserContextForPath, browserCurationPortForPath, fs, projectName, workspace, outputLog, commands, nativeMenu, extraCommands, contextCommands, menuIconUrl, onOpened, onOpenPath, onImportBoard, onUseAsGameSoundFont, presentations, onPackage, onDownload, onEditorElement, onSplitEditorElement, onInspectorElement, onCharacterInspectorElement, onToggleBoardInspector, splitState, onSelectSplitDocument, onEditorFocus, onNewBoard, onNewAnimation, onRecovery, onDownloadProject, onNewProgram, onNewFont, onNewAnimatedTile, onOpenPreferences, browser, version, launcher, creatorTests, problems, main, runSetups, runMemory, onRun, visits, onReturnFromVisit }: ShellProps) {
  // The Game panel reads the project again whenever a tab opens or closes, as well as when the host says files changed.
  const tabsSnapshot = useDocumentSnapshot(tabs);
  const projectVersion = useMemo(() => [version, tabsSnapshot.tabs.length], [version, tabsSnapshot.tabs.length]);
  const splitPane = useDocumentSnapshot(splitState ?? EMPTY_SPLIT_PANE);
  const visitSnapshot = useDocumentSnapshot(visits ?? EMPTY_VISITS);
  const canReturnFromVisit = onReturnFromVisit !== undefined && visitSnapshot.canReturn;
  const [splitDocumentId] = useState(() => `tkr-split-document-${globalThis.crypto.randomUUID()}`);
  const primaryTab = tabsSnapshot.tabs.find((tab) => tab.key === tabsSnapshot.active);
  const primary = primaryTab?.path ?? null;
  const splitUnavailableReason = splitPane !== null
    ? "Already split"
    : primary === null ? "Open editor first" : null;
  const workbenchExtraCommands = useMemo(() => extraCommands?.map((command) =>
    command.id === "browser.splitView" && splitUnavailableReason !== null
      ? { ...command, disabled: true, disabledReason: splitUnavailableReason }
      : command,
  ), [extraCommands, splitUnavailableReason]);
  const hasSplitCommand = workbenchExtraCommands?.some((command) => command.id === "browser.splitView") === true;
  const hasCloseSplitCommand = workbenchExtraCommands?.some((command) => command.id === "browser.closeSplitView") === true;
  const splitAvailable = splitState !== undefined && hasSplitCommand && hasCloseSplitCommand;
  const browserHeader = nativeMenu === undefined && menuIconUrl !== undefined;
  const active = splitAvailable && splitPane?.focused === true ? splitPane.documentPath : primary;
  // The project file in front. A sound's tab is titled with its name, not its path.
  const openFile = active === primary ? primaryTab?.file ?? active : active;
  const activeTileset = active !== null && kindForPath(active)?.id === "tileset";
  const primaryTileset = primary === active ? activeTileset : primary !== null && kindForPath(primary)?.id === "tileset";
  // Follow focus whenever a tileset may be supplying the drawer; other native shelves keep their primary-tab behavior.
  const shelfPath = browserHeader || activeTileset || primaryTileset ? active : primary;
  const shelfTileset = shelfPath === active ? activeTileset : primaryTileset;
  const shelfOwnsInspector = shelfTileset || (shelfPath !== null && /\.(brd|tbm|tan|tkrart|tem|itm|ene|prg|anm|bmp|png|gif|jpe?g|wav|midi?|mp3|ogg|opus|flac)$/i.test(shelfPath));
  const shelfBoard = shelfPath !== null && /\.brd$/i.test(shelfPath);
  const shelfContextual = shelfTileset || (shelfPath !== null && /\.(tem|itm|ene|prg)$/i.test(shelfPath));
  const definitionInspectorLabel = shelfTileset ? "Tileset inspector"
    : shelfPath !== null && /\.itm$/i.test(shelfPath) ? "Item inspector"
    : shelfPath !== null && /\.ene$/i.test(shelfPath) ? "Enemy inspector"
    : shelfPath !== null && /\.prg$/i.test(shelfPath) ? "Program inspector" : "Character inspector";
  const [boardInspectorId] = useState(() => `tkr-browser-board-inspector-${crypto.randomUUID()}`);
  const [characterInspectorId] = useState(() => `tkr-browser-character-inspector-${crypto.randomUUID()}`);
  const [boardInspectorVisible, setBoardInspectorVisible] = useState(false);
  const activeLayout = projectLayoutForPath?.(active) ?? projectLayout;
  const activeMain = mainForPath === undefined ? main ?? null : mainForPath(active);
  const shelfLayout = projectLayoutForPath?.(shelfPath) ?? projectLayout;
  const shelfMain = mainForPath === undefined ? main ?? null : mainForPath(shelfPath);
  const browserForShelf = browser === undefined ? undefined : browserContextForPath?.(shelfPath) ?? {
    ...browser,
    layout: shelfLayout,
    ...(browserCurationPortForPath === undefined ? {} : { curationPort: browserCurationPortForPath(shelfPath) }),
  };
  const browserKey = shelfMain ?? "browser-unowned";
  const runLayout = activeMain === null ? projectLayout : activeLayout;
  const runMain = activeMain ?? main ?? null;
  const [returnMessage, setReturnMessage] = useState<string | null>(null);
  const historyPanel = (workspace as ShellWorkspace | undefined)?.historyPanel;
  const [packageOpen, setPackageOpen] = useState(false);
  // Counts requests to fold the Game list, which keeps its own open groups.
  const [collapseGame, setCollapseGame] = useState(0);
  const collapseGameAnswered = useRef(0);
  // Counts openings: the dialog mounts on the first and lists the main files again on each.
  const [packageOpenings, setPackageOpenings] = useState(0);
  const projectCommands = useEditorCommands<ProjectCommandContext>(PROJECT_COMMANDS, {
    layout,
    ...(onNewBoard === undefined ? {} : { newBoard: onNewBoard }),
    ...(onNewAnimation === undefined ? {} : { newAnimation: onNewAnimation }),
    ...(onNewProgram === undefined ? {} : { newProgram: onNewProgram }),
    ...(onNewFont === undefined ? {} : { newFont: onNewFont }),
    ...(onNewAnimatedTile === undefined ? {} : { newAnimatedTile: onNewAnimatedTile }),
    ...(onRecovery === undefined ? {} : { recovery: onRecovery }),
    ...(onDownloadProject === undefined ? {} : { downloadArchive: onDownloadProject }),
    packageGame: () => { setPackageOpen(true); setPackageOpenings((count) => count + 1); },
    refreshFiles: () => { void tree.refresh(); },
    collapseFolders: () => {
      // With the sidebar put away neither list is showing, so both fold.
      const shows = (id: string): boolean => layout.getPanels().some((panel) => panel.id === id && panel.visible);
      if (!shows("files")) setCollapseGame((count) => count + 1);
      if (!shows("game")) tree.collapseAll();
    },
    ...(activeMain === null ? {} : { openGameSettings: () => onOpenPath(activeMain) }),
  });
  const outputCommands = useEditorCommands(OUTPUT_COMMANDS, { clearOutput: () => outputLog?.clear() });
  const [tasksOnly, setTasksOnly] = useState(false);
  // TOOL-14: the palette's `#` mode searches the focused game's programs through the same language server lease.
  const paletteSymbols = useMemo<PaletteSymbolSource | undefined>(() => problems === undefined ? undefined : {
    search: (query) => problems.symbols(query),
    open: (symbol) => problems.open(symbol.path, symbol.line, symbol.character),
  }, [problems]);
  const problemsCommands = useEditorCommands(PROBLEMS_COMMANDS, {
    locationAvailable: "Focus row first",
    openLocation: () => {},
    available: problems === undefined ? "This editor has no language server, so programs cannot be checked here." : true,
    refresh: () => void problems?.refresh(),
    tasksOnly,
    toggleTasksOnly: () => setTasksOnly((previous) => !previous),
  });
  const panelStates = useDocumentSnapshot({ getSnapshot: () => layout.getPanels(), subscribe: (listener) => layout.subscribe(listener) });
  // One visibility state (owner, 2026-12-17): the tileset browser and contextual inspectors share this drawer across tabs.
  const inspectorPanel = panelStates.find((panel) => panel.id === "tileset");
  const nativeDrawerDefaultOpen = !browserHeader || shelfBoard || shelfTileset || shelfContextual || (shelfPath !== null && /\.(tbm|tan)$/i.test(shelfPath));
  const drawerOpen = inspectorPanel?.visible === true || (!layout.isVisibilityExplicit("tileset") && nativeDrawerDefaultOpen);
  const toggleTilesetDrawer = useCallback((): void => {
    if (shelfBoard && onToggleBoardInspector !== undefined) onToggleBoardInspector();
    else {
      const isDrawerOpen = layout.getPanels().find((panel) => panel.id === "tileset")?.visible === true
        || (!layout.isVisibilityExplicit("tileset") && nativeDrawerDefaultOpen);
      if (isDrawerOpen) layout.hide("tileset");
      else layout.show("tileset");
    }
  }, [layout, nativeDrawerDefaultOpen, onToggleBoardInspector, shelfBoard]);
  const definitionDrawerClosed = !drawerOpen && (browserHeader || (shelfPath !== null && /\.prg$/i.test(shelfPath)));
  const problemsShown = panelStates.some((panel) => (panel.id === "problems" || panel.id === "bookmarks") && panel.visible);
  useEffect(() => {
    problems?.setMain(activeMain ?? main ?? null);
    problems?.setActive(problemsShown);
  }, [problems, problemsShown, activeMain, main]);
  const splitCommands = useMemo(() => createCommandRegistry(
    splitAvailable && splitPane !== null && onSelectSplitDocument !== undefined
      ? tabsSnapshot.tabs.map((tab): WorkbenchCommand => ({
        id: `browser.splitDocument.${tab.key}`,
        category: "View",
        label: `Show ${tab.path} in second pane`,
        description: "Keep this document beside the primary editor. Both views share its accepted edits and history.",
        run: () => onSelectSplitDocument(tab.key),
      }))
      : [],
  ), [splitAvailable, splitPane !== null, tabsSnapshot.tabs, onSelectSplitDocument]);
  const returnCommands = useMemo(() => bindCommands(SHELL_COMMANDS, () => ({
    canReturn: visits?.getSnapshot().canReturn === true ? true as const : "No linked visit",
    returnToBoard: () => {
      if (visits?.getSnapshot().canReturn === true && onReturnFromVisit !== undefined) void onReturnFromVisit().then(setReturnMessage);
    },
  })), [onReturnFromVisit, visits, visitSnapshot.canReturn]);
  const returnPaletteCommands = useMemo(() => createCommandRegistry(returnCommands), [returnCommands]);
  const [gameCommands, setGameCommands] = useState<CommandRegistry | null>(null);
  const paletteSources = [projectCommands, splitCommands, outputCommands, ...(problems === undefined ? [] : [problemsCommands]), ...(gameCommands === null ? [] : [gameCommands]),
    ...(contextCommands === undefined ? [] : [contextCommands]), ...(onReturnFromVisit === undefined ? [] : [returnPaletteCommands])];
  const hostCommands = useMemo(() => createCommandRegistry([...(workbenchExtraCommands ?? []), ...(onReturnFromVisit === undefined ? [] : returnCommands)]), [workbenchExtraCommands, returnCommands, onReturnFromVisit]);
  return (
    <CommandProvider commands={projectCommands}>
    <CommandProvider commands={hostCommands}>
    <Workbench
      layout={layout}
      showPanelTogglesInHeader={browserHeader}
      {...(browserHeader && shelfBoard && onInspectorElement !== undefined && onToggleBoardInspector !== undefined
        ? { rightInspector: { visible: boardInspectorVisible, toggle: onToggleBoardInspector, controls: boardInspectorId } }
        : browserHeader && shelfContextual && onCharacterInspectorElement !== undefined
          ? { rightInspector: { visible: drawerOpen, toggle: toggleTilesetDrawer, controls: characterInspectorId } }
          : {})}
      tabs={
        <div class="tkr-workbench-tabs">
          <div class="tkr-primary-tab-strip" onPointerDownCapture={() => onEditorFocus?.("primary")} onFocusCapture={() => onEditorFocus?.("primary")}>
            <TabStrip tabs={tabs} />
          </div>
          {splitAvailable ? <div class="tkr-split-commands" role="toolbar" aria-label="Editor view commands">
            <CommandButton command="browser.splitView" display="icon" />
          </div> : null}
        </div>
      }
      groupActions={{
        navigator: <>
          <CommandMenuButton commands={NEW_MENU} label="New" icon="plus" class="tkr-navigator-new" />
          <CommandButton command="navigator.refresh" display="icon" />
          <CommandButton command="navigator.collapseFolders" display="icon" />
        </>,
      }}
      railActions={{
        navigator: <>
          <CommandMenuButton commands={NEW_MENU} label="New" icon="plus" class="tkr-navigator-new" />
          <CommandButton command="navigator.refresh" display="icon" />
        </>,
      }}
      headerBar={
        <>
        <WorkbenchCommandBar
          layout={layout}
          tabs={tabs}
          {...(workspace === undefined ? {} : { workspace })}
          {...(commands === undefined ? {} : { commands })}
          {...(nativeMenu === undefined ? {} : { nativeMenu })}
          {...(workbenchExtraCommands === undefined ? {} : { extraCommands: workbenchExtraCommands })}
          contextCommands={paletteSources}
          {...(menuIconUrl === undefined ? {} : { menuIconUrl })}
          {...(projectName === undefined ? {} : { menuTitle: projectName })}
          fs={fs}
          projectLayout={projectLayout}
          onOpenPath={onOpenPath}
          {...(onOpenPreferences === undefined ? {} : { onOpenPreferences })}
          onToggleTileset={toggleTilesetDrawer}
          version={[version, tabsSnapshot.tabs.length]}
          {...(paletteSymbols === undefined ? {} : { symbols: paletteSymbols })}
        />
        {launcher === undefined ? null : (
          <RunControl
            launcher={launcher}
            fs={fs}
            layout={runLayout}
            active={active}
            version={[version, tabsSnapshot.tabs.length]}
            {...(runMain === null ? {} : { main: runMain })}
            {...(runSetups === undefined ? {} : { store: runSetups })}
            {...(runMemory === undefined ? {} : { memory: runMemory })}
            {...(onRun === undefined ? {} : { onRun })}
          />
        )}
        {problems === undefined ? null : <ProblemsCounts controller={problems} />}
        {canReturnFromVisit ? <CommandButton command="shell.returnToBoard" class="tkr-return-to-board" aria-label="Return to board">Return to board</CommandButton> : null}
        </>
      }
      panels={{
        files: <FilesView tree={tree} onOpened={onOpened} {...(onImportBoard === undefined ? {} : { onImportBoard })} {...(onUseAsGameSoundFont === undefined ? {} : { onUseAsGameSoundFont })} layout={activeLayout} {...(presentations === undefined ? {} : { names: presentations })} />,
        game: <GameView fs={fs} layout={activeLayout} onOpen={onOpenPath} version={projectVersion} openPath={openFile} collapseRequests={collapseGame} collapseAnswered={collapseGameAnswered} onCommands={setGameCommands} {...(presentations === undefined ? {} : { names: presentations })} />,
        ...(browserForShelf === undefined ? {} : { tileset: shelfOwnsInspector ? null : <TilesetBrowser key={browserKey} context={browserForShelf} /> }),
        ...(creatorTests === undefined ? {} : { tests: <TestsView controller={creatorTests} /> }),
        ...(workspace === undefined || historyPanel === undefined ? {} : { history: <DocumentHistoryView workspace={workspace} files={historyPanel.files} activePath={active} {...(historyPanel.scm === undefined ? {} : { scm: historyPanel.scm })} {...(historyPanel.projectName === undefined ? {} : { projectName: historyPanel.projectName })} openCurationReview={historyPanel.openCurationReview ?? null} {...(historyPanel.mountPreview === undefined ? {} : { mountPreview: historyPanel.mountPreview })} {...(historyPanel.offer === undefined ? {} : { offerIgnore: historyPanel.offer.isEnabled, onNeverOfferIgnore: historyPanel.offer.onNever })} /> }),
        ...(problems === undefined ? {} : {
          problems: <CommandScope commands={problemsCommands} as="div" class="tkr-problems-panel"><ProblemsView controller={problems} /></CommandScope>,
          bookmarks: <CommandScope commands={problemsCommands} as="div" class="tkr-problems-panel"><BookmarksView controller={problems} tasksOnly={tasksOnly} /></CommandScope>,
        }),
        ...(outputLog === undefined ? {} : { output: <CommandScope commands={outputCommands} as="section" class="tkr-output-panel"><OutputView log={outputLog} /><CommandButton command="view.clearOutput">Clear output</CommandButton></CommandScope> }),
      }}
    >
      {returnMessage === null ? null : <p class="tkr-visit-message" role="status">{returnMessage}</p>}
      {packageOpenings === 0 ? null : <PackageDialog open={packageOpen} opened={packageOpenings} fs={fs} onPackage={onPackage} onDownload={onDownload} onClose={() => setPackageOpen(false)} />}
      <div class={`tkr-browser-authoring${inspectorPanel === undefined ? "" : ` tkr-size-${inspectorPanel.size / PANEL_SIZE_STEP}`}`}>
      <div class="tkr-browser-editor-columns" data-split={splitAvailable && splitPane != null ? "true" : "false"}>
        <EditorSlot onElement={onEditorElement} className="tkr-editor-slot tkr-editor-slot-primary" onFocus={() => onEditorFocus?.("primary")} />
        {splitAvailable && splitPane != null ? (
          <section class="tkr-browser-split-pane" aria-label="Second editor pane">
            <div class="tkr-browser-split-toolbar">
              <label for={splitDocumentId}>
                <span>Document in second pane</span>
                <select id={splitDocumentId} value={splitPane.documentKey} onChange={(event) => splitCommands.execute(`browser.splitDocument.${(event.currentTarget as HTMLSelectElement).value}`)}>
                  {splitPane.documentPath === null || tabsSnapshot.tabs.some((tab) => tab.key === splitPane.documentKey) ? null
                    : <option value={splitPane.documentKey}>{splitPane.documentPath}</option>}
                  {tabsSnapshot.tabs.map((tab) => (
                    <option key={tab.key} value={tab.key}>{tab.path}</option>
                  ))}
                </select>
              </label>
              <CommandButton command="browser.closeSplitView" display="icon" />
            </div>
            <EditorSlot onElement={onSplitEditorElement ?? (() => {})} className="tkr-editor-slot tkr-editor-slot-split" onFocus={() => onEditorFocus?.("split")} />
          </section>
        ) : null}
      </div>
      {onInspectorElement === undefined || !shelfBoard ? null : <>
        {inspectorPanel === undefined || !boardInspectorVisible ? null : <PanelResizeHandle layout={layout} panel={inspectorPanel} controls={boardInspectorId} title="Inspector" {...(onToggleBoardInspector === undefined ? {} : { onHide: onToggleBoardInspector })} />}
        <InspectorSlot id={boardInspectorId} onElement={onInspectorElement} onVisibilityChange={setBoardInspectorVisible} />
      </>}
      {onCharacterInspectorElement === undefined || !shelfContextual ? null : <>
        {inspectorPanel === undefined || definitionDrawerClosed ? null : <PanelResizeHandle layout={layout} panel={inspectorPanel} controls={characterInspectorId} title="Inspector" />}
        <InspectorSlot id={characterInspectorId} label={definitionInspectorLabel} closed={definitionDrawerClosed} onElement={onCharacterInspectorElement} />
      </>}
      </div>
    </Workbench>
    </CommandProvider>
    </CommandProvider>
  );
}
