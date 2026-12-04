import { deepEqual, equal, match, ok } from "node:assert/strict";
import { createHash } from "node:crypto";
import { crc32, deflateSync } from "node:zlib";
import { test, type TestContext } from "node:test";
import { expandTileToRgba, newProjectMainFile, readTileset, utf8Encode, writeMainFile } from "@tk-reawakened/core";
import type { ArtworkSource, NativeTileSample } from "@tk-reawakened/native-data";
import { platformError, platformOk, type FileSystemService } from "@tk-reawakened/platform-services";
import { createMemoryPlatformServices } from "@tk-reawakened/platform-services/testing";
import { buildTerrainSceneLaunch, createDocumentWorkspace, createSceneBuildOwnership, createSceneBuildOwnershipStorage, createWorkspaceSceneInputCheck, loadTerrainSceneProjectInventory, prepareGamePackage, prepareTerrainSceneProject, previewTerrainSceneProject, writePreparedTerrainSceneProject } from "../src/index.ts";
import { compileSceneProject } from "../src/terrain-scene-project.ts";
import { exampleCharacter } from "./fixtures.ts";

const scenePath = "Boards/start.tkrscn";
const atlasPath = "Art/Atlas.tkrart";
const bluePath = "Art/Blue.tkrart";
const json = (value: unknown) => utf8Encode(JSON.stringify(value));
const hash = (bytes: Uint8Array) => createHash("sha256").update(bytes).digest("hex");
const red = [220, 30, 40, 255];
const green = [30, 210, 60, 255];
const blue = [40, 60, 220, 255];

function rgbaPng({ w, h, rgba }: { w: number; h: number; rgba: Uint8Array }): Uint8Array {
  const header = Buffer.alloc(13);
  header.writeUInt32BE(w, 0); header.writeUInt32BE(h, 4);
  header[8] = 8; header[9] = 6;
  const scanlines = Buffer.alloc((w * 4 + 1) * h);
  for (let row = 0; row < h; row++) scanlines.set(rgba.subarray(row * w * 4, (row + 1) * w * 4), row * (w * 4 + 1) + 1);
  const chunk = (name: string, data: Uint8Array) => {
    const bytes = Buffer.alloc(data.length + 12);
    bytes.writeUInt32BE(data.length, 0); bytes.write(name, 4, 4, "ascii");
    bytes.set(data, 8); bytes.writeUInt32BE(crc32(bytes.subarray(4, -4)), bytes.length - 4);
    return bytes;
  };
  return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk("IHDR", header), chunk("IDAT", deflateSync(scanlines)), chunk("IEND", new Uint8Array())]);
}

function artwork(png: string, width: number, regions: ArtworkSource["frames"][number]["regions"]): ArtworkSource & { contract: "artwork-source"; version: "1.0.0-pre.1" } {
  return {
    contract: "artwork-source", version: "1.0.0-pre.1", canvas: [width, 32],
    layers: [{ id: "ink", name: "Ink", visible: true, opacity: 255 }],
    regions: regions.map(({ region }) => ({ id: region, name: region })),
    frames: [{ id: "still", name: "Still", durationMs: 100, cels: [{ layer: "ink", png, offset: [0, 0] }], regions, recipe: null, overrides: [] }],
    retired: { layers: [], frames: [], regions: [] },
  };
}

