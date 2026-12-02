import { deepEqual, equal } from "node:assert/strict";
import { test } from "node:test";
import { TILESET_ART_COMMANDS } from "../src/tileset-art-commands.ts";
import { tilesetArtFill, tilesetArtGesturePixels, tilesetArtReplace, tilesetArtSample, tilesetArtScroll, tilesetArtTransform, type PixelRgba } from "../src/tileset-art-tools.ts";
import type { TilesetArtTile } from "../src/tileset-art-document.ts";

const rgba = (r: number, g: number, b: number, a = 255): PixelRgba => [r, g, b, a];
function tile(width: number, height: number, pixels: readonly number[]): TilesetArtTile { return { width, height, pixels }; }
function applyChanges(source: TilesetArtTile, changes: ReturnType<typeof tilesetArtTransform>): number[] {
  const pixels = [...source.pixels];
  for (const { x, y, rgba: color } of changes) pixels.splice((y * source.width + x) * 4, 4, ...color);
  return pixels;
}
test("T-36 drawing shapes use inclusive endpoints and reference raster pixels", () => {
  deepEqual(tilesetArtGesturePixels("line", [1, 1], [4, 2], 6, 5), [[1, 1], [2, 1], [3, 2], [4, 2]]);
  deepEqual(tilesetArtGesturePixels("rectangle", [4, 3], [1, 1], 6, 5), [
    [1, 1], [2, 1], [3, 1], [4, 1], [1, 3], [2, 3], [3, 3], [4, 3], [1, 2], [4, 2],
  ]);
  deepEqual(tilesetArtGesturePixels("ellipse-filled", [1, 1], [5, 5], 6, 6), [
    [1, 3], [2, 3], [3, 3], [4, 3], [5, 3],
    [1, 4], [2, 4], [3, 4], [4, 4], [5, 4],
    [1, 2], [2, 2], [3, 2], [4, 2], [5, 2],
    [2, 5], [3, 5], [4, 5], [2, 1], [3, 1], [4, 1],
  ]);
  deepEqual(tilesetArtGesturePixels("line", [0, 0], [8, 0], 4, 4), [[0, 0], [1, 0], [2, 0], [3, 0]]);
  deepEqual(tilesetArtGesturePixels("rectangle", [2, 2], [2, 2], 4, 4), [[2, 2]]);
  deepEqual(tilesetArtGesturePixels("line", [0.5, 0], [3, 0], 4, 4), []);
});

test("T-36 fill stops at different pixels and changes only the four-way connected component", () => {
  const red = rgba(220, 0, 0);
  const blue = rgba(0, 0, 220);
  const pixels = [red, red, blue, red, blue, red, red, blue, red, blue, red, red].flat();
  const changes = tilesetArtFill(tile(4, 3, pixels), 0, 0, blue);
  deepEqual(changes.map(({ x, y }) => [x, y]), [[0, 0], [1, 0], [1, 1], [2, 1], [2, 2], [3, 2]]);
  equal(tilesetArtFill(tile(1, 1, red), 0, 0, red).length, 0);
  equal(tilesetArtFill(tile(1, 1, red), -1, 0, blue).length, 0);
});

