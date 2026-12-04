import { err, ok, utf8Decode, utf8Encode, type Result } from "@tk-reawakened/core";
import { addArtworkSourceRegion, growArtworkSourceCanvas, readArtworkSource, setArtworkSourceProperty, setArtworkSourceRegionRect, type ArtworkRegionRect, type ArtworkSource } from "@tk-reawakened/native-data";
import { createBinaryDocument, openBinaryDocument, type DocumentCodec, type DocumentStorage, type EditorDocument, type OpenResult as GenericOpenResult, type Rejection, type DocumentSnapshot } from "./binary-document.ts";
import type { DocumentIdentity } from "./identity.ts";

type RegionRect = ArtworkRegionRect["rect"];
type CanvasSize = ArtworkSource["canvas"];
export type ArtworkSourceCommand =
  | { readonly type: "set-artwork-source-property"; readonly collection: "layers" | "regions" | "frames"; readonly recordId: string; readonly property: string; readonly value: string | number | boolean }
  | { readonly type: "set-artwork-source-region-rect"; readonly frameId: string; readonly regionId: string; readonly previousRect: RegionRect; readonly rect: RegionRect }
  | { readonly type: "add-artwork-source-region"; readonly frameId: string; readonly regionId: string; readonly name: string; readonly rect: RegionRect }
  | { readonly type: "grow-artwork-source-canvas"; readonly previousCanvas: CanvasSize; readonly canvas: CanvasSize };
export interface ArtworkSourceModel { readonly text: string; readonly artwork: ArtworkSource }
export type ArtworkSourceSnapshot = DocumentSnapshot<ArtworkSourceCommand> & { readonly artwork: ArtworkSource; readonly sourceText: string };
export type ArtworkSourceDocument = EditorDocument<ArtworkSourceSnapshot, ArtworkSourceCommand>;
export type ArtworkSourceOpenResult = GenericOpenResult<ArtworkSourceDocument>;

function read(bytes: Uint8Array, path: string): Result<ArtworkSourceModel> {
  let source: string;
  try { source = utf8Decode(bytes); }
  catch { return err({ offset: 0, section: "docs/spec/formats/native-artwork-source.md#stamp-path-identity-and-records", message: `Invalid UTF-8 in artwork source ${path}; the file was not opened.` }); }
  const parsed = readArtworkSource(source);
  return parsed.ok ? ok({ text: source, artwork: parsed.artwork }) : err({ offset: 0, section: "docs/spec/formats/native-artwork-source.md#structural-schema", message: parsed.problems.map((problem) => `${problem.path}${problem.line === null ? "" : ` (line ${problem.line})`}: ${problem.message}`).join("\n") });
}
const write = (model: ArtworkSourceModel): Result<Uint8Array> => ok(utf8Encode(model.text));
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
function isCommand(value: unknown): value is ArtworkSourceCommand {
  if (typeof value !== "object" || value === null) return false;
  const command = value as Record<string, unknown>;
  if (command.type === "add-artwork-source-region") {
    return typeof command.frameId === "string" && typeof command.regionId === "string"
      && typeof command.name === "string" && command.name.trim().length > 0 && isRect(command.rect);
  }
  if (command.type === "grow-artwork-source-canvas") return isCanvas(command.previousCanvas) && isCanvas(command.canvas);
  if (command.type === "set-artwork-source-region-rect") {
    return typeof command.frameId === "string" && typeof command.regionId === "string"
      && isRect(command.previousRect) && isRect(command.rect);
  }
  return command.type === "set-artwork-source-property"
    && (command.collection === "layers" || command.collection === "regions" || command.collection === "frames")
    && typeof command.recordId === "string" && command.recordId.length > 0
    && typeof command.property === "string" && command.property.length > 0
    && (typeof command.value === "string" || typeof command.value === "number" || typeof command.value === "boolean");
}
function edit(model: ArtworkSourceModel, command: ArtworkSourceCommand): ArtworkSourceModel | null {
  const result = command.type === "add-artwork-source-region"
    ? addArtworkSourceRegion(model.text, command.frameId, command.regionId, command.name, command.rect)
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
  return parsed.ok ? { text: result.text, artwork: parsed.artwork } : null;
}
const codec: DocumentCodec<ArtworkSourceModel, ArtworkSourceCommand, { readonly artwork: ArtworkSource; readonly sourceText: string }> = {
  kind: "artwork-source",
  read,
  write,
  readOnlyReason: () => null,
  isCommand,
  captureStandalone: (command) => command.type === "grow-artwork-source-canvas"
    ? Object.freeze({
      type: command.type,
      previousCanvas: Object.freeze([command.previousCanvas[0], command.previousCanvas[1]] as const),
      canvas: Object.freeze([command.canvas[0], command.canvas[1]] as const),
    })
    : command.type === "add-artwork-source-region"
      ? Object.freeze({
        type: command.type,
        frameId: command.frameId,
        regionId: command.regionId,
        name: command.name,
        rect: Object.freeze([command.rect[0], command.rect[1], command.rect[2], command.rect[3]] as const),
      })
      : null,
  apply: (model, command) => edit(model, command) ?? model,
  label: (command) => command.type === "add-artwork-source-region" ? "Create artwork region"
    : command.type === "grow-artwork-source-canvas" ? "Grow artwork canvas"
    : command.type === "set-artwork-source-region-rect" ? "Move or resize artwork region" : "Edit artwork source property",
  refuse: (next, command, previous): Rejection | null => {
    if (!isCommand(command)) return { reason: "invalid", message: "Invalid artwork source command." };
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
  fields: (model) => ({ artwork: model.artwork, sourceText: model.text }),
};
export const artworkSourceCodec = codec;
export function openArtworkSourceDocument(storage: DocumentStorage, identity: DocumentIdentity): Promise<ArtworkSourceOpenResult> {
  return openBinaryDocument(codec, storage, identity);
}
export function createArtworkSourceDocument(storage: DocumentStorage, identity: DocumentIdentity, bytes: Uint8Array): ArtworkSourceOpenResult {
  return createBinaryDocument(codec, storage, identity, bytes);
}
