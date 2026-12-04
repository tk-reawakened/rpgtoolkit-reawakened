import { deepEqual, equal, ok } from "node:assert/strict";
import { createHash } from "node:crypto";
import { crc32, deflateSync } from "node:zlib";
import { test } from "node:test";
import { expandTileToRgba, newProjectMainFile, readTileset, utf8Encode, writeMainFile } from "@tk-reawakened/core";
import type { AssetPack, ArtworkSource, NativeTile, NativeTileSample, Scene, Tileset } from "@tk-reawakened/native-data";
import type { FileSystemService } from "@tk-reawakened/platform-services";
import { createMemoryPlatformServices } from "@tk-reawakened/platform-services/testing";
import { buildTerrainSceneLaunch, createDocumentWorkspace, createSceneBuildOwnership, createSceneBuildOwnershipStorage, prepareTerrainSceneProject, previewTerrainSceneProject, writePreparedTerrainSceneProject } from "../src/index.ts";
import { buildSceneTerrain } from "../src/scene-terrain-build.ts";
import { compileSceneProject } from "../src/terrain-scene-project.ts";
import { exampleCharacter } from "./fixtures.ts";

const scenePath = "Boards/start.tkrscn";
const sourceA = "Art/A.tkrart";
const sourceB = "Art/B.tkrart";
const json = (value: unknown): Uint8Array => utf8Encode(JSON.stringify(value));
const digest = (bytes: Uint8Array): string => createHash("sha256").update(bytes).digest("hex");

function png({ w, h, rgba }: { readonly w: number; readonly h: number; readonly rgba: Uint8Array }): Uint8Array {
  const header = Buffer.alloc(13);
  header.writeUInt32BE(w, 0); header.writeUInt32BE(h, 4); header[8] = 8; header[9] = 6;
  const scanlines = Buffer.alloc((w * 4 + 1) * h);
  for (let y = 0; y < h; y += 1) scanlines.set(rgba.subarray(y * w * 4, (y + 1) * w * 4), y * (w * 4 + 1) + 1);
  const chunk = (name: string, data: Uint8Array): Buffer => {
    const bytes = Buffer.alloc(data.length + 12);
    bytes.writeUInt32BE(data.length, 0); bytes.write(name, 4, 4, "ascii");
    bytes.set(data, 8); bytes.writeUInt32BE(crc32(bytes.subarray(4, -4)), bytes.length - 4);
    return bytes;
  };
  return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk("IHDR", header), chunk("IDAT", deflateSync(scanlines)), chunk("IEND", new Uint8Array())]);
}

const rgbaFor = (color: readonly [number, number, number, number]): Uint8Array => {
  const rgba = new Uint8Array(32 * 32 * 4);
  for (let pixel = 0; pixel < 32 * 32; pixel += 1) rgba.set(color, pixel * 4);
  return rgba;
};
const tile = (sample: NativeTileSample): NativeTile => ({
  contract: "tile", version: "1.0.0-pre.1", name: "Managed tile", projection: "2d", role: "floor",
  visual: { transparent: { mode: "alpha" }, sample },
});
const managedSample = (source: string): NativeTileSample => ({ source, frame: "still", region: "cell" });
const tileset = (target: string, members: readonly string[], slots: Tileset["outputBinding"]["slots"]): Tileset => ({
  contract: "tileset", version: "1.0.0-pre.2", name: "Producer",
  expects: { projection: "2d", cellSize: [32, 32] },
  tiles: members.map((tile) => ({ tile })),
  outputBinding: { target, detail: 1, slots },
});