test("T-36 replace is global to this tile and transparency compares as one color", () => {
  const red = rgba(220, 0, 0);
  const clear = rgba(9, 8, 7, 0);
  const green = rgba(0, 200, 0);
  const source = tile(3, 2, [red, clear, red, clear, red, clear].flat());
  deepEqual(tilesetArtReplace(source, 0, 0, green).map(({ x, y }) => [x, y]), [[0, 0], [2, 0], [1, 1]]);
  deepEqual(tilesetArtReplace(source, 1, 0, green).map(({ x, y }) => [x, y]), [[1, 0], [0, 1], [2, 1]]);
  deepEqual(tilesetArtSample(source, 1, 0), [0, 0, 0, 0]);
  equal(tilesetArtReplace(source, 1, 0, clear).length, 0);
});
test("T-36 pixel transforms preserve bounds, direction, multi-pixel scroll, and wrap periods", () => {
  const colors = Array.from({ length: 9 }, (_, index) => rgba(index + 1, 0, 0));
  const source = tile(3, 3, colors.flat());
  const clear = rgba(0, 0, 0, 0);
  const expected = (...indices: readonly (number | null)[]) => indices.flatMap((index) => index === null ? clear : colors[index]!);
  const run = (operation: Parameters<typeof tilesetArtTransform>[1]) => applyChanges(source, tilesetArtTransform(source, operation));
  deepEqual(run("rotate-90-clockwise"), expected(6, 3, 0, 7, 4, 1, 8, 5, 2));
  deepEqual(run("rotate-180"), expected(8, 7, 6, 5, 4, 3, 2, 1, 0));
  deepEqual(run("rotate-90-counterclockwise"), expected(2, 5, 8, 1, 4, 7, 0, 3, 6));
  deepEqual(run("mirror-horizontal"), expected(2, 1, 0, 5, 4, 3, 8, 7, 6));
  deepEqual(run("flip-vertical"), expected(6, 7, 8, 3, 4, 5, 0, 1, 2));
  deepEqual(run("cut-upper-left"), expected(null, null, 2, null, 4, 5, 6, 7, 8));
  deepEqual(run("cut-upper-right"), expected(0, null, null, 3, 4, null, 6, 7, 8));
  deepEqual(run("cut-lower-left"), expected(0, 1, 2, null, 4, 5, null, null, 8));
  deepEqual(run("cut-lower-right"), expected(0, 1, 2, 3, 4, null, 6, null, null));
  deepEqual(run("skew-right-wrap"), expected(0, 1, 2, 5, 3, 4, 7, 8, 6));
  deepEqual(run("skew-left-wrap"), expected(0, 1, 2, 4, 5, 3, 8, 6, 7));
  deepEqual(run("skew-right-broken"), expected(0, 1, 2, null, 3, 4, null, null, 6));
  deepEqual(run("skew-left-broken"), expected(0, 1, 2, 4, 5, null, 8, null, null));
  deepEqual(applyChanges(source, tilesetArtScroll(source, "north", 2)), expected(6, 7, 8, 0, 1, 2, 3, 4, 5));
  deepEqual(applyChanges(source, tilesetArtScroll(source, "south", 2)), expected(3, 4, 5, 6, 7, 8, 0, 1, 2));
  deepEqual(applyChanges(source, tilesetArtScroll(source, "east", 2)), expected(1, 2, 0, 4, 5, 3, 7, 8, 6));
  deepEqual(applyChanges(source, tilesetArtScroll(source, "west", 2)), expected(2, 0, 1, 5, 3, 4, 8, 6, 7));
  equal(tilesetArtScroll(source, "east", 3).length, 0, "a full wrap period is a no-op");
  equal(tilesetArtScroll(source, "north", 0).length, 0, "zero-pixel scroll is invalid");
  equal(tilesetArtTransform(tile(2, 1, [rgba(1, 0, 0), rgba(2, 0, 0)].flat()), "rotate-180").length, 0);
});

test("T-36 transform and scroll actions are stable shared commands", () => {
  deepEqual(TILESET_ART_COMMANDS.definitions.map(({ id }) => id), [
    "tilesetArt.selectPencil", "tilesetArt.selectEraser", "tilesetArt.selectDropper", "tilesetArt.selectFill",
    "tilesetArt.selectReplace", "tilesetArt.selectLine", "tilesetArt.selectRectangle", "tilesetArt.selectFilledRectangle",
    "tilesetArt.selectEllipse", "tilesetArt.selectFilledEllipse", "tilesetArt.rotateClockwise", "tilesetArt.rotate180",
    "tilesetArt.rotateCounterclockwise", "tilesetArt.mirrorHorizontal", "tilesetArt.flipVertical",
    "tilesetArt.cutUpperLeft", "tilesetArt.cutUpperRight", "tilesetArt.cutLowerLeft", "tilesetArt.cutLowerRight",
    "tilesetArt.skewRightWrap", "tilesetArt.skewLeftWrap", "tilesetArt.skewRightBroken", "tilesetArt.skewLeftBroken",
    "tilesetArt.scrollNorth", "tilesetArt.scrollSouth", "tilesetArt.scrollEast", "tilesetArt.scrollWest", "tilesetArt.clear",
    "tilesetArt.openEffects", "tilesetArt.importImage", "tilesetArt.exportIso",
  ]);
  let clears = 0;
  let transform = "";
  const clear = TILESET_ART_COMMANDS.definitions.find(({ id }) => id === "tilesetArt.clear");
  const rotate = TILESET_ART_COMMANDS.definitions.find(({ id }) => id === "tilesetArt.rotateClockwise");
  const scrollEast = TILESET_ART_COMMANDS.definitions.find(({ id }) => id === "tilesetArt.scrollEast");
  if (clear === undefined || rotate === undefined || scrollEast === undefined) throw new Error("Tile action command is missing");
  const canScroll = scrollEast.enabled;
  if (canScroll === undefined) throw new Error("Scroll action has no enabled guard");
  const context = {
    enabled: true,
    transformEnabled: true,
    scrollEnabled: true,
    selected: "pencil" as const,
    select: () => undefined,
    clear: () => { clears += 1; },
    transform: (operation: string) => { transform = operation; },
    scroll: () => undefined,
    previewOpen: false,
    openEffects: () => undefined,
    imageImportAvailable: true,
    imageImportEnabled: true,
    openImageImport: () => undefined,
    isoExportAvailable: true,
    exportIso: () => undefined,
  };
  equal(canScroll({ ...context, scrollEnabled: false }), "Enter a whole wrap-scroll amount between 1 and the tile width");
  equal(canScroll({ ...context, transformEnabled: false }), "The tileset cannot be edited now");
  clear.run(context);
  rotate.run(context);
  equal(clears, 1);
  equal(transform, "rotate-90-clockwise");
});
