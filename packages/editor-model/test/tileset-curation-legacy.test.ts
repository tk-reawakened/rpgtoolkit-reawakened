import { deepEqual, equal, match, ok } from "node:assert/strict";
import { test } from "node:test";
import {
  expandTileToRgba,
  expandSingleTileToRgba,
  readSingleTile,
  readTileset,
  tilesetDetail,
  writeTileset,
  type TilesetTile,
} from "@tk-reawakened/core";
import {
  dedupeLegacyTiles,
  deleteLegacyTile,
  exportLegacyGph,
  importLegacyGphBatch,
  insertLegacyBlankTile,
  insertLegacyTile,
  matchLegacyGphReferences,
  moveLegacyTile,
  openLegacyTilesetDraft,
  readCurationGph,
  writeLegacyTilesetDraft,
  type LegacyGphDonor,
  type LegacyTilesetDraft,
} from "../src/tileset-curation-legacy.ts";

function tile(detailCode: number, first: readonly number[] = []): TilesetTile {
  const detail = tilesetDetail(detailCode)!;
  const pixels = new Uint8Array(detail.size * detail.size * detail.bytesPerPixel);
  if (detail.bytesPerPixel === 3) {
    for (let i = 0; i < pixels.length; i += 3) {
      pixels[i] = 0;
      pixels[i + 1] = 1;
      pixels[i + 2] = 2;
    }
  } else pixels.fill(255);
  pixels.set(first);
  return { pixels };
}

function bytes(version: 20 | 30, detailCode: number, tiles: readonly TilesetTile[], residue: readonly number[] = []): Uint8Array {
  const encoded = writeTileset({ version, detail: tilesetDetail(detailCode)!, tiles, residue: new Uint8Array(residue) });
  if (!encoded.ok) throw new Error(encoded.error.message);
  return encoded.value;
}

function draft(path: string, data: Uint8Array): LegacyTilesetDraft {
  const opened = openLegacyTilesetDraft(path, data);
  if (!opened.ok) throw new Error(opened.error.message);
  return opened.value;
}

function output(value: LegacyTilesetDraft): Uint8Array {
  const encoded = writeLegacyTilesetDraft(value);
  if (!encoded.ok) throw new Error(encoded.error.message);
  return encoded.value;
}

function model(value: Uint8Array) {
  const parsed = readTileset(value);
  if (!parsed.ok) throw new Error(parsed.error.message);
  return parsed.value;
}

function gph(detail: number, count: number, sample: number, compression: 0 | 1 = 1): Uint8Array {
  const lines = ["RPGTLKIT TILE", "2", "0", String(detail), String(compression)];
  if (compression === 1) lines.push(String(count), String(sample));
  else for (let index = 0; index < count; index += 1) lines.push(String(sample));
  return new TextEncoder().encode(`${lines.join("\r\n")}\r\n`);
}

function imported(target: LegacyTilesetDraft, path: string, data: Uint8Array, at = 1): LegacyTilesetDraft {
  const result = importLegacyGphBatch(target, [{ path, bytes: data }], at);
  if (!result.ok) throw new Error(result.error.message);
  return result.value;
}

test("wildcard matching is ASCII-insensitive and returns normalized code-unit path order", () => {
  deepEqual(
    matchLegacyGphReferences(["Tiles/z/G.GPH", "Tiles/A.gph", "Tiles/b.gph", "Tiles/b/x.gph", "Tiles/a.TST"], "tiles/*.GPH"),
    ["Tiles/A.gph", "Tiles/b.gph", "Tiles/b/x.gph", "Tiles/z/G.GPH"],
  );
  deepEqual(matchLegacyGphReferences(["a/x.gph", "a/xy.gph", "b/x.gph"], "a/?.GPH"), ["a/x.gph"]);
  deepEqual(matchLegacyGphReferences(["Tiles\\sub\\X.gph"], "tiles/*.gph"), ["Tiles/sub/X.gph"]);
  deepEqual(matchLegacyGphReferences(["Tiles/sub/X.gph"], "tiles\\*.gph"), ["Tiles/sub/X.gph"]);
});

