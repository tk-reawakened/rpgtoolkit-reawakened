export {
  checkDocuments,
  documentId,
  isDocumentPath,
  REPORT_CLASSES,
  validateConfig,
  type CheckConfig,
  type CheckReport,
  type DuplicateIdReport,
  type ExtensionContractMismatchReport,
  type FoldCollisionReport,
  type NativeArtReport,
  type NativeSceneReport,
  type PluginBlockReport,
  type ReportClass,
} from "./check.ts";
export {
  readDocument,
  type DocumentInput,
  type FieldValue,
  type ReadDocument,
  type StampKey,
  type StampProblemKind,
  type StampReport,
} from "./document.ts";
export {
  validatePluginData,
  type PluginBlockProblem,
  type PluginBlockProblemKind,
} from "./plugin-data.ts";
export { foldId } from "./fold.ts";
export { normalizePresentation, PRESENTATION_KEYS, type Presentation } from "./presentation.ts";
export {
  classifyExtension,
  extensionOf,
  lookupExtension,
  REGISTRY,
  validateRegistry,
  type Registry,
  type RegistryEntry,
} from "./registry.ts";
export { formatReport } from "./report.ts";
export { parseVersion, type VersionParse } from "./version.ts";
export {
  checkClip,
  CLIP_CONTRACT,
  CLIP_VERSION,
  formatClipPath,
  formatClipProblems,
  readClip,
  removeClipProperty,
  setClipProperty,
  writeClip,
  type Clip,
  type ClipColour,
  type ClipEditResult,
  type ClipEditValue,
  type ClipFrame,
  type ClipJson,
  type ClipPath,
  type ClipProblem,
  type ClipReadResult,
  type ClipWriteResult,
} from "./clip.ts";
export {
  readTileset, writeTileset, checkTileset, tilesetAssetPaths, tilesetCellBounds, tilesetCellReferences,
  TILESET_CONTRACT, TILESET_VERSION,
  type Tileset, type TilesetProblem, type TilesetReadResult, type TilesetWriteResult,
  type TilesetAssetPath, type TilesetCell, type TilesetCellReference, type TilesetCollision,
  type TilesetGrid, type TilesetIsoBlock, type TilesetIsoFace, type TilesetKitbashOp,
  type TilesetProjection, type TilesetRgb, type TilesetRole, type TilesetRule,
  type TilesetSlot, type TilesetSource, type TilesetSourceCell, type TilesetTerrain,
  type TilesetTileReference, type TilesetTransparent,
} from "./tileset.ts";
export { editTilesetSource, type TilesetCurationEdit, type TilesetEditProblem, type TilesetEditResult } from "./tileset-edit.ts";
export {
  TILE_CONTRACT, TILE_VERSION, checkTile, readTile, writeTile,
  type NativeTile, type NativeTileSample, type TileProblem, type TileReadResult, type TileWriteResult,
} from "./tile.ts";
export type { SceneTerrainRegion, SceneTileOverride, SceneTerrainReference, SceneTerrainCellTile } from "./scene-terrain.ts";
export {
  readAssetPack, writeAssetPack, checkAssetPack, setAssetPackProperty,
  ASSET_PACK_CONTRACT, ASSET_PACK_VERSION,
  type AssetPack, type AssetPackProblem, type AssetPackReadResult,
} from "./asset-pack.ts";
export { checkProjectArtAssets } from "./project-art-assets.ts";
export {
  setAssetPackGeometry, setTileGeometry,
  type GeometryEditResult, type GeometryPoint, type GeometryProblem, type GeometrySolid, type GeometryUnder, type OwnerGeometry,
} from "./native-asset-geometry.ts";
export {
  SCENE_CONTRACT, SCENE_VERSION, SCENE_VERSION_PRE2, SCENE_NAMED_LISTS, sceneRevision, scenePresentation, setScenePresentation, upgradeSceneText, freshSceneId,
  type SceneNamedList, type ScenePresentationTarget,
  readScene, writeScene, checkScene, setSceneProperty, setSceneTerrain, setSceneTileOverrides, sceneFindings,
  sceneNativeReferences, sceneCellCount, formatScenePath, formatSceneProblems,
  type Scene, type SceneProblem, type SceneReadResult, type SceneWriteResult,
  type SceneEditResult, type SceneEditValue, type ScenePath, type ScenePlacedPack, type SceneProjection,
} from "./scene.ts";
export { setScenePackPlacements } from "./scene-pack-placements.ts";
export {
  applyPlanToDocuments,
  planRename,
  validateRenameConfig,
  verifyPlan,
  type LineChange,
  type RefusalCode,
  type RenameConfig,
  type RenameEdit,
  type RenameMove,
  type RenamePair,
  type RenamePlan,
  type RenameRefusal,
  type RenameResult,
  type TerrainRename,
} from "./rename.ts";
export { applySplices, type Splice } from "./splice.ts";
export {
  readSkin,
  setSkinImage,
  SKIN_CONTRACT,
  SKIN_VERSION,
  type Skin,
  type SkinEditResult,
  type SkinImageField,
  type SkinProblem,
  type SkinReadResult,
} from "./skin.ts";
export {
  ARTWORK_SOURCE_CONTRACT, ARTWORK_SOURCE_VERSION, ARTWORK_SOURCE_VERSION_PRE2,
  readArtworkSource, readArtworkSourceWithMetrics, writeArtworkSource, setArtworkSourceProperty, setArtworkSourceRecipe, setArtworkSourceOverrides, setArtworkSourceRecipeAndOverrides, upgradeArtworkSourceToPre2, setArtworkSourceRegionRect, addArtworkSourceRegion, duplicateArtworkSourceFrame, growArtworkSourceCanvas, artworkSourceReferences,
  type ArtworkPath, type ArtworkProblem, type ArtworkSource, type ArtworkSourceMetrics, type ArtworkSourceReadResult, type ArtworkSourceReadWithMetricsResult, type ArtworkSourceWriteResult, type ArtworkSourceEditResult,
  type ArtworkLayer, type ArtworkRegion, type ArtworkFrame, type ArtworkCel, type ArtworkRegionRect,
  type ArtworkSample, type ArtworkRecipe, type ArtworkRecipeTransform, type ArtworkRecolour, type ArtworkPatch, type ArtworkLocalRecolour, type ArtworkOverride,
} from "./artwork-source.ts";
export { insertArtworkSourceLayer } from "./artwork-source-pixel-layer.ts";
