import { deepEqual, equal, ok } from "node:assert/strict";
import { test } from "node:test";
import { utf8Encode } from "@tk-reawakened/core";
import { createMemoryPlatformServices } from "@tk-reawakened/platform-services/testing";
import { createDocumentIdentity } from "../src/identity.ts";
import { asTerrainSceneDocument, kindForPath } from "../src/kinds.ts";

const path = "Boards/pond.tkrscn";
const SOURCE = `contract: scene
version: 1.0.0-pre.2
name: Pond # keep this comment
projection: 2d
size: {width: 4, height: 3}
floors: [{id: ground}, {id: upper}]
placedPacks:
  - instanceId: lantern-1 # the lantern
    pack: Packs/props.tkrpack
    asset: lantern
    floor: ground
    x: 24
    y: 40
terrainRegions: []
`;

const expected = SOURCE.replace(`    y: 40
terrainRegions`, `    y: 40
  - instanceId: arch-1
    pack: Packs/props.tkrpack
    asset: arch
    floor: ground
    x: 8
    y: 16
terrainRegions`);

async function open(source = SOURCE) {
  const host = createMemoryPlatformServices({ files: { [path]: utf8Encode(source) } });
  const kind = kindForPath(path);
  ok(kind !== null);
  const opened = await kind.open(host.fs, createDocumentIdentity("memory-project", path));
  ok(opened.ok, JSON.stringify(opened));
  return asTerrainSceneDocument(opened.document);
}

void test("a placement edit is an accepted edit with normal undo and redo, preserving the rest of the file", async () => {
  const doc = await open();
  const applied = doc.apply({
    type: "edit-scene-terrain",
    terrain: { terrainRegions: [], tileOverrides: [] },
    placements: [
      { instanceId: "lantern-1", pack: "Packs/props.tkrpack", asset: "lantern", floor: "ground", x: 24, y: 40 },
      { instanceId: "arch-1", pack: "Packs/props.tkrpack", asset: "arch", floor: "ground", x: 8, y: 16 },
    ],
  });
  ok(applied.ok, JSON.stringify(applied));
  equal(doc.getSnapshot().text, expected);
  deepEqual(doc.getSnapshot().scene.placedPacks?.map(({ instanceId }) => instanceId), ["lantern-1", "arch-1"]);
  equal(doc.getSnapshot().dirty, true);

  ok(doc.undo().ok);
  equal(doc.getSnapshot().text, SOURCE);
  ok(doc.redo().ok);
  equal(doc.getSnapshot().text, expected);

  const unchanged = doc.apply({
    type: "edit-scene-terrain",
    terrain: { terrainRegions: [], tileOverrides: [] },
    placements: [
      { instanceId: "lantern-1", pack: "Packs/props.tkrpack", asset: "lantern", floor: "ground", x: 24, y: 40 },
      { instanceId: "arch-1", pack: "Packs/props.tkrpack", asset: "arch", floor: "ground", x: 8, y: 16 },
    ],
  });
  ok(!unchanged.ok);
  equal(unchanged.rejection.reason, "invalid");

  const saved = await doc.save();
  ok(saved.ok, JSON.stringify(saved));
});

void test("terrain and placements in one command both land, and a refused placement changes nothing", async () => {
  const doc = await open();
  const applied = doc.apply({
    type: "edit-scene-terrain",
    terrain: { terrainRegions: [], tileOverrides: [{ floor: "ground", cell: [0, 0], tile: {} }] },
    placements: [{ instanceId: "lantern-1", pack: "Packs/props.tkrpack", asset: "lantern", floor: "upper", x: 24, y: 40 }],
  });
  ok(applied.ok, JSON.stringify(applied));
  ok(doc.getSnapshot().text.includes("tileOverrides:"));
  ok(doc.getSnapshot().text.includes("floor: upper"));
  equal(doc.getSnapshot().text.includes("name: Pond # keep this comment"), true);
  const edited = doc.getSnapshot().text;

  const refused = doc.apply({
    type: "edit-scene-terrain",
    terrain: { terrainRegions: [], tileOverrides: [{ floor: "ground", cell: [0, 0], tile: {} }] },
    placements: [{ instanceId: "lantern-1", pack: "Packs/props.tkrpack", asset: "lantern", floor: "attic", x: 0, y: 0 }],
  });
  ok(!refused.ok);
  equal(refused.rejection.reason, "invalid");
  equal(doc.getSnapshot().text, edited);
});

