import { foldPath, readTileset, tilesetDetail, writeTileset, type Tileset } from "@tk-reawakened/core";
import { firstDifference } from "./binary-document.ts";
import { platformError, platformOk, type PlatformResult } from "@tk-reawakened/platform-services";
import { createCheckpointGroups, checkpointFilePath, type CheckpointEnvironment } from "./checkpoint-groups.ts";
import { withTilesetProjectWriteLock } from "./project-path-write-lock.ts";
import { linkFor, reservedFolder, unusableName, type ProjectLayout } from "./reserved-folders.ts";
import { tilesetArtCodec, type TilesetArtDocument, type TilesetArtSnapshot, type TilesetPixelChange } from "./tileset-art-document.ts";

export interface TileDestinationReview {
  readonly reviewId: string;
  readonly path: string;
  readonly revision: string | null;
  readonly tileCount: number;
}

export type TileDestinationRequest =
  | { readonly action: "review"; readonly fileName: string; readonly sourceRevision: number; readonly sourceTile: number }
  | { readonly action: "save"; readonly review: TileDestinationReview; readonly sourceRevision: number; readonly sourceTile: number; readonly slot: number; readonly rgba: readonly number[] };

export type TileDestinationService = (request: TileDestinationRequest) => Promise<PlatformResult<TileDestinationReview>>;

