import { err, ok, utf8Decode, utf8Encode, type Result } from "@tk-reawakened/core";
import { formatSceneProblems, readScene, SCENE_NAMED_LISTS, setScenePackPlacements, setScenePresentation, setSceneTerrain, setSceneTileOverrides, type Presentation, type Scene, type SceneEditResult, type ScenePlacedPack, type ScenePresentationTarget } from "@tk-reawakened/native-data";
import { createBinaryDocument, openBinaryDocument, type DocumentCodec, type DocumentSnapshot, type DocumentStorage, type EditorDocument } from "./binary-document.ts";
import type { DocumentIdentity } from "./identity.ts";

/** The authored fields the native scene view owns; everything else in the file is carried as written. */
export type TerrainSceneEdit = Pick<Scene, "terrainRegions" | "tileOverrides">;

export type TerrainSceneEditCommand = {
  readonly type: "edit-scene-terrain";
  readonly terrain: TerrainSceneEdit;
  /** The whole `placedPacks` list; absent when the host has no pack placements to write. */
  readonly placements?: readonly ScenePlacedPack[];
};
export type NativeRegionBrushStamp = {
  readonly type: "stamp-native-region-brush";
  readonly floor: string;
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
  readonly cells: readonly { readonly x: number; readonly y: number; readonly tilePath: string }[];
};
/** A friendly name and description for the scene (`target: null`) or one element; `null` clears both. */
export type ScenePresentationCommand = {
  readonly type: "edit-scene-presentation";
  readonly target: ScenePresentationTarget;
  readonly presentation: Presentation | null;
};
export type TerrainSceneCommand = TerrainSceneEditCommand | NativeRegionBrushStamp | ScenePresentationCommand;
type TerrainFields = { readonly text: string; readonly scene: Scene };
export type TerrainSceneDocument = EditorDocument<DocumentSnapshot<TerrainSceneCommand> & TerrainFields, TerrainSceneCommand>;
const section = "docs/spec/formats/native-scene.md#resolving-painted-terrain";

/** The text after one view edit: terrain first, then the placement list, each a splice on the last result. */
export function applyTerrainSceneEdit(text: string, command: Pick<TerrainSceneEditCommand, "terrain" | "placements">): SceneEditResult {
  const terrain = setSceneTerrain(text, command.terrain);
  if (!terrain.ok || command.placements === undefined) return terrain;
  return setScenePackPlacements(terrain.text, command.placements);
}

/** Apply one native brush as a single all-or-nothing scene edit; absent cells leave the board untouched. */
export function applyNativeRegionBrushStamp(text: string, command: NativeRegionBrushStamp): SceneEditResult {
  const read = readScene(text);
  if (!read.ok) return read;
  const { scene } = read;
  const refuse = (message: string): SceneEditResult => ({ ok: false, problems: [{ kind: "edit", path: "tileOverrides", message, line: null }] });
  if (scene.projection !== "2d") return refuse("Native region brushes can only be stamped onto a 2D scene.");
  if (!scene.floors.some((floor) => floor.id === command.floor)) return refuse(`Floor ${command.floor} does not exist in this scene.`);
  if (![command.x, command.y, command.width, command.height].every(Number.isSafeInteger) || command.x < 0 || command.y < 0 || command.width < 1 || command.height < 1 || command.x + command.width > scene.size.width || command.y + command.height > scene.size.height) return refuse("The complete brush footprint must fit within the scene bounds.");
  if (!Array.isArray(command.cells) || command.cells.length === 0) return refuse("A native brush stamp needs at least one allocated cell.");
  const seen = new Set<string>();
  for (const cell of command.cells) {
    if (typeof cell !== "object" || cell === null || !Number.isSafeInteger(cell.x) || !Number.isSafeInteger(cell.y) || cell.x < 0 || cell.y < 0 || cell.x >= command.width || cell.y >= command.height || typeof cell.tilePath !== "string" || !/\.tkrtle$/i.test(cell.tilePath)) return refuse("A brush cell has invalid local geometry or a non-native tile reference.");
    const key = `${cell.x},${cell.y}`;
    if (seen.has(key)) return refuse(`Brush cell ${key} is allocated more than once.`);
    seen.add(key);
  }
  return setSceneTileOverrides(text, command.floor, command.cells.map((cell) => ({
    cell: [command.x + cell.x, command.y + cell.y],
    tilePath: cell.tilePath,
  })));
}

