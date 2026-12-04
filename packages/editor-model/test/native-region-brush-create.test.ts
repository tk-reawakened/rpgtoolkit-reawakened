import { deepEqual, equal, match, ok } from "node:assert/strict";
import { createHash } from "node:crypto";
import { deflateSync } from "node:zlib";
import { test } from "node:test";
import { newProjectMainFile, utf8Decode, utf8Encode, writeMainFile } from "@tk-reawakened/core";
import { readArtworkSource, readTileset, writeArtworkSource, writeTileset, type ArtworkSource } from "@tk-reawakened/native-data";
import { platformError } from "@tk-reawakened/platform-services";
import { createMemoryPlatformServices } from "@tk-reawakened/platform-services/testing";
import { createCheckpointGroups, type CheckpointEnvironment } from "../src/checkpoint-groups.ts";
import { createNativeRegionBrush, planNativeRegionBrushFiles, revalidateNativeRegionBrushCreation, stageNativeRegionBrushFiles } from "../src/native-region-brush-create.ts";
import { prepareNativeRegionBrush } from "../src/native-region-brush.ts";
import { createSceneBuildOwnershipStorage } from "../src/scene-build-ownership.ts";

const projectId = "memory-project";
const sourcePath = "Tiles/original.tkrart";
const tilesetPath = "Tiles/Brush.tkrtst";
const digest = (bytes: Uint8Array): string => createHash("sha256").update(bytes).digest("hex");
function pixelPng(pixel: readonly number[]): Uint8Array {
  const chunk = (name: string, data: Uint8Array): Uint8Array => {
    const bytes = new Uint8Array(data.length + 12);
    const view = new DataView(bytes.buffer);
    view.setUint32(0, data.length);
    bytes.set(utf8Encode(name), 4); bytes.set(data, 8);
    let crc = 0xffffffff;
    for (const byte of bytes.subarray(4, bytes.length - 4)) {
      crc ^= byte;
      for (let bit = 0; bit < 8; bit += 1) crc = (crc & 1) === 1 ? (crc >>> 1) ^ 0xedb88320 : crc >>> 1;
    }
    view.setUint32(bytes.length - 4, (crc ^ 0xffffffff) >>> 0);
    return bytes;
  };
  const header = new Uint8Array(13);
  const view = new DataView(header.buffer);
  view.setUint32(0, 1); view.setUint32(4, 1); header[8] = 8; header[9] = 6;
  return Uint8Array.from([137, 80, 78, 71, 13, 10, 26, 10,
    ...chunk("IHDR", header), ...chunk("IDAT", deflateSync(Uint8Array.from([0, ...pixel]))), ...chunk("IEND", new Uint8Array())]);
}
function original(rect: readonly [number, number, number, number] = [0, 0, 33, 1]): Uint8Array {
  const artwork: ArtworkSource = {
    canvas: [65, 1], layers: [], regions: [{ id: "crop", name: "Roof" }],
    frames: [{ id: "still", name: "Still", durationMs: 100, cels: [], regions: [{ region: "crop", rect }],
      recipe: { inputs: [0, 64].map((x) => ({ sample: { file: "Images/pixel.png", rect: [0, 0, 1, 1] as const }, offset: [x, 0] as const })) }, overrides: [] }],
    retired: { layers: [], frames: [], regions: [] },
  };
  const encoded = writeArtworkSource(artwork); ok(encoded.ok);
  return utf8Encode(encoded.text);
}
function fixture(pixel: readonly number[] = [255, 0, 0, 255], projectFolder = "", tilesFolder = "Tiles", linkTilesFolder = false) {
  const prefix = projectFolder ? `${projectFolder}/` : "";
  const source = `${prefix}${tilesFolder}/original.tkrart`;
  const brush = `${prefix}${tilesFolder}/Brush.tkrtst`;
  const tilesFolderPath = `${prefix}${tilesFolder}`;
  const files: Record<string, Uint8Array> = { [source]: original(), "Images/pixel.png": pixelPng(pixel) };
  if (projectFolder !== "") {
    const packed = projectFolder.startsWith("Game/");
    const main = writeMainFile({ ...newProjectMainFile(), projectPath: packed ? projectFolder.slice("Game/".length) : "" }); ok(main.ok);
    files[packed ? "Main/demo.gam" : `${projectFolder}/Main/demo.gam`] = main.value;
  }
  const host = createMemoryPlatformServices({ files });
  const writes: string[] = [];
  let afterWrite: ((path: string) => Promise<void>) | null = null;
  let refusePath: string | null = null;
  const fs = { ...host.fs, async listProject(project: string, path: string) {
    const listed = await host.fs.listProject(project, path);
    return !listed.ok || !linkTilesFolder || path !== "" ? listed : {
      ...listed,
      value: [...listed.value.filter(({ name }) => name.toLowerCase() !== tilesFolder.toLowerCase()), { name: tilesFolder, kind: "link" as const }],
    };
  }, async writeProject(project: string, path: string, bytes: Uint8Array) {
    if (path === refusePath) return platformError("permission-denied", "Destination is locked.");
    const result = await host.fs.writeProject(project, path, bytes);
    if (result.ok) { writes.push(path); await afterWrite?.(path); }
    return result;
  } };
  let sequence = 0;
  const ownership = createSceneBuildOwnershipStorage({ read: (path) => host.fs.readProject(projectId, path), write: (path, bytes) => host.fs.writeProject(projectId, path, bytes), delete: (path) => host.fs.deleteProject(projectId, path) });
  const controller = new AbortController();
  let current = true;
  const environment: CheckpointEnvironment = {
    fs, projectId, hash: async (bytes) => digest(bytes), newId: () => `brush-${++sequence}`, time: () => "2026-12-02T00:00:00Z",
    guard: async () => null, consent: async () => { throw new Error("Creation must not ask to overwrite."); },
    revalidateCreation: async (_policy, targets) => revalidateNativeRegionBrushCreation({
      fs, projectId, projectFolder, ownership, targets, signal: controller.signal, checkInputState: null, isCurrent: () => current, checkScope: null,
    }),
  };
  const checkpoints = createCheckpointGroups(environment);
  const restart = (withPolicy = true) => {
    if (withPolicy) return createCheckpointGroups(environment);
    const { revalidateCreation: _revalidateCreation, ...unavailable } = environment;
    return createCheckpointGroups(unavailable);
  };
  const create = (fileName = "Brush", expectedSourceText = utf8Decode(original())) => createNativeRegionBrush({ fs, projectId, layout: { projectFolder }, checkpoints, ownership, sourcePath: source, frameId: "still", regionId: "crop", fileName,
    signal: controller.signal, checkInputState: null, isCurrent: () => current, expectedSourceText, checkScope: null });
  return { host, fs, ownership, writes, create, controller, checkpoints, restart, sourcePath: source, tilesetPath: brush, tilesFolderPath,
    afterWrite: (hook: (path: string) => Promise<void>) => { afterWrite = hook; }, refuse: (path: string | null) => { refusePath = path; }, invalidate: () => { current = false; } };
}
const prepare = (fs: Parameters<typeof prepareNativeRegionBrush>[0]["fs"]) => prepareNativeRegionBrush({ fs, projectId, projectFolder: "", tilesetPath, signal: new AbortController().signal, checkInputState: null });