void test("managed crops schedule globally by source while preserving producer slots and pixels", async () => {
  const a1 = "Tiles/A1.tkrtle"; const b = "Tiles/B.tkrtle"; const a2 = "Tiles/A2.tkrtle";
  const producerA = tileset("Tiles/one.tst", [a1, b], [{ slot: 1, tile: a1 }, { slot: 2, reserved: true }, { slot: 3, tile: b }]);
  const producerB = tileset("Tiles/two.tst", [a2], [{ slot: 1, reserved: true }, { slot: 2, tile: a2 }]);
  const tiles = new Map([[a1, tile(managedSample(sourceA))], [b, tile(managedSample(sourceB))], [a2, tile(managedSample("art/./A.tkrart"))]]);
  const scene = {
    projection: "2d", size: { width: 1, height: 1 },
    floors: [{ id: "ground", tiles: [[1, 1]] }],
    tilePalette: [{}, { tile: a1 }, { tile: b }, { tile: a2 }],
  } as const;
  const sourceOrder: string[] = [];
  const built = await buildSceneTerrain({
    scene,
    tilesets: new Map([["Tiles/one.tkrtst", producerA], ["Tiles/two.tkrtst", producerB]]),
    async loadTile(path) { return tiles.get(path) ?? null; },
    async resolveCrop(sample) {
      if (!("source" in sample)) throw new Error("Expected managed artwork input.");
      sourceOrder.push(sample.source);
      const color = sample.source.toLowerCase().includes("a.tkrart") ? [210, 20, 30, 255] as const : [10, 40, 220, 255] as const;
      return { image: { rgba: rgbaFor(color), w: 32, h: 32 }, rect: [0, 0, 32, 32] };
    },
  });
  if (!built.ok) throw new Error(JSON.stringify(built.problems));
  deepEqual(sourceOrder, [sourceA, "art/./A.tkrart", sourceB]);
  for (const [path, color, tileIndex] of [
    ["Tiles/one.tst", [210, 20, 30, 255], 0],
    ["Tiles/one.tst", [10, 40, 220, 255], 2],
    ["Tiles/two.tst", [210, 20, 30, 255], 1],
  ] as const) {
    const output = built.outputs.find((item) => item.path === path)!;
    const decoded = readTileset(output.bytes); if (!decoded.ok) throw new Error(decoded.error.message);
    const pixels = expandTileToRgba(decoded.value, tileIndex); if (!pixels.ok) throw new Error(pixels.error.message);
    deepEqual([...pixels.value.subarray(0, 4)], color);
  }
  const ownerOutput = built.outputs.find((item) => item.path === "Tiles/one.tst")!;
  const ownerTiles = readTileset(ownerOutput.bytes); if (!ownerTiles.ok) throw new Error(ownerTiles.error.message);
  const reserved = expandTileToRgba(ownerTiles.value, 1); if (!reserved.ok) throw new Error(reserved.error.message);
  deepEqual([...reserved.value.subarray(0, 4)], [0, 1, 2, 0]);
  equal(sourceOrder.filter((source) => source.toLowerCase().includes("a.tkrart")).length, 2);
});
void test("managed crop failure stops same-source retries and ordinary raster reads", async () => {
  const first = "Tiles/First.tkrtle";
  const second = "Tiles/Second.tkrtle";
  const ordinary = "Tiles/Ordinary.tkrtle";
  const producer = tileset("Tiles/failed.tst", [first, second, ordinary], [
    { slot: 1, tile: first }, { slot: 2, tile: second }, { slot: 3, tile: ordinary },
  ]);
  const tiles = new Map([
    [first, tile(managedSample(sourceA))],
    [second, tile(managedSample(sourceA))],
    [ordinary, tile({ file: "Bitmap/shared.png", rect: [0, 0, 32, 32] })],
  ]);
  const scene = {
    projection: "2d", size: { width: 1, height: 1 },
    floors: [{ id: "ground", tiles: [[1, 1]] }],
    tilePalette: [{}, { tile: first }, { tile: second }, { tile: ordinary }],
  } as const;
  let managedAttempts = 0;
  let ordinaryReads = 0;
  const built = await buildSceneTerrain({
    scene,
    tilesets: new Map([["Tiles/failed.tkrtst", producer]]),
    async loadTile(path) { return tiles.get(path) ?? null; },
    async resolveCrop(sample) {
      if ("source" in sample) {
        managedAttempts += 1;
        throw new Error("Managed source preparation failed.");
      }
      ordinaryReads += 1;
      throw new Error("Ordinary raster should not be read.");
    },
  });
  ok(!built.ok);
  equal(managedAttempts, 1);
  equal(ordinaryReads, 0);
  if (built.ok) throw new Error("A failed managed source must not produce outputs.");
  equal(built.problems.some(({ code }) => code === "terrain-crop-unavailable"), true);
});

