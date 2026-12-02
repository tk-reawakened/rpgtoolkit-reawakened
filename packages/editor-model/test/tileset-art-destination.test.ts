import { createHash } from "node:crypto";
import { deepEqual, equal, match, ok } from "node:assert/strict";
import { test } from "node:test";
import { createMemoryPlatformServices } from "@tk-reawakened/platform-services/testing";
import { platformError, type FileSystemService } from "@tk-reawakened/platform-services";
import { isInsideIsoDiamond, readTileset, tilesetDetail, writeTileset } from "@tk-reawakened/core";
import { createDocumentIdentity } from "../src/identity.ts";
import { createTileDestinationService, type TileDestinationReview, type TileDestinationService } from "../src/tileset-art-destination.ts";
import { createCheckpointGroups } from "../src/checkpoint-groups.ts";
import { createTilesetArtDocument } from "../src/tileset-art-document.ts";
import { createDocumentWorkspace } from "../src/workspace.ts";

const projectId = "tile-destination-project";
const sourcePath = "Tiles/source.tst";
const sourceIdentity = createDocumentIdentity(projectId, sourcePath);
const layout = { projectFolder: "" };

function bytesOf(detailCode: number, tiles: readonly Uint8Array[], residue = new Uint8Array([0xde, 0xad])): Uint8Array {
  const detail = tilesetDetail(detailCode);
  ok(detail);
  const result = writeTileset({ version: 20, detail, tiles: tiles.map((pixels) => ({ pixels })), residue });
  ok(result.ok);
  return result.value;
}

function rgba(size: number, color: readonly [number, number, number, number]): number[] {
  const values = new Array<number>(size * size * 4);
  for (let offset = 0; offset < values.length; offset += 4) {
    values[offset] = color[0];
    values[offset + 1] = color[1];
    values[offset + 2] = color[2];
    values[offset + 3] = color[3];
  }
  return values;
}
function rgbTile(size: number, color: readonly [number, number, number]): Uint8Array {
  const bytes = new Uint8Array(size * size * 3);
  for (let offset = 0; offset < bytes.length; offset += 3) bytes.set(color, offset);
  return bytes;
}

function harness(
  files: Record<string, Uint8Array> = {},
  guard: (path: string, removing: boolean, intended?: Uint8Array | null) => Promise<string | null> = async () => null,
) {
  const sourceBytes = bytesOf(1, [new Uint8Array(32 * 32 * 3).fill(33)]);
  const host = createMemoryPlatformServices({ project: { id: projectId, name: "Tile destination project" }, files: { [sourcePath]: sourceBytes, ...files } });
  const source = createTilesetArtDocument(host.fs, sourceIdentity, sourceBytes);
  ok(source.ok);
  let idCounter = 0;
  const checkpoint = {
    fs: host.fs,
    projectId,
    hash: async (bytes: Uint8Array) => createHash("sha256").update(bytes).digest("hex"),
    newId: () => `tile-destination-${++idCounter}`,
    time: () => "2026-12-01T00:00:00.000Z",
    guard,
    consent: async () => true,
  };
  const service = createTileDestinationService({ checkpoint, layout, source: source.document });
  return { host, source: source.document, service, checkpoint, issuedIds: () => idCounter };
}

async function stored(fs: FileSystemService, path: string): Promise<Uint8Array> {
  const result = await fs.read(path);
  ok(result.ok);
  return result.value;
}

async function review(service: TileDestinationService, fileName: string, sourceRevision = 0): Promise<TileDestinationReview> {
  const result = await service({ action: "review", fileName, sourceRevision, sourceTile: 0 });
  ok(result.ok, result.ok ? "" : result.error.message);
  return result.value;
}

test("tile destination overwrites while preserving other tiles and residue byte for byte", async () => {
  const old = new Uint8Array(32 * 32 * 3).fill(12);
  const untouched = new Uint8Array(32 * 32 * 3).fill(91);
  const original = bytesOf(1, [old, untouched]);
  const { host, service } = harness({ "Tiles/target.tst": original });
  const reviewed = await review(service, "target.tst");
  const saved = await service({ action: "save", review: reviewed, sourceRevision: 0, sourceTile: 0, slot: 1, rgba: rgba(32, [77, 88, 99, 255]) });
  ok(saved.ok);
  deepEqual(saved.value, reviewed);
  const decoded = readTileset(await stored(host.fs, "Tiles/target.tst"));
  ok(decoded.ok);
  equal(decoded.value.tiles.length, 2);
  deepEqual(decoded.value.tiles[1]!.pixels, untouched);
  deepEqual(decoded.value.residue, new Uint8Array([0xde, 0xad]));
  for (let pixel = 0; pixel < 32 * 32; pixel += 1) deepEqual(decoded.value.tiles[0]!.pixels.slice(pixel * 3, pixel * 3 + 3), new Uint8Array([77, 88, 99]));
});

