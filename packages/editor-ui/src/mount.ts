import { TabShowsState } from "./save-state.ts";
import type { AuditionPanel } from "./board-audition.ts";
import { CheckpointView } from "./checkpoint-view.tsx";
import { NotificationsView, type NotificationsViewProps } from "./notifications.tsx";
import type { AnimationAuthoring, CheckpointGroups } from "@tk-reawakened/editor-model";
import type { OpenCurationReview } from "./curation-history.ts";
import {
  createPendingEdits,
  type ApplyOptions,
  type ApplyResult,
  type BoardCommand,
  type BoardDocumentSnapshot,
  type BoardPicture,
  type BoardPreviewRequest,
  type ConflictChoice,
  type ConflictResult,
  type EditorPreferences,
  type HistoryResult,
  type MainCommand,
  type MainDocument,
  type MainDocumentSnapshot,
  type ProgramCommand,
  type ProgramDocumentSnapshot,
  type SaveResult,
  type TileAnimationCommand,
  type TileAnimationDocumentSnapshot,
  type TileBitmapCommand,
  type TileBitmapDocumentSnapshot,
  type TileBitmapPicture,
  type PendingEdits,
  type ProjectLayout,
  type ReferenceCreation,
  type TilesetArtCommand,
  type TilesetArtSnapshot,
  type TileDestinationService,
  projectLayoutForDocumentPath,
  type ArtworkPixelAuthoring,
  type BoardArrivalPickOutcome,
  type BoardArrivalPickRequest,
  type BoardExitDescription,
} from "@tk-reawakened/editor-model";
import { NativeClipView, type NativeClipViewDocument } from "./native-clip-view.tsx";
import { BattleBackgroundView, type BattleBackgroundViewDocument } from "./battle-background-view.tsx";
import { NativeSkinView, type NativeSkinViewDocument } from "./skin-view.tsx";
import { NativeGeometryView, type NativeGeometryViewDocument } from "./native-geometry-view.tsx";
import type { NativeRegionBrushAuthoring } from "./native-region-brush-port.ts";
import type { OutsideFile, PlatformResult, PlatformServices } from "@tk-reawakened/platform-services";
import { createElement, render } from "preact";
import { AssetPickerView, type AssetPickerViewProps } from "./asset-picker-view.tsx";
import { AssetRefreshContext } from "./asset-refresh.ts";
import { EmptyExplorerView, type EmptyExplorerViewProps } from "./empty-explorer-view.tsx";
import { Shell, type ShellProps } from "./shell.tsx";
import { RunStatusView, RunView, type RunViewProps } from "./run-view.tsx";
import { RunControl, type RunControlProps } from "./run-control.tsx";
import type { RunHandle } from "@tk-reawakened/platform-services";
import { DocumentHistoryView, type DocumentHistoryViewProps } from "./document-history-view.tsx";
import { CreatorTestsView, type CreatorTestsViewProps } from "./creator-tests-view.tsx";
import { FirstBoardTutorial, type FirstBoardTutorialProps } from "./first-board-tutorial.tsx";
import { BoardView } from "./board-view.tsx";
import { TerrainSceneView, type TerrainSceneViewProps } from "./terrain-scene-view.tsx";
import { useDocumentSnapshot } from "./use-document.ts";
import type { TerrainSceneDocument } from "@tk-reawakened/editor-model";
import { NewBoardView, type NewBoardViewProps } from "./new-board-view.tsx";
import { ScriptWorkflowView, type ScriptWorkflowViewProps } from "./script-workflow-view.tsx";
import { NewProjectView, type NewProjectViewProps } from "./new-project-view.tsx";
import { PreferencesView, type PreferencesViewProps } from "./preferences-view.tsx";
import { SettingsView } from "./settings-view.tsx";
import { TileAnimationView } from "./tile-animation-view.tsx";
import { TileBitmapView } from "./tile-bitmap-view.tsx";
import { FontView, type FontViewDocument } from "./font-view.tsx";
import { ImageViewerView, type ImageViewerViewProps } from "./image-viewer-view.tsx";
import { AudioPlayerView, type AudioPlayerViewProps } from "./audio-player-view.tsx";
import type { SpriteViewDocument } from "./sprite-view.tsx";
import type { BoardPropertiesNavigation } from "./board-properties-view.tsx";
import type { BoardWorkspacePort } from "./board-workspace-port.ts";
import { BoardInspector, type BoardInspectorProps } from "./board-inspector.tsx";
import type { BattleDataNavigation } from "./battle-data-form.tsx";
import type { TilesetBrowserContext } from "./tileset-browser.tsx";
import type { BoardArtworkVisitContext } from "./source-visit.ts";
import { TilesetArtView } from "./tileset-art-view.tsx";
import { AboutDialog, type AboutDialogProps } from "./about-dialog.tsx";
import { HelpDocument } from "./help-document.tsx";
import { CREATOR_HELP } from "./help-content.generated.ts";
import { AnimationView, type AnimationViewDocument } from "./animation-view.tsx";
import { ProgramView, type InspectorDrawer, type ProgramPreferencesSource, type ProgramViewDocument } from "./program-view.tsx";
import type { TextSurfaceFactory } from "./text-surface.ts";
import { CharacterWorkspace, EnemyWorkspace, ItemWorkspace } from "./definition-workspace.tsx";
import { SpecialMoveView, type SpecialMoveViewDocument } from "./special-move-view.tsx";
import { StatusEffectView, type StatusEffectViewDocument } from "./status-effect-view.tsx";
import { VisualFixtureView } from "./visual-fixture-view.tsx";
import { ArtworkSourceView, type ArtworkSourceViewDocument } from "./artwork-source-view.tsx";

