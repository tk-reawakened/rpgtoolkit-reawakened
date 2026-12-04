import { deepEqual, equal, ok } from "node:assert/strict";
import test from "node:test";
import { readScene, setSceneTileOverrides } from "../src/scene.ts";

const ROOT = `contract: scene
version: 1.0.0-pre.2
projection: 2d
size: {width: 3, height: 1}
floors:
  - id: ground
`;

const scene = (text: string) => {
  const result = readScene(text);
  if (!result.ok) throw new Error(result.problems.map(({ path, message }) => `${path}: ${message}`).join("\n"));
  return result.scene;
};

test("flow override maps replace and append in one edit while keeping trailing comments, CRLF, and plugin data", () => {
  const source = `${ROOT}tileOverrides: [{floor: ground, cell: [0, 0], tile: {tile: Tiles/old.tkrtle}}, # keep this comment\r\n]\r\npluginData:\r\n  com.example.weather:\r\n    version: 0.1.0\r\n    data: {wind: 3.10}\r\n`;
  const before = scene(source);
  const result = setSceneTileOverrides(source, "ground", [
    { cell: [0, 0], tilePath: "Tiles/new.tkrtle" },
    { cell: [1, 0], tilePath: "Tiles/added.tkrtle" },
  ]);
  if (!result.ok) throw new Error(result.problems.map(({ path, message }) => `${path}: ${message}`).join("\n"));
  const after = scene(result.text);
  deepEqual(after.tileOverrides?.map(({ cell, tile }) => [cell, tile]), [
    [[0, 0], { tile: "Tiles/new.tkrtle" }],
    [[1, 0], { tile: "Tiles/added.tkrtle" }],
  ]);
  equal(after.pluginSource, before.pluginSource);
  ok(result.text.includes("# keep this comment"));
  ok(result.text.includes("\r\n"));
});

test("flow insertion preserves the old trailing comment with a comma before, after, or absent", () => {
  for (const tail of [", # keep this comment\n", " # keep this comment\n", " # keep this comment\n  ,\n"]) {
    const source = `${ROOT}tileOverrides: [{floor: ground, cell: [0, 0], tile: {tile: Tiles/old.tkrtle}}${tail}]\n`;
    const result = setSceneTileOverrides(source, "ground", [{ cell: [1, 0], tilePath: "Tiles/added.tkrtle" }]);
    if (!result.ok) throw new Error(result.problems.map(({ path, message }) => `${path}: ${message}`).join("\n"));
    const commentLine = result.text.split("\n").find((line) => line.includes("# keep this comment"));
    ok(commentLine !== undefined && commentLine.includes("Tiles/old.tkrtle"), "the inline comment still describes the old override");
    ok(!commentLine.includes("Tiles/added.tkrtle"), "the new override must not acquire the old comment");
    deepEqual(scene(result.text).tileOverrides?.map(({ cell }) => cell), [[0, 0], [1, 0]]);
  }
});

test("flow insertion before an override preserves its leading comments", () => {
  const old = "{floor: ground, cell: [2, 0], tile: {tile: Tiles/old.tkrtle}}";
  const first = "{floor: ground, cell: [0, 0], tile: {tile: Tiles/first.tkrtle}}";
  for (const prefix of ["[ ", "[\n  ", `[${first}, # first cell\n  `]) {
    const source = `${ROOT}tileOverrides: ${prefix}# old cell # still one comment\n  # second note\n  ${old}]\n`;
    scene(source);
    const result = setSceneTileOverrides(source, "ground", [{ cell: [1, 0], tilePath: "Tiles/added.tkrtle" }]);
    if (!result.ok) throw new Error(result.problems.map(({ path, message }) => `${path}: ${message}`).join("\n"));
    const added = result.text.indexOf("Tiles/added.tkrtle");
    const comment = result.text.indexOf("# old cell # still one comment");
    ok(added < comment && comment < result.text.indexOf(old), "the new record precedes the old record's leading notes");
    ok(result.text.includes(`# old cell # still one comment\n  # second note\n  ${old}`));
    if (prefix.includes(first)) ok(result.text.includes(`${first}, # first cell\n`));
    deepEqual(scene(result.text).tileOverrides?.map(({ cell }) => cell), prefix.includes(first) ? [[0, 0], [1, 0], [2, 0]] : [[1, 0], [2, 0]]);
  }
});

test("adding a field to a flow scene preserves the last value's inline comment", () => {
  const source = "{contract: scene, version: 1.0.0-pre.2, projection: 2d, size: {width: 3, height: 1}, floors: [{id: ground}] # floors note\n}";
  const result = setSceneTileOverrides(source, "ground", [{ cell: [1, 0], tilePath: "Tiles/added.tkrtle" }]);
  if (!result.ok) throw new Error(result.problems.map(({ path, message }) => `${path}: ${message}`).join("\n"));
  ok(result.text.includes("floors: [{id: ground}], # floors note\n"));
  deepEqual(scene(result.text).tileOverrides?.map(({ cell }) => cell), [[1, 0]]);
});

test("empty flow override lists accept an appended stamp without consuming adjacent comments", () => {
  const source = `${ROOT}tileOverrides: [] # empty-list comment\n`;
  const result = setSceneTileOverrides(source, "ground", [{ cell: [2, 0], tilePath: "Tiles/added.tkrtle" }]);
  if (!result.ok) throw new Error(result.problems.map(({ path, message }) => `${path}: ${message}`).join("\n"));
  deepEqual(scene(result.text).tileOverrides, [{ floor: "ground", cell: [2, 0], tile: { tile: "Tiles/added.tkrtle" } }]);
  ok(result.text.includes("# empty-list comment"));
});

