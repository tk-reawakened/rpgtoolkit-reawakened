import { deepEqual, equal, ok } from "node:assert/strict";
import { test } from "node:test";
import { assetKey, createEmptyBoard, isInsideIsoDiamond, tilesetDetail, writeBoard, writeTileset } from "@tk-reawakened/core";
import { runTracerScene, type TracerScene } from "../src/index.ts";

const COLOR = [73, 119, 151] as const;
const BOARD_PATH = "Boards/tile-grabber-runner.brd";
const rgbaAt = (pixels: Uint8Array, width: number, x: number, y: number): number[] => {
  const offset = (y * width + x) * 4;
  return [...pixels.subarray(offset, offset + 4)];
};

function tilesetBytes(kind: "tst32" | "tst16" | "iso"): Uint8Array {
  const size = kind === "tst16" ? 16 : 32;
  const detail = tilesetDetail(kind === "iso" ? 150 : kind === "tst16" ? 2 : 1);
  if (detail === undefined) throw new Error("missing tileset detail");
  const pixels = new Uint8Array(size * size * 3);
  if (kind === "iso") {
    let packed = 0;
    for (let x = 0; x < 64; x += 1) for (let y = 0; y < 32; y += 1) {
      if (!isInsideIsoDiamond(x, y)) continue;
      pixels.set(COLOR, packed++ * 3);
    }
    if (packed !== 1024) throw new Error(`expected 1024 ISO pixels, got ${packed}`);
  } else {
    for (let x = 0; x < size; x += 1) for (let y = 0; y < size; y += 1) {
      const offset = (x * size + y) * 3;
      pixels.set(COLOR, offset);
    }
    pixels.set([0, 1, 2], 0);
  }
  const encoded = writeTileset({
    version: kind === "iso" ? 30 : 20,
    detail,
    tiles: [{ pixels }],
    residue: new Uint8Array(),
  });
  if (!encoded.ok) throw new Error(encoded.error.message);
  return encoded.value;
}

function runTileset(kind: "tst32" | "tst16" | "iso") {
  const file = kind === "iso" ? "Tiles/import.iso" : `Tiles/import-${kind}.tst`;
  const boardModel = {
    ...createEmptyBoard(),
    sizeX: 1,
    sizeY: 1,
    sizeL: 1,
    coordType: kind === "iso" ? 1 : 0,
    lut: ["", `${file.slice("Tiles/".length)}1`],
    layerTitles: ["", ""],
    tileMatrix: [1],
    tileRuns: [{ lutIndex: 1, count: 1, marker: false }],
  };
  const board = writeBoard(boardModel);
  if (!board.ok) throw new Error(board.error.message);
  const scene: TracerScene = {
    schema: 1,
    name: `tile-grabber-${kind}`,
    boardFiles: [BOARD_PATH, file],
    ambient: [0, 0, 0],
    view: {
      viewport: [64, 32],
      camera: [0, 0],
      include: { shading: false, images: false, sprites: false },
    },
    tick: 0,
  };
  return runTracerScene(scene, new Map([[BOARD_PATH, board.value], [file, tilesetBytes(kind)]]));
}

test("normal runner renders imported 32×32 TST and exact transparency", () => {
  const result = runTileset("tst32");
  equal(result.error, null);
  equal(result.pixels.length, 64 * 32 * 4);
  const texture = result.textures.get(assetKey("Tiles/import-tst32.tst"));
  ok(texture);
  equal(texture.rgba[3], 0);
  deepEqual(rgbaAt(result.pixels, 64, 16, 0), [0, 0, 0, 255]);
  deepEqual(rgbaAt(result.pixels, 64, 17, 0), [...COLOR, 255]);
});

test("normal runner renders imported ISO diamond pixels and leaves its exterior transparent", () => {
  const result = runTileset("iso");
  equal(result.error, null);
  const texture = result.textures.get(assetKey("Tiles/import.iso"));
  ok(texture);
  equal(rgbaAt(texture.rgba, texture.w, 0, 0)[3], 0);
  deepEqual(rgbaAt(result.pixels, 64, 0, 0), [0, 0, 0, 255]);
  deepEqual(rgbaAt(result.pixels, 64, 31, 15), [...COLOR, 255]);
});

test("normal runner doubles every stored 16×16 pixel to four output pixels", () => {
  const result = runTileset("tst16");
  equal(result.error, null);
  const texture = result.textures.get(assetKey("Tiles/import-tst16.tst"));
  ok(texture);
  for (const [x, y] of [[18, 2], [19, 2], [18, 3], [19, 3]] as const) {
    deepEqual(rgbaAt(result.pixels, 64, x, y), [...COLOR, 255]);
  }
});
