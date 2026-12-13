import { deepEqual, equal, match, ok } from "node:assert/strict";
import { createHash } from "node:crypto";
import { crc32, deflateSync } from "node:zlib";
import { test, type TestContext } from "node:test";
import { BinaryReader, expandTileToRgba, newProjectMainFile, readBoard, readTileset, utf8Encode, writeMainFile } from "@tk-reawakened/core";
import type { ArtworkSource, NativeTileSample } from "@tk-reawakened/native-data";
import { platformError, platformOk, type FileSystemService, type ReadSignal } from "@tk-reawakened/platform-services";
import { createMemoryPlatformServices } from "@tk-reawakened/platform-services/testing";
import { buildTerrainSceneLaunch, createDocumentIdentity, createDocumentWorkspace, createSceneBuildOwnership, createSceneBuildOwnershipStorage, createWorkspaceSceneInputCheck, loadTerrainSceneProjectInventory, openArtworkSourceDocument, prepareGamePackage, prepareTerrainSceneProject, previewTerrainSceneProject, writePreparedTerrainSceneProject } from "../src/index.ts";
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
  const save = async (path = scenePath, authorizedPaths: readonly string[] = []) => {
    const prepared = await prepareTerrainSceneProject({ ...options, scenePath: path, ownership });
    ok(prepared.ok, prepared.ok ? "" : JSON.stringify(prepared.problems));
    const written = await writePreparedTerrainSceneProject(prepared, ownership, authorizedPaths);
    ok(written.ok, JSON.stringify(written));
    return prepared;
  };
  const launch = () => buildTerrainSceneLaunch({ ...options, main: "Main/demo.gam", projectFolder: "" });
  const pack = () => prepareGamePackage({ ...options, workspace, mainPath: "Main/demo.gam", version: "1", services: { ...host, packageExport: { sha256: async (bytes: Uint8Array) => platformOk(hash(bytes)), downloadFile: async () => { throw new Error("Preflight must not download a file."); } } } });
  return { host, workspace, controller, options, ownership, save, launch, pack };
}

