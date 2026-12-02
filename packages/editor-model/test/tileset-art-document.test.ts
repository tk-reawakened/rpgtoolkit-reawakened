import { deepEqual, equal, ok } from "node:assert/strict";
import { test } from "node:test";
import { createMemoryPlatformServices } from "@tk-reawakened/platform-services/testing";
import { DOS_PALETTE, readTileset, tilesetDetail, writeTileset } from "@tk-reawakened/core";
import { createDocumentIdentity } from "../src/identity.ts";
import { retireSavedDocumentUndo } from "../src/binary-document.ts";
import { createTilesetArtDocument, openTilesetArtDocument, tilesetArtCodec, type AppendTilesetTileCommand, type PaintTilesetPixelsCommand, type PaintTilesetSheetPixelsCommand, type TransformTilesetPixelsCommand } from "../src/tileset-art-document.ts";

const PATH = "Tiles/art.tst";
const identity = createDocumentIdentity("memory-project", PATH);
const storage = createMemoryPlatformServices();

function bytesOf(detailCode: number, pixels: readonly Uint8Array[], residue = new Uint8Array([0xde, 0xad])): Uint8Array {
  const detail = tilesetDetail(detailCode);
  ok(detail);
  const written = writeTileset({ version: 20, detail, tiles: pixels.map((tile) => ({ pixels: tile })), residue });
  ok(written.ok);
  return written.value;
}

function open(bytes: Uint8Array) {
  const result = createTilesetArtDocument(storage.fs, identity, bytes);
  ok(result.ok);
  return result.document;
}
function append(size: 16 | 32, rgba: readonly number[]): AppendTilesetTileCommand {
  return { type: "append-tileset-tile", size, rgba };
}


function paint(changes: PaintTilesetPixelsCommand["changes"], tile = 0): PaintTilesetPixelsCommand {
  return { type: "paint-tileset-pixels", tile, changes };
}

function paintSheet(changes: PaintTilesetSheetPixelsCommand["changes"]): PaintTilesetSheetPixelsCommand {
  return { type: "paint-tileset-sheet-pixels", changes };
}

function transform(operation: TransformTilesetPixelsCommand["operation"], tile = 0): TransformTilesetPixelsCommand {
  return { type: "transform-tileset-pixels", tile, operation };
}
test("appending converts reviewed RGBA row-major pixels to exact legacy bytes and saves as one undoable edit", async () => {
  const oldTile = new Uint8Array(32 * 32 * 3).fill(41);
  const original = bytesOf(1, [oldTile]);
  const host = createMemoryPlatformServices({ files: { [PATH]: original } });
  const opened = await openTilesetArtDocument(host.fs, identity);
  ok(opened.ok);
  const doc = opened.document;
  const rgba = new Array<number>(32 * 32 * 4).fill(0);
  const firstColor = (5 * 32 + 2) * 4;
  rgba[firstColor] = 90;
  rgba[firstColor + 1] = 80;
  rgba[firstColor + 2] = 70;
  rgba[firstColor + 3] = 255;
  const secondColor = (9 * 32 + 7) * 4;
  rgba[secondColor] = 12;
  rgba[secondColor + 1] = 34;
  rgba[secondColor + 2] = 56;
  rgba[secondColor + 3] = 255;
  const command = append(32, rgba);
  const result = doc.apply(command);
  ok(result.ok);
  equal(doc.getSnapshot().tileSize, 32);
  equal(doc.getSnapshot().tiles.length, 2);
  equal(doc.getSnapshot().edits.length, 1);

  const expected = new Uint8Array(32 * 32 * 3);
  for (let pixel = 0; pixel < 32 * 32; pixel += 1) expected.set([0, 1, 2], pixel * 3);
  expected.set([90, 80, 70], (2 * 32 + 5) * 3);
  expected.set([12, 34, 56], (7 * 32 + 9) * 3);
  const savedModel = readTileset(doc.serialize());
  ok(savedModel.ok);
  deepEqual(savedModel.value.tiles[0]!.pixels, oldTile);
  deepEqual(savedModel.value.tiles[1]!.pixels, expected);
  deepEqual(savedModel.value.residue, new Uint8Array([0xde, 0xad]));

  ok(doc.undo(result.editId).ok);
  deepEqual(doc.serialize(), original);
  ok(doc.redo(result.editId).ok);
  ok((await doc.save()).ok);
  const savedBytes = await host.fs.read(PATH);
  ok(savedBytes.ok);
  deepEqual(savedBytes.value, doc.serialize());

  const emptySixteenOriginal = bytesOf(2, []);
  const emptyHost = createMemoryPlatformServices({ files: { [PATH]: emptySixteenOriginal } });
  const emptyOpened = await openTilesetArtDocument(emptyHost.fs, identity);
  ok(emptyOpened.ok);
  const emptySixteen = emptyOpened.document;
  equal(emptySixteen.getSnapshot().tileSize, 16);
  equal(emptySixteen.getSnapshot().tiles.length, 0);
  const blank = append(16, new Array<number>(16 * 16 * 4).fill(0));
  ok(tilesetArtCodec.isCommand(blank));
  const blankResult = emptySixteen.apply(blank);
  ok(blankResult.ok);
  equal(emptySixteen.getSnapshot().edits.length, 1);
  const blankSaved = readTileset(emptySixteen.serialize());
  ok(blankSaved.ok);
  const expectedBlank = new Uint8Array(16 * 16 * 3);
  for (let pixel = 0; pixel < 16 * 16; pixel += 1) expectedBlank.set([0, 1, 2], pixel * 3);
  deepEqual(blankSaved.value.tiles[0]!.pixels, expectedBlank);
  ok(emptySixteen.undo(blankResult.editId).ok);
  deepEqual(emptySixteen.serialize(), emptySixteenOriginal);
  ok(emptySixteen.redo(blankResult.editId).ok);
  ok((await emptySixteen.save()).ok);
  const emptyStored = await emptyHost.fs.read(PATH);
  ok(emptyStored.ok);
  deepEqual(emptyStored.value, emptySixteen.serialize());

});

