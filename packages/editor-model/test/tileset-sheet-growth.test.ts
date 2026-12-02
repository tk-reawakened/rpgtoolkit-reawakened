import { deepEqual, equal, match, ok } from "node:assert/strict";
import { createHash } from "node:crypto";
import { test } from "node:test";
import { BinaryReader, readTileBitmap, readTileset, TILE_BITMAP_MAGIC, tilesetDetail, writeTileBitmap, writeTileset } from "@tk-reawakened/core";
import { platformError } from "@tk-reawakened/platform-services";
import { createMemoryPlatformServices } from "@tk-reawakened/platform-services/testing";
import { createCheckpointGroups } from "../src/checkpoint-groups.ts";
import { growTilesetSheet } from "../src/tileset-sheet-growth.ts";
import { saveTilesetSheetBrush } from "../src/tileset-sheet-brush.ts";
import { createDocumentWorkspace } from "../src/workspace.ts";

const projectId = "memory-project";
const groupFolder = "Game/Village";
const tilesetPath = `${groupFolder}/Tiles/outside/roof.tst`;
const bitmapPath = `${groupFolder}/Bitmap/roof.tbm`;
const first = "outside\\roof.tst2";
const second = "outside\\roof.tst1";

function project(refuseBitmap = false, externalHistory?: Parameters<typeof createDocumentWorkspace>[0]["externalHistory"]) {
  const tiles = [0x25, 0xe8].map((color) => ({ pixels: new Uint8Array(32 * 32 * 3).fill(color) }));
  const tst = writeTileset({ version: 20, detail: tilesetDetail(1)!, tiles, residue: new Uint8Array([0xab]) });
  const tbm = writeTileBitmap({
    magic: TILE_BITMAP_MAGIC, major: 3, minor: 0, width: 2, height: 1, residue: new Uint8Array([0xcd]),
    cells: [first, "padding-a", second, "padding-b", "padding-c", "padding-d"].map((tile, i) => ({ tile, r: i, g: 0, b: 0 })),
  });
  ok(tst.ok);
  ok(tbm.ok);
  const initialTileset = tst.value;
  const initialBitmap = tbm.value;
  const host = createMemoryPlatformServices({ files: { [tilesetPath]: initialTileset, [bitmapPath]: initialBitmap } });
  const fs = {
    ...host.fs,
    writeProject: async (id: string, path: string, bytes: Uint8Array) => path === bitmapPath && refuseBitmap
      ? platformError("permission-denied", "The layout file is locked.") : host.fs.writeProject(id, path, bytes),
  };
  const workspace = createDocumentWorkspace({ projectId, services: { ...host, fs }, ...(externalHistory === undefined ? {} : { externalHistory }) });
  const grow = (width: number, height: number) => growTilesetSheet({
    fs, projectId, layout: { projectFolder: groupFolder }, checkpoints: workspace.checkpoints,
    request: { tilesetPath, bitmapPath, width, height },
  });
  const saveBrush = (fileName: string, references: readonly string[]) => saveTilesetSheetBrush({
    fs, projectId, layout: { projectFolder: groupFolder }, checkpoints: workspace.checkpoints,
    tilesetPath, bitmapPath, fileName, selection: { x0: 1, x1: 1, y0: 0, y1: 0 }, references,
  });
  return { host, workspace, grow, saveBrush, initialTileset, initialBitmap, tiles };
}