void test("revised shared recipe and local override regenerate stable runner output", async (t) => {
  const f = fixture();
  const originalPng = f.files[f.atlasPngPath]!.slice();
  const sharedFrame = f.atlas.frames[0]!;
  const shared: ArtworkSource = {
    ...f.atlas,
    version: "1.0.0-pre.2",
    frames: [{
      ...sharedFrame,
      cels: [],
      recipe: {
        inputs: [{
          sample: { file: f.atlasPngPath, rect: [0, 0, 64, 32] },
          offset: [0, 0],
          transform: { flipX: false, quarterTurns: 0 },
          recolour: null,
        }],
      },
      overrides: [],
    }],
  };
  const variantFrame = f.blueSource.frames[0]!;
  const variant: ArtworkSource = {
    ...f.blueSource,
    version: "1.0.0-pre.2",
    frames: [{
      ...variantFrame,
      cels: [],
      recipe: {
        inputs: [{
          sample: { source: atlasPath, frame: "still", region: "left" },
          offset: [0, 0],
          transform: { flipX: false, quarterTurns: 0 },
          recolour: null,
        }],
      },
      overrides: [{
        rect: [0, 0, 32, 32],
        recolour: [{ from: [220, 30, 40], to: [180, 70, 190] }],
      }],
    }],
  };
  f.files[atlasPath] = json(shared);
  f.files[bluePath] = json(variant);
  const h = harness(t, f.files);
  const first = await h.save();
  const tileOutput = (outputs: readonly { path: string; bytes: Uint8Array }[]) => outputs.find(({ path }) => path === "Tiles/managed.tst")!;
  const boardOutput = (outputs: readonly { path: string; bytes: Uint8Array }[]) => outputs.find(({ path }) => path === "Boards/start.brd")!;
  const sample = (bytes: Uint8Array, slot: number) => {
    const decoded = readTileset(bytes);
    ok(decoded.ok);
    const tile = expandTileToRgba(decoded.value, slot);
    ok(tile.ok);
    return [...tile.value.subarray((16 * 32 + 16) * 4, (16 * 32 + 16) * 4 + 4)];
  };
  const decodeBoardSlots = (bytes: Uint8Array) => {
    const decoded = readBoard(new BinaryReader(bytes, "Boards/start.brd"));
    ok(decoded.ok);
    return decoded.value.lut.slice(1, 4);
  };
  const firstOutputs = first.built.outputs.map(({ path }) => path).sort();
  const firstTileset = tileOutput(first.built.outputs).bytes;
  const firstBoard = boardOutput(first.built.outputs).bytes;
  const stableSlots = decodeBoardSlots(firstBoard);
  deepEqual(stableSlots, ["managed.tst1", "managed.tst2", "managed.tst3"]);
  deepEqual(sample(firstTileset, 0), red);
  deepEqual(sample(firstTileset, 1), [180, 70, 190, 255]);
  deepEqual(sample(firstTileset, 2), green);

  const sharedOpened = await openArtworkSourceDocument(h.host.fs, createDocumentIdentity("memory-project", atlasPath));
  ok(sharedOpened.ok);
  const sharedRecipe = sharedOpened.document.getSnapshot().artwork.frames[0]!.recipe!;
  const revisedShared = sharedOpened.document.apply({
    type: "set-artwork-source-recipe",
    frameId: "still",
    recipe: {
      inputs: sharedRecipe.inputs.map((input) => ({
        ...input,
        recolour: [{ from: [220, 30, 40], to: [255, 255, 255] }],
      })),
    },
  });
  ok(revisedShared.ok);
  ok((await sharedOpened.document.save()).ok);
  const sharedReopened = await openArtworkSourceDocument(h.host.fs, createDocumentIdentity("memory-project", atlasPath));
  ok(sharedReopened.ok);
  const reopenedSharedInput = sharedReopened.document.getSnapshot().artwork.frames[0]?.recipe?.inputs[0];
  ok(reopenedSharedInput !== undefined && "recolour" in reopenedSharedInput);
  deepEqual(reopenedSharedInput.recolour, [{ from: [220, 30, 40], to: [255, 255, 255] }]);

  const variantOpened = await openArtworkSourceDocument(h.host.fs, createDocumentIdentity("memory-project", bluePath));
  ok(variantOpened.ok);
  const override = variantOpened.document.apply({
    type: "set-artwork-source-overrides",
    frameId: "still",
    overrides: [{ rect: [0, 0, 32, 32], recolour: [{ from: [255, 255, 255], to: [255, 0, 255] }] }],
  });
  ok(override.ok);
  ok((await variantOpened.document.save()).ok);
  const variantReopened = await openArtworkSourceDocument(h.host.fs, createDocumentIdentity("memory-project", bluePath));
  ok(variantReopened.ok);
  const reopenedOverride = variantReopened.document.getSnapshot().artwork.frames[0]?.overrides[0];
  ok(reopenedOverride !== undefined && "recolour" in reopenedOverride);
  deepEqual(reopenedOverride.recolour, [{ from: [255, 255, 255], to: [255, 0, 255] }]);

  const rebuilt = await h.save(scenePath, ["Boards/start.brd", "Tiles/managed.tst"]);
  const rebuiltTileset = tileOutput(rebuilt.built.outputs).bytes;
  deepEqual(rebuilt.built.outputs.map(({ path }) => path).sort(), firstOutputs);
  deepEqual(boardOutput(rebuilt.built.outputs).bytes, firstBoard, "source revisions keep the compiled board and authored slot identities stable");
  deepEqual(decodeBoardSlots(boardOutput(rebuilt.built.outputs).bytes), stableSlots);
  deepEqual(sample(rebuiltTileset, 0), [255, 255, 255, 255], "revised shared source output changes at its stable slot");
  deepEqual(sample(rebuiltTileset, 1), [255, 0, 255, 255], "reopened variant override applies to the revised shared recipe output");
  deepEqual(sample(rebuiltTileset, 2), green, "unrelated source region remains unchanged");
  deepEqual(h.host.bytesOf("Tiles/managed.tst"), rebuiltTileset);
  deepEqual(h.host.bytesOf("Boards/start.brd"), boardOutput(rebuilt.built.outputs).bytes);
  deepEqual(h.host.bytesOf(f.atlasPngPath), originalPng, "regeneration leaves the authored raster source untouched");
  ok((await h.launch()).ok, "the runner accepts the regenerated scene outputs");
});

