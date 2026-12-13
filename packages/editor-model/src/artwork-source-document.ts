import { err, ok, utf8Decode, utf8Encode, type Result } from "@tk-reawakened/core";
import { addArtworkSourceRegion, duplicateArtworkSourceFrame, growArtworkSourceCanvas, insertArtworkSourceLayer, readArtworkSource, setArtworkSourceOverrides, setArtworkSourceProperty, setArtworkSourceRecipe, setArtworkSourceRegionRect, upgradeArtworkSourceToPre2, type ArtworkOverride, type ArtworkRecipe, type ArtworkRegionRect, type ArtworkSource } from "@tk-reawakened/native-data";
import { createBinaryDocument, openBinaryDocument, type BinaryDocument, type BinaryHistoryPolicy, type BinaryHistoryRetention, type DocumentCodec, type DocumentStorage, type OpenResult as GenericOpenResult, type Rejection, type DocumentSnapshot } from "./binary-document.ts";
import type { DocumentIdentity } from "./identity.ts";
import { applyArtworkPixelCommand, initialArtworkPixelDocumentState, isCapturedArtworkPixelCommand, pixelCommandResources, type ArtworkPixelDocumentCommand, type ArtworkPixelDocumentState, type ArtworkPixelLayerInsertion } from "./artwork-source-pixel-model.ts";
import type { ArtworkPixelTarget } from "./artwork-source-pixel-types.ts";

const HISTORY_LIMITS = [64 * 1024 * 1024, 64 * 1024 * 1024, 4096, 65_536] as const;
type RegionRect = ArtworkRegionRect["rect"];
type CanvasSize = ArtworkSource["canvas"];
type ArtworkPixelHistoryCommand = { readonly type: "artwork-source-pixel-edit"; readonly target: ArtworkPixelTarget; readonly operation: string };
type ArtworkPixelLayerHistoryCommand = { readonly type: "artwork-source-pixel-layer"; readonly layerId: string };
export type ArtworkSourceHistoryCommand = ArtworkSourceCommand | ArtworkPixelHistoryCommand | ArtworkPixelLayerHistoryCommand;
type ArtworkSourcePixelCommand = ArtworkPixelDocumentCommand;
type ArtworkSourceInternalCommand = ArtworkSourceCommand | ArtworkSourcePixelCommand;
type ArtworkSourceFields = {
  readonly artwork: ArtworkSource;
  readonly sourceText: string;
  readonly editRevision: number;
  readonly pixelSaveBlocked: string | null;
};
export type ArtworkSourceCommand =
  | { readonly type: "set-artwork-source-property"; readonly collection: "layers" | "regions" | "frames"; readonly recordId: string; readonly property: string; readonly value: string | number | boolean }
  | { readonly type: "set-artwork-source-region-rect"; readonly frameId: string; readonly regionId: string; readonly previousRect: RegionRect; readonly rect: RegionRect }
  | { readonly type: "add-artwork-source-region"; readonly frameId: string; readonly regionId: string; readonly name: string; readonly rect: RegionRect }
  | { readonly type: "duplicate-artwork-source-frame"; readonly frameId: string; readonly duplicateId: string; readonly name: string }
  | { readonly type: "grow-artwork-source-canvas"; readonly previousCanvas: CanvasSize; readonly canvas: CanvasSize }
  | { readonly type: "set-artwork-source-recipe"; readonly frameId: string; readonly recipe: ArtworkRecipe | null }
  | { readonly type: "set-artwork-source-overrides"; readonly frameId: string; readonly overrides: readonly ArtworkOverride[] }
  | { readonly type: "set-artwork-source-recipe-and-overrides"; readonly frameId: string; readonly recipe?: ArtworkRecipe | null; readonly overrides?: readonly ArtworkOverride[] }
  | { readonly type: "upgrade-artwork-source-pre2" };
export interface ArtworkSourceModel { readonly text: string; readonly artwork: ArtworkSource; readonly pixels: ArtworkPixelDocumentState }
export type ArtworkSourceSnapshot = DocumentSnapshot<ArtworkSourceHistoryCommand> & ArtworkSourceFields;
export type ArtworkSourceDocument = BinaryDocument<ArtworkSourceModel, ArtworkSourceInternalCommand, ArtworkSourceFields, ArtworkSourceHistoryCommand>;
export type ArtworkSourceOpenResult = GenericOpenResult<ArtworkSourceDocument>;