function fixture() {
  const rgba = new Uint8Array(64 * 32 * 4);
  for (let y = 0; y < 32; y++) for (let x = 0; x < 64; x++) rgba.set(x < 32 ? red : green, (y * 64 + x) * 4);
  const atlasPng = rgbaPng({ w: 64, h: 32, rgba });
  const blueRgba = new Uint8Array(32 * 32 * 4);
  for (let pixel = 0; pixel < 32 * 32; pixel++) blueRgba.set(blue, pixel * 4);
  const bluePng = rgbaPng({ w: 32, h: 32, rgba: blueRgba });
  const atlasPngPath = `.tkr-artwork-pixels/${hash(atlasPng)}.png`;
  const bluePngPath = `.tkr-artwork-pixels/${hash(bluePng)}.png`;
  const atlas = artwork(atlasPngPath, 64, [{ region: "left", rect: [0, 0, 32, 32] }, { region: "right", rect: [32, 0, 32, 32] }]);
  const blueSource = artwork(bluePngPath, 32, [{ region: "crop", rect: [0, 0, 32, 32] }]);
  const samples: NativeTileSample[] = [{ source: atlasPath, frame: "still", region: "left" }, { source: bluePath, frame: "still", region: "crop" }, { source: "art/./ATLAS.tkrart", frame: "still", region: "right" }];
  const tilePaths = ["Tiles/red.tkrtle", "Tiles/blue.tkrtle", "Tiles/green.tkrtle"];
  const tileset = { contract: "tileset", version: "1.0.0-pre.2", name: "Managed", expects: { projection: "2d", cellSize: [32, 32] }, tiles: tilePaths.map((tile) => ({ tile })), outputBinding: { target: "Tiles/managed.tst", detail: 1, slots: [...tilePaths.map((tile, index) => ({ slot: index + 1, tile })), { slot: 4, reserved: true }] } };
  const scene = { contract: "scene", version: "1.0.0-pre.2", projection: "2d", size: { width: 3, height: 1 }, floors: [{ id: "ground", tiles: [[1, 1], [1, 2], [1, 3]] }], tilePalette: [{}, ...tilePaths.map((tile) => ({ tile }))], start: { x: 16, y: 31, floor: "ground" } };
  const main = writeMainFile({ ...newProjectMainFile(), gameTitle: "Managed scene", startupPrg: "", initBoard: "start.brd", initChar: "hero.tem" });
  ok(main.ok);
  const files: Record<string, Uint8Array> = { [scenePath]: json(scene), "Tiles/managed.tkrtst": json(tileset), [atlasPath]: json(atlas), [bluePath]: json(blueSource), [atlasPngPath]: atlasPng, [bluePngPath]: bluePng, "Main/demo.gam": main.value, "Chrs/hero.tem": exampleCharacter() };
  const tile = (sample: NativeTileSample) => ({ contract: "tile", version: "1.0.0-pre.1", name: "Painted", projection: "2d", role: "floor", visual: { transparent: { mode: "alpha" }, sample } });
  tilePaths.forEach((path, index) => { files[path] = json(tile(samples[index]!)); });
  return { files, atlas, blueSource, atlasPngPath, bluePngPath, tilePaths, tileset, scene, tile };
}

function harness(t: TestContext, files: Record<string, Uint8Array>) {
  const host = createMemoryPlatformServices({ files });
  const workspace = createDocumentWorkspace({ projectId: "memory-project", services: host });
  t.after(() => workspace.dispose());
  const controller = new AbortController();
  const options = { fs: host.fs, projectId: "memory-project", signal: controller.signal, checkInputState: createWorkspaceSceneInputCheck(workspace, scenePath), scenePath };
  const ownership = createSceneBuildOwnership({ fs: host.fs, history: workspace.history, storage: createSceneBuildOwnershipStorage(host.fs) });
  const save = async (path = scenePath) => {
    const prepared = await prepareTerrainSceneProject({ ...options, scenePath: path, ownership });
    ok(prepared.ok, prepared.ok ? "" : JSON.stringify(prepared.problems));
    const written = await writePreparedTerrainSceneProject(prepared, ownership);
    ok(written.ok, JSON.stringify(written));
    return prepared;
  };
  const launch = () => buildTerrainSceneLaunch({ ...options, main: "Main/demo.gam", projectFolder: "" });
  const pack = () => prepareGamePackage({ ...options, workspace, mainPath: "Main/demo.gam", version: "1", services: { ...host, packageExport: { sha256: async (bytes: Uint8Array) => platformOk(hash(bytes)), downloadFile: async () => { throw new Error("Preflight must not download a file."); } } } });
  return { host, workspace, controller, options, ownership, save, launch, pack };
}