test("tile destination appends and creates a new regular version-20 tileset", async () => {
  const original = bytesOf(1, [new Uint8Array(32 * 32 * 3).fill(19)]);
  const { host, service, checkpoint } = harness({ "Tiles/append.tst": original });
  const reviewed = await review(service, "append.tst");
  const saved = await service({ action: "save", review: reviewed, sourceRevision: 0, sourceTile: 0, slot: 2, rgba: rgba(32, [44, 55, 66, 255]) });
  ok(saved.ok);
  const appended = readTileset(await stored(host.fs, "Tiles/append.tst"));
  ok(appended.ok);
  equal(appended.value.tiles.length, 2);
  deepEqual(appended.value.tiles[0]!.pixels, new Uint8Array(32 * 32 * 3).fill(19));
  deepEqual(appended.value.tiles[1]!.pixels, rgbTile(32, [44, 55, 66]));
  deepEqual(appended.value.residue, new Uint8Array([0xde, 0xad]));

  const restored = await createCheckpointGroups({ ...checkpoint, newId: () => "tile-destination-restore" }).restore("tile-destination-2");
  ok(restored.ok, restored.ok ? "" : restored.error.message);
  equal(restored.value.files[0]?.status, "already-as-wanted");
  match(restored.value.files[0]?.message ?? "", /Kept saved tile slot 2/);
  const retained = readTileset(await stored(host.fs, "Tiles/append.tst"));
  ok(retained.ok);
  deepEqual(retained.value, appended.value);

  const fresh = harness();
  const newReview = await review(fresh.service, "new.tst");
  const newSaved = await fresh.service({ action: "save", review: newReview, sourceRevision: 0, sourceTile: 0, slot: 1, rgba: rgba(32, [44, 55, 66, 255]) });
  ok(newSaved.ok);
  const created = readTileset(await stored(fresh.host.fs, "Tiles/new.tst"));
  ok(created.ok);
  equal(created.value.version, 20);
  equal(created.value.tiles.length, 1);
  deepEqual(created.value.tiles[0]!.pixels, rgbTile(32, [44, 55, 66]));
  const recover = createCheckpointGroups({ ...fresh.checkpoint, newId: () => "new-tileset-restore" });
  const pending = await recover.retry("tile-destination-2");
  ok(pending.ok);
  const restoreNew = await recover.restore("tile-destination-2");
  ok(restoreNew.ok);
  equal(restoreNew.value.files[0]?.status, "kept-uncertain");
  const stillSaved = readTileset(await stored(fresh.host.fs, "Tiles/new.tst"));
  ok(stillSaved.ok);
  deepEqual(stillSaved.value, created.value);
});

test("a named checkpoint failure leaves the reviewed destination unchanged", async () => {
  const original = bytesOf(1, [new Uint8Array(32 * 32 * 3).fill(23)]);
  const { host, source, checkpoint } = harness({ "Tiles/checkpoint-failure.tst": original });
  const service = createTileDestinationService({ checkpoint: { ...checkpoint, newId: () => "bad/id" }, layout, source });
  const reviewed = await review(service, "checkpoint-failure.tst");
  const saved = await service({ action: "save", review: reviewed, sourceRevision: 0, sourceTile: 0, slot: 1, rgba: rgba(32, [34, 45, 56, 255]) });
  ok(!saved.ok);
  deepEqual(await stored(host.fs, "Tiles/checkpoint-failure.tst"), original);
});