export function isArtworkSourceManifestCommand(value: unknown): value is ArtworkSourceCommand {
  return isManifestCommand(value);
}


function read(bytes: Uint8Array, path: string): Result<ArtworkSourceModel> {
  let source: string;
  try { source = utf8Decode(bytes); }
  catch { return err({ offset: 0, section: "docs/spec/formats/native-artwork-source.md#stamp-path-identity-and-records", message: `Invalid UTF-8 in artwork source ${path}; the file was not opened.` }); }
  const parsed = readArtworkSource(source);
  return parsed.ok
    ? ok({ text: source, artwork: parsed.artwork, pixels: initialArtworkPixelDocumentState() })
    : err({ offset: 0, section: "docs/spec/formats/native-artwork-source.md#structural-schema", message: parsed.problems.map((problem) => `${problem.path}${problem.line === null ? "" : ` (line ${problem.line})`}: ${problem.message}`).join("\n") });
}
const write = (model: ArtworkSourceModel): Result<Uint8Array> => model.pixels.pixelsChanged
  ? err({ offset: 0, section: "docs/editor-features.md#native-artwork-pixel-editing", message: "Native pixel edits cannot be saved until managed PNG publication is supported; the artwork source was not written." })
  : ok(utf8Encode(model.text));
const AXES = [0, 1, 2, 3] as const;
const isRect = (value: unknown): value is RegionRect =>
  Array.isArray(value) && value.length === 4
  && Number.isInteger(value[0]) && Number.isInteger(value[1])
  && Number.isInteger(value[2]) && Number.isInteger(value[3]);
const regionRect = (model: ArtworkSourceModel, frameId: string, regionId: string): RegionRect | undefined =>
  model.artwork.frames.find((frame) => frame.id === frameId)?.regions.find((region) => region.region === regionId)?.rect;
const matchesRect = (actual: RegionRect | undefined, expected: RegionRect): boolean =>
  actual !== undefined && AXES.every((index) => actual[index] === expected[index]);
const isCanvas = (value: unknown): value is CanvasSize =>
  Array.isArray(value) && value.length === 2 && Number.isInteger(value[0]) && Number.isInteger(value[1]);
const matchesCanvas = (actual: CanvasSize, expected: CanvasSize): boolean =>
  actual[0] === expected[0] && actual[1] === expected[1];