import { TilesetCurationPanel, type TilesetCurationPanelProps } from "./tileset-curation-panel.tsx";
/** The snapshot/save surface plus a command action; an adapter may acknowledge a command asynchronously. */
export interface ViewDocument<Snapshot = MainDocumentSnapshot, Command = MainCommand> {
  /** The registered kind of the document (ADR 0026 decision 1); `mount` picks the view by it. */
  readonly kind: string;
  readonly identity: MainDocument["identity"];
  getSnapshot(): Snapshot;
  subscribe(listener: () => void): () => void;
  /** `options.coalesce` continues a typing gesture as one undoable edit (#3385); an adapter that cannot ignores it. */
  apply(command: Command, options?: ApplyOptions): ApplyResult | Promise<ApplyResult>;
  save(): Promise<SaveResult>;
  /** Settle a change made on disk by another program (ADR 0022 D3.5). */
  resolveConflict(choice: ConflictChoice): ConflictResult | Promise<ConflictResult>;
}

/** What a board view needs beyond the shared surface: a picture of the board as the engine draws it (AD-29). */
export interface BoardViewDocument extends ViewDocument<BoardDocumentSnapshot, BoardCommand> {
  /**
   * Compose the board as it is now, saved or not, with only the layers and background `request` asks for (every layer
   * and the background when it asks for nothing). The promise never rejects: failure is a value with a reason.
   */
  preview(request?: BoardPreviewRequest): Promise<BoardPicture>;
  /**
   * Undo and redo the latest edit. A host whose workbench owns the undo stack (VS Code's custom editors) leaves these out:
   * the view then shows no Undo or Redo button and says to use the host's own Undo.
   */
  undo?(): HistoryResult | Promise<HistoryResult>;
  redo?(): HistoryResult | Promise<HistoryResult>;
  /** Run the host's reviewed import of this saved board, then open the new scene. Not provided to history views. */
  importAsScene?(): Promise<PlatformResult<void>>;
  /** Run the host's registered board-upgrade command from the active board surface. */
  runUpgradeCommand?(operation: "stacked-to-rotated" | "tile-to-pixel" | "pre-vector"): void;
}

/** The board-editor preferences in force (T-33), read by the board view and told when they change. */
export interface BoardPreferencesSource {
  get(): EditorPreferences;
  subscribe(listener: () => void): () => void;
}

/** What the program editor needs from its host beyond the shared surface (story 11.7). */
export interface CodeEditorContext {
  /** The code editor (Monaco in the browser host). A plain text area when absent. */
  readonly createSurface?: TextSurfaceFactory;
  /** The running project's main file for the language server; `null` leaves documents unassessed. */
  readonly project?: { readonly main: string } | null;
  readonly preferences?: ProgramPreferencesSource;
}

/** The legacy tileset's pixel-editing surface, with history owned by its document. */
export type TilesetArtViewDocument = ViewDocument<TilesetArtSnapshot, TilesetArtCommand>;