test("created brush keeps direct source identity, padded geometry and a transparent cell that later gains pixels", async () => {
  const f = fixture();
  const before = f.host.bytesOf(sourcePath)!;
  const created = await f.create(); ok(created.ok, !created.ok ? created.error.message : "");
  deepEqual(created.value.checkpoint.files.map(({ status }) => status), ["written", "written", "written", "written"]);
  deepEqual(f.host.bytesOf(sourcePath), before);
  const source = readArtworkSource(utf8Decode(f.host.bytesOf(created.value.artworkPath)!)); ok(source.ok);
  deepEqual(source.artwork.canvas, [64, 32]);
  deepEqual(source.artwork.frames[0]!.recipe!.inputs, [{ sample: { source: sourcePath, frame: "still", region: "crop" }, offset: [0, 0] }]);
  const first = await prepare(f.fs); ok(first.ok, !first.ok ? first.message : "");
  deepEqual(first.brush.cells.map(({ x, y }) => [x, y]), [[0, 0], [1, 0]]);
  deepEqual([...first.brush.picture.rgba.slice(32 * 4, 32 * 4 + 4)], [0, 0, 0, 0]);
  await f.host.fs.writeProject(projectId, sourcePath, original([32, 0, 33, 1]));
  const moved = await prepare(f.fs); ok(moved.ok, !moved.ok ? moved.message : "");
  deepEqual(moved.brush.cells, first.brush.cells);
  deepEqual([...moved.brush.picture.rgba.slice(32 * 4, 32 * 4 + 4)], [255, 0, 0, 255]);
  equal(f.host.bytesOf("Tiles/Brush.tst"), undefined);
  equal(f.writes.filter((path) => !path.startsWith(".tkr-history/")).every((path) => /\.(tkrart|tkrtle|tkrtst)$/.test(path)), true);
});

