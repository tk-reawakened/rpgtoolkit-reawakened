// Friendly names in a scene (docs/spec/formats/native-scene.md#names-and-descriptions).
import { deepEqual, equal, match, ok } from "node:assert/strict";
import { test } from "node:test";
import { readScene, setScenePackPlacements, setScenePresentation, setSceneProperty, upgradeSceneText, type SceneEditResult } from "../src/index.ts";

const HEAD = `contract: scene
version: 1.0.0-pre.3
projection: 2d
size: {width: 2, height: 1}
floors:
  - id: ground
`;

const SCENE = `${HEAD}vectors:
  - floor: ground
    type: solid   # the north edge
    closed: false
    points: [[0, 8], [64, 8]]
  - id: vector-1
    floor: ground
    type: solid
    closed: false
    points: [[0, 16], [64, 16]]
triggers:
  - floor: ground
    program: greet.prg
pluginData:
  com.example.weather:
    version: 1.0.0
    data: {wind: 3}
`;

const OLD = `contract: scene
version: 1.0.0-pre.2
name: Cottage   # shown in lists
projection: 2d
size: {width: 2, height: 1}
floors:
  - id: ground
vectors:
  - label: "North wall, outer"
    floor: ground
    type: solid
    closed: false
    points: [[0, 8], [64, 8]]
  - id: vector-1
    label: South wall
    floor: ground
    type: solid
    closed: false
    points: [[0, 16], [64, 16]]
`;

function text(result: SceneEditResult): string {
  if (!result.ok) throw new Error(result.problems.map((problem) => `${problem.path}: ${problem.message}`).join("; "));
  return result.text;
}

function scene(source: string) {
  const read = readScene(source);
  if (!read.ok) throw new Error(read.problems.map((problem) => `${problem.path}: ${problem.message}`).join("; "));
  return read.scene;
}

const problems = (source: string): string => {
  const read = readScene(source);
  return read.ok ? "" : read.problems.map((problem) => `${problem.path}: ${problem.message}`).join("; ");
};

test("naming a record adds a fresh id and one line, and every other byte stays", () => {
  const named = text(setScenePresentation(SCENE, { list: "vectors", index: 0 }, { friendlyName: "  North wall  ", description: "" }));
  equal(named, SCENE.replace("  - floor: ground\n    type: solid   # the north edge", "  - id: vector-2\n    presentation: {friendlyName: North wall}\n    floor: ground\n    type: solid   # the north edge"));
  deepEqual(scene(named).vectors![0]!.presentation, { friendlyName: "North wall" });
});

test("changing and clearing a name keeps the id and restores the bytes", () => {
  const target = { list: "triggers", index: 0 } as const;
  const named = text(setScenePresentation(SCENE, target, { friendlyName: "Greet", description: "Says hello, once: [quietly]\nThen leaves." }));
  deepEqual(scene(named).triggers![0]!.presentation, { friendlyName: "Greet", description: "Says hello, once: [quietly]\nThen leaves." });
  const changed = text(setScenePresentation(named, target, { friendlyName: "Old man" }));
  match(changed, /  - id: trigger-1\n    presentation: \{friendlyName: Old man\}\n    floor: ground\n    program: greet\.prg\n/);
  const cleared = text(setScenePresentation(changed, target, null));
  equal(cleared, SCENE.replace("  - floor: ground\n    program", "  - id: trigger-1\n    floor: ground\n    program"));
  equal(text(setScenePresentation(cleared, target, null)), cleared, "nothing to clear changes nothing");
});

test("the scene itself is named after its stamp", () => {
  const named = text(setScenePresentation(SCENE, null, { friendlyName: "Village" }));
  equal(named, SCENE.replace("version: 1.0.0-pre.3\n", "version: 1.0.0-pre.3\npresentation: {friendlyName: Village}\n"));
  equal(text(setScenePresentation(named, null, {})), SCENE);
});

test("a comment inside presentation survives a change and blocks a removal that would lose it", () => {
  const source = SCENE.replace("version: 1.0.0-pre.3\n", "version: 1.0.0-pre.3\npresentation:\n  # why it is called this\n  friendlyName: Village\n");
  equal(text(setScenePresentation(source, null, { friendlyName: "Town" })), source.replace("friendlyName: Village", "friendlyName: Town"));
  equal(setScenePresentation(source, null, null).ok, false);
});

test("a pre.2 scene reads as written and is not rewritten until a name changes", () => {
  equal(scene(OLD).name, "Cottage");
  equal(text(setScenePresentation(OLD, null, { friendlyName: "Cottage" })), OLD);
  const upgraded = text(upgradeSceneText(OLD));
  equal(upgraded, OLD
    .replace("1.0.0-pre.2", "1.0.0-pre.3")
    .replace("name: Cottage", "presentation: {friendlyName: Cottage}")
    .replace('- label: "North wall, outer"', '- id: vector-2\n    presentation: {friendlyName: "North wall, outer"}')
    .replace("label: South wall", "presentation: {friendlyName: South wall}"));
});