void test("painting, reshaping and erasing a terrain region are single undoable edits that keep the rest of the file as written", async () => {
  const doc = await open();
  const region = (spans: [number, number, number][]) => ({ id: "region-1", floor: "ground", terrain: { tileset: "Tiles/Pond.tkrtst", terrain: "water" }, coverage: { shape: "tile-grid" as const, spans } });
  const placements = doc.getSnapshot().scene.placedPacks ?? [];
  const painted = doc.apply({ type: "edit-scene-terrain", terrain: { terrainRegions: [region([[0, 0, 2]])], tileOverrides: [] }, placements });
  ok(painted.ok, JSON.stringify(painted));
  const paintedText = doc.getSnapshot().text;
  ok(paintedText.includes("name: Pond # keep this comment") && paintedText.includes("instanceId: lantern-1 # the lantern"), "unrelated source text is carried as written");
  const reshaped = doc.apply({ type: "edit-scene-terrain", terrain: { terrainRegions: [region([[0, 0, 3], [0, 1, 3]])], tileOverrides: [] }, placements });
  ok(reshaped.ok, JSON.stringify(reshaped));
  deepEqual(doc.getSnapshot().scene.terrainRegions?.[0]?.coverage.spans, [[0, 0, 3], [0, 1, 3]]);
  ok(doc.undo().ok);
  equal(doc.getSnapshot().text, paintedText, "one Undo takes back the whole reshape");
  ok(doc.redo().ok);
  const erased = doc.apply({ type: "edit-scene-terrain", terrain: { terrainRegions: [], tileOverrides: [] }, placements });
  ok(erased.ok, JSON.stringify(erased));
  deepEqual(doc.getSnapshot().scene.placedPacks?.map(({ instanceId }) => instanceId), ["lantern-1"], "placements beside the terrain are kept");
  ok(doc.undo().ok);
  ok(doc.undo().ok);
  ok(doc.undo().ok);
  equal(doc.getSnapshot().text, SOURCE, "every edit undone restores the opened bytes");
});

void test("native brush stamping updates only owned tile values, preserves sparse gaps, and undoes once", async () => {
  const source = `${SOURCE}tileOverrides:
  - floor: ground # keep owned comment
    cell: [0, 0]
    tile: {tile: Tiles/old.tkrtle}
  - floor: ground # sparse gap stays
    cell: [1, 0]
    tile: {tile: Tiles/gap.tkrtle}
`;
  const doc = await open(source);
  const command = {
    type: "stamp-native-region-brush" as const,
    floor: "ground",
    x: 0,
    y: 0,
    width: 3,
    height: 1,
    cells: [
      { x: 0, y: 0, tilePath: "Tiles/new.tkrtle" },
      { x: 2, y: 0, tilePath: "Tiles/right.tkrtle" },
    ],
  };
  const accepted = doc.apply(command);
  ok(accepted.ok, JSON.stringify(accepted));
  const stamped = doc.getSnapshot().text;
  ok(stamped.includes("floor: ground # keep owned comment"));
  ok(stamped.includes("floor: ground # sparse gap stays"));
  deepEqual(doc.getSnapshot().scene.tileOverrides?.map(({ cell, tile }) => [cell, tile]), [
    [[0, 0], { tile: "Tiles/new.tkrtle" }],
    [[1, 0], { tile: "Tiles/gap.tkrtle" }],
    [[2, 0], { tile: "Tiles/right.tkrtle" }],
  ]);
  ok(doc.undo().ok);
  equal(doc.getSnapshot().text, source, "the whole stamp is one undo step");
  ok(doc.redo().ok);
  equal(doc.getSnapshot().text, stamped);
  const noop = doc.apply(command);
  ok(!noop.ok, "reapplying an identical stamp is a no-op, not an undo entry");
  equal(doc.getSnapshot().text, stamped);
});

void test("native brush stamping rejects invalid footprint and residue-breaking edits atomically", async () => {
  const doc = await open();
  const outOfBounds = doc.apply({
    type: "stamp-native-region-brush",
    floor: "ground",
    x: 3,
    y: 0,
    width: 2,
    height: 1,
    cells: [{ x: 0, y: 0, tilePath: "Tiles/a.tkrtle" }],
  });
  ok(!outOfBounds.ok);
  equal(doc.getSnapshot().text, SOURCE);
  const malformed = doc.apply({
    type: "stamp-native-region-brush",
    floor: "ground",
    x: 0,
    y: 0,
    width: 1,
    height: 1,
    cells: [{ x: 1, y: 0, tilePath: "Tiles/a.tkrtle" }],
  });
  ok(!malformed.ok);
  equal(doc.getSnapshot().text, SOURCE);
});

void test("native brush stamping preserves legacy excess-tile residue", async () => {
  const source = `${SOURCE}legacy: {excessTiles: [1, 0]}\n`;
  const doc = await open(source);
  const accepted = doc.apply({
    type: "stamp-native-region-brush",
    floor: "ground",
    x: 0,
    y: 0,
    width: 1,
    height: 1,
    cells: [{ x: 0, y: 0, tilePath: "Tiles/floor.tkrtle" }],
  });
  ok(accepted.ok, JSON.stringify(accepted));
  deepEqual(doc.getSnapshot().scene.legacy?.excessTiles, [1, 0]);
});

