import { deepEqual, equal, ok } from "node:assert/strict";
import { test } from "node:test";
import {
  ANIMATION_MAGIC,
  TILE_ANIMATION_MAGIC,
  TILE_BITMAP_MAGIC,
  createEmptyBoard,
  tilesetDetail,
  utf8Encode,
  writeAnimation,
  writeBoard,
  writeTileAnimation,
  writeTileBitmap,
  writeTileset,
  type Animation,
  type TileBitmap,
} from "@tk-reawakened/core";
import { reviewTilesetCurationImpact, type TilesetCurationImpactInput } from "../src/tileset-curation-impact.ts";
import { sceneTileAnimationNames } from "../src/scene-tile-slots.ts";

const owner = { mainPath: "Game/Demo/Main/demo.gam", projectFolder: "Game/Demo" };
const snap = (path: string, bytes: Uint8Array | null, origin: "saved" | "unsaved" = "saved", readProblem: string | null = null) => ({ path, bytes, origin, readProblem });
const legacyTiles = (samples: readonly number[]): Uint8Array => {
  const detail = tilesetDetail(1)!;
  const encoded = writeTileset({ version: 20, detail, tiles: samples.map((sample) => {
    const pixels = new Uint8Array(detail.size * detail.size * detail.bytesPerPixel);
    pixels.fill(sample);
    return { pixels };
  }), residue: new Uint8Array() });
  if (!encoded.ok) throw new Error(encoded.error.message);
  return encoded.value;
};
const animation = (image: string): Uint8Array => {
  const encoded = writeAnimation({ magic: ANIMATION_MAGIC, major: 2, minor: 3, width: 16, height: 16, frames: [{ image, transparent: { r: 255, g: 0, b: 255 }, sound: "" }], delay: 0.1, residue: new Uint8Array() } satisfies Animation);
  if (!encoded.ok) throw new Error(encoded.error.message);
  return encoded.value;
};
const tileAnimation = (frames: readonly string[]): Uint8Array => {
  const encoded = writeTileAnimation({ magic: TILE_ANIMATION_MAGIC, major: 2, minor: 0, speed: 10, frameCount: frames.length, frames, residue: new Uint8Array() });
  if (!encoded.ok) throw new Error(encoded.error.message);
  return encoded.value;
};
const bitmap = (tile: string): Uint8Array => {
  const model: TileBitmap = { magic: TILE_BITMAP_MAGIC, major: 3, minor: 0, width: 1, height: 1, cells: [{ tile, r: 0, g: 0, b: 0 }, { tile: "", r: 0, g: 0, b: 0 }, { tile: "", r: 0, g: 0, b: 0 }, { tile: "", r: 0, g: 0, b: 0 }], residue: new Uint8Array() };
  const encoded = writeTileBitmap(model);
  if (!encoded.ok) throw new Error(encoded.error.message);
  return encoded.value;
};
const json = (value: unknown): Uint8Array => utf8Encode(JSON.stringify(value));

async function impact(input: Partial<TilesetCurationImpactInput> & Pick<TilesetCurationImpactInput, "targets" | "inventory">) {
  return reviewTilesetCurationImpact({ owner, repairPaths: [], ...input });
}

test("reviews every known legacy consumer with normalized paths and retains dynamic uncertainty", async () => {
  const before = legacyTiles([1, 2, 3]);
  const after = legacyTiles([1, 9, 3]);
  const board = writeBoard({ ...createEmptyBoard(), lut: ["", "tiles/set.tst2"] });
  ok(board.ok);
  const inputBytes = [board.value, bitmap("Tiles/set.tst2"), animation("Tiles/set.tst3"), tileAnimation(["Tiles/set.tst1"]), before, after];
  const preserved = inputBytes.map((bytes) => new Uint8Array(bytes));
  const result = await impact({ targets: [{ path: "Game/Demo/Tiles/Set.tst", before, after }], inventory: { complete: true, documents: [
    snap("Game/Demo/Boards/room.brd", board.value), snap("Game/Demo/Maps/room.tbm", inputBytes[1]!), snap("Game/Demo/Actors/walk.anm", inputBytes[2]!), snap("Game/Demo/Tiles/water.tan", inputBytes[3]!),
  ] } });
  deepEqual(result.knownUses.map(({ path, field, tileIndex }) => [path, field, tileIndex]), [
    ["Game/Demo/Actors/walk.anm", "frames[0].image", 3],
    ["Game/Demo/Boards/room.brd", "lut[1]", 2],
    ["Game/Demo/Maps/room.tbm", "cells[0].tile", 2],
    ["Game/Demo/Tiles/water.tan", "frames[0]", 1],
  ]);
  deepEqual(result.changedIndices, [{ target: "Game/Demo/Tiles/Set.tst", index: 2, effect: "appearance-changed" }]);
  equal(result.dynamicUncertainty.length, 1);
  deepEqual(inputBytes, preserved);
});