export function isTileDestinationRequest(value: unknown): value is TileDestinationRequest {
  if (typeof value !== "object" || value === null || !("action" in value)) return false;
  if (value.action === "review") {
    return "fileName" in value && typeof value.fileName === "string"
      && "sourceRevision" in value && typeof value.sourceRevision === "number" && Number.isInteger(value.sourceRevision)
      && "sourceTile" in value && typeof value.sourceTile === "number" && Number.isInteger(value.sourceTile);
  }
  if (value.action !== "save" || !("review" in value) || typeof value.review !== "object" || value.review === null
    || !("sourceRevision" in value) || typeof value.sourceRevision !== "number" || !Number.isInteger(value.sourceRevision)
    || !("sourceTile" in value) || typeof value.sourceTile !== "number" || !Number.isInteger(value.sourceTile)
    || !("slot" in value) || typeof value.slot !== "number" || !Number.isInteger(value.slot)
    || !("rgba" in value) || !Array.isArray(value.rgba) || value.rgba.length > 32 * 32 * 4) return false;
  for (let index = 0; index < value.rgba.length; index += 1) {
    const channel: unknown = value.rgba[index];
    if (!Object.prototype.hasOwnProperty.call(value.rgba, index) || typeof channel !== "number") return false;
  }
  const review = value.review;
  return "reviewId" in review && typeof review.reviewId === "string"
    && "path" in review && typeof review.path === "string"
    && "revision" in review && (review.revision === null || typeof review.revision === "string")
    && "tileCount" in review && typeof review.tileCount === "number" && Number.isInteger(review.tileCount);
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
  let latestReview: { readonly reviewId: string; readonly sourceRevision: number; readonly sourceTile: number; readonly review: TileDestinationReview } | null = null;
  const sourceState = (revision: number, tile: number): { readonly snapshot: TilesetArtSnapshot; readonly problem: string | null } => {
    const snapshot = source.getSnapshot();
    if (source.identity.projectId !== projectId) return { snapshot, problem: "The source tileset belongs to a different project." };
    if (snapshot.readOnly !== null) return { snapshot, problem: "A read-only source tileset cannot be imported from." };
    if (snapshot.conflict !== null) return { snapshot, problem: "Resolve the source tileset conflict before importing." };
    if (snapshot.saving) return { snapshot, problem: "Wait for the source tileset save to finish before importing." };
    if (linkFor(layout, "tiles", source.identity.path).inside !== true) return { snapshot, problem: "The source tileset is outside the originating game's Tiles folder." };
    if (snapshot.revision !== revision) return { snapshot, problem: "The source tileset changed after this destination was reviewed." };
    if (!Number.isInteger(tile) || (tile === -1 ? snapshot.tiles.length !== 0 : tile < 0 || tile >= snapshot.tiles.length)) {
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
  const targetPath = (fileName: string): string => {
    if (unusableName(fileName) !== null || !/^[^./\\][^/\\]*\.tst$/i.test(fileName)) {
      throw new Error("Choose a valid .tst filename directly inside Tiles.");
    }
    return `${reservedFolder(layout, "tiles")}/${fileName}`;
  };
  const inspect = async (proposedPath: string): Promise<{ readonly path: string; readonly bytes: Uint8Array | null; readonly model: Tileset | null }> => {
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
    if (!parsed.ok) throw new Error(`Destination ${path} is not a valid version-20 TST: ${parsed.error.message}`);
    if (parsed.value.version !== 20 || parsed.value.detail.isometric) throw new Error(`Destination ${path} must be a regular version-20 TST, not an ISO file.`);
    return { path, bytes: read.value, model: parsed.value };
  };
  const canonicalReview = async (review: TileDestinationReview, sourcePath: string): Promise<{ readonly path: string; readonly bytes: Uint8Array | null; readonly model: Tileset | null }> => {
    const slash = review.path.lastIndexOf("/");
    const basename = review.path.slice(slash + 1);
    if (slash < 0 || foldPath(review.path.slice(0, slash)) !== foldPath(reservedFolder(layout, "tiles"))
      || unusableName(basename) !== null || !/^[^./\\][^/\\]*\.tst$/i.test(basename)) {
      throw new Error("Review a .tst file directly inside the originating game's Tiles folder.");
    }
    if (foldPath(review.path) === foldPath(sourcePath)) throw new Error("Choose a destination different from the source tileset.");
    const checked = await inspect(review.path);
    if (checked.path !== review.path) throw new Error("The reviewed destination path changed; review it again.");
    const revision = checked.bytes === null ? null : await env.hash(checked.bytes);
    if (revision !== review.revision || (checked.model?.tiles.length ?? 0) !== review.tileCount) {
      throw new Error("The destination changed after review; review it again.");
    }
    return checked;
  };
  return async (request) => {
    try {
      if (!isTileDestinationRequest(request)) return refusal("The tile destination request is malformed.");

      if (request.action === "review") {
        latestReview = null;
        if (isCurrent?.() === false) return refusal("The selected project changed; no tileset was written.");
        const sourcePath = await canonicalSourcePath();
        if (await source.checkExternal() === "unknown") return unverified();
        if (isCurrent?.() === false) return refusal("The selected project changed during destination review.");
        const current = sourceState(request.sourceRevision, request.sourceTile);
        if (current.problem !== null) return refusal(current.problem);
        let path: string;
        try { path = targetPath(request.fileName); } catch (error) { return refusal(error instanceof Error ? error.message : String(error), "invalid-path"); }
        if (foldPath(path) === foldPath(sourcePath)) return refusal("Choose a destination different from the source tileset.", "invalid-path");
        const destination = await inspect(path);
        if (foldPath(destination.path) === foldPath(sourcePath)) return refusal("Choose a destination different from the source tileset.", "invalid-path");
        const guarded = await env.guard(destination.path, destination.bytes !== null, destination.bytes);
        if (guarded !== null) return refusal(guarded, "permission-denied");
        if (isCurrent?.() === false || sourceState(request.sourceRevision, request.sourceTile).problem !== null) {
          return refusal("The source tileset or project changed during destination review.");
        }
        const revision = destination.bytes === null ? null : await env.hash(destination.bytes);
        if (isCurrent?.() === false || sourceState(request.sourceRevision, request.sourceTile).problem !== null) {
          return refusal("The source tileset or project changed during destination review.");
        }
        const reviewId = env.newId();
        if (reviewId.length === 0) return refusal("The host could not issue a tile destination review token.", "io-error");
        const review = Object.freeze({ reviewId, path: destination.path, revision, tileCount: destination.model?.tiles.length ?? 0 });
        latestReview = { reviewId, sourceRevision: request.sourceRevision, sourceTile: request.sourceTile, review };
        return platformOk(review);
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
        const guardedBeforeCheckpoint = await env.guard(checked.path, checked.bytes !== null, encoded.value);
        if (guardedBeforeCheckpoint !== null) return refusal(guardedBeforeCheckpoint, "permission-denied");
        if (isCurrent?.() === false) return refusal("The selected project changed; no tileset was written.");
        const sourceBeforeCheckpoint = sourceState(request.sourceRevision, request.sourceTile);
        if (sourceBeforeCheckpoint.problem !== null) return refusal(sourceBeforeCheckpoint.problem);
        const checkpoint = await groups.beginReviewedWrite(checked.path, checked.bytes, "Before importing tile artwork");
        if (!checkpoint.ok) return refusal(`Could not create a recovery checkpoint: ${checkpoint.error.message}`, "io-error");
        const guarded = await env.guard(checked.path, checked.bytes !== null, encoded.value);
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
        const sourceBeforeWrite = sourceState(request.sourceRevision, request.sourceTile);
        if (sourceBeforeWrite.problem !== null) return refusal(sourceBeforeWrite.problem);
        const destinationProblem = destinationRefusal?.(finalPath) ?? null;
        if (destinationProblem !== null) return refusal(destinationProblem, "permission-denied");
        const write = await fs.writeProject(projectId, finalPath, encoded.value);
        if (!write.ok) return refusal(`Could not write ${finalPath}: ${write.error.message}`, "io-error");
        const receipt = await groups.registerWritten(checkpoint.value.id, finalPath, encoded.value);
        if (!receipt.ok) return refusal(`${finalPath} was saved, but recovery could not record the write: ${receipt.error.message}`, "io-error");
        return platformOk(issued.review);
      });
    } catch (error) {
      return refusal(error instanceof Error ? error.message : String(error), "io-error");
    }
  };
}
