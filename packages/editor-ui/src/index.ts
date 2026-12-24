// The editor's views (ADR 0025). A view is handed to a host as `mount(el, ctx) -> { dispose }`; the host owns the
// element and the document, the view owns only what it renders into `el`.
export { mountCreatorTests, mountCheckpoints, mount, mountAssetPicker, mountImageView, mountAudioPlayer, mountEmptyExplorer, mountNewBoard, mountNewProject, mountNotifications, mountPreferences, mountRun, mountRunControl, mountRunStatus, mountScriptWorkflow, mountShell, mountTilesetCuration, type BoardPreferencesSource, type BoardViewDocument, type CodeEditorContext, type TileBitmapViewDocument, type TileAnimationViewDocument, type TilesetArtViewDocument, type ViewContext, type ViewDocument, type ViewHandle } from "./mount.ts";
export type { OpenCurationReview } from "./curation-history.ts";
export { createNotificationCommands, createOpenOutputCommand, type NotificationFocusReturn, type NotificationsViewProps } from "./notifications.tsx";
export { mountTerrainScene } from "./mount.ts";
export { mountFirstBoardTutorial, newProjectHelpCommand } from "./mount.ts";
export { mountAboutDialog } from "./mount.ts";
export { ABOUT_COMMAND_ID, aboutCommands, type AboutBuild, type AboutDialogProps } from "./about-dialog.tsx";
export { ABOUT_LINKS, ABOUT_LINK_COMMAND_IDS } from "./about-links.ts";
export { showBoardInspector } from "./mount.ts";
export { mountBoardInspectorDock, type BoardInspectorDock } from "./board-inspector-dock.tsx";
export type { BoardInspectorProps } from "./board-inspector.tsx";
export type { BoardCanvasBookmark, BoardInspectorAction, BoardInspectorResult, BoardInspectorState, BoardTileSelection, BoardWorkspacePort } from "./board-workspace-port.ts";
export { FIRST_BOARD_ACTIONS, firstBoardHelpCommands, firstBoardTipOfTheDay, readFirstBoardTipsEnabled, type FirstBoardActionId, type FirstBoardHelpSurface, type FirstBoardTutorialProps } from "./first-board-tutorial.tsx";
export { createTerrainSceneAssets, type MutableTerrainSceneAssets, type TerrainSceneAssets, type TerrainSceneAssetSource } from "./terrain-assets.ts";
export type { AssetPickerViewProps, AudioPreviewOutcome } from "./asset-picker-view.tsx";
export type { ImageViewerViewProps, ImageViewerReadResult } from "./image-viewer-view.tsx";
export type { AudioPlayerViewProps, AudioPlayerReadResult } from "./audio-player-view.tsx";
export { listAudioPlayerMidiSongs, loadAudioPlayerBanks, readAuthorSoundFont, readGameSoundFontPath, type AudioBankSource, type AudioMidiSong } from "./audio-player-banks.ts";
export { EmptyExplorerView, type EmptyExplorerRecentProject, type EmptyExplorerViewProps } from "./empty-explorer-view.tsx";
export { WorkbenchCommandBar, type CommandPaletteProps } from "./command-palette.tsx";
export {
  COMMAND_CONTROL_ATTRIBUTE,
  COMMAND_SCOPE_ATTRIBUTE,
  CommandButton,
  CommandMenu,
  CommandMenuItem,
  CommandScope,
  commandScopeRegistry,
  dispatchCommandKeys,
  useCommandContextMenu,
  useEditorCommands,
} from "./command-scope.tsx";
export type { NewBoardViewProps } from "./new-board-view.tsx";
export type { ScriptWorkflowViewProps } from "./script-workflow-view.tsx";
export { diffBlocks, type DiffBlock } from "./script-workflow-diff.ts";
export type { NewProjectViewProps } from "./new-project-view.tsx";
export { SpriteView, type SpriteViewDocument, type SpriteViewProps } from "./sprite-view.tsx";
export { AnimationView, type AnimationViewDocument, type AnimationViewProps } from "./animation-view.tsx";
export { NativeClipView, type NativeClipViewDocument, type NativeClipViewProps } from "./native-clip-view.tsx";
export { ArtworkSourceView, type ArtworkSourceViewDocument, type ArtworkSourceViewProps } from "./artwork-source-view.tsx";
export { NativeSkinView, type NativeSkinViewDocument, type NativeSkinViewProps } from "./skin-view.tsx";
export { FontView, type FontViewDocument, type FontViewProps } from "./font-view.tsx";
export { NativeGeometryView, type NativeGeometryViewDocument, type NativeGeometryViewProps } from "./native-geometry-view.tsx";
export { SpecialMoveView, type SpecialMoveViewDocument, type SpecialMoveViewProps } from "./special-move-view.tsx";
export { StatusEffectView, type StatusEffectViewDocument, type StatusEffectViewProps } from "./status-effect-view.tsx";
export { BattleBackgroundView, type BattleBackgroundViewDocument, type BattleBackgroundViewProps } from "./battle-background-view.tsx";
export type { PreferencesViewProps } from "./preferences-view.tsx";
export type { RunSetupOutcome, RunSetupStore, RunViewProps } from "./run-view.tsx";
export type { RunControlProps, RunSetupMemory } from "./run-control.tsx";
export { beginBrowserSelectionIntent, createBrowserSession, type BrowserSession, type BrowserState, type BrowserSelection, type BrowserStamp } from "./brush.ts";
export type { TilesetBrowserContext } from "./tileset-browser.tsx";
export { TilesetCurationPanel, type TilesetCurationPanelProps } from "./tileset-curation-panel.tsx";
export type { BoardArtworkVisitContext, SourceVisit } from "./source-visit.ts";
export type { ShellProps } from "./shell.tsx";
export { ProgramView, type InspectorDrawer, type ProgramPreferencesSource, type ProgramViewDocument, type ProgramViewProps } from "./program-view.tsx";
export { VisualEventPane, VISUAL_EVENT_COMMANDS, type VisualAssetPicker, type VisualEventAction } from "./visual-event-pane.tsx";
export { createPlainTextSurface, diffText, PROGRAM_TEXT_METHOD, type LanguageFeatures, type LanguageNavigation, type NavigationAction, type SurfaceDiagnostic, type TextChange, type TextSelection, type TextSurface, type TextSurfaceFactory, type TextSurfaceHost } from "./text-surface.ts";
export { leaseLanguageClient, startLanguageClient, LANGUAGE_IDLE_MS, type LanguageClient, type LanguageLease } from "./language-client.ts";
export { mountHistory } from "./mount.ts";
export { createProblemsController, PROJECT_PROBLEMS_METHOD, PROJECT_SYMBOLS_METHOD, type ProjectSymbol, type ProjectSymbolsAnswer, type ProblemsController, type ProblemsControllerOptions, type ProblemsFile, type ProblemsLease, type ProblemsState } from "./problems-controller.ts";
export { createCreatorTestsController, type CreatorTestsController, type CreatorTestsControllerOptions, type CreatorTestsFrame, type CreatorTestsRequest, type CreatorTestsState } from "./creator-tests-controller.ts";
export { CreatorTestsView, type CreatorTestsViewProps } from "./creator-tests-view.tsx";
export { VisualFixtureView, type BoardCoordinates, type VisualFixtureDocument, type VisualFixtureViewProps } from "./visual-fixture-view.tsx";
export { resolveVisualFixtureBoardCoordinates } from "./visual-fixture-board.ts";
export { appendFixtureCase, codeString, fixtureSource, projectVisualFixtureSource, replaceFixtureLine, type FixtureCaseSpec, type VisualFixtureAction, type VisualFixtureCase, type VisualFixtureDefinition, type VisualFixtureGroup, type VisualFixtureLine, type VisualFixtureProjection } from "./visual-fixture-projection.ts";
export { createAuditionCommands, createBattleBackgroundAuditionCommands, createAuditionControls, type AuditionControls, type AuditionPanel, type AuditionPathResolution, type AuditionSnapshot, type BattleBackgroundAuditionTarget, type BoardAudition } from "./board-audition.ts";
export type {
  NativeRegionBrushAuthoring, NativeRegionBrushCreateRequest, NativeRegionBrushSelection,
  NativeRegionBrushStampRequest, NativeSceneBrushPort, NativeBrushStampSignal,
} from "./native-region-brush-port.ts";
export { DOCUMENT_FIELDS_ATTRIBUTE, historyKey, keepTypedTextUndo, keepsHistoryKey, typedTextTaken, watchTypedText } from "./field-undo.ts";
