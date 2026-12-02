import { foldPath, isInsideIsoDiamond, readTileset, tilesetDetail, writeTileset, type Tileset } from "@tk-reawakened/core";
import { firstDifference } from "./binary-document.ts";
import { platformError, platformOk, type PlatformResult } from "@tk-reawakened/platform-services";
import { createCheckpointGroups, checkpointFilePath, type CheckpointEnvironment, type CheckpointTarget } from "./checkpoint-groups.ts";
import { withTilesetProjectWriteLock } from "./project-path-write-lock.ts";
import { linkFor, reservedFolder, unusableName, type ProjectLayout } from "./reserved-folders.ts";
import { tilesetArtCodec, type TilesetArtDocument, type TilesetArtSnapshot, type TilesetPixelChange } from "./tileset-art-document.ts";

export interface TileDestinationReview {
  readonly reviewId: string;
  readonly path: string;
  readonly revision: string | null;
  readonly tileCount: number;
}

export interface TileDestinationBatchItem {
  readonly width: number;
  readonly height: number;
  readonly slot: number;
  readonly rgba: readonly number[];
}


export type TileDestinationRequest =
  | { readonly action: "review"; readonly fileName: string; readonly sourceRevision: number; readonly sourceTile: number }
  | { readonly action: "save"; readonly review: TileDestinationReview; readonly sourceRevision: number; readonly sourceTile: number; readonly slot: number; readonly rgba: readonly number[] }
  | { readonly action: "review-batch"; readonly fileName: string; readonly sourceRevision: number; readonly items: readonly TileDestinationBatchItem[] }
  | { readonly action: "save-batch"; readonly review: TileDestinationReview; readonly sourceRevision: number; readonly items: readonly TileDestinationBatchItem[] };

export type TileDestinationService = (request: TileDestinationRequest) => Promise<PlatformResult<TileDestinationReview>>;

export function isTileDestinationRequest(value: unknown): value is TileDestinationRequest {
  if (typeof value !== "object" || value === null || !("action" in value)) return false;
  if (value.action === "review") {
    return "fileName" in value && typeof value.fileName === "string"
      && "sourceRevision" in value && typeof value.sourceRevision === "number" && Number.isInteger(value.sourceRevision)
      && "sourceTile" in value && typeof value.sourceTile === "number" && Number.isInteger(value.sourceTile);
  }
  if (value.action === "review-batch") {
    return "fileName" in value && typeof value.fileName === "string"
      && "sourceRevision" in value && typeof value.sourceRevision === "number" && Number.isInteger(value.sourceRevision)
      && "items" in value && isBatchItems(value.items);
  }
  if (value.action !== "save" && value.action !== "save-batch") return false;
  if (!("review" in value) || !isReview(value.review)
    || !("sourceRevision" in value) || typeof value.sourceRevision !== "number" || !Number.isInteger(value.sourceRevision)) return false;
  if (value.action === "save-batch") return "items" in value && isBatchItems(value.items);
  if (!("sourceTile" in value) || typeof value.sourceTile !== "number" || !Number.isInteger(value.sourceTile)
    || !("slot" in value) || typeof value.slot !== "number" || !Number.isInteger(value.slot)
    || !("rgba" in value) || !Array.isArray(value.rgba) || value.rgba.length > 32 * 32 * 4) return false;
  for (let index = 0; index < value.rgba.length; index += 1) {
    const channel: unknown = value.rgba[index];
    if (!Object.prototype.hasOwnProperty.call(value.rgba, index) || typeof channel !== "number") return false;
  }
  return true;
}

function isReview(value: unknown): value is TileDestinationReview {
  return typeof value === "object" && value !== null
    && "reviewId" in value && typeof value.reviewId === "string"
    && "path" in value && typeof value.path === "string"
    && "revision" in value && (value.revision === null || typeof value.revision === "string")
    && "tileCount" in value && typeof value.tileCount === "number" && Number.isInteger(value.tileCount);
}

