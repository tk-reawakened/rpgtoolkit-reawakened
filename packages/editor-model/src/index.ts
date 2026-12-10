// The DOM-free, framework-free document model of the editor (AD-19, ADR 0022 D2). It imports `core` for the format
// readers and writers and `platform-services` for the file system door, and nothing else (G2).
export {
  BinaryDocument,
  type DocumentCodec,
  type DocumentSnapshot,
  type EditorDocument,
} from "./binary-document.ts";
export {
  boardCodec,
  boardTileAt,
  createBoardDocument,
  openBoardDocument,
  sameStoredValue,
  type BoardCommand,
  type BoardDocument,
  type BoardDocumentFields,
  type BoardDocumentSnapshot,
  type BoardOpenResult,
  type SetBoardFieldsCommand,
  type SetTileCommand,
  type SetTilesCommand,
  type ShadeAssignment,
} from "./board-document.ts";
export { importSavedBoardAsScene } from "./board-scene-import.ts";
export { createBoardCoordinateUpgradeCommand, planBoardCoordinateUpgrade, upgradeBoardCopy, type BoardCoordinateUpgrade, type BoardUpgradeCopyOptions, type BoardUpgradeOperation, type BoardUpgradePlan, type BoardUpgradePlanResult } from "./board-upgrade.ts";
export {
  createTilesetArtDocument,
  openTilesetArtDocument,
  tilesetArtCodec,
  type AppendTilesetTileCommand,
  type PaintTilesetPixelsCommand,
  type PaintTilesetSheetPixelsCommand,
  type TransformTilesetPixelsCommand,
  type TilesetArtCommand,
  type TilesetArtDocument,
  type TilesetArtFields,
  type TilesetArtOpenResult,
  type TilesetArtSnapshot,
  type TilesetArtTile,
  type TilesetPixelChange,
  type TilesetSheetPixelChange,
} from "./tileset-art-document.ts";
export { tilesetSheetCellAt, tilesetSheetLayout, tilesetSheetLayoutCellAt, tilesetSheetMovePixels, tilesetSheetTransformPixels, type TilesetSheetCell, type TilesetSheetLayout, type TilesetSheetLayoutResult, type TilesetSheetMoveResult, type TilesetSheetSelection } from "./tileset-sheet.ts";
export { growTilesetSheet, type TilesetSheetGrowthAction } from "./tileset-sheet-growth.ts";
export { saveTilesetSheetBrush, type SavedTilesetSheetBrush, type TilesetSheetBrushAction } from "./tileset-sheet-brush.ts";
export { convertTilesetArtToIso } from "./tileset-art-iso-conversion.ts";
export { cropTilesetImport, decodeTilesetImport } from "./tileset-art-import.ts";
export { extractTileGrab, type TileGrabCell, type TileGrabGrid, type TileGrabOptions, type TileGrabResult } from "./tile-grabber.ts";
export { createTileDestinationService, isTileDestinationRequest, type TileDestinationBatchItem, type TileDestinationRequest, type TileDestinationReview, type TileDestinationService } from "./tileset-art-destination.ts";
export { withTilesetProjectWriteLock } from "./project-path-write-lock.ts";
export { TILESET_ART_COMMANDS, type TilesetArtCommandContext } from "./tileset-art-commands.ts";
export {
  tilesetArtFill,
  tilesetArtGesturePixels,
  tilesetArtReplace,
  tilesetArtSample,
  tilesetArtScroll,
  tilesetArtTransform,
  type PixelRgba,
  type TilesetArtScrollDirection,
  type TilesetArtTool,
  type TilesetArtTransform,
  type TilesetArtTransformOperation,
} from "./tileset-art-tools.ts";
export { applyArtworkEffect, artworkEffectChanges, type ArtworkEffect, type ArtworkEffectRaster } from "./artwork-effects.ts";
export {
  DEFAULT_NEW_PROJECT,
  MAIN_FOLDER,
  NEW_PROJECT_MAX_NAME,
  STARTER_DEFINITIONS,
  demoWithTitleStarter,
  startersWithTitle,
  STARTER_ITEMS,
  createNewProject,
  folderSafeName,
  mainFileName,
  planNewProject,
  suggestedMainFile,
  validateNewProject,
  type CreateProjectResult,
  type NewProjectPlan,
  type NewProjectProblem,
  type NewProjectSettings,
  type NewProjectStorage,
  type PlanResult,
  type PlannedFile,
  type ProjectConflict,
  type StarterContribution,
  type StarterDefinition,
  type StarterItem,
} from "./new-project.ts";
export {
  contentContribution,
  previewContentContribution,
  decodeBase64,
  describeContentInstall,
  packPathProblem,
  packStarter,
  parsePackManifest,
  animationClosureProblems,
  planContentInstall,
  verifyContentInstall,
  type ContentCatalog,
  type ContentInstallPlan,
  type ContentInstallResult,
  type ContentPack,
  type InstallFile,
  type ManifestResult,
  type PackFile,
  type PackKind,
  type PackLicence,
  type PackManifest,
  type PackSource,
  type PackStart,
  type PackStateKey,
} from "./content-pack.ts";
export { BUNDLED_CATALOG, BUNDLED_DEFERRED_PAYLOADS, createBundledCatalog, type BundledDeferred, type BundledPayloadReader } from "./bundled-content.ts";
export {
  BOARD_COORD_SYSTEMS,
  DEFAULT_NEW_BOARD,
  NEW_BOARD_MAX_LAYERS,
  NEW_BOARD_MAX_SIZE,
  NEW_BOARD_PREFERENCE_IDS,
  asksBeforeCreating,
  boardFileName,
  buildNewBoard,
  coordSystemOf,
  coordTypeOf,
  createBoardFile,
  newBoardSettingsFrom,
  newBoardSummary,
  readBoardTemplate,
  rememberNewBoard,
  uniqueBoardName,
  validateNewBoard,
  type BoardCoordSystem,
  type CreateBoardResult,
  type NewBoardProblem,
  type NewBoardSettings,
  type NewBoardStorage,
} from "./board-creation.ts";
export { boardPreviewRootForLayout, boardPreviewRootForPath, previewBoard, type BoardPicture, type BoardPreview, type BoardPreviewOptions, type BoardPreviewRequest, type PreviewStorage } from "./board-preview.ts";
export {
  ZOOM_STEPS,
  DEFAULT_ZOOM_INDEX,
  TILE_PIXELS,
  boardExtent,
  boardToScreen,
  cellCentre,
  cellInGrid,
  cellNeighbours,
  cellOnBoard,
  cellOutline,
  cellsInRect,
  clampViewport,
  layoutOf,
  pixelToCell,
  revealCell,
  screenToBoard,
  zoomOf,
  zoomTo,
  type BoardShape,
  type Cell,
  type Pixel,
  type Viewport,
} from "./board-geometry.ts";
export { autotileCells, autotileSource, autotileSourceForTile, normalizeAutotileSource, LEGACY_AUTOTILE_SLOTS, legacyAutotileGaps, legacyAutotileShape, paintAutotileStroke } from "./board-autotile.ts";
export {
  BOARD_TOOLS,
  cellRect,
  cellsBetween,
  floodArea,
  floodFill,
  moveCells,
  paintCells,
  rectCells,
  rectContains,
  rectangleCells,
  rectangleRegion,
  stampCells,
  stampFromBitmap,
  tileSourceOf,
  type BoardTool,
  type CellRect,
  type Stamp,
  type ToolBoard,
  type ToolOutcome,
} from "./board-tools.ts";
export { BOARD_GUIDE_GROUPS, boardObjectGuide, boardObjectLabel, lockedBoardGuideEdit, type BoardGuideGroup, type BoardObjectKind, type BoardObjectSelection } from "./board-objects.ts";
export { objectPoints, rectangleObjectPoints, tileBasePoint, translatedObject } from "./board-object-tools.ts";
export type { BoardObjectBounds } from "./board-preview.ts";
export {
  createBoardEditor,
  pendingCells,
  type Brush,
  type BoardEditor,
  type BoardEditorOptions,
  type BoardEditorState,
  type BoardSelection,
  type EditorMessage,
  type Modifiers,
  type PendingGesture,
  type PictureRequest,
} from "./board-editor.ts";
export { boardArtworkTarget, type BoardArtworkTarget } from "./board-artwork-target.ts";
export { BOARD_REGION_FILTERS, BOARD_VIEW_COMMANDS, type BoardViewCommandContext, type BoardViewMode, type BoardViewTool } from "./board-view-commands.ts";
export { BOARD_INSPECTOR_DOCK_COMMANDS, BOARD_INSPECTOR_OBJECT_COMMANDS, BOARD_SETTINGS_COMMANDS, BOARD_TILE_SELECTION_COMMANDS, type BoardTileSelectionActions } from "./board-inspector-commands.ts";
export { BOARD_OUTLINE_COMMANDS, type BoardOutlineCommandContext } from "./board-outline-commands.ts";
export {
  characterSpriteCodec,
  createSpriteDocument,
  itemSpriteCodec,
  openSpriteDocument,
  spriteAnimationPreview,
  spriteAnimationCanvasPreview,
  spriteGifPreview,
  spriteTileAnimationFirstFrame,
  spriteProjectAssetPath,
  spriteTileFrameFromReference,
  spriteTileBitmapPreviewFromAssets,
  type SpriteGifPreview,
  spriteBasesFromFile,
  spritePicturePreview,
  spriteTileBitmapPreview,
  spriteTileBitmapReferences,
  spriteTilePreview,
  classifyImageReference,
  type SpriteActor,
  type ActorBase,
  type ActorPoint,
  type SpriteActorKind,
  type SpriteCommand,
  type SpriteDocument,
  type SpriteDocumentFields,
  type SpriteDocumentSnapshot,
  type SpriteGroup,
  type SpritePreviewFrame,
  type SpriteOpenResult,
  type CharacterAuthoringFields,
  type ItemAuthoringFields,
} from "./sprite-document.ts";
export {
  ITEM_ALLOWED_CHARACTER_SLOTS,
  ITEM_CAPABILITIES,
  ITEM_EQUIP_BONUSES,
  ITEM_EQUIP_SLOTS,
  ITEM_FLAG_FIELDS,
  ITEM_TEXT_FIELDS,
  INT16_MAX,
  INT16_MIN,
  INT32_MAX,
  INT32_MIN,
  clearingLastItemCharacter,
  itemCapability,
  itemCapabilityEnabled,
  itemCapabilitySummary,
  itemEligibilityIssue,
  itemIsBoardNpc,
  itemNumberRange,
  itemNumbersAreWide,
  type ItemAuthoringFields as ItemAuthoringFieldSet,
  type ItemCapability,
  type ItemCapabilityId,
  type ItemFlagField,
  type ItemPriceField,
  type ItemTextField,
  type ItemUseContext,
  type ItemUseEffectField,
} from "./item-authoring.ts";
export {
  CHARACTER_BATTLE_STANCES,
  ENEMY_BATTLE_STANCES,
  SPRITE_DIRECTION_CODES,
  SPRITE_DIRECTIONS,
  defaultSpriteStance,
  planSpriteWalkAssignment,
  spriteAnimationSource,
  spriteBasesSupported,
  spriteBattleSupported,
  spriteCustomSupported,
  spriteIdleSupported,
  spriteStanceEntry,
  spriteStanceGroup,
  spriteStanceGroups,
  spriteTimingSupported,
  spriteWalkSupported,
  type SpriteAnimationSource,
  type SpriteAnimationSourceKind,
  type SpriteAppearanceKind,
  type SpriteAssignmentPlan,
  type SpriteAssignmentRow,
  type SpriteDirection,
  type SpriteStanceEntry,
  type SpriteStanceFields,
  type SpriteStanceGroup,
  type SpriteStanceGroupId,
} from "./sprite-appearance.ts";
export {
  SPRITE_APPEARANCE_COMMANDS,
  SPRITE_POINT_COMMANDS,
  SPRITE_STANCE_COMMANDS,
  type SpriteAppearanceCommandContext,
  type SpritePointCommandContext,
  type SpriteStanceCommandContext,
} from "./sprite-appearance-commands.ts";
export {
  ANIMATION_FRAME_LIMIT,
  animationCodec,
  createAnimationDocument,
  createNewAnimationDocument,
  newAnimationBytes,
  openAnimationDocument,
  type AnimationCommand,
  type AnimationDocument,
  type AnimationDocumentFields,
  type AnimationDocumentSnapshot,
  type AnimationOpenResult,
} from "./animation-document.ts";
export {
  createNativeClipDocument,
  nativeClipCodec,
  openNativeClipDocument,
  type NativeClipCommand,
  type NativeClipDocument,
  type NativeClipModel,
  type NativeClipOpenResult,
  type NativeClipSnapshot,
} from "./native-clip-document.ts";
export {
  artworkSourceCodec,
  createArtworkSourceDocument,
  isArtworkSourceManifestCommand,
  openArtworkSourceDocument,
  type ArtworkSourceCommand,
  type ArtworkSourceDocument,
  type ArtworkSourceModel,
  type ArtworkSourceOpenResult,
  type ArtworkSourceSnapshot,
} from "./artwork-source-document.ts";
export type {
  ArtworkPixelAuthoring,
  ArtworkPixelBasis,
  ArtworkPixelEffect,
  ArtworkPixelEffectHandle,
  ArtworkPixelEffectPreviewResult,
  ArtworkPixelFs,
  ArtworkPixelOperation,
  ArtworkPixelPreviewResult,
  ArtworkPixelRect,
  ArtworkPixelResult,
  ArtworkPixelScope,
  ArtworkPixelTarget,
  CreateArtworkPixelAuthoring,
  CreateArtworkPixelAuthoringOptions,
} from "./artwork-source-pixel-types.ts";
export { createArtworkPixelAuthoring } from "./artwork-source-pixel-authoring.ts";
export {
  previewArtworkSource,
  previewManagedArtworkSample,
  prepareManagedArtworkSource,
  type PrepareManagedArtworkSourceOptions,
  type PreparedManagedArtworkSourceResult,
  type ArtworkSourceInput,
  type ArtworkSourceFramesResult,
  type ArtworkSourceRegionResult,
  type ArtworkSourcePreviewOptions,
  type ArtworkSourcePreviewResult,
  type ManagedArtworkSample,
  type ManagedArtworkSamplePreviewOptions,
  type ManagedArtworkSamplePreviewResult,
} from "./artwork-source-preview.ts";
export {
  createNativeSkinDocument,
  nativeSkinCodec,
  openNativeSkinDocument,
  type NativeSkinCommand,
  type NativeSkinDocument,
  type NativeSkinModel,
  type NativeSkinOpenResult,
  type NativeSkinSnapshot,
} from "./skin-document.ts";
export {
  createNativeGeometryDocument,
  nativeGeometryCodecs,
  openNativeGeometryDocument,
  type NativeGeometryCodec,
  type NativeGeometryCommand,
  type NativeGeometryDocument,
  type NativeGeometryKind,
  type NativeGeometryModel,
  type NativeGeometryOpenResult,
  type NativeGeometrySnapshot,
  type NativeGeometrySource,
} from "./native-geometry-document.ts";
export {
  colourOfShade,
  createTileBitmapDocument,
  lightnessOfShade,
  openTileBitmapDocument,
  shadeOfColour,
  shadeWithLightness,
  tileBitmapCellAt,
  tileBitmapCodec,
  TILE_BITMAP_MAX_TILES,
  TILE_BITMAP_MIN_TILES,
  TILE_SHADE_MAX,
  TILE_SHADE_MIN,
  type SetBitmapCellCommand,
  type SetBitmapShadeCommand,
  type SetBitmapSizeCommand,
  type TileBitmapCommand,
  type TileBitmapDocument,
  type TileBitmapDocumentFields,
  type TileBitmapDocumentSnapshot,
  type TileBitmapOpenResult,
  type TileShade,
} from "./tile-bitmap-document.ts";
export { previewTileBitmap, type TileBitmapPicture } from "./tile-bitmap-preview.ts";
export {
  createTileAnimationDocument, newTileAnimationBytes, openTileAnimationDocument, tileAnimationCodec, TILE_ANIMATION_FRAME_LIMIT,
  type TileAnimationCommand, type TileAnimationDocument, type TileAnimationDocumentFields, type TileAnimationDocumentSnapshot,
} from "./tile-animation-document.ts";
export { previewTileAnimation } from "./tile-animation-preview.ts";
export { createTileAnimationFile, suggestTileAnimationPath, tileAnimationDestinationProblem, type CreateTileAnimationResult } from "./tile-animation-support.ts";
export { TILE_ANIMATION_COMMANDS, type TileAnimationCommandContext } from "./tile-animation-commands.ts";
export { createTileSourcePreviewer, type TilePreviewPixels, type TileSourcePreview, type TileSourcePreviewResult } from "./tile-source-preview.ts";
export { asAnimationDocument, asBoardDocument, asMainDocument, asNativeClipDocument, asProgramDocument, asTileAnimationDocument,
  asTileBitmapDocument, DOCUMENT_KINDS, extensionOf, kindById, kindForPath, type AnyCommand, type AnyDocument, type DocumentKind, type StorageClass } from "./kinds.ts";