void test("pre.2 shared recipe and local override reach exact managed scene output", async (t) => {
  const f = fixture();
  const originalAtlas = f.files[atlasPath]!.slice();
  const originalPng = f.files[f.atlasPngPath]!.slice();
  const recipeVariant: ArtworkSource = {
    ...f.blueSource,
    version: "1.0.0-pre.2",
    frames: [{
      ...f.blueSource.frames[0]!,
      cels: [],
      recipe: {
        inputs: [{
          sample: { source: atlasPath, frame: "still", region: "left" },
          offset: [0, 0],
          transform: { flipX: false, quarterTurns: 0 },
          recolour: [{ from: [220, 30, 40], to: [40, 60, 220] }],
        }],
      },
      overrides: [{
        rect: [0, 0, 32, 32],
        recolour: [{ from: [40, 60, 220], to: [180, 70, 190] }],
      }],
    }],
  };
  f.files[bluePath] = json(recipeVariant);
  const h = harness(t, f.files);
  const prepared = await h.save();
  const output = prepared.built.outputs.find(({ path }) => path === "Tiles/managed.tst");
  ok(output !== undefined);
  const decoded = readTileset(output.bytes);
  ok(decoded.ok);
  const sample = (slot: number) => {
    const tile = expandTileToRgba(decoded.value, slot);
    ok(tile.ok);
    return [...tile.value.subarray((16 * 32 + 16) * 4, (16 * 32 + 16) * 4 + 4)];
  };
  deepEqual(sample(0), red);
  deepEqual(sample(1), [180, 70, 190, 255]);
  deepEqual(sample(2), green);
  deepEqual(h.host.bytesOf(atlasPath), originalAtlas);
  deepEqual(h.host.bytesOf(f.atlasPngPath), originalPng);
  deepEqual(h.host.bytesOf(bluePath), json(recipeVariant));
});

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