test("a non-first source frame keeps its brush footprint and native identities after source growth", async () => {
  const f = fixture();
  const source = readArtworkSource(utf8Decode(f.host.bytesOf(sourcePath)!)); ok(source.ok);
  const artwork: ArtworkSource = { ...source.artwork, frames: [
    { id: "decoy", name: "Empty first frame", durationMs: 100, cels: [], regions: source.artwork.frames[0]!.regions, recipe: null, overrides: [] },
    ...source.artwork.frames,
  ] };
  const initial = writeArtworkSource(artwork); ok(initial.ok);
  await f.host.fs.writeProject(projectId, sourcePath, utf8Encode(initial.text));
  const created = await f.create("Brush", initial.text); ok(created.ok, !created.ok ? created.error.message : "");
  const first = await prepare(f.fs); ok(first.ok, !first.ok ? first.message : "");
  deepEqual([...first.brush.picture.rgba.subarray(0, 4)], [255, 0, 0, 255], "the selected second frame is not replaced by the empty first frame");
  const savedTileset = f.host.bytesOf(tilesetPath);
  const savedDerived = f.host.bytesOf(created.value.artworkPath);
  const grown = writeArtworkSource({ ...artwork, canvas: [129, 65] }); ok(grown.ok);
  await f.host.fs.writeProject(projectId, sourcePath, utf8Encode(grown.text));
  const refreshed = await prepare(f.fs); ok(refreshed.ok, !refreshed.ok ? refreshed.message : "");
  deepEqual([refreshed.brush.width, refreshed.brush.height], [2, 1]);
  deepEqual(refreshed.brush.cells, first.brush.cells);
  deepEqual(refreshed.brush.picture.rgba, first.brush.picture.rgba);
  deepEqual(f.host.bytesOf(tilesetPath), savedTileset);
  deepEqual(f.host.bytesOf(created.value.artworkPath), savedDerived);
});

for (const [label, pixel, reason] of [
  ["partial alpha", [255, 0, 0, 128], /alpha|partial|transparen/i],
  ["opaque target transparency key", [0, 1, 2, 255], /0.*1.*2|colour|color|transparen/i],
] as const) test(`creation refuses ${label} through the real target encoder before writing`, async () => {
  const f = fixture(pixel);
  const result = await f.create(); ok(!result.ok); match(result.error.message, reason);
  deepEqual(f.writes, []);
});

