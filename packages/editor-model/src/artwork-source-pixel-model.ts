import type { ArtworkLayer } from "@tk-reawakened/native-data";
import { applyPixelSpanUpdates, isCapturedPixelRaster, isCapturedPixelSpan, pixelSpanAllocation, registerCapturedPixelRaster, type PixelSpan, type PixelRaster } from "./artwork-source-pixel-raster.ts";
const capturedPixelCommands = new WeakSet<object>();
function validCapturedLayer(layer: unknown): layer is ArtworkLayer {
  if (typeof layer !== "object" || layer === null) return false;
  const record = layer as Record<string, unknown>;
  return typeof record.id === "string" && record.id.length > 0 && typeof record.name === "string" && record.name.trim() !== ""
    && typeof record.visible === "boolean" && Number.isInteger(record.opacity) && Number(record.opacity) >= 0 && Number(record.opacity) <= 255;
}
/** Seal an internally prepared capture; arbitrary public apply payloads are never trusted. */
export function captureArtworkPixelCommand(raw: ArtworkPixelDocumentCommand): ArtworkPixelDocumentCommand | null {
  if (typeof raw !== "object" || raw === null) return null;
  if (raw.type === "artwork-source-pixel-layer") {
    if (!validCapturedLayer(raw.insertion?.layer)) return null;
    const command = Object.freeze({ type: raw.type, insertion: Object.freeze({ layer: Object.freeze({ ...raw.insertion.layer }) }) });
    capturedPixelCommands.add(command);
    return command;
  }
  const delta = raw.delta;
  if (raw.type !== "artwork-source-pixel-delta" || typeof delta !== "object" || delta === null
    || typeof delta.frameId !== "string" || typeof delta.layerId !== "string"
    || ![delta.left, delta.top, delta.right, delta.bottom].every(Number.isSafeInteger)
    || !Array.isArray(delta.spans) || delta.spans.length > 65_536
    || !delta.spans.every((span) => Number.isSafeInteger(span.y) && Number.isSafeInteger(span.chunkX)
      && span.rgba instanceof Uint8Array && span.rgba.byteLength === 1024 && isCapturedPixelSpan(span.rgba))
    || (delta.base !== null && !isCapturedPixelRaster(delta.base))
    || (delta.backup !== null && (typeof delta.backup !== "object" || typeof delta.backup.frameId !== "string"
      || typeof delta.backup.layerId !== "string" || !isCapturedPixelRaster(delta.backup.raster)))
    || (delta.insertion !== null && !validCapturedLayer(delta.insertion.layer))) return null;
  const spans = Object.freeze(delta.spans.map((span) => Object.freeze({ y: span.y, chunkX: span.chunkX, rgba: span.rgba })));
  const insertion = delta.insertion === null ? null : Object.freeze({ layer: Object.freeze({ ...delta.insertion.layer }) });
  const capturedDelta = Object.freeze({ ...delta, spans, insertion });
  const command = Object.freeze({ type: raw.type, delta: capturedDelta });
  capturedPixelCommands.add(command);
  return command;
}
export function isCapturedArtworkPixelCommand(value: unknown): value is ArtworkPixelDocumentCommand {
  return typeof value === "object" && value !== null && capturedPixelCommands.has(value);
}

export interface ArtworkPixelCelState {
  readonly frameId: string;
  readonly layerId: string;
  readonly raster: PixelRaster;
}
export interface ArtworkPixelLayerInsertion {
  readonly layer: ArtworkLayer;
}
export interface ArtworkPixelDelta {
  readonly frameId: string;
  readonly layerId: string;
  readonly left: number;
  readonly top: number;
  readonly right: number;
  readonly bottom: number;
  readonly base: PixelRaster | null;
  readonly spans: readonly PixelSpan[];
  readonly backup: ArtworkPixelCelState | null;
  readonly insertion: ArtworkPixelLayerInsertion | null;
}

export type ArtworkPixelDocumentCommand =
  | { readonly type: "artwork-source-pixel-delta"; readonly delta: ArtworkPixelDelta }
  | { readonly type: "artwork-source-pixel-layer"; readonly insertion: ArtworkPixelLayerInsertion };

export interface ArtworkPixelDocumentState {
  readonly cels: ReadonlyMap<string, ArtworkPixelCelState>;
  readonly pixelsChanged: boolean;
}

export const artworkPixelCelKey = (frameId: string, layerId: string): string => `${frameId}\u0000${layerId}`;

export function applyArtworkPixelCommand(state: ArtworkPixelDocumentState, command: ArtworkPixelDocumentCommand): ArtworkPixelDocumentState {
  if (!isCapturedArtworkPixelCommand(command)) return state;
  if (command.type === "artwork-source-pixel-layer") return state;
  const cels = new Map(state.cels);
  const delta = command.delta;
  const key = artworkPixelCelKey(delta.frameId, delta.layerId);
  const previous = cels.get(key)?.raster ?? delta.base ?? { left: 0, top: 0, right: 0, bottom: 0, spans: new Map() };
  const spans = applyPixelSpanUpdates(previous.spans, delta.spans);
  const changedKeys = new Set(delta.spans.map((span) => `${span.y}:${span.chunkX}`));
  const raster = registerCapturedPixelRaster({ left: delta.left, top: delta.top, right: delta.right, bottom: delta.bottom, spans, changedKeys });
  cels.set(key, { frameId: delta.frameId, layerId: delta.layerId, raster });
  if (delta.backup !== null) cels.set(artworkPixelCelKey(delta.backup.frameId, delta.backup.layerId), delta.backup);
  return { cels, pixelsChanged: true };
}

export function initialArtworkPixelDocumentState(): ArtworkPixelDocumentState {
  return { cels: new Map(), pixelsChanged: false };
}

export function changedPixelSpans(before: PixelRaster, after: PixelRaster): readonly PixelSpan[] {
  const result: PixelSpan[] = [];
  const candidates = after.changedKeys ?? after.spans.keys();
  for (const key of candidates) {
    const rgba = after.spans.get(key);
    if (rgba === undefined) continue;
    const original = before.spans.get(key);
    if (original === undefined ? rgba.every((value) => value === 0) : original.every((value, index) => value === rgba[index])) continue;
    const separator = key.indexOf(":");
    result.push({ y: Number(key.slice(0, separator)), chunkX: Number(key.slice(separator + 1)), rgba });
  }
  return result;
}

export function pixelCommandResources(command: ArtworkPixelDocumentCommand): Iterable<{ readonly identity: object; readonly charge: readonly number[] }> {
  function* resources(): Iterable<{ readonly identity: object; readonly charge: readonly number[] }> {
    if (command.type !== "artwork-source-pixel-delta" || !isCapturedArtworkPixelCommand(command)) return;
    const delta = command.delta;
    const resource = (span: Uint8Array) => {
      const allocation = pixelSpanAllocation(span);
      return { identity: allocation.identity, charge: allocation.kind === "base"
        ? [allocation.byteLength, 0, 0, 0]
        : [0, allocation.byteLength, 0, 0] };
    };
    if (delta.base !== null) for (const rgba of delta.base.spans.values()) yield resource(rgba);
    for (const span of delta.spans) yield resource(span.rgba);
    if (delta.backup !== null) for (const rgba of delta.backup.raster.spans.values()) yield resource(rgba);
  }
  return resources();
}
