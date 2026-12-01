import { decodeTexture } from "@tk-reawakened/core";
import { artworkSourceCodec, artworkSourceReferences, sha256Hex, type ArtworkSource, type CheckpointTarget } from "@tk-reawakened/editor-model";
import { imageDimensions, inspectCanonicalArtworkPng } from "@tk-reawakened/editor-model";

import { checkpointArtworkSourceRevision } from "./artwork-source-checkpoint.ts";
interface StagedArtworkPayloads {
  stagedBytes(path: string): Uint8Array | null;
}

interface PublicationPort {
  resolveProjectPath(path: string): Promise<{ readonly path: string; readonly exists: boolean }>;
  statProject(path: string): Promise<{ readonly kind: string; readonly size: number } | null>;
  readProjectBounded(path: string, maxBytes: number): Promise<Uint8Array>;
  writeNewProject?(path: string, bytes: Uint8Array): Promise<{ readonly ok: true } | { readonly ok: false; readonly error: { readonly message: string } }>;
  createNamedCheckpoint(name: string, targets: readonly CheckpointTarget[]): Promise<{ readonly ok: true; readonly value: { readonly files: readonly { readonly path: string; readonly status: string }[] } } | { readonly ok: false; readonly error: { readonly message: string } }>;
}

const MAX_SOURCE = 4 * 1024 * 1024;
const MAX_PNG = 128 * 1024 * 1024;
const MAX_TOTAL_PNG = 512 * 1024 * 1024;
const MAX_RASTER_PIXELS = 16_777_216;
const PAYLOAD = /^\.tkr-artwork-pixels\/([a-f0-9]{64})\.png$/;

function resolvePath(path: string): string {
  if (!path || path.startsWith("/") || path.includes("\\") || /^[a-z][a-z0-9+.-]*:/i.test(path) || /[\u0000-\u001f\u007f]/.test(path)) throw new Error(`Unsafe artwork dependency path: ${path}`);
  const parts: string[] = [];
  for (const part of path.split("/")) {
    if (part === "..") throw new Error(`Artwork dependency escapes the project root: ${path}`);
    if (part !== "" && part !== ".") parts.push(part);
  }
  if (parts.length === 0) throw new Error(`Empty artwork dependency path: ${path}`);
  return parts.join("/");
}

function foldPath(path: string): string {
  return path.replace(/[A-Z]/g, (character) => String.fromCharCode(character.charCodeAt(0) + 32));
}

async function verifyPayload(path: string, bytes: Uint8Array): Promise<void> {
  const match = PAYLOAD.exec(path);
  if (match === null) throw new Error(`Invalid immutable artwork payload path: ${path}`);
  if (bytes.byteLength > MAX_PNG) throw new Error(`Artwork payload exceeds the 128 MiB limit: ${path}`);
  if (await sha256Hex(bytes) !== match[1]) throw new Error(`Artwork payload does not match its SHA-256 filename: ${path}`);
  const checked = inspectCanonicalArtworkPng(bytes);
  if ("issue" in checked) throw new Error(`Artwork payload is not canonical: ${path}: ${checked.issue}`);
  const decoded = decodeTexture(bytes, path);
  if (!decoded.ok || decoded.value.w !== checked.width || decoded.value.h !== checked.height) throw new Error(`Artwork payload cannot be decoded within its declared bounds: ${path}`);
}
function sameBytes(left: Uint8Array, right: Uint8Array): boolean {
  return left.byteLength === right.byteLength && left.every((byte, index) => byte === right[index]);
}

async function ensureSourceUnchanged(sourcePath: string, expected: Uint8Array | null, port: PublicationPort): Promise<void> {
  const resolved = await port.resolveProjectPath(sourcePath);
  if (resolved.path !== sourcePath) throw new Error(`Artwork source path spelling changed during save: ${sourcePath} (${resolved.path}).`);
  if (!resolved.exists) {
    if (expected !== null) throw new Error(`Artwork source disappeared before payload publication: ${sourcePath}.`);
    return;
  }
  if (expected === null) throw new Error(`Artwork source destination appeared before payload publication: ${sourcePath}.`);
  const current = await port.readProjectBounded(sourcePath, MAX_SOURCE);
  if (!sameBytes(current, expected)) throw new Error(`Artwork source changed during save; its external bytes were preserved: ${sourcePath}.`);
}

