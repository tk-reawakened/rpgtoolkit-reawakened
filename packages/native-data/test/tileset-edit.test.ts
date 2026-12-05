import { deepEqual, equal, notEqual, ok } from "node:assert/strict";
import test from "node:test";
import { isSeq, parseDocument } from "yaml";
import { editTilesetSource } from "../src/tileset-edit.ts";
import { readTileset, writeTileset } from "../src/tileset.ts";

const source = (tiles: string, slots: string, ending = "\n"): string => [
  "contract: tileset",
  "version: 1.0.0-pre.2",
  "name: Meadow",
  "expects: {projection: 2d, cellSize: [32, 32]}",
  `tiles: ${tiles}`,
  "terrains: []",
  "outputBinding:",
  "  target: Tiles/meadow.tst",
  "  detail: 1",
  `  slots: ${slots}`,
  "pluginData:",
  "  com.example.weather:",
  "    version: 1.0.0",
  "    data: {future: 1.10} # opaque source",
  "",
].join(ending);

void test("block palette reorder moves exact source records with CRLF and opaque comments intact", () => {
  const input = source(
    "\r\n  - { tile: Tiles/a.tkrtle } # alpha\r\n  - { tile: Tiles/b.tkrtle } # beta\r\n",
    "\r\n    - {slot: 1, tile: Tiles/a.tkrtle}\r\n    - {slot: 2, tile: Tiles/b.tkrtle}\r\n",
    "\r\n",
  );
  const expected = input.replace(
    "  - { tile: Tiles/a.tkrtle } # alpha\r\n  - { tile: Tiles/b.tkrtle } # beta\r\n",
    "  - { tile: Tiles/b.tkrtle } # beta\r\n  - { tile: Tiles/a.tkrtle } # alpha\r\n",
  );
  const result = editTilesetSource(input, { members: ["Tiles/b.tkrtle", "Tiles/a.tkrtle"], appendSlots: [], retireTilePaths: [] });
  ok(result.ok, result.ok ? "" : JSON.stringify(result.problems));
  equal(result.text, expected);
  ok(result.text.includes("pluginData:\r\n  com.example.weather:\r\n    version: 1.0.0\r\n    data: {future: 1.10} # opaque source\r\n"));
  const parsed = readTileset(input);
  ok(parsed.ok);
  const valueModel = { ...parsed.tileset };
  delete valueModel.pluginData;
  delete valueModel.pluginSource;
  const valueReprint = writeTileset(valueModel);
  ok(valueReprint.ok);
  notEqual(valueReprint.text, expected, "value reprint must not satisfy exact source preservation");
  const tree = parseDocument(input);
  const sequence = tree.get("tiles", true);
  ok(isSeq(sequence));
  sequence.items.reverse();
  notEqual(tree.toString(), expected, "parsed-tree reprint must not satisfy exact source preservation");
});

void test("block palette reorder preserves destination terminators and the no-final-newline convention", () => {
  for (const ending of ["\n", "\r\n"]) {
    const first = "  - {tile: 'Tiles/a.tkrtle'} # alpha";
    const last = '  - {tile: "Tiles/b.tkrtle"}';
    const header = source("[]", "[{slot: 1, tile: Tiles/a.tkrtle}, {slot: 2, tile: Tiles/b.tkrtle}]", ending)
      .replace(`tiles: []${ending}`, "");
    const input = `${header}tiles:${ending}${first}${ending}${last}`;
    const expected = `${header}tiles:${ending}${last}${ending}${first}`;
    const result = editTilesetSource(input, { members: ["Tiles/b.tkrtle", "Tiles/a.tkrtle"], appendSlots: [], retireTilePaths: [] });
    ok(result.ok, result.ok ? "" : JSON.stringify(result.problems));
    equal(result.text, expected);
    ok(!result.text.endsWith("\n"), "the input's missing final newline must remain missing");
    deepEqual(result.tileset.tiles.map(({ tile }) => tile), ["Tiles/b.tkrtle", "Tiles/a.tkrtle"]);
    ok(result.text.includes("    data: {future: 1.10} # opaque source"));
  }
});