test("opening validates path extension, version and detail together", () => {
  for (const [path, data] of [
    ["Tiles/wrong-version.tst", bytes(30, 6, [tile(6)])],
    ["Tiles/wrong-version.iso", bytes(20, 150, [tile(150)])],
    ["Tiles/wrong-detail.tst", bytes(20, 150, [tile(150)])],
    ["Tiles/wrong-detail.iso", bytes(30, 1, [tile(1)])],
  ] as const) {
    const opened = openLegacyTilesetDraft(path, data);
    if (opened.ok) throw new Error(`expected extension/version/detail refusal for ${path}`);
  }
});

test("insert, forward/backward final-position moves, delete and first-survivor dedupe use independent slot expectations", () => {
  const a = tile(6, [1]);
  const b = tile(6, [2]);
  const c = tile(6, [3]);
  const source = draft("Tiles/set.tst", bytes(20, 6, [a, b, c, a]));
  const target = draft("Tiles/dest.tst", bytes(20, 6, [b], [9, 8]));
  const inserted = insertLegacyTile(target, source, 3, 1);
  if (!inserted.ok) throw new Error(inserted.error.message);
  deepEqual([...model(output(inserted.value)).tiles.map((item) => item.pixels[0])], [3, 2]);
  let moved = moveLegacyTile(inserted.value, 1, 2);
  if (!moved.ok) throw new Error(moved.error.message);
  deepEqual([...model(output(moved.value)).tiles.map((item) => item.pixels[0])], [2, 3]);
  moved = moveLegacyTile(moved.value, 2, 1);
  if (!moved.ok) throw new Error(moved.error.message);
  deepEqual([...model(output(moved.value)).tiles.map((item) => item.pixels[0])], [3, 2]);
  const cleaned = dedupeLegacyTiles(source);
  if (!cleaned.ok) throw new Error(cleaned.error.message);
  deepEqual([...model(output(cleaned.value)).tiles.map((item) => item.pixels[0])], [1, 2, 3]);
  const deleted = deleteLegacyTile(cleaned.value, 2);
  if (!deleted.ok) throw new Error(deleted.error.message);
  deepEqual([...model(output(deleted.value)).tiles.map((item) => item.pixels[0])], [1, 3]);
  deepEqual([...model(output(inserted.value)).residue], [9, 8]);
  deepEqual([...model(output(source)).tiles.map((item) => item.pixels[0])], [1, 2, 3, 1]);
});

test("empty results retain their own residue and unchanged output is byte exact", () => {
  const saved = bytes(20, 6, [tile(6, [12])], [6, 5, 4]);
  const original = draft("Tiles/empty.tst", saved);
  deepEqual(output(original), saved);
  const removed = deleteLegacyTile(original, 1);
  if (!removed.ok) throw new Error(removed.error.message);
  const reopened = model(output(removed.value));
  equal(reopened.tiles.length, 0);
  deepEqual([...reopened.residue], [6, 5, 4]);
});

test("TST copies matching details and converts palette variants exactly or refuses missing colours", () => {
  const source3 = draft("Tiles/source.tst", bytes(20, 3, [tile(3, [1])]));
  const target3 = draft("Tiles/target.tst", bytes(20, 3, [tile(3, [2])]));
  const exact = insertLegacyTile(target3, source3, 1, 2);
  if (!exact.ok) throw new Error(exact.error.message);
  deepEqual([...model(output(exact.value)).tiles[1]!.pixels.slice(0, 2)], [1, 255]);

  const source4 = draft("Tiles/source16.tst", bytes(20, 4, [tile(4, [1])]));
  const target6 = draft("Tiles/target16.tst", bytes(20, 6, [tile(6, [2])]));
  const converted = insertLegacyTile(target6, source4, 1, 2);
  if (!converted.ok) throw new Error(converted.error.message);
  equal(model(output(converted.value)).tiles[1]!.pixels[0], 1);

  const target5 = draft("Tiles/target32.tst", bytes(20, 5, [tile(5, [2])]));
  const paletteConversion = insertLegacyTile(target5, source3, 1, 2);
  if (!paletteConversion.ok) throw new Error(paletteConversion.error.message);
  equal(model(output(paletteConversion.value)).tiles[1]!.pixels[0], 1);
  const unrepresentable = draft("Tiles/unrepresentable.tst", bytes(20, 3, [tile(3, [20])]));
  const refused = insertLegacyTile(target5, unrepresentable, 1, 2);
  if (refused.ok) throw new Error("expected unrepresentable palette colour refusal");
  equal(refused.error.donorPath, "Tiles/unrepresentable.tst");
  equal(refused.error.donorIndex, 1);
  deepEqual(output(target5), bytes(20, 5, [tile(5, [2])]));
});

