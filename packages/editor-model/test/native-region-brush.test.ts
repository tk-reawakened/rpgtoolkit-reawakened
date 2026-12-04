import { createHash } from "node:crypto";
import { deepEqual, equal, match, ok } from "node:assert/strict";
import { deflateSync } from "node:zlib";
import { test } from "node:test";
import { newProjectMainFile, utf8Encode, writeMainFile } from "@tk-reawakened/core";
import { readTile, readTileset } from "@tk-reawakened/native-data";
import type { ReadSignal } from "@tk-reawakened/platform-services";
import { createMemoryPlatformServices } from "@tk-reawakened/platform-services/testing";
import { compileSceneProject, loadTerrainSceneProjectInventory, terrainSceneAssets } from "../src/terrain-scene-project.ts";
import { prepareNativeRegionBrush } from "../src/native-region-brush.ts";
import { applyNativeRegionBrushStamp } from "../src/terrain-scene-document.ts";

const projectId = "brush-project";
const game = "Game/Demo";
const digest = (bytes: Uint8Array): string => createHash("sha256").update(bytes).digest("hex");
function png(width: number, height: number, rgba: Uint8Array): Uint8Array {
  const crc32 = (bytes: Uint8Array): number => {
    let crc = 0xffffffff;
    for (const byte of bytes) {
      crc ^= byte;
      for (let bit = 0; bit < 8; bit++) crc = (crc & 1) === 1 ? (crc >>> 1) ^ 0xedb88320 : crc >>> 1;
    }
    return (crc ^ 0xffffffff) >>> 0;
  };
  const chunk = (type: string, data: Uint8Array): Uint8Array => {
    const value = Buffer.alloc(data.length + 12);
    value.writeUInt32BE(data.length, 0); value.write(type, 4, 4, "ascii"); value.set(data, 8); value.writeUInt32BE(crc32(value.subarray(4, -4)), value.length - 4);
    return value;
  };
  const header = Buffer.alloc(13); header.writeUInt32BE(width, 0); header.writeUInt32BE(height, 4); header[8] = 8; header[9] = 6;
  const rows = Buffer.alloc((width * 4 + 1) * height);
  for (let y = 0; y < height; y++) rows.set(rgba.subarray(y * width * 4, (y + 1) * width * 4), y * (width * 4 + 1) + 1);
  return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk("IHDR", header), chunk("IDAT", deflateSync(rows)), chunk("IEND", new Uint8Array())]);
}
function fixture(gameFolder = game, tilesFolder = "Tiles") {
  const root = gameFolder === "" ? "" : `${gameFolder}/`;
  const artworkPath = `${root}Art/sheet.tkrart`;
  const brushPath = `${root}${tilesFolder}/brush.tkrtst`;
  const pixels = new Uint8Array(96 * 32 * 4);
  for (let y = 0; y < 32; y++) for (let x = 0; x < 96; x++) pixels.set([x < 32 ? 200 : x < 64 ? 99 : 20, 40, 60, x >= 64 ? 0 : 255], (y * 96 + x) * 4);
  const image = png(96, 32, pixels);
  const imagePath = `.tkr-artwork-pixels/${digest(image)}.png`;
  const source = {
    contract: "artwork-source", version: "1.0.0-pre.1", canvas: [96, 32],
    layers: [{ id: "ink", name: "Ink", visible: true, opacity: 255 }],
    regions: [{ id: "left", name: "Left" }, { id: "right", name: "Right" }],
    frames: [{ id: "still", name: "Still", durationMs: 100, cels: [{ layer: "ink", png: imagePath, offset: [0, 0] }], regions: [{ region: "left", rect: [0, 0, 32, 32] }, { region: "right", rect: [64, 0, 32, 32] }], recipe: null, overrides: [] }],
    retired: { layers: [], frames: [], regions: [] },
  };
  const tiles = [`${root}${tilesFolder}/right.tkrtle`, `${root}${tilesFolder}/left.tkrtle`];
  const tileset = {
    contract: "tileset", version: "1.0.0-pre.2", name: "Brush", expects: { projection: "2d", cellSize: [32, 32] },
    tiles: tiles.map((tile) => ({ tile })), outputBinding: { target: "Tiles/brush.tst", detail: 1, slots: [{ slot: 1, tile: tiles[0] }, { slot: 2, tile: tiles[1] }] },
  };
  const files: Record<string, Uint8Array> = {
    [brushPath]: utf8Encode(JSON.stringify(tileset)),
    [artworkPath]: utf8Encode(JSON.stringify(source)),
    [imagePath]: image,
  };
  for (const [path, region] of [[tiles[0]!, "right"], [tiles[1]!, "left"]] as const) files[path] = utf8Encode(JSON.stringify({
    contract: "tile", version: "1.0.0-pre.1", name: region, projection: "2d", role: "floor",
    visual: { transparent: { mode: "alpha" }, sample: { source: artworkPath, frame: "still", region } },
  }));
  const signal: ReadSignal = { aborted: false, addEventListener() {}, removeEventListener() {} };
  const fs = {
    listProject: async (_project: string, folder: string) => {
      const folderPrefix = folder === "" ? "" : `${folder}/`;
      const children = new Map<string, "file" | "directory">();
      for (const path of Object.keys(files)) if (path.startsWith(folderPrefix)) {
        const rest = path.slice(folderPrefix.length);
        const slash = rest.indexOf("/");
        const name = slash < 0 ? rest : rest.slice(0, slash);
        children.set(name, slash < 0 ? "file" : "directory");
      }
      return { ok: true as const, value: [...children].map(([name, kind]) => ({ name, kind })) };
    },
    readProjectBounded: async (_project: string, path: string, limit: number, readSignal: ReadSignal) => {
      if (readSignal.aborted) return { ok: false as const, error: { code: "io-error" as const, message: "cancelled" } };
      const bytes = files[path];
      if (bytes === undefined) return { ok: false as const, error: { code: "not-found" as const, message: path } };
      if (bytes.byteLength > limit) return { ok: false as const, error: { code: "io-error" as const, message: "bounded read overflow" } };
      return { ok: true as const, value: bytes };
    },
  };
  return { files, tiles, fs, signal, tileset, gameFolder, artworkPath, brushPath };
}