test("creation refuses an observed empty or differently-cased destination without overwrite consent", async () => {
  for (const path of [tilesetPath, "Tiles/bRuSh.tkrtst"]) {
    const f = fixture(); await f.host.fs.writeProject(projectId, path, new Uint8Array());
    const result = await f.create(); ok(!result.ok); match(result.error.message, /exists|case/i);
    equal(f.host.bytesOf(path)!.byteLength, 0); deepEqual(f.writes, []);
  }
});

test("an unbuilt native binding and a retained receipt each reserve an absent generated target", async () => {
  for (const kind of ["binding", "receipt"] as const) {
    const f = fixture();
    if (kind === "receipt") await f.ownership.writeRecord("Tiles/Brush.tst", utf8Encode("retained claim"), null);
    else {
      const planned = planNativeRegionBrushFiles({ sourcePath, frameId: "still", regionId: "crop", cropSize: [33, 1], tilesetPath }); ok(planned.ok);
      const native = readTileset(utf8Decode(planned.value.files.at(-1)!.bytes)); ok(native.ok);
      const encoded = writeTileset({ ...native.tileset, name: "Other" }); ok(encoded.ok);
      await f.host.fs.writeProject(projectId, "Tiles/other.tkrtst", utf8Encode(encoded.text));
    }
    const result = await f.create(); ok(!result.ok); match(result.error.message, /claim|ownership/i);
    deepEqual(f.writes, []); equal(f.host.bytesOf(tilesetPath), undefined);
  }
});
test("creation refuses a producer claiming the same output through disjoint native members", async () => {
  const f = fixture();
  const planned = planNativeRegionBrushFiles({ sourcePath, frameId: "still", regionId: "crop", cropSize: [33, 1], tilesetPath }); ok(planned.ok);
  const proposedTile = planned.value.files.find(({ path }) => /\.tkrtle$/i.test(path)); ok(proposedTile);
  const unrelatedTile = "Tiles/Other/cell-1-1.tkrtle";
  const otherBytes = proposedTile.bytes;
  const other = writeTileset({
    contract: "tileset", version: "1.0.0-pre.2", name: "Other",
    expects: { projection: "2d", cellSize: [32, 32] },
    tiles: [{ tile: unrelatedTile }],
    outputBinding: { target: "Tiles/Brush.tst", detail: 1, slots: [{ slot: 1, tile: unrelatedTile }] },
  });
  ok(other.ok);
  await f.host.fs.writeProject(projectId, unrelatedTile, otherBytes);
  await f.host.fs.writeProject(projectId, "Tiles/Other.tkrtst", utf8Encode(other.text));
  const result = await f.create();
  ok(!result.ok);
  match(result.error.message, /claim|already claimed/i);
  deepEqual(f.writes, []);
});


test("a saved source change during checkpoint capture stops publication", async () => {
  const f = fixture();
  f.afterWrite(async (path) => { if (path.startsWith(".tkr-history/groups/")) await f.host.fs.writeProject(projectId, sourcePath, original([32, 0, 33, 1])); });
  const result = await f.create(); ok(result.ok);
  equal(result.value.checkpoint.files[0]!.status, "pending");
  deepEqual(f.writes.filter((path) => !path.startsWith(".tkr-history/")), []);
});

test("accepted edit/undo invalidation during capture stops creation despite identical source bytes", async () => {
  const f = fixture();
  f.afterWrite(async (path) => { if (path.startsWith(".tkr-history/groups/")) f.invalidate(); });
  const result = await f.create();
  if (result.ok) equal(result.value.checkpoint.files.some(({ status }) => status === "written"), false);
  else match(result.error.message, /changed|current|active|cancel/i);
  deepEqual(f.writes.filter((path) => !path.startsWith(".tkr-history/")), []);
});