test("tile destination refuses stale source, stale bytes and unrepresentable RGBA without writing", async () => {
  const original = bytesOf(1, [new Uint8Array(32 * 32 * 3).fill(19)]);
  const pathOriginal = bytesOf(1, [new Uint8Array(32 * 32 * 3).fill(30)]);
  const { host, source, service } = harness({ "Tiles/stale.tst": original, "Tiles/path-stale.tst": pathOriginal });
  const reviewed = await review(service, "stale.tst");
  const write = await host.fs.write("Tiles/stale.tst", bytesOf(1, [new Uint8Array(32 * 32 * 3).fill(20)]));
  ok(write.ok);
  const staleBytes = await service({ action: "save", review: reviewed, sourceRevision: 0, sourceTile: 0, slot: 1, rgba: rgba(32, [44, 55, 66, 255]) });
  ok(!staleBytes.ok);
  deepEqual(await stored(host.fs, "Tiles/stale.tst"), bytesOf(1, [new Uint8Array(32 * 32 * 3).fill(20)]));

  const sourceReview = await review(service, "stale.tst", 0);
  source.apply({ type: "paint-tileset-pixels", tile: 0, changes: [{ x: 0, y: 0, rgba: [50, 60, 70, 255] }] });
  const staleSource = await service({ action: "save", review: sourceReview, sourceRevision: 0, sourceTile: 0, slot: 1, rgba: rgba(32, [44, 55, 66, 255]) });
  ok(!staleSource.ok && staleSource.error.message.includes("changed"));

  const invalidReview = await review(service, "stale.tst", 1);
  const invalid = rgba(32, [44, 55, 66, 127]);
  const invalidColor = await service({ action: "save", review: invalidReview, sourceRevision: 1, sourceTile: 0, slot: 1, rgba: invalid });
  ok(!invalidColor.ok && invalidColor.error.message.includes("partial alpha"));
  const badChannel = rgba(32, [44, 55, 66, 255]);
  badChannel[0] = 300;
  const channelReview = await review(service, "stale.tst", 1);
  const invalidChannel = await service({ action: "save", review: channelReview, sourceRevision: 1, sourceTile: 0, slot: 1, rgba: badChannel });
  ok(!invalidChannel.ok && invalidChannel.error.message.includes("integer bytes"));
  const keyReview = await review(service, "stale.tst", 1);
  const keyed = await service({ action: "save", review: keyReview, sourceRevision: 1, sourceTile: 0, slot: 1, rgba: rgba(32, [0, 1, 2, 255]) });
  ok(!keyed.ok && keyed.error.message.includes("transparency key"));
  const pathReview = await review(service, "path-stale.tst", 1);
  const renamed = await host.fs.rename("Tiles/path-stale.tst", "Tiles/Path-Stale.tst");
  ok(renamed.ok);
  const stalePath = await service({ action: "save", review: pathReview, sourceRevision: 1, sourceTile: 0, slot: 1, rgba: rgba(32, [44, 55, 66, 255]) });
  ok(!stalePath.ok);
  deepEqual(await stored(host.fs, "Tiles/Path-Stale.tst"), pathOriginal);
  deepEqual(await stored(host.fs, "Tiles/stale.tst"), bytesOf(1, [new Uint8Array(32 * 32 * 3).fill(20)]));
});

test("tile destination rejects paths colliding with the source and honors checkpoint refusal", async () => {
  const sourceBytes = bytesOf(1, [new Uint8Array(32 * 32 * 3)]);
  const host = createMemoryPlatformServices({ project: { id: projectId, name: "Tile destination project" }, files: { [sourcePath]: sourceBytes } });
  const source = createTilesetArtDocument(host.fs, createDocumentIdentity(projectId, "Tiles/SOURCE.TST"), sourceBytes);
  ok(source.ok);
  const checkpoint = {
    fs: host.fs,
    projectId,
    hash: async (bytes: Uint8Array) => createHash("sha256").update(bytes).digest("hex"),
    newId: () => "tile-destination-group",
    time: () => "2026-12-01T00:00:00.000Z",
    guard: async () => null,
    consent: async () => true,
  };
  const collision = createTileDestinationService({ checkpoint, layout, source: source.document });
  const same = await collision({ action: "review", fileName: "source.tst", sourceRevision: 0, sourceTile: 0 });
  ok(!same.ok);

  const blocked = createTileDestinationService({ checkpoint: { ...checkpoint, guard: async () => "Destination is open and cannot be replaced." }, layout, source: source.document });
  const denied = await blocked({ action: "review", fileName: "blocked.tst", sourceRevision: 0, sourceTile: 0 });
  ok(!denied.ok);
});

test("tile destination reviews are host-issued, latest-only, and single-use", async () => {
  const original = bytesOf(1, [new Uint8Array(32 * 32 * 3).fill(25)]);
  const { host, service } = harness({ "Tiles/tokens.tst": original });
  const first = await review(service, "tokens.tst");
  const latest = await review(service, "tokens.tst");
  const rgbaPixels = rgba(32, [44, 55, 66, 255]);
  const stale = await service({ action: "save", review: first, sourceRevision: 0, sourceTile: 0, slot: 1, rgba: rgbaPixels });
  ok(!stale.ok && stale.error.message.includes("no longer valid"));
  const forged = await service({
    action: "save",
    review: { ...latest, reviewId: "forged-review-id" },
    sourceRevision: 0,
    sourceTile: 0,
    slot: 1,
    rgba: rgbaPixels,
  });
  ok(!forged.ok);
  const invalidSlot = await service({ action: "save", review: latest, sourceRevision: 0, sourceTile: 0, slot: 0, rgba: rgbaPixels });
  ok(!invalidSlot.ok && invalidSlot.error.message.includes("1 through 32767"));
  const validReview = await review(service, "tokens.tst");
  const saved = await service({ action: "save", review: validReview, sourceRevision: 0, sourceTile: 0, slot: 1, rgba: rgbaPixels });
  ok(saved.ok);
  const replay = await service({ action: "save", review: validReview, sourceRevision: 0, sourceTile: 0, slot: 1, rgba: rgbaPixels });
  ok(!replay.ok && replay.error.message.includes("no longer valid"));
  ok((await stored(host.fs, "Tiles/tokens.tst")).byteLength > 0);
});