void test("managed source grouping preserves numeric slots, tombstones and preview pixels", async (t) => {
  const f = fixture();
  const h = harness(t, f.files);
  const reads: string[] = [];
  const fs: FileSystemService = { ...h.host.fs, readProjectBounded: async (project, path, limit, signal) => { reads.push(path); return h.host.fs.readProjectBounded(project, path, limit, signal); } };
  const result = await compileSceneProject({ ...h.options, fs });
  ok(result.ok, result.ok ? "" : JSON.stringify(result.problems));
  equal(reads.filter((path) => path === atlasPath).length, 1);
  equal(reads.filter((path) => path === bluePath).length, 1);
  const bytes = result.built.outputs.find(({ path }) => path === "Tiles/managed.tst")!.bytes;
  const decoded = readTileset(bytes); ok(decoded.ok);
  deepEqual(decoded.value.tiles.map((_, index) => { const tile = expandTileToRgba(decoded.value, index); ok(tile.ok); return [...tile.value.subarray(0, 4)]; }), [red, blue, green, [0, 1, 2, 0]]);
  for (const path of [atlasPath, bluePath, f.atlasPngPath, f.bluePngPath]) equal(result.inputs.get(path)?.sha256, hash(f.files[path]!));
  const preview = await previewTerrainSceneProject(h.options);
  ok(preview.ok, preview.ok ? "" : JSON.stringify(preview.problems));
  for (const [index, color] of [red, blue, green].entries()) deepEqual([...preview.preview.rgba.subarray((16 * preview.preview.width + index * 32 + 16) * 4, (16 * preview.preview.width + index * 32 + 16) * 4 + 4)], color);
  equal(h.host.bytesOf("Tiles/managed.tst"), undefined);
  deepEqual(h.host.bytesOf(atlasPath), f.files[atlasPath]);
});

void test("inventory preflights managed tuples without decoding raster bodies", async (t) => {
  const f = fixture();
  const frame = f.atlas.frames[0]!;
  f.files[atlasPath] = json({ ...f.atlas, frames: [{ ...frame, cels: [], recipe: { inputs: [{ sample: { file: "Art/header.png", rect: [0, 0, 64, 32] }, offset: [0, 0] }] } }] });
  f.files["Art/header.png"] = f.files[f.atlasPngPath]!.slice(0, 33);
  const h = harness(t, f.files);
  const listed = await loadTerrainSceneProjectInventory(h.options);
  ok(listed.ok, JSON.stringify(listed));
  const built = await compileSceneProject(h.options);
  ok(!built.ok);
  match(JSON.stringify(built.problems), /decode/i);
});

void test("Play and packaging reject metadata-only stale receipts and accept the rebuilt provenance", async (t) => {
  const f = fixture();
  const parent = { ...f.blueSource, frames: [{ ...f.blueSource.frames[0]!, cels: [], recipe: { inputs: [{ sample: { source: atlasPath, frame: "still", region: "left" }, offset: [0, 0] }] } }] };
  f.files[bluePath] = json(parent);
  const h = harness(t, f.files);
  await h.save();
  ok((await h.launch()).ok);
  ok((await h.pack()).ok);
  const before = h.host.bytesOf("Tiles/managed.tst");
  ok((await h.host.fs.write(atlasPath, json({ ...f.atlas, layers: [{ ...f.atlas.layers[0]!, name: "Renamed without repainting" }] }))).ok);
  const staleLaunch = await h.launch(); ok(!staleLaunch.ok); match(staleLaunch.error.message, /provenance|receipt|fresh|current|rebuild/i);
  const stalePackage = await h.pack(); ok(!stalePackage.ok); match(stalePackage.message, /provenance|receipt|fresh|current|rebuild/i);
  await h.save();
  deepEqual(h.host.bytesOf("Tiles/managed.tst"), before);
  const launch = await h.launch(); ok(launch.ok);
  equal(launch.value.launch.expectedFiles?.find(({ path }) => path === atlasPath)?.sha256, hash(h.host.bytesOf(atlasPath)!));
  ok((await h.pack()).ok);
});

