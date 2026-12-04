import { type DecodedTexture, utf8Decode } from "@tk-reawakened/core";
import { documentId, foldId, readTile, readTileset, type NativeTile, type Tileset } from "@tk-reawakened/native-data";
import type { FileSystemService, ReadSignal } from "@tk-reawakened/platform-services";
import { prepareManagedArtworkSource } from "./artwork-source-preview.ts";
import { RESERVED_NON_CONTENT, sha256Hex } from "./document-history.ts";
import type { SceneInputStateCheck } from "./scene-input-state.ts";
import { planSceneTileSlots, type SceneTileSlot } from "./scene-tile-slots.ts";

export type NativeRegionBrushCell = { readonly x: number; readonly y: number; readonly tilePath: string };
export type NativeRegionBrush = {
  readonly tilesetPath: string;
  readonly sourcePath: string;
  readonly frameId: string;
  /** Complete footprint in 32-pixel cells, including sparse holes. */
  readonly width: number;
  readonly height: number;
  readonly cells: readonly NativeRegionBrushCell[];
  readonly picture: DecodedTexture;
};
export type NativeRegionBrushEvidence = { readonly path: string; readonly sha256: string; readonly byteLength: number; readonly readLimit: number | null };
export type NativeRegionBrushCheck = { readonly ok: true } | { readonly ok: false; readonly message: string };
export type NativeRegionBrushPreparation =
  | { readonly ok: false; readonly message: string }
  | { readonly ok: true; readonly brush: NativeRegionBrush; readonly evidence: readonly NativeRegionBrushEvidence[]; revalidate(signal: ReadSignal): Promise<NativeRegionBrushCheck> };
export type PrepareNativeRegionBrushOptions = {
  readonly projectId: string;
  readonly projectFolder: string;
  readonly tilesetPath: string;
  readonly fs: Pick<FileSystemService, "listProject" | "readProjectBounded">;
  readonly signal: ReadSignal;
  readonly checkInputState: SceneInputStateCheck | null;
};
type Inventory = { readonly tilesets: ReadonlyMap<string, Tileset>; readonly tiles: ReadonlyMap<string, NativeTile>; readonly files: ReadonlyMap<string, string>; readonly fingerprints: readonly NativeRegionBrushEvidence[] };
const fold = (path: string): string => foldId(documentId(path));
const MAX_NATIVE_DOCUMENT_BYTES = 4 * 1024 * 1024;
const failure = (message: string): NativeRegionBrushPreparation => ({ ok: false, message });
function assertLive(signal: ReadSignal): void { if (signal.aborted) throw new Error("Native brush preparation was cancelled."); }

export async function listNativeBrushFiles(options: { readonly projectId: string; readonly projectFolder: string; readonly fs: Pick<FileSystemService, "listProject">; readonly signal: ReadSignal }): Promise<{ readonly ok: true; readonly paths: readonly string[] } | { readonly ok: false; readonly message: string }> {
  try {
    if (options.projectFolder.startsWith("/") || options.projectFolder.includes("\\")) throw new Error(`Unsafe project folder ${options.projectFolder}.`);
    const list = async (folder: string) => {
      assertLive(options.signal);
      const result = await options.fs.listProject(options.projectId, folder);
      assertLive(options.signal);
      if (!result.ok) throw new Error(`Cannot inventory ${folder || "the project"}: ${result.error.message}`);
      return result.value;
    };
    const findDirectory = async (parent: string, requested: string): Promise<string | null> => {
      const entries = await list(parent);
      const matches = entries.filter((entry) => fold(entry.name) === fold(requested));
      if (matches.length > 1) throw new Error(`${parent || "Project root"} has colliding entries named ${requested}.`);
      const entry = matches[0];
      if (entry === undefined) return null;
      if (entry.kind === "link") throw new Error(`Cannot safely inventory symbolic link ${parent ? `${parent}/` : ""}${entry.name}.`);
      if (entry.kind !== "directory") throw new Error(`${parent ? `${parent}/` : ""}${entry.name} is not a directory.`);
      return parent ? `${parent}/${entry.name}` : entry.name;
    };
    let base = "";
    for (const part of options.projectFolder.split("/").filter(Boolean)) {
      if (part === "." || part === ".." || /[\u0000-\u001f\u007f]/.test(part)) throw new Error(`Unsafe project folder ${options.projectFolder}.`);
      const next = await findDirectory(base, part);
      if (next === null) throw new Error(`Project folder ${options.projectFolder} is missing.`);
      base = next;
    }
    const files = new Map<string, string>();
    const knownPaths = new Map<string, string>();
    const pending = [base];
    while (pending.length > 0) {
      assertLive(options.signal);
      const folder = pending.pop()!;
      for (const entry of await list(folder)) {
        const path = folder ? `${folder}/${entry.name}` : entry.name;
        const key = fold(path);
        if (folder === base && (RESERVED_NON_CONTENT.some((reserved) => fold(reserved) === fold(entry.name)) || (base === "" && ["game", ".git", "node_modules"].includes(fold(entry.name))))) continue;
        if (!/^[^/\\]+$/.test(entry.name) || entry.name === "." || entry.name === ".." || /[\u0000-\u001f\u007f]/.test(path)) throw new Error(`Unsafe project entry ${path}.`);
        const collision = knownPaths.get(key);
        if (collision !== undefined) throw new Error(`${path} collides with ${collision}.`);
        knownPaths.set(key, path);
        if (entry.kind === "link") throw new Error(`Cannot safely inventory symbolic link ${path}.`);
        if (entry.kind === "directory") pending.push(path);
        else if (entry.kind === "file" && /\.(?:tkrtst|tkrtle)$/i.test(path)) files.set(key, path);
      }
    }
    return { ok: true, paths: [...files.values()].sort() };
  } catch (error) {
    return { ok: false, message: error instanceof Error ? error.message : String(error) };
  }
}