export { asTerrainSceneDocument } from "./kinds.ts";
export { asNativeGeometryDocument } from "./kinds.ts";
export { asBattleBackgroundDocument } from "./kinds.ts";
export {
  BATTLE_BACKGROUND_TEXT_FIELDS,
  battleBackgroundCodec,
  createBattleBackgroundDocument,
  openBattleBackgroundDocument,
  type BattleBackgroundCommand,
  type BattleBackgroundDocument,
  type BattleBackgroundDocumentFields,
  type BattleBackgroundDocumentSnapshot,
  type BattleBackgroundFieldCommand,
  type BattleBackgroundOpenResult,
  type BattleBackgroundTextField,
} from "./battle-background-document.ts";
export { asSpecialMoveDocument, asStatusEffectDocument } from "./kinds.ts";
export {
  createSpecialMoveDocument,
  openSpecialMoveDocument,
  SPECIAL_MOVE_AMOUNT_FIELDS,
  SPECIAL_MOVE_TEXT_FIELDS,
  specialMoveCodec,
  type SpecialMoveAmountField,
  type SpecialMoveCommand,
  type SpecialMoveDocument,
  type SpecialMoveDocumentFields,
  type SpecialMoveDocumentSnapshot,
  type SpecialMoveOpenResult,
  type SpecialMoveTextField,
  type SpecialMoveUseContext,
} from "./special-move-document.ts";
export {
  createStatusEffectDocument,
  openStatusEffectDocument,
  STATUS_EFFECT_FLAG_FIELDS,
  STATUS_EFFECT_NUMBER_FIELDS,
  STATUS_EFFECT_TEXT_FIELDS,
  statusEffectCodec,
  type StatusEffectCommand,
  type StatusEffectDocument,
  type StatusEffectDocumentFields,
  type StatusEffectDocumentSnapshot,
  type StatusEffectFlagField,
  type StatusEffectNumberField,
  type StatusEffectOpenResult,
  type StatusEffectTextField,
} from "./status-effect-document.ts";
export { withHeldText, type HeldFields, type HeldModel, type HeldText, type HoldFieldTextCommand } from "./held-text.ts";
export { describeLinkedStatusEffect, linkedFileCandidates, linkReferenceProblem, type LinkedStatusEffect, type LinkLookup } from "./battle-data-links.ts";
export { asFontDocument } from "./kinds.ts";
export {
  createFontDocument,
  FONT_GLYPH_SIDE,
  FONT_SLOTS,
  fontCharacterOf,
  fontCodec,
  fontGlyphRows,
  fontPixelOf,
  fontLinePixels,
  fontRowsAfter,
  fontRowsWithPixel,
  fontSlotName,
  inkedGlyphCount,
  newFontBytes,
  openFontDocument,
  type FontCommand,
  type FontDocument,
  type ClearFontGlyphCommand,
  type FontDocumentFields,
  type FontPixelChange,
  type SetFontPixelsCommand,
  type FontDocumentSnapshot,
  type FontOpenResult,
} from "./font-document.ts";
export {
  FONT_PREVIEW_BACKGROUND,
  FONT_PREVIEW_INK,
  FONT_PREVIEW_MAX_SIDE,
  FONT_PREVIEW_MAX_SIZE,
  FONT_PREVIEW_MAX_TEXT,
  FONT_PREVIEW_MIN_SIZE,
  FONT_PREVIEW_SAMPLE,
  fontPreviewProblem,
  previewFontText,
  type FontPicture,
  type FontPreviewOptions,
} from "./font-preview.ts";
export { createFontFile, fontDestinationProblem, fontFileName, suggestFontPath, type CreateFontResult, type NewFontStorage } from "./font-support.ts";
export type { AssetPack, GeometryPoint, GeometrySolid, GeometryUnder, NativeTile, NativeTileSample, OwnerGeometry } from "@tk-reawakened/native-data";
export type { Scene, SceneTerrainCellTile } from "@tk-reawakened/native-data";
export { setSceneTerrain, readScene, setScenePackPlacements } from "@tk-reawakened/native-data";
export { applyNativeRegionBrushStamp, type NativeRegionBrushStamp, type TerrainSceneCommand, type TerrainSceneDocument } from "./terrain-scene-document.ts";
export { applyTerrainSceneEdit } from "./terrain-scene-document.ts";
export {
  copyScenePackPlacement, findTerrainScenePack, moveScenePackPlacement,
  nextScenePackPlacementId, placeScenePackAsset, placementPointForCell, removeScenePackPlacement,
  scenePackPlacementMissing, type TerrainScenePack, type TerrainScenePackAsset,
} from "./scene-pack-placements.ts";
export { inspectTerrainRoles, type TerrainRoleReport } from "./terrain-matcher.ts";
export { loadTerrainSceneProjectInventory, prepareTerrainSceneProject, previewTerrainSceneProject, terrainSceneAssets, terrainSceneTilesets, type TerrainSceneAssetsData, type TerrainSceneProjectInventory, type TerrainSceneTileset, writePreparedTerrainSceneProject } from "./terrain-scene-project.ts";
export { buildTerrainSceneLaunch } from "./terrain-scene-launch.ts";
export { createWorkspaceSceneInputCheck, type SceneInputStateCheck } from "./scene-input-state.ts";
export { createSceneBuildOwnership, createSceneBuildOwnershipStorage, createSceneBuildOwnershipReader, verifySceneBuildFreshness, type SceneBuildCheck, type SceneBuildConflictKind, type SceneBuildProvenance, type SceneBuildOwnershipReader } from "./scene-build-ownership.ts";
export { registerTerrainSceneConflictReview } from "./terrain-scene-save.ts";
export { reviewTerrainSceneConflicts, terrainSceneBoardPath, type TerrainSceneConflictDialogs, type TerrainSceneConflictChoice, type TerrainSceneRecoveryReview } from "./terrain-scene-conflicts.ts";
export { encodeScenePng } from "./scene-png.ts";
export {
  colourKeyRgba,
  colourKeyText,
  decodeImageView,
  fitZoom,
  formatFileSize,
  frameDelayTicks,
  frameIndexAtTick,
  imageViewName,
  IMAGE_FRAME_TICK_MS,
  IMAGE_ZOOM_LEVELS,
  isViewableImagePath,
  nextZoom,
  parseColourKey,
  stepFrame,
  thumbnailPixels,
  type ColourKey,
  type ImageView,
  type ImageViewFrame,
  type ThumbnailPixels,
} from "./image-view.ts";
export {
  createProgramDocument,
  openProgramDocument,
  programCodec,
  type EditTextCommand,
  type LineEnding,
  type ProgramCommand,
  type ProgramDocument,
  type ProgramDocumentFields,
  type ProgramDocumentSnapshot,
  type ProgramModel,
  type ProgramOpenResult,
  type TextEdit,
} from "./program-document.ts";
export {
  projectVisualProgram,
  addShowMessage,
  addVisualTemplate,
  editShowMessage,
  editVisualEvent,
  editVisualCondition,
  deleteVisualEvent,
  moveVisualEvent,
  nudgeVisualEvent,
  reorderVisualEvent,
  applyVisualEventAction,
  VISUAL_EVENT_TEMPLATES,
  placedVisualEvents,
  visualEventActionLabel,
  DEFAULT_VISUAL_FONT_SIZE,
  VISUAL_PREVIEW_SCREEN,
  type PlacedVisualEvent,
  type VisualEventAsset,
  type VisualEventPlacement,
  type ShowMessageCard,
  type VisualEventCard,
  type VisualConditionCard,
  type VisualEventAction,
  type VisualEventTemplate,
  type VisualEventField,
  type VisualEventFieldType,
  type VisualEventValue,
  type EditableVisualEvent,
  type OpaqueProgramRegion,
  type VisualProgramRegion,
  type VisualProgramProjection,
  type VisualEventEditResult,
} from "./visual-events.ts";
export {
  commandInsertion,
  commandReference,
  createProgramFile,
  DEFAULT_HEADER_TEMPLATE,
  expandHeaderTemplate,
  filterCommandReference,
  insertCommandEdit,
  insertHeaderCommand,
  MAX_HEADER_TEMPLATE_LENGTH,
  programFileName,
  programPathIn,
  suggestProgramPath,
  type CommandInsertion,
  type CommandReferenceEntry,
  type CreateProgramResult,
  type NewProgramStorage,
} from "./program-support.ts";
export {
  createDocumentHistoryStore,
  createMemoryHistoryStorage,
  HISTORY_FOLDER,
  HistoryError,
  runCheckpointedOperation,
  sha256Hex,
  type Coverage,
  type DocumentHistoryEntry,
  type DocumentHistoryOptions,
  type DocumentHistoryStore,
  type FileRestoreReport,
  type FileRestoreResult,
  type GroupRestoreReport,
  type HistoryLocation,
  type HistoryPolicy,
  type HistoryPreview,
  type HistoryProblem,
  type HistoryReason,
  type HistoryRestorer,
  type HistoryUsage,
  type OperationWrite,
  type RecordOutcome,
  type ThinningCandidate,
  type UncoveredFile,
} from "./document-history.ts";
export { createCheckpointGroups, type CheckpointEntry, type CheckpointEnvironment, type CheckpointFile, type CheckpointGroup, type CheckpointGroups, type CheckpointProblem, type CheckpointTarget, type CurationCheckpointTarget, type CurationPrepareResult, type CheckpointUncovered } from "./checkpoint-groups.ts";
export { DEFAULT_HISTORY_POLICY, HISTORY_DEFAULTS, HISTORY_SETTING_IDS, historyPolicyFrom } from "./history-policy.ts";
export { createProjectWizardHistory, createWizardHistory, type WizardHistory } from "./wizard-history.ts";
export {
  MAX_WORKFLOW_PROGRAMS,
  MIGRATED_FOLDER,
  SCRIPT_TRANSFORM_IDS,
  SCRIPT_TRANSFORM_INFO,
  createScriptReview,
  listWorkflowPrograms,
  migratedPath,
  planScriptWorkflow,
  readScriptTransformAnswer,
  scriptProviderOver,
  type OpenScriptProgram,
  type PlanControl,
  type PlanProgress,
  type ScriptApplyFailure,
  type ScriptFileState,
  type ScriptReviewSpot,
  type ScriptReviewPhase,
  type ScriptReviewSession,
  type ScriptReviewSnapshot,
  type ScriptTransformAnswer,
  type ScriptTransformId,
  type ScriptTransformProvider,
  type ScriptTransformQuestion,
  type ScriptTransformStep,
  type ScriptUnsupportedFragment,
  type ScriptWorkflowEntry,
  type ScriptWorkflowEnvironment,
  type ScriptWorkflowFileSystem,
  type ScriptWorkflowOutcome,
  type ScriptWorkflowPlan,
  type ScriptWorkflowScope,
} from "./script-workflow.ts";
export { acceptIgnoreOffer, diffLines, ignoreOffer, keepBeforeDelete, openHistoryPreview, textOf, type HistoryPreviewOpen, type IgnoreOffer, type LineChange } from "./history-support.ts";
export type { DocumentHistorySink, SaveOptions, VersionRestoreCommand } from "./binary-document.ts";
export { createDocumentIdentity, type DocumentIdentity } from "./identity.ts";
export {
  applyMainSettings,
  changedSettings,
  DEBUG_DRAWING_BITS,
  DEFAULT_CURSOR,
  ENEMY_SLOTS,
  EXT_KEY_SLOTS,
  KNOWN_PACKAGES,
  keyOfScanCode,
  MAIN_SETTING_KEYS,
  MAIN_SETTINGS,
  mainSettingsNotes,
  mainSettingsOf,
  MOVEMENT_DIRECTION_LABELS,
  pluginSources,
  scanCodeOfKey,
  SETTINGS_CATEGORIES,
  settingsErrors,
  settingStored,
  settingsWarnings,
  type MainSettingKey,
  type MainSettings,
  type MainSettingsChanges,
  type PluginSource,
  type SettingInfo,
  type SettingIssue,
  type SettingsCategory,
  type SettingsNote,
} from "./game-settings.ts";
export {
  createMainDocument,
  markRecoveredDocumentDirty,
  openMainDocument,
  type ApplyResult,
  type ApplyOptions,
  type ApplySettingsCommand,
  type ConflictChoice,
  type ConflictResult,
  type DocumentStorage,
  type EditRecord,
  type ExternalChange,
  type ExternalCheck,
  type HistoryResult,
  mainCodec,
  type MainCommand,
  type MainDocumentFields,
  type MainDocument,
  type MainDocumentSnapshot,
  type OpenError,
  type OpenResult,
  type ReadOnlyReason,
  type Rejection,
  type RevertFailure,
  type RevertResult,
  type SaveFailure,
  type SaveResult,
  type SetGameTitleCommand,
} from "./main-document.ts";
export { createEditTracker, createPendingEdits, type EditTracker, type PendingEditWork, type PendingEdits, type SettleFailureKind, type SettleOutcome } from "./pending-edits.ts";
export {
  createDocumentWorkspace,
  resolveDocumentPath,
  sameRevision,
  type CloseResult,
  type CurationPendingState,
  type DocumentViewLease,
  type DocumentWorkspace,
  type PathResolution,
  type RevertOutcome,
  type SaveAllEntry,
  type SaveAsFailure,
  type SaveAsOutcome,
  type WorkspaceOpenError,
  type WorkspaceOpenResult,
  type WorkspaceOptions,
} from "./workspace.ts";
export {
  createAssetPicker,
  type AssetPicker,
  type AssetPickerOptions,
  type AssetPickerSnapshot,
  type PickOutcome,
} from "./asset-picker.ts";
export { audioContentOf, matchesAssetContent, type AssetContent, type AudioContent } from "./audio-content.ts";
export {
  copyIntoReservedFolder,
  linkFor,
  listCandidates,
  projectLayoutForDocumentPath,
  projectLayoutOfMain,
  projectLayoutOfMainFromBytes,
  declaredProjectLayoutOfMainFromBytes,
  projectLayoutOwnerForDocumentPath,
  referencePath,
  resolveReservedFolderPath,
  reservedFolder,
  unusableName,
  type AssetCandidate,
  type CopyInResult,
  type LinkOutcome,
  type ListFailure,
  type ProjectLayout,
  type ProjectLayoutOwner,
} from "./reserved-folders.ts";
export {
  createProjectTree,
  listGame,
  type GameGroup,
  type ProjectTree,
  type ProjectTreeOptions,
  type TreeOpenResult,
  type TreeOperationResult,
  type TreeRow,
  type TreeSnapshot,
} from "./project-tree.ts";
export { createVisits, type ReturnResult, type VisitEntry, type VisitResult, type VisitSnapshot, type Visits } from "./visits.ts";
export {
  createLayoutModel,
  DEFAULT_WORKBENCH_PANELS,
  PANEL_SIZE_STEP,
  type DockSide,
  type LayoutModel,
  type PanelDefinition,
  type PanelState,
  type SavedLayout,
} from "./layout.ts";
export {
  COMMAND_CATEGORIES,
  createCommandRegistry,
  createWorkbenchCommands,
  type CommandCategory,
  type CommandPaletteFileEntry,
  type CommandRegistry,
  type WorkbenchCommand,
  type WorkbenchCommandSourceOptions,
} from "./commands.ts";
export {
  bindCommands,
  defineCommands,
  isCommandSet,
  matchesKeys,
  parseKeys,
  type CommandDefinition,
  type CommandSet,
  type KeyChord,
  type KeyPress,
} from "./command-definitions.ts";
export { HISTORY_COMMANDS, type HistoryCommandContext } from "./history-commands.ts";
export {
  CHARACTER_SECTIONS,
  CHARACTER_WORKSPACE_COMMANDS,
  DEFAULT_CHARACTER_SECTION,
  type CharacterSection,
  type CharacterWorkspaceCommandContext,
} from "./character-workspace-commands.ts";
export {
  ITEM_REFERENCE_FOLDERS,
  ITEM_SECTIONS,
  ITEM_WORKSPACE_COMMANDS,
  defaultItemSection,
  type ItemReferenceField,
  type ItemSection,
  type ItemWorkspaceCommandContext,
} from "./item-workspace-commands.ts";
export {
  CHARACTER_PROGRESSION_PREVIEW_LEVELS,
  CHARACTER_PROGRESSION_PREVIEW_MAX_STARTING_LEVEL,
  projectCharacterProgression,
  type CharacterProgressionField,
  type CharacterProgressionPolicy,
  type CharacterProgressionProjection,
  type CharacterProgressionRow,
} from "./character-progression.ts";
export {
  CHARACTER_MOVE_FIRST_SLOT,
  CHARACTER_MOVE_INTEGER_MAX,
  CHARACTER_MOVE_INTEGER_MIN,
  CHARACTER_MOVE_LAST_SLOT,
  CHARACTER_MOVE_NUMBER_MESSAGE,
  CHARACTER_MOVE_STORED_SLOTS,
  CHARACTER_MOVE_TEXT_MESSAGE,
  characterMoveAvailability,
  characterMoveFieldProblem,
  characterMoveFileName,
  configuredCharacterMoves,
  parseCharacterMoveNumber,
  type CharacterMoveAvailability,
  type CharacterMoveCondition,
  type CharacterMoveField,
  type CharacterMoveNumberField,
  type CharacterMoveRow,
  type CharacterMoveTextField,
  type CharacterMovesFields,
} from "./character-moves.ts";
export {
  CHARACTER_ACCESSORY_SLOT_COUNT,
  CHARACTER_BODY_SLOT_LABELS,
  characterAccessorySlots,
  characterBodySlots,
  characterEquipmentSummary,
  type CharacterAccessorySlotEntry,
  type CharacterBodySlotEntry,
  type CharacterEquipmentFields,
} from "./character-equipment.ts";
export {
  CHARACTER_AUTHORING_COMMANDS,
  type CharacterAuthoringCommandContext,
} from "./character-authoring-commands.ts";
export {
  CHARACTER_MOVE_COMMANDS,
  type CharacterMoveCommandContext,
} from "./character-move-commands.ts";
export {
  FILES_COMMANDS,
  PACKAGE_COMMANDS,
  PROJECT_COMMANDS,
  PROJECT_OPEN_COMMANDS,
  STORED_PROJECT_COMMANDS,
  type FilesCommandContext,
  type FilesSelection,
  type PackageCommandContext,
  type ProjectCommandContext,
  type ProjectOpenCommandContext,
  type StoredProjectCommandContext,
} from "./project-commands.ts";
export { PAGE_COMMANDS, type PageCommandContext } from "./page-commands.ts";
export { IMAGE_VIEWER_COMMANDS, type ImageViewerCommandContext } from "./image-view-commands.ts";
export {
  importProjectArchive,
  prepareProjectArchive,
  type ImportProjectArchiveOptions,
  type PrepareProjectArchiveOptions,
  type ProjectArchiveOutcome,
  type ProjectImportOutcome,
} from "./project-archive.ts";
export { createTabs, type TabsSnapshot, type TabState, type TabView, type Tabs } from "./tabs.ts";
export {
  prepareGamePackage,
  type PackageArtifact,
  type PackageExportOutcome,
  type PrepareGamePackageOptions,
  type PreparedGamePackage,
} from "./package-export.ts";
export { packageDescriptorFor, type PackageDescriptorOutcome } from "./package-export-write.ts";
export { prepareGameSetup, type GameSetupOutcome, type PreparedGameSetup } from "./game-setup.ts";
export { ASSET_FOLDERS, type AssetKind } from "@tk-reawakened/core";
export { boardStartUnit, createLauncher, type Launcher, type LauncherOptions, type LaunchOutcome, type LaunchRefusal } from "./launcher.ts";
export {
  createPreferences,
  PREFERENCE_CATALOGUE,
  DEFAULT_PROGRAM_PREFERENCES,
  DEFAULT_EDITOR_PREFERENCES,
  editorPreferencesFrom,
  readEditorPreferences,
  preferenceById,
  programPreferencesFrom,
  validatePreference,
  vscodeContributions,
  type EditorPreferences,
  type PreferenceEntry,
  type PreferenceProblem,
  type PreferenceResult,
  type PreferenceRow,
  type PreferenceSource,
  type PreferenceType,
  type PreferenceValidation,
  type Preferences,
  type PreferencesOptions,
  type PreferencesSnapshot,
  type ProgramPreferences,
  type VscodeConfiguration,
} from "./preferences.ts";
export * from "./checkpoint-groups.ts";
export type { SettleReason } from "./pending-edits.ts";
export * from "./animation-authoring.ts";

