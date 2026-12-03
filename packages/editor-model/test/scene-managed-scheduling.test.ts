import { deepEqual, equal, ok } from "node:assert/strict";
import { createHash } from "node:crypto";
import { crc32, deflateSync } from "node:zlib";
import { test } from "node:test";
import { expandTileToRgba, readTileset, utf8Encode } from "@tk-reawakened/core";
import type { ArtworkSource, NativeTile, NativeTileSample, Tileset } from "@tk-reawakened/native-data";
import type { FileSystemService } from "@tk-reawakened/platform-services";
import { createMemoryPlatformServices } from "@tk-reawakened/platform-services/testing";
import { buildSceneTerrain } from "../src/scene-terrain-build.ts";
import { compileSceneProject } from "../src/terrain-scene-project.ts";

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

function compilerFixture(options: { readonly overlap?: boolean } = {}) {
  const pixels = png({ w: 32, h: 32, rgba: rgbaFor([90, 40, 10, 255]) });
  const pngPath = options.overlap ? "Tiles/OUT.TST" : `.tkr-artwork-pixels/${digest(pixels)}.png`;
  const rasterPath = `.tkr-artwork-pixels/${digest(pixels)}.png`;
  const scene = {
    contract: "scene", version: "1.0.0-pre.2", projection: "2d", size: { width: 1, height: 1 },
    floors: [{ id: "ground", tiles: [[1, 1]] }], tilePalette: [{}, { tile: "Tiles/used.tkrtle" }, { tile: "Tiles/raster.tkrtle" }],
  };
  const usedTileset = tileset("Tiles/out.tst", ["Tiles/used.tkrtle", "Tiles/raster.tkrtle"], [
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