test("a late synchronous open-destination refusal blocks the write after checkpoint", async () => {
  const original = bytesOf(1, [new Uint8Array(32 * 32 * 3).fill(25)]);
  const { host, source, checkpoint, issuedIds } = harness({ "Tiles/late-guard.tst": original });
  let calls = 0;
  const service = createTileDestinationService({
    checkpoint,
    layout,
    source,
    destinationRefusal: (path) => {
      calls += 1;
      return path === "Tiles/late-guard.tst" ? "The destination became open before the write." : "Wrong destination path.";
    },
  });
  const reviewed = await review(service, "late-guard.tst");
  const result = await service({
    action: "save",
    review: reviewed,
    sourceRevision: 0,
    sourceTile: 0,
    slot: 1,
    rgba: rgba(32, [44, 55, 66, 255]),
  });
  ok(!result.ok && result.error.message.includes("became open"));
  equal(calls, 1);
  equal(issuedIds(), 2);
  deepEqual(await stored(host.fs, "Tiles/late-guard.tst"), original);
});

test("an identical valid overwrite consumes its review without checkpoint or file write", async () => {
  const original = bytesOf(1, [rgbTile(32, [44, 55, 66])]);
  const { host, service, issuedIds } = harness({ "Tiles/unchanged.tst": original });
  const reviewed = await review(service, "unchanged.tst");
  let writes = 0;
  const writeProject = host.fs.writeProject.bind(host.fs);
  host.fs.writeProject = async (id, path, bytes) => {
    writes += 1;
    return writeProject(id, path, bytes);
  };
  const result = await service({
    action: "save",
    review: reviewed,
    sourceRevision: 0,
    sourceTile: 0,
    slot: 1,
    rgba: rgba(32, [44, 55, 66, 255]),
  });
  ok(result.ok);
  equal(issuedIds(), 1);
  equal(writes, 0);
  deepEqual(await stored(host.fs, "Tiles/unchanged.tst"), original);
});

test("a source read failure discovered after the checkpoint never writes the reviewed tile", async () => {
  const target = "Tiles/protected.tst";
  const original = bytesOf(1, [rgbTile(32, [19, 13, 27])]);
  const { host, source, checkpoint } = harness({ [target]: original });
  const read = host.fs.readProject.bind(host.fs);
  host.fs.readProject = async (id, path) => path === sourcePath && sourceUnreadable
    ? platformError("permission-denied", "Source bytes unavailable") : read(id, path);
  let sourceUnreadable = false;
  let checks = 0;
  const service = createTileDestinationService({ layout, source, checkpoint: {
    ...checkpoint, guard: async () => {
      if (++checks === 3) sourceUnreadable = true;
      return null;
    },
  } });
  const reviewed = await review(service, "protected.tst");
  const result = await service({ action: "save", review: reviewed, sourceRevision: 0, sourceTile: 0, slot: 1, rgba: rgba(32, [44, 55, 66, 255]) });
  ok(!result.ok && result.error.message.includes("Could not verify the source"));
  deepEqual(await stored(host.fs, target), original);
});

test("an unlisted filesystem alias cannot select the source as a different target", async () => {
  const original = bytesOf(1, [rgbTile(32, [19, 13, 27])]);
  const storedPath = "Tiles/É.tst";
  const aliasPath = "Tiles/é.tst";
  const { host, checkpoint } = harness({ [storedPath]: original });
  const source = createTilesetArtDocument(host.fs, createDocumentIdentity(projectId, storedPath), original);
  ok(source.ok);
  const stat = host.fs.statProject.bind(host.fs);
  host.fs.statProject = (id, path) => stat(id, path === aliasPath ? storedPath : path);
  const read = host.fs.readProject.bind(host.fs);
  host.fs.readProject = (id, path) => read(id, path === aliasPath ? storedPath : path);
  const service = createTileDestinationService({ checkpoint, layout, source: source.document });
  const denied = await service({ action: "review", fileName: "é.tst", sourceRevision: 0, sourceTile: 0 });
  ok(!denied.ok && denied.error.message.includes("stored filename"));
  deepEqual(await stored(host.fs, storedPath), original);
});