void test("managed encoding refusal stops later producer and ordinary reads with a located failure", async () => {
  const first = "Tiles/First.tkrtle";
  const second = "Tiles/Second.tkrtle";
  const ordinary = "Tiles/Ordinary.tkrtle";
  const producerA = tileset("Tiles/one.tst", [first], [{ slot: 1, tile: first }]);
  const producerB = tileset("Tiles/two.tst", [second, ordinary], [{ slot: 1, tile: second }, { slot: 2, tile: ordinary }]);
  const tiles = new Map([
    [first, tile(managedSample(sourceA))],
    [second, tile(managedSample(sourceB))],
    [ordinary, tile({ file: "Bitmap/ordinary.png", rect: [0, 0, 32, 32] })],
  ]);
  const scene = {
    projection: "2d", size: { width: 1, height: 1 },
    floors: [{ id: "ground", tiles: [[1, 1]] }],
    tilePalette: [{}, { tile: first }, { tile: second }, { tile: ordinary }],
  } as const;
  const reads: string[] = [];
  const partial = rgbaFor([20, 40, 60, 255]);
  partial[3] = 128;
  const built = await buildSceneTerrain({
    scene,
    tilesets: new Map([["Tiles/one.tkrtst", producerA], ["Tiles/two.tkrtst", producerB]]),
    async loadTile(path) { return tiles.get(path) ?? null; },
    async resolveCrop(sample) {
      reads.push("source" in sample ? sample.source : sample.file);
      if ("file" in sample) throw new Error("Ordinary raster must not be read.");
      return {
        image: { rgba: sample.source === sourceA ? partial : rgbaFor([20, 40, 60, 255]), w: 32, h: 32 },
        rect: [0, 0, 32, 32],
      };
    },
  });
  ok(!built.ok);
  deepEqual(reads, [sourceA]);
  if (built.ok) throw new Error("A rejected managed crop must not produce outputs.");
  ok(built.problems.some(({ code, path, message }) =>
    code === "terrain-crop-unavailable" && path.includes(first) && message.toLowerCase().includes("partial alpha")), JSON.stringify(built.problems));
});

void test("ordinary encoding errors still accumulate in slot order rather than entering managed early stop", async () => {
  const first = "Tiles/OrdinaryFirst.tkrtle";
  const second = "Tiles/OrdinarySecond.tkrtle";
  const producerPath = "Tiles/ordinary.tkrtst";
  const producer = tileset("Tiles/ordinary.tst", [second, first], [{ slot: 1, tile: first }, { slot: 2, tile: second }]);
  const tiles = new Map([
    [first, tile({ file: "Bitmap/first.png", rect: [0, 0, 32, 32] })],
    [second, tile({ file: "Bitmap/second.png", rect: [0, 0, 32, 32] })],
  ]);
  const scene = {
    projection: "2d", size: { width: 1, height: 1 },
    floors: [{ id: "ground", tiles: [[1, 1]] }],
    tilePalette: [{}, { tile: first }, { tile: second }],
  } as const;
  const reads: string[] = [];
  const rgba = rgbaFor([20, 40, 60, 128]);
  const built = await buildSceneTerrain({
    scene, tilesets: new Map([[producerPath, producer]]),
    async loadTile(path) { return tiles.get(path) ?? null; },
    async resolveCrop(sample) {
      ok("file" in sample);
      reads.push(sample.file);
      return { image: { rgba, w: 32, h: 32 }, rect: [0, 0, 32, 32] };
    },
  });
  ok(!built.ok);
  deepEqual(reads, ["Bitmap/first.png", "Bitmap/second.png"]);
  deepEqual(built.problems.map(({ code, path }) => ({ code, path })), [
    { code: "terrain-tile-lowering", path: `${producerPath}:${first}.visual.sample` },
    { code: "terrain-tile-lowering", path: `${producerPath}:${second}.visual.sample` },
  ]);
});