void test("retiring a cel-first animated allocation keeps its sequence marker and source comments", () => {
  const input = source(
    "\n  - {tile: Tiles/a.tkrtle}\n  - {tile: Tiles/copy.tkrtle}\n",
    "\n    - cel: walk # retired animation note\n      slot: 2\n      tile: Tiles/copy.tkrtle\n    - cel: idle # keep other animation\n      slot: 1\n      tile: Tiles/a.tkrtle\n",
  );
  const expected = input
    .replace("  - {tile: Tiles/copy.tkrtle}\n", "")
    .replace(
      "    - cel: walk # retired animation note\n      slot: 2\n      tile: Tiles/copy.tkrtle\n",
      "    -  # retired animation note\n      slot: 2\n      reserved: true\n",
    );
  const result = editTilesetSource(input, {
    members: ["Tiles/a.tkrtle"], appendSlots: [], retireTilePaths: ["Tiles/copy.tkrtle"],
  });
  ok(result.ok, result.ok ? "" : JSON.stringify(result.problems));
  equal(result.text, expected);
  deepEqual(result.tileset.outputBinding.slots, [
    { slot: 2, reserved: true },
    { slot: 1, tile: "Tiles/a.tkrtle", cel: "idle" },
  ]);
  equal(Math.max(...result.tileset.outputBinding.slots.map(({ slot }) => slot)), 2);
  ok(result.text.includes("    - cel: idle # keep other animation\n      slot: 1\n      tile: Tiles/a.tkrtle\n"));
});

void test("flow palette reorder and copied-member/slot insertion preserve the surrounding flow spelling", () => {
  const flow = source(
    "[{tile: Tiles/a.tkrtle}, {tile: Tiles/b.tkrtle}]",
    "[{slot: 1, tile: Tiles/a.tkrtle}, {slot: 2, tile: Tiles/b.tkrtle}]",
  );
  const expectedFlow = flow.replace(
    "[{tile: Tiles/a.tkrtle}, {tile: Tiles/b.tkrtle}]",
    "[{tile: Tiles/b.tkrtle}, {tile: Tiles/a.tkrtle}]",
  );
  const reordered = editTilesetSource(flow, { members: ["Tiles/b.tkrtle", "Tiles/a.tkrtle"], appendSlots: [], retireTilePaths: [] });
  ok(reordered.ok);
  equal(reordered.text, expectedFlow);

  const copiedFlow = editTilesetSource(flow, {
    members: ["Tiles/a.tkrtle", "Tiles/new.tkrtle", "Tiles/b.tkrtle"],
    appendSlots: [{ slot: 3, tile: "Tiles/new.tkrtle" }],
    retireTilePaths: [],
  });
  ok(copiedFlow.ok);
  const expectedCopiedFlow = flow
    .replace(
      "[{tile: Tiles/a.tkrtle}, {tile: Tiles/b.tkrtle}]",
      "[{tile: Tiles/a.tkrtle}, {\"tile\":\"Tiles/new.tkrtle\"}, {tile: Tiles/b.tkrtle}]",
    )
    .replace(
      "[{slot: 1, tile: Tiles/a.tkrtle}, {slot: 2, tile: Tiles/b.tkrtle}]",
      "[{slot: 1, tile: Tiles/a.tkrtle}, {slot: 2, tile: Tiles/b.tkrtle}, {\"slot\":3,\"tile\":\"Tiles/new.tkrtle\"}]",
    );
  equal(copiedFlow.text, expectedCopiedFlow);

  const block = source(
    "\n  - {tile: Tiles/a.tkrtle} # original\n  - {tile: Tiles/b.tkrtle}\n",
    "\n    - {slot: 1, tile: Tiles/a.tkrtle}\n    - {slot: 2, reserved: true} # tombstone\n",
  );
  const copied = editTilesetSource(block, {
    members: ["Tiles/a.tkrtle", "Tiles/new.tkrtle", "Tiles/b.tkrtle"],
    appendSlots: [{ slot: 3, tile: "Tiles/new.tkrtle" }],
    retireTilePaths: [],
  });
  ok(copied.ok, copied.ok ? "" : JSON.stringify(copied.problems));
  ok(copied.text.includes('  - {"tile":"Tiles/new.tkrtle"}\n'));
  ok(copied.text.includes('    - {"slot":3,"tile":"Tiles/new.tkrtle"}\n'));
  ok(copied.text.includes("    - {slot: 2, reserved: true} # tombstone\n"));
  equal(copied.tileset.outputBinding.slots.at(-1)?.slot, 3);
});