test("a cell write failure retains the source receipt and leaves later cells and the tileset unattempted", async () => {
  const f = fixture(); f.refuse("Tiles/Brush/cell-1-1.tkrtle");
  const result = await f.create(); ok(result.ok);
  deepEqual(result.value.checkpoint.files.map(({ status }) => status), ["written", "failed", "pending", "pending"]);
  ok(f.host.bytesOf(result.value.artworkPath));
  equal(f.host.bytesOf("Tiles/Brush/cell-2-1.tkrtle"), undefined);
  equal(f.host.bytesOf(tilesetPath), undefined);
});
test("creation cancellation after the source write retains its receipt and leaves later files unattempted", async () => {
  const f = fixture();
  const createdSource = `${f.tilesFolderPath}/Brush/source.tkrart`;
  f.afterWrite(async (path) => { if (path === createdSource) f.invalidate(); });
  const result = await f.create(); ok(result.ok);
  deepEqual(result.value.checkpoint.files.map(({ status }) => status), ["written", "pending", "pending", "pending"]);
  deepEqual(f.writes.filter((path) => !path.startsWith(".tkr-history/")), [createdSource]);
  ok(f.host.bytesOf(createdSource));
  equal(f.host.bytesOf("Tiles/Brush/cell-1-1.tkrtle"), undefined);
});

test("a nested-game brush named Boards survives retry from its authoritative palette path", async () => {
  const f = fixture(undefined, "Game/Demo", "tiles");
  const firstTile = `${f.tilesFolderPath}/Boards/cell-1-1.tkrtle`;
  f.refuse(firstTile);
  const created = await f.create("Boards"); ok(created.ok);
  deepEqual(created.value.checkpoint.files.map(({ status }) => status), ["written", "failed", "pending", "pending"]);
  deepEqual(created.value.checkpoint.files.map(({ path }) => path).filter((path) => !path.startsWith(".tkr-history/")),
    [`${f.tilesFolderPath}/Boards/source.tkrart`, firstTile, `${f.tilesFolderPath}/Boards/cell-2-1.tkrtle`, `${f.tilesFolderPath}/Boards.tkrtst`]);
  f.refuse(null);
  const retried = await f.restart().retry(created.value.checkpoint.id); ok(retried.ok, retried.ok ? "" : retried.error.message);
  deepEqual(retried.value.files.map(({ status }) => status), ["written", "written", "written", "written"]);
  deepEqual(f.writes.filter((path) => !path.startsWith(".tkr-history/")), [
    `${f.tilesFolderPath}/Boards/source.tkrart`, firstTile, `${f.tilesFolderPath}/Boards/cell-2-1.tkrtle`, `${f.tilesFolderPath}/Boards.tkrtst`,
  ]);
});

test("a child game's output claim does not block the selected parent game's same target", async () => {
  const f = fixture(undefined, "Game/Demo");
  const childMain = writeMainFile({ ...newProjectMainFile(), projectPath: "Demo/Child" }); ok(childMain.ok);
  await f.host.fs.writeProject(projectId, "Game/Demo/Child/Main/child.gam", childMain.value);
  const planned = planNativeRegionBrushFiles({ sourcePath: f.sourcePath, frameId: "still", regionId: "crop", cropSize: [33, 1], tilesetPath: `${f.tilesFolderPath}/ChildOwner.tkrtst` });
  ok(planned.ok);
  const parsed = readTileset(utf8Decode(planned.value.files.at(-1)!.bytes)); ok(parsed.ok);
  const childTileFiles = planned.value.files.filter(({ path }) => /\.tkrtle$/i.test(path));
  const childTiles = childTileFiles.map(({ path }) => `Game/Demo/Child/Tiles/${path.split("/").at(-1)}`);
  const child = writeTileset({
    ...parsed.tileset,
    name: "Child owner",
    tiles: childTiles.map((tile) => ({ tile })),
    outputBinding: {
      ...parsed.tileset.outputBinding,
      target: "Tiles/Board.tst",
      slots: parsed.tileset.outputBinding.slots.map((slot) => "tile" in slot ? { ...slot, tile: `Game/Demo/Child/Tiles/${slot.tile.split("/").at(-1)}` } : slot),
    },
  });
  ok(child.ok);
  for (const [index, path] of childTiles.entries()) {
    await f.host.fs.writeProject(projectId, path, childTileFiles[index]!.bytes);
  }
  await f.host.fs.writeProject(projectId, "Game/Demo/Child/Tiles/owner.tkrtst", utf8Encode(child.text));
  const created = await f.create("Board");
  ok(created.ok, created.ok ? "" : created.error.message);
});