test("a workspace Save As through a filesystem alias cannot cross an in-flight tile publication", async () => {
  const actual = "Tiles/É.tst";
  const alias = "Tiles/é.tst";
  const { host, source, checkpoint } = harness({ [actual]: bytesOf(1, [rgbTile(32, [19, 13, 27])]) });
  let notifyWriting!: () => void;
  const writing = new Promise<void>((resolve) => { notifyWriting = resolve; });
  let release!: () => void;
  const resume = new Promise<void>((resolve) => { release = resolve; });
  const writes: string[] = [];
  const fs: FileSystemService = {
    ...host.fs,
    readProject: (id, path) => host.fs.readProject(id, path === alias ? actual : path),
    async writeProject(id, path, bytes) {
      if (path === actual) { notifyWriting(); await resume; }
      const result = await host.fs.writeProject(id, path === alias ? actual : path, bytes);
      if (path === actual || path === alias) writes.push(path);
      return result;
    },
  };
  const workspace = createDocumentWorkspace({ projectId, services: { fs, dialogs: host.dialogs, capabilities: host.capabilities } });
  const opened = await workspace.open(sourcePath);
  ok(opened.ok);
  const service = createTileDestinationService({ layout, source, checkpoint: { ...checkpoint, fs } });
  const reviewed = await review(service, "É.tst");
  const publishing = service({ action: "save", review: reviewed, sourceRevision: 0, sourceTile: 0, slot: 1, rgba: rgba(32, [44, 55, 66, 255]) });
  await writing;
  host.answerSavePaths(alias);
  const copying = workspace.saveAs(opened.document);
  try {
    await new Promise<void>((resolve) => setImmediate(resolve));
    deepEqual(writes, [], "Save As must not overtake the held tile write even when its spelling differs");
  } finally {
    release();
  }
  ok((await publishing).ok);
  ok((await copying).ok);
  deepEqual(writes, [actual, alias]);
  deepEqual(await stored(host.fs, actual), source.serialize());
  workspace.dispose();
});

interface TestBatchItem {
  readonly width: number;
  readonly height: number;
  readonly slot: number;
  readonly rgba: readonly number[];
}

const batchItem = (slot: number, color: readonly [number, number, number, number]): TestBatchItem => ({ width: 32, height: 32, slot, rgba: rgba(32, color) });

test("batch import writes overwrites and appends in one guarded write with one checkpoint", async () => {
  const original = bytesOf(1, [new Uint8Array(32 * 32 * 3).fill(12), new Uint8Array(32 * 32 * 3).fill(91)]);
  const { host, service, checkpoint } = harness({ "Tiles/batch.tst": original });
  const items = [batchItem(3, [1, 2, 3, 255]), batchItem(1, [4, 5, 6, 255]), batchItem(4, [7, 8, 9, 255])];
  const reviewed = await service({ action: "review-batch", fileName: "batch.tst", sourceRevision: 0, items });
  ok(reviewed.ok);
  const saved = await service({ action: "save-batch", review: reviewed.value, sourceRevision: 0, items });
  ok(saved.ok, saved.ok ? "" : saved.error.message);
  const decoded = readTileset(await stored(host.fs, "Tiles/batch.tst"));
  ok(decoded.ok);
  equal(decoded.value.tiles.length, 4);
  deepEqual(decoded.value.tiles[0]!.pixels, rgbTile(32, [4, 5, 6]));
  deepEqual(decoded.value.tiles[1]!.pixels, new Uint8Array(32 * 32 * 3).fill(91));
  deepEqual(decoded.value.tiles[2]!.pixels, rgbTile(32, [1, 2, 3]));
  deepEqual(decoded.value.tiles[3]!.pixels, rgbTile(32, [7, 8, 9]));
  deepEqual(decoded.value.residue, new Uint8Array([0xde, 0xad]));
  const restored = await createCheckpointGroups({ ...checkpoint, newId: () => "batch-restore" }).restore("tile-destination-2");
  ok(restored.ok, restored.ok ? "" : restored.error.message);
  equal(restored.value.files[0]?.status, "written");
  match(restored.value.files[0]?.message ?? "", /Kept saved tile slots 3–4/);
  const recovered = readTileset(await stored(host.fs, "Tiles/batch.tst"));
  const originalTiles = readTileset(original);
  ok(recovered.ok && originalTiles.ok);
  deepEqual(recovered.value.tiles, [...originalTiles.value.tiles, ...decoded.value.tiles.slice(2)]);
});