test("native brush positions follow saved region geometry and transparent holes remain absent", async () => {
  const f = fixture();
  const result = await prepareNativeRegionBrush({ projectId, projectFolder: f.gameFolder, tilesetPath: f.brushPath, fs: f.fs, signal: f.signal, checkInputState: null });
  if (!result.ok) throw new Error(`expected brush preparation success: ${result.message}`);
  deepEqual(result.brush.cells, [
    { x: 2, y: 0, tilePath: f.tiles[0] },
    { x: 0, y: 0, tilePath: f.tiles[1] },
  ]);
  equal(result.brush.width, 3);
  equal(result.brush.height, 1);
  equal(result.brush.picture.w, 96);
  const scene = `contract: scene
version: 1.0.0-pre.2
name: Brush target
projection: 2d
size: {width: 3, height: 1}
floors: [{id: ground}]
terrainRegions: []
`;
  const stamp = applyNativeRegionBrushStamp(scene, {
    type: "stamp-native-region-brush",
    floor: "ground",
    x: 0,
    y: 0,
    width: result.brush.width,
    height: result.brush.height,
    cells: result.brush.cells,
  });
  ok(stamp.ok, "a prepared brush uses cell dimensions at the scene command boundary");
  equal(result.brush.picture.rgba[(10 * 96 + 40) * 4 + 3], 0, "a geometric gap is transparent in the brush picture");
  ok(result.brush.cells.some(({ x, y, tilePath }) => x === 2 && y === 0 && tilePath === f.tiles[0]), "an allocated transparent source cell remains a real brush member");
  equal(result.brush.picture.rgba[(10 * 96 + 70) * 4 + 3], 0, "allocated source transparency remains transparent");
  ok((await result.revalidate(f.signal)).ok);
  const reorderedTileset = {
    ...f.tileset,
    tiles: [...f.tileset.tiles].reverse(),
    outputBinding: { ...f.tileset.outputBinding, target: "Tiles/changed.tst" },
  };
  f.files[f.brushPath] = utf8Encode(JSON.stringify(reorderedTileset));
  const reordered = await prepareNativeRegionBrush({ projectId, projectFolder: f.gameFolder, tilesetPath: f.brushPath, fs: f.fs, signal: f.signal, checkInputState: null });
  if (!reordered.ok) throw new Error(`expected reordered brush preparation success: ${reordered.message}`);
  deepEqual(
    reordered.brush.cells.map(({ x, y, tilePath }) => `${tilePath}:${x},${y}`).sort(),
    result.brush.cells.map(({ x, y, tilePath }) => `${tilePath}:${x},${y}`).sort(),
    "palette order and compiled target do not determine geometry",
  );
  ok((await reordered.revalidate(f.signal)).ok);
  f.files[`${f.gameFolder}/Art/other.tkrtst`] = utf8Encode(JSON.stringify({
    contract: "tileset", version: "1.0.0-pre.2", name: "Second owner", expects: { projection: "2d", cellSize: [32, 32] },
    tiles: [{ tile: f.tiles[0] }], outputBinding: { target: "Tiles/second.tst", detail: 1, slots: [{ slot: 1, tile: f.tiles[0] }] },
  }));
  const stale = await reordered.revalidate(f.signal);
  ok(!stale.ok, "a newly added tileset in the same game's Art folder creates an ownership ambiguity");
});