function isStampCommand(value: Record<string, unknown>): value is NativeRegionBrushStamp {
  return value.type === "stamp-native-region-brush"
    && typeof value.floor === "string" && Number.isSafeInteger(value.x) && Number.isSafeInteger(value.y)
    && Number.isSafeInteger(value.width) && Number.isSafeInteger(value.height)
    && Array.isArray(value.cells) && value.cells.every((cell) => typeof cell === "object" && cell !== null
      && Number.isSafeInteger((cell as Record<string, unknown>).x) && Number.isSafeInteger((cell as Record<string, unknown>).y)
      && typeof (cell as Record<string, unknown>).tilePath === "string");
}

const isOptionalText = (value: unknown): boolean => value === undefined || typeof value === "string";

function isPresentationCommand(value: Record<string, unknown>): value is ScenePresentationCommand {
  if (value.type !== "edit-scene-presentation") return false;
  const target = value.target as Record<string, unknown> | null | undefined;
  const text = value.presentation as Record<string, unknown> | null | undefined;
  return (target === null || (typeof target === "object" && typeof target.list === "string" && SCENE_NAMED_LISTS.some(([list]) => list === target.list) && Number.isSafeInteger(target.index)))
    && (text === null || (typeof text === "object" && isOptionalText(text.friendlyName) && isOptionalText(text.description)));
}

function applyCommand(text: string, command: TerrainSceneCommand): SceneEditResult {
  switch (command.type) {
    case "stamp-native-region-brush": return applyNativeRegionBrushStamp(text, command);
    case "edit-scene-presentation": return setScenePresentation(text, command.target, command.presentation);
    case "edit-scene-terrain": return applyTerrainSceneEdit(text, command);
  }
}

function decode(bytes: Uint8Array): Result<TerrainFields> {
  try {
    const text = utf8Decode(bytes);
    const read = readScene(text);
    return read.ok ? ok({ scene: read.scene, text }) : err({ offset: 0, section, message: formatSceneProblems(read.problems) });
  } catch (error) {
    return err({ offset: 0, section, message: String(error) });
  }
}

export const terrainSceneCodec: DocumentCodec<TerrainFields, TerrainSceneCommand, TerrainFields> = {
  kind: "terrain-scene",
  read: decode,
  write: (model) => ok(utf8Encode(model.text)),
  readOnlyReason: () => null,
  isCommand: (value): value is TerrainSceneCommand => typeof value === "object" && value !== null && !Array.isArray(value)
    && ("type" in value) && (isStampCommand(value as Record<string, unknown>) || isPresentationCommand(value as Record<string, unknown>) || (
      value.type === "edit-scene-terrain" && "terrain" in value && typeof value.terrain === "object" && value.terrain !== null
      && (!("placements" in value) || (Array.isArray(value.placements) && value.placements.every((entry) => typeof entry === "object" && entry !== null)))
    )),
  captureStandalone: (command) => command.type === "stamp-native-region-brush"
    ? { ...command, cells: command.cells.map((cell) => ({ ...cell })) }
    : null,
  apply(model, command) {
    const result = applyCommand(model.text, command);
    if (!result.ok || result.text === model.text) return model;
    const read = readScene(result.text);
    return read.ok ? { scene: read.scene, text: result.text } : model;
  },
  refuse(next, _command, previous) {
    return next === previous ? { reason: "invalid", message: "Scene edit could not be applied without changing unsupported source text, or changed nothing." } : null;
  },
  label: () => "Edit scene",
  summary: ({ scene }) => `Terrain scene: ${scene.size.width} × ${scene.size.height}`,
  fields: (model) => model,
};

export function openTerrainSceneDocument(storage: DocumentStorage, identity: DocumentIdentity) {
  return openBinaryDocument(terrainSceneCodec, storage, identity);
}
export function createTerrainSceneDocument(storage: DocumentStorage, identity: DocumentIdentity, bytes: Uint8Array) {
  return createBinaryDocument(terrainSceneCodec, storage, identity, bytes);
}