test("staged native reads keep proposed bytes authoritative over a transient disk stand-in", async () => {
  const f = fixture();
  const planned = planNativeRegionBrushFiles({ sourcePath, frameId: "still", regionId: "crop", cropSize: [33, 1], tilesetPath }); ok(planned.ok);
  const proposed = planned.value.files[0]!;
  const standIn = utf8Encode("different transient contents");
  await f.host.fs.writeProject(projectId, proposed.path, standIn);
  const staged = stageNativeRegionBrushFiles(f.fs, projectId, planned.value.files);
  const read = await staged.readProjectBounded(projectId, proposed.path, proposed.bytes.byteLength, new AbortController().signal);
  ok(read.ok);
  deepEqual(read.value, proposed.bytes);
});
test("creation refuses a saved source that differs from the accepted document text before any publication", async () => {
  const f = fixture();
  const result = await f.create("Brush", "not the accepted source document");
  ok(!result.ok);
  match(result.error.message, /accepted source document/i);
  deepEqual(f.writes, []);
});
test("creation refuses a listed link and an incompatible file ancestor before writing", async () => {
  const linked = fixture(undefined, "", "Tiles", true);
  const linkResult = await linked.create();
  ok(!linkResult.ok);
  match(linkResult.error.message, /link/i);
  deepEqual(linked.writes, []);

  const blocked = fixture();
  await blocked.host.fs.writeProject(projectId, "Tiles/Brush", utf8Encode("creator file"));
  const ancestorResult = await blocked.create();
  ok(!ancestorResult.ok);
  match(ancestorResult.error.message, /collision|directory|file/i);
  deepEqual(blocked.writes, []);
  deepEqual(blocked.host.bytesOf("Tiles/Brush"), utf8Encode("creator file"));
});



test("staging validates the proposed root and original together rather than admitting their separate budgets", async () => {
  const f = fixture();
  const source = readArtworkSource(utf8Decode(f.host.bytesOf(sourcePath)!)); ok(source.ok);
  const oneFrame = source.artwork.frames[0]!;
  const nearlyFull: ArtworkSource = { ...source.artwork, regions: Array.from({ length: 4095 }, (_, index) => ({ id: `region-${index}`, name: `Region ${index}` })),
    frames: [{ ...oneFrame, regions: [{ region: "region-0", rect: [0, 0, 33, 1] }] }] };
  const encoded = writeArtworkSource(nearlyFull); ok(encoded.ok);
  await f.host.fs.writeProject(projectId, sourcePath, utf8Encode(encoded.text));
  const planned = planNativeRegionBrushFiles({ sourcePath, frameId: "still", regionId: "region-0", cropSize: [33, 1], tilesetPath }); ok(planned.ok);
  const combined = await prepare(stageNativeRegionBrushFiles(f.fs, projectId, planned.value.files));
  ok(!combined.ok); match(combined.message, /aggregate|record limit|regions|nodes/i);
  equal(f.host.bytesOf(tilesetPath), undefined);
});

test("a producer created during checkpoint capture reserves the target before the first native file is written", async () => {
  const f = fixture();
  const planned = planNativeRegionBrushFiles({ sourcePath, frameId: "still", regionId: "crop", cropSize: [33, 1], tilesetPath }); ok(planned.ok);
  f.afterWrite(async (path) => {
    if (path.startsWith(".tkr-history/groups/")) await f.host.fs.writeProject(projectId, "Tiles/new-owner.tkrtst", planned.value.files.at(-1)!.bytes);
  });
  const result = await f.create(); ok(result.ok);
  deepEqual(result.value.checkpoint.files.map(({ status }) => status), ["pending", "pending", "pending", "pending"]);
  deepEqual(f.writes.filter((path) => !path.startsWith(".tkr-history/")), []);
  equal(f.host.bytesOf(tilesetPath), undefined);
});

