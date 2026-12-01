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
test("T-36 pixel transforms preserve tile bounds and implement diagonal cuts, skew and wrap-scroll", () => {
  const red = rgba(250, 0, 0);
  const green = rgba(0, 250, 0);
  const blue = rgba(0, 0, 250);
  const yellow = rgba(250, 250, 0);
  const clear = rgba(0, 0, 0, 0);
  const source = tile(2, 2, [red, green, blue, yellow].flat());
  deepEqual(applyChanges(source, tilesetArtTransform(source, "rotate-90-clockwise")), [blue, red, yellow, green].flat());
  deepEqual(applyChanges(source, tilesetArtTransform(source, "rotate-180")), [yellow, blue, green, red].flat());
  deepEqual(applyChanges(source, tilesetArtTransform(source, "rotate-90-counterclockwise")), [green, yellow, red, blue].flat());
  deepEqual(applyChanges(source, tilesetArtTransform(source, "mirror-horizontal")), [green, red, yellow, blue].flat());
  deepEqual(applyChanges(source, tilesetArtTransform(source, "flip-vertical")), [blue, yellow, red, green].flat());
  deepEqual(applyChanges(source, tilesetArtTransform(source, "cut-upper-left")), [clear, green, blue, yellow].flat());
  deepEqual(applyChanges(source, tilesetArtTransform(source, "cut-upper-right")), [red, clear, blue, yellow].flat());
  deepEqual(applyChanges(source, tilesetArtTransform(source, "cut-lower-left")), [red, green, clear, yellow].flat());
  deepEqual(applyChanges(source, tilesetArtTransform(source, "cut-lower-right")), [red, green, blue, clear].flat());
  deepEqual(applyChanges(source, tilesetArtTransform(source, "skew-right-wrap")), [red, green, yellow, blue].flat());
  deepEqual(applyChanges(source, tilesetArtTransform(source, "skew-left-wrap")), [red, green, yellow, blue].flat());
  deepEqual(applyChanges(source, tilesetArtTransform(source, "skew-right-broken")), [red, green, clear, blue].flat());
  deepEqual(applyChanges(source, tilesetArtTransform(source, "skew-left-broken")), [red, green, yellow, clear].flat());
  deepEqual(applyChanges(source, tilesetArtScroll(source, "east", 1)), [green, red, yellow, blue].flat());
  deepEqual(applyChanges(source, tilesetArtScroll(source, "west", 1)), [green, red, yellow, blue].flat());
  deepEqual(applyChanges(source, tilesetArtScroll(source, "north", 1)), [blue, yellow, red, green].flat());
  deepEqual(applyChanges(source, tilesetArtScroll(source, "south", 1)), [blue, yellow, red, green].flat());
  equal(tilesetArtTransform(tile(2, 1, [red, green].flat()), "rotate-180").length, 0);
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
  ]);
  let clears = 0;
  let transform = "";
  const clear = TILESET_ART_COMMANDS.definitions.find(({ id }) => id === "tilesetArt.clear");
  const rotate = TILESET_ART_COMMANDS.definitions.find(({ id }) => id === "tilesetArt.rotateClockwise");
  if (clear === undefined || rotate === undefined) throw new Error("Tile action command is missing");
  const context = {
    enabled: true,
    selected: "pencil" as const,
    select: () => undefined,
    clear: () => { clears += 1; },
    transform: (operation: string) => { transform = operation; },
    scroll: () => undefined,
  };
  clear.run(context);
  rotate.run(context);
  equal(clears, 1);
  equal(transform, "rotate-90-clockwise");
});