void test("shared tileset receipts remain fresh for a second scene", async (t) => {
  const f = fixture();
  const otherScene = "Boards/other.tkrscn";
  f.files[otherScene] = json(f.scene);
  const h = harness(t, f.files);
  await h.save();
  const bytes = h.host.bytesOf("Tiles/managed.tst");
  await h.save(otherScene);
  deepEqual(h.host.bytesOf("Tiles/managed.tst"), bytes);
  const launch = await buildTerrainSceneLaunch({ ...h.options, scenePath: otherScene, main: "Main/demo.gam", projectFolder: "" });
  ok(launch.ok, JSON.stringify(launch));
  ok((await h.launch()).ok);
});

void test("related unsaved artwork blocks preview and a previously prepared write", async (t) => {
  const f = fixture(); const h = harness(t, f.files);
  const prepared = await prepareTerrainSceneProject({ ...h.options, ownership: h.ownership }); ok(prepared.ok);
  const opened = await h.workspace.open(atlasPath); ok(opened.ok);
  const document = opened.document;
  equal(document.kind, "artwork-source");
  const edited = document.apply({ type: "set-artwork-source-property", collection: "layers", recordId: "ink", property: "name", value: "Unsaved name" });
  ok(edited.ok);
  const preview = await previewTerrainSceneProject(h.options); ok(!preview.ok);
  const written = await writePreparedTerrainSceneProject(prepared, h.ownership); ok(!written.ok);
  match(JSON.stringify(written), /unsaved|unresolved/i);
  equal(h.host.bytesOf("Tiles/managed.tst"), undefined);
});

void test("a managed input growing after compile refuses without publishing outputs", async (t) => {
  const f = fixture(); const h = harness(t, f.files);
  const boundedReads: { path: string; bound: number }[] = [];
  let unbounded = 0;
  const fs: FileSystemService = {
    ...h.host.fs,
    read: async (path) => { if (path === atlasPath) unbounded++; return h.host.fs.read(path); },
    readProjectBounded: async (projectId, path, bound, signal) => {
      if (path === atlasPath) boundedReads.push({ path, bound });
      return h.host.fs.readProjectBounded(projectId, path, bound, signal);
    },
  };
  const prepared = await prepareTerrainSceneProject({ ...h.options, fs, ownership: h.ownership }); ok(prepared.ok);
  boundedReads.length = 0;
  unbounded = 0;
  const grown = new Uint8Array(f.files[atlasPath]!.length + 1); grown.set(f.files[atlasPath]!); grown[grown.length - 1] = 32;
  ok((await h.host.fs.write(atlasPath, grown)).ok);
  const result = await writePreparedTerrainSceneProject(prepared, h.ownership); ok(!result.ok);
  equal(h.host.bytesOf("Tiles/managed.tst"), undefined);
  equal(h.host.bytesOf("Boards/start.brd"), undefined);
  deepEqual(boundedReads, [{ path: atlasPath, bound: f.files[atlasPath]!.byteLength }]);
  equal(unbounded, 0);
});

void test("unsupported project-bound reads never fall back to unbounded artwork reads", async (t) => {
  const f = fixture(); const h = harness(t, f.files); let unbounded = 0;
  const fs: FileSystemService = { ...h.host.fs,
    read: async (path) => { if (path.endsWith(".tkrart") || path.endsWith(".png")) unbounded++; return h.host.fs.read(path); },
    readProjectBounded: async () => platformError("unavailable", "Bounded project reads unavailable"),
  };
  const built = await compileSceneProject({ ...h.options, fs }); ok(!built.ok);
  match(JSON.stringify(built.problems), /Bounded project reads unavailable/);
  equal(unbounded, 0);
  const wrongProject = await compileSceneProject({ ...h.options, projectId: "another-project" }); ok(!wrongProject.ok);
});