void test("managed inventory and compilation preserve prototype-backed filesystem providers", async (t) => {
  const f = fixture();
  const h = harness(t, f.files);
  class ProjectProvider {
    readonly #fs = h.host.fs;
    list(path: string) { return this.#fs.list(path); }
    read(path: string) { return this.#fs.read(path); }
    listProject(projectId: string, path: string) { return this.#fs.listProject(projectId, path); }
    readProjectBounded(projectId: string, path: string, limit: number, signal: ReadSignal) {
      return this.#fs.readProjectBounded(projectId, path, limit, signal);
    }
  }
  const options = { ...h.options, fs: new ProjectProvider() };
  const listed = await loadTerrainSceneProjectInventory(options);
  ok(listed.ok, listed.ok ? "" : JSON.stringify(listed.problems));
  deepEqual(new Set(listed.tiles), new Set(f.tilePaths));
  const built = await compileSceneProject(options);
  ok(built.ok, built.ok ? "" : JSON.stringify(built.problems));
  const decoded = readTileset(built.built.outputs.find(({ path }) => path === "Tiles/managed.tst")!.bytes);
  ok(decoded.ok);
  deepEqual(decoded.value.tiles.map((_, index) => {
    const tile = expandTileToRgba(decoded.value, index);
    ok(tile.ok);
    return [...tile.value.subarray(0, 4)];
  }), [red, blue, green, [0, 1, 2, 0]]);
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
  await h.save(scenePath, ["Boards/start.brd", "Tiles/managed.tst"]);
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

void test("managed discovery precedes ordinary raster inventory across reversed producer dependencies", async () => {
  const f = fixture();
  const sharedPng = "Bitmap/shared.png";
  f.files[sharedPng] = f.files[f.atlasPngPath]!;
  const atlasFrame = f.atlas.frames[0]!;
  f.files[atlasPath] = json({ ...f.atlas, frames: [{ ...atlasFrame, cels: [], recipe: { inputs: [{ sample: { file: sharedPng, rect: [0, 0, 64, 32] }, offset: [0, 0] }] } }] });
  const ordinaryTile = "Tiles/ordinary.tkrtle";
  f.files[ordinaryTile] = json(f.tile({ file: sharedPng, rect: [0, 0, 32, 32] }));
  delete f.files["Tiles/managed.tkrtst"];
  f.files["Tiles/a-first.tkrtst"] = json({ ...f.tileset, tiles: [{ tile: f.tilePaths[1] }, { tile: ordinaryTile }], outputBinding: { ...f.tileset.outputBinding, target: "Tiles/first.tst", slots: [{ slot: 1, tile: f.tilePaths[1] }, { slot: 2, tile: ordinaryTile }] } });
  f.files["Tiles/z-second.tkrtst"] = json({ ...f.tileset, tiles: [{ tile: f.tilePaths[0] }, { tile: f.tilePaths[2] }], outputBinding: { ...f.tileset.outputBinding, target: "Tiles/second.tst", slots: [{ slot: 1, tile: f.tilePaths[0] }, { slot: 2, tile: f.tilePaths[2] }] } });
  const packPath = "Packs/shared.tkrpack";
  f.files[packPath] = json({
    contract: "asset-pack", version: "1.0.0-pre.1", name: "Shared", projection: "2d", grid: { tileWidth: 32, tileHeight: 32 },
    sources: [{ id: "shared", file: sharedPng, transparent: { mode: "alpha" } }],
    assets: [{ id: "thing", name: "Thing", kind: "prop", anchor: { x: 0, y: 0, snap: "top-left" }, visuals: [{ source: "shared", rect: [0, 0, 32, 32] }] }],
  });
  const originalPng = f.files[sharedPng]!;
  const rgba = new Uint8Array(64 * 32 * 4);
  for (let index = 0; index < rgba.length; index++) rgba[index] = (index * 31 + 7) & 255;
  const replacement = rgbaPng({ w: 64, h: 32, rgba });
  ok(replacement.byteLength > originalPng.byteLength);
  f.files[scenePath] = json({
    ...f.scene,
    tilePalette: [...f.scene.tilePalette, { tile: ordinaryTile }],
    placedPacks: [{ instanceId: "thing-1", pack: packPath, asset: "thing", floor: "ground", x: 0, y: 0 }],
  });
  const host = createMemoryPlatformServices({ files: f.files });
  let unboundedSharedReads = 0;
  const bounds: number[] = [];
  let boundedRejections = 0;
  const fs: FileSystemService = {
    ...host.fs,
    read: async (path) => {
      if (path === sharedPng) unboundedSharedReads++;
      const result = await host.fs.read(path);
      if (path === packPath) ok((await host.fs.write(sharedPng, replacement)).ok);
      return result;
    },
    readProjectBounded: async (project, path, limit, signal) => {
      if (path === sharedPng) bounds.push(limit);
      const result = await host.fs.readProjectBounded(project, path, limit, signal);
      if (path === sharedPng && !result.ok) boundedRejections++;
      return result;
    },
  };
  const result = await loadTerrainSceneProjectInventory({ fs, projectId: "memory-project", signal: new AbortController().signal, checkInputState: null, scenePath });
  ok(result.ok, result.ok ? "" : JSON.stringify(result.problems));
  equal(bounds.at(-1), originalPng.byteLength, "pack revision reads remain bounded by the first discovery fingerprint");
  equal(boundedRejections, 1, "the valid larger replacement is rejected during pack source revision inventory");
  equal(unboundedSharedReads, 0, "the first ordinary producer and the pack both use the managed bound");
});

void test("managed crop rechecks the first fingerprint before decoding a valid larger replacement", async (t) => {
  const f = fixture();
  const originalPng = f.files[f.atlasPngPath]!;
  const sharedPng = "Bitmap/shared.png";
  f.files[sharedPng] = originalPng;
  const atlasFrame = f.atlas.frames[0]!;
  f.files[atlasPath] = json({ ...f.atlas, frames: [{ ...atlasFrame, cels: [], recipe: { inputs: [{ sample: { file: sharedPng, rect: [0, 0, 64, 32] }, offset: [0, 0] }] } }] });
  const rgba = new Uint8Array(64 * 32 * 4);
  for (let index = 0; index < rgba.length; index++) rgba[index] = (index * 73 + 19) & 255;
  const replacement = rgbaPng({ w: 64, h: 32, rgba });
  ok(replacement.byteLength > originalPng.byteLength);
  const packPath = "Packs/shared.tkrpack";
  f.files[packPath] = json({
    contract: "asset-pack", version: "1.0.0-pre.1", name: "Shared", projection: "2d", grid: { tileWidth: 32, tileHeight: 32 },
    sources: [{ id: "shared", file: sharedPng, transparent: { mode: "alpha" } }],
    assets: [{ id: "thing", name: "Thing", kind: "prop", anchor: { x: 0, y: 0, snap: "top-left" }, visuals: [{ source: "shared", rect: [0, 0, 32, 32] }] }],
  });
  f.files[scenePath] = json({ ...f.scene, placedPacks: [{ instanceId: "thing-1", pack: packPath, asset: "thing", floor: "ground", x: 0, y: 0 }] });
  const h = harness(t, f.files);
  const bounds: number[] = [];
  let replaced = false;
  let unboundedRasterReads = 0;
  const fs: FileSystemService = {
    ...h.host.fs,
    read: async (path) => {
      if (path === sharedPng) unboundedRasterReads++;
      return h.host.fs.read(path);
    },
    readProjectBounded: async (project, path, limit, signal) => {
      if (path === sharedPng) bounds.push(limit);
      const result = await h.host.fs.readProjectBounded(project, path, limit, signal);
      if (path === sharedPng && !replaced) {
        replaced = true;
        ok((await h.host.fs.write(path, replacement)).ok);
      }
      return result;
    },
  };
  const result = await compileSceneProject({ ...h.options, fs });
  ok(!result.ok);
  match(JSON.stringify(result.problems), /changed|limit|bound/i);
  equal(replaced, true);
  equal(bounds.length, 2, "after discovery there is one bounded crop attempt and no retry");
  equal(bounds[1], originalPng.byteLength, "the crop uses the first exact byte bound");
  equal(unboundedRasterReads, 0, "the crop cannot fall through to generic raster reads");
});

void test("required discovery stops before earlier raster inventory and unrelated failure stays outside a pack build", async (t) => {
  const f = fixture();
  const ordinaryTile = "Tiles/ordinary.tkrtle";
  const ordinaryPng = "Art/ordinary.png";
  f.files["Bitmap/shared.png"] = f.files[f.atlasPngPath]!;
  f.files[ordinaryPng] = f.files[f.bluePngPath]!;
  f.files[ordinaryTile] = json(f.tile({ file: ordinaryPng, rect: [0, 0, 32, 32] }));
  f.files["Tiles/a-ordinary.tkrtst"] = json({ ...f.tileset, tiles: [{ tile: ordinaryTile }], outputBinding: { ...f.tileset.outputBinding, target: "Tiles/ordinary.tst", slots: [{ slot: 1, tile: ordinaryTile }] } });
  f.files[bluePath] = utf8Encode("{ invalid artwork");
  const packPath = "Packs/placed.tkrpack";
  f.files[packPath] = json({
    contract: "asset-pack", version: "1.0.0-pre.1", name: "Placed", projection: "2d", grid: { tileWidth: 32, tileHeight: 32 },
    sources: [{ id: "shared", file: "Bitmap/shared.png", transparent: { mode: "alpha" } }],
    assets: [{ id: "thing", name: "Thing", kind: "prop", anchor: { x: 0, y: 0, snap: "top-left" }, visuals: [{ source: "shared", rect: [0, 0, 32, 32] }] }],
  });
  f.files[scenePath] = json({
    ...f.scene,
    tilePalette: [...f.scene.tilePalette, { tile: ordinaryTile }],
    placedPacks: [{ instanceId: "thing-1", pack: packPath, asset: "thing", floor: "ground", x: 0, y: 0 }],
  });
  const h = harness(t, f.files);
  let inventoryRasterReads = 0;
  const inventoryFs: FileSystemService = {
    ...h.host.fs,
    read: async (path) => { if (path === ordinaryPng) inventoryRasterReads++; return h.host.fs.read(path); },
  };
  const inventory = await loadTerrainSceneProjectInventory({ ...h.options, fs: inventoryFs });
  ok(!inventory.ok);
  ok(inventory.problems.some(({ path }) => path === bluePath), JSON.stringify(inventory.problems));
  equal(inventoryRasterReads, 0, "required discovery returns before any ordinary raster revision read");

  let requiredAttempts = 0;
  let packReads = 0;
  const requiredFs: FileSystemService = {
    ...h.host.fs,
    read: async (path) => { if (path === packPath) packReads++; return h.host.fs.read(path); },
    readProjectBounded: async (project, path, limit, signal) => {
      if (path === bluePath) requiredAttempts++;
      return h.host.fs.readProjectBounded(project, path, limit, signal);
    },
  };
  const required = await compileSceneProject({ ...h.options, fs: requiredFs });
  ok(!required.ok);
  equal(requiredAttempts, 1, "the required failing source is never retried");
  equal(packReads, 0, "required discovery failure stops before pack loading");

  const unrelated = fixture();
  unrelated.files[bluePath] = utf8Encode("{ unrelated broken artwork");
  unrelated.files["Tiles/managed.tkrtst"] = json({
    ...unrelated.tileset,
    tiles: [{ tile: unrelated.tilePaths[0] }, { tile: unrelated.tilePaths[2] }],
    outputBinding: { ...unrelated.tileset.outputBinding, slots: [{ slot: 1, tile: unrelated.tilePaths[0] }, { slot: 2, tile: unrelated.tilePaths[2] }] },
  });
  unrelated.files["Tiles/z-unused.tkrtst"] = json({
    ...unrelated.tileset,
    tiles: [{ tile: unrelated.tilePaths[1] }],
    outputBinding: { ...unrelated.tileset.outputBinding, target: "Tiles/unused.tst", slots: [{ slot: 1, tile: unrelated.tilePaths[1] }] },
  });
  unrelated.files["Bitmap/shared.png"] = unrelated.files[unrelated.atlasPngPath]!;
  unrelated.files[packPath] = f.files[packPath]!;
  unrelated.files[scenePath] = json({
    ...unrelated.scene,
    tilePalette: [{}, { tile: unrelated.tilePaths[0] }, { tile: unrelated.tilePaths[2] }],
    floors: [{ id: "ground", tiles: [[1, 1], [1, 2], [1, 0]] }],
    placedPacks: [{ instanceId: "thing-1", pack: packPath, asset: "thing", floor: "ground", x: 0, y: 0 }],
  });
  const unrelatedHost = createMemoryPlatformServices({ files: unrelated.files });
  let unrelatedPackReads = 0;
  const unrelatedFs: FileSystemService = {
    ...unrelatedHost.fs,
    read: async (path) => { if (path === packPath) unrelatedPackReads++; return unrelatedHost.fs.read(path); },
  };
  const unrelatedHarness = harness(t, unrelated.files);
  const accepted = await compileSceneProject({ ...unrelatedHarness.options, fs: unrelatedFs });
  ok(accepted.ok, accepted.ok ? "" : JSON.stringify(accepted.problems));
  ok(unrelatedPackReads > 0, "the positive case exercised the pack-enabled discovery path");
  equal(accepted.inputs.has(bluePath), false);
  equal(accepted.authoringInputs.has(bluePath), false);
});

for (const missing of ["frame", "region"] as const) {
  void test(`required missing ${missing} stops discovery while an unused tuple in the same source stays nonblocking`, async () => {
    const f = fixture();
    const sample = { source: bluePath, frame: missing === "frame" ? "missing" : "still", region: missing === "region" ? "missing" : "crop" };
    f.files[f.tilePaths[1]!] = json(f.tile(sample));
    const ordinaryTile = "Tiles/ordinary.tkrtle";
    const ordinaryPng = "Art/ordinary.png";
    f.files[ordinaryPng] = f.files[f.bluePngPath]!;
    f.files[ordinaryTile] = json(f.tile({ file: ordinaryPng, rect: [0, 0, 32, 32] }));
    f.files["Tiles/a-ordinary.tkrtst"] = json({ ...f.tileset, tiles: [{ tile: ordinaryTile }], outputBinding: { ...f.tileset.outputBinding, target: "Tiles/ordinary.tst", slots: [{ slot: 1, tile: ordinaryTile }] } });
    const laterSource = "Art/Z-later.tkrart";
    const laterTile = "Tiles/later.tkrtle";
    f.files[laterSource] = json(f.blueSource);
    f.files[laterTile] = json(f.tile({ source: laterSource, frame: "still", region: "crop" }));
    f.files["Tiles/managed.tkrtst"] = json({
      ...f.tileset, tiles: [...f.tileset.tiles, { tile: laterTile }],
      outputBinding: { ...f.tileset.outputBinding, slots: [...f.tileset.outputBinding.slots, { slot: 5, tile: laterTile }] },
    });
    f.files[scenePath] = json({ ...f.scene, tilePalette: [...f.scene.tilePalette, { tile: ordinaryTile }] });
    const host = createMemoryPlatformServices({ files: f.files });
    let ordinaryReads = 0;
    let laterReads = 0;
    const fs: FileSystemService = {
      ...host.fs,
      read: async (path) => { if (path === ordinaryPng) ordinaryReads++; return host.fs.read(path); },
      readProjectBounded: async (project, path, limit, signal) => {
        if (path === laterSource) laterReads++;
        return host.fs.readProjectBounded(project, path, limit, signal);
      },
    };
    const options = { fs, projectId: "memory-project", signal: new AbortController().signal, checkInputState: null, scenePath };
    const refused = await loadTerrainSceneProjectInventory(options);
    ok(!refused.ok);
    equal(refused.problems[0]?.path, bluePath);
    match(refused.problems[0]!.message, /missing/);
    equal(laterReads, 0, "a missing required tuple stops later managed preparation");
    equal(ordinaryReads, 0, "ordinary raster revision reads cannot precede the required refusal");

    ok((await host.fs.write(f.tilePaths[1]!, json(f.tile({ source: bluePath, frame: "still", region: "crop" })))).ok);
    const unusedTile = "Tiles/unused.tkrtle";
    ok((await host.fs.write(unusedTile, json(f.tile(sample)))).ok);
    ok((await host.fs.write("Tiles/unused.tkrtst", json({
      ...f.tileset, tiles: [{ tile: unusedTile }],
      outputBinding: { ...f.tileset.outputBinding, target: "Tiles/unused.tst", slots: [{ slot: 1, tile: unusedTile }] },
    }))).ok);
    const accepted = await loadTerrainSceneProjectInventory(options);
    ok(accepted.ok, accepted.ok ? "" : JSON.stringify(accepted.problems));
    equal(ordinaryReads, 1, "a valid required tuple permits the real ordinary raster read");
  });
}

for (const failure of ["persistent", "transient"] as const) {
  void test(`required roots precede unused transitive roots and never retry a ${failure} read failure`, async (t) => {
    const f = fixture();
    const unusedSource = "Art/0-unused.tkrart";
    const frame = f.blueSource.frames[0]!;
    f.files[unusedSource] = json({
      ...f.blueSource,
      frames: [{ ...frame, cels: [], recipe: { inputs: [{ sample: { source: bluePath, frame: "still", region: "crop" }, offset: [0, 0] }] } }],
    });
    const unusedTile = "Tiles/unused.tkrtle";
    f.files[unusedTile] = json(f.tile({ source: unusedSource, frame: "still", region: "crop" }));
    f.files["Tiles/unused.tkrtst"] = json({
      ...f.tileset, tiles: [{ tile: unusedTile }],
      outputBinding: { ...f.tileset.outputBinding, target: "Tiles/unused.tst", slots: [{ slot: 1, tile: unusedTile }] },
    });
    const packPath = "Packs/placed.tkrpack";
    f.files["Bitmap/pack.png"] = f.files[f.bluePngPath]!;
    f.files[packPath] = json({
      contract: "asset-pack", version: "1.0.0-pre.1", name: "Placed", projection: "2d", grid: { tileWidth: 32, tileHeight: 32 },
      sources: [{ id: "paint", file: "Bitmap/pack.png", transparent: { mode: "alpha" } }],
      assets: [{ id: "thing", name: "Thing", kind: "prop", anchor: { x: 0, y: 0, snap: "top-left" }, visuals: [{ source: "paint", rect: [0, 0, 32, 32] }] }],
    });
    f.files[scenePath] = json({ ...f.scene, placedPacks: [{ instanceId: "thing-1", pack: packPath, asset: "thing", floor: "ground", x: 0, y: 0 }] });
    const h = harness(t, f.files);
    let requiredReads = 0;
    let unusedReads = 0;
    let packReads = 0;
    const fs: FileSystemService = {
      ...h.host.fs,
      read: async (path) => { if (path === packPath) packReads++; return h.host.fs.read(path); },
      readProjectBounded: async (project, path, limit, signal) => {
        if (path === unusedSource) unusedReads++;
        if (path === bluePath) {
          requiredReads++;
          if (failure === "persistent" || requiredReads === 1) return platformError("unavailable", "Required Blue artwork read failed.");
        }
        return h.host.fs.readProjectBounded(project, path, limit, signal);
      },
    };
    const refused = await compileSceneProject({ ...h.options, fs });
    ok(!refused.ok);
    equal(refused.problems[0]?.path, bluePath);
    match(refused.problems[0]!.message, /Required Blue artwork read failed/);
    equal(requiredReads, 1, "the failed required root is never retried through an unused root");
    equal(unusedReads, 0, "required roots are settled before optional transitive roots");
    equal(packReads, 0, "the failed required root stops pack loading");
  });
}

for (const scope of ["required", "optional"] as const) {
  for (const failure of ["same-length change", "read failure"] as const) {
    void test(`unused transitive roots preserve ${scope} input invalidation after a ${failure}`, async () => {
      const f = fixture();
      const optionalSource = "Art/C-optional.tkrart";
      const outerSource = "Art/Z-unused.tkrart";
      const changedSource = scope === "required" ? bluePath : optionalSource;
      const frame = f.blueSource.frames[0]!;
      f.files[optionalSource] = json(f.blueSource);
      f.files[outerSource] = json({
        ...f.blueSource,
        frames: [{ ...frame, cels: [], recipe: { inputs: [{ sample: { source: changedSource, frame: "still", region: "crop" }, offset: [0, 0] }] } }],
      });
      for (const [index, source] of [optionalSource, outerSource].entries()) {
        const tile = `Tiles/unused-${index}.tkrtle`;
        f.files[tile] = json(f.tile({ source, frame: "still", region: "crop" }));
        f.files[`Tiles/unused-${index}.tkrtst`] = json({
          ...f.tileset, tiles: [{ tile }],
          outputBinding: { ...f.tileset.outputBinding, target: `Tiles/unused-${index}.tst`, slots: [{ slot: 1, tile }] },
        });
      }
      const changed = json({ ...f.blueSource, frames: [{ ...frame, name: "Other" }] });
      equal(changed.byteLength, f.files[changedSource]!.byteLength);
      const host = createMemoryPlatformServices({ files: f.files });
      let invalidate = false;
      const bounds: number[] = [];
      const fs: FileSystemService = {
        ...host.fs,
        readProjectBounded: async (project, path, limit, signal) => {
          if (path === outerSource) {
            invalidate = true;
            if (failure === "same-length change") ok((await host.fs.write(changedSource, changed)).ok);
          }
          if (path === changedSource) {
            bounds.push(limit);
            if (invalidate && failure === "read failure") return platformError("unavailable", "Previously validated artwork is unavailable.");
          }
          return host.fs.readProjectBounded(project, path, limit, signal);
        },
      };
      const result = await loadTerrainSceneProjectInventory({ fs, projectId: "memory-project", signal: new AbortController().signal, checkInputState: null, scenePath });
      equal(invalidate, true);
      equal(bounds.length, 2, "the unused root really revalidates the previously prepared input");
      equal(bounds[1], f.files[changedSource]!.byteLength);
      if (scope === "required") {
        ok(!result.ok);
        equal(result.problems[0]?.path, changedSource);
        match(result.problems[0]!.message, failure === "same-length change" ? /changed while preparing managed artwork/ : /Previously validated artwork is unavailable/);
      } else {
        ok(result.ok, result.ok ? "" : JSON.stringify(result.problems));
        ok(result.tiles.includes(f.tilePaths[1]!));
        deepEqual(host.bytesOf(bluePath), f.files[bluePath]);
      }
    });
  }
}

for (const operation of ["inventory", "compile"] as const) {
  void test(`optional closure YAML exhaustion does not invalidate required artwork during ${operation}`, async () => {
    const f = fixture();
    const unusedSource = "Art/Z-unused.tkrart";
    const frame = f.blueSource.frames[0]!;
    const source = {
      ...f.blueSource,
      frames: [{ ...frame, name: "", cels: [], recipe: { inputs: [{ sample: { source: bluePath, frame: "still", region: "crop" }, offset: [0, 0] }] } }],
    };
    const remaining = f.files[bluePath]!.byteLength - 1;
    source.frames[0]!.name = "x".repeat(4 * 1024 * 1024 - remaining - json(source).byteLength);
    f.files[unusedSource] = json(source);
    equal(f.files[unusedSource]!.byteLength, 4 * 1024 * 1024 - remaining);
    const tile = "Tiles/unused.tkrtle";
    f.files[tile] = json(f.tile({ source: unusedSource, frame: "still", region: "crop" }));
    f.files["Tiles/unused.tkrtst"] = json({
      ...f.tileset, tiles: [{ tile }],
      outputBinding: { ...f.tileset.outputBinding, target: "Tiles/unused.tst", slots: [{ slot: 1, tile }] },
    });
    const pack = "Packs/placed.tkrpack";
    f.files["Bitmap/pack.png"] = f.files[f.bluePngPath]!;
    f.files[pack] = json({
      contract: "asset-pack", version: "1.0.0-pre.1", name: "Placed", projection: "2d", grid: { tileWidth: 32, tileHeight: 32 },
      sources: [{ id: "paint", file: "Bitmap/pack.png", transparent: { mode: "alpha" } }],
      assets: [{ id: "thing", name: "Thing", kind: "prop", anchor: { x: 0, y: 0, snap: "top-left" }, visuals: [{ source: "paint", rect: [0, 0, 32, 32] }] }],
    });
    f.files[scenePath] = json({ ...f.scene, placedPacks: [{ instanceId: "thing-1", pack, asset: "thing", floor: "ground", x: 0, y: 0 }] });
    const host = createMemoryPlatformServices({ files: f.files });
    const blueBounds: number[] = [];
    let unusedReads = 0;
    const fs: FileSystemService = {
      ...host.fs,
      readProjectBounded: async (project, path, limit, signal) => {
        if (path === bluePath) blueBounds.push(limit);
        if (path === unusedSource) unusedReads++;
        return host.fs.readProjectBounded(project, path, limit, signal);
      },
    };
    const options = { fs, projectId: "memory-project", signal: new AbortController().signal, checkInputState: null, scenePath };
    if (operation === "inventory") {
      const result = await loadTerrainSceneProjectInventory(options);
      ok(result.ok, result.ok ? "" : JSON.stringify(result.problems));
      ok(result.tiles.includes(f.tilePaths[1]!));
    } else {
      const result = await compileSceneProject(options);
      ok(result.ok, result.ok ? "" : JSON.stringify(result.problems));
      const output = result.built.outputs.find(({ path }) => path === "Tiles/managed.tst")!;
      const tileset = readTileset(output.bytes); ok(tileset.ok);
      const pixels = expandTileToRgba(tileset.value, 1); ok(pixels.ok);
      deepEqual([...pixels.value.subarray(0, 4)], blue);
    }
    equal(unusedReads, 1, "the optional closure is actually prepared");
    equal(blueBounds.length, operation === "inventory" ? 1 : 2, "the optional closure performs no impossible dependency read");
  });
}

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