test("distinguishes append-only, insertion, deletion and reorder index effects and finds GPH replacement consumers", async () => {
  const old = legacyTiles([1, 2, 3]);
  const appended = legacyTiles([1, 2, 3, 4]);
  const inserted = legacyTiles([1, 8, 2, 3]);
  const deleted = legacyTiles([1, 3]);
  const reordered = legacyTiles([2, 1, 3]);
  const board = writeBoard({ ...createEmptyBoard(), lut: ["Tiles/new.gph"] });
  ok(board.ok);
  const path = "Game/Demo/Boards/gph.brd";
  const use = snap(path, board.value);
  const gph = new Uint8Array([1, 2, 3]);
  equal((await impact({ targets: [{ path: "Game/Demo/Tiles/new.gph", before: gph, after: new Uint8Array([3, 2, 1]) }], inventory: { complete: true, documents: [use] } })).knownUses[0]?.reference, "Tiles/new.gph");
  equal((await impact({ targets: [{ path: "Game/Demo/Tiles/set.tst", before: old, after: appended }], inventory: { complete: true, documents: [] } })).legacyAppendOnlyTargets[0], "Game/Demo/Tiles/set.tst");
  deepEqual((await impact({ targets: [{ path: "Game/Demo/Tiles/set.tst", before: old, after: inserted }], inventory: { complete: true, documents: [] } })).changedIndices.map(({ index, effect }) => [index, effect]), [[2, "appearance-changed"], [3, "appearance-changed"]]);
  deepEqual((await impact({ targets: [{ path: "Game/Demo/Tiles/set.tst", before: old, after: deleted }], inventory: { complete: true, documents: [] } })).changedIndices.map(({ index, effect }) => [index, effect]), [[2, "appearance-changed"], [3, "invalid"]]);
  deepEqual((await impact({ targets: [{ path: "Game/Demo/Tiles/set.tst", before: old, after: reordered }], inventory: { complete: true, documents: [] } })).changedIndices.map(({ index }) => index), [1, 2]);
});