test("append history captures the crop and never joins another edit's gesture", () => {
  const doc = open(bytesOf(2, []));
  const rgba = new Array<number>(16 * 16 * 4).fill(0);
  rgba.splice(0, 4, 90, 80, 70, 255);
  const options = { coalesce: "same-tool" };
  const command = append(16, rgba);
  const first = doc.apply(command, options);
  ok(first.ok);

  rgba[3] = 127;
  const invalid = doc.apply(command, options);
  ok(!invalid.ok);
  equal(invalid.rejection.message, "TST pixels cannot represent partial alpha.");

  rgba.splice(0, 4, 12, 34, 56, 255);
  const second = doc.apply(command, options);
  ok(second.ok);
  ok(doc.undo(second.editId).ok);
  deepEqual(doc.getSnapshot().tiles.map((tile) => tile.pixels.slice(0, 4)), [[90, 80, 70, 255]]);
  rgba.fill(0);
  ok(doc.redo(second.editId).ok);
  deepEqual(doc.getSnapshot().tiles.map((tile) => tile.pixels.slice(0, 4)), [[90, 80, 70, 255], [12, 34, 56, 255]]);
});

test("append refusals leave the tileset and history unchanged", () => {
  const mismatchBytes = bytesOf(1, []);
  const mismatchDoc = open(mismatchBytes);
  const mismatch = mismatchDoc.apply(append(16, new Array<number>(16 * 16 * 4).fill(0)));
  ok(!mismatch.ok);
  equal(mismatchDoc.getSnapshot().tiles.length, 0);

  const partial = new Array<number>(32 * 32 * 4).fill(0);
  partial[3] = 127;
  const alphaBytes = bytesOf(1, []);
  const alphaDoc = open(alphaBytes);
  ok(!alphaDoc.apply(append(32, partial)).ok);

  const key = new Array<number>(32 * 32 * 4).fill(0);
  const keyBytes = bytesOf(1, []);
  key[0] = 0;
  key[1] = 1;
  key[2] = 2;
  key[3] = 255;
  const keyDoc = open(keyBytes);
  ok(!keyDoc.apply(append(32, key)).ok);

  const indexed = new Array<number>(32 * 32 * 4).fill(0);
  const indexedBytes = bytesOf(3, []);
  indexed[0] = 1;
  indexed[1] = 2;
  indexed[2] = 3;
  indexed[3] = 255;
  const indexedDoc = open(indexedBytes);

  ok(!indexedDoc.apply(append(32, indexed)).ok);

  for (const [doc, original] of [
    [mismatchDoc, mismatchBytes],
    [alphaDoc, alphaBytes],
    [keyDoc, keyBytes],
    [indexedDoc, indexedBytes],
  ] as const) {
    deepEqual(doc.serialize(), original);
    equal(doc.getSnapshot().tiles.length, 0);
    equal(doc.getSnapshot().edits.length, 0);
    equal(doc.getSnapshot().canUndo, false);
  }

  const parsed = readTileset(bytesOf(1, []));
  ok(parsed.ok);
  const storedTile = { pixels: new Uint8Array(32 * 32 * 3) };
  const full = { ...parsed.value, tiles: new Array(32_767).fill(storedTile) };
  const limitCommand = append(32, new Array<number>(32 * 32 * 4).fill(0));
  const unchanged = tilesetArtCodec.apply(full, limitCommand);
  equal(unchanged, full);
  equal(unchanged.tiles.length, 32_767);
  ok(tilesetArtCodec.refuse(unchanged, limitCommand, full) !== null);
  const almostFull = { ...parsed.value, tiles: new Array(32_766).fill(storedTile) };
  const atLimit = tilesetArtCodec.apply(almostFull, limitCommand);
  equal(atLimit.tiles.length, 32_767);
  equal(atLimit.tiles[0], storedTile);
});