void test("cancellation during the first managed read stops before image reads", async (t) => {
  const f = fixture(); const h = harness(t, f.files); const reads: string[] = []; const imageReads: string[] = [];
  const fs: FileSystemService = { ...h.host.fs,
    read: async (path) => { if (path.endsWith(".png")) imageReads.push(path); return h.host.fs.read(path); },
    readProjectBounded: async (project, path, limit, signal) => {
      reads.push(path); const result = await h.host.fs.readProjectBounded(project, path, limit, signal); h.controller.abort(); return result;
    },
  };
  const result = await compileSceneProject({ ...h.options, fs }); ok(!result.ok);
  match(JSON.stringify(result.problems), /cancel/i);
  equal(reads.length, 1);
  equal(imageReads.length, 0);
});

for (const [name, sample] of [
  ["missing frame", { source: atlasPath, frame: "gone", region: "left" }],
  ["missing region", { source: atlasPath, frame: "still", region: "gone" }],
  ["missing source", { source: "Art/missing.tkrart", frame: "still", region: "left" }],
] as const) void test(`${name} refuses managed lowering without a raster fallback`, async (t) => {
  const f = fixture(); f.files[f.tilePaths[0]!] = json(f.tile(sample)); const h = harness(t, f.files);
  const result = await compileSceneProject(h.options); ok(!result.ok);
  match(JSON.stringify(result.problems), /gone|missing/i);
  equal(h.host.bytesOf("Tiles/managed.tst"), undefined);
});

void test("managed crops are not silently resized into legacy tiles", async (t) => {
  const f = fixture();
  f.files[atlasPath] = json({ ...f.atlas, frames: [{ ...f.atlas.frames[0]!, regions: [{ region: "left", rect: [0, 0, 64, 32] }, { region: "right", rect: [32, 0, 32, 32] }] }] });
  const h = harness(t, f.files); const result = await compileSceneProject(h.options); ok(!result.ok);
  match(JSON.stringify(result.problems), /crop dimensions differ from the tileset cell size/);
});

void test("aggregate composition work is checked before decoding the next source", async (t) => {
  const f = fixture();
  const png = rgbaPng({ w: 1024, h: 1024, rgba: new Uint8Array(1024 * 1024 * 4) });
  const pngPath = `.tkr-artwork-pixels/${hash(png)}.png`;
  f.files[pngPath] = png;
  const layers = Array.from({ length: 64 }, (_, index) => ({ id: `hidden${index}`, name: `Hidden ${index}`, visible: false, opacity: 255 }));
  f.files[atlasPath] = json({ ...f.atlas, canvas: [1024, 1024], layers, frames: [{ ...f.atlas.frames[0]!, cels: layers.map(({ id }) => ({ layer: id, png: pngPath, offset: [0, 0] })) }] });
  f.files[bluePath] = json({ ...f.blueSource, frames: [{ ...f.blueSource.frames[0]!, cels: [], recipe: { inputs: [{ sample: { file: "Art/header.png", rect: [0, 0, 32, 32] }, offset: [0, 0] }] } }] });
  f.files["Art/header.png"] = f.files[f.bluePngPath]!.slice(0, 33);
  const h = harness(t, f.files);
  const rejected = await compileSceneProject(h.options); ok(!rejected.ok);
  match(JSON.stringify(rejected.problems), /composition.*67,108,864|composition.*budget/i);
  const solo = { ...f.files, "Tiles/managed.tkrtst": json({ ...f.tileset, tiles: [{ tile: f.tilePaths[0] }], outputBinding: { ...f.tileset.outputBinding, slots: [{ slot: 1, tile: f.tilePaths[0] }] } }), [scenePath]: json({ ...f.scene, size: { width: 1, height: 1 }, floors: [{ id: "ground", tiles: [[1, 1]] }], tilePalette: [{}, { tile: f.tilePaths[0] }] }) };
  const exact = await compileSceneProject({ ...h.options, fs: createMemoryPlatformServices({ files: solo }).fs });
  ok(exact.ok, exact.ok ? "" : JSON.stringify(exact.problems));
});