void test("managed thrown and null crops stop all later producers without finishing incomplete plans", async () => {
  const first = "Tiles/First.tkrtle";
  const later = "Tiles/Later.tkrtle";
  const producers = new Map([
    ["Tiles/one.tkrtst", tileset("Tiles/one.tst", [first], [{ slot: 1, tile: first }])],
    ["Tiles/two.tkrtst", tileset("Tiles/two.tst", [later], [{ slot: 1, tile: later }])],
  ]);
  const tiles = new Map([[first, tile(managedSample(sourceA))], [later, tile(managedSample(sourceB))]]);
  const scene = {
    projection: "2d", size: { width: 1, height: 1 },
    floors: [{ id: "ground", tiles: [[1, 1]] }],
    tilePalette: [{}, { tile: first }, { tile: later }],
  } as const;
  for (const mode of ["throw", "null"] as const) {
    const reads: string[] = [];
    const built = await buildSceneTerrain({
      scene, tilesets: producers,
      async loadTile(path) { return tiles.get(path) ?? null; },
      async resolveCrop(sample) {
        if (!("source" in sample)) throw new Error("Expected managed artwork input.");
        reads.push(sample.source);
        if (sample.source === sourceA) {
          if (mode === "throw") throw new Error("Managed source preparation failed.");
          return null;
        }
        return { image: { rgba: rgbaFor([20, 40, 60, 255]), w: 32, h: 32 }, rect: [0, 0, 32, 32] };
      },
    });
    ok(!built.ok);
    deepEqual(reads, [sourceA]);
    if (built.ok) throw new Error("A failed managed crop must not produce outputs.");
    ok(built.problems.some(({ code, path }) => code === "terrain-crop-unavailable" && path.includes(first)), JSON.stringify(built.problems));
    ok(!built.problems.some(({ message }) => message.includes("TypeError")));
  }
});

function artworkSource(pngPath: string, rasterInput?: string): ArtworkSource & { contract: "artwork-source"; version: "1.0.0-pre.1" } {
  return {
    contract: "artwork-source", version: "1.0.0-pre.1", canvas: [32, 32],
    layers: [{ id: "ink", name: "Ink", visible: true, opacity: 255 }],
    regions: [{ id: "cell", name: "Cell" }],
    frames: [{
      id: "still", name: "Still", durationMs: 100,
      cels: rasterInput === undefined ? [{ layer: "ink", png: pngPath, offset: [0, 0] }] : [],
      regions: [{ region: "cell", rect: [0, 0, 32, 32] }],
      recipe: rasterInput === undefined ? null : { inputs: [{ sample: { file: rasterInput, rect: [0, 0, 32, 32] }, offset: [0, 0] }] },
      overrides: [],
    }],
    retired: { layers: [], frames: [], regions: [] },
  };
}

function compilerFixture(options: { readonly overlap?: boolean; readonly ordinaryFirst?: boolean } = {}) {
  const pixels = png({ w: 32, h: 32, rgba: rgbaFor([90, 40, 10, 255]) });
  const pngPath = options.overlap ? "Tiles/OUT.TST" : `.tkr-artwork-pixels/${digest(pixels)}.png`;
  const rasterPath = `.tkr-artwork-pixels/${digest(pixels)}.png`;
  const scene = {
    contract: "scene", version: "1.0.0-pre.2", projection: "2d", size: { width: 1, height: 1 },
    floors: [{ id: "ground", tiles: [[1, 1]] }], tilePalette: [{}, { tile: "Tiles/used.tkrtle" }, { tile: "Tiles/raster.tkrtle" }],
  };
  const members = options.ordinaryFirst ? ["Tiles/raster.tkrtle", "Tiles/used.tkrtle"] : ["Tiles/used.tkrtle", "Tiles/raster.tkrtle"];
  const usedTileset = tileset("Tiles/out.tst", members, [
    { slot: 1, reserved: true }, { slot: 2, tile: "Tiles/used.tkrtle" }, { slot: 3, tile: "Tiles/raster.tkrtle" },
  ]);
  const unrelatedTileset = tileset("Tiles/unrelated.tst", ["Tiles/unrelated.tkrtle"], [{ slot: 1, tile: "Tiles/unrelated.tkrtle" }]);
  const usedSource = artworkSource(pngPath, options.overlap ? pngPath : undefined);
  const unrelatedSource = artworkSource(".tkr-artwork-pixels/unrelated.png");
  const files: Record<string, Uint8Array> = {
    [scenePath]: json(scene),
    "Tiles/used.tkrtst": json(usedTileset),
    "Tiles/used.tkrtle": json(tile(managedSample(sourceA))),
    "Tiles/raster.tkrtle": json(tile({ file: rasterPath, rect: [0, 0, 32, 32] })),
    "Tiles/unrelated.tkrtst": json(unrelatedTileset),
    "Tiles/unrelated.tkrtle": json(tile(managedSample(sourceB))),
    [sourceA]: json(usedSource),
    [sourceB]: json(unrelatedSource),
    [pngPath]: pixels,
    [rasterPath]: pixels,
    ".tkr-artwork-pixels/unrelated.png": pixels,
  };
  return { files, pngPath };
}