const maxBatchItems = 32_767;

function isBatchItems(value: unknown): value is readonly TileDestinationBatchItem[] {
  if (!Array.isArray(value) || value.length === 0 || value.length > maxBatchItems) return false;
  for (let index = 0; index < value.length; index += 1) {
    if (!Object.prototype.hasOwnProperty.call(value, index)) return false;
    const item: unknown = value[index];
    if (typeof item !== "object" || item === null || !("width" in item) || !("height" in item) || !("slot" in item) || !("rgba" in item)) return false;
    if (typeof item.width !== "number" || !Number.isInteger(item.width) || typeof item.height !== "number" || !Number.isInteger(item.height)
      || typeof item.slot !== "number" || !Number.isInteger(item.slot)
      || !Array.isArray(item.rgba) || item.rgba.length > 64 * 32 * 4) return false;
    for (let pixel = 0; pixel < item.rgba.length; pixel += 1) {
      if (!Object.prototype.hasOwnProperty.call(item.rgba, pixel) || typeof item.rgba[pixel] !== "number") return false;
    }
  }
  return true;
}

type BatchKind = "tst" | "iso";
interface BatchShape { readonly kind: BatchKind; readonly width: number; readonly height: number; readonly packed: readonly (Uint8Array | null)[] }

function packIsoCell(rgba: readonly number[], position: number): Uint8Array | string {
  const pixels = new Uint8Array(32 * 32 * 3);
  let stored = 0;
  for (let x = 0; x < 64; x += 1) {
    for (let y = 0; y < 32; y += 1) {
      const offset = (y * 64 + x) * 4;
      const alpha = rgba[offset + 3]!;
      if (alpha !== 0 && alpha !== 255) return `Cell ${position} has partial alpha at (${x}, ${y}); ISO tiles only store opaque or transparent pixels.`;
      if (!isInsideIsoDiamond(x, y)) {
        if (alpha !== 0) return `Cell ${position} has a visible pixel at (${x}, ${y}) outside the ISO diamond.`;
        continue;
      }
      const at = stored * 3;
      if (alpha === 0) {
        pixels[at] = 0;
        pixels[at + 1] = 1;
        pixels[at + 2] = 2;
      } else {
        const red = rgba[offset]!;
        const green = rgba[offset + 1]!;
        const blue = rgba[offset + 2]!;
        if (red === 0 && green === 1 && blue === 2) return `Cell ${position} has an opaque pixel matching the (0,1,2) transparency key.`;
        pixels[at] = red;
        pixels[at + 1] = green;
        pixels[at + 2] = blue;
      }
      stored += 1;
    }
  }
  return stored === 1024 ? pixels : `The ISO diamond packed ${stored} pixels instead of 1024.`;
}

function validateBatch(items: readonly TileDestinationBatchItem[]): BatchShape | string {
  const first = items[0]!;
  const kind: BatchKind | null = first.width === 64 && first.height === 32 ? "iso"
    : first.width === first.height && (first.width === 16 || first.width === 32) ? "tst" : null;
  if (kind === null) return "Imported cells must be 16×16 or 32×32 (TST) or 64×32 (ISO).";
  const seen = new Set<number>();
  const packed: (Uint8Array | null)[] = [];
  for (let position = 0; position < items.length; position += 1) {
    const item = items[position]!;
    if (item.width !== first.width || item.height !== first.height) return "Every imported cell in one batch must have the same dimensions.";
    if (item.rgba.length !== item.width * item.height * 4) return `Every imported cell must contain exactly ${item.width}×${item.height} RGBA pixels.`;
    for (let index = 0; index < item.rgba.length; index += 1) {
      const channel = item.rgba[index]!;
      if (!Number.isInteger(channel) || channel < 0 || channel > 255) return "Imported RGBA channels must be integer bytes.";
    }
    if (!Number.isInteger(item.slot) || item.slot < 1 || item.slot > 32_767) return "Choose tile slots from 1 through 32767.";
    if (seen.has(item.slot)) return `Tile slot ${item.slot} is assigned more than once in this import.`;
    seen.add(item.slot);
    if (kind === "iso") {
      const cell = packIsoCell(item.rgba, position + 1);
      if (typeof cell === "string") return cell;
      packed.push(cell);
    } else {
      packed.push(null);
    }
  }
  return { kind, width: first.width, height: first.height, packed };
}

