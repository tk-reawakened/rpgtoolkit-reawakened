import { tileDimensions, tilesetDetail, utf8Decode, utf8Encode } from "@tk-reawakened/core";
import {
  documentId, foldId, readTile, readTileset, editTilesetSource,
  type NativeTile, type NativeTileSample, type Tileset, type TilesetSlot,
} from "@tk-reawakened/native-data";
import type { ReadSignal } from "@tk-reawakened/platform-services";
import { sha256Hex } from "./document-history.ts";
import { prepareNativeRegionBrush, type NativeRegionBrush, type NativeRegionBrushEvidence } from "./native-region-brush.ts";
import { planSceneTileSlots, sceneTileAnimationNames, type SceneTileCrop, type SceneTileSlotPlan } from "./scene-tile-slots.ts";
import { linkFor, reservedFolder } from "./reserved-folders.ts";
import { curationOverlayFs, curationPathKey, type CurationProjectInputs, type CurationReadFs } from "./tileset-curation-project.ts";

const MAX_NATIVE_DOCUMENT_BYTES = 4 * 1024 * 1024;
const identity = (path: string): string => foldId(documentId(path));
const sameBytes = (left: Uint8Array, right: Uint8Array): boolean => left.byteLength === right.byteLength && left.every((byte, index) => byte === right[index]);

type TilesetRecord = { readonly path: string; readonly bytes: Uint8Array; readonly text: string; readonly tileset: Tileset };
type TileRecord = { readonly path: string; readonly bytes: Uint8Array; readonly tile: NativeTile };
type LoadedInventory = { readonly paths: ReadonlyMap<string, string>; readonly tilesets: ReadonlyMap<string, TilesetRecord>; readonly tiles: ReadonlyMap<string, TileRecord>; readonly owners: ReadonlyMap<string, readonly string[]>; readonly evidence: readonly NativeRegionBrushEvidence[] };
type Failure = { readonly ok: false; readonly problems: readonly NativeTilesetCurationProblem[] };
const failure = (path: string, message: string): Failure => ({ ok: false, problems: [{ path, message }] });
const describe = (error: unknown): string => error instanceof Error ? error.message : String(error);

export type NativeTilesetCurationOperation =
  | { readonly kind: "reorder"; readonly tilesetPath: string; readonly members: readonly string[] }
  | {
      readonly kind: "copy";
      readonly sourceTilesetPath: string;
      readonly destinationTilesetPath: string;
      readonly sourceTilePath: string;
      readonly newTilePath: string;
      readonly insertBeforeTilePath: string | null;
    };
export type NativeTilesetCurationProblem = { readonly path: string; readonly message: string };
export type NativeTilesetCurationByteTarget = {
  readonly path: string;
  /** `null` means the exact target identity was absent from the captured inventory. */
  readonly beforeBytes: Uint8Array | null;
  readonly afterBytes: Uint8Array;
  readonly purpose: "tileset" | "copied-tile";
};
export type NativeTilesetCurationEvidence = {
  readonly path: string;
  readonly sha256: string;
  readonly byteLength: number;
  readonly readLimit: number | null;
};
export type NativeTilesetOutputEvidence = {
  readonly tilesetPath: string;
  readonly targetPath: string;
  readonly outputs: readonly { readonly path: string; readonly sha256: string; readonly byteLength: number }[];
};
export type NativeTilesetBrushFootprint = {
  readonly width: number;
  readonly height: number;
  readonly cells: readonly { readonly x: number; readonly y: number; readonly tilePath: string }[];
};
export type NativeTilesetBrushWitness = {
  readonly tilesetPath: string;
  readonly before: NativeTilesetBrushFootprint;
  readonly after: NativeTilesetBrushFootprint;
  readonly evidence: readonly NativeRegionBrushEvidence[];
};
export type NativeTilesetCurationResult =
  | { readonly ok: false; readonly problems: readonly NativeTilesetCurationProblem[] }
  | {
      readonly ok: true;
      readonly targets: readonly NativeTilesetCurationByteTarget[];
      readonly beforeMembers: readonly { readonly path: string; readonly members: readonly string[] }[];
      readonly afterMembers: readonly { readonly path: string; readonly members: readonly string[] }[];
      readonly appendedSlots: readonly { readonly tilesetPath: string; readonly slots: readonly TilesetSlot[] }[];
      readonly evidence: readonly NativeTilesetCurationEvidence[];
      readonly outputsBefore: readonly NativeTilesetOutputEvidence[];
      readonly outputsAfter: readonly NativeTilesetOutputEvidence[];
      readonly brushWitnesses: readonly NativeTilesetBrushWitness[];
    };