/** What a tile bitmap view needs beyond the shared surface: a picture of the cells as the engine composes them, from the project's tiles. */
export interface TileBitmapViewDocument extends ViewDocument<TileBitmapDocumentSnapshot, TileBitmapCommand> {
  /** Compose the bitmap as it is now, saved or not. The promise never rejects: failure is a value with a reason. */
  preview(): Promise<TileBitmapPicture>;
}

export interface TileAnimationViewDocument extends ViewDocument<TileAnimationDocumentSnapshot, TileAnimationCommand> {
  /** Every frame as one strip of equal cells, as it is now, saved or not. The promise never rejects: failure is a value. */
  preview(): Promise<TileBitmapPicture>;
}

/** What a host gives a view when it mounts it (ADR 0025 decision 4). */
export interface ViewContext {
  /** The document the view shows and edits. The view never owns it. */
  readonly document: ViewDocument | BoardViewDocument | TileBitmapViewDocument | TileAnimationViewDocument | FontViewDocument | SpriteViewDocument | TilesetArtViewDocument | AnimationViewDocument | ProgramViewDocument | NativeClipViewDocument | ArtworkSourceViewDocument | NativeSkinViewDocument | BattleBackgroundViewDocument | NativeGeometryViewDocument | SpecialMoveViewDocument | StatusEffectViewDocument;
  /**
   * The host door: the view reports edits through `document.edited` (AD-19, AD-20) and reads `capabilities` to say
   * what the host cannot do instead of implying it can (ADR 0022 D3.5, D3.6).
   */
  readonly services: Pick<PlatformServices, "document" | "capabilities" | "imageExport"> & { readonly fs?: Pick<PlatformServices["fs"], "readProject"> & Partial<Pick<PlatformServices["fs"], "list" | "listProject" | "readProjectBounded">>; readonly language?: PlatformServices["language"]; readonly clipboard?: PlatformServices["clipboard"] };
  /** Persistent wizard and recovery operations owned by the authoritative document host. */
  readonly animationAuthoring?: AnimationAuthoring;
  /** One project-bound browser service is shared across this workspace's views, never a module-global selection. */
  readonly browser?: TilesetBrowserContext;
  /** A source-bound, host-guarded route for creating/selecting native region brushes. */
  readonly nativeRegionBrushAuthoring: NativeRegionBrushAuthoring | null;
  /** The browser host's document-bound native pixel authority; absent hosts explain pixel authoring is unavailable. */
  readonly nativeArtworkPixelAuthoring?: ArtworkPixelAuthoring | null;
  /** Where this document's project folders are now, re-resolved by the host on a refresh (tab activation, asset change). */
  readonly resolveLayout?: () => Promise<ProjectLayout>;
  /** Workbench asset picking is available in full hosts, but not in standalone document mounts. */
  readonly navigation?: Pick<BattleDataNavigation, "pickAsset" | "canOpen"> & Partial<BoardPropertiesNavigation> & {
    readonly mainPath?: string | null;
    /** The host's route to make a new file for a reference row (issue #4972); absent in a host that cannot create. */
    readonly referenceCreation?: ReferenceCreation;
    /** Open the owning game's main file in its settings editor; absent in a host that has no workbench. */
    readonly openGameSettings?: (path: string) => Promise<string | null>;
    /** Read a destination board's shape for the interaction inspector; absent leaves the send(...) call as source. */
    readonly describeBoard?: (path: string) => Promise<BoardExitDescription>;
    /** Open a destination board and ask for one arrival point (story 30.5). */
    readonly pickArrival?: (request: BoardArrivalPickRequest) => Promise<BoardArrivalPickOutcome>;
    /** Open another program by its language server URI at a zero-based position (TOOL-14 go to definition). */
    readonly openProgramLocation?: (uri: string, line: number, character: number) => void;
    /** The workbench's right drawer, where a program's quick reference lives. */
    readonly inspectorDrawer?: InspectorDrawer;
  };
  /**
   * Where views report edits they have accepted but not yet handed to the document, so the host's save, close and revert
   * wait for them (#2613). A mount with no host makes its own, which only the views sharing it wait for.
   */
  readonly pendingEdits?: PendingEdits;
  /** The board-editor preferences (flood behaviour); the defaults of the catalogue when the host gives none. */
  readonly boardPreferences?: BoardPreferencesSource;
  /** The host's tab shows whether the document has unsaved changes, so the view does not say it again (story 35.10). */
  readonly tabShowsState?: boolean;
  /** The workbench's contextual inspector target for this view; standalone mounts keep controls inline. */
  readonly characterInspector?: HTMLElement;
  /** The owning host's place for this live canvas's inspector. Standalone/preview boards remain self-contained. */
  readonly boardWorkspace?: BoardWorkspacePort;
  /** The program editor's code editor, running project and preferences. */
  readonly codeEditor?: CodeEditorContext;
  /** The board's background-music audition and the palette commands that drive it, owned by the host that mounts the board's document view. */
  readonly audition?: AuditionPanel;
  /** Choose a still image outside the project for import into one legacy tile. */
  readonly tileDestination?: TileDestinationService;
  readonly pickTileImage?: () => Promise<PlatformResult<OutsideFile | null>>;
}
/** The handle a host keeps to a mounted view. */
export interface ViewHandle {
  /** Remove the view from the page and everything it subscribed to. Calling it again does nothing. */
  dispose(): void;
  /** Present only for a program view. Queue a one-based location without changing its document or undo stack. */
  revealSource?(line: number, column: number): void;
  /** Present only for the tileset artwork view. Select a one-based tile and its read-only origin context. */
  revealTile?(tile: number, context: BoardArtworkVisitContext | null): void;
  /** Document views re-read saved linked artwork without resetting selection, drafts or history. */
  refreshAssets?(): void;
  /** Present only for a board view: enter arrival-pick mode and settle with the chosen point or a reason. */
  requestArrivalPick?(): Promise<BoardArrivalPickOutcome>;
}