test("TST pixel fields are row-major and one gesture saves through the original encoding", () => {
  const firstTile = new Uint8Array(32 * 32 * 3);
  const secondTile = new Uint8Array(32 * 32 * 3);
  for (let x = 0; x < 32; x += 1) for (let y = 0; y < 32; y += 1) {
    const at = (x * 32 + y) * 3;
    firstTile.set([x, y, (x + y) & 255], at);
    secondTile.set([17, 29, 43], at);
  }
  const residue = new Uint8Array([0xde, 0xad]);
  const original = bytesOf(1, [firstTile, secondTile], residue);
  const doc = open(original);
  const snapshot = doc.getSnapshot();
  equal(snapshot.tiles[0]!.width, 32);
  const viewAt = (3 * 32 + 7) * 4;
  deepEqual(snapshot.tiles[0]!.pixels.slice(viewAt, viewAt + 4), [7, 3, 10, 255]);

  const accepted = doc.apply(paint([{ x: 7, y: 3, rgba: [90, 80, 70, 255] }]));
  ok(accepted.ok);
  equal(doc.getSnapshot().edits.length, 1);
  const saved = readTileset(doc.serialize());
  ok(saved.ok);
  deepEqual(Array.from(saved.value.tiles[0]!.pixels.slice((7 * 32 + 3) * 3, (7 * 32 + 3) * 3 + 3)), [90, 80, 70]);
  deepEqual(saved.value.tiles[1]!.pixels, secondTile);
  deepEqual(saved.value.residue, residue);
  equal(saved.value.version, 20);
  equal(saved.value.detail.code, 1);
  ok(doc.undo(accepted.editId).ok);
  deepEqual(doc.serialize(), original);
});

test("a cross-cell sheet gesture changes stable legacy slots atomically and undoes as one edit", () => {
  const firstTile = new Uint8Array(32 * 32 * 3);
  const secondTile = new Uint8Array(32 * 32 * 3);
  const original = bytesOf(1, [firstTile, secondTile]);
  const doc = open(original);
  const accepted = doc.apply(paintSheet([
    { tile: 0, x: 31, y: 31, rgba: [9, 8, 7, 255] },
    { tile: 1, x: 0, y: 0, rgba: [6, 5, 4, 255] },
  ]));
  ok(accepted.ok);
  equal(doc.getSnapshot().edits.length, 1);
  const saved = readTileset(doc.serialize());
  ok(saved.ok);
  deepEqual(Array.from(saved.value.tiles[0]!.pixels.slice((31 * 32 + 31) * 3, (31 * 32 + 31) * 3 + 3)), [9, 8, 7]);
  deepEqual(Array.from(saved.value.tiles[1]!.pixels.slice(0, 3)), [6, 5, 4]);
  ok(doc.undo(accepted.editId).ok);
  deepEqual(doc.serialize(), original);

  const rejected = doc.apply(paintSheet([
    { tile: 0, x: 1, y: 1, rgba: [9, 8, 7, 255] },
    { tile: 1, x: 32, y: 0, rgba: [6, 5, 4, 255] },
  ]));
  ok(!rejected.ok);
  deepEqual(doc.serialize(), original);
  equal(doc.getSnapshot().edits.length, 0);
});