test("reports native scene legacy boundary use and non-Tiles native identity", async () => {
  const tilePath = "Game/Demo/Art/grass.tkrtle";
  const tile = "contract: tile\nversion: 1.0.0-pre.1\nname: Copied\nprojection: 2d\nrole: floor\nvisual: {transparent: {mode: alpha}, sample: {file: art/grass.png, rect: [0, 0, 32, 32]}}\n";
  const palette = (slots: string[]) => json({ contract: "tileset", version: "1.0.0-pre.2", name: "Field", expects: { projection: "2d", cellSize: [32, 32] }, tiles: [...new Set(slots)].map((tile) => ({ tile })), terrains: [{ id: "plain", name: "Plain", resolver: { provider: "builtin", id: "neighbour-match", version: "1.0.0" }, neighbours: "cardinal-4", coverage: "partial", sync: "independent", rules: [{ id: "plain", when: {}, use: { tile: tilePath } }] }], outputBinding: { target: "Tiles/old.tst", detail: 1, slots: slots.map((ref, index) => ({ slot: index + 1, tile: ref })) } });
  const scene = utf8Encode(`contract: scene\nversion: 1.0.0-pre.2\nname: Room\nprojection: 2d\npixelCoordinates: true\nsize: {width: 1, height: 1}\nfloors:\n  - id: ground\n    tiles: [[1, 1]]\n    boundarySources:\n      walkableTiles:\n        - {legacy: old.tst1}\ntilePalette:\n  - {}\n  - {tile: ${tilePath}}\n`);
  const oldPalette = palette([tilePath, "Game/Demo/Tiles/old.tkrtle"]);
  const proposedPalette = palette([tilePath]);
  const result = await impact({ targets: [{ path: "Game/Demo/Tiles/Field.tkrtst", before: oldPalette, after: proposedPalette }, { path: tilePath, before: utf8Encode(tile), after: utf8Encode(tile) }], inventory: { complete: true, documents: [
    snap("Game/Demo/Tiles/Field.tkrtst", oldPalette, "unsaved"), snap(tilePath, utf8Encode(tile)), snap("Game/Demo/Tiles/old.tkrtle", utf8Encode(tile)), snap("Game/Demo/Scenes/room.tkrscn", scene, "unsaved"),
  ] } });
  ok(result.nativeGraph.complete, result.nativeGraph.problems.join("; "));
  ok(result.nativeUses.some((use) => use.path.endsWith("room.tkrscn") && use.field === "floors[0].boundarySources.walkableTiles[0]" && use.reference === "old.tst1"));
  ok(result.nativeUses.some((use) => use.path.endsWith("room.tkrscn") && use.nativeTile === tilePath && use.relation === "membership"));
  ok(result.nativeUses.some((use) => use.path.endsWith("Field.tkrtst") && use.field === "tiles[0].tile" && use.nativeTile === tilePath && use.origin === "unsaved" && use.ownerTilesets.includes("Game/Demo/Tiles/Field.tkrtst")));
  ok(result.nativeUses.some((use) => use.path.endsWith("Field.tkrtst") && use.generatedSlot === 1 && use.nativeTile === tilePath && use.origin === "unsaved"));
  ok(result.nativeUses.some((use) => use.path.endsWith("Field.tkrtst") && use.relation === "recipe" && use.nativeTile === tilePath && use.field === "terrains[0].rules[0].use.tile"));
  ok(result.nativeUses.some((use) => use.path.endsWith("Field.tkrtst") && use.generatedSlot === 2 && use.nativeTile === "Game/Demo/Tiles/old.tkrtle"));
  ok(result.dependentRebuildPaths.includes("Game/Demo/Scenes/room.tkrscn"));
});

test("does not qualify an unprefixed native identity into the nested owning game", async () => {
  const actualPath = "Game/Demo/Art/grass.tkrtle";
  const tile = "contract: tile\nversion: 1.0.0-pre.1\nname: Grass\nprojection: 2d\nrole: floor\nvisual: {transparent: {mode: alpha}, sample: {file: art/grass.png, rect: [0, 0, 32, 32]}}\n";
  const palette = json({
    contract: "tileset", version: "1.0.0-pre.2", name: "Field",
    expects: { projection: "2d", cellSize: [32, 32] },
    tiles: [{ tile: "Art/grass.tkrtle" }],
    outputBinding: { target: "Tiles/Field.tst", detail: 1, slots: [{ slot: 1, tile: "Art/grass.tkrtle" }] },
  });
  const result = await impact({ targets: [{ path: "Game/Demo/Tiles/Field.tkrtst", before: null, after: palette }], inventory: { complete: true, documents: [
    snap(actualPath, utf8Encode(tile)),
  ] } });
  ok(result.nativeGraph.problems.some((problem) => problem.includes("Native tileset member Art/grass.tkrtle is missing")));
});