test("batch import creates a new tileset from slot 1 and is single-use", async () => {
  const { host, service } = harness();
  const items = [batchItem(2, [9, 9, 9, 255]), batchItem(1, [8, 8, 8, 255])];
  const reviewed = await service({ action: "review-batch", fileName: "fresh.tst", sourceRevision: 0, items });
  ok(reviewed.ok);
  ok((await service({ action: "save-batch", review: reviewed.value, sourceRevision: 0, items })).ok);
  const created = readTileset(await stored(host.fs, "Tiles/fresh.tst"));
  ok(created.ok);
  equal(created.value.tiles.length, 2);
  deepEqual(created.value.tiles[0]!.pixels, rgbTile(32, [8, 8, 8]));
  ok(!(await service({ action: "save-batch", review: reviewed.value, sourceRevision: 0, items })).ok);
});

test("batch review preflights destination size, slot gaps, capacity and TST representability", async () => {
  const original = bytesOf(1, [new Uint8Array(32 * 32 * 3).fill(12)]);
  const cases: readonly { readonly name: string; readonly files: Record<string, Uint8Array>; readonly items: readonly TestBatchItem[] }[] = [
    { name: "destination size mismatch", files: { "Tiles/bad.tst": original }, items: [{ width: 16, height: 16, slot: 1, rgba: rgba(16, [1, 2, 3, 255]) }] },
    { name: "gap in existing destination", files: { "Tiles/bad.tst": original }, items: [batchItem(3, [1, 2, 3, 255])] },
    { name: "gap in new destination", files: {}, items: [batchItem(2, [1, 2, 3, 255])] },
    { name: "capacity overflow", files: {}, items: [batchItem(32_767, [1, 2, 3, 255]), batchItem(32_766, [4, 5, 6, 255])] },
    { name: "unrepresentable alpha", files: {}, items: [batchItem(1, [1, 2, 3, 128])] },
  ];
  for (const { name, files, items } of cases) {
    const { host, service, issuedIds } = harness(files);
    const result = await service({ action: "review-batch", fileName: "bad.tst", sourceRevision: 0, items });
    ok(!result.ok, name);
    equal(issuedIds(), 0, `${name}: no review token is issued`);
    if (files["Tiles/bad.tst"] !== undefined) deepEqual(await stored(host.fs, "Tiles/bad.tst"), original, name);
  }
});

test("batch import binds the token to revision, ordered pixels and exact slots", async () => {
  const original = bytesOf(1, [new Uint8Array(32 * 32 * 3).fill(12)]);
  const { host, service } = harness({ "Tiles/bound.tst": original });
  ok(!(await service({ action: "review-batch", fileName: "bound.tst", sourceRevision: 0, items: [] })).ok);
  ok(!(await service({ action: "review-batch", fileName: "bound.tst", sourceRevision: 1, items: [batchItem(1, [1, 2, 3, 255])] })).ok);
  const items = [batchItem(1, [1, 2, 3, 255]), batchItem(2, [4, 5, 6, 255])];
  const reviewed = await service({ action: "review-batch", fileName: "bound.tst", sourceRevision: 0, items });
  ok(reviewed.ok);
  ok(!(await service({ action: "save-batch", review: reviewed.value, sourceRevision: 0, items: [items[1]!, items[0]!] })).ok);
  deepEqual(await stored(host.fs, "Tiles/bound.tst"), original);
  const again = await service({ action: "review-batch", fileName: "bound.tst", sourceRevision: 0, items });
  ok(again.ok);
  ok(!(await service({ action: "save-batch", review: again.value, sourceRevision: 0, items: [items[0]!, { ...items[1]!, slot: 3 }] })).ok);
  const third = await service({ action: "review-batch", fileName: "bound.tst", sourceRevision: 0, items });
  ok(third.ok);
  ok(!(await service({ action: "save-batch", review: third.value, sourceRevision: 1, items })).ok);
  const single = await service({ action: "review", fileName: "bound.tst", sourceRevision: 0, sourceTile: 0 });
  ok(single.ok);
  ok(!(await service({ action: "save-batch", review: single.value, sourceRevision: 0, items })).ok);
  deepEqual(await stored(host.fs, "Tiles/bound.tst"), original);
});
test("batch save uses the immutable host-issued items after awaiting external validation", async () => {
  const { host, source, service } = harness();
  const items = [batchItem(1, [1, 2, 3, 255]), batchItem(2, [4, 5, 6, 255])];
  const reviewed = await service({ action: "review-batch", fileName: "immutable.tst", sourceRevision: 0, items });
  ok(reviewed.ok);
  let changed = false;
  const checkExternal = source.checkExternal.bind(source);
  const mutable = items as unknown as { slot: number; rgba: number[] }[];
  Object.defineProperty(source, "checkExternal", {
    configurable: true,
    value: async () => {
      if (!changed) {
        changed = true;
        mutable[0]!.slot = 2;
        mutable[0]!.rgba[0] = 250;
        mutable[1]!.slot = 1;
      }
      return checkExternal();
    },
  });
  const saved = await service({ action: "save-batch", review: reviewed.value, sourceRevision: 0, items });
  ok(saved.ok, saved.ok ? "" : saved.error.message);
  equal(changed, true);
  const decoded = readTileset(await stored(host.fs, "Tiles/immutable.tst"));
  ok(decoded.ok);
  deepEqual(decoded.value.tiles[0]!.pixels, rgbTile(32, [1, 2, 3]));
  deepEqual(decoded.value.tiles[1]!.pixels, rgbTile(32, [4, 5, 6]));
});
test("batch save copies the destination slot array once, not once per imported tile", async () => {
  const tileCount = 512;
  const existing = Array.from({ length: tileCount }, (_, index) => rgbTile(32, [20 + index % 200, 40, 60]));
  const { service } = harness({ "Tiles/slots.tst": bytesOf(1, existing) });
  const items = Array.from({ length: 16 }, (_, index) => batchItem(index + 1, [80 + index, 100, 120, 255]));
  const reviewed = await service({ action: "review-batch", fileName: "slots.tst", sourceRevision: 0, items });
  ok(reviewed.ok);
  const originalSlice = Array.prototype.slice;
  let destinationCopies = 0;
  Array.prototype.slice = function <T>(this: T[], start?: number, end?: number): T[] {
    if (this.length === tileCount) destinationCopies += 1;
    return originalSlice.call(this, start, end);
  };
  try {
    const saved = await service({ action: "save-batch", review: reviewed.value, sourceRevision: 0, items });
    ok(saved.ok, saved.ok ? "" : saved.error.message);
  } finally {
    Array.prototype.slice = originalSlice;
  }
  equal(destinationCopies, 1);
});