test("growth records the existing two files, then appends transparent slots without changing cells or slot bytes", async () => {
  const { host, workspace, grow, initialTileset, initialBitmap, tiles } = project();
  const openTileset = await workspace.open(tilesetPath);
  const openBitmap = await workspace.open(bitmapPath);
  ok(openTileset.ok && openBitmap.ok);
  host.answerQuestions("continue");
  const result = await grow(3, 2);
  ok(result.ok, !result.ok ? result.error.message : undefined);
  deepEqual(result.value.files.map(({ path, status }) => [path, status]), [[tilesetPath, "written"], [bitmapPath, "written"]]);
  equal(result.value.files[1]?.dependsOn?.[0], tilesetPath);
  const tst = readTileset(host.bytesOf(tilesetPath)!);
  const tbm = readTileBitmap(new BinaryReader(host.bytesOf(bitmapPath)!));
  ok(tst.ok && tbm.ok);
  equal(tst.value.tiles.length, 6);
  deepEqual(tst.value.tiles.slice(0, 2), tiles);
  deepEqual([...tst.value.tiles[2]!.pixels.slice(0, 6)], [0, 1, 2, 0, 1, 2]);
  deepEqual(tst.value.residue, new Uint8Array([0xab]));
  deepEqual([tbm.value.width, tbm.value.height], [3, 2]);
  deepEqual(tbm.value.cells.map(({ tile, r }) => [tile, r]), [
    [first, 0], ["outside\\roof.tst3", 0], ["", 0], [second, 2], ["outside\\roof.tst4", 0], ["", 0],
    ["outside\\roof.tst5", 0], ["outside\\roof.tst6", 0], ["", 0], ["", 0], ["", 0], ["", 0],
  ]);
  deepEqual(tbm.value.residue, new Uint8Array([0xcd]));
  deepEqual(openTileset.document.serialize(), host.bytesOf(tilesetPath));
  deepEqual(openBitmap.document.serialize(), host.bytesOf(bitmapPath));
  const grownTileset = host.bytesOf(tilesetPath)!;
  equal(workspace.undo(openTileset.document).ok, false, "the group write is not an ordinary document undo");
  equal(workspace.undo(openBitmap.document).ok, false, "the group write is not an ordinary document undo");
  ok(openTileset.document.apply({ type: "paint-tileset-pixels", tile: 0, changes: [{ x: 1, y: 1, rgba: [7, 8, 9, 255] }] }).ok);
  host.answerQuestions("continue");
  const refusedDirtyRestore = await workspace.restoreHistoryGroup(result.value.id);
  equal(refusedDirtyRestore.files[0]?.result, "failed");
  match(refusedDirtyRestore.files[0]?.message ?? "", /unsaved changes/);
  deepEqual(host.bytesOf(tilesetPath), grownTileset);
  ok(openTileset.document.apply({ type: "paint-tileset-pixels", tile: 4, changes: [{ x: 3, y: 1, rgba: [130, 49, 76, 255] }] }).ok);
  const savedDirtyEdit = await openTileset.document.save("manual");
  ok(savedDirtyEdit.ok);
  const paintedTileset = host.bytesOf(tilesetPath)!;
  const restored = await workspace.restoreHistoryGroup(result.value.id);
  deepEqual(restored.files.map(({ path, result }) => [path, result]), [[bitmapPath, "restored"], [tilesetPath, "already-as-wanted"]]);
  deepEqual(openTileset.document.serialize(), host.bytesOf(tilesetPath));
  deepEqual(openBitmap.document.serialize(), host.bytesOf(bitmapPath));
  deepEqual(host.bytesOf(tilesetPath), paintedTileset, "restoring the layout preserves ordinary edits and allocated slots");
  deepEqual(host.bytesOf(bitmapPath), initialBitmap);
  const versions = await workspace.history.documentTimeline(tilesetPath);
  const oldVersion = versions.find(({ reason }) => reason === "checkpoint");
  ok(oldVersion !== undefined);
  deepEqual((await workspace.history.preview(oldVersion.id))?.bytes, initialTileset);
  const restoredPixels = await workspace.restoreHistoryEntry(oldVersion.id);
  equal(restoredPixels.files[0]?.result, "restored");
  match(restoredPixels.files[0]?.message ?? "", /Kept saved tile slots 3–6/);
  const before = readTileset(paintedTileset);
  const after = readTileset(host.bytesOf(tilesetPath)!);
  ok(before.ok && after.ok);
  deepEqual(after.value.tiles, [...tiles, ...before.value.tiles.slice(2)]);
  deepEqual(openTileset.document.serialize(), host.bytesOf(tilesetPath));
  ok(restoredPixels.restoreGroupId !== null);
  const undone = await workspace.restoreHistoryGroup(restoredPixels.restoreGroupId);
  equal(undone.files[0]?.result, "restored");
  deepEqual(host.bytesOf(tilesetPath), paintedTileset);
  equal(workspace.undo(openBitmap.document).ok, false, "restoring the group establishes a fresh saved baseline");
  workspace.dispose();
});

test("a refused layout write leaves a valid existing layout and a recoverable appended tileset", async () => {
  const { host, workspace, grow, initialBitmap } = project(true);
  host.answerQuestions("continue");
  const result = await grow(3, 1);
  ok(result.ok);
  deepEqual(result.value.files.map(({ path, status }) => [path, status]), [[tilesetPath, "written"], [bitmapPath, "failed"]]);
  match(result.value.files[1]!.message ?? "", /layout file is locked/);
  deepEqual(host.bytesOf(bitmapPath), initialBitmap);
  const tst = readTileset(host.bytesOf(tilesetPath)!);
  ok(tst.ok);
  equal(tst.value.tiles.length, 3);
  workspace.dispose();
});