test("16-pixel and indexed details retain exact storage colors and transparency", () => {
  for (const code of [2, 3, 4, 5, 6]) {
    const detail = tilesetDetail(code);
    ok(detail);
    const raw = new Uint8Array(detail.size * detail.size * detail.bytesPerPixel);
    const doc = open(bytesOf(code, [raw]));
    const color: readonly [number, number, number, number] = detail.bytesPerPixel === 3
      ? [19, 83, 161, 255]
      : [DOS_PALETTE[3]!, DOS_PALETTE[4]!, DOS_PALETTE[5]!, 255];
    ok(doc.apply(paint([
      { x: 3, y: 7, rgba: color },
      { x: 2, y: 4, rgba: [19, 23, 29, 0] },
    ])).ok, `detail ${code} accepts its exact representable colors`);
    const tile = doc.getSnapshot().tiles[0]!;
    equal(tile.width, detail.size);
    equal(tile.height, detail.size);
    deepEqual(tile.pixels.slice((7 * detail.size + 3) * 4, (7 * detail.size + 3) * 4 + 4), color);
    equal(tile.pixels[(4 * detail.size + 2) * 4 + 3], 0);
    const expected = raw.slice();
    if (detail.bytesPerPixel === 3) {
      expected.set(color.slice(0, 3), (3 * detail.size + 7) * 3);
      expected.set([0, 1, 2], (2 * detail.size + 4) * 3);
    } else {
      expected[3 * detail.size + 7] = 1;
      expected[2 * detail.size + 4] = 255;
    }
    deepEqual(doc.serialize(), bytesOf(code, [expected]), `detail ${code} preserves its legacy bytes`);
  }
});

test("an unrepresentable pixel gesture is refused without changing bytes or history", () => {
  const doc = open(bytesOf(1, [new Uint8Array(32 * 32 * 3)]));
  const original = doc.serialize();
  const partialAlpha = doc.apply(paint([{ x: 2, y: 4, rgba: [9, 8, 7, 128] }]));
  ok(!partialAlpha.ok);
  const opaqueKey = doc.apply(paint([{ x: 2, y: 4, rgba: [0, 1, 2, 255] }]));
  ok(!opaqueKey.ok);
  const outOfBounds = doc.apply(paint([{ x: 2, y: 4, rgba: [9, 8, 7, 128] }, { x: 32, y: 0, rgba: [0, 0, 0, 255] }]));
  ok(!outOfBounds.ok);
  deepEqual(doc.serialize(), original);
  equal(doc.getSnapshot().edits.length, 0);
  equal(doc.getSnapshot().canUndo, false);
});

test("a visual no-op on duplicate indexed colors preserves the existing palette index", () => {
  const detail = tilesetDetail(3);
  ok(detail);
  let duplicate = -1;
  for (let a = 0; a < 255 && duplicate < 0; a += 1) {
    for (let b = a + 1; b < 255; b += 1) {
      const atA = a * 3;
      const atB = b * 3;
      if (DOS_PALETTE[atA] === DOS_PALETTE[atB] && DOS_PALETTE[atA + 1] === DOS_PALETTE[atB + 1] && DOS_PALETTE[atA + 2] === DOS_PALETTE[atB + 2]) { duplicate = b; break; }
    }
  }
  ok(duplicate >= 0);
  const duplicateAt = duplicate * 3;
  const rgb = [DOS_PALETTE[duplicateAt], DOS_PALETTE[duplicateAt + 1], DOS_PALETTE[duplicateAt + 2]] as const;
  const indices = new Uint8Array(32 * 32).fill(duplicate);
  const original = bytesOf(3, [indices]);
  const doc = open(original);
  const result = doc.apply(paint([{ x: 5, y: 9, rgba: [rgb[0]!, rgb[1]!, rgb[2]!, 255] }]));
  ok(!result.ok);
  deepEqual(doc.serialize(), original);
  equal(doc.getSnapshot().edits.length, 0);
});

