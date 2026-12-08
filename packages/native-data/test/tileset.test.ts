import { deepEqual, equal, ok } from "node:assert/strict";
import test from "node:test";
import { checkTileset, readTileset, writeTileset, type Tileset } from "../src/tileset.ts";

const SAMPLE = `contract: tileset # the stamp
version: 1.0.0-pre.2
name: Village
expects: {projection: 2d, cellSize: [32, 32]}
tiles:
  - {tile: Tiles/grass.tkrtle} # meadow
  - {tile: Tiles/edge.tkrtle}
terrains:
  - id: meadow
    name: Meadow
    resolver: {provider: builtin, id: neighbour-match, version: 1.0.0}
    neighbours: cardinal-4
    coverage: partial
    sync: independent
    rules:
      - id: plain
        when: {}
        use: {tile: Tiles/grass.tkrtle}
      - id: edge
        when: {e: same}
        variants:
          - {tile: Tiles/edge.tkrtle, weight: 2}
          - {tile: Tiles/grass.tkrtle, weight: 1}
outputBinding:
  target: Tiles/village.tst
  detail: 1
  slots:
    - {slot: 1, tile: Tiles/grass.tkrtle}
    - {slot: 2, tile: Tiles/edge.tkrtle}
    - {slot: 3, reserved: true}
pluginData:
  com.example.weather:
    version: 1.0.0
    data: {future: 1.10} # opaque
`;

const PLAIN: Tileset = {
  contract: "tileset",
  version: "1.0.0-pre.2",
  name: "Plain",
  expects: { projection: "2d", cellSize: [16, 16] },
  tiles: [{ tile: "Tiles/a.tkrtle" }],
  outputBinding: { target: "Tiles/plain.tst", detail: 1, slots: [{ slot: 1, tile: "Tiles/a.tkrtle" }] },
};

void test("a canonical tileset reads and writes back its exact source", () => {
  const result = readTileset(SAMPLE);
  if (!result.ok) throw new Error(JSON.stringify(result.problems));
  deepEqual(result.tileset.tiles, [{ tile: "Tiles/grass.tkrtle" }, { tile: "Tiles/edge.tkrtle" }]);
  deepEqual(result.tileset.terrains?.[0]?.rules[1], { id: "edge", when: { e: "same" }, variants: [{ tile: "Tiles/edge.tkrtle", weight: 2 }, { tile: "Tiles/grass.tkrtle", weight: 1 }] });
  deepEqual(result.tileset.outputBinding.slots, [
    { slot: 1, tile: "Tiles/grass.tkrtle" },
    { slot: 2, tile: "Tiles/edge.tkrtle" },
    { slot: 3, reserved: true },
  ]);
  const written = writeTileset(result.tileset, result.source);
  deepEqual(written, { ok: true, text: SAMPLE });
});

void test("a regenerated tileset writes contract order and keeps every slot integer", () => {
  const written = writeTileset(PLAIN);
  if (!written.ok) throw new Error(JSON.stringify(written.problems));
  ok(written.text.startsWith("contract: tileset\nversion: 1.0.0-pre.2\nname: Plain\nexpects:\n  projection: 2d\n  cellSize:\n    - 16\n    - 16\ntiles:\n  - tile: Tiles/a.tkrtle\noutputBinding:\n  target: Tiles/plain.tst\n  detail: 1\n  slots:\n    - slot: 1\n      tile: Tiles/a.tkrtle\n"), written.text);
  const back = readTileset(written.text);
  if (!back.ok) throw new Error(JSON.stringify(back.problems));
  deepEqual(back.tileset, PLAIN);
});

void test("the old embedded tile form, autotiles and pre.1 are rejected", () => {
  const embedded = SAMPLE.replace("  - {tile: Tiles/grass.tkrtle} # meadow\n  - {tile: Tiles/edge.tkrtle}\n", "  - {id: grass, name: Grass, source: sheet, cell: [0, 0], role: floor, collision: walkable}\n");
  const rejected = readTileset(embedded);
  ok(!rejected.ok && rejected.problems.some((problem) => problem.message.includes("not allowed")));
  ok(!readTileset(SAMPLE.replace("version: 1.0.0-pre.2", "version: 1.0.0-pre.1")).ok);
  ok(!readTileset(SAMPLE.replace("outputBinding:", "autotiles: []\noutputBinding:")).ok);
});

void test("exact diagonal matching requires the versioned 1.1 resolver pin", () => {
  const exact = SAMPLE
    .replace("version: 1.0.0}\n    neighbours: cardinal-4", "version: 1.1.0}\n    neighbours: blob-8-exact")
    .replace(/\npluginData:[\s\S]*$/, "");
  const accepted = readTileset(exact);
  ok(accepted.ok, accepted.ok ? "" : JSON.stringify(accepted.problems));
  equal(accepted.tileset.terrains?.[0]?.neighbours, "blob-8-exact");
  equal(accepted.tileset.terrains?.[0]?.resolver.version, "1.1.0");
  const written = writeTileset(accepted.tileset);
  ok(written.ok, written.ok ? "" : JSON.stringify(written.problems));
  const roundTrip = readTileset(written.text);
  ok(roundTrip.ok, roundTrip.ok ? "" : JSON.stringify(roundTrip.problems));
  equal(roundTrip.tileset.terrains?.[0]?.neighbours, "blob-8-exact");
  equal(roundTrip.tileset.terrains?.[0]?.resolver.version, "1.1.0");

  const wrongPin = exact.replace("version: 1.1.0", "version: 1.0.0");
  const rejected = readTileset(wrongPin);
  ok(!rejected.ok && rejected.problems.some((problem) => problem.message.includes("blob-8-exact requires")));
  const rejectedWrite = writeTileset({
    ...accepted.tileset,
    terrains: accepted.tileset.terrains?.map((terrain) => ({
      ...terrain, resolver: { ...terrain.resolver, version: "1.0.0" },
    })),
  });
  ok(!rejectedWrite.ok && rejectedWrite.problems.some((problem) => problem.message.includes("blob-8-exact requires")));
});