/** Validate the outgoing source closure, durably capture, then publish immutable payloads before manifest write. */
export async function prepareArtworkSourcePublication(
  sourcePath: string,
  outgoing: Uint8Array,
  previous: Uint8Array | null,
  port: PublicationPort,
  pixels: StagedArtworkPayloads,
): Promise<{ readonly ok: true; readonly message?: string } | { readonly ok: false; readonly message: string }> {
  const written: string[] = [];
  const reused: string[] = [];
  let pending: string[] = [];
  try {
    if (outgoing.byteLength > MAX_SOURCE) throw new Error(`Artwork source exceeds the ${MAX_SOURCE}-byte limit.`);
    const parsedOutgoing = artworkSourceCodec.read(outgoing, sourcePath);
    if (!parsedOutgoing.ok) return { ok: true };
    if (!artworkSourceReferences(parsedOutgoing.value.artwork).some((reference) => reference.kind === "payload" && pixels.stagedBytes(resolvePath(reference.path)) !== null)) return { ok: true };

    const models = new Map<string, ArtworkSource>();
    const outgoingPath = resolvePath(sourcePath);
    models.set(foldPath(outgoingPath), parsedOutgoing.value.artwork);
    const queue = [outgoingPath];
    const seenSources = new Set<string>();
    const payloads = new Map<string, Uint8Array>();
    const stagedPaths = new Set<string>();
    const sourceLinks: { readonly ownerPath: string; readonly ownerFrame: string; readonly targetPath: string; readonly frame?: string; readonly region?: string }[] = [];
    const rasters = new Set<string>();
    let totalPayloadBytes = 0;
    let totalRasterPixels = 0;

    while (queue.length > 0) {
      const authored = queue.shift()!;
      const sourceResolved = await port.resolveProjectPath(authored);
      if (!sourceResolved.exists && sourceResolved.path !== sourcePath) throw new Error(`Artwork source dependency is missing: ${authored}`);
      const sourceKey = foldPath(sourceResolved.path);
      if (seenSources.has(sourceKey)) continue;
      seenSources.add(sourceKey);
      let artwork = models.get(sourceKey);
      if (artwork === undefined) {
        const stat = await port.statProject(sourceResolved.path);
        if (stat === null || stat.kind !== "file" || stat.size > MAX_SOURCE) throw new Error(`Artwork source dependency is missing, not a file, or exceeds 4 MiB: ${sourceResolved.path}`);
        const bytes = await port.readProjectBounded(sourceResolved.path, MAX_SOURCE);
        if (bytes.byteLength > MAX_SOURCE) throw new Error(`Artwork source dependency exceeded its bounded read: ${sourceResolved.path}`);
        const source = artworkSourceCodec.read(bytes, sourceResolved.path);
        if (!source.ok) throw new Error(`Artwork source dependency is invalid: ${sourceResolved.path}: ${source.error.message}`);
        artwork = source.value.artwork;
        models.set(sourceKey, artwork);
      }

      for (const reference of artworkSourceReferences(artwork)) {
        const normalized = resolvePath(reference.path);
        const target = await port.resolveProjectPath(normalized);
        if (reference.kind === "source") {
          queue.push(target.path);
          sourceLinks.push({
            ownerPath: sourceKey, ownerFrame: reference.ownerFrame, targetPath: foldPath(target.path),
            ...(reference.frame === undefined ? {} : { frame: reference.frame }),
            ...(reference.region === undefined ? {} : { region: reference.region }),
          });
          continue;
        }
        const staged = reference.kind === "payload" ? pixels.stagedBytes(target.path) : null;
        if (!target.exists && staged === null) throw new Error(`Artwork dependency is missing: ${normalized}`);
        const stat = target.exists ? await port.statProject(target.path) : null;
        if (target.exists && (stat === null || stat.kind !== "file")) throw new Error(`Artwork dependency is not a file: ${target.path}`);
        const key = foldPath(target.path);
        if (staged !== null) stagedPaths.add(target.path);
        if (reference.kind === "payload") {
          const remaining = MAX_TOTAL_PNG - totalPayloadBytes;
          if ((stat?.size ?? 0) > Math.min(MAX_PNG, remaining)) throw new Error(`Artwork dependency closure exceeds its aggregate managed PNG byte budget at ${target.path}.`);
          if (payloads.has(key)) continue;
          const bytes = staged ?? await port.readProjectBounded(target.path, Math.min(MAX_PNG, remaining));
          if (bytes.byteLength > Math.min(MAX_PNG, remaining)) throw new Error(`Artwork payload exceeded its remaining bounded read: ${target.path}`);
          await verifyPayload(target.path, bytes);
          totalPayloadBytes += bytes.byteLength;
          payloads.set(key, bytes);
        } else if (!rasters.has(key)) {
          if ((stat?.size ?? 0) > MAX_PNG) throw new Error(`Artwork raster exceeds the 128 MiB limit: ${target.path}`);
          const bytes = await port.readProjectBounded(target.path, MAX_PNG);
          if (bytes.byteLength > MAX_PNG) throw new Error(`Artwork raster exceeded its bounded read: ${target.path}`);
          const dimensions = imageDimensions(bytes);
          if (dimensions === null || dimensions.width > 8192 || dimensions.height > 8192 || dimensions.width * dimensions.height > MAX_RASTER_PIXELS) throw new Error(`Artwork raster dimensions exceed bounds: ${target.path}`);
          totalRasterPixels += dimensions.width * dimensions.height;
          if (totalRasterPixels > MAX_RASTER_PIXELS) throw new Error("The artwork dependency closure exceeds the 16,777,216-pixel raster limit.");
          const decoded = decodeTexture(bytes, target.path);
          if (!decoded.ok) throw new Error(`Artwork raster cannot be decoded: ${target.path}`);
          rasters.add(key);
        }
      }
    }
    for (const link of sourceLinks) {
      const target = models.get(link.targetPath);
      const frame = target?.frames.find((candidate) => candidate.id === link.frame);
      if (target === undefined || frame === undefined || link.region === undefined
        || !target.regions.some((region) => region.id === link.region)
        || !frame.regions.some((region) => region.region === link.region)) {
        throw new Error(`Artwork dependency closure has an invalid managed frame/region reference: ${link.targetPath}#${link.frame}/${link.region}.`);
      }
    }
    let totalCanvasPixels = 0;
    const rootKey = foldPath(outgoingPath);
    const pendingFrames = [...(models.get(rootKey)?.frames ?? []).map((frame) => ({ path: rootKey, id: frame.id }))];
    const visitedFrames = new Set<string>();
    while (pendingFrames.length > 0) {
      const current = pendingFrames.pop()!;
      const key = `${current.path}\0${current.id}`;
      if (visitedFrames.has(key)) continue;
      visitedFrames.add(key);
      if (visitedFrames.size > 32_768) throw new Error("Artwork dependency closure exceeds the 32,768-frame validation limit.");
      const artwork = models.get(current.path);
      const frame = artwork?.frames.find((candidate) => candidate.id === current.id);
      if (artwork === undefined || frame === undefined) continue;
      totalCanvasPixels += artwork.canvas[0] * artwork.canvas[1];
      if (totalCanvasPixels > MAX_RASTER_PIXELS) throw new Error("The artwork dependency closure exceeds the 16,777,216-pixel canvas limit.");
      for (const link of sourceLinks) {
        if (link.ownerPath === current.path && link.ownerFrame === current.id && link.frame !== undefined) pendingFrames.push({ path: link.targetPath, id: link.frame });
      }
    }

    if (stagedPaths.size === 0) return { ok: true };
    pending = [...stagedPaths].sort();
    await ensureSourceUnchanged(sourcePath, previous, port);
    const checkpoint = await checkpointArtworkSourceRevision(sourcePath, previous, port, pending);
    if (!checkpoint.ok) throw new Error(checkpoint.message);
    for (const path of [...pending]) {
      const bytes = pixels.stagedBytes(path);
      if (bytes === null) throw new Error(`Staged artwork payload disappeared before publication: ${path}`);
      const resolved = await port.resolveProjectPath(path);
      if (resolved.path !== path) throw new Error(`Immutable payload path spelling conflicts with the canonical path: ${path} (${resolved.path}).`);
      if (resolved.exists) {
        const existing = await port.readProjectBounded(path, MAX_PNG);
        await verifyPayload(path, existing);
        if (existing.byteLength !== bytes.byteLength || existing.some((byte, index) => byte !== bytes[index])) throw new Error(`Immutable artwork path contains different bytes; it was not overwritten: ${path}`);
        reused.push(path);
        pending.shift();
        continue;
      }
      await ensureSourceUnchanged(sourcePath, previous, port);
      const fresh = await port.resolveProjectPath(path);
      if (fresh.path !== path || fresh.exists) throw new Error(`Immutable artwork destination changed before write; external bytes were preserved: ${path}.`);
      if (port.writeNewProject === undefined) throw new Error(`Browser filesystem has no collision-safe create-only write for ${path}; immutable payload was not written.`);
      const result = await port.writeNewProject(path, bytes);
      if (!result.ok) throw new Error(`Could not publish artwork payload ${path}: ${result.error.message}.`);
      written.push(path);
      pending.shift();
    }
    return { ok: true, message: `Artwork payloads ready; reused: ${reused.join(", ") || "none"}; written: ${written.join(", ") || "none"}; pending: none.` };
  } catch (error) {
    const reason = error instanceof Error ? error.message : String(error);
    return { ok: false, message: `${reason} Written: ${written.join(", ") || "none"}; reused: ${reused.join(", ") || "none"}; pending: ${pending.join(", ") || "none"}.` };
  }
}