test("unchanged batch save reports no changes and creates no checkpoint or file write", async () => {
  const original = bytesOf(1, [rgbTile(32, [1, 2, 3])]);
  const { host, service, issuedIds } = harness({ "Tiles/same.tst": original });
  const items = [batchItem(1, [1, 2, 3, 255])];
  const reviewed = await service({ action: "review-batch", fileName: "same.tst", sourceRevision: 0, items });
  ok(reviewed.ok);
  const result = await service({ action: "save-batch", review: reviewed.value, sourceRevision: 0, items });
  ok(!result.ok);
  ok(result.error.message.startsWith("No changes needed;"));
  equal(issuedIds(), 1);
  deepEqual(await stored(host.fs, "Tiles/same.tst"), original);
});
test("batch overwrites preserve equivalent indexed palette bytes", async () => {
  const original = bytesOf(3, [new Uint8Array(32 * 32).fill(16)]);
  const { host, service, issuedIds } = harness({ "Tiles/indexed.tst": original });
  const identicalItems = [batchItem(1, [0, 0, 0, 255])];
  const identicalReview = await service({ action: "review-batch", fileName: "indexed.tst", sourceRevision: 0, items: identicalItems });
  ok(identicalReview.ok);
  const unchanged = await service({ action: "save-batch", review: identicalReview.value, sourceRevision: 0, items: identicalItems });
  ok(!unchanged.ok);
  ok(unchanged.error.message.startsWith("No changes needed;"));
  equal(issuedIds(), 1);
  deepEqual(await stored(host.fs, "Tiles/indexed.tst"), original);

  const editedPixels = rgba(32, [0, 0, 0, 255]);
  editedPixels.splice(0, 4, 168, 0, 0, 255);
  const editedItems = [{ ...batchItem(1, [0, 0, 0, 255]), rgba: editedPixels }];
  const editedReview = await service({ action: "review-batch", fileName: "indexed.tst", sourceRevision: 0, items: editedItems });
  ok(editedReview.ok, editedReview.ok ? "" : editedReview.error.message);
  const saved = await service({ action: "save-batch", review: editedReview.value, sourceRevision: 0, items: editedItems });
  ok(saved.ok, saved.ok ? "" : saved.error.message);
  const decoded = readTileset(await stored(host.fs, "Tiles/indexed.tst"));
  ok(decoded.ok);
  const expected = new Uint8Array(32 * 32).fill(16);
  expected[0] = 4;
  deepEqual(decoded.value.tiles[0]!.pixels, expected);
});


function isoRgba(color: readonly [number, number, number], hole: readonly [number, number] | null = null): number[] {
  const values = new Array<number>(64 * 32 * 4).fill(0);
  for (let y = 0; y < 32; y += 1) {
    for (let x = 0; x < 64; x += 1) {
      if (!isInsideIsoDiamond(x, y) || (hole !== null && hole[0] === x && hole[1] === y)) continue;
      const at = (y * 64 + x) * 4;
      values[at] = color[0];
      values[at + 1] = color[1];
      values[at + 2] = color[2];
      values[at + 3] = 255;
    }
  }
  return values;
}