function sameCells(left: readonly TileDestinationBatchItem[], right: readonly TileDestinationBatchItem[]): boolean {
  if (left.length !== right.length) return false;
  for (let index = 0; index < left.length; index += 1) {
    const a = left[index]!;
    const b = right[index]!;
    if (a.width !== b.width || a.height !== b.height || a.slot !== b.slot || a.rgba.length !== b.rgba.length) return false;
    for (let pixel = 0; pixel < a.rgba.length; pixel += 1) if (!Object.is(a.rgba[pixel], b.rgba[pixel])) return false;
  }
  return true;
}

const NO_BATCH_CHANGES = "No changes needed; the destination already contains these tiles.";
function preserveEquivalentTstPixels(
  destination: Tileset,
  existing: Tileset["tiles"][number],
  replacement: Tileset["tiles"][number],
  rgba: readonly number[],
): Tileset["tiles"][number] {
  const size = destination.detail.size;
  const bytesPerPixel = destination.detail.bytesPerPixel;
  const existingView = tilesetArtCodec.fields({ ...destination, tiles: [existing] }).tiles[0]!;
  const pixels = replacement.pixels.slice();
  for (let y = 0; y < size; y += 1) {
    for (let x = 0; x < size; x += 1) {
      const rgbaOffset = (y * size + x) * 4;
      const alpha = rgba[rgbaOffset + 3]!;
      if (existingView.pixels[rgbaOffset + 3] !== alpha ||
        (alpha !== 0 && (existingView.pixels[rgbaOffset] !== rgba[rgbaOffset] ||
          existingView.pixels[rgbaOffset + 1] !== rgba[rgbaOffset + 1] ||
          existingView.pixels[rgbaOffset + 2] !== rgba[rgbaOffset + 2]))) continue;
      const storedOffset = (x * size + y) * bytesPerPixel;
      for (let byte = 0; byte < bytesPerPixel; byte += 1) {
        pixels[storedOffset + byte] = existing.pixels[storedOffset + byte]!;
      }
    }
  }
  return { ...replacement, pixels };
}


function prepareBatch(destination: Tileset, items: readonly TileDestinationBatchItem[], shape: BatchShape): { readonly model: Tileset; readonly changed: boolean } | string {
  const size: 16 | 32 = shape.kind === "tst" ? shape.width as 16 | 32 : 32;
  if (shape.kind === "tst" && destination.detail.size !== size) {
    return `The destination uses ${destination.detail.size}×${destination.detail.size} tiles; the imported tiles are ${size}×${size}.`;
  }
  const tiles = destination.tiles.slice();
  const order = items.map((_, index) => index).sort((left, right) => items[left]!.slot - items[right]!.slot);
  const emptyTileset: Tileset = { ...destination, tiles: [] };
  let changed = false;
  for (const index of order) {
    const item = items[index]!;
    if (item.slot > tiles.length + 1) {
      return `Tile slot ${item.slot} leaves a gap; choose existing slots or the next available slot to append.`;
    }
    const append = item.slot === tiles.length + 1;
    if (append && tiles.length >= 32_767) {
      return "The destination already has the maximum of 32767 legacy tile slots.";
    }
    if (shape.kind === "iso") {
      const pixels = shape.packed[index]!;
      const existing = append ? undefined : tiles[item.slot - 1]!.pixels;
      if (existing !== undefined && firstDifference(existing, pixels) === null) continue;
      if (append) tiles.push({ pixels }); else tiles[item.slot - 1] = { pixels };
      changed = true;
      continue;
    }
    const command = { type: "append-tileset-tile" as const, size, rgba: item.rgba };
    const encoded = tilesetArtCodec.apply(emptyTileset, command);
    const rejected = tilesetArtCodec.refuse(encoded, command, emptyTileset);
    if (rejected !== null) return rejected.message;
    const replacement = encoded.tiles[0];
    if (replacement === undefined) return "Could not encode the imported TST tile.";
    const existing = append ? undefined : tiles[item.slot - 1]!;
    const installed = existing === undefined
      ? replacement
      : preserveEquivalentTstPixels(destination, existing, replacement, item.rgba);
    if (existing !== undefined && firstDifference(existing.pixels, installed.pixels) === null) continue;
    if (append) tiles.push(installed); else tiles[item.slot - 1] = installed;
    changed = true;
  }
  return changed ? { model: { ...destination, tiles }, changed: true } : { model: destination, changed: false };
}