void test("animated outputs share one manifest read per producer in each ownership operation", async (t) => {
  const f = fixture();
  const redPath = f.tilePaths[0]!;
  f.files[redPath] = json({
    ...f.tile({ source: atlasPath, frame: "still", region: "left" }),
    visual: { transparent: { mode: "alpha" }, cels: [
      { id: "first", sample: { source: atlasPath, frame: "still", region: "left" } },
      { id: "second", sample: { source: atlasPath, frame: "still", region: "right" } },
    ], timeline: { frames: [{ cel: "first", ms: 200 }, { cel: "second", ms: 200 }] } },
  });
  f.files["Tiles/managed.tkrtst"] = json({ ...f.tileset, outputBinding: { ...f.tileset.outputBinding, slots: [
    { slot: 1, tile: redPath, cel: "first" }, { slot: 2, tile: f.tilePaths[1] },
    { slot: 3, tile: redPath, cel: "second" }, { slot: 4, tile: f.tilePaths[2] },
  ] } });
  const h = harness(t, f.files);
  const storage = createSceneBuildOwnershipStorage(h.host.fs);
  const reads = new Map<string, number>();
  const ownership = createSceneBuildOwnership({ fs: h.host.fs, history: h.workspace.history, storage: { ...storage, readManifest: async (digest) => {
    reads.set(digest, (reads.get(digest) ?? 0) + 1); return storage.readManifest(digest);
  } } });
  const prepared = await prepareTerrainSceneProject({ ...h.options, ownership });
  ok(prepared.ok, prepared.ok ? "" : JSON.stringify(prepared.problems));
  const saved = await writePreparedTerrainSceneProject(prepared, ownership); ok(saved.ok, JSON.stringify(saved));
  equal(reads.size, 2);
  deepEqual([...reads.values()], [1, 1]);
  reads.clear();
  const checked = await ownership.check(scenePath, prepared.built.outputs); ok(checked.ok);
  deepEqual(checked.check.conflicts, []);
  equal(reads.size, 2);
  deepEqual([...reads.values()], [1, 1]);
});

void test("Play resolves scene spelling before checking producer receipts", async (t) => {
  const f = fixture(); const h = harness(t, f.files);
  await h.save();
  const launch = await buildTerrainSceneLaunch({ ...h.options, scenePath: "boards/START.tkrscn", main: "Main/demo.gam", projectFolder: "" });
  ok(launch.ok, JSON.stringify(launch));
  equal(launch.value.launch.start.board, "Boards/start.brd");
  ok(launch.value.authoringInputs.has(scenePath));
});

void test("package discovery refuses unsupported managed reads before capturing artwork bodies", async (t) => {
  const f = fixture(); const h = harness(t, f.files);
  await h.save();
  const unbounded: string[] = [];
  const fs: FileSystemService = {
    ...h.host.fs,
    read: async (path) => {
      if (path.endsWith(".tkrart") || path.endsWith(".png")) unbounded.push(path);
      return h.host.fs.read(path);
    },
    readProjectBounded: async () => platformError("unavailable", "Bounded project reads unavailable"),
  };
  const result = await prepareGamePackage({
    ...h.options, workspace: h.workspace, mainPath: "Main/demo.gam", version: "1",
    services: { fs, packageExport: { sha256: async (bytes) => platformOk(hash(bytes)), downloadFile: async () => platformOk(undefined) } },
  });
  ok(!result.ok);
  match(result.message, /Bounded project reads unavailable/);
  deepEqual(unbounded, []);
});

void test("package capture refuses managed growth using the compile-time bound", async (t) => {
  const f = fixture(); const h = harness(t, f.files);
  await h.save();
  let stats = 0;
  let unbounded = 0;
  const bounds: number[] = [];
  const fs: FileSystemService = {
    ...h.host.fs,
    stat: async (path) => {
      const result = await h.host.fs.stat(path);
      if (path === atlasPath && ++stats === 2) {
        const original = h.host.bytesOf(path)!;
        const grown = new Uint8Array(original.length + 1); grown.set(original); grown[grown.length - 1] = 32;
        ok((await h.host.fs.write(path, grown)).ok);
      }
      return result;
    },
    read: async (path) => { if (path === atlasPath) unbounded++; return h.host.fs.read(path); },
    readProjectBounded: async (project, path, limit, signal) => {
      if (path === atlasPath) bounds.push(limit);
      return h.host.fs.readProjectBounded(project, path, limit, signal);
    },
  };
  const result = await prepareGamePackage({
    ...h.options, workspace: h.workspace, mainPath: "Main/demo.gam", version: "1",
    services: { fs, packageExport: { sha256: async (bytes) => platformOk(hash(bytes)), downloadFile: async () => platformOk(undefined) } },
  });
  ok(!result.ok);
  match(result.message, /limit|bound|changed/i);
  equal(unbounded, 0);
  equal(bounds.at(-1), f.files[atlasPath]!.byteLength);
});