test("keeps no-use dynamic uncertainty distinct from incomplete, unreadable, invalid and unsupported inputs", async () => {
  const before = legacyTiles([1]);
  const after = legacyTiles([2]);
  const empty = await impact({ targets: [{ path: "Game/Demo/Tiles/set.tst", before, after }], inventory: { complete: true, documents: [] } });
  equal(empty.knownUses.length, 0);
  equal(empty.dynamicUncertainty.length, 1);
  const incomplete = await impact({ targets: [{ path: "Game/Demo/Tiles/set.tst", before, after }], inventory: { complete: false, documents: [] } });
  ok(incomplete.inventoryProblems.some((problem) => problem.includes("incomplete")));
  const unreadable = await impact({ targets: [{ path: "Game/Demo/Tiles/set.tst", before, after }], inventory: { complete: true, documents: [snap("Game/Demo/Boards/room.brd", null, "saved", "permission denied"), snap("Game/Demo/Scripts/run.prg", null)] } });
  deepEqual(unreadable.documentProblems.map(({ path }) => path), ["Game/Demo/Boards/room.brd"]);
  deepEqual(unreadable.unsupportedFiles, ["Game/Demo/Scripts/run.prg"]);
  const invalid = await impact({ targets: [{ path: "Game/Demo/Tiles/set.tst", before: new Uint8Array([0]), after }], inventory: { complete: true, documents: [] } });
  ok(invalid.documentProblems.some(({ path }) => path.endsWith("set.tst")));
  const nativeIncomplete = await impact({ targets: [{ path: "Game/Demo/Tiles/palette.tkrtst", before: null, after: json({ contract: "tileset", version: "1.0.0-pre.2", name: "Palette", expects: { projection: "2d", cellSize: [32, 32] }, tiles: [{ tile: "Game/Demo/Tiles/missing.tkrtle" }], outputBinding: { target: "Tiles/palette.tst", detail: 1, slots: [{ slot: 1, tile: "Game/Demo/Tiles/missing.tkrtle" }] } }) }], inventory: { complete: false, documents: [] } });
  equal(nativeIncomplete.nativeGraph.complete, false);
});

test("preserves saved and unsaved same-path scene references with their own origins", async () => {
  const scene = (reference: string) => utf8Encode(`contract: scene\nversion: 1.0.0-pre.2\nname: Room\nprojection: 2d\npixelCoordinates: true\nsize: {width: 1, height: 1}\nfloors:\n  - id: ground\n    tiles: [[1, 1]]\n    boundarySources:\n      walkableTiles:\n        - {legacy: ${reference}}\ntilePalette:\n  - {}\n  - {legacy: ${reference}}\n`);
  const before = legacyTiles([1, 2]);
  const after = legacyTiles([2, 1]);
  const path = "Game/Demo/Scenes/room.tkrscn";
  const result = await impact({ targets: [{ path: "Game/Demo/Tiles/old.tst", before, after }], inventory: { complete: true, documents: [
    snap(path, scene("old.tst1"), "saved"),
    snap(path, scene("old.tst2"), "unsaved"),
  ] } });
  ok(result.nativeGraph.complete, `${result.nativeGraph.problems.join("; ")}; ${JSON.stringify(result.documentProblems)}`);
  deepEqual(result.knownUses.filter(({ field }) => field.startsWith("floors[")).map(({ origin, tileIndex }) => [origin, tileIndex]), [["saved", 1], ["unsaved", 2]]);
});

test("locates schema-valid scenes with unowned tile and missing terrain references", async () => {
  const scene = utf8Encode(`contract: scene\nversion: 1.0.0-pre.2\nname: Room\nprojection: 2d\npixelCoordinates: true\nsize: {width: 1, height: 1}\nfloors:\n  - id: ground\n    tiles: [[1, 1]]\ntilePalette:\n  - {}\n  - {tile: Art/unowned.tkrtle}\ntileOverrides:\n  - floor: ground\n    cell: [0, 0]\n    tile: {tile: Art/override.tkrtle}\nterrainRegions:\n  - id: region\n    floor: ground\n    terrain: {tileset: Tiles/missing.tkrtst, terrain: nowhere}\n    coverage: {shape: tile-grid, spans: [[0, 0, 1]]}\n`);
  const result = await impact({ targets: [], inventory: { complete: true, documents: [snap("Game/Demo/Scenes/room.tkrscn", scene)] } });
  equal(result.nativeGraph.complete, false);
  ok(result.nativeGraph.problems.some((problem) => problem.includes("unowned native tile Art/unowned.tkrtle")), `${result.nativeGraph.problems.join("; ")}; ${JSON.stringify(result.documentProblems)}`);
  ok(result.nativeGraph.problems.some((problem) => problem.includes("unowned native tile Art/override.tkrtle")));
  ok(result.nativeGraph.problems.some((problem) => problem.includes("terrainRegions[0]") && problem.includes("missing native tileset")));
});