function isBoardView(document: ViewContext["document"]): document is BoardViewDocument {
  return document.kind === "board";
}

function isTilesetArtView(document: ViewContext["document"]): document is TilesetArtViewDocument {
  return document.kind === "tileset";
}

function isTileBitmapView(document: ViewContext["document"]): document is TileBitmapViewDocument {
  return document.kind === "tile-bitmap";
}

function isTileAnimationView(document: ViewContext["document"]): document is TileAnimationViewDocument {
  return document.kind === "tile-animation";
}

function isFontView(document: ViewContext["document"]): document is FontViewDocument {
  return document.kind === "font";
}

function isProgramView(document: ViewContext["document"]): document is ProgramViewDocument {
  return document.kind === "program";
}

function isSpriteView(document: ViewContext["document"]): document is SpriteViewDocument {
  return document.kind === "character" || document.kind === "item" || document.kind === "enemy";
}

function isAnimationView(document: ViewContext["document"]): document is AnimationViewDocument {
  return document.kind === "animation";
}
function isNativeClipView(document: ViewContext["document"]): document is NativeClipViewDocument {
  return document.kind === "native-clip";
}
function isArtworkSourceView(document: ViewContext["document"]): document is ArtworkSourceViewDocument {
  return document.kind === "artwork-source";
}
function isNativeSkinView(document: ViewContext["document"]): document is NativeSkinViewDocument {
  return document.kind === "skin";
}
function isBattleBackgroundView(document: ViewContext["document"]): document is BattleBackgroundViewDocument {
  return document.kind === "battle-background";
}
function isNativeGeometryView(document: ViewContext["document"]): document is NativeGeometryViewDocument {
  return document.kind === "native-tile" || document.kind === "native-asset-pack";
}
function isSpecialMoveView(document: ViewContext["document"]): document is SpecialMoveViewDocument {
  return document.kind === "special-move";
}
function isStatusEffectView(document: ViewContext["document"]): document is StatusEffectViewDocument {
  return document.kind === "status-effect";
}