function refusal(message: string, code: "invalid-request" | "invalid-path" | "io-error" | "permission-denied" = "invalid-request"): PlatformResult<never> {
  return platformError(code, message);
}

export function createTileDestinationService(options: {
  readonly checkpoint: CheckpointEnvironment;
  readonly layout: ProjectLayout;
  readonly source: Pick<TilesetArtDocument, "identity" | "getSnapshot" | "checkExternal">;
  readonly isCurrent?: () => boolean;
  readonly destinationRefusal?: (path: string) => string | null;
}): TileDestinationService {
  const { checkpoint: env, layout, source, isCurrent, destinationRefusal } = options;
  const { fs, projectId } = env;
  const groups = createCheckpointGroups(env);
  let latestReview: { readonly reviewId: string; readonly sourceRevision: number; readonly sourceTile: number | null; readonly items: readonly TileDestinationBatchItem[] | null; readonly review: TileDestinationReview } | null = null;
  const sourceState = (revision: number, tile: number | null): { readonly snapshot: TilesetArtSnapshot; readonly problem: string | null } => {
    const snapshot = source.getSnapshot();
    if (source.identity.projectId !== projectId) return { snapshot, problem: "The source tileset belongs to a different project." };
    if (snapshot.readOnly !== null) return { snapshot, problem: "A read-only source tileset cannot be imported from." };
    if (snapshot.conflict !== null) return { snapshot, problem: "Resolve the source tileset conflict before importing." };
    if (snapshot.saving) return { snapshot, problem: "Wait for the source tileset save to finish before importing." };
    if (linkFor(layout, "tiles", source.identity.path).inside !== true) return { snapshot, problem: "The source tileset is outside the originating game's Tiles folder." };
    if (snapshot.revision !== revision) return { snapshot, problem: "The source tileset changed after this destination was reviewed." };
    if (tile !== null && (!Number.isInteger(tile) || (tile === -1 ? snapshot.tiles.length !== 0 : tile < 0 || tile >= snapshot.tiles.length))) {
      return { snapshot, problem: "The selected source tile is no longer available." };
    }
    return { snapshot, problem: null };
  };
  const isListedFile = async (path: string): Promise<boolean> => {
    const slash = path.lastIndexOf("/");
    const listed = await fs.listProject(projectId, path.slice(0, slash));
    if (!listed.ok) {
      if (listed.error.code === "not-found") return false;
      throw new Error(listed.error.message);
    }
    const name = path.slice(slash + 1);
    return listed.value.some((entry) => entry.kind === "file" && entry.name === name);
  };
  const unverified = () => refusal("Could not verify the source tileset's saved bytes. Nothing was written.", "io-error");
  const canonicalSourcePath = async (): Promise<string> => {
    const path = await checkpointFilePath((parent) => fs.listProject(projectId, parent), source.identity.path);
    if (linkFor(layout, "tiles", path).inside !== true) throw new Error("The source tileset is outside the originating game's Tiles folder.");
    const stat = await fs.statProject(projectId, path);
    if (!stat.ok) throw new Error(stat.error.message);
    if (stat.value.kind !== "file") throw new Error("The source tileset is not a regular file.");
    if (!await isListedFile(path)) throw new Error(`The source path ${path} does not match the stored filename.`);
    return path;
  };
  const targetPath = (fileName: string, kind: BatchKind = "tst"): string => {
    if (unusableName(fileName) !== null || !(kind === "iso" ? /^[^./\\][^/\\]*\.iso$/i : /^[^./\\][^/\\]*\.tst$/i).test(fileName)) {
      throw new Error(`Choose a valid .${kind} filename directly inside Tiles.`);
    }
    return `${reservedFolder(layout, "tiles")}/${fileName}`;
  };
  const inspect = async (proposedPath: string, kind: BatchKind = "tst"): Promise<{ readonly path: string; readonly bytes: Uint8Array | null; readonly model: Tileset | null }> => {
    const path = await checkpointFilePath((parent) => fs.listProject(projectId, parent), proposedPath);
    const stat = await fs.statProject(projectId, path);
    if (!stat.ok) {
      if (stat.error.code === "not-found") return { path, bytes: null, model: null };
      throw new Error(stat.error.message);
    }
    if (stat.value.kind !== "file") throw new Error(`Destination ${path} is not a regular file.`);
    if (!await isListedFile(path)) throw new Error(`The destination path ${path} does not match the stored filename.`);
    const read = await fs.readProject(projectId, path);
    if (!read.ok) throw new Error(read.error.message);
    if (stat.value.size !== read.value.byteLength) throw new Error(`Destination ${path} changed while it was being read.`);
    const parsed = readTileset(read.value, path);
    if (!parsed.ok) throw new Error(`Destination ${path} is not a valid ${kind === "iso" ? "ISO" : "version-20 TST"}: ${parsed.error.message}`);
    if (kind === "iso") {
      if (parsed.value.version !== 30 || !parsed.value.detail.isometric) throw new Error(`Destination ${path} must be a version-30 detail-150 ISO tileset.`);
    } else if (parsed.value.version !== 20 || parsed.value.detail.isometric) {
      throw new Error(`Destination ${path} must be a regular version-20 TST, not an ISO file.`);
    }
    return { path, bytes: read.value, model: parsed.value };
  };
  const canonicalReview = async (review: TileDestinationReview, sourcePath: string, kind: BatchKind = "tst"): Promise<{ readonly path: string; readonly bytes: Uint8Array | null; readonly model: Tileset | null }> => {
    const slash = review.path.lastIndexOf("/");
    const basename = review.path.slice(slash + 1);
    if (slash < 0 || foldPath(review.path.slice(0, slash)) !== foldPath(reservedFolder(layout, "tiles"))
      || unusableName(basename) !== null || !(kind === "iso" ? /^[^./\\][^/\\]*\.iso$/i : /^[^./\\][^/\\]*\.tst$/i).test(basename)) {
      throw new Error(`Review a .${kind} file directly inside the originating game's Tiles folder.`);
    }
    if (foldPath(review.path) === foldPath(sourcePath)) throw new Error("Choose a destination different from the source tileset.");
    const checked = await inspect(review.path, kind);
    if (checked.path !== review.path) throw new Error("The reviewed destination path changed; review it again.");
    const revision = checked.bytes === null ? null : await env.hash(checked.bytes);
    if (revision !== review.revision || (checked.model?.tiles.length ?? 0) !== review.tileCount) {
      throw new Error("The destination changed after review; review it again.");
    }
    return checked;
  };
  const finalize = async (
    checked: { readonly path: string; readonly bytes: Uint8Array | null },
    encoded: Uint8Array,
    sourceProblem: () => string | null,
    reviewed: TileDestinationReview,
  ): Promise<PlatformResult<TileDestinationReview>> => {
    const guardedBeforeCheckpoint = await env.guard(checked.path, checked.bytes !== null, encoded);
    if (guardedBeforeCheckpoint !== null) return refusal(guardedBeforeCheckpoint, "permission-denied");
    if (isCurrent?.() === false) return refusal("The selected project changed; no tileset was written.");
    const sourceBeforeCheckpoint = sourceProblem();
    if (sourceBeforeCheckpoint !== null) return refusal(sourceBeforeCheckpoint);
    const target: CheckpointTarget = { path: checked.path, bytes: encoded, expectedBefore: checked.bytes };
    const checkpoint = await groups.createNamedCheckpoint("Before importing tile artwork", [target]);
    if (!checkpoint.ok) return refusal(`Could not create a recovery checkpoint: ${checkpoint.error.message}`, "io-error");
    const guarded = await env.guard(checked.path, checked.bytes !== null, encoded);
    if (guarded !== null) return refusal(guarded, "permission-denied");
    const finalSourcePath = await canonicalSourcePath();
    if (await source.checkExternal() === "unknown") return unverified();
    const finalPath = await checkpointFilePath((parent) => fs.listProject(projectId, parent), checked.path);
    if (finalPath !== checked.path) return refusal("The destination path changed after review; no tileset was written.");
    if (foldPath(finalPath) === foldPath(finalSourcePath)) return refusal("Choose a destination different from the source tileset.");
    const namedFile = await isListedFile(finalPath);
    const finalRead = await fs.readProject(projectId, finalPath);
    const finalBytes = finalRead.ok ? finalRead.value : null;
    if (!finalRead.ok && finalRead.error.code !== "not-found") return refusal(finalRead.error.message, "io-error");
    if (finalBytes !== null && !namedFile) return refusal(`The destination path ${finalPath} does not match the stored filename.`);
    const destinationChanged = (checked.bytes === null) !== (finalBytes === null)
      || (checked.bytes !== null && finalBytes !== null && firstDifference(checked.bytes, finalBytes) !== null);
    if (destinationChanged) return refusal("The destination changed after review; no tileset was written.");
    if (isCurrent?.() === false) return refusal("The selected project changed; the checkpoint was kept and no tileset was written.");
    const sourceBeforeWrite = sourceProblem();
    if (sourceBeforeWrite !== null) return refusal(sourceBeforeWrite);
    const destinationProblem = destinationRefusal?.(finalPath) ?? null;
    if (destinationProblem !== null) return refusal(destinationProblem, "permission-denied");
    const write = await fs.writeProject(projectId, finalPath, encoded);
    if (!write.ok) return refusal(`Could not write ${finalPath}: ${write.error.message}`, "io-error");
    return platformOk(reviewed);
  };
  return async (request) => {
    try {
      if (!isTileDestinationRequest(request)) return refusal("The tile destination request is malformed.");

      if (request.action === "review" || request.action === "review-batch") {
        latestReview = null;
        const shape = request.action === "review-batch" ? validateBatch(request.items) : null;
        if (typeof shape === "string") return refusal(shape);
        const items = request.action === "review-batch"
          ? request.items.map((item) => Object.freeze({ width: item.width, height: item.height, slot: item.slot, rgba: Object.freeze([...item.rgba]) }))
          : null;
        const reviewedTile = request.action === "review-batch" ? null : request.sourceTile;
        const sourceProblem = (): string | null => sourceState(request.sourceRevision, reviewedTile).problem;
        if (isCurrent?.() === false) return refusal("The selected project changed; no tileset was written.");
        const sourcePath = await canonicalSourcePath();
        if (await source.checkExternal() === "unknown") return unverified();
        if (isCurrent?.() === false) return refusal("The selected project changed during destination review.");
        const current = sourceState(request.sourceRevision, reviewedTile);
        if (current.problem !== null) return refusal(current.problem);
        let path: string;
        try { path = targetPath(request.fileName, shape?.kind); } catch (error) { return refusal(error instanceof Error ? error.message : String(error), "invalid-path"); }
        if (foldPath(path) === foldPath(sourcePath)) return refusal("Choose a destination different from the source tileset.", "invalid-path");
        const destination = await inspect(path, shape?.kind);
        if (foldPath(destination.path) === foldPath(sourcePath)) return refusal("Choose a destination different from the source tileset.", "invalid-path");
        if (request.action === "review-batch") {
          if (shape === null) return refusal("The batch review is missing its validated tile shape.");
          const size: 16 | 32 = shape.kind === "tst" ? shape.width as 16 | 32 : 32;
          const model = destination.model ?? (shape.kind === "iso"
            ? { version: 30, detail: tilesetDetail(150)!, tiles: [], residue: new Uint8Array() }
            : { version: 20, detail: tilesetDetail(size === 32 ? 1 : 2)!, tiles: [], residue: new Uint8Array() });
          const prepared = prepareBatch(model, items!, shape);
          if (typeof prepared === "string") return refusal(prepared);
        }
        const guarded = await env.guard(destination.path, destination.bytes !== null, destination.bytes);
        if (guarded !== null) return refusal(guarded, "permission-denied");
        if (isCurrent?.() === false || sourceProblem() !== null) {
          return refusal("The source tileset or project changed during destination review.");
        }
        const revision = destination.bytes === null ? null : await env.hash(destination.bytes);
        if (isCurrent?.() === false || sourceProblem() !== null) {
          return refusal("The source tileset or project changed during destination review.");
        }
        const reviewId = env.newId();
        if (reviewId.length === 0) return refusal("The host could not issue a tile destination review token.", "io-error");
        const review = Object.freeze({ reviewId, path: destination.path, revision, tileCount: destination.model?.tiles.length ?? 0 });
        latestReview = { reviewId, sourceRevision: request.sourceRevision, sourceTile: reviewedTile, items, review };
        return platformOk(review);
      }
      if (request.action === "save-batch") {
        return await withTilesetProjectWriteLock(projectId, async () => {
          const issued = latestReview;
          if (issued === null || issued.reviewId !== request.review.reviewId) {
            return refusal("This tile destination review is no longer valid; review the destination again.");
          }
          latestReview = null;
          const reviewedItems = issued.items;
          const reviewedRevision = issued.sourceRevision;
          if (request.sourceRevision !== reviewedRevision || reviewedItems === null || !sameCells(request.items, reviewedItems)
            || request.review.path !== issued.review.path || request.review.revision !== issued.review.revision
            || request.review.tileCount !== issued.review.tileCount) {
            return refusal("The tile destination review does not match the host-issued review.");
          }
          if (isCurrent?.() === false) return refusal("The selected project changed; no tileset was written.");
          const sourcePath = await canonicalSourcePath();
          if (await source.checkExternal() === "unknown") return unverified();
          const latestSource = sourceState(reviewedRevision, null);
          if (latestSource.problem !== null) return refusal(latestSource.problem);
          const shape = validateBatch(reviewedItems);
          if (typeof shape === "string") return refusal(shape);
          const checked = await canonicalReview(issued.review, sourcePath, shape.kind);
          if (foldPath(checked.path) === foldPath(sourcePath)) return refusal("Choose a destination different from the source tileset.");
          const model = checked.model ?? (shape.kind === "iso"
            ? { version: 30, detail: tilesetDetail(150)!, tiles: [], residue: new Uint8Array() }
            : { version: 20, detail: tilesetDetail(shape.width === 32 ? 1 : 2)!, tiles: [], residue: new Uint8Array() });
          if (checked.model === null && issued.review.tileCount !== 0) return refusal("The destination changed after review; review it again.");
          const prepared = prepareBatch(model, reviewedItems, shape);
          if (typeof prepared === "string") return refusal(prepared);
          if (!prepared.changed) return refusal(NO_BATCH_CHANGES);
          const encoded = writeTileset(prepared.model);
          if (!encoded.ok) return refusal(`Could not encode the destination tileset: ${encoded.error.message}`);
          return await finalize(checked, encoded.value, () => sourceState(reviewedRevision, null).problem, issued.review);
        });
      }
      return await withTilesetProjectWriteLock(projectId, async () => {
        const issued = latestReview;
        if (issued === null || issued.reviewId !== request.review.reviewId) {
          return refusal("This tile destination review is no longer valid; review the destination again.");
        }
        latestReview = null;
        if (request.sourceRevision !== issued.sourceRevision || request.sourceTile !== issued.sourceTile
          || request.review.path !== issued.review.path || request.review.revision !== issued.review.revision
          || request.review.tileCount !== issued.review.tileCount) {
          return refusal("The tile destination review does not match the host-issued review.");
        }
        if (isCurrent?.() === false) return refusal("The selected project changed; no tileset was written.");
        const sourcePath = await canonicalSourcePath();
        if (await source.checkExternal() === "unknown") return unverified();
        const latestSource = sourceState(request.sourceRevision, request.sourceTile);
        if (latestSource.problem !== null) return refusal(latestSource.problem);
        const checked = await canonicalReview(request.review, sourcePath);
        if (foldPath(checked.path) === foldPath(sourcePath)) return refusal("Choose a destination different from the source tileset.");
        const size = latestSource.snapshot.tileSize;
        if (request.rgba.length !== size * size * 4) return refusal(`The imported tile must contain exactly ${size}×${size} RGBA pixels.`);
        for (let index = 0; index < request.rgba.length; index += 1) {
          const channel = request.rgba[index]!;
          if (!Number.isInteger(channel) || channel < 0 || channel > 255) return refusal("Imported RGBA channels must be integer bytes.");
        }
        if (!Number.isInteger(request.slot) || request.slot < 1 || request.slot > 32_767) {
          return refusal("Choose a tile slot from 1 through 32767.");
        }
        let model: Tileset;
        if (checked.model === null) {
          if (request.review.tileCount !== 0 || request.slot !== 1) return refusal("A new tileset starts with tile slot 1.");
          const detail = tilesetDetail(size === 32 ? 1 : 2)!;
          model = { version: 20, detail, tiles: [], residue: new Uint8Array() };
        } else {
          model = checked.model;
          if (model.detail.size !== size) return refusal(`The destination uses ${model.detail.size}×${model.detail.size} tiles; the imported tile is ${size}×${size}.`);
          if (request.slot > model.tiles.length + 1) return refusal("Choose an existing tile slot or the next available slot to append.");
        }
        const append = request.slot === model.tiles.length + 1;
        if (append && model.tiles.length >= 32_767) return refusal("The destination already has the maximum of 32767 legacy tile slots.");
        const command = append
          ? { type: "append-tileset-tile" as const, size, rgba: request.rgba }
          : { type: "paint-tileset-pixels" as const, tile: request.slot - 1, changes: Array.from({ length: size * size }, (_, pixel): TilesetPixelChange => ({ x: pixel % size, y: Math.floor(pixel / size), rgba: request.rgba.slice(pixel * 4, pixel * 4 + 4) as [number, number, number, number] })) };
        const changed = tilesetArtCodec.apply(model, command);
        const rejected = tilesetArtCodec.refuse(changed, command, model);
        if (rejected !== null) {
          if (command.type === "paint-tileset-pixels" && rejected.message === "The gesture does not change any tile pixels.") {
            return platformOk(issued.review);
          }
          return refusal(rejected.message);
        }
        const encoded = writeTileset(changed);
        if (!encoded.ok) return refusal(`Could not encode the destination tileset: ${encoded.error.message}`);
        return await finalize(checked, encoded.value, () => sourceState(request.sourceRevision, request.sourceTile).problem, issued.review);
      });
    } catch (error) {
      return refusal(error instanceof Error ? error.message : String(error), "io-error");
    }
  };
}