function isManifestCommand(value: unknown): value is ArtworkSourceCommand {
  if (typeof value !== "object" || value === null) return false;
  const command = value as Record<string, unknown>;
  if (command.type === "add-artwork-source-region") {
    return typeof command.frameId === "string" && typeof command.regionId === "string"
      && typeof command.name === "string" && command.name.trim().length > 0 && isRect(command.rect);
  }
  if (command.type === "duplicate-artwork-source-frame") {
    return typeof command.frameId === "string" && command.frameId.length > 0
      && typeof command.duplicateId === "string" && command.duplicateId.length > 0
      && typeof command.name === "string" && command.name.trim().length > 0;
  }
  if (command.type === "grow-artwork-source-canvas") return isCanvas(command.previousCanvas) && isCanvas(command.canvas);
  if (command.type === "set-artwork-source-region-rect") {
    return typeof command.frameId === "string" && typeof command.regionId === "string"
      && isRect(command.previousRect) && isRect(command.rect);
  }
  if (command.type === "set-artwork-source-recipe") return typeof command.frameId === "string" && command.frameId.length > 0
    && (command.recipe === null || typeof command.recipe === "object");
  if (command.type === "set-artwork-source-overrides") return typeof command.frameId === "string" && command.frameId.length > 0
    && Array.isArray(command.overrides);
  if (command.type === "set-artwork-source-recipe-and-overrides") {
    const hasRecipe = Object.prototype.hasOwnProperty.call(command, "recipe");
    const hasOverrides = Object.prototype.hasOwnProperty.call(command, "overrides");
    return typeof command.frameId === "string" && command.frameId.length > 0 && (hasRecipe || hasOverrides)
      && (!hasRecipe || command.recipe === null || typeof command.recipe === "object")
      && (!hasOverrides || Array.isArray(command.overrides));
  }
  if (command.type === "upgrade-artwork-source-pre2") return true;
  return command.type === "set-artwork-source-property"
    && (command.collection === "layers" || command.collection === "regions" || command.collection === "frames")
    && typeof command.recordId === "string" && command.recordId.length > 0
    && typeof command.property === "string" && command.property.length > 0
    && (typeof command.value === "string" || typeof command.value === "number" || typeof command.value === "boolean");
}
function isPixelCommand(value: unknown): value is ArtworkSourcePixelCommand {
  return isCapturedArtworkPixelCommand(value);
}
function isCommand(value: unknown): value is ArtworkSourceInternalCommand {
  return isManifestCommand(value) || isPixelCommand(value);
}
function insertLayer(model: ArtworkSourceModel, insertion: ArtworkPixelLayerInsertion): ArtworkSourceModel | null {
  const result = insertArtworkSourceLayer(model.text, insertion.layer);
  if (!result.ok) return null;
  const parsed = readArtworkSource(result.text);
  return parsed.ok ? { text: result.text, artwork: parsed.artwork, pixels: model.pixels } : null;
}
function edit(model: ArtworkSourceModel, command: ArtworkSourceInternalCommand): ArtworkSourceModel | null {
  if (command.type.startsWith("artwork-source-pixel-") && !isCapturedArtworkPixelCommand(command)) return null;
  if (command.type === "artwork-source-pixel-layer") return insertLayer(model, command.insertion);
  if (command.type === "artwork-source-pixel-delta") {
    let base = model;
    if (command.delta.insertion !== null) {
      const inserted = insertLayer(model, command.delta.insertion);
      if (inserted === null) return null;
      base = inserted;
    }
    return { ...base, pixels: applyArtworkPixelCommand(base.pixels, command) };
  }
  if (command.type === "set-artwork-source-recipe-and-overrides") {
    const frame = model.artwork.frames.find((candidate) => candidate.id === command.frameId);
    if (frame === undefined) return null;
    let text = model.text;
    if (Object.prototype.hasOwnProperty.call(command, "recipe") && JSON.stringify(frame.recipe) !== JSON.stringify(command.recipe)) {
      const recipe = setArtworkSourceRecipe(text, command.frameId, command.recipe!);
      if (!recipe.ok) return null;
      text = recipe.text;
    }
    if (Object.prototype.hasOwnProperty.call(command, "overrides") && JSON.stringify(frame.overrides) !== JSON.stringify(command.overrides)) {
      const overrides = setArtworkSourceOverrides(text, command.frameId, command.overrides!);
      if (!overrides.ok) return null;
      text = overrides.text;
    }
    if (text === model.text) return null;
    const parsed = readArtworkSource(text);
    return parsed.ok ? { ...model, text, artwork: parsed.artwork } : null;
  }
  const result = command.type === "set-artwork-source-recipe"
    ? setArtworkSourceRecipe(model.text, command.frameId, command.recipe)
    : command.type === "set-artwork-source-overrides"
      ? setArtworkSourceOverrides(model.text, command.frameId, command.overrides)
      : command.type === "upgrade-artwork-source-pre2"
        ? upgradeArtworkSourceToPre2(model.text)
    : command.type === "add-artwork-source-region"
    ? addArtworkSourceRegion(model.text, command.frameId, command.regionId, command.name, command.rect)
    : command.type === "duplicate-artwork-source-frame"
      ? duplicateArtworkSourceFrame(model.text, command.frameId, command.duplicateId, command.name)
      : command.type === "grow-artwork-source-canvas"
      ? matchesCanvas(model.artwork.canvas, command.previousCanvas) ? growArtworkSourceCanvas(model.text, command.canvas) : null
      : command.type === "set-artwork-source-region-rect"
          ? matchesRect(regionRect(model, command.frameId, command.regionId), command.previousRect)
          ? setArtworkSourceRegionRect(model.text, command.frameId, command.regionId, command.rect) : null
        : (() => {
          const index = model.artwork[command.collection].findIndex((record) => record.id === command.recordId);
          return index < 0 ? null : setArtworkSourceProperty(model.text, [command.collection, index, command.property], command.value);
        })();
  if (result === null || !result.ok || result.text === model.text) return null;
  const parsed = readArtworkSource(result.text);
  return parsed.ok ? { ...model, text: result.text, artwork: parsed.artwork } : null;
}
const retention = (command: ArtworkSourceInternalCommand): BinaryHistoryRetention => ({
  charge: [0, 0, 1, command.type === "artwork-source-pixel-delta" ? command.delta.spans.length : 0],
  resources: () => command.type === "artwork-source-pixel-delta" ? pixelCommandResources(command) : [],
});
const historyPolicy: BinaryHistoryPolicy<ArtworkSourceModel, ArtworkSourceInternalCommand, ArtworkSourceHistoryCommand> = {
  project: (command) => command.type === "artwork-source-pixel-delta"
    ? Object.freeze({ type: "artwork-source-pixel-edit" as const, target: Object.freeze({ frameId: command.delta.frameId, layerId: command.delta.layerId }), operation: "pixel edit" })
    : command.type === "artwork-source-pixel-layer"
      ? Object.freeze({ type: "artwork-source-pixel-layer" as const, layerId: command.insertion.layer.id })
      : command,
  retained: {
    limits: HISTORY_LIMITS,
    measure: (_model, command) => retention(command),
    measureRestore: () => ({ charge: [0, 0, 1, 0], resources: () => [] }),
  },
};
const codec: DocumentCodec<ArtworkSourceModel, ArtworkSourceInternalCommand, ArtworkSourceFields> = {
  kind: "artwork-source",
  read,
  write,
  readOnlyReason: () => null,
  isCommand,
  captureStandalone: (command) => command.type.startsWith("artwork-source-pixel-")
    ? isCapturedArtworkPixelCommand(command) ? command : null
    : command.type === "grow-artwork-source-canvas"
      ? Object.freeze({
        type: command.type,
        previousCanvas: Object.freeze([command.previousCanvas[0], command.previousCanvas[1]] as const),
        canvas: Object.freeze([command.canvas[0], command.canvas[1]] as const),
      })
      : command.type === "duplicate-artwork-source-frame"
        ? Object.freeze({
          type: command.type,
          frameId: command.frameId,
          duplicateId: command.duplicateId,
          name: command.name,
        })
        : command.type === "add-artwork-source-region"
          ? Object.freeze({
          type: command.type,
          frameId: command.frameId,
          regionId: command.regionId,
          name: command.name,
          rect: Object.freeze([command.rect[0], command.rect[1], command.rect[2], command.rect[3]] as const),
        })
        : command.type === "upgrade-artwork-source-pre2"
          ? Object.freeze({ type: command.type })
            : command.type === "set-artwork-source-recipe-and-overrides"
              ? Object.freeze({
                type: command.type,
                frameId: command.frameId,
                ...(Object.prototype.hasOwnProperty.call(command, "recipe")
                  ? { recipe: command.recipe === null ? null : JSON.parse(JSON.stringify(command.recipe)) as ArtworkRecipe } : {}),
                ...(Object.prototype.hasOwnProperty.call(command, "overrides")
                  ? { overrides: JSON.parse(JSON.stringify(command.overrides)) as ArtworkOverride[] } : {}),
              })
          : command.type === "set-artwork-source-recipe"
            ? Object.freeze({
              type: command.type,
              frameId: command.frameId,
              recipe: command.recipe === null ? null : JSON.parse(JSON.stringify(command.recipe)) as ArtworkRecipe,
            })
            : command.type === "set-artwork-source-overrides"
              ? Object.freeze({
                type: command.type,
                frameId: command.frameId,
                overrides: JSON.parse(JSON.stringify(command.overrides)) as ArtworkOverride[],
              })
        : command.type === "set-artwork-source-region-rect"
          ? Object.freeze({
            type: command.type,
            frameId: command.frameId,
            regionId: command.regionId,
            previousRect: Object.freeze([command.previousRect[0], command.previousRect[1], command.previousRect[2], command.previousRect[3]] as const),
            rect: Object.freeze([command.rect[0], command.rect[1], command.rect[2], command.rect[3]] as const),
          })
          : command.type === "set-artwork-source-property"
            ? Object.freeze({
              type: command.type,
              collection: command.collection,
              recordId: command.recordId,
              property: command.property,
              value: command.value,
            })
            : null,
  apply: (model, command) => edit(model, command) ?? model,
  label: (command) => command.type === "artwork-source-pixel-delta" ? "Edit artwork pixels"
    : command.type === "artwork-source-pixel-layer" ? "Add artwork paint layer"
    : command.type === "add-artwork-source-region" ? "Create artwork region"
    : command.type === "duplicate-artwork-source-frame" ? "Duplicate artwork frame"
    : command.type === "grow-artwork-source-canvas" ? "Grow artwork canvas"
    : command.type === "set-artwork-source-recipe" ? "Edit artwork recipe"
    : command.type === "set-artwork-source-overrides" ? "Edit frame overrides"
    : command.type === "set-artwork-source-recipe-and-overrides" ? "Edit artwork recipe and overrides"
    : command.type === "upgrade-artwork-source-pre2" ? "Upgrade artwork source to pre.2"
    : command.type === "set-artwork-source-region-rect" ? "Move or resize artwork region" : "Edit artwork source property",
  refuse: (next, command, previous): Rejection | null => {
    if (!isCommand(command)) return { reason: "invalid", message: "Invalid artwork source command." };
    if (command.type === "artwork-source-pixel-delta") {
      if (command.delta.spans.length === 0 && command.delta.backup === null && command.delta.insertion === null) {
        return { reason: "invalid", message: "The pixel operation would make no change.", unchanged: true };
      }
      return next === previous ? { reason: "invalid", message: "The pixel edit could not be applied." } : null;
    }
    if (command.type === "artwork-source-pixel-layer") return next.text === previous.text
      ? { reason: "invalid", message: "The paint layer could not be added to the source." } : null;
    if (command.type === "add-artwork-source-region" && next.text === previous.text) {
      return { reason: "invalid", message: "The region could not be created. Check that its ID is new and its rectangle is within the canvas." };
    }
    if (command.type === "grow-artwork-source-canvas" && next.text === previous.text) {
      if (!matchesCanvas(previous.artwork.canvas, command.previousCanvas)) {
        return { reason: "invalid", message: "The canvas changed. Discard the unapplied dimensions and try again." };
      }
      return { reason: "invalid", message: "Increase the canvas in whole pixels without shrinking either dimension, within 8,192 per side and 16,777,216 pixels across all frames." };
    }
    if (command.type === "set-artwork-source-region-rect" && next.text === previous.text) {
      if (!matchesRect(regionRect(previous, command.frameId, command.regionId), command.previousRect)) {
        return { reason: "invalid", message: "The region changed or no longer exists in this frame. Discard the unapplied values and try again." };
      }
      return { reason: "invalid", message: "The region must change and have a positive size wholly within the canvas." };
    }
    return next.text === previous.text ? { reason: "invalid", message: "The artwork source property change is invalid or makes no change." } : null;
  },
  summary: (model) => `Artwork source: ${model.artwork.frames.length} frames, ${model.artwork.layers.length} layers`,
  fields: (model, revision = 0) => ({
    artwork: model.artwork,
    sourceText: model.text,
    editRevision: revision,
    pixelSaveBlocked: model.pixels.pixelsChanged ? "Native pixel edits cannot be saved until managed PNG publication is supported." : null,
  }),
  unsaved: (model) => model.pixels.pixelsChanged
    ? "This artwork source has pixel edits that cannot be saved because native PNG publication is not available."
    : null,
};
export const artworkSourceCodec = codec;
export function openArtworkSourceDocument(storage: DocumentStorage, identity: DocumentIdentity): Promise<ArtworkSourceOpenResult> {
  return openBinaryDocument(codec, storage, identity, historyPolicy);
}
export function createArtworkSourceDocument(storage: DocumentStorage, identity: DocumentIdentity, bytes: Uint8Array): ArtworkSourceOpenResult {
  return createBinaryDocument(codec, storage, identity, bytes, historyPolicy);
}
