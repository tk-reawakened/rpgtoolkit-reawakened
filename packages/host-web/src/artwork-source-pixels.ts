import { decodeTexture } from "@tk-reawakened/core";
import { encodeScenePng, inspectCanonicalArtworkPng, sha256Hex } from "@tk-reawakened/editor-model";

export interface ArtworkRaster {
  readonly width: number;
  readonly height: number;
  readonly pixels: Uint8Array;
}

export interface ArtworkPixelsPort {
  read(path: string, maxPixelsRemaining?: number): Promise<ArtworkRaster>;
  stage(raster: ArtworkRaster): Promise<ArtworkPixelStage>;
}

export interface ArtworkPixelStage {
  readonly path: string;
  accept(): void;
  discard(): void;
}
export interface ArtworkPixelStorage {
  read(path: string, maxBytes: number): Promise<Uint8Array>;
}

const PREFIX = ".tkr-artwork-pixels/";
const MAX_PNG_BYTES = 128 * 1024 * 1024;
const MAX_PIXELS = 16_777_216;
const PAYLOAD_PATH = /^\.tkr-artwork-pixels\/([a-f0-9]{64})\.png$/;

function validateRaster(raster: ArtworkRaster): void {
  const { width, height, pixels } = raster;
  if (!Number.isSafeInteger(width) || !Number.isSafeInteger(height) || width < 1 || height < 1
    || width > 8192 || height > 8192 || width * height > MAX_PIXELS) {
    throw new RangeError("Artwork pixels must be within the native 8,192-dimension and 16,777,216-pixel bounds.");
  }
  if (!(pixels instanceof Uint8Array) || pixels.byteLength !== width * height * 4) {
    throw new RangeError("Artwork RGBA byte length must equal width × height × 4.");
  }
}

/** Project-scoped, in-memory staging for browser native artwork cel PNGs. */
export function createArtworkSourcePixels(storage: ArtworkPixelStorage): ArtworkPixelsPort & { stagedBytes(path: string): Uint8Array | null } {
  const staged = new Map<string, Uint8Array>();
  const leases = new Map<string, number>();
  const accepted = new Set<string>();

  const finishLease = (path: string, keep: boolean): void => {
    const count = leases.get(path) ?? 0;
    if (count === 0) return;
    if (keep) accepted.add(path);
    if (count === 1) {
      leases.delete(path);
      if (!accepted.has(path)) staged.delete(path);
    } else leases.set(path, count - 1);
  };

  const verify = async (path: string, bytes: Uint8Array, maxPixelsRemaining: number): Promise<ArtworkRaster> => {
    const match = PAYLOAD_PATH.exec(path);
    if (match === null) throw new Error(`Invalid native artwork payload path: ${path}`);
    if (bytes.byteLength > MAX_PNG_BYTES) throw new Error(`Native artwork payload exceeds the 128 MiB limit: ${path}`);
    const digest = await sha256Hex(bytes);
    if (digest !== match[1]) throw new Error(`Native artwork payload does not match its SHA-256 path: ${path}`);
    const inspected = inspectCanonicalArtworkPng(bytes);
    if ("issue" in inspected) throw new Error(`Native artwork payload is not canonical: ${path}: ${inspected.issue}`);
    if (!Number.isSafeInteger(maxPixelsRemaining) || maxPixelsRemaining < 0 || maxPixelsRemaining > MAX_PIXELS) throw new RangeError("Remaining artwork pixel budget must be a non-negative safe integer within 16,777,216.");
    if (inspected.width * inspected.height > maxPixelsRemaining) throw new RangeError(`Native artwork payload exceeds the remaining ${maxPixelsRemaining}-pixel decode budget: ${path}`);
    const decoded = decodeTexture(bytes, path);
    if (!decoded.ok) throw new Error(`Could not decode native artwork payload ${path}: ${decoded.error.message}`);
    if (decoded.value.w !== inspected.width || decoded.value.h !== inspected.height) throw new Error(`Native artwork payload dimensions are inconsistent: ${path}`);
    return { width: decoded.value.w, height: decoded.value.h, pixels: decoded.value.rgba };
  };

  return {
    async stage(raster) {
      validateRaster(raster);
      let bytes: Uint8Array;
      try {
        bytes = encodeScenePng({ w: raster.width, h: raster.height, rgba: raster.pixels }, "rgba");
      } catch (error) {
        throw new Error(`Could not encode native artwork pixels: ${error instanceof Error ? error.message : String(error)}`);
      }
      if (bytes.byteLength > MAX_PNG_BYTES) throw new Error(`Native artwork payload exceeds the 128 MiB limit (${bytes.byteLength} bytes).`);
      const path = `${PREFIX}${await sha256Hex(bytes)}.png`;
      if (!staged.has(path)) staged.set(path, bytes);
      leases.set(path, (leases.get(path) ?? 0) + 1);
      let active = true;
      const release = (keep: boolean): void => {
        if (!active) return;
        active = false;
        finishLease(path, keep);
      };
      return { path, accept: () => release(true), discard: () => release(false) };
    },
    async read(path, maxPixelsRemaining = MAX_PIXELS) {
      if (PAYLOAD_PATH.exec(path) === null) throw new Error(`Invalid native artwork payload path: ${path}`);
      const memory = staged.get(path);
      if (memory !== undefined) return await verify(path, memory, maxPixelsRemaining);
      const bytes = await storage.read(path, MAX_PNG_BYTES);
      return await verify(path, bytes, maxPixelsRemaining);
    },
    stagedBytes(path) {
      return staged.get(path)?.slice() ?? null;
    },
  };

}