/** Render the view of the document's kind into `el` (ADR 0026 decision 2: views are registered here, models in `editor-model`). */
export function mount(el: HTMLElement, ctx: ViewContext): ViewHandle {
  const onEdited = (event: Parameters<PlatformServices["document"]["edited"]>[0]): void => ctx.services.document.edited(event);
  const capabilities = ctx.services.capabilities;
  const document = ctx.document;
  const fs = ctx.services.fs;
  if ((isSpriteView(document) || isAnimationView(document) || isSpecialMoveView(document) || isStatusEffectView(document) || isNativeSkinView(document) || isBattleBackgroundView(document)) && fs === undefined) throw new Error("This view requires project-file read access.");
  const pendingEdits = ctx.pendingEdits ?? createPendingEdits();
  let disposed = false;
  let reveal: ((line: number, column: number) => void) | null = null;
  let sourceRequest: { readonly line: number; readonly column: number } | null = null;
  const revealSource = (line: number, column: number): void => {
    if (disposed) return;
    if (reveal === null) sourceRequest = { line, column };
    else reveal(line, column);
  };
  let revealTile: ((tile: number, context: BoardArtworkVisitContext | null) => void) | null = null;
  let tileRequest: { readonly tile: number; readonly context: BoardArtworkVisitContext | null } | null = null;
  const selectTile = (tile: number, context: BoardArtworkVisitContext | null): void => {
    if (disposed) return;
    if (revealTile === null) tileRequest = { tile, context };
    else revealTile(tile, context);
  };
  let view: Parameters<typeof render>[0];
  let requestArrivalPick: (() => Promise<BoardArrivalPickOutcome>) | null = null;
  if (isBoardView(document)) {
    let pickHandler: (() => Promise<BoardArrivalPickOutcome>) | null = null;
    let waiting: { readonly resolve: (outcome: BoardArrivalPickOutcome) => void } | null = null;
    requestArrivalPick = (): Promise<BoardArrivalPickOutcome> => {
      if (disposed) return Promise.resolve({ picked: false, message: "This board view is closed, so nothing was picked." } as const);
      if (pickHandler !== null) return pickHandler();
      return new Promise((resolve) => { waiting = { resolve }; });
    };
    const setArrivalPickHandler = (handler: (() => Promise<BoardArrivalPickOutcome>) | null): void => {
      pickHandler = handler;
      if (handler === null || waiting === null) return;
      const { resolve } = waiting;
      waiting = null;
      void handler().then(resolve);
    };
    view = createElement(BoardView, {
      onArrivalPickReady: setArrivalPickHandler,
      doc: document,
      capabilities,
      onEdited,
      ...(ctx.services.imageExport === undefined ? {} : { imageExport: ctx.services.imageExport }),
      ...(ctx.browser === undefined ? {} : { browser: ctx.browser }),
      pendingEdits,
      ...(ctx.services.clipboard === undefined ? {} : { clipboard: ctx.services.clipboard }),
      ...(ctx.boardPreferences === undefined ? {} : { preferences: ctx.boardPreferences }),
      ...(ctx.navigation === undefined ? {} : { navigation: ctx.navigation }),
      ...(ctx.audition === undefined ? {} : { audition: ctx.audition }),
      ...(ctx.boardWorkspace === undefined ? {} : { workspace: ctx.boardWorkspace }),
    });
  } else if (isTilesetArtView(document)) {
    view = createElement(TilesetArtView, {
      doc: document,
      capabilities,
      pendingEdits,
      onEdited,
      onRevealReady: (handler) => {
        revealTile = handler;
        if (handler !== null && tileRequest !== null) {
          const request = tileRequest;
          tileRequest = null;
          handler(request.tile, request.context);
        }
      },
      ...(ctx.tileDestination === undefined ? {} : { tileDestination: ctx.tileDestination }),
      ...(ctx.browser === undefined ? {} : { browser: ctx.browser }),
      ...(ctx.characterInspector === undefined ? {} : { inspector: ctx.characterInspector }),
      ...(ctx.services.imageExport === undefined ? {} : { isoExport: ctx.services.imageExport }),
      ...(ctx.pickTileImage === undefined ? {} : { pickTileImage: ctx.pickTileImage }),
    });
  } else if (isTileBitmapView(document)) {
    view = createElement(TileBitmapView, {
      doc: document,
      capabilities,
      onEdited,
      pendingEdits,
      ...(ctx.browser === undefined ? {} : { browser: ctx.browser }),
    });
  } else if (isTileAnimationView(document)) {
    view = createElement(TileAnimationView, {
      doc: document,
      capabilities,
      onEdited,
      pendingEdits,
      ...(ctx.browser === undefined ? {} : { browser: ctx.browser }),
    });
  } else if (isFontView(document)) {
    view = createElement(FontView, { doc: document, capabilities, onEdited, pendingEdits });
  } else if (isProgramView(document)) {
    const editor = ctx.codeEditor;
    const program = createElement(ProgramView, {
      doc: document,
      capabilities,
      onEdited,
      pendingEdits,
      ...(editor?.createSurface === undefined ? {} : { createSurface: editor.createSurface }),
      ...(ctx.services.language === undefined ? {} : { language: ctx.services.language }),
      ...(editor?.project === undefined ? {} : { project: editor.project }),
      ...(editor?.preferences === undefined ? {} : { preferences: editor.preferences }),
      ...(ctx.navigation?.pickAsset === undefined ? {} : { pickAsset: ctx.navigation.pickAsset }),
      // The host's right drawer for this view: the quick reference goes there rather than beside the text.
      ...(ctx.characterInspector === undefined ? {} : { inspector: ctx.characterInspector }),
      ...(ctx.navigation?.openProgramLocation === undefined ? {} : { openLocation: ctx.navigation.openProgramLocation }),
      ...(ctx.navigation?.inspectorDrawer === undefined ? {} : { inspectorDrawer: ctx.navigation.inspectorDrawer }),
      onRevealReady: (handler) => {
        reveal = handler;
        if (handler !== null && sourceRequest !== null) {
          const request = sourceRequest;
          sourceRequest = null;
          handler(request.line, request.column);
        }
      },
    });
    // A saved spec keeps its source editor (and reveal) and shows the TOOL-12 cards beneath it (#3568).
    view = /\.spec\.prg$/i.test(document.identity.path)
      ? createElement("div", { class: "tkr-spec-surface" }, program, createElement(VisualFixtureView, { doc: document, onEdited }))
      : program;
  } else if (isSpriteView(document)) {
    view = createElement(document.kind === "character" ? CharacterWorkspace : document.kind === "enemy" ? EnemyWorkspace : ItemWorkspace,
      { doc: document, fs: fs!, capabilities, onEdited, pendingEdits,
        ...((document.kind === "character" || document.kind === "item" || document.kind === "enemy") && ctx.characterInspector !== undefined ? { characterInspector: ctx.characterInspector } : {}),
        ...ctx.navigation });
  } else if (isAnimationView(document)) {
    view = createElement(AnimationView, {
      doc: document,
      pendingEdits,
      fs: fs!,
      onEdited,
      ...(ctx.animationAuthoring === undefined ? {} : { authoring: ctx.animationAuthoring }),
      ...(ctx.browser === undefined ? {} : { browser: ctx.browser }),
    });
  } else if (isNativeClipView(document)) {
    view = createElement(NativeClipView, { doc: document, pendingEdits, capabilities, onEdited });
  } else if (isArtworkSourceView(document)) {
    const fs = ctx.services.fs;
    const previewStorage = fs?.listProject !== undefined && fs.readProjectBounded !== undefined
      ? { listProject: fs.listProject.bind(fs), readProjectBounded: fs.readProjectBounded.bind(fs) } : null;
    view = createElement(ArtworkSourceView, { doc: document, pendingEdits, capabilities, onEdited, previewStorage,
      nativeRegionBrushAuthoring: ctx.nativeRegionBrushAuthoring,
      nativeArtworkPixelAuthoring: ctx.nativeArtworkPixelAuthoring ?? null });
  } else if (isNativeSkinView(document)) {
    view = createElement(NativeSkinView, {
      doc: document,
      pendingEdits,
      capabilities,
      onEdited,
      fs: fs!,
      projectId: document.identity.projectId,
      // The host names the document's project folders; a standalone mount infers them from the path (ADR 0022 D1.2).
      layout: ctx.browser?.layout ?? projectLayoutForDocumentPath(document.identity.path),
      ...(ctx.resolveLayout === undefined ? {} : { resolveLayout: ctx.resolveLayout }),
      ...(ctx.navigation?.pickAsset === undefined ? {} : { pickAsset: ctx.navigation.pickAsset }),
    });
  } else if (isNativeGeometryView(document)) {
    const hostFs = ctx.services.fs;
    const previewStorage = hostFs?.listProject !== undefined && hostFs.readProjectBounded !== undefined
      ? { listProject: hostFs.listProject.bind(hostFs), readProjectBounded: hostFs.readProjectBounded.bind(hostFs) } : null;
    const browserFs = ctx.browser?.fs;
    view = createElement(NativeGeometryView, {
      doc: document,
      pendingEdits,
      capabilities,
      onEdited,
      previewStorage,
      ...(browserFs === undefined ? {} : { readFile: async (path: string) => { const result = await browserFs.read(path); return result.ok ? result.value : null; } }),
    });
  } else if (isSpecialMoveView(document)) {
    view = createElement(SpecialMoveView, { doc: document, fs: fs!, capabilities, pendingEdits, onEdited, ...ctx.navigation });
  } else if (isStatusEffectView(document)) {
    view = createElement(StatusEffectView, { doc: document, fs: fs!, capabilities, pendingEdits, onEdited, ...ctx.navigation });
  } else if (isBattleBackgroundView(document)) {
    const layout = ctx.navigation?.layout ?? ctx.browser?.layout;
    view = createElement(BattleBackgroundView, {
      doc: document, fs: fs!, capabilities, pendingEdits, onEdited,
      ...ctx.navigation,
      ...(layout === undefined ? {} : { layout }),
      ...(ctx.audition === undefined ? {} : { audition: ctx.audition }),
    });
  } else if (document.kind === "main") {
    view = createElement(SettingsView, { doc: document, capabilities, pendingEdits, onEdited });
  } else {
    throw new Error(`No editor view is registered for document kind "${document.kind}".`);
  }
  const titles: Readonly<Record<string, string>> = { board: "Board", tileset: "Tileset", "tile-bitmap": "Tile bitmap", "tile-animation": "Animated tile", font: "Bitmap font", character: "Character", item: "Item", enemy: "Enemy", program: "Program", animation: "Animation", main: "Game settings", "native-tile": "Native tile", "native-asset-pack": "Native asset pack", "native-clip": "Native animation clip", "artwork-source": "Native artwork source", skin: "Native skin", "battle-background": "Fight background", "special-move": "Special move", "status-effect": "Status effect" };
  let assetRevision = 0;
  const display = (): void => render(createElement(AssetRefreshContext.Provider, { value: assetRevision },
    createElement(TabShowsState.Provider, { value: ctx.tabShowsState === true },
      createElement("div", { class: "tkr-editor-surface", "data-tkr-editor": titles[document.kind] ?? document.kind }, view))), el);
  display();
  return {
    ...(isProgramView(document) ? { revealSource } : {}),
    ...(isTilesetArtView(document) ? { revealTile: selectTile } : {}),
    ...(requestArrivalPick === null ? {} : { requestArrivalPick }),
    refreshAssets() {
      if (disposed) return;
      assetRevision++;
      display();
    },
    dispose() {
      if (disposed) return;
      disposed = true;
      render(null, el);
    },
  };
}