export type NativeTilesetCurationPorts = {
  /** The existing project asset resolver used by native scene output preparation. */
  readonly resolveCrop: (sample: NativeTileSample) => Promise<SceneTileCrop | null>;
  /** Refuse a generated path with a conflicting filesystem entry or scene-output claim. */
  readonly validateGeneratedOutput: (path: string, producerTilesetPath: string) => Promise<string | null>;
};
export type PlanNativeTilesetCurationOptions = {
  readonly inventory: CurationProjectInputs;
  readonly projectId: string;
  readonly projectFolder: string;
  readonly signal: ReadSignal;
  readonly operation: NativeTilesetCurationOperation;
  readonly ports: NativeTilesetCurationPorts;
};

async function parseInventory(input: CurationProjectInputs): Promise<LoadedInventory | Failure> {
  if (!input.complete || input.problems.length > 0) return failure("(inventory)", input.problems.join("; ") || "The native project inventory is incomplete.");
  const paths = new Map<string, string>();
  for (const path of input.paths) {
    const id = identity(path);
    if (!id || paths.has(id)) return failure(path, "The native inventory has an empty or colliding document identity.");
    if (!/\.(?:tkrtst|tkrtle)$/i.test(path)) continue;
    paths.set(id, path);
  }
  const nativeFiles = [...input.files.values()].filter(({ path }) => /\.(?:tkrtst|tkrtle)$/i.test(path));
  const fileById = new Map(nativeFiles.map((file) => [identity(file.path), file] as const));
  for (const [id, path] of paths) {
    const file = fileById.get(id);
    if (file === undefined || file.path !== path || file.bytes === null || file.readProblem !== null) return failure(path, file?.readProblem ?? "The complete native inventory has no readable current bytes for this document.");
    if (file.bytes.byteLength > MAX_NATIVE_DOCUMENT_BYTES) return failure(path, "The native document exceeds the 4 MiB bounded-read limit.");
  }
  if (fileById.size !== paths.size) return failure("(inventory)", "Captured native files do not match the complete native path inventory.");
  const tilesets = new Map<string, TilesetRecord>();
  const tiles = new Map<string, TileRecord>();
  const evidence: NativeRegionBrushEvidence[] = [];
  for (const [id, path] of paths) {
    const file = fileById.get(id)!;
    const bytes = file.bytes!;
    const digest = await sha256Hex(bytes);
    evidence.push({ path, sha256: digest, byteLength: bytes.byteLength, readLimit: MAX_NATIVE_DOCUMENT_BYTES });
    if (/\.tkrtst$/i.test(path)) {
      const text = utf8Decode(bytes);
      if (!sameBytes(bytes, utf8Encode(text))) return failure(path, "The tileset source is not valid round-trippable UTF-8.");
      const parsed = readTileset(text);
      if (!parsed.ok) return { ok: false, problems: parsed.problems.map(({ path: field, message }) => ({ path: `${path}:${field}`, message })) };
      tilesets.set(id, { path, bytes, text, tileset: parsed.tileset });
    } else {
      const text = utf8Decode(bytes);
      if (!sameBytes(bytes, utf8Encode(text))) return failure(path, "The standalone tile source is not valid round-trippable UTF-8.");
      const parsed = readTile(text);
      if (!parsed.ok) return { ok: false, problems: parsed.problems.map(({ path: field, message }) => ({ path: `${path}:${field}`, message })) };
      tiles.set(id, { path, bytes, tile: parsed.tile });
    }
  }
  const owners = new Map<string, string[]>();
  for (const set of tilesets.values()) {
    const seen = new Set<string>();
    for (const member of set.tileset.tiles) {
      const tileId = identity(member.tile);
      if (seen.has(tileId)) return failure(`${set.path}.tiles`, `The palette lists ${member.tile} more than once.`);
      seen.add(tileId);
      if (!tiles.has(tileId)) return failure(`${set.path}.tiles`, `Palette member ${member.tile} is missing or unreadable in the complete inventory.`);
      const ownerPaths = owners.get(tileId) ?? [];
      ownerPaths.push(set.path);
      owners.set(tileId, ownerPaths);
    }
  }
  for (const [tileId, ownerPaths] of owners) if (ownerPaths.length !== 1) return failure(tileId, `The standalone tile has ambiguous ownership in ${ownerPaths.join(", ")}.`);
  return { paths, tilesets, tiles, owners, evidence };
}
function copyFootprint(brush: NativeRegionBrush): NativeTilesetBrushFootprint {
  return { width: brush.width, height: brush.height, cells: brush.cells.map(({ x, y, tilePath }) => ({ x, y, tilePath })) };
}
function snapshotOverlay(
  inventory: LoadedInventory,
  input: CurationProjectInputs,
  projectId: string,
  signal: ReadSignal,
  extra: readonly { readonly path: string; readonly bytes: Uint8Array }[] = [],
): CurationReadFs {
  const changes = new Map<string, { readonly path: string; readonly bytes: Uint8Array | null }>();
  for (const file of input.files.values()) {
    if (file.bytes !== null) changes.set(curationPathKey(file.path), { path: file.path, bytes: file.bytes });
  }
  for (const record of inventory.tilesets.values()) changes.set(curationPathKey(record.path), { path: record.path, bytes: record.bytes });
  for (const record of inventory.tiles.values()) changes.set(curationPathKey(record.path), { path: record.path, bytes: record.bytes });
  for (const record of extra) changes.set(curationPathKey(record.path), { path: record.path, bytes: record.bytes });
  return curationOverlayFs(input.fs, projectId, changes, signal);
}
type OutputPhase = { readonly tilesets: ReadonlyMap<string, TilesetRecord>; readonly tiles: ReadonlyMap<string, TileRecord> };
type PlannedOutputSet = {
  readonly phase: number;
  readonly set: TilesetRecord;
  readonly plan: Extract<SceneTileSlotPlan, { readonly ok: true }>;
  readonly order: number;
  readonly expectedPaths: readonly string[];
};
async function validateOutputs(
  phases: readonly OutputPhase[],
  projectFolder: string,
  ports: NativeTilesetCurationPorts,
): Promise<{ readonly ok: true; readonly before: readonly NativeTilesetOutputEvidence[]; readonly after: readonly NativeTilesetOutputEvidence[] } | Failure> {
  const targets = new Map<string, string>();
  const planned: PlannedOutputSet[] = [];
  const outputOwners = new Map<string, { readonly path: string; readonly producer: string }>();
  const evidence: NativeTilesetOutputEvidence[][] = phases.map(() => []);
  const addOutput = (path: string, producer: string): Failure | null => {
    const key = identity(path);
    const previous = outputOwners.get(key);
    if (previous !== undefined && identity(previous.producer) !== identity(producer)) {
      return failure(path, `Generated output also belongs to ${previous.producer}.`);
    }
    outputOwners.set(key, { path, producer });
    return null;
  };
  for (const [phase, input] of phases.entries()) {
    for (const set of input.tilesets.values()) {
      const target = identity(set.tileset.outputBinding.target);
      const previous = targets.get(target);
      if (previous !== undefined && identity(previous) !== identity(set.path)) return failure(`${set.path}.outputBinding.target`, `Generated output also belongs to ${previous}.`);
      targets.set(target, set.path);
    }
    let order = 0;
    for (const set of input.tilesets.values()) {
      const producerOrder = order;
      order += 1;
      const members: { readonly path: string; readonly tile: NativeTile }[] = [];
      for (const member of set.tileset.tiles) {
        const record = input.tiles.get(identity(member.tile));
        if (record === undefined) return failure(`${set.path}.tiles`, `Member ${member.tile} has no standalone document.`);
        if (record.tile.projection !== set.tileset.expects.projection) return failure(`${set.path}.tiles.${member.tile}`, "Tile projection differs from the owning palette.");
        const samples = record.tile.visual.sample === undefined ? record.tile.visual.cels.map(({ sample }) => sample) : [record.tile.visual.sample];
        if (samples.some((sample) => "file" in sample && (sample.rect[2] !== set.tileset.expects.cellSize[0] || sample.rect[3] !== set.tileset.expects.cellSize[1]))) {
          return failure(`${set.path}.tiles.${member.tile}`, "Raster sample size differs from the owning palette cell size.");
        }
        members.push({ path: member.tile, tile: record.tile });
      }
      const detail = tilesetDetail(set.tileset.outputBinding.detail);
      if (detail === undefined || detail.isometric || tileDimensions(detail).width !== set.tileset.expects.cellSize[0] || tileDimensions(detail).height !== set.tileset.expects.cellSize[1]) {
        return failure(`${set.path}.outputBinding.detail`, "The direct generated output detail cannot represent the palette cell size.");
      }
      const plan = planSceneTileSlots(set.tileset.outputBinding, members, projectFolder);
      if (!plan.ok) return { ok: false, problems: plan.problems.map((problem) => ({ path: `${set.path}:${problem.path}`, message: problem.message })) };
      const link = linkFor({ projectFolder: "" }, "tiles", set.tileset.outputBinding.target);
      if (!link.inside) return failure(`${set.path}.outputBinding.target`, "Generated tilesets must have a .tst destination under Tiles/.");
      const tstReference = link.reference.replaceAll("\\", "/");
      const tstPath = `${reservedFolder({ projectFolder }, "tiles")}/${tstReference}`;
      const expectedPaths = [tstPath];
      for (const member of members) {
        if (member.tile.visual.timeline === undefined) continue;
        const names = await sceneTileAnimationNames(tstPath, tstReference, member.path);
        expectedPaths.push(names.path);
      }
      for (const path of expectedPaths) {
        const conflict = addOutput(path, set.path);
        if (conflict !== null) return conflict;
      }
      planned.push({ phase, set, plan, order: producerOrder, expectedPaths });
    }
  }
  for (const { path, producer } of outputOwners.values()) {
    const refusal = await ports.validateGeneratedOutput(path, producer);
    if (refusal !== null) return failure(path, refusal);
  }
  const jobs = planned.flatMap((entry) => entry.plan.jobs.map((job) => ({ entry, job })));
  jobs.sort((a, b) => {
    const aManaged = a.job.group.startsWith("managed:");
    const bManaged = b.job.group.startsWith("managed:");
    if (aManaged !== bManaged) return aManaged ? -1 : 1;
    if (a.job.group !== b.job.group) return a.job.group < b.job.group ? -1 : 1;
    return a.entry.phase - b.entry.phase || a.entry.order - b.entry.order || a.job.slot - b.job.slot;
  });
  for (const { entry, job } of jobs) {
    const { set } = entry;
    let crop: SceneTileCrop | null;
    try { crop = await ports.resolveCrop(job.sample); }
    catch (error) { return failure(`${set.path}:${job.path}`, `Cannot resolve output sample: ${describe(error)}`); }
    if (crop !== null && (crop.rect[2] !== set.tileset.expects.cellSize[0] || crop.rect[3] !== set.tileset.expects.cellSize[1])) {
      return failure(`${set.path}:${job.path}`, "Resolved sample dimensions differ from the owning palette cell size.");
    }
    const result = job.resolve(crop);
    if (!result.ok) return failure(`${set.path}:${result.problem.path}`, result.problem.message);
  }
  for (const entry of planned) {
    const built = await entry.plan.finish();
    if (!built.ok) return { ok: false, problems: built.problems.map((problem) => ({ path: `${entry.set.path}:${problem.path}`, message: problem.message })) };
    const actualPaths = new Set(built.outputs.map(({ path }) => identity(path)));
    if (actualPaths.size !== entry.expectedPaths.length || entry.expectedPaths.some((path) => !actualPaths.has(identity(path)))) {
      return failure(entry.set.path, "Generated output paths changed after validation.");
    }
    for (const output of built.outputs) {
      const refusal = await ports.validateGeneratedOutput(output.path, entry.set.path);
      if (refusal !== null) return failure(output.path, refusal);
    }
    const outputs = [];
    for (const output of built.outputs) outputs.push({ path: output.path, sha256: await sha256Hex(output.bytes), byteLength: output.bytes.byteLength });
    evidence[entry.phase]!.push({ tilesetPath: entry.set.path, targetPath: entry.set.tileset.outputBinding.target, outputs });
  }
  return { ok: true, before: evidence[0] ?? [], after: evidence[1] ?? [] };
}