export type { AnimationFrame } from "./animation-document.ts";
export {
  LAUNCH_SETUPS_PATH,
  LAUNCH_SETUPS_VERSION,
  deleteLaunchSetup,
  launchOfSetup,
  readLaunchSetups,
  saveLaunchSetup,
  type BoardSetup,
  type GameSetup,
  type LaunchSetup,
  type LaunchSetupEntry,
  type LaunchSetupsRead,
  type LaunchSetupsWrite,
  type ProgramSetup,
  type SavedFixture,
} from "./launch-setups.ts";
export * from "./board-lights.ts";
export * from "./board-shade-tools.ts";
export * from "./board-clipboard.ts";
export { foldPath } from "@tk-reawakened/core";
export type { AssetRoot } from "@tk-reawakened/core";
export {
  prepareNativeRegionBrush,
  type NativeRegionBrush, type NativeRegionBrushCell, type NativeRegionBrushEvidence,
  type NativeRegionBrushPreparation, type PrepareNativeRegionBrushOptions,
} from "./native-region-brush.ts";
export { createNativeRegionBrush, planNativeRegionBrushLayout, revalidateNativeRegionBrushCreation, type NativeRegionBrushCreation, type NativeRegionBrushCreationOptions } from "./native-region-brush-create.ts";
export type {
  CurationPaneId, CurationAssetKind, CurationCandidate, CurationTilePicture, CurationTileRow,
  CurationPane, CurationInsertionPreview, CurationUse, CurationReviewFile, CurationReview, CurationReceipt,
  CurationRecoveryEntry, CurationSnapshot, CurationOperation, CurationRequest, TilesetCurationPort,
} from "./tileset-curation-port.ts";
export type { CurationExternalDocument, TilesetCurationSessionOptions } from "./tileset-curation-project.ts";
export { createTilesetCurationSession } from "./tileset-curation.ts";
export { createRecoveryPreviewProtocol } from "./recovery-preview-protocol.ts";
export { readTileset as readLegacyTileset } from "@tk-reawakened/core";