void test("managed inputs are discovered before ordinary raster reads in reversed member order", async () => {
  const fixture = compilerFixture({ ordinaryFirst: true });
  const host = createMemoryPlatformServices({ files: fixture.files });
  let wholeRasterReads = 0;
  const fs: FileSystemService = {
    ...host.fs,
    async read(path) {
      if (path === fixture.pngPath) wholeRasterReads += 1;
      return host.fs.read(path);
    },
  };
  const compiled = await compileSceneProject({
    fs, projectId: "memory-project", signal: new AbortController().signal, scenePath, checkInputState: null,
  });
  if (!compiled.ok) throw new Error(JSON.stringify(compiled.problems));
  equal(wholeRasterReads, 0);
});
void test("managed raster growth after discovery is refused without a whole-file read", async () => {
  const fixture = compilerFixture({ ordinaryFirst: true });
  const host = createMemoryPlatformServices({ files: fixture.files });
  let boundedRasterReads = 0;
  let wholeRasterReads = 0;
  const fs: FileSystemService = {
    ...host.fs,
    async read(path) {
      if (path === fixture.pngPath) wholeRasterReads += 1;
      return host.fs.read(path);
    },
    async readProjectBounded(projectId, path, maxBytes, signal) {
      const read = await host.fs.readProjectBounded(projectId, path, maxBytes, signal);
      if (path !== fixture.pngPath || !read.ok) return read;
      boundedRasterReads += 1;
      return boundedRasterReads === 2
        ? { ok: true, value: new Uint8Array([...read.value, 1]) }
        : read;
    },
  };
  const compiled = await compileSceneProject({
    fs, projectId: "memory-project", signal: new AbortController().signal, scenePath, checkInputState: null,
  });
  ok(!compiled.ok);
  ok(boundedRasterReads >= 2);
  equal(wholeRasterReads, 0);
});
void test("managed raster growth is refused for placed-pack images and mixed-case Play preserves nested provenance", async () => {
  const root = "Game/Quest";
  const canonicalScenePath = `${root}/Boards/start.tkrscn`;
  const packPath = `${root}/Packs/props.tkrpack`;
  const managedPath = `${root}/Art/managed.tkrart`;
  const sharedPng = `${root}/Bitmap/shared.png`;
  const tilePath = `${root}/Tiles/used.tkrtle`;
  const tilesetPath = `${root}/Tiles/out.tkrtst`;
  const builtTilesetPath = "Tiles/out.tst";
  const scene: Scene = {
    contract: "scene", version: "1.0.0-pre.2", projection: "2d", size: { width: 1, height: 1 },
    floors: [{ id: "ground", tiles: [[1, 1]] }],
    tilePalette: [{}, { tile: tilePath }],
    placedPacks: [{ instanceId: "lantern-1", pack: packPath, asset: "lantern", floor: "ground", x: 16, y: 24 }],
  };
  const sourceImage = png({ w: 32, h: 32, rgba: rgbaFor([90, 40, 10, 255]) });
  const managedSource = artworkSource(sharedPng, sharedPng);
  const producer = tileset(builtTilesetPath, [tilePath], [{ slot: 1, tile: tilePath }]);
  const pack: AssetPack = {
    contract: "asset-pack", version: "1.0.0-pre.1", name: "Props", projection: "2d",
    grid: { tileWidth: 32, tileHeight: 32 },
    sources: [{ id: "sheet", file: sharedPng, transparent: { mode: "alpha" } }],
    assets: [{
      id: "lantern", name: "Lantern", kind: "prop",
      anchor: { x: 0, y: 0, snap: "bottom-center" },
      visuals: [{ source: "sheet", rect: [0, 0, 32, 32] }],
    }],
  };
  const main = writeMainFile({
    ...newProjectMainFile(), gameTitle: "Managed scene", startupPrg: "",
    initBoard: "start.brd", initChar: "hero.tem",
  });
  ok(main.ok);
  const files: Record<string, Uint8Array> = {
    [canonicalScenePath]: json(scene),
    [`${root}/Tiles/out.tkrtst`]: json(producer),
    [tilePath]: json(tile(managedSample(managedPath))),
    [managedPath]: json(managedSource),
    [sharedPng]: sourceImage,
    [packPath]: json(pack),
    [`${root}/Main/demo.gam`]: main.value,
    [`${root}/Chrs/hero.tem`]: exampleCharacter(),
  };
  const host = createMemoryPlatformServices({ files });
  const workspace = createDocumentWorkspace({ projectId: "memory-project", services: host });
  try {
    const ownership = createSceneBuildOwnership({
      fs: host.fs, history: workspace.history, storage: createSceneBuildOwnershipStorage(host.fs),
    });
    const canonical = await prepareTerrainSceneProject({
      fs: host.fs, projectId: "memory-project", signal: new AbortController().signal,
      checkInputState: null, scenePath: canonicalScenePath, ownership,
    });
    if (!canonical.ok) throw new Error(JSON.stringify(canonical.problems));
    const saved = await writePreparedTerrainSceneProject(canonical, ownership);
    ok(saved.ok, JSON.stringify(saved));
    const canonicalImage = canonical.built.outputs.find(({ path }) => path.startsWith(`${root}/Bitmap/.tkr-generated/`));
    ok(canonicalImage?.provenance);
    const launch = await buildTerrainSceneLaunch({
      fs: host.fs, projectId: "memory-project", signal: new AbortController().signal, checkInputState: null,
      main: `${root}/Main/demo.gam`, projectFolder: root, scenePath: "game/quest/boards/START.tkrscn",
    });
    ok(launch.ok, JSON.stringify(launch));
    equal(launch.value.launch.start.board, `${root}/Boards/start.brd`);

    const alias = await compileSceneProject({
      fs: host.fs, projectId: "memory-project", signal: new AbortController().signal, checkInputState: null,
      scenePath: "game/quest/boards/START.tkrscn",
    });
    if (!alias.ok) throw new Error(JSON.stringify(alias.problems));
    equal(alias.scenePath, canonicalScenePath);
    const aliasImage = alias.built.outputs.find(({ path }) => path.startsWith(`${root}/Bitmap/.tkr-generated/`));
    equal(aliasImage?.path, canonicalImage.path);
    deepEqual(aliasImage?.provenance, canonicalImage.provenance);
  } finally {
    workspace.dispose();
  }

  let boundedRasterReads = 0;
  let wholeRasterReads = 0;
  const growingFs: FileSystemService = {
    ...host.fs,
    async read(path) {
      if (path === sharedPng) wholeRasterReads += 1;
      return host.fs.read(path);
    },
    async readProjectBounded(projectId, path, maxBytes, signal) {
      const read = await host.fs.readProjectBounded(projectId, path, maxBytes, signal);
      if (path !== sharedPng || !read.ok) return read;
      boundedRasterReads += 1;
      return boundedRasterReads === 2
        ? { ok: true, value: new Uint8Array([...read.value, 1]) }
        : read;
    },
  };
  const growth = await compileSceneProject({
    fs: growingFs, projectId: "memory-project", signal: new AbortController().signal,
    checkInputState: null, scenePath: canonicalScenePath,
  });
  ok(!growth.ok);
  ok(boundedRasterReads >= 2);
  equal(wholeRasterReads, 0);
});