void test("a terrain's joins round-trip and must name other, distinct terrains of the same tileset", () => {
  const two = SAMPLE.replace(/\npluginData:[\s\S]*$/, "").replace("outputBinding:", `  - id: lane
    name: Lane
    resolver: {provider: builtin, id: neighbour-match, version: 1.0.0}
    neighbours: cardinal-4
    coverage: partial
    sync: independent
    rules:
      - id: plain
        when: {}
        use: {tile: Tiles/grass.tkrtle}
outputBinding:`);
  const joined = two.replace("    sync: independent\n    rules:\n      - id: plain\n        when: {}\n        use: {tile: Tiles/grass.tkrtle}\n      - id: edge", "    sync: independent\n    joins: [lane]\n    rules:\n      - id: plain\n        when: {}\n        use: {tile: Tiles/grass.tkrtle}\n      - id: edge");
  const accepted = readTileset(joined);
  if (!accepted.ok) throw new Error(JSON.stringify(accepted.problems));
  deepEqual(accepted.tileset.terrains?.[0]?.joins, ["lane"]);
  deepEqual(accepted.tileset.terrains?.[1]?.joins, undefined);
  const written = writeTileset(accepted.tileset);
  if (!written.ok) throw new Error(JSON.stringify(written.problems));
  const back = readTileset(written.text);
  if (!back.ok) throw new Error(JSON.stringify(back.problems));
  deepEqual(back.tileset.terrains?.[0]?.joins, ["lane"]);

  const problems = (list: string) => {
    const result = readTileset(joined.replace("joins: [lane]", `joins: ${list}`));
    return result.ok ? [] : result.problems.map((problem) => problem.message);
  };
  ok(problems("[meadow]").includes("a terrain cannot join itself"));
  ok(problems("[river]").includes("names no terrain of this tileset"));
  ok(problems("[lane, lane]").includes("duplicate joined terrain"));
  ok(problems("[]").includes("must contain at least 1 entries"));
});

void test("terrain coverage must be exactly complete or partial in the reader and the writer", () => {
  for (const bad of ["complet", "null", "''"]) {
    const rejected = readTileset(SAMPLE.replace("coverage: partial", `coverage: ${bad}`));
    ok(!rejected.ok && rejected.problems.some((problem) => problem.path.includes("coverage")), `coverage ${bad}`);
  }
  const accepted = readTileset(SAMPLE);
  ok(accepted.ok, accepted.ok ? "" : JSON.stringify(accepted.problems));
  const terrains = accepted.tileset.terrains;
  ok(terrains !== undefined && terrains.length > 0, "the sample has a terrain");
  for (const bad of ["complet", null]) {
    const rejectedWrite = writeTileset({
      ...accepted.tileset,
      terrains: terrains.map((terrain) => ({ ...terrain, coverage: bad as never })),
    });
    ok(!rejectedWrite.ok && rejectedWrite.problems.some((problem) => problem.path.includes("coverage")), `written coverage ${String(bad)}`);
  }
});

void test("a mixed-case tile path stays accepted and keeps its authored spelling", () => {
  const mixed = SAMPLE.replaceAll("Tiles/grass.tkrtle", "Tiles/Grass.TkrTLE");
  const accepted = readTileset(mixed);
  ok(accepted.ok, accepted.ok ? "" : JSON.stringify(accepted.problems));
  const written = writeTileset(accepted.tileset, accepted.source);
  deepEqual(written, { ok: true, text: mixed });
});

void test("slot gaps, duplicate allocations, unknown members and non-contiguous slots are errors", () => {
  for (const [from, to] of [
    ["  - {slot: 3, reserved: true}", "  - {slot: 4, reserved: true}"],
    ["use: {tile: Tiles/grass.tkrtle}", "use: {tile: Tiles/unknown.tkrtle}"],
    ["  - {slot: 2, tile: Tiles/edge.tkrtle}", "  - {slot: 2, tile: Tiles/edge.tkrtle}\n  - {slot: 2, tile: Tiles/grass.tkrtle}"],
  ] as const) {
    ok(!readTileset(SAMPLE.replace(from, to)).ok, `${from} -> ${to}`);
  }
});

void test("a model check names a version, palette member or slot problem", () => {
  deepEqual(checkTileset({ ...PLAIN, version: "1.0.0-pre.1" }).map((problem) => problem.path), ["version"]);
  ok(checkTileset({ ...PLAIN, tiles: [{ tile: "Tiles/a.tkrtle" }, { tile: "Tiles/a.tkrtle" }] }).some((problem) => problem.message.includes("duplicate normalized")));
  ok(checkTileset({ ...PLAIN, outputBinding: { ...PLAIN.outputBinding, slots: [{ slot: 2, reserved: true }] } }).some((problem) => problem.path === "outputBinding.slots"));
});

void test("a plugin block needs its source to be written", () => {
  const result = readTileset(SAMPLE);
  if (!result.ok) throw new Error(JSON.stringify(result.problems));
  const noSource = writeTileset(result.tileset);
  ok(!noSource.ok && noSource.problems[0]!.path === "pluginData");
});