function mountElement(el: HTMLElement, vnode: Parameters<typeof render>[0]): ViewHandle {
  render(vnode, el);
  let disposed = false;
  return {
    dispose() {
      if (disposed) return;
      disposed = true;
      render(null, el);
    },
  };
}

/** Render shared first-board Help; the host owns the panel and preference storage. */
export function mountFirstBoardTutorial(el: HTMLElement, props: FirstBoardTutorialProps): ViewHandle {
  return mountElement(el, createElement(FirstBoardTutorial, props));
}

/** The welcome screen has no workbench yet. Use the same article, command and modal there. */
export function newProjectHelpCommand(el: HTMLElement, invoker: HTMLElement, afterClose: () => void) {
  const topic = CREATOR_HELP.newProject;
  return {
    id: "help.newProject",
    category: "Help" as const,
    label: topic.title,
    run: () => {
      const view = mountElement(el, createElement(HelpDocument, {
        ...topic,
        invoker: { current: invoker },
        onClose: () => {
          view.dispose();
          afterClose();
        },
      }));
    },
  };
}

/** Show the modal About dialog in `el`; the host disposes the handle from `onClose`. */
export function mountAboutDialog(el: HTMLElement, props: AboutDialogProps): ViewHandle {
  return mountElement(el, createElement(AboutDialog, props));
}
/** Render the shared status-bar notification view into a host-owned slot. */
export function mountNotifications(el: HTMLElement, props: NotificationsViewProps): ViewHandle {
  return mountElement(el, createElement(NotificationsView, props));
}