test("a stamped deep-game brush resolves its producer during scene compilation", async () => {
  const f = fixture("Game/Demo/Deep/World", "Art");
  const prepared = await prepareNativeRegionBrush({
    projectId, projectFolder: f.gameFolder, tilesetPath: f.brushPath, fs: f.fs, signal: f.signal, checkInputState: null,
  });
  if (!prepared.ok) throw new Error(prepared.message);
  const scenePath = `${f.gameFolder}/Boards/start.tkrscn`;
  const scene = `contract: scene
version: 1.0.0-pre.2
projection: 2d
size: {width: 3, height: 1}
floors: [{id: ground}]
`;
  const stamped = applyNativeRegionBrushStamp(scene, {
    type: "stamp-native-region-brush", floor: "ground", x: 0, y: 0,
    width: prepared.brush.width, height: prepared.brush.height, cells: prepared.brush.cells,
  });
  if (!stamped.ok) throw new Error("the deep-game scene accepts the prepared native brush stamp");
  const main = writeMainFile({ ...newProjectMainFile(), projectPath: "Demo/Deep/World" }); ok(main.ok);
  const host = createMemoryPlatformServices({ project: { id: projectId, name: "Brush project" }, files: { ...f.files, "Main/demo.gam": main.value, [scenePath]: utf8Encode(stamped.text) } });
  const compiled = await compileSceneProject({
    projectId, signal: new AbortController().signal, checkInputState: null, fs: host.fs, scenePath,
  });
  ok(compiled.ok, compiled.ok ? "" : compiled.problems.map(({ message }) => message).join("; "));
  ok(compiled.built.outputs.some(({ producer }) => producer === f.brushPath), "the deep-game tileset owns a resolved build output");
  const addedDeclaration = await host.fs.writeProject(projectId, "Main/copy.gam", main.value);
  ok(addedDeclaration.ok);
  const freshness = await compiled.verifyInputs();
  ok(!freshness.ok && freshness.message.includes("Game declarations changed"), "a new main declaration invalidates publication even when its bytes copy the prepared main");
});