test("same-editor simultaneous creation requests cannot reuse one brush's paths or slot claim", async () => {
  const f = fixture();
  const [first, second] = await Promise.all([f.create(), f.create()]);
  ok(first.ok); ok(!second.ok); match(second.error.message, /exists/i);
  deepEqual(first.value.checkpoint.files.map(({ status }) => status), ["written", "written", "written", "written"]);
  const brush = await prepare(f.fs); ok(brush.ok);
  deepEqual(brush.brush.cells.map(({ x, y }) => [x, y]), [[0, 0], [1, 0]]);
});

test("a source crop change while the proposed graph is loading cannot publish a stale-size brush", async () => {
  const f = fixture();
  const read = f.fs.readProjectBounded;
  let reads = 0;
  f.fs.readProjectBounded = async (project, path, limit, signal) => {
    if (path === sourcePath && ++reads === 2) await f.host.fs.writeProject(projectId, sourcePath, original([32, 0, 33, 1]));
    return read.call(f.fs, project, path, limit, signal);
  };
  const result = await f.create(); ok(!result.ok);
  equal(reads >= 2, true);
  deepEqual(f.writes, []);
});

test("a late owner of planned native tiles blocks creation even with a different generated target", async () => {
  const f = fixture();
  const planned = planNativeRegionBrushFiles({ sourcePath, frameId: "still", regionId: "crop", cropSize: [33, 1], tilesetPath });
  ok(planned.ok);
  const parsed = readTileset(utf8Decode(planned.value.files.at(-1)!.bytes)); ok(parsed.ok);
  const other = writeTileset({ ...parsed.tileset, outputBinding: { ...parsed.tileset.outputBinding, target: "Tiles/Other.tst" } }); ok(other.ok);
  f.afterWrite(async (path) => {
    if (path.startsWith(".tkr-history/groups/")) await f.host.fs.writeProject(projectId, "Tiles/new-owner.tkrtst", utf8Encode(other.text));
  });
  const created = await f.create(); ok(created.ok);
  deepEqual(created.value.checkpoint.files.map(({ status }) => status), ["pending", "pending", "pending", "pending"]);
  deepEqual(f.writes.filter((path) => !path.startsWith(".tkr-history/")), []);
});

test("a fresh checkpoint receiver safely resumes a partially created native brush", async () => {
  const f = fixture();
  f.refuse("Tiles/Brush/cell-1-1.tkrtle");
  const created = await f.create(); ok(created.ok);
  deepEqual(created.value.checkpoint.files.map(({ status }) => status), ["written", "failed", "pending", "pending"]);
  f.refuse(null);
  const resumed = await f.restart().retry(created.value.checkpoint.id); ok(resumed.ok);
  deepEqual(resumed.value.files.map(({ status }) => status), ["written", "written", "written", "written"]);
  equal(f.writes.filter((path) => path === "Tiles/Brush/source.tkrart").length, 1);
  const brush = await prepare(f.fs); ok(brush.ok);
  deepEqual(brush.brush.cells.map(({ x, y, tilePath }) => [x, y, tilePath]), [
    [0, 0, "Tiles/Brush/cell-1-1.tkrtle"], [1, 0, "Tiles/Brush/cell-2-1.tkrtle"],
  ]);
});

