import { utf8Decode, utf8Encode } from "@tk-reawakened/core";
import { documentId, foldId, readTileset, TILE_CONTRACT, TILE_VERSION, TILESET_CONTRACT, TILESET_VERSION, writeArtworkSource, writeTile, writeTileset, type ArtworkSource, type NativeTile, type Tileset } from "@tk-reawakened/native-data";
import { platformError, platformOk, type DirectoryEntry, type FileSystemService, type PlatformResult, type ReadSignal } from "@tk-reawakened/platform-services";
import { prepareManagedArtworkSource, type ArtworkSourceInput } from "./artwork-source-preview.ts";
import type { CheckpointCreationAuthority, CheckpointGroup, CheckpointGroups, CheckpointTarget } from "./checkpoint-groups.ts";
import { nativeBrushCreationAuthority } from "./native-region-brush-authority.ts";
import { prepareNativeRegionBrush } from "./native-region-brush.ts";
import { withTilesetProjectWriteLock } from "./project-path-write-lock.ts";
import { reservedFolder, unusableName, type ProjectLayout } from "./reserved-folders.ts";
import { withSceneBuildProjectWrite, type SceneBuildOwnershipReader } from "./scene-build-ownership.ts";
import type { SceneInputStateCheck } from "./scene-input-state.ts";

export type NativeRegionBrushStorage = Pick<FileSystemService, "listProject" | "readProjectBounded">;
export interface NativeRegionBrushFile {
  readonly path: string;
  readonly bytes: Uint8Array;
  readonly dependsOn: readonly string[];
}
export interface NativeRegionBrushFiles {
  readonly tilesetPath: string;
  readonly artworkPath: string;
  readonly outputTarget: string;
  readonly width: number;
  readonly height: number;
  readonly files: readonly NativeRegionBrushFile[];
}

/** Lightweight disclosure of destinations and footprint; it allocates no document bytes. */
export function planNativeRegionBrushLayout(
  cropSize: readonly [number, number],
  tilesetPath: string,
): PlatformResult<Omit<NativeRegionBrushFiles, "files">> {
  if (!/(?:^|\/)tiles\/[^/]+\.tkrtst$/i.test(tilesetPath)) return platformError("invalid-path", "Choose a new native brush in this game's Tiles folder.");
  const name = tilesetPath.slice(tilesetPath.lastIndexOf("/") + 1, -7);
  if (unusableName(name) !== null) return platformError("invalid-path", "Choose a new native brush filename.");
  const [cropWidth, cropHeight] = cropSize;
  if (![cropWidth, cropHeight].every((value) => Number.isSafeInteger(value) && value > 0 && value <= 8192)) {
    return platformError("invalid-request", "The saved artwork region must have positive dimensions within the artwork canvas limit.");
  }
  const width = Math.ceil(cropWidth / 32);
  const height = Math.ceil(cropHeight / 32);
  if (width * height > 4096) return platformError("invalid-request", "The brush would exceed the artwork limit of 4,096 named regions.");
  const base = tilesetPath.slice(0, -7);
  const artworkPath = `${base}/source.tkrart`;
  const outputTarget = `${base}.tst`;
  return platformOk({ tilesetPath, artworkPath, outputTarget, width, height });
}