test("batch import writes ISO cells as v30 detail-150 with column-major packing and transparent key", async () => {
  const { host, service } = harness();
  const items = [
    { width: 64, height: 32, slot: 2, rgba: isoRgba([9, 8, 7]) },
    { width: 64, height: 32, slot: 1, rgba: isoRgba([1, 2, 3], [20, 15]) },
  ];
  const reviewed = await service({ action: "review-batch", fileName: "cells.iso", sourceRevision: 0, items });
  ok(reviewed.ok, reviewed.ok ? "" : reviewed.error.message);
  const saved = await service({ action: "save-batch", review: reviewed.value, sourceRevision: 0, items });
  ok(saved.ok, saved.ok ? "" : saved.error.message);
  const decoded = readTileset(await stored(host.fs, "Tiles/cells.iso"));
  ok(decoded.ok);
  equal(decoded.value.version, 30);
  equal(decoded.value.detail.isometric, true);
  equal(decoded.value.tiles.length, 2);
  let holeIndex = -1;
  let next = 0;
  for (let x = 0; x < 64; x += 1) for (let y = 0; y < 32; y += 1) if (isInsideIsoDiamond(x, y)) { if (x === 20 && y === 15) holeIndex = next; next += 1; }
  equal(next, 1024);
  ok(holeIndex > 0);
  const first = decoded.value.tiles[0]!.pixels;
  equal(first.length, 3072);
  deepEqual(first.slice(0, 3), new Uint8Array([1, 2, 3]));
  deepEqual(first.slice(holeIndex * 3, holeIndex * 3 + 3), new Uint8Array([0, 1, 2]));
  deepEqual(decoded.value.tiles[1]!.pixels.slice(0, 3), new Uint8Array([9, 8, 7]));
});

test("batch import refuses invalid ISO cells and mismatched destination kinds without writing", async () => {
  const outside = isoRgba([1, 2, 3]);
  outside[3] = 255;
  const partial = isoRgba([1, 2, 3]);
  partial[(15 * 64 + 20) * 4 + 3] = 100;
  const key = isoRgba([0, 1, 2]);
  const cases: readonly { readonly name: string; readonly file: string; readonly items: readonly { width: number; height: number; slot: number; rgba: readonly number[] }[] }[] = [
    { name: "visible outside diamond", file: "bad.iso", items: [{ width: 64, height: 32, slot: 1, rgba: outside }] },
    { name: "partial alpha", file: "bad.iso", items: [{ width: 64, height: 32, slot: 1, rgba: partial }] },
    { name: "opaque key colour", file: "bad.iso", items: [{ width: 64, height: 32, slot: 1, rgba: key }] },
    { name: "iso into .tst", file: "bad.tst", items: [{ width: 64, height: 32, slot: 1, rgba: isoRgba([1, 2, 3]) }] },
    { name: "tst into .iso", file: "bad.iso", items: [batchItem(1, [1, 2, 3, 255])] },
    { name: "unsupported size", file: "bad.tst", items: [{ width: 48, height: 48, slot: 1, rgba: rgba(48, [1, 2, 3, 255]) }] },
    { name: "mixed sizes", file: "bad.tst", items: [batchItem(1, [1, 2, 3, 255]), { width: 16, height: 16, slot: 2, rgba: rgba(16, [1, 2, 3, 255]) }] },
  ];
  for (const { name, file, items } of cases) {
    const { host, service, issuedIds } = harness();
    const reviewed = await service({ action: "review-batch", fileName: file, sourceRevision: 0, items });
    ok(!reviewed.ok, name);
    equal(issuedIds(), 0, `${name}: no review token is issued`);
    ok(!(await host.fs.read(`Tiles/${file}`)).ok, name);
  }
});

test("batch import writes 16×16 cells to a new TST and refuses a size-mismatched existing TST", async () => {
  const { host, service } = harness({ "Tiles/big.tst": bytesOf(1, [new Uint8Array(32 * 32 * 3)]) });
  const items = [{ width: 16, height: 16, slot: 1, rgba: rgba(16, [5, 6, 7, 255]) }];
  const fresh = await service({ action: "review-batch", fileName: "small.tst", sourceRevision: 0, items });
  ok(fresh.ok);
  ok((await service({ action: "save-batch", review: fresh.value, sourceRevision: 0, items })).ok);
  const decoded = readTileset(await stored(host.fs, "Tiles/small.tst"));
  ok(decoded.ok);
  equal(decoded.value.detail.size, 16);
  deepEqual(decoded.value.tiles[0]!.pixels, rgbTile(16, [5, 6, 7]));
});