function placedPackFiles(board: string, packPath: string, image: string): Record<string, Uint8Array> {
  const scene: Scene = {
    contract: "scene", version: "1.0.0-pre.2", projection: "2d", size: { width: 1, height: 1 },
    floors: [{ id: "ground" }],
    placedPacks: [{ instanceId: "prop-1", pack: packPath, asset: "prop", floor: "ground", x: 0, y: 0 }],
  };
  const pack: AssetPack = {
    contract: "asset-pack", version: "1.0.0-pre.1", name: "Props", projection: "2d",
    grid: { tileWidth: 32, tileHeight: 32 },
    sources: [{ id: "sheet", file: image.toLowerCase() }],
    assets: [{
      id: "prop", name: "Prop", kind: "prop", anchor: { x: 0, y: 0, snap: "bottom-center" },
      visuals: [{ source: "sheet", rect: [0, 0, 1, 1] }],
    }],
  };
  return { [board]: json(scene), [packPath]: json(pack), [image]: png({ w: 1, h: 1, rgba: Uint8Array.of(11, 22, 33, 255) }) };
}

void test("a main-less scene alias keeps the generated pack image in the canonical Bitmap folder", async () => {
  const root = "Game/Anthology/Chapter";
  const canonicalScene = `${root}/Boards/start.tkrscn`;
  const host = createMemoryPlatformServices({
    files: placedPackFiles(canonicalScene, `${root}/Packs/props.tkrpack`, `${root}/Bitmap/prop.png`),
  });
  const result = await compileSceneProject({
    fs: host.fs, projectId: "memory-project", signal: new AbortController().signal,
    checkInputState: null, scenePath: canonicalScene.toUpperCase(),
  });
  if (!result.ok) throw new Error(JSON.stringify(result.problems));
  deepEqual(result.built.outputs.map(({ path }) => path), [
    `${root}/Bitmap/.tkr-generated/${digest(utf8Encode(canonicalScene))}/prop-1-0.png`,
    `${root}/Boards/start.brd`,
  ]);
});