test("root brush tilesets remain discoverable and compile stamped scenes without a game main", async () => {
  const f = fixture("", "Tiles");
  const prepared = await prepareNativeRegionBrush({
    projectId, projectFolder: "", tilesetPath: f.brushPath, fs: f.fs, signal: f.signal, checkInputState: null,
  });
  if (!prepared.ok) throw new Error(prepared.message);
  const scenePath = "Boards/start.tkrscn";
  const scene = `contract: scene
version: 1.0.0-pre.2
projection: 2d
size: {width: 3, height: 1}
floors: [{id: ground}]
`;
  const stamped = applyNativeRegionBrushStamp(scene, {
    type: "stamp-native-region-brush", floor: "ground", x: 0, y: 0,
    width: prepared.brush.width, height: prepared.brush.height, cells: prepared.brush.cells,
  });
  if (!stamped.ok) throw new Error("the root scene accepts the prepared native brush stamp");
  const host = createMemoryPlatformServices({ project: { id: projectId, name: "Brush project" }, files: { ...f.files, [scenePath]: utf8Encode(stamped.text) } });
  const inventory = await loadTerrainSceneProjectInventory({
    projectId, signal: new AbortController().signal, checkInputState: null, fs: host.fs, scenePath,
  });
  ok(inventory.ok, inventory.ok ? "" : JSON.stringify(inventory.problems));
  ok(terrainSceneAssets(inventory).tilesets.some(({ path }) => path === f.brushPath), "the root tileset remains available to the picker");
  const compiled = await compileSceneProject({
    projectId, signal: new AbortController().signal, checkInputState: null, fs: host.fs, scenePath,
  });
  ok(compiled.ok, compiled.ok ? "" : compiled.problems.map(({ message }) => message).join("; "));
  ok(compiled.built.outputs.some(({ producer }) => producer === f.brushPath), "the stamped compile resolves the root tileset producer");
});

test("native brush preparation rejects unsupported profiles, member projections, and incomplete slot allocations", async () => {
  const profile = fixture();
  const profileText = JSON.stringify({
    ...profile.tileset,
    expects: { ...profile.tileset.expects, projection: "iso-stacked" },
  });
  ok(readTileset(profileText).ok, "the unsupported brush profile is a valid native tileset");
  profile.files[profile.brushPath] = utf8Encode(profileText);
  const badProfile = await prepareNativeRegionBrush({ projectId, projectFolder: profile.gameFolder, tilesetPath: profile.brushPath, fs: profile.fs, signal: profile.signal, checkInputState: null });
  ok(!badProfile.ok, "brush preparation refuses a valid non-2D tileset");
  match(badProfile.message, /brush requires a 2D/);

  const member = fixture();
  const memberPath = member.tiles[0]!;
  const memberDocument = JSON.parse(Buffer.from(member.files[memberPath]!).toString("utf8")) as Record<string, unknown>;
  memberDocument.projection = "iso-rotated";
  const memberText = JSON.stringify(memberDocument);
  ok(readTile(memberText).ok, "the incompatible member is a valid native tile");
  member.files[memberPath] = utf8Encode(memberText);
  const badMember = await prepareNativeRegionBrush({ projectId, projectFolder: member.gameFolder, tilesetPath: member.brushPath, fs: member.fs, signal: member.signal, checkInputState: null });
  ok(!badMember.ok, "brush preparation refuses a valid non-2D member");
  match(badMember.message, /must be a still 2D alpha tile/);

  const allocation = fixture();
  allocation.files[allocation.brushPath] = utf8Encode(JSON.stringify({
    ...allocation.tileset,
    outputBinding: { ...allocation.tileset.outputBinding, slots: allocation.tileset.outputBinding.slots.slice(0, 1) },
  }));
  const badAllocation = await prepareNativeRegionBrush({ projectId, projectFolder: allocation.gameFolder, tilesetPath: allocation.brushPath, fs: allocation.fs, signal: allocation.signal, checkInputState: null });
  ok(!badAllocation.ok);
  match(badAllocation.message, /Still tile has no output slot/);
});