for (const position of ["first", "middle", "last"] as const) {
  void test(`retiring the ${position} flow member preserves adjacent comments`, () => {
    const prefix = "[\n  # Keep both surviving members, in source spelling\n  ";
    const a = "{ tile: 'Tiles/a.tkrtle' }";
    const b = '{tile: "Tiles/b.tkrtle"}';
    const copy = "{tile: Tiles/copy.tkrtle}";
    const between = " # About a, with a literal comma\n  # About b, also with a comma\n  ";
    const suffix = " # About b's pixels\n]";
    const [tiles, expectedTiles] = position === "first"
      ? [`${prefix}${copy},\n  # About a\n  ${a},${between}${b}${suffix}`,
        `${prefix}\n  # About a\n  ${a},${between}${b}${suffix}`]
      : position === "middle"
      ? [`${prefix}${a},${between}${copy},\n  # Keep this note before b\n  ${b}${suffix}`,
        `${prefix}${a},${between}\n  # Keep this note before b\n  ${b}${suffix}`]
      : [`${prefix}${a},${between}${b},${suffix.slice(0, -1)}  ${copy}\n]`,
        `${prefix}${a},${between}${b}${suffix.slice(0, -1)}  \n]`];
    const slots = "[{slot: 1, tile: Tiles/a.tkrtle}, {slot: 2, tile: Tiles/b.tkrtle}, {slot: 3, tile: Tiles/copy.tkrtle}]";
    const input = source(tiles, slots);
    const expected = source(expectedTiles, slots.replace("tile: Tiles/copy.tkrtle", "reserved: true"));
    const result = editTilesetSource(input, {
      members: ["Tiles/a.tkrtle", "Tiles/b.tkrtle"], appendSlots: [], retireTilePaths: ["Tiles/copy.tkrtle"],
    });
    ok(result.ok, result.ok ? "" : JSON.stringify(result.problems));
    equal(result.text, expected);
    deepEqual(result.tileset.tiles.map(({ tile }) => tile), ["Tiles/a.tkrtle", "Tiles/b.tkrtle"]);
    deepEqual(result.tileset.outputBinding.slots.at(-1), { slot: 3, reserved: true });
  });
}

void test("retiring a copied member tombstones its allocation without truncating high-water or cel comments", () => {
  const input = source(
    "\n  - {tile: Tiles/a.tkrtle}\n  - {tile: Tiles/copy.tkrtle}\n",
    "\n    - {slot: 1, tile: Tiles/a.tkrtle}\n    - slot: 2\n      tile: Tiles/copy.tkrtle\n      cel: walk # keep cel annotation\n",
  );
  const result = editTilesetSource(input, {
    members: ["Tiles/a.tkrtle"], appendSlots: [], retireTilePaths: ["Tiles/copy.tkrtle"],
  });
  ok(result.ok, result.ok ? "" : JSON.stringify(result.problems));
  equal(result.tileset.outputBinding.slots.length, 2);
  deepEqual(result.tileset.outputBinding.slots[1], { slot: 2, reserved: true });
  ok(result.text.includes("    - slot: 2\n      reserved: true\n      # keep cel annotation\n"));
  ok(!result.text.includes("cel: walk"));
});

void test("retiring flow JSON slot rows preserves quoted field syntax", () => {
  const input = source(
    "\n  - {tile: Tiles/a.tkrtle}\n  - {tile: Tiles/copy.tkrtle}\n",
    "\n    - {\"slot\":1,\"tile\":\"Tiles/a.tkrtle\"}\n    - {\"slot\":2,\"tile\":\"Tiles/copy.tkrtle\"}\n",
  );
  const result = editTilesetSource(input, {
    members: ["Tiles/a.tkrtle"], appendSlots: [], retireTilePaths: ["Tiles/copy.tkrtle"],
  });
  ok(result.ok, result.ok ? "" : JSON.stringify(result.problems));
  ok(result.text.includes('    - {"slot":2,"reserved":true}\n'));
});

void test("allocation appending refuses a high-water mark that would overflow signed slots", () => {
  const rows = Array.from({ length: 32767 }, (_, index) => JSON.stringify(index === 0
    ? { slot: 1, tile: "Tiles/a.tkrtle" }
    : { slot: index + 1, reserved: true })).join(",");
  const input = source("[{tile: Tiles/a.tkrtle}]", `[${rows}]`);
  const result = editTilesetSource(input, {
    members: ["Tiles/a.tkrtle", "Tiles/new.tkrtle"],
    appendSlots: [{ slot: 32768, tile: "Tiles/new.tkrtle" }],
    retireTilePaths: [],
  });
  ok(!result.ok, result.ok ? "unexpectedly accepted overflow" : JSON.stringify(result.problems));
  ok(result.problems.some(({ message }) => message.includes("signed output-slot limit")), JSON.stringify(result.problems));
});