/** A recipe and native references, never copied artwork or a generated legacy bitmap. */
export function planNativeRegionBrushFiles(options: {
  readonly sourcePath: string;
  readonly frameId: string;
  readonly regionId: string;
  readonly cropSize: readonly [number, number];
  readonly tilesetPath: string;
}): PlatformResult<NativeRegionBrushFiles> {
  const layout = planNativeRegionBrushLayout(options.cropSize, options.tilesetPath);
  if (!layout.ok) return layout;
  const { tilesetPath, artworkPath, outputTarget, width, height } = layout.value;
  const base = tilesetPath.slice(0, -7);
  const name = tilesetPath.slice(tilesetPath.lastIndexOf("/") + 1, -7);
  const frameId = "brush-frame";
  const regions: ArtworkSource["regions"][number][] = [];
  const rectangles: ArtworkSource["frames"][number]["regions"][number][] = [];
  for (let y = 0; y < height; y += 1) for (let x = 0; x < width; x += 1) {
    const regionId = `cell-${x + 1}-${y + 1}`;
    regions.push({ id: regionId, name: `${name} (${x + 1}, ${y + 1})` });
    rectangles.push({ region: regionId, rect: [x * 32, y * 32, 32, 32] });
  }
  const artwork: ArtworkSource = {
    canvas: [width * 32, height * 32], layers: [], regions,
    frames: [{ id: frameId, name, durationMs: 100, cels: [], regions: rectangles,
      recipe: { inputs: [{ sample: { source: options.sourcePath, frame: options.frameId, region: options.regionId }, offset: [0, 0] }] }, overrides: [] }],
    retired: { layers: [], frames: [], regions: [] },
  };
  const source = writeArtworkSource(artwork);
  if (!source.ok) return platformError("invalid-request", source.problems.map(({ message }) => message).join("; "));
  const tiles: Tileset["tiles"][number][] = [];
  const slots: Tileset["outputBinding"]["slots"][number][] = [];
  const tileFiles: NativeRegionBrushFile[] = [];
  for (const region of regions) {
    const tilePath = `${base}/${region.id}.tkrtle`;
    const tile: NativeTile = {
      contract: TILE_CONTRACT, version: TILE_VERSION, name: region.name, projection: "2d", role: "decorative",
      visual: { transparent: { mode: "alpha" }, sample: { source: artworkPath, frame: frameId, region: region.id } },
    };
    const encoded = writeTile(tile);
    if (!encoded.ok) return platformError("invalid-request", encoded.problems.map(({ message }) => message).join("; "));
    tileFiles.push({ path: tilePath, bytes: utf8Encode(encoded.text), dependsOn: [artworkPath] });
    tiles.push({ tile: tilePath });
    slots.push({ slot: slots.length + 1, tile: tilePath });
  }
  const tileset = writeTileset({
    contract: TILESET_CONTRACT, version: TILESET_VERSION, name,
    expects: { projection: "2d", cellSize: [32, 32] }, tiles,
    outputBinding: { target: `Tiles/${name}.tst`, detail: 1, slots },
  });
  if (!tileset.ok) return platformError("invalid-request", tileset.problems.map(({ message }) => message).join("; "));
  return platformOk({ tilesetPath, artworkPath, outputTarget, width, height, files: [
    { path: artworkPath, bytes: utf8Encode(source.text), dependsOn: [] },
    ...tileFiles,
    { path: tilesetPath, bytes: utf8Encode(tileset.text), dependsOn: [artworkPath, ...tileFiles.map(({ path }) => path)] },
  ] });
}

/** Read-only staging for validating the exact proposed graph before creating its first file. */
export function stageNativeRegionBrushFiles(fs: NativeRegionBrushStorage, projectId: string, files: readonly NativeRegionBrushFile[]): NativeRegionBrushStorage {
  const proposed = new Map(files.map(({ path, bytes }) => [path, bytes]));
  const directories = new Map<string, Map<string, DirectoryEntry>>();
  for (const { path } of files) {
    const parts = path.split("/");
    let parent = "";
    for (let index = 0; index < parts.length; index += 1) {
      const name = parts[index]!;
      let children = directories.get(parent);
      if (children === undefined) { children = new Map(); directories.set(parent, children); }
      children.set(name, { name, kind: index === parts.length - 1 ? "file" : "directory" });
      parent = parent === "" ? name : `${parent}/${name}`;
    }
  }
  return {
    async listProject(requested, path) {
      if (requested !== projectId) return platformError("unavailable", "The brush's project is unavailable.");
      const listed = await fs.listProject(projectId, path);
      if (!listed.ok && listed.error.code !== "not-found") return listed;
      const extra = directories.get(path);
      if (extra === undefined) return listed;
      const merged = new Map((listed.ok ? listed.value : []).map((entry) => [entry.name, entry]));
      // Keep actual kinds, and keep differently-cased names distinct so the normal path validator refuses them.
      for (const [name, entry] of extra) if (!merged.has(name)) merged.set(name, entry);
      return platformOk([...merged.values()]);
    },
    async readProjectBounded(requested, path, maxBytes, signal) {
      if (requested !== projectId || signal.aborted) return platformError("unavailable", "The brush request is no longer active.");
      const bytes = proposed.get(path);
      if (bytes !== undefined) {
        if (bytes.byteLength > maxBytes) return platformError("invalid-request", `${path} exceeds its bounded read allowance.`);
        return platformOk(bytes);
      }
      return fs.readProjectBounded(projectId, path, maxBytes, signal);
    },
  };
}

export interface NativeRegionBrushCreation {
  readonly tilesetPath: string;
  readonly artworkPath: string;
  readonly width: number;
  readonly height: number;
  /** Inspect every receipt; a captured group can have failed, uncertain and unattempted files. */
  readonly checkpoint: CheckpointGroup;
}
export interface NativeRegionBrushCreationOptions {
  readonly fs: NativeRegionBrushStorage;
  readonly projectId: string;
  readonly layout: ProjectLayout;
  readonly checkpoints: Pick<CheckpointGroups, "createOnly">;
  readonly ownership: SceneBuildOwnershipReader;
  readonly sourcePath: string;
  readonly frameId: string;
  readonly regionId: string;
  readonly fileName: string;
  readonly signal: ReadSignal;
  readonly checkInputState: SceneInputStateCheck | null;
  readonly isCurrent: () => boolean;
  readonly expectedSourceText: string;
  readonly checkScope: (() => Promise<string | null>) | null;
}