test("the first name edit of a pre.2 scene upgrades it in the same edit", () => {
  const edited = text(setScenePresentation(OLD, { list: "vectors", index: 1 }, { friendlyName: "Gate" }));
  const after = scene(edited);
  equal(after.version, "1.0.0-pre.3");
  deepEqual(after.presentation, { friendlyName: "Cottage" });
  deepEqual(after.vectors!.map((vector) => [vector.id, vector.presentation?.friendlyName]), [["vector-2", "North wall, outer"], ["vector-1", "Gate"]]);
  const cleared = text(setScenePresentation(OLD, null, null));
  equal(scene(cleared).presentation, undefined);
  ok(cleared.includes("\n   # shown in lists\n"), "the comment that trailed the name stays");
});

test("the reader refuses a mixed spelling, a named record without an id, and an open mapping", () => {
  match(problems(SCENE.replace("projection", "name: Cottage\nprojection")), /name: is `presentation\.friendlyName` from 1\.0\.0-pre\.3/);
  match(problems(OLD.replace("name: Cottage   # shown in lists", "presentation: {friendlyName: Cottage}")), /presentation: needs version 1\.0\.0-pre\.3/);
  match(problems(SCENE.replace("    program: greet.prg", "    program: greet.prg\n    presentation: {friendlyName: Greet}")), /triggers\[0\]: carries `presentation`, so it needs an `id`/);
  match(problems(SCENE.replace("projection", "presentation: {title: x}\nprojection")), /`title` is not a key here/);
  match(problems(SCENE.replace("projection", 'presentation: {friendlyName: ""}\nprojection')), /presentation\.friendlyName: must be non-empty text/);
  equal(setSceneProperty(SCENE, ["name"], "x").ok, false);
});

test("a pack placement keeps its name when copied and can be renamed with the list edit", () => {
  const source = `${HEAD}placedPacks:
  - instanceId: lamp-1
    presentation: {friendlyName: Door lamp}
    pack: packs/props.tkrpack
    asset: lamp
    floor: ground
    x: 0
    y: 0
`;
  const [lamp] = scene(source).placedPacks!;
  const copied = text(setScenePackPlacements(source, [lamp!, { ...lamp!, instanceId: "lamp-2" }]));
  deepEqual(scene(copied).placedPacks!.map((record) => record.presentation?.friendlyName), ["Door lamp", "Door lamp"]);
  const renamed = text(setScenePackPlacements(source, [{ ...lamp!, presentation: { friendlyName: "Porch lamp" } }]));
  equal(renamed, source.replace("Door lamp", "Porch lamp"));
  equal(text(setScenePackPlacements(copied, [lamp!])), source);
});

test("the upgrade keeps an aliased name and refuses what it would lose", () => {
  const titled = OLD.replace("name: Cottage   # shown in lists", "metadata: {title: &t Cottage}\nname: *t");
  deepEqual(scene(text(upgradeSceneText(titled))).presentation, { friendlyName: "Cottage" });
  const anchored = OLD.replace('label: "North wall, outer"', "label: &w North wall").replace("label: South wall", "label: *w");
  equal(upgradeSceneText(anchored).ok, false);
  equal(upgradeSceneText(OLD.replace("name: Cottage   # shown in lists", "name: # keep\n  Cottage")).ok, false);
});

test("a shared mapping is not renamed through, and clearing never takes a comment with it", () => {
  const shared = SCENE
    .replace("  - floor: ground\n    type: solid   # the north edge", "  - id: a\n    presentation: &p {friendlyName: Wall}\n    floor: ground\n    type: solid   # the north edge")
    .replace("  - id: vector-1\n", "  - id: vector-1\n    presentation: *p\n");
  equal(setScenePresentation(shared, { list: "vectors", index: 0 }, { friendlyName: "Gate" }).ok, false);
  const listLine = SCENE.replace("  - id: vector-1\n", "  - presentation: {friendlyName: A}  # keep\n    id: vector-1\n");
  equal(setScenePresentation(listLine, { list: "vectors", index: 1 }, null).ok, false);
});

test("a document with a byte order mark can be given a root name", () => {
  const marked = `\uFEFF${SCENE}`;
  equal(text(setScenePresentation(marked, null, { friendlyName: "Village" })), marked.replace("version: 1.0.0-pre.3\n", "version: 1.0.0-pre.3\npresentation: {friendlyName: Village}\n"));
});

test("a terrain region's label becomes its friendly name", () => {
  const source = `${OLD}terrainRegions:
  - id: a
    label: Pond
    floor: ground
    terrain: {tileset: Tiles/pond.tkrtst, terrain: water}
    coverage: {shape: tile-grid, spans: [[0, 0, 1]]}
`;
  const [region] = scene(text(upgradeSceneText(source))).terrainRegions!;
  deepEqual([region!.id, region!.presentation], ["a", { friendlyName: "Pond" }]);
});

test("the placement list edit stores a name the way the name edit does", () => {
  const source = `${HEAD}placedPacks:
  - instanceId: lamp-1
    pack: packs/props.tkrpack
    asset: lamp
    floor: ground
    x: 0
    y: 0
`;
  const [lamp] = scene(source).placedPacks!;
  const added = text(setScenePackPlacements(source, [{ ...lamp!, presentation: {} }, { ...lamp!, instanceId: "lamp-2", presentation: { friendlyName: "Porch " } }]));
  deepEqual(scene(added).placedPacks!.map((record) => record.presentation), [undefined, { friendlyName: "Porch" }]);
  ok(!added.includes("presentation: {}"));
});