test("TST to ISO uses permanent asymmetric conversion and reports the actual donor tile index", () => {
  const asymmetric = tile(1);
  asymmetric.pixels.set([10, 20, 30, 20, 40, 60], 0);
  asymmetric.pixels.set([30, 48, 70, 40, 80, 100], 32 * 3);
  const collision = tile(1);
  collision.pixels.set([0, 0, 1], 0);
  collision.pixels.set([0, 8, 9], 32 * 3);
  const source = draft("Tiles/asymmetric.tst", bytes(20, 1, [asymmetric, collision]));
  const target = draft("Tiles/dest.iso", bytes(30, 150, [tile(150)]));
  const good = insertLegacyTile(target, source, 1, 1);
  if (!good.ok) throw new Error(good.error.message);
  const outputModel = model(output(good.value));
  equal(outputModel.tiles.length, 2);
  const preview = expandTileToRgba(outputModel, 0);
  if (!preview.ok) throw new Error(preview.error.message);
  deepEqual([...preview.value.slice(31 * 32 * 4, 31 * 32 * 4 + 4)], [22, 44, 60, 255]);
  deepEqual([...preview.value.slice(32 * 32 * 4, 32 * 32 * 4 + 4)], [26, 42, 62, 255]);
  const refusal = insertLegacyTile(target, source, 2, 1);
  if (refusal.ok) throw new Error("expected opaque ISO key collision refusal");
  equal(refusal.error.donorPath, "Tiles/asymmetric.tst");
  equal(refusal.error.donorIndex, 2);
  equal(refusal.error.path, "Tiles/asymmetric.tst");

  const isoDonor = draft("Tiles/source.iso", bytes(30, 150, [tile(150, [7, 8, 9])]));
  const isoCopy = insertLegacyTile(target, isoDonor, 1, 1);
  if (!isoCopy.ok) throw new Error(isoCopy.error.message);
  deepEqual([...model(output(isoCopy.value)).tiles[0]!.pixels], [...model(output(isoDonor)).tiles[0]!.pixels]);
  const tstTarget = draft("Tiles/forbidden.tst", bytes(20, 1, [tile(1)]));
  const inverse = insertLegacyTile(tstTarget, isoDonor, 1, 1);
  if (inverse.ok) throw new Error("expected ISO-to-TST refusal");
});

test("zero, exact 32767 and overflow boundaries do not partially alter drafts", () => {
  const empty = draft("Tiles/zero.tst", bytes(20, 6, []));
  const blank = insertLegacyBlankTile(empty, 1);
  if (!blank.ok) throw new Error(blank.error.message);
  deepEqual([...model(output(blank.value)).tiles[0]!.pixels], [...tile(6).pixels]);
  equal(blank.value.tileCount, 1);
  const sample = tile(6);
  const fullBytes = bytes(20, 6, Array.from({ length: 32_767 }, () => sample));
  const full = draft("Tiles/full.tst", fullBytes);
  equal(full.tileCount, 32_767);
  const failed = insertLegacyBlankTile(full, 32_768);
  if (failed.ok) throw new Error("expected tile-count overflow refusal");
  equal(full.tileCount, 32_767);
  equal(full.changed, false);
  deepEqual(output(full), fullBytes);
  const afterRefusal = deleteLegacyTile(full, 1);
  if (!afterRefusal.ok) throw new Error(afterRefusal.error.message);
  equal(model(output(afterRefusal.value)).tiles.length, 32_766);
});