void test("preview loads pack pixels from the declared game root with nested Boards folders", async () => {
  const root = "Game/Quest";
  const scenePath = `${root}/Boards/Region/Boards/start.tkrscn`;
  const main = writeMainFile({ ...newProjectMainFile(), projectPath: root });
  ok(main.ok);
  const files = {
    ...placedPackFiles(scenePath, `${root}/Packs/props.tkrpack`, `${root}/Bitmap/prop.png`),
    [`${root}/Main/demo.gam`]: main.value,
  };
  const host = createMemoryPlatformServices({ files });
  const preview = await previewTerrainSceneProject({
    fs: host.fs, projectId: "memory-project", signal: new AbortController().signal,
    checkInputState: null, scenePath,
  });
  ok(preview.ok, preview.ok ? "" : JSON.stringify(preview.problems));
  const drawnPack = preview.preview.drawList.commands.find((command) =>
    command.kind === "blit" && "asset" in command.source && command.source.asset.startsWith(`${root}/Bitmap/.tkr-generated/`.toLowerCase()));
  ok(drawnPack, "preview must resolve generated pack image beneath the declared game Bitmap");
  if (drawnPack?.kind !== "blit" || !("asset" in drawnPack.source)) throw new Error("missing generated image blit");
  const [x, y] = [drawnPack.dst.x, drawnPack.dst.y];
  deepEqual([...preview.preview.rgba.slice((y * preview.preview.width + x) * 4, (y * preview.preview.width + x) * 4 + 4)], [11, 22, 33, 255]);
});

void test("preview resolves pack pixels inside a declared non-Game project folder", async () => {
  const root = "Quest";
  const scenePath = `${root}/Boards/Region/Boards/start.tkrscn`;
  const main = writeMainFile({ ...newProjectMainFile(), initBoard: "start.brd" });
  ok(main.ok);
  const host = createMemoryPlatformServices({
    files: {
      ...placedPackFiles(scenePath, `${root}/Packs/props.tkrpack`, `${root}/Bitmap/prop.png`),
      [`${root}/Main/demo.gam`]: main.value,
    },
  });
  const preview = await previewTerrainSceneProject({
    fs: host.fs, projectId: "memory-project", signal: new AbortController().signal,
    checkInputState: null, scenePath,
  });
  ok(preview.ok, preview.ok ? "" : JSON.stringify(preview.problems));
  const drawnPack = preview.preview.drawList.commands.find((command) =>
    command.kind === "blit" && "asset" in command.source && command.source.asset.startsWith("bitmap/.tkr-generated/"));
  ok(drawnPack, "preview must resolve generated pack image under the declared non-Game Bitmap folder");
  if (drawnPack?.kind !== "blit" || !("asset" in drawnPack.source)) throw new Error("missing generated image blit");
  const [x, y] = [drawnPack.dst.x, drawnPack.dst.y];
  deepEqual([...preview.preview.rgba.slice((y * preview.preview.width + x) * 4, (y * preview.preview.width + x) * 4 + 4)], [11, 22, 33, 255]);
});