void test("native brush stamping refuses a changed final resolved tile without applying its other cells", async () => {
  const source = `${SOURCE}legacy: {excessTiles: [1, 0]}\n`;
  const doc = await open(source);
  const blocked = doc.apply({
    type: "stamp-native-region-brush", floor: "upper", x: 2, y: 2, width: 2, height: 1,
    cells: [{ x: 0, y: 0, tilePath: "Tiles/a.tkrtle" }, { x: 1, y: 0, tilePath: "Tiles/b.tkrtle" }],
  });
  ok(!blocked.ok);
  equal(doc.getSnapshot().text, source);
  equal(doc.getSnapshot().dirty, false);

  for (const [floor, x, width] of [["ground", 3, 1], ["upper", 2, 2]] as const) {
    const safe = await open(source);
    const accepted = safe.apply({
      type: "stamp-native-region-brush", floor, x, y: 2, width, height: 1,
      cells: [{ x: 0, y: 0, tilePath: "Tiles/a.tkrtle" }],
    });
    ok(accepted.ok, JSON.stringify(accepted));
    deepEqual(safe.getSnapshot().scene.legacy?.excessTiles, [1, 0]);
  }
});

void test("redo uses the accepted standalone stamp after the caller mutates its command", async () => {
  const doc = await open();
  const command = {
    type: "stamp-native-region-brush" as const,
    floor: "ground",
    x: 0,
    y: 0,
    width: 1,
    height: 1,
    cells: [{ x: 0, y: 0, tilePath: "Tiles/accepted.tkrtle" }],
  };
  const accepted = doc.apply(command);
  ok(accepted.ok, JSON.stringify(accepted));
  const stamped = doc.getSnapshot().text;
  command.cells[0]!.x = 1;
  command.cells[0]!.tilePath = "Tiles/mutated.tkrtle";
  command.cells.push({ x: 1, y: 0, tilePath: "Tiles/extra.tkrtle" });
  ok(doc.undo().ok);
  equal(doc.getSnapshot().text, SOURCE);
  ok(doc.redo().ok);
  equal(doc.getSnapshot().text, stamped);
  deepEqual(doc.getSnapshot().scene.tileOverrides?.map(({ cell, tile }) => [cell, tile]), [
    [[0, 0], { tile: "Tiles/accepted.tkrtle" }],
  ]);
});

void test("final-cell native stamp keeps the excess palette slot and undoes as one edit", async () => {
  const source = `${SOURCE
    .replace("floors: [{id: ground}, {id: upper}]", "floors: [{id: ground}, {id: upper, tiles: [[12, 1]]}]")
    .replace("terrainRegions: []", "tilePalette: [{}, {tile: Tiles/floor.tkrtle}]\nterrainRegions: []")}legacy: {excessTiles: [1, 1]}\n`;
  const doc = await open(source);
  const accepted = doc.apply({
    type: "stamp-native-region-brush",
    floor: "upper",
    x: 3,
    y: 2,
    width: 1,
    height: 1,
    cells: [{ x: 0, y: 0, tilePath: "Tiles/floor.tkrtle" }],
  });
  ok(accepted.ok, JSON.stringify(accepted));
  deepEqual(doc.getSnapshot().scene.legacy?.excessTiles, [1, 1]);
  ok(doc.undo().ok);
  equal(doc.getSnapshot().text, source);
  ok(doc.redo().ok);
  deepEqual(doc.getSnapshot().scene.tileOverrides?.map(({ cell, tile }) => [cell, tile]), [
    [[3, 2], { tile: "Tiles/floor.tkrtle" }],
  ]);
});

void test("a name edit is an accepted edit that saves through platform-services and undoes", async () => {
  const host = createMemoryPlatformServices({ files: { [path]: utf8Encode(SOURCE) } });
  const kind = kindForPath(path);
  ok(kind !== null);
  const identity = createDocumentIdentity("memory-project", path);
  const opened = await kind.open(host.fs, identity);
  ok(opened.ok, JSON.stringify(opened));
  const doc = asTerrainSceneDocument(opened.document);

  const applied = doc.apply({ type: "edit-scene-presentation", target: { list: "placedPacks", index: 0 }, presentation: { friendlyName: "Porch lantern" } });
  ok(applied.ok, JSON.stringify(applied));
  equal(doc.getSnapshot().scene.placedPacks?.[0]?.presentation?.friendlyName, "Porch lantern");
  ok((await doc.save()).ok);

  const reopened = await kind.open(host.fs, identity);
  ok(reopened.ok, JSON.stringify(reopened));
  const again = asTerrainSceneDocument(reopened.document).getSnapshot();
  equal(again.text, doc.getSnapshot().text);
  equal(again.scene.placedPacks?.[0]?.presentation?.friendlyName, "Porch lantern");

  ok(doc.undo().ok);
  equal(doc.getSnapshot().text, SOURCE);
});