test("native brush inventory resolves root and arbitrary-depth game layouts without inspecting other scopes", async () => {
  const root = fixture("");
  const rootResult = await prepareNativeRegionBrush({ projectId, projectFolder: "", tilesetPath: root.brushPath, fs: root.fs, signal: root.signal, checkInputState: null });
  if (!rootResult.ok) throw new Error(`expected root-layout preparation success: ${rootResult.message}`);

  const nested = fixture("Game/Demo/Deep/World");
  const fs = {
    ...nested.fs,
    listProject: async (id: string, folder: string) => {
      const listing = await nested.fs.listProject(id, folder);
      if (!listing.ok) return listing;
      const unrelated = folder === "" ? [{ name: "Other", kind: "link" as const }] : folder === "Game" ? [{ name: "OtherGame", kind: "link" as const }] : [];
      return { ...listing, value: [...listing.value, ...unrelated] };
    },
  };
  const nestedResult = await prepareNativeRegionBrush({ projectId, projectFolder: "Game/Demo/Deep/World", tilesetPath: nested.brushPath, fs, signal: nested.signal, checkInputState: null });
  if (!nestedResult.ok) throw new Error(`expected nested-game preparation success: ${nestedResult.message}`);
});

test("native brush revalidation rechecks input state after its final artwork read", async () => {
  const f = fixture();
  const imagePath = Object.keys(f.files).find((path) => path.endsWith(".png"))!;
  let dirty = false;
  let markDirtyOnImageRead = false;
  const fs = {
    ...f.fs,
    readProjectBounded: async (id: string, path: string, limit: number, signal: ReadSignal) => {
      const result = await f.fs.readProjectBounded(id, path, limit, signal);
      if (markDirtyOnImageRead && path === imagePath) dirty = true;
      return result;
    },
  };
  const prepared = await prepareNativeRegionBrush({
    projectId,
    projectFolder: f.gameFolder,
    tilesetPath: f.brushPath,
    fs,
    signal: f.signal,
    checkInputState: () => dirty ? { ok: false, message: "The source became dirty during its read." } : { ok: true },
  });
  if (!prepared.ok) throw new Error(`expected initial brush preparation success: ${prepared.message}`);
  markDirtyOnImageRead = true;
  const result = await prepared.revalidate(f.signal);
  ok(!result.ok, "post-read input state invalidation blocks a stale stamp");
});

test("native brush revalidation rejects an owner added during the final artwork read", async () => {
  const f = fixture();
  const imagePath = Object.keys(f.files).find((path) => path.endsWith(".png"))!;
  let addOwner = false;
  const fs = {
    ...f.fs,
    readProjectBounded: async (id: string, path: string, limit: number, signal: ReadSignal) => {
      const result = await f.fs.readProjectBounded(id, path, limit, signal);
      if (addOwner && path === imagePath) {
        addOwner = false;
        f.files[`${f.gameFolder}/Tiles/late-owner.tkrtst`] = utf8Encode(JSON.stringify({
          ...f.tileset,
          name: "Late owner",
          outputBinding: { ...f.tileset.outputBinding, target: "Tiles/another.tst" },
        }));
      }
      return result;
    },
  };
  const prepared = await prepareNativeRegionBrush({
    projectId, projectFolder: f.gameFolder, tilesetPath: f.brushPath, fs, signal: f.signal, checkInputState: null,
  });
  if (!prepared.ok) throw new Error(prepared.message);
  addOwner = true;
  ok(!(await prepared.revalidate(f.signal)).ok, "the post-read ownership inventory blocks the stale stamp");
});

test("native brush revalidation uses the current request after preparation has finished", async () => {
  const f = fixture();
  const preparation = new AbortController();
  const prepared = await prepareNativeRegionBrush({
    projectId, projectFolder: f.gameFolder, tilesetPath: f.brushPath, fs: f.fs,
    signal: preparation.signal, checkInputState: null,
  });
  if (!prepared.ok) throw new Error(prepared.message);
  preparation.abort();
  const stamp = new AbortController();
  ok((await prepared.revalidate(stamp.signal)).ok, "finishing the earlier read does not cancel a new stamp");
  stamp.abort();
  ok(!(await prepared.revalidate(stamp.signal)).ok, "cancelling this stamp still refuses its revalidation");
});