test("registered raw-byte transforms preserve duplicate indexed colors and exact undo bytes", () => {
  const detail = tilesetDetail(3);
  ok(detail);
  let duplicate = -1;
  for (let a = 0; a < 255 && duplicate < 0; a += 1) {
    for (let b = a + 1; b < 255; b += 1) {
      const atA = a * 3;
      const atB = b * 3;
      if (DOS_PALETTE[atA] === DOS_PALETTE[atB] && DOS_PALETTE[atA + 1] === DOS_PALETTE[atB + 1] && DOS_PALETTE[atA + 2] === DOS_PALETTE[atB + 2]) {
        duplicate = b;
        break;
      }
    }
  }
  ok(duplicate >= 0, "the DOS palette has at least one duplicate RGB entry");
  const indices = new Uint8Array(detail.size * detail.size);
  for (let x = 0; x < detail.size; x += 1) {
    for (let y = 0; y < detail.size; y += 1) indices[x * detail.size + y] = (x + y) % 2 === 0 ? 0 : duplicate;
  }
  const original = bytesOf(3, [indices]);
  const doc = open(original);
  const command = transform({ type: "transform", transform: "rotate-90-clockwise" });
  ok(tilesetArtCodec.isCommand(command), "the raw transform is a valid internal document command");
  const result = doc.apply(command);
  ok(result.ok);
  const expected = new Uint8Array(indices.length);
  for (let x = 0; x < detail.size; x += 1) {
    for (let y = 0; y < detail.size; y += 1) expected[x * detail.size + y] = indices[y * detail.size + detail.size - 1 - x]!;
  }
  const saved = readTileset(doc.serialize());
  ok(saved.ok);
  deepEqual(saved.value.tiles[0]!.pixels, expected, "each pixel's stored palette index follows its source position");
  ok(saved.value.tiles[0]!.pixels.includes(duplicate), "the duplicate palette index is still present after rotation");
  ok(doc.undo(result.editId).ok);
  deepEqual(doc.serialize(), original, "undo restores the exact input bytes and residue");
});

test("the transform command boundary rejects malformed operations", () => {
  const command = transform({ type: "transform", transform: "rotate-180" });
  ok(tilesetArtCodec.isCommand(command));
  ok(!tilesetArtCodec.isCommand({ ...command, operation: { type: "transform", transform: "rotate-45" } }));
  ok(!tilesetArtCodec.isCommand({ ...command, operation: { type: "scroll", direction: ["north"], amount: 1 } }));
  ok(!tilesetArtCodec.isCommand({ ...command, operation: { type: "scroll", direction: "north", amount: 33 } }));
  ok(!tilesetArtCodec.isCommand({ ...command, operation: { type: "scroll", direction: "north", amount: 0 } }));
});

test("direct apply rejects invalid scroll amounts, including during coalescing", () => {
  const pixels = new Uint8Array(32 * 32).fill(7);
  pixels[0] = 8;
  const original = bytesOf(3, [pixels]);
  const doc = open(original);
  const invalid = transform({ type: "scroll", direction: "east", amount: 0 });
  const result = doc.apply(invalid);
  ok(!result.ok);
  deepEqual(doc.serialize(), original);
  equal(doc.getSnapshot().edits.length, 0);

  const valid = transform({ type: "transform", transform: "mirror-horizontal" });
  ok(doc.apply(valid, { coalesce: "tile-transform" }).ok);
  const afterTransform = doc.serialize();
  const coalesced = doc.apply(invalid, { coalesce: "tile-transform" });
  ok(!coalesced.ok);
  deepEqual(doc.serialize(), afterTransform);
  equal(doc.getSnapshot().edits.length, 1);
  deepEqual(doc.getSnapshot().edits[0]?.command, valid);
});

test("the command boundary rejects malformed, sparse, and oversized pixel gestures", () => {
  const valid = { type: "paint-tileset-pixels", tile: 0, changes: [{ x: 0, y: 0, rgba: [1, 2, 3, 255] }] };
  ok(tilesetArtCodec.isCommand(valid));
  ok(!tilesetArtCodec.isCommand({ ...valid, changes: [{ x: 0, y: 0, rgba: [1n, 2, 3, 255] }] }));
  ok(!tilesetArtCodec.isCommand({ ...valid, changes: new Array(1) }));
  ok(!tilesetArtCodec.isCommand({ ...valid, changes: [{ x: 0, y: 0, rgba: [1, "2", 3, 255] }] }));
  ok(!tilesetArtCodec.isCommand({ ...valid, changes: [{ x: 0.5, y: 0, rgba: [1, 2, 3, 255] }] }));
  ok(!tilesetArtCodec.isCommand({ ...valid, changes: [{ x: 0, y: 0, rgba: [1.5, 2, 3, 255] }] }));
  ok(!tilesetArtCodec.isCommand({ ...valid, changes: [{ x: 0, y: 0, rgba: [256, 2, 3, 255] }] }));
  ok(!tilesetArtCodec.isCommand({ ...valid, changes: [] }));
  ok(!tilesetArtCodec.isCommand({ ...valid, changes: new Array(1025).fill(valid.changes[0]) }));
  const validAppend = append(16, new Array<number>(16 * 16 * 4).fill(0));
  ok(tilesetArtCodec.isCommand(validAppend));
  ok(!tilesetArtCodec.isCommand({ ...validAppend, rgba: new Array(16 * 16 * 4 - 1).fill(0) }));
  const sparseRaster = new Array<number>(16 * 16 * 4);
  sparseRaster[1] = 0;
  ok(!tilesetArtCodec.isCommand({ ...validAppend, rgba: sparseRaster }));
  ok(!tilesetArtCodec.isCommand({ ...validAppend, size: 32 }));
  const fractionalRaster = new Array<number>(16 * 16 * 4).fill(0);
  fractionalRaster[2] = 1.5;
  ok(!tilesetArtCodec.isCommand({ ...validAppend, rgba: fractionalRaster }));
  const oversizedChannel = new Array<number>(16 * 16 * 4).fill(0);
  oversizedChannel[3] = 256;
  ok(!tilesetArtCodec.isCommand({ ...validAppend, rgba: oversizedChannel }));
});