/** Stage native palette presentation or exact-byte copies, validating the complete proposed graph before returning targets. */
export async function planNativeTilesetCuration(options: PlanNativeTilesetCurationOptions): Promise<NativeTilesetCurationResult> {
  const { inventory: input, operation, ports } = options;
  const loaded = await parseInventory(input);
  if ("ok" in loaded) return loaded;
  if (options.signal.aborted || !input.isCurrent()) return failure("(inventory)", "The captured curation inventory is no longer current.");
  const sourcePalettePath = operation.kind === "reorder" ? operation.tilesetPath : operation.sourceTilesetPath;
  const destinationPalettePath = operation.kind === "reorder" ? operation.tilesetPath : operation.destinationTilesetPath;
  const sourcePalette = loaded.tilesets.get(identity(sourcePalettePath));
  const destinationPalette = loaded.tilesets.get(identity(destinationPalettePath));
  if (sourcePalette === undefined) return failure(sourcePalettePath, "The source palette is not in the complete owning-game inventory.");
  if (destinationPalette === undefined) return failure(destinationPalettePath, "The destination palette is not in the complete owning-game inventory.");
  let edited: TilesetRecord;
  let copied: TileRecord | null = null;
  let appendedSlots: readonly TilesetSlot[] = [];
  let finalMembers: readonly string[];
  if (operation.kind === "reorder") {
    finalMembers = operation.members;
    const result = editTilesetSource(sourcePalette.text, { members: finalMembers, appendSlots: [], retireTilePaths: [] });
    if (!result.ok) return { ok: false, problems: result.problems.map(({ path, message }) => ({ path: `${sourcePalette.path}:${path}`, message })) };
    edited = { ...sourcePalette, text: result.text, bytes: utf8Encode(result.text), tileset: result.tileset };
  } else {
    const sourceTile = loaded.tiles.get(identity(operation.sourceTilePath));
    if (sourceTile === undefined) return failure(operation.sourceTilePath, "The copied source tile is not in the complete native inventory.");
    if (!sourcePalette.tileset.tiles.some(({ tile }) => identity(tile) === identity(sourceTile.path))) return failure(operation.sourceTilePath, "The source tile is not a member of the selected donor palette.");
    if ((loaded.owners.get(identity(sourceTile.path)) ?? []).length !== 1) return failure(operation.sourceTilePath, "The source tile must have exactly one owner in the complete inventory.");
    const newId = identity(operation.newTilePath);
    if (!/\.tkrtle$/i.test(operation.newTilePath) || loaded.paths.has(newId)) return failure(operation.newTilePath, "The copied tile needs an explicitly named, absent `.tkrtle` identity.");
    if (sourceTile.tile.projection !== destinationPalette.tileset.expects.projection) return failure(operation.newTilePath, "The copied tile projection is incompatible with the destination palette.");
    const destinationMembers = destinationPalette.tileset.tiles.map(({ tile }) => tile);
    const insertAt = operation.insertBeforeTilePath === null ? destinationMembers.length : destinationMembers.findIndex((path) => identity(path) === identity(operation.insertBeforeTilePath!));
    if (insertAt < 0) return failure(operation.insertBeforeTilePath!, "The insertion position is not a destination palette member.");
    finalMembers = [...destinationMembers.slice(0, insertAt), operation.newTilePath, ...destinationMembers.slice(insertAt)];
    const highWater = destinationPalette.tileset.outputBinding.slots.reduce((max, row) => Math.max(max, row.slot), 0);
    const samples = sourceTile.tile.visual.sample !== undefined
      ? [{ sample: sourceTile.tile.visual.sample, cel: null as string | null }]
      : sourceTile.tile.visual.cels.map(({ id, sample }) => ({ sample, cel: id }));
    appendedSlots = samples.map(({ cel }, index) => ({ slot: highWater + index + 1, tile: operation.newTilePath, ...(cel === null ? {} : { cel }) }));
    const result = editTilesetSource(destinationPalette.text, { members: finalMembers, appendSlots: appendedSlots, retireTilePaths: [] });
    if (!result.ok) return { ok: false, problems: result.problems.map(({ path, message }) => ({ path: `${destinationPalette.path}:${path}`, message })) };
    edited = { ...destinationPalette, text: result.text, bytes: utf8Encode(result.text), tileset: result.tileset };
    copied = { path: operation.newTilePath, bytes: sourceTile.bytes.slice(), tile: sourceTile.tile };
  }
  const stagedTilesets = new Map(loaded.tilesets);
  stagedTilesets.set(identity(edited.path), edited);
  const stagedTiles = new Map(loaded.tiles);
  if (copied !== null) stagedTiles.set(identity(copied.path), copied);
  const owners = new Map<string, string[]>();
  for (const set of stagedTilesets.values()) {
    const local = new Set<string>();
    for (const member of set.tileset.tiles) {
      const tileId = identity(member.tile);
      if (local.has(tileId)) return failure(`${set.path}.tiles`, `Member ${member.tile} occurs more than once.`);
      local.add(tileId);
      const paths = owners.get(tileId) ?? [];
      paths.push(set.path);
      owners.set(tileId, paths);
    }
  }
  for (const [tileId, ownerPaths] of owners) {
    if (ownerPaths.length !== 1 || !stagedTiles.has(tileId)) return failure(tileId, `The proposed tile must have exactly one owner and document; found ${ownerPaths.length} owners.`);
  }
  if (copied !== null && (owners.get(identity(copied.path)) ?? []).length !== 1) {
    return failure(copied.path, "The copied standalone tile must have exactly one destination palette owner.");
  }
  const outputs = await validateOutputs([
    { tilesets: loaded.tilesets, tiles: loaded.tiles },
    { tilesets: stagedTilesets, tiles: stagedTiles },
  ], options.projectFolder, ports);
  if (!outputs.ok) return outputs;
  const destinationBeforeFs = snapshotOverlay(loaded, input, options.projectId, options.signal);
  const destinationBefore = await prepareNativeRegionBrush({
    projectId: options.projectId, projectFolder: options.projectFolder, tilesetPath: destinationPalette.path,
    fs: destinationBeforeFs, signal: options.signal, checkInputState: null,
  });
  const brushWitnesses: NativeTilesetBrushWitness[] = [];
  if (destinationBefore.ok) {
    const stagedFs = snapshotOverlay(loaded, input, options.projectId, options.signal, [
      { path: edited.path, bytes: edited.bytes },
      ...(copied === null ? [] : [{ path: copied.path, bytes: copied.bytes }]),
    ]);
    const destinationAfter = await prepareNativeRegionBrush({
      projectId: options.projectId, projectFolder: options.projectFolder, tilesetPath: destinationPalette.path,
      fs: stagedFs, signal: options.signal, checkInputState: null,
    });
    if (!destinationAfter.ok) return failure(destinationPalette.path, `The saved region brush would become unusable: ${destinationAfter.message}`);
    brushWitnesses.push({ tilesetPath: destinationPalette.path, before: copyFootprint(destinationBefore.brush), after: copyFootprint(destinationAfter.brush), evidence: destinationAfter.evidence });
  }
  const targets: NativeTilesetCurationByteTarget[] = [{
    path: edited.path,
    beforeBytes: edited.path === sourcePalette.path ? sourcePalette.bytes : destinationPalette.bytes,
    afterBytes: edited.bytes,
    purpose: "tileset",
  }];
  if (copied !== null) targets.push({ path: copied.path, beforeBytes: null, afterBytes: copied.bytes, purpose: "copied-tile" });
  return {
    ok: true,
    targets,
    beforeMembers: [...loaded.tilesets.values()].map(({ path, tileset }) => ({ path, members: tileset.tiles.map(({ tile }) => tile) })),
    afterMembers: [...stagedTilesets.values()].map(({ path, tileset }) => ({ path, members: tileset.tiles.map(({ tile }) => tile) })),
    appendedSlots: appendedSlots.length === 0 ? [] : [{ tilesetPath: edited.path, slots: appendedSlots }],
    evidence: loaded.evidence,
    outputsBefore: outputs.before,
    outputsAfter: outputs.after,
    brushWitnesses,
  };
}