test("GPH strict RLE validation is all-or-nothing and preserves COLORREF detail 4/6 pixels", () => {
  const target = draft("Tiles/import.tst", bytes(20, 6, [tile(6)]));
  const malformed = [
    new TextEncoder().encode("RPGTLKIT TILE\n2junk\n0\n2\n1\n256\n-1\n"),
    new TextEncoder().encode("RPGTLKIT TILE\n2\n0\n2\n1\n256\n"),
    new TextEncoder().encode("RPGTLKIT TILE\n2\n0\n2\n1\n256\n-1\n1\n-1\n"),
    gph(2, 257, -1),
    gph(2, 255, -1),
    gph(2, 255, 0, 0),
    gph(2, 256, 16_777_216),
    gph(5, 1_024, 16),
  ];
  for (const [index, candidate] of malformed.entries()) {
    const rejected = importLegacyGphBatch(target, [{ path: `Tiles/bad-${index}.gph`, bytes: candidate }], 1);
    if (rejected.ok) throw new Error(`expected malformed GPH ${index} refusal`);
    equal(rejected.error.path, `Tiles/bad-${index}.gph`);
    deepEqual(output(target), bytes(20, 6, [tile(6)]));
  }
  const colorRef = 168 * 65_536;
  const good = imported(target, "Tiles/valid.gph", gph(6, 256, colorRef));
  const parsed = model(output(good));
  equal(parsed.tiles[0]!.pixels[0], 1);
  equal(parsed.tiles[1]!.pixels[0], 255);
  const detail4 = imported(good, "Tiles/detail4.gph", gph(4, 256, colorRef), 3);
  equal(model(output(detail4)).tiles[2]!.pixels[0], 1);
  const badExtension = importLegacyGphBatch(target, [{ path: "Tiles/not-gph.tst", bytes: gph(2, 256, -1) }], 1);
  if (badExtension.ok) throw new Error("expected GPH extension refusal");
  const preview = expandSingleTileToRgba({ magic: "RPGTLKIT TILE", major: 2, minor: 0, detail: 6, compression: 1, width: 16, height: 16, pixels: Array.from({ length: 256 }, (_, index) => index === 0 ? colorRef : -1) });
  if (!preview.ok) throw new Error("expected runtime COLORREF expansion");
  deepEqual([...preview.value.slice(0, 4)], [0, 0, 168, 255]);
});

test("uncompressed GPH diagnostics locate the extra token or physical end of input", () => {
  const target = draft("Tiles/target.tst", bytes(20, 2, [tile(2)]));
  const path = "Tiles/invalid.gph";
  const header = "RPGTLKIT TILE\r\n\r\n2\r\n0\r\n2\r\n0\r\n";
  for (const [input, line, problem] of [
    [`${header}${"-1\r\n".repeat(256)}\r\n-1\r\n`, 264, /extra sample at line 264/],
    [`${header}${"-1\r\n".repeat(255)}\r\n`, 263, /missing sample at end of input at line 263/],
  ] as const) {
    const inputBytes = new TextEncoder().encode(input);
    const imported = importLegacyGphBatch(target, [{ path, bytes: inputBytes }], 1);
    ok(!imported.ok);
    equal(imported.error.path, path);
    equal(imported.error.offset, line);
    match(imported.error.message, problem);
    const repaired = readCurationGph(inputBytes, path);
    ok(!repaired.ok);
    match(repaired.error.message, problem);
  }
});

test("GPH batch conversion errors identify the actual incompatible donor", () => {
  const target = draft("Tiles/destination.tst", bytes(20, 1, [tile(1)]));
  const donors: readonly LegacyGphDonor[] = [
    { path: "Tiles/first.gph", bytes: gph(1, 1_024, -1) },
    { path: "Tiles/incompatible.gph", bytes: gph(2, 256, -1) },
  ];
  const result = importLegacyGphBatch(target, donors, 2);
  ok(!result.ok);
  equal(result.error.path, "Tiles/incompatible.gph");
  equal(result.error.donorPath, "Tiles/incompatible.gph");
  equal(result.error.donorIndex, 1);
  match(result.error.message, /destination Tiles\/destination\.tst/);
  deepEqual(output(target), bytes(20, 1, [tile(1)]));
});