async function projectInventory(options: PrepareNativeRegionBrushOptions): Promise<Inventory> {
  const listed = await listNativeBrushFiles(options);
  if (!listed.ok) throw new Error(listed.message);
  const files = new Map(listed.paths.map((path) => [fold(path), path]));
  const tilesets = new Map<string, Tileset>();
  const tiles = new Map<string, NativeTile>();
  const fingerprints: NativeRegionBrushEvidence[] = [];
  const readNative = async (path: string): Promise<string> => {
    const read = await options.fs.readProjectBounded(options.projectId, path, MAX_NATIVE_DOCUMENT_BYTES, options.signal);
    assertLive(options.signal);
    if (!read.ok) throw new Error(`Cannot read ${path}: ${read.error.message}`);
    if (read.value.byteLength > MAX_NATIVE_DOCUMENT_BYTES) throw new Error(`${path} exceeded its 4 MiB native-document bound.`);
    fingerprints.push({ path, sha256: await sha256Hex(read.value), byteLength: read.value.byteLength, readLimit: MAX_NATIVE_DOCUMENT_BYTES });
    return utf8Decode(read.value);
  };
  for (const [key, path] of files) {
    if (!key.endsWith(".tkrtst")) continue;
    const parsed = readTileset(await readNative(path));
    if (!parsed.ok) throw new Error(`${path}: ${parsed.problems.map((problem) => problem.message).join("; ")}`);
    tilesets.set(path, parsed.tileset);
  }
  const memberPaths = new Map<string, string>();
  for (const tileset of tilesets.values()) for (const member of tileset.tiles) {
    const path = files.get(fold(member.tile));
    if (path === undefined || !fold(path).endsWith(".tkrtle")) throw new Error(`Tileset member ${member.tile} is missing from the native project inventory.`);
    memberPaths.set(fold(path), path);
  }
  for (const path of memberPaths.values()) {
    const parsed = readTile(await readNative(path));
    if (!parsed.ok) throw new Error(`${path}: ${parsed.problems.map((problem) => problem.message).join("; ")}`);
    tiles.set(path, parsed.tile);
  }
  return { tilesets, tiles, files, fingerprints };
}

function maskedPicture(frame: DecodedTexture, width: number, height: number, positions: ReadonlySet<string>): DecodedTexture {
  const columns = width / 32;
  const rows = height / 32;
  if (positions.size === columns * rows) return frame;
  const rgba = frame.rgba.slice();
  for (let y = 0; y < rows; y++) for (let x = 0; x < columns; x++) {
    if (positions.has(`${x},${y}`)) continue;
    for (let py = y * 32; py < (y + 1) * 32; py++) rgba.fill(0, (py * frame.w + x * 32) * 4, (py * frame.w + (x + 1) * 32) * 4);
  }
  return { w: frame.w, h: frame.h, rgba };
}