test("discloses board consumers of planner-named generated animation frames", async () => {
  const tilePath = "Game/Demo/Art/animated.tkrtle";
  const palettePath = "Game/Demo/Tiles/Field.tkrtst";
  const palette = json({
    contract: "tileset", version: "1.0.0-pre.2", name: "Field",
    expects: { projection: "2d", cellSize: [32, 32] },
    tiles: [{ tile: tilePath }],
    terrains: [],
    outputBinding: { target: "Tiles/Field.tst", detail: 1, slots: [
      { slot: 1, tile: tilePath, cel: "one" }, { slot: 2, tile: tilePath, cel: "two" },
    ] },
  });
  const tile = json({
    contract: "tile", version: "1.0.0-pre.1", name: "Animated",
    projection: "2d", role: "floor",
    visual: {
      transparent: { mode: "alpha" },
      cels: [
        { id: "one", sample: { file: "art/grass.png", rect: [0, 0, 32, 32] } },
        { id: "two", sample: { file: "art/grass.png", rect: [32, 0, 32, 32] } },
      ],
      timeline: { frames: [{ cel: "one", ms: 200 }, { cel: "two", ms: 200 }] },
    },
  });
  const names = await sceneTileAnimationNames("Game/Demo/Tiles/Field.tst", "Field.tst", tilePath);
  const board = writeBoard({ ...createEmptyBoard(), lut: [names.reference] });
  ok(board.ok);
  const result = await impact({ targets: [{ path: palettePath, before: palette, after: palette }], inventory: { complete: true, documents: [
    snap(palettePath, palette), snap(tilePath, tile), snap("Game/Demo/Boards/room.brd", board.value),
    snap(names.path, tileAnimation(["Field.tst1", "Field.tst2"])),
  ] } });
  ok(result.nativeGraph.complete, result.nativeGraph.problems.join("; "));
  deepEqual(result.knownUses.map(({ path, reference }) => [path, reference]), [["Game/Demo/Boards/room.brd", names.reference]]);
  ok(!result.dependentRebuildPaths.includes(names.path));
  deepEqual(result.nativeUses.filter((use) => use.path.endsWith("room.brd") && use.relation === "tile").map(({ target, generatedSlot, nativeTile }) => [target, generatedSlot, nativeTile]), [
    [names.path, 1, null], [names.path, 2, null],
  ]);
  ok(result.dependentRebuildPaths.includes("Game/Demo/Boards/room.brd"));
});

test("explicit native repair only projects the replaced damaged target and checks the proposed graph", async () => {
  const tilePath = "Game/Demo/Tiles/base.tkrtle";
  const path = "Game/Demo/Tiles/field.tkrtst";
  const damaged = utf8Encode("contract: tileset\nname: [unterminated\n");
  const tile = utf8Encode("contract: tile\nversion: 1.0.0-pre.1\nname: Floor\nprojection: 2d\nrole: floor\nvisual: {transparent: {mode: alpha}, sample: {file: Art/sheet.png, rect: [0, 0, 32, 32]}}\n");
  const valid = json({
    contract: "tileset", version: "1.0.0-pre.2", name: "Field", expects: { projection: "2d", cellSize: [32, 32] },
    tiles: [{ tile: tilePath }], outputBinding: { target: "Tiles/Field.tst", detail: 1, slots: [{ slot: 1, tile: tilePath }] },
  });
  const inventory = { complete: true, documents: [snap(path, damaged), snap(tilePath, tile)] };
  const target = { path, before: damaged, after: valid };
  const unapproved = await impact({ targets: [target], inventory });
  ok(unapproved.nativeGraph.problems.some((problem) => problem.includes(path) && /invalid/.test(problem)));
  const repaired = await impact({ repairPaths: [path], targets: [target], inventory });
  deepEqual(repaired.nativeGraph, { complete: true, problems: [] });
  const stillDamaged = await impact({ repairPaths: [path], targets: [{ ...target, after: damaged }], inventory });
  ok(stillDamaged.nativeGraph.problems.some((problem) => problem.includes(path) && /invalid/.test(problem)));
  const missingMember = await impact({ repairPaths: [path], targets: [target], inventory: { complete: true, documents: [snap(path, damaged)] } });
  ok(missingMember.nativeGraph.problems.some((problem) => problem.includes(tilePath) && /missing/.test(problem)));
  const repairedTile = await impact({
    repairPaths: [tilePath], targets: [{ path: tilePath, before: damaged, after: tile }],
    inventory: { complete: true, documents: [snap(path, valid), snap(tilePath, damaged)] },
  });
  deepEqual(repairedTile.nativeGraph, { complete: true, problems: [] });
});