const identity = (path: string): string => foldId(documentId(path));
const describe = (error: unknown): string => error instanceof Error ? error.message : String(error);
async function prepareCreationArtwork(options: {
  readonly fs: NativeRegionBrushStorage;
  readonly projectId: string;
  readonly sourcePath: string;
  readonly frameId: string;
  readonly regionId: string;
  readonly signal: ReadSignal;
  readonly expectedSourceText: string;
}): Promise<{ readonly ok: false; readonly message: string } | { readonly ok: true; readonly sourcePath: string; readonly cropSize: readonly [number, number]; readonly inputs: ReadonlyMap<string, ArtworkSourceInput> }> {
  const sourceIdentity = identity(options.sourcePath);
  const sourceFs: NativeRegionBrushStorage = {
    ...options.fs,
    async readProjectBounded(projectId, path, maxBytes, signal) {
      const read = await options.fs.readProjectBounded(projectId, path, maxBytes, signal);
      if (read.ok && identity(path) === sourceIdentity && utf8Decode(read.value) !== options.expectedSourceText) {
        return platformError("unavailable", `${path} changed from the accepted source document before brush creation.`);
      }
      return read;
    },
  };
  const source = await prepareManagedArtworkSource({ ...options, fs: sourceFs });
  if (!source.ok) return source;
  const crop = source.resolveRegion(options.frameId, options.regionId);
  if (!crop.ok) return crop;
  return { ok: true, sourcePath: source.sourcePath, cropSize: [crop.rect[2], crop.rect[3]], inputs: new Map(source.inputs) };
}

/** No overwrite, rollback or automatic selection: publish one recoverable group of native references. */
export function createNativeRegionBrush(options: NativeRegionBrushCreationOptions): Promise<PlatformResult<NativeRegionBrushCreation>> {
  const { fs: storage, projectId, checkpoints, ownership, sourcePath, frameId, regionId, fileName, signal, checkInputState, isCurrent, expectedSourceText, checkScope } = options;
  const projectFolder = options.layout.projectFolder;
  const name = fileName.trim().replace(/\.tkrtst$/i, "");
  if (unusableName(name) !== null) return Promise.resolve(platformError("invalid-path", "Choose a new native brush filename."));
  const { fs, active, requireActive, scopeRefusal, canonical, absence, inputRefusal, verifyInputs, claimRefusal } = nativeBrushCreationAuthority({
    fs: storage, projectId, projectFolder, ownership, signal, checkInputState, isCurrent, checkScope,
  });
  return withTilesetProjectWriteLock(projectId, () => withSceneBuildProjectWrite(projectId, async () => {
    try {
      requireActive();
      const scope = await scopeRefusal();
      if (scope !== null) return platformError("unavailable", scope);
      const initialRefusal = inputRefusal([sourcePath]);
      if (initialRefusal !== null) return platformError("unavailable", initialRefusal);
      const source = await prepareCreationArtwork({ fs, projectId, sourcePath, frameId, regionId, signal, expectedSourceText });
      if (!source.ok) return platformError("invalid-request", source.message);
      requireActive();
      const destination = await canonical(`${reservedFolder({ projectFolder }, "tiles")}/${name}.tkrtst`);
      const planned = planNativeRegionBrushFiles({ sourcePath: source.sourcePath, frameId, regionId, cropSize: source.cropSize, tilesetPath: destination });
      if (!planned.ok) return planned;
      const plan = planned.value;
      const reservedTiles = new Set(plan.files.filter(({ path }) => /\.tkrtle$/i.test(path)).map(({ path }) => identity(path)));
      for (const { path } of plan.files) {
        const refused = await absence(path);
        if (refused !== null) return platformError("invalid-path", refused);
      }
      const output = await canonical(plan.outputTarget);
      const claimed = await claimRefusal(output, plan.tilesetPath, reservedTiles);
      if (claimed !== null) return platformError("invalid-path", claimed);
      // Validate the new root together with its original closure, and run the real target encoder before any publication.
      const prepared = await prepareNativeRegionBrush({
        fs: stageNativeRegionBrushFiles(fs, projectId, plan.files), projectId, projectFolder, tilesetPath: plan.tilesetPath, signal, checkInputState,
      });
      if (!prepared.ok) return platformError("invalid-request", prepared.message);
      const guard = async (): Promise<string | null> => {
        const scope = await scopeRefusal();
        if (scope !== null) return scope;
        const claimed = await claimRefusal(output, plan.tilesetPath, reservedTiles);
        return claimed ?? await verifyInputs(source.inputs);
      };
      const refused = await guard();
      if (refused !== null) return platformError("unavailable", refused);
      const saved = await checkpoints.createOnly(plan.files.map((file) => ({ ...file, expectedBefore: null })), guard, active, "native-region-brush");
      if (!saved.ok) return saved;
      return platformOk({ tilesetPath: plan.tilesetPath, artworkPath: plan.artworkPath, width: plan.width, height: plan.height, checkpoint: saved.value });
    } catch (error) { return platformError(active() ? "invalid-request" : "unavailable", describe(error)); }
  }));
}