test("ordered recovery retires only its saved edit and preserves later undo and redo across a delayed write", async () => {
  const original = bytesOf(2, [new Uint8Array(16 * 16 * 3).fill(1)]);
  const structuralBytes = bytesOf(2, [new Uint8Array(16 * 16 * 3).fill(2)]);
  const host = createMemoryPlatformServices({ files: { [PATH]: original } });
  let startWrite!: () => void;
  let releaseWrite!: () => void;
  const writeStarted = new Promise<void>((resolve) => { startWrite = resolve; });
  const writeGate = new Promise<void>((resolve) => { releaseWrite = resolve; });
  const documentStorage = {
    readProject: host.fs.readProject.bind(host.fs),
    async writeProject(projectId: string, path: string, bytes: Uint8Array) {
      if (path === PATH) {
        startWrite();
        await writeGate;
      }
      return host.fs.writeProject(projectId, path, bytes);
    },
  };
  const opened = createTilesetArtDocument(documentStorage, identity, original);
  ok(opened.ok);
  const document = opened.document;
  const structural = document.restoreVersion(structuralBytes, "Ordered checkpoint recovery");
  ok(structural.ok);
  const saving = document.save();
  await writeStarted;
  const laterPaint = document.apply(paint([{ x: 0, y: 0, rgba: [255, 0, 0, 255] }]));
  ok(laterPaint.ok);
  const laterRedo = document.apply(paint([{ x: 1, y: 0, rgba: [0, 0, 255, 255] }]));
  ok(laterRedo.ok);
  ok(document.undo(laterRedo.editId).ok);
  try {
    ok(document.getSnapshot().dirty);
  } finally {
    releaseWrite();
  }
  ok((await saving).ok);
  ok(document.getSnapshot().dirty);
  ok(retireSavedDocumentUndo(document, structural.editId));
  deepEqual(document.getSnapshot().edits.map(({ editId }) => editId), [laterPaint.editId]);
  ok(document.getSnapshot().canRedo);
  ok(document.undo(laterPaint.editId).ok);
  deepEqual(document.serialize(), structuralBytes);
  equal(document.getSnapshot().dirty, false);
  ok(document.redo(laterPaint.editId).ok);
  ok(document.getSnapshot().dirty);
  ok(document.redo(laterRedo.editId).ok);
  deepEqual(document.getSnapshot().edits.map(({ editId }) => editId), [laterPaint.editId, laterRedo.editId]);
});

test("ordered recovery does not retire an edit that was undone before retirement", async () => {
  const original = bytesOf(2, [new Uint8Array(16 * 16 * 3)]);
  const structuralBytes = bytesOf(2, [new Uint8Array(16 * 16 * 3).fill(3)]);
  const host = createMemoryPlatformServices({ files: { [PATH]: original } });
  const opened = createTilesetArtDocument(host.fs, identity, original);
  ok(opened.ok);
  const document = opened.document;
  const structural = document.restoreVersion(structuralBytes, "Ordered checkpoint recovery");
  ok(structural.ok);
  ok((await document.save()).ok);
  ok(document.undo(structural.editId).ok);
  const before = document.getSnapshot();
  const bytesBefore = document.serialize();
  equal(retireSavedDocumentUndo(document, structural.editId), false);
  equal(document.getSnapshot(), before);
  deepEqual(document.serialize(), bytesBefore);
});