test("a layout cannot shrink or overwrite pending edits in its open tileset", async () => {
  const { host, workspace, grow, initialTileset, initialBitmap } = project();
  const shrink = await grow(1, 2);
  ok(!shrink.ok);
  match(shrink.error.message, /preserve every existing sheet cell/);
  const source = await workspace.open(tilesetPath);
  ok(source.ok);
  ok(source.document.apply({ type: "paint-tileset-pixels", tile: 0, changes: [{ x: 2, y: 3, rgba: [1, 5, 9, 255] }] }).ok);
  host.answerQuestions("continue");
  const stale = await grow(3, 1);
  ok(!stale.ok);
  match(stale.error.message, /changed since review/);
  equal(source.document.getSnapshot().dirty, true);
  deepEqual(host.bytesOf(tilesetPath), initialTileset);
  deepEqual(host.bytesOf(bitmapPath), initialBitmap);
  workspace.dispose();
});
test("growth recovery refuses a bitmap currently owned by another editor and can be retried after it closes", async () => {
  let foreignBytes: Uint8Array | null = null;
  const externalHistory = {
    current: async (path: string) => path === bitmapPath && foreignBytes !== null ? { bytes: foreignBytes, dirty: false } : null,
    apply: async () => null,
  };
  const { host, workspace, grow, initialBitmap } = project(false, externalHistory);
  foreignBytes = initialBitmap;
  const blockedGrowth = await grow(3, 1);
  ok(!blockedGrowth.ok);
  match(blockedGrowth.error.message, /open in another editor/);
  deepEqual(host.bytesOf(bitmapPath), initialBitmap);
  foreignBytes = null;
  host.answerQuestions("continue");
  const grown = await grow(3, 1);
  ok(grown.ok);
  foreignBytes = host.bytesOf(bitmapPath)!;
  const grownTileset = host.bytesOf(tilesetPath)!;
  const refused = await workspace.restoreHistoryGroup(grown.value.id);
  deepEqual(refused.files.map(({ path, result }) => [path, result]), [[tilesetPath, "failed"], [bitmapPath, "failed"]]);
  deepEqual(host.bytesOf(bitmapPath), foreignBytes);
  deepEqual(host.bytesOf(tilesetPath), grownTileset);
  foreignBytes = null;
  const restored = await workspace.restoreHistoryGroup(grown.value.id);
  deepEqual(restored.files.map(({ path, result }) => [path, result]), [[bitmapPath, "restored"], [tilesetPath, "already-as-wanted"]]);
  deepEqual(host.bytesOf(bitmapPath), initialBitmap);
  workspace.dispose();
});

test("standalone Retry remaining cannot replace a newer tileset and invalidate a grown layout", async () => {
  const { host, workspace } = project();
  workspace.dispose();
  let denyTilesetWrite = true;
  let serial = 0;
  const fs = {
    ...host.fs,
    writeProject: async (id: string, path: string, bytes: Uint8Array) => path === tilesetPath && denyTilesetWrite
      ? platformError("permission-denied", "The tileset is temporarily locked.") : host.fs.writeProject(id, path, bytes),
  };
  const environment = {
    fs, projectId, hash: async (value: Uint8Array) => createHash("sha256").update(value).digest("hex"),
    newId: () => `growth-${++serial}`, time: () => "2026-11-15T00:00:00.000Z",
    guard: async () => null, consent: async () => true,
  };
  const grow = (width: number) => growTilesetSheet({
    fs, projectId, layout: { projectFolder: groupFolder }, checkpoints: createCheckpointGroups(environment),
    request: { tilesetPath, bitmapPath, width, height: 1 },
  });
  const interrupted = await grow(3);
  ok(interrupted.ok);
  equal(interrupted.value.files[0]?.status, "failed");
  denyTilesetWrite = false;
  const painted = host.bytesOf(tilesetPath)!.slice();
  painted[6] = 0xb2;
  host.seed(tilesetPath, painted);
  const restored = await createCheckpointGroups(environment).restore(interrupted.value.id);
  ok(restored.ok);
  const retained = restored.value.files.find(({ path }) => path === tilesetPath);
  equal(retained?.status, "already-as-wanted");
  deepEqual(host.bytesOf(tilesetPath), painted, "restoring a failed grow cannot overwrite later paint at the same slot count");
  const newer = await grow(4);
  ok(newer.ok);
  deepEqual(newer.value.files.map(({ status }) => status), ["written", "written"]);
  const tileset = host.bytesOf(tilesetPath)!;
  const bitmap = host.bytesOf(bitmapPath)!;
  const recovery = createCheckpointGroups(environment);
  const retry = await recovery.retry(interrupted.value.id);
  ok(retry.ok);
  equal(retry.value.files[0]?.status, "failed");
  match(retry.value.files[0]?.message ?? "", /newer saved file was kept/);
  deepEqual(host.bytesOf(tilesetPath), tileset);
  deepEqual(host.bytesOf(bitmapPath), bitmap);
});