/** Retry is fresh intent: validate the recorded native files against today's saved graph before resuming. */
export async function revalidateNativeRegionBrushCreation(options: {
  readonly fs: NativeRegionBrushStorage;
  readonly projectId: string;
  readonly projectFolder: string;
  readonly ownership: SceneBuildOwnershipReader;
  readonly targets: readonly CheckpointTarget[];
  readonly signal: ReadSignal;
  readonly checkInputState: SceneInputStateCheck | null;
  readonly isCurrent: () => boolean;
  readonly checkScope: (() => Promise<string | null>) | null;
}): Promise<CheckpointCreationAuthority> {
  const { fs: storage, projectId, projectFolder: requestedProjectFolder, ownership, targets, signal, checkInputState, isCurrent, checkScope } = options;
  const files: NativeRegionBrushFile[] = targets.map(({ path, bytes, dependsOn }) => {
    if (bytes === null || !/\.(tkrart|tkrtle|tkrtst)$/i.test(path)) throw new Error("The recovery group is not a native region brush creation.");
    return { path, bytes, dependsOn: dependsOn ?? [] };
  });
  const palettes = files.filter(({ path }) => /\.tkrtst$/i.test(path));
  const artwork = files.filter(({ path }) => /\.tkrart$/i.test(path));
  if (palettes.length !== 1 || artwork.length !== 1) throw new Error("A native brush recovery group must contain one tileset and one derived artwork source.");
  const palette = palettes[0]!;
  const parsed = readTileset(utf8Decode(palette.bytes));
  if (!parsed.ok) throw new Error(parsed.problems.map(({ message }) => message).join("; "));
  const projectFolder = requestedProjectFolder.replace(/\\/g, "/").replace(/^\/+|\/+$/g, "");
  if (files.some(({ path }) => {
    const normalized = path.replace(/\\/g, "/");
    return projectFolder === "" ? /^Game\/[^/]+\//i.test(normalized) : !identity(normalized).startsWith(`${identity(projectFolder)}/`);
  })) throw new Error("Native brush recovery files must belong to one game.");
  const reservedTiles = new Set(files.filter(({ path }) => /\.tkrtle$/i.test(path)).map(({ path }) => identity(path)));
  if (reservedTiles.size !== parsed.tileset.tiles.length || parsed.tileset.tiles.some(({ tile }) => !reservedTiles.has(identity(tile)))) {
    throw new Error("The recovery group's tile files do not match its native tileset.");
  }
  const { fs, active, scopeRefusal, canonical, claimRefusal } = nativeBrushCreationAuthority({ fs: storage, projectId, projectFolder, ownership, signal, checkInputState, isCurrent, checkScope });
  const initialScope = await scopeRefusal();
  if (initialScope !== null) throw new Error(initialScope);
  const staged = stageNativeRegionBrushFiles(fs, projectId, files);
  const prepared = await prepareNativeRegionBrush({ fs: staged, projectId, projectFolder, tilesetPath: palette.path, signal, checkInputState });
  if (!prepared.ok) throw new Error(prepared.message);
  if (identity(prepared.brush.sourcePath) !== identity(artwork[0]!.path)) throw new Error("The recovery group's derived artwork does not match its native tiles.");
  const output = await canonical([projectFolder, parsed.tileset.outputBinding.target].filter(Boolean).join("/"));
  const guard = async (): Promise<string | null> => {
    const scope = await scopeRefusal();
    if (scope !== null) return scope;
    const claimed = await claimRefusal(output, palette.path, reservedTiles);
    if (claimed !== null) return claimed;
    const current = await prepared.revalidate(options.signal);
    return current.ok ? null : current.message;
  };
  const refused = await guard();
  if (refused !== null) throw new Error(refused);
  return { guard, isCurrent: active };
}