test("truncated RLE GPH diagnostics report the physical EOF line", () => {
  const target = draft("Tiles/destination.tst", bytes(20, 2, [tile(2)]));
  const path = "Tiles/truncated.gph";
  const truncated = new TextEncoder().encode("RPGTLKIT TILE\r\n2\r\n0\r\n2\r\n1\r\n256\r\n");
  const result = importLegacyGphBatch(target, [{ path, bytes: truncated }], 1);
  ok(!result.ok);
  equal(result.error.path, path);
  equal(result.error.donorPath, path);
  equal(result.error.offset, 7);
  match(result.error.message, /missing RLE value after line 6 at end of input at line 7/);
});
test("16×16 GPH imports retain asymmetric diamond positions and transparency in ISO", () => {
  const target = draft("Tiles/single.iso", bytes(30, 150, []));
  const samples = Array.from({ length: 256 }, (_, index) => {
    const x = Math.floor(index / 16), y = index % 16;
    if (x < 8 && y >= 8) return 10 + 20 * 256 + 230 * 65_536;
    if (x >= 8 && y < 8) return 230 + 40 * 256 + 10 * 65_536;
    return -1;
  });
  const source = new TextEncoder().encode(`RPGTLKIT TILE\n2\n0\n2\n0\n${samples.join("\n")}\n`);
  const result = imported(target, "Tiles/single.gph", source);
  const converted = model(output(result));
  const preview = expandTileToRgba(converted, 0);
  if (!preview.ok) throw new Error(preview.error.message);
  const rgba = preview.value;
  // The lower-left source quadrant becomes the diamond's left arm, not its right arm.
  deepEqual([...rgba.slice((16 * 32 + 16) * 4, (16 * 32 + 16) * 4 + 4)], [10, 20, 230, 255]);
  deepEqual([...rgba.slice((48 * 32 + 16) * 4, (48 * 32 + 16) * 4 + 4)], [230, 40, 10, 255]);
  equal(rgba[(32 * 32 + 8) * 4 + 3], 0);
  equal(rgba[(32 * 32 + 24) * 4 + 3], 0);
  equal(rgba[3], 0);
});

test("GPH batches refuse key collision and incompatible sizes without publishing prior donors", () => {
  const target = draft("Tiles/key.tst", bytes(20, 1, [tile(1)]));
  const keyColorRef = 0 + 256 + 2 * 65_536;
  const donors: readonly LegacyGphDonor[] = [
    { path: "Tiles/ok.gph", bytes: gph(1, 1_024, -1) },
    { path: "Tiles/collision.gph", bytes: gph(1, 1_024, keyColorRef) },
  ];
  const collision = importLegacyGphBatch(target, donors, 2);
  if (collision.ok) throw new Error("expected key collision refusal");
  equal(collision.error.donorPath, "Tiles/collision.gph");
  equal(collision.error.donorIndex, 1);
  deepEqual(output(target), bytes(20, 1, [tile(1)]));

  const wrongSize = importLegacyGphBatch(target, [{ path: "Tiles/large.gph", bytes: gph(2, 256, -1) }], 1);
  if (wrongSize.ok) throw new Error("expected stored-size refusal");
});

test("GPH exports reopen at both stored sizes with exact pixels and transparency", () => {
  for (const detail of [2, 1]) {
    const size = detail === 2 ? 16 : 32;
    const block = tile(detail);
    if (detail === 2) block.pixels[0] = 21;
    else block.pixels.set([21, 22, 23], 0);
    const sourceBytes = bytes(20, detail, [block]);
    const opened = draft(`Tiles/size-${size}.tst`, sourceBytes);
    const expected = expandTileToRgba(model(sourceBytes), 0);
    if (!expected.ok) throw new Error(expected.error.message);
    const encoded = exportLegacyGph(opened, 1);
    if (!encoded.ok) throw new Error(encoded.error.message);
    const parsed = readSingleTile(encoded.value);
    if (!parsed.ok) throw new Error(parsed.error.message);
    equal(parsed.value.detail, detail);
    equal(parsed.value.compression, 1);
    const expanded = expandSingleTileToRgba(parsed.value);
    if (!expanded.ok) throw new Error(expanded.error.message);
    const expectedPixels = expected.value.slice();
    for (let offset = 0; offset < expectedPixels.length; offset += 4) {
      if (expectedPixels[offset + 3] === 0) {
        expectedPixels[offset] = 0;
        expectedPixels[offset + 1] = 0;
        expectedPixels[offset + 2] = 0;
      }
    }
    deepEqual([...expanded.value], [...expectedPixels]);
    equal(expanded.value[3], 255);
    deepEqual([...expanded.value.slice(4, 8)], [0, 0, 0, 0]);
  }
  const iso = draft("Tiles/no-export.iso", bytes(30, 150, [tile(150)]));
  const refused = exportLegacyGph(iso, 1);
  if (refused.ok) throw new Error("expected ISO export refusal");
});