test("older ordinary wizard Restore and Retry cannot remove newer sheet slots", async () => {
  const { host, workspace, grow } = project();
  const original = readTileset(host.bytesOf(tilesetPath)!);
  ok(original.ok);
  const appended = writeTileset({ ...original.value, tiles: [...original.value.tiles, original.value.tiles[0]!] });
  ok(appended.ok);
  host.answerQuestions("continue", "continue", "continue", "continue");
  const interrupted = await workspace.checkpoints.begin([tilesetPath]);
  ok(interrupted.ok);
  const ordinary = await workspace.checkpoints.commit([{ path: tilesetPath, bytes: appended.value }]);
  ok(ordinary.ok && ordinary.value.files[0]?.status === "written");
  const grown = await grow(3, 1);
  ok(grown.ok && grown.value.files.every(({ status }) => status === "written"));
  const tileset = host.bytesOf(tilesetPath)!;
  const bitmap = host.bytesOf(bitmapPath)!;
  const restored = await workspace.checkpoints.restore(ordinary.value.id);
  ok(restored.ok);
  equal(restored.value.files[0]?.status, "already-as-wanted");
  match(restored.value.files[0]?.message ?? "", /Kept saved tile slots 3–4/);
  const retried = await workspace.checkpoints.retry(interrupted.value.id);
  ok(retried.ok);
  equal(retried.value.files[0]?.status, "failed");
  match(retried.value.files[0]?.message ?? "", /newer saved file was kept/);
  deepEqual(host.bytesOf(tilesetPath), tileset);
  deepEqual(host.bytesOf(bitmapPath), bitmap);
  workspace.dispose();
});

test("History keeps saved slots when deleting a created tileset or restoring an incompatible older layout", async () => {
  const { host, workspace, initialTileset } = project();
  const path = `${groupFolder}/Tiles/outside/new.tst`;
  const created = await workspace.checkpoints.commit([{ path, bytes: initialTileset }]);
  ok(created.ok);
  equal(created.value.files[0]?.status, "written");
  const removed = await workspace.checkpoints.restore(created.value.id);
  ok(removed.ok);
  equal(removed.value.files[0]?.status, "kept-changed");
  match(removed.value.files[0]?.message ?? "", /Kept saved tile slots 1–2/);
  deepEqual(host.bytesOf(path), initialTileset);

  const older = writeTileset({ version: 20, detail: tilesetDetail(2)!, tiles: [{ pixels: new Uint8Array(16 * 16 * 3) }],
    residue: new Uint8Array() });
  ok(older.ok);
  const incompatible = await workspace.checkpoints.restoreTargets([{ path, bytes: older.value }]);
  ok(incompatible.ok);
  equal(incompatible.value.files[0]?.status, "kept-changed");
  match(incompatible.value.files[0]?.message ?? "", /different tileset format/);
  deepEqual(host.bytesOf(path), initialTileset);
  workspace.dispose();
});