for (const stage of ["list", "read"] as const) void test(`package cancellation during ${stage} starts no further filesystem operation`, async (t) => {
  const f = fixture(); const h = harness(t, f.files);
  await h.save();
  const late: string[] = [];
  const record = (name: string) => { if (h.controller.signal.aborted) late.push(name); };
  const fs: FileSystemService = {
    ...h.host.fs,
    stat: async (path) => { record(`stat:${path}`); return h.host.fs.stat(path); },
    list: async (path) => {
      record(`list:${path}`);
      const result = await h.host.fs.list(path);
      if (stage === "list") h.controller.abort();
      return result;
    },
    read: async (path) => {
      record(`read:${path}`);
      const result = await h.host.fs.read(path);
      if (stage === "read" && path === "Boards/start.brd") h.controller.abort();
      return result;
    },
    listProject: async (project, path) => { record(`listProject:${path}`); return h.host.fs.listProject(project, path); },
    readProjectBounded: async (project, path, limit, signal) => {
      record(`bounded:${path}`);
      const result = await h.host.fs.readProjectBounded(project, path, limit, signal);
      if (stage === "read" && path === "Boards/start.brd") h.controller.abort();
      return result;
    },
  };
  const result = await prepareGamePackage({
    ...h.options, workspace: h.workspace, mainPath: "Main/demo.gam", version: "1",
    services: { fs, packageExport: { sha256: async (bytes) => platformOk(hash(bytes)), downloadFile: async () => platformOk(undefined) } },
  });
  ok(!result.ok);
  match(result.message, /cancel/i);
  equal(h.controller.signal.aborted, true);
  deepEqual(late, []);
});
for (const stage of ["path-list", "main-read", "generated-output-read"] as const) void test(`scene Play cancellation during ${stage} stops the next filesystem operation`, async (t) => {
  const f = fixture();
  const h = harness(t, f.files);
  if (stage === "generated-output-read") await h.save();
  const operations: string[] = [];
  const late: string[] = [];
  const record = (operation: string): void => {
    if (h.controller.signal.aborted) late.push(operation);
    operations.push(operation);
  };
  const fs: FileSystemService = {
    ...h.host.fs,
    list: async (path) => {
      record(`list:${path}`);
      const result = await h.host.fs.list(path);
      if (stage === "path-list") h.controller.abort();
      return result;
    },
    read: async (path) => {
      record(`read:${path}`);
      const result = await h.host.fs.read(path);
      if (stage === "main-read" && path === "Main/demo.gam") h.controller.abort();
      if (stage === "generated-output-read" && path === "Tiles/managed.tst") h.controller.abort();
      return result;
    },
    listProject: async (project, path) => { record(`listProject:${path}`); return h.host.fs.listProject(project, path); },
    readProjectBounded: async (project, path, limit, signal) => { record(`bounded:${path}`); return h.host.fs.readProjectBounded(project, path, limit, signal); },
  };
  const result = await buildTerrainSceneLaunch({ ...h.options, fs, main: "Main/demo.gam", projectFolder: "" });
  ok(!result.ok);
  equal(h.controller.signal.aborted, true);
  deepEqual(late, []);
  const cancelledAt = operations.findIndex((operation) => stage === "path-list"
    ? operation === "list:"
    : stage === "main-read" ? operation === "read:Main/demo.gam" : operation === "read:Tiles/managed.tst");
  ok(cancelledAt >= 0);
  equal(operations.length, cancelledAt + 1);
});