void test("valid root Main saves with malformed Main present and rejects it becoming valid", async () => {
  const main = writeMainFile({ ...newProjectMainFile(), initBoard: "start.brd" });
  ok(main.ok);
  const files = {
    ...placedPackFiles(scenePath, "Packs/props.tkrpack", "Bitmap/prop.png"),
    "Main/demo.gam": main.value,
    "Main/broken.gam": utf8Encode("malformed Main"),
    "Game/unrelated.txt": utf8Encode("not a declared game"),
  };
  const host = createMemoryPlatformServices({ files });
  const workspace = createDocumentWorkspace({ projectId: "memory-project", services: host });
  try {
    const ownership = createSceneBuildOwnership({
      fs: host.fs, history: workspace.history, storage: createSceneBuildOwnershipStorage(host.fs),
    });
    const prepared = await prepareTerrainSceneProject({
      fs: host.fs, projectId: "memory-project", signal: new AbortController().signal,
      checkInputState: null, scenePath, ownership,
    });
    ok(prepared.ok, prepared.ok ? "" : JSON.stringify(prepared.problems));
    equal(prepared.projectFolder, "");
    deepEqual(prepared.built.outputs.map(({ path }) => path), [
      `Bitmap/.tkr-generated/${digest(utf8Encode(scenePath))}/prop-1-0.png`,
      "Boards/start.brd",
    ]);
    const saved = await writePreparedTerrainSceneProject(prepared, ownership);
    ok(saved.ok, JSON.stringify(saved));
  } finally {
    workspace.dispose();
  }

  const raceHost = createMemoryPlatformServices({ files });
  const raceWorkspace = createDocumentWorkspace({ projectId: "memory-project", services: raceHost });
  try {
    const ownership = createSceneBuildOwnership({
      fs: raceHost.fs, history: raceWorkspace.history, storage: createSceneBuildOwnershipStorage(raceHost.fs),
    });
    const prepared = await prepareTerrainSceneProject({
      fs: raceHost.fs, projectId: "memory-project", signal: new AbortController().signal,
      checkInputState: null, scenePath, ownership,
    });
    ok(prepared.ok, prepared.ok ? "" : JSON.stringify(prepared.problems));
    ok((await raceHost.fs.write("Main/broken.gam", main.value)).ok);
    const refused = await writePreparedTerrainSceneProject(prepared, ownership);
    ok(!refused.ok, JSON.stringify(refused));
    ok(JSON.stringify(refused).includes("Main/broken.gam changed on disk during the build"), JSON.stringify(refused));
    equal(raceHost.bytesOf(prepared.built.outputs[0]!.path), undefined);
  } finally {
    raceWorkspace.dispose();
  }
});

void test("compiler publication scope contains actual dependencies and checks live authoring synchronously", async () => {
  const fixture = compilerFixture();
  const host = createMemoryPlatformServices({ files: fixture.files });
  let blocked = false;
  let checked: ReadonlySet<string> = new Set();
  let wholeRasterReads = 0;
  const fs: FileSystemService = {
    ...host.fs,
    async read(path) {
      if (path === fixture.pngPath) wholeRasterReads += 1;
      return host.fs.read(path);
    },
  };
  const controller = new AbortController();
  const compiled = await compileSceneProject({
    fs, projectId: "memory-project", signal: controller.signal, scenePath,
    checkInputState(paths) { checked = new Set(paths); return blocked ? { ok: false, message: "Unsaved authoring changes." } : { ok: true }; },
  });
  if (!compiled.ok) throw new Error(JSON.stringify(compiled.problems));
  equal(wholeRasterReads, 0);
  equal(compiled.scenePath, scenePath);
  for (const path of [scenePath, "Tiles/used.tkrtst", "Tiles/used.tkrtle", "Tiles/raster.tkrtle", sourceA, fixture.pngPath]) ok(compiled.authoringInputs.has(path), `missing authoring dependency ${path}`);
  for (const path of ["Tiles/unrelated.tkrtst", "Tiles/unrelated.tkrtle", sourceB, ".tkr-artwork-pixels/unrelated.png"]) ok(!compiled.authoringInputs.has(path), `unrelated declaration leaked into scope: ${path}`);
  equal(compiled.authoringInputs.size, checked.size);
  blocked = true;
  deepEqual(compiled.checkPublication(), { ok: false, message: "Unsaved authoring changes." });
  blocked = false;
  controller.abort();
  deepEqual(compiled.checkPublication(), { ok: false, message: "Scene build was cancelled." });
});

void test("late case-aliased managed raster inputs cannot be overwritten by generated outputs", async () => {
  const fixture = compilerFixture({ overlap: true });
  const host = createMemoryPlatformServices({ files: fixture.files });
  const compiled = await compileSceneProject({
    fs: host.fs, projectId: "memory-project", signal: new AbortController().signal, scenePath, checkInputState: null,
  });
  ok(!compiled.ok);
  if (compiled.ok) throw new Error("Expected generated target/source overlap to refuse.");
  ok(compiled.problems.some(({ path, message }) => path === "Tiles/out.tst" && /overwrite a build input/.test(message)), JSON.stringify(compiled.problems));
});