/** Put the shared board inspector in a separate native tool view. Re-render to update context without mounting a canvas. */
export function showBoardInspector(el: HTMLElement, props: BoardInspectorProps | null, viewKey: string): void {
  render(props === null
    ? createElement("p", { class: "tkr-board-inspector-hint", role: "status" }, "Focus a board to inspect it.")
    : createElement(BoardInspector, { ...props, key: viewKey }), el);
}

/** Render the shared saved-test view without giving the view ownership of the project controller. */
export function mountCreatorTests(el: HTMLElement, props: CreatorTestsViewProps): ViewHandle {
  return mountElement(el, createElement(CreatorTestsView, props));
}

/** Render the browser and desktop shell (workbench, panels, tabs) into `el`. */
export function mountShell(el: HTMLElement, props: ShellProps): ViewHandle {
  return mountElement(el, createElement(Shell, props));
}

/** Render a folder-aware asset picker into `el`. */
export function mountAssetPicker(el: HTMLElement, props: AssetPickerViewProps): ViewHandle {
  return mountElement(el, createElement(AssetPickerView, props));
}

/** Render the read-only image viewer (T-83) into `el`. */
export function mountImageView(el: HTMLElement, props: ImageViewerViewProps): ViewHandle {
  return mountElement(el, createElement(ImageViewerView, props));
}