test("flow scene roots accept a new override list without reprinting the existing mapping", () => {
  const source = "{contract: scene, version: 1.0.0-pre.2, projection: 2d, size: {width: 3, height: 1}, floors: [{id: ground}]}";
  const result = setSceneTileOverrides(source, "ground", [{ cell: [1, 0], tilePath: "Tiles/added.tkrtle" }]);
  if (!result.ok) throw new Error(result.problems.map(({ path, message }) => `${path}: ${message}`).join("\n"));
  deepEqual(scene(result.text).tileOverrides, [{ floor: "ground", cell: [1, 0], tile: { tile: "Tiles/added.tkrtle" } }]);
  ok(result.text.startsWith(source.slice(0, -1)));
});
test("a native final-cell stamp retains the legacy excess palette index without a prior override", () => {
  const source = `${ROOT.replace("size: {width: 3, height: 1}", "size: {width: 1, height: 1}").replace("  - id: ground\n", "  - id: ground\n    tiles: [[1, 1]]\n")}tilePalette:\n  - {}\n  - {tile: Tiles/floor.tkrtle}\nlegacy: {excessTiles: [1, 1]}\n`;
  const result = setSceneTileOverrides(source, "ground", [{ cell: [0, 0], tilePath: "Tiles/floor.tkrtle" }]);
  if (!result.ok) throw new Error(result.problems.map(({ path, message }) => `${path}: ${message}`).join("\n"));
  deepEqual(scene(result.text).legacy?.excessTiles, [1, 1]);
});

test("anchored tile values and enclosing override containers are refused", () => {
  const anchored = [
    `${ROOT}tileOverrides:\n  - floor: ground\n    cell: [0, 0]\n    tile: {tile: &shared Tiles/old.tkrtle}\npluginData:\n  com.example.weather:\n    version: 0.1.0\n    data: {ref: *shared}\n`,
    `${ROOT}tileOverrides:\n  - floor: ground\n    cell: [0, 0]\n    tile: &shared {tile: Tiles/old.tkrtle}\npluginData:\n  com.example.weather:\n    version: 0.1.0\n    data: {ref: *shared}\n`,
    `${ROOT}tileOverrides: &shared\n  - floor: ground\n    cell: [0, 0]\n    tile: {tile: Tiles/old.tkrtle}\npluginData:\n  com.example.weather:\n    version: 0.1.0\n    data: {ref: *shared}\n`,
    `${ROOT}tileOverrides:\n  - &shared\n    floor: ground\n    cell: [0, 0]\n    tile: {tile: Tiles/old.tkrtle}\npluginData:\n  com.example.weather:\n    version: 0.1.0\n    data: {ref: *shared}\n`,
  ];
  for (const source of anchored) {
    const result = setSceneTileOverrides(source, "ground", [{ cell: [0, 0], tilePath: "Tiles/new.tkrtle" }]);
    ok(!result.ok);
  }
});

test("an anchored tile shared by two valid scene cells cannot silently change the other cell", () => {
  const source = `${ROOT}tileOverrides:
  - floor: ground
    cell: [0, 0]
    tile: {tile: &shared Tiles/old.tkrtle}
  - floor: ground
    cell: [2, 0]
    tile: {tile: *shared}
`;
  deepEqual(scene(source).tileOverrides?.map(({ tile }) => tile), [{ tile: "Tiles/old.tkrtle" }, { tile: "Tiles/old.tkrtle" }]);
  const result = setSceneTileOverrides(source, "ground", [{ cell: [0, 0], tilePath: "Tiles/new.tkrtle" }]);
  ok(!result.ok, "changing the anchor must not also rebind the untouched scene cell");
});

test("flow tile paths containing commas stay scalar values", () => {
  const source = `${ROOT}tileOverrides: [{floor: ground, cell: [0, 0], tile: {tile: Tiles/old.tkrtle}}]\n`;
  const result = setSceneTileOverrides(source, "ground", [{ cell: [0, 0], tilePath: "Tiles/Roof,East/cell-1-1.tkrtle" }]);
  if (!result.ok) throw new Error(result.problems.map(({ path, message }) => `${path}: ${message}`).join("\n"));
  deepEqual(scene(result.text).tileOverrides?.[0]?.tile, { tile: "Tiles/Roof,East/cell-1-1.tkrtle" });
  ok(result.text.includes('"Tiles/Roof,East/cell-1-1.tkrtle"'));
});

test("new block overrides are inserted in row-column order before existing later cells", () => {
  const source = `${ROOT}tileOverrides:\n  - floor: ground\n    cell: [2, 0]\n    tile: {tile: Tiles/old.tkrtle}\n`;
  const result = setSceneTileOverrides(source, "ground", [
    { cell: [1, 0], tilePath: "Tiles/middle.tkrtle" },
    { cell: [0, 0], tilePath: "Tiles/first.tkrtle" },
  ]);
  if (!result.ok) throw new Error(result.problems.map(({ path, message }) => `${path}: ${message}`).join("\n"));
  deepEqual(scene(result.text).tileOverrides?.map(({ cell }) => cell), [[0, 0], [1, 0], [2, 0]]);
  ok(result.text.includes("  - floor: ground\n    cell: [2, 0]\n    tile: {tile: Tiles/old.tkrtle}\n"));
});

test("new override list is inserted before an explicit YAML document end marker", () => {
  const source = `${ROOT}...\n`;
  const result = setSceneTileOverrides(source, "ground", [{ cell: [0, 0], tilePath: "Tiles/added.tkrtle" }]);
  if (!result.ok) throw new Error(result.problems.map(({ path, message }) => `${path}: ${message}`).join("\n"));
  deepEqual(scene(result.text).tileOverrides?.[0]?.cell, [0, 0]);
  ok(result.text.indexOf("tileOverrides:") < result.text.indexOf("..."));
});