async function prepareOnce(options: PrepareNativeRegionBrushOptions): Promise<Extract<NativeRegionBrushPreparation, { readonly ok: true }>> {
  assertLive(options.signal);
  const project = await projectInventory(options);
  const targetPath = project.files.get(fold(options.tilesetPath));
  if (targetPath === undefined || !fold(targetPath).endsWith(".tkrtst")) throw new Error(`Native tileset ${options.tilesetPath} was not found.`);
  const tileset = project.tilesets.get(targetPath);
  if (tileset === undefined) throw new Error(`Native tileset ${targetPath} is not in the selected game's inventory.`);
  if (tileset.expects.projection !== "2d" || tileset.expects.cellSize[0] !== 32 || tileset.expects.cellSize[1] !== 32 || tileset.outputBinding.detail !== 1) throw new Error("A native region brush requires a 2D 32 × 32 tileset with output detail 1.");
  const members: { path: string; tile: NativeTile }[] = [];
  const tileOwners = new Map<string, string[]>();
  for (const [ownerPath, owner] of project.tilesets) for (const member of owner.tiles) {
    const key = fold(member.tile);
    const owners = tileOwners.get(key) ?? [];
    owners.push(ownerPath);
    tileOwners.set(key, owners);
  }
  const positions = new Set<string>();
  let sourcePath = "";
  let frameId = "";
  for (const member of tileset.tiles) {
    const path = project.files.get(fold(member.tile));
    const tile = path === undefined ? undefined : project.tiles.get(path);
    if (path === undefined || tile === undefined) throw new Error(`Tileset member ${member.tile} is missing from the native inventory.`);
    const owners = tileOwners.get(fold(path)) ?? [];
    if (owners.length !== 1 || fold(owners[0]!) !== fold(targetPath)) throw new Error(`${path} must have exactly one forward owner in this game's inventory.`);
    if (tile.projection !== "2d" || tile.kitbash !== undefined || tile.visual.timeline !== undefined || tile.visual.sample === undefined || tile.visual.transparent.mode !== "alpha") throw new Error(`${path} must be a still 2D alpha tile without kitbash transforms.`);
    const sample = tile.visual.sample;
    if (!("source" in sample)) throw new Error(`${path} must sample a saved common artwork source.`);
    if (sourcePath === "") { sourcePath = sample.source; frameId = sample.frame; }
    if (fold(sample.source) !== fold(sourcePath) || sample.frame !== frameId) throw new Error("Every brush member must sample the same saved artwork source and frame.");
    members.push({ path, tile });
  }
  if (members.length === 0) throw new Error("A native region brush needs at least one allocated member.");
  const fs = options.fs;
  const prepared = await prepareManagedArtworkSource({ projectId: options.projectId, sourcePath, signal: options.signal, fs });
  if (!prepared.ok) throw new Error(prepared.message);
  const source = prepared.artwork;
  const frame = source.frames.find((candidate) => candidate.id === frameId);
  if (frame === undefined) throw new Error(`Artwork source has no frame named ${frameId}.`);
  const [width, height] = source.canvas;
  if (width % 32 !== 0 || height % 32 !== 0) throw new Error("Artwork source canvas dimensions must be multiples of 32.");
  const commonRects = new Map(frame.regions.map(({ region, rect }) => [region, rect]));
  const cells: { x: number; y: number; tilePath: string }[] = [];
  for (const member of members) {
    const sample = member.tile.visual.sample!;
    if (!("source" in sample)) throw new Error(`${member.path} does not use a managed sample.`);
    const rect = commonRects.get(sample.region);
    if (rect === undefined) throw new Error(`${member.path} names a missing region ${sample.region} in frame ${frameId}.`);
    if (rect[2] !== 32 || rect[3] !== 32 || rect[0] % 32 !== 0 || rect[1] % 32 !== 0 || rect[0] < 0 || rect[1] < 0 || rect[0] + 32 > width || rect[1] + 32 > height) throw new Error(`${member.path} must project to an aligned, in-bounds 32 × 32 region.`);
    const position = `${rect[0] / 32},${rect[1] / 32}`;
    if (positions.has(position)) throw new Error(`More than one member projects to brush cell ${position}.`);
    positions.add(position);
    cells.push({ x: rect[0] / 32, y: rect[1] / 32, tilePath: member.path });
  }
  const slots: SceneTileSlot[] = tileset.outputBinding.slots.map((slot) => "reserved" in slot ? { slot: slot.slot, reserved: true } : { slot: slot.slot, tile: slot.tile, ...(slot.cel === undefined ? {} : { cel: slot.cel }) });
  const plan = planSceneTileSlots({ ...tileset.outputBinding, slots }, members, options.projectFolder);
  if (!plan.ok) throw new Error(plan.problems.map((problem) => `${problem.path}: ${problem.message}`).join("; "));
  const composed = prepared.compose();
  if (!composed.ok) throw new Error(composed.message);
  const picture = composed.frames.get(frameId);
  if (picture === undefined) throw new Error(`Artwork source has no composed frame named ${frameId}.`);
  for (const job of plan.jobs) {
    const sample = job.sample;
    const rect = "source" in sample ? commonRects.get(sample.region) : undefined;
    if (rect === undefined) throw new Error(`No source region was resolved for ${job.path}.`);
    const result = job.resolve({ image: picture, rect });
    if (!result.ok) throw new Error(`${result.problem.path}: ${result.problem.message}`);
  }
  const finished = await plan.finish();
  assertLive(options.signal);
  if (!finished.ok) throw new Error(finished.problems.map((problem) => `${problem.path}: ${problem.message}`).join("; "));
  const inputEvidence = [...prepared.inputs].map(([path, input]) => ({ path, sha256: input.sha256, byteLength: input.byteLength, readLimit: null }));
  const evidence = [...project.fingerprints, ...inputEvidence];
  const inputState = options.checkInputState?.(evidence.map(({ path }) => path).concat(targetPath));
  if (inputState?.ok === false) throw new Error(inputState.message);
  assertLive(options.signal);
  const brush: NativeRegionBrush = { tilesetPath: targetPath, sourcePath: prepared.sourcePath, frameId, width: width / 32, height: height / 32, cells, picture: maskedPicture(picture, width, height, positions) };
  const preparedSourcePath = prepared.sourcePath;
  const sourceInputs = [...prepared.inputs].map(([path, input]) => [fold(path), input.sha256, input.byteLength] as const).sort(([left], [right]) => left < right ? -1 : left > right ? 1 : 0);
  return {
    ok: true,
    brush,
    evidence,
    async revalidate(signal) {
      try {
        assertLive(signal);
        const inputState = options.checkInputState?.(evidence.map(({ path }) => path).concat(targetPath));
        if (inputState?.ok === false) return inputState;
        const current = await projectInventory({ ...options, signal });
        if (current.fingerprints.length !== project.fingerprints.length || current.fingerprints.some((item, index) => item.path !== project.fingerprints[index]!.path || item.sha256 !== project.fingerprints[index]!.sha256 || item.byteLength !== project.fingerprints[index]!.byteLength)) return { ok: false, message: "The native tileset or its game ownership inventory changed; prepare the brush again." };
        const refreshed = await prepareManagedArtworkSource({ projectId: options.projectId, sourcePath: preparedSourcePath, signal, fs });
        if (!refreshed.ok) return { ok: false, message: refreshed.message };
        const latest = [...refreshed.inputs].map(([path, input]) => [fold(path), input.sha256, input.byteLength] as const).sort(([left], [right]) => left < right ? -1 : left > right ? 1 : 0);
        if (JSON.stringify(latest) !== JSON.stringify(sourceInputs)) return { ok: false, message: "The artwork source or one of its dependencies changed; prepare the brush again." };
        const finalProject = await projectInventory({ ...options, signal });
        if (finalProject.fingerprints.length !== project.fingerprints.length || finalProject.fingerprints.some((item, index) => item.path !== project.fingerprints[index]!.path || item.sha256 !== project.fingerprints[index]!.sha256 || item.byteLength !== project.fingerprints[index]!.byteLength)) return { ok: false, message: "The native tileset or its game ownership inventory changed; prepare the brush again." };
        assertLive(signal);
        const finalState = options.checkInputState?.(evidence.map(({ path }) => path).concat(targetPath));
        if (finalState?.ok === false) return finalState;
        assertLive(signal);
        return { ok: true };
      } catch (error) { return { ok: false, message: error instanceof Error ? error.message : String(error) }; }
    },
  };
}

export async function prepareNativeRegionBrush(options: PrepareNativeRegionBrushOptions): Promise<NativeRegionBrushPreparation> {
  try { return await prepareOnce(options); }
  catch (error) { return failure(error instanceof Error ? error.message : String(error)); }
}