/** Render the read-only audio player (T-80, story 14.17) into `el`. */
export function mountAudioPlayer(el: HTMLElement, props: AudioPlayerViewProps): ViewHandle {
  return mountElement(el, createElement(AudioPlayerView, props));
}

/** Render the run setup form (T-07, T-41; ADR 0022 D8.7) into `el`, for a host page that shows it without the shell. */
export function mountRun(el: HTMLElement, props: RunViewProps): ViewHandle {
  return mountElement(el, createElement(RunView, props));
}

/** Render the History panel (ADR 0022 D12) into `el`, for a host page that shows it without the shell. */
export function mountHistory(el: HTMLElement, props: DocumentHistoryViewProps): ViewHandle {
  return mountElement(el, createElement(DocumentHistoryView, props));
}

/** Render the header Run control (ADR 0022 D8.7) into `el`, for a host page that shows it without the shell. */
export function mountRunControl(el: HTMLElement, props: RunControlProps): ViewHandle {
  return mountElement(el, createElement(RunControl, props));
}

/** Render a run's status, problems, snapshot and Stop into `el`, for the host's Running game tab. */
export function mountRunStatus(el: HTMLElement, run: RunHandle): ViewHandle {
  return mountElement(el, createElement(RunStatusView, { run }));
}

/** Render the editor preferences into `el`. */
export function mountPreferences(el: HTMLElement, props: PreferencesViewProps): ViewHandle {
  return mountElement(el, createElement(PreferencesView, props));
}

/** Render the new-board questions into `el`. */
export function mountNewBoard(el: HTMLElement, props: NewBoardViewProps): ViewHandle {
  return mountElement(el, createElement(NewBoardView, props));
}

type TerrainDocumentProps = Omit<TerrainSceneViewProps, "scene"> & {
  readonly document: Pick<TerrainSceneDocument, "subscribe"> & { getSnapshot(): { readonly scene: TerrainSceneViewProps["scene"] } };
};
function TerrainDocumentView({ document, ...props }: TerrainDocumentProps) {
  return createElement(TerrainSceneView, { ...props, scene: useDocumentSnapshot(document).scene });
}
export function mountTerrainScene(el: HTMLElement, props: TerrainDocumentProps): ViewHandle {
  return mountElement(el, createElement(TerrainDocumentView, props));
}

/** Render the reviewed script workflow (story 13.16, TOOL-11) into `el`. */
export function mountScriptWorkflow(el: HTMLElement, props: ScriptWorkflowViewProps): ViewHandle {
  return mountElement(el, createElement(ScriptWorkflowView, props));
}

/** Render the new-project wizard into `el` (T-04). */
export function mountNewProject(el: HTMLElement, props: NewProjectViewProps): ViewHandle {
  return mountElement(el, createElement(NewProjectView, props));
}

/** Mount the shared curator for browser and history entry points with the host's existing port. */
export function mountTilesetCuration(el: HTMLElement, props: TilesetCurationPanelProps): ViewHandle {
  return mountElement(el, createElement(TilesetCurationPanel, props));
}
/** Render the IDE "No Game Opened" Explorer panel into `el`. */
export function mountEmptyExplorer(el: HTMLElement, props: EmptyExplorerViewProps): ViewHandle {
  return mountElement(el, createElement(EmptyExplorerView, props));
}

/** Shared persistent project recovery, also available with every affected editor closed. */
export function mountCheckpoints(element: HTMLElement, groups: CheckpointGroups, openCurationReview: OpenCurationReview | null = null, onClose: (() => void) | null = null): ViewHandle {
  return mountElement(element, createElement(CheckpointView, { groups, openCurationReview, onClose }));
}