test("restoring an earlier sheet layout preserves slots used by a later brush and sheet growth", async () => {
  const { host, workspace, grow, initialBitmap } = project();
  host.answerQuestions("continue", "continue");
  const firstGrowth = await grow(3, 1);
  ok(firstGrowth.ok);
  const brush = await saveTilesetSheetBrush({
    fs: host.fs, projectId, layout: { projectFolder: groupFolder }, checkpoints: workspace.checkpoints,
    tilesetPath, bitmapPath, fileName: "ridge", selection: { x0: 2, x1: 2, y0: 0, y1: 0 },
    references: ["outside\\roof.tst3"],
  });
  ok(brush.ok);
  const later = await growTilesetSheet({
    fs: host.fs, projectId, layout: { projectFolder: groupFolder }, checkpoints: workspace.checkpoints,
    request: { tilesetPath, bitmapPath: brush.value.path, width: 2, height: 1 },
  });
  ok(later.ok);
  const tileset = host.bytesOf(tilesetPath)!;
  const laterBrush = host.bytesOf(brush.value.path)!;
  const restored = await workspace.restoreHistoryGroup(firstGrowth.value.id);
  deepEqual(restored.files.map(({ path, result }) => [path, result]), [[bitmapPath, "restored"], [tilesetPath, "already-as-wanted"]]);
  deepEqual(host.bytesOf(bitmapPath), initialBitmap);
  deepEqual(host.bytesOf(tilesetPath), tileset);
  deepEqual(host.bytesOf(brush.value.path), laterBrush);
  const tst = readTileset(tileset);
  const tbm = readTileBitmap(new BinaryReader(laterBrush));
  ok(tst.ok && tbm.ok);
  equal(tst.value.tiles.length, 4);
  deepEqual(tbm.value.cells.filter(({ tile }) => tile !== "").map(({ tile }) => tile), ["outside\\roof.tst3", "outside\\roof.tst4"]);
  workspace.dispose();
});

test("growth keeps the runtime reference on a tileset nested under another Tiles folder", async () => {
  const path = "Tiles/Tiles/roof.tst";
  const layoutPath = "Bitmap/roof.tbm";
  const tst = writeTileset({ version: 20, detail: tilesetDetail(1)!, tiles: [{ pixels: new Uint8Array(32 * 32 * 3) }], residue: new Uint8Array() });
  const blank = { tile: "", r: 0, g: 0, b: 0 };
  const tbm = writeTileBitmap({
    magic: TILE_BITMAP_MAGIC, major: 3, minor: 0, width: 1, height: 1, residue: new Uint8Array(),
    cells: [{ ...blank, tile: "Tiles\\Tiles\\roof.tst1" }, blank, blank, blank],
  });
  ok(tst.ok && tbm.ok);
  const host = createMemoryPlatformServices({ files: { [path]: tst.value, [layoutPath]: tbm.value } });
  const workspace = createDocumentWorkspace({ projectId, services: host });
  host.answerQuestions("continue");
  const grown = await growTilesetSheet({
    fs: host.fs, projectId, layout: { projectFolder: "" }, checkpoints: workspace.checkpoints,
    request: { tilesetPath: path, bitmapPath: layoutPath, width: 2, height: 1 },
  });
  ok(grown.ok);
  const output = readTileBitmap(new BinaryReader(host.bytesOf(layoutPath)!));
  ok(output.ok);
  deepEqual(output.value.cells.filter(({ tile }) => tile !== "").map(({ tile }) => tile),
    ["Tiles\\Tiles\\roof.tst1", "Tiles\\Tiles\\roof.tst2"]);
  workspace.dispose();
});

test("a named brush saves only the chosen region references and refuses to replace a brush or reinterpret a selection", async () => {
  const { host, workspace, saveBrush, initialTileset, initialBitmap } = project();
  const stale = await saveBrush("roof ridge", [first]);
  ok(!stale.ok);
  match(stale.error.message, /references changed/);
  equal(host.bytesOf(`${groupFolder}/Bitmap/roof ridge.tbm`), undefined);
  const saved = await saveBrush("roof ridge", [second]);
  ok(saved.ok, !saved.ok ? saved.error.message : undefined);
  const bytes = host.bytesOf(saved.value.path)!;
  const actual = readTileBitmap(new BinaryReader(bytes));
  ok(actual.ok);
  deepEqual([actual.value.width, actual.value.height], [1, 1]);
  deepEqual(actual.value.cells.map(({ tile, r }) => [tile, r]), [[second, 2], ["", 0], ["", 0], ["", 0]]);
  const duplicate = await saveBrush("roof ridge.tbm", [second]);
  ok(!duplicate.ok);
  match(duplicate.error.message, /already exists/);
  deepEqual(host.bytesOf(saved.value.path), bytes);
  deepEqual(host.bytesOf(tilesetPath), initialTileset);
  deepEqual(host.bytesOf(bitmapPath), initialBitmap);
  workspace.dispose();
});