test("restart retry refuses a newly claimed native brush output before publishing more files", async () => {
  const f = fixture();
  f.refuse("Tiles/Brush/cell-1-1.tkrtle");
  const created = await f.create(); ok(created.ok);
  f.refuse(null);
  const planned = planNativeRegionBrushFiles({ sourcePath, frameId: "still", regionId: "crop", cropSize: [33, 1], tilesetPath }); ok(planned.ok);
  await f.host.fs.writeProject(projectId, "Tiles/other-owner.tkrtst", planned.value.files.at(-1)!.bytes);
  const before = f.writes.filter((path) => !path.startsWith(".tkr-history/"));
  const resumed = await f.restart().retry(created.value.checkpoint.id);
  equal(resumed.ok, false);
  deepEqual(f.writes.filter((path) => !path.startsWith(".tkr-history/")), before);
  equal((await f.host.fs.readProject(projectId, tilesetPath)).ok, false);
});

test("restart retry guards the loose game's generated target, not the workspace root", async () => {
  const f = fixture(undefined, "Quest");
  const createdPaths = [
    "Quest/Tiles/Brush/source.tkrart",
    "Quest/Tiles/Brush/cell-1-1.tkrtle",
    "Quest/Tiles/Brush/cell-2-1.tkrtle",
    "Quest/Tiles/Brush.tkrtst",
  ];
  const target = "Quest/Tiles/Brush.tst";
  const decoy = "Tiles/Brush.tst";
  const externalBytes = Uint8Array.of(7, 4, 1);
  f.refuse(createdPaths[1]!);
  const created = await f.create(); ok(created.ok, created.ok ? "" : created.error.message);
  deepEqual(created.value.checkpoint.files.map(({ status }) => status), ["written", "failed", "pending", "pending"]);
  f.refuse(null);

  ok((await f.host.fs.writeProject(projectId, target, externalBytes)).ok);
  const refused = await f.restart().retry(created.value.checkpoint.id);
  equal(refused.ok, false, "retry must refuse the occupied Quest/Tiles/Brush.tst");
  if (!refused.ok) match(refused.error.message, /Quest\/Tiles\/Brush\.tst already exists/);
  deepEqual(f.writes.filter((path) => !path.startsWith(".tkr-history/")), createdPaths.slice(0, 1));
  for (const path of createdPaths.slice(1)) equal(f.host.bytesOf(path), undefined);
  deepEqual(f.host.bytesOf(target), externalBytes);

  ok((await f.host.fs.deleteProject(projectId, target)).ok);
  ok((await f.host.fs.writeProject(projectId, decoy, externalBytes)).ok);
  const resumed = await f.restart().retry(created.value.checkpoint.id);
  ok(resumed.ok, resumed.ok ? "" : resumed.error.message);
  deepEqual(resumed.value.files.map(({ status }) => status), ["written", "written", "written", "written"]);
  deepEqual(f.writes.filter((path) => !path.startsWith(".tkr-history/")), createdPaths);
  deepEqual(f.host.bytesOf(decoy), externalBytes);
  equal(f.host.bytesOf(target), undefined);
});

test("restart retry refuses a missing saved source dependency before publishing more files", async () => {
  const f = fixture();
  f.refuse("Tiles/Brush/cell-1-1.tkrtle");
  const created = await f.create(); ok(created.ok);
  f.refuse(null);
  await f.host.fs.deleteProject(projectId, "Images/pixel.png");
  const before = f.writes.filter((path) => !path.startsWith(".tkr-history/"));
  const resumed = await f.restart().retry(created.value.checkpoint.id);
  equal(resumed.ok, false);
  deepEqual(f.writes.filter((path) => !path.startsWith(".tkr-history/")), before);
  equal((await f.host.fs.readProject(projectId, tilesetPath)).ok, false);
});

test("restart retry refuses an unavailable native creation policy without changing its files", async () => {
  const f = fixture();
  f.refuse("Tiles/Brush/cell-1-1.tkrtle");
  const created = await f.create(); ok(created.ok);
  f.refuse(null);
  const before = f.writes.filter((path) => !path.startsWith(".tkr-history/"));
  const resumed = await f.restart(false).retry(created.value.checkpoint.id);
  equal(resumed.ok, false);
  deepEqual(f.writes.filter((path) => !path.startsWith(".tkr-history/")), before);
});
