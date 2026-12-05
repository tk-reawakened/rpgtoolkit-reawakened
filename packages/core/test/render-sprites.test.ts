import { deepEqual, equal } from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { test } from "node:test";
import {
  assetKey,
  composeBoard,
  createAssetIndex,
  decodeTexture,
  expandTileToRgba,
  hydrateBoard,
  rasterize,
  readTileset,
  tileDimensions,
  PACKAGE_ROOT,
  type AssetKey,
  type DecodedTexture,
  type SpriteDraw,
  type WorldBoard,
} from "../src/index.ts";
import type { RectIndexStats } from "../src/render/rect-index.ts";

const here = dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = join(here, "..", "..", "..");
function buildTilesetTexture(key: AssetKey, bytes: Uint8Array): DecodedTexture {
  const parsed = readTileset(bytes, key);
  if (!parsed.ok) throw new Error(parsed.error.message);
  const model = parsed.value;
  const { width: storedWidth, height: storedHeight } = tileDimensions(model.detail);
  const scale = model.detail.size === 16 ? 2 : 1;
  const tileWidth = storedWidth * scale;
  const tileHeight = storedHeight * scale;
  const rgba = new Uint8Array(tileWidth * model.tiles.length * tileHeight * 4);
  for (let tile = 1; tile <= model.tiles.length; tile += 1) {
    const expanded = expandTileToRgba(model, tile - 1);
    if (!expanded.ok) throw new Error(expanded.error.message);
    for (let y = 0; y < tileHeight; y += 1) {
      for (let x = 0; x < tileWidth; x += 1) {
        const from = (Math.floor(x / scale) * storedHeight + Math.floor(y / scale)) * 4;
        const to = (y * tileWidth * model.tiles.length + (tile - 1) * tileWidth + x) * 4;
        rgba.set(expanded.value.subarray(from, from + 4), to);
      }
    }
  }
  return { w: tileWidth * model.tiles.length, h: tileHeight, rgba };
}

test("S-01c village with item sprite matches oracle PNG sprite pixels exactly through rasterizer", () => {
  const scenePath = join(REPO_ROOT, "golden", "scenes", "S-01c.json");
  const scene = JSON.parse(readFileSync(scenePath, "utf8")) as {
    readonly boardFiles: readonly string[];
    readonly sprites: readonly SpriteDraw[];
    readonly ambient: readonly [number, number, number];
    readonly view: {
      readonly viewport: readonly [number, number];
      readonly camera: readonly [number, number];
      readonly include: { readonly shading: boolean; readonly images: boolean; readonly sprites: boolean };
    };
    readonly tick: number;
  };

  const fileMap = new Map<AssetKey, Uint8Array>();
  for (const file of scene.boardFiles) {
    const bytes = new Uint8Array(readFileSync(join(REPO_ROOT, file)));
    const key = file.includes("/Boards/")
      ? assetKey(`Boards/${file.split("/Boards/")[1] ?? ""}`)
      : file.includes("/Tiles/")
        ? assetKey(`Tiles/${file.split("/Tiles/")[1] ?? ""}`)
        : file.includes("/Bitmap/")
          ? assetKey(`Bitmap/${file.split("/Bitmap/")[1] ?? ""}`)
          : assetKey(file);
    fileMap.set(key, bytes);
  }

  const logicalPaths = Array.from(fileMap.keys());
  const index = createAssetIndex(logicalPaths);
  const boardKey = logicalPaths[0]!;
  const boardBytes = fileMap.get(boardKey)!;

  const hydrated = hydrateBoard(boardKey, boardBytes, index, PACKAGE_ROOT, fileMap, scene.tick);
  if (hydrated.value === null) throw new Error(hydrated.error?.message ?? "hydration failed");
  const board = hydrated.value.board;

  const textures = new Map<AssetKey, DecodedTexture>();
  for (const [key, bytes] of fileMap) {
    if (key.endsWith(".tst") || key.endsWith(".iso")) {
      textures.set(key, buildTilesetTexture(key, bytes));
    }
  }

  const drawList = composeBoard({
    board,
    tick: scene.tick,
    camera: { x: scene.view.camera[0], y: scene.view.camera[1] },
    viewport: { width: scene.view.viewport[0], height: scene.view.viewport[1] },
    alpha: 0,
    include: scene.view.include,
    sprites: scene.sprites,
    assets: textures,
    globalAmbient: { r: scene.ambient[0], g: scene.ambient[1], b: scene.ambient[2] },
  });

  const playerCmd = drawList.commands.find((c) => c.kind === "rect" && c.rect.x === 200 && c.rect.y === 175);
  equal(playerCmd !== undefined, true);
  if (playerCmd?.kind === "rect") {
    deepEqual(playerCmd.rgb, { r: 64, g: 96, b: 224 });
    equal(playerCmd.rect.w, 16);
    equal(playerCmd.rect.h, 16);
  }

  const chestCmd = drawList.commands.find((c) => c.kind === "rect" && c.rect.x === 296 && c.rect.y === 175);
  equal(chestCmd !== undefined, true);
  if (chestCmd?.kind === "rect") {
    deepEqual(chestCmd.rgb, { r: 192, g: 128, b: 32 });
    equal(chestCmd.rect.w, 16);
    equal(chestCmd.rect.h, 16);
  }

  const rendered = rasterize(drawList, textures);
  equal(rendered.error, null);

  const referenceBytes = new Uint8Array(readFileSync(join(REPO_ROOT, "golden", "reference", "S-01c.png")));
  const reference = decodeTexture(referenceBytes, "S-01c.png");
  if (!reference.ok) throw new Error(reference.error.message);

  equal(rendered.width, reference.value.w);
  equal(rendered.height, reference.value.h);

  for (let y = 175; y <= 190; y += 1) {
    for (let x = 200; x <= 215; x += 1) {
      const at = (y * rendered.width + x) * 4;
      const refAt = (y * reference.value.w + x) * 4;
      deepEqual(
        Array.from(rendered.rgba.subarray(at, at + 4)),
        Array.from(reference.value.rgba.subarray(refAt, refAt + 4)),
      );
    }
  }

  for (let y = 175; y <= 190; y += 1) {
    for (let x = 296; x <= 311; x += 1) {
      const at = (y * rendered.width + x) * 4;
      const refAt = (y * reference.value.w + x) * 4;
      deepEqual(
        Array.from(rendered.rgba.subarray(at, at + 4)),
        Array.from(reference.value.rgba.subarray(refAt, refAt + 4)),
      );
    }
  }
});

const baseBoard: WorldBoard = {
  key: assetKey("boards/test.brd"),
  coordType: 0,
  sizeX: 4,
  sizeY: 4,
  sizeL: 2,
  width: 128,
  height: 128,
  background: { r: 10, g: 20, b: 30 },
  ambient: { r: 5, g: 5, b: 5 },
  layers: [
    {
      tiles: Array.from({ length: 16 }, (_, i) => ({
        asset: assetKey("tiles/layer1.tst"),
        tile: i + 1,
      })),
    },
    {
      tiles: Array.from({ length: 16 }, (_, i) => ({
        asset: assetKey("tiles/layer2.tst"),
        tile: i + 1,
      })),
    },
  ],
};

test("R-55 fix: two sprites crossing in y on one layer, moving sprite A last still draws it behind a sprite with greater y", () => {
  const spriteA: SpriteDraw = { id: "a", key: "player", layer: 1, x: 50, y: 40, drawId: 1 };
  const spriteB: SpriteDraw = { id: "b", key: "npc", layer: 1, x: 50, y: 70, drawId: 2 };

  // Sprite A moved last (placed at end of input array):
  // Since A.y (40) < B.y (70), A must draw first (behind B).
  const list1 = composeBoard({
    board: baseBoard,
    tick: 0,
    camera: { x: 0, y: 0 },
    viewport: { width: 128, height: 128 },
    alpha: 0,
    include: { shading: false, images: false, sprites: true },
    sprites: [spriteB, spriteA],
  });

  const rects1 = list1.commands.filter((c) => c.kind === "rect");
  equal(rects1.length, 2);
  // Sprite A rect (y = 40 - 16 = 24) comes before Sprite B rect (y = 70 - 16 = 54)
  equal(rects1[0]?.rect.y, 24);
  equal(rects1[1]?.rect.y, 54);

  // Now sprite A moves past B to y = 90 (> 70). Still placed last in input array:
  const spriteAMoved: SpriteDraw = { ...spriteA, y: 90 };
  const list2 = composeBoard({
    board: baseBoard,
    tick: 0,
    camera: { x: 0, y: 0 },
    viewport: { width: 128, height: 128 },
    alpha: 0,
    include: { shading: false, images: false, sprites: true },
    sprites: [spriteB, spriteAMoved],
  });

  const rects2 = list2.commands.filter((c) => c.kind === "rect");
  equal(rects2.length, 2);
  // Sprite B rect (y = 54) comes before Sprite A rect (y = 90 - 16 = 74)
  equal(rects2[0]?.rect.y, 54);
  equal(rects2[1]?.rect.y, 74);
});

test("drawId tie-breaker: players and items with equal y order strictly by drawId", () => {
  const player: SpriteDraw = { id: "p", key: "player", layer: 1, x: 50, y: 60, drawId: 1 };
  const item: SpriteDraw = { id: "i", key: "chest", layer: 1, x: 50, y: 60, drawId: 2 };

  const list = composeBoard({
    board: baseBoard,
    tick: 0,
    camera: { x: 0, y: 0 },
    viewport: { width: 128, height: 128 },
    alpha: 0,
    include: { shading: false, images: false, sprites: true },
    // Input in reverse order:
    sprites: [item, player],
  });

  const rects = list.commands.filter((c) => c.kind === "rect");
  equal(rects.length, 2);
  // Player (drawId 1) has blueish color (64, 96, 224) and draws first
  deepEqual(rects[0]?.rgb, { r: 64, g: 96, b: 224 });
  // Item (drawId 2) has brownish color (192, 128, 32) and draws second
  deepEqual(rects[1]?.rgb, { r: 192, g: 128, b: 32 });
});

test("layer ordering: each layer's tiles are redrawn over lower-layer sprites, and sprite on higher layer draws on top", () => {
  const lowerSprite: SpriteDraw = { id: "s1", key: "player", layer: 1, x: 30, y: 100, drawId: 1 };
  const higherSprite: SpriteDraw = { id: "s2", key: "npc", layer: 2, x: 30, y: 20, drawId: 2 };

  const list = composeBoard({
    board: baseBoard,
    tick: 0,
    camera: { x: 0, y: 0 },
    viewport: { width: 128, height: 128 },
    alpha: 0,
    include: { shading: false, images: false, sprites: true },
    sprites: [lowerSprite, higherSprite],
  });

  // Commands must be:
  // 1. Fill background
  // 2. Layer 1 tiles (16 blits)
  // 3. Layer 1 sprite (lowerSprite rect)
  // 4. Layer 2 tiles (16 blits) -> drawing over layer 1 sprite!
  // 5. Layer 2 sprite (higherSprite rect)
  equal(list.commands[0]?.kind, "fill");

  const l1TileBlits = list.commands.slice(1, 17);
  for (const cmd of l1TileBlits) {
    equal(cmd.kind, "blit");
    if (cmd.kind === "blit" && "asset" in cmd.source) {
      equal(cmd.source.asset, assetKey("tiles/layer1.tst"));
    }
  }

  const s1Cmd = list.commands[17];
  equal(s1Cmd?.kind, "rect");
  if (s1Cmd?.kind === "rect") {
    equal(s1Cmd.rect.y, 100 - 16);
  }

  const l2TileBlits = list.commands.slice(18, 34);
  for (const cmd of l2TileBlits) {
    equal(cmd.kind, "blit");
    if (cmd.kind === "blit" && "asset" in cmd.source) {
      equal(cmd.source.asset, assetKey("tiles/layer2.tst"));
    }
  }

  const s2Cmd = list.commands[34];
  equal(s2Cmd?.kind, "rect");
  if (s2Cmd?.kind === "rect") {
    equal(s2Cmd.rect.y, 20 - 16);
  }
});

test("under-vector redraw honours attribute flags 1, 2, and 4", () => {
  // Vector polygon from (10, 30) to (60, 40)
  const vectorPoly = [
    { x: 10, y: 30 },
    { x: 60, y: 30 },
    { x: 60, y: 40 },
    { x: 10, y: 40 },
  ];

  // 32x32 sprite at x: 35, y: 60:
  // anchorX = 16, anchorY = 32
  // boardLeft = 19, boardTop = 28. Frame y is 28..60 (overlaps 30..40).
  // Collision base: x is 20..51, y is 60 - 15 = 45..60 (does NOT overlap 30..40).
  const sprite: SpriteDraw = {
    id: "test",
    key: "player",
    layer: 1,
    x: 35,
    y: 60,
    drawId: 1,
    width: 32,
    height: 32,
  };

  // With flag 4 (frame-intersection trigger):
  const boardWithFlag4: WorldBoard = {
    ...baseBoard,
    vectors: [{ points: vectorPoly, attributes: 4, closed: 1, layer: 1, type: 2, handle: "under1" }],
  };
  const listWithFlag4 = composeBoard({
    board: boardWithFlag4,
    tick: 0,
    camera: { x: 0, y: 0 },
    viewport: { width: 128, height: 128 },
    alpha: 0,
    include: { shading: false, images: false, sprites: true },
    sprites: [sprite],
  });
  const spanBlits4 = listWithFlag4.commands.filter((c) => c.kind === "blit" && c.dst.h === 1);
  equal(spanBlits4.length > 0, true);

  // Without flag 4, collision base test fails and no span blits are emitted:
  const boardWithoutFlag4: WorldBoard = {
    ...baseBoard,
    vectors: [{ points: vectorPoly, attributes: 0, closed: 1, layer: 1, type: 2, handle: "under1" }],
  };
  const listWithoutFlag4 = composeBoard({
    board: boardWithoutFlag4,
    tick: 0,
    camera: { x: 0, y: 0 },
    viewport: { width: 128, height: 128 },
    alpha: 0,
    include: { shading: false, images: false, sprites: true },
    sprites: [sprite],
  });
  const spanBlits0 = listWithoutFlag4.commands.filter((c) => c.kind === "blit" && c.dst.h === 1);
  equal(spanBlits0.length, 0);

  // Test Flag 2 (covers all layers below):
  // Under-vector on layer 2 covering (20, 20) to (50, 50). Sprite on layer 1 at (35, 45).
  const underPoly = [
    { x: 20, y: 20 },
    { x: 50, y: 20 },
    { x: 50, y: 50 },
    { x: 20, y: 50 },
  ];
  const spriteL1: SpriteDraw = { id: "l1", key: "player", layer: 1, x: 35, y: 45, drawId: 1 };
  const boardFlag2: WorldBoard = {
    ...baseBoard,
    vectors: [{ points: underPoly, attributes: 2, closed: 1, layer: 2, type: 2, handle: "under2" }],
  };
  const listFlag2 = composeBoard({
    board: boardFlag2,
    tick: 0,
    camera: { x: 0, y: 0 },
    viewport: { width: 128, height: 128 },
    alpha: 0,
    include: { shading: false, images: false, sprites: true },
    sprites: [spriteL1],
  });
  const spanBlitsL2 = listFlag2.commands.filter((c) => c.kind === "blit" && c.dst.h === 1);
  equal(spanBlitsL2.length > 0, true);

  // Test Flag 1 (also covers board background):
  const boardFlag1: WorldBoard = {
    ...baseBoard,
    vectors: [{ points: underPoly, attributes: 1, closed: 1, layer: 1, type: 2, handle: "underBg" }],
  };
  const listFlag1 = composeBoard({
    board: boardFlag1,
    tick: 0,
    camera: { x: 0, y: 0 },
    viewport: { width: 128, height: 128 },
    alpha: 0,
    include: { shading: false, images: false, sprites: true },
    sprites: [spriteL1],
  });
  const bgSpanRects = listFlag1.commands.filter((c) => c.kind === "rect" && c.rect.h === 1 && c.rgb.r === 10 && c.rgb.g === 20 && c.rgb.b === 30);
  equal(bgSpanRects.length > 0, true);
});

test("presentation alpha smoothly interpolates sprite position from prev", () => {
  const sprite: SpriteDraw = {
    id: "moving",
    key: "player",
    layer: 1,
    x: 100,
    y: 100,
    prev: [0, 0],
    drawId: 1,
  };

  const atHalf = composeBoard({
    board: baseBoard,
    tick: 0,
    camera: { x: 0, y: 0 },
    viewport: { width: 128, height: 128 },
    alpha: 0.5,
    include: { shading: false, images: false, sprites: true },
    sprites: [sprite],
  });

  const rectHalf = atHalf.commands.find((c) => c.kind === "rect" && c.rect.w === 16 && c.rect.h === 16);
  equal(rectHalf !== undefined, true);
  // Interpolated pos: x = 0 + (100 - 0)*0.5 = 50, y = 50.
  if (rectHalf?.kind === "rect") {
    // Interpolated pos: x = 0 + (100 - 0)*0.5 = 50, y = 50.
    // Top-left = x - 8 = 42, y - 16 = 34.
    equal(rectHalf.rect.x, 42);
    equal(rectHalf.rect.y, 34);
  }
});
test("sprite frames from tile references and image textures carry key, alpha, blend, and ambient tint", () => {
  const tileSprite: SpriteDraw = {
    id: "tileSprite",
    key: "hero",
    layer: 1,
    x: 64,
    y: 64,
    drawId: 1,
    width: 32,
    height: 32,
    frame: {
      asset: assetKey("tiles/layer1.tst"),
      tile: 5,
      transparent: { r: 0, g: 1, b: 2 },
    },
  };

  const imageSprite: SpriteDraw = {
    id: "imgSprite",
    key: "fx",
    layer: 1,
    x: 64,
    y: 80,
    drawId: 2,
    width: 24,
    height: 24,
    frame: {
      file: "hero.png",
      transparent: { r: 255, g: 0, b: 255 },
    },
    translucency: 180,
    blend: "additive",
  };

  const heroTex: DecodedTexture = { w: 24, h: 24, rgba: new Uint8Array(24 * 24 * 4) };
  const assets = new Map<AssetKey, DecodedTexture>([
    [assetKey("hero.png"), heroTex],
  ]);

  const list = composeBoard({
    board: baseBoard,
    tick: 0,
    camera: { x: 0, y: 0 },
    viewport: { width: 128, height: 128 },
    alpha: 0,
    include: { shading: true, images: false, sprites: true },
    sprites: [tileSprite, imageSprite],
    assets,
    globalAmbient: { r: 10, g: 20, b: 30 },
  });

  const tileBlit = list.commands.find((c) => c.kind === "blit" && "asset" in c.source && c.source.tile === 5);
  equal(tileBlit !== undefined, true);
  if (tileBlit?.kind === "blit") {
    deepEqual(tileBlit.tint, { r: 15, g: 25, b: 35 });
    deepEqual(tileBlit.key, { r: 0, g: 1, b: 2 });
  }

  const imgBlit = list.commands.find((c) => c.kind === "blit" && "asset" in c.source && c.source.asset === assetKey("hero.png"));
  equal(imgBlit !== undefined, true);
  if (imgBlit?.kind === "blit") {
    deepEqual(imgBlit.tint, { r: 15, g: 25, b: 35 });
    deepEqual(imgBlit.key, { r: 255, g: 0, b: 255 });
    equal(imgBlit.alpha, 180);
    equal(imgBlit.blend, "additive");
  }
});

test("E-31: with spriteTranslucency the covered part of a sprite is redrawn translucently over the covering tiles only", () => {
  // A 32x32 sprite on layer 1 standing at (40, 64) covers x 24..56, y 32..64 (anchor bottom-centre).
  const sprite: SpriteDraw = {
    id: "hero", key: "player", layer: 1, x: 40, y: 64, drawId: 1, width: 32, height: 32,
    frame: { asset: assetKey("tiles/hero.tst"), tile: 1, transparent: { r: 0, g: 1, b: 2 } },
  };
  // Layer 2 covers only the cell (1,1) (x 32..63, y 32..63); every other layer-2 cell is empty.
  const covered: WorldBoard = {
    ...baseBoard,
    layers: [
      baseBoard.layers[0]!,
      { tiles: Array.from({ length: 16 }, (_, i) => (i === 5 ? { asset: assetKey("tiles/layer2.tst"), tile: 1 } : null)) },
    ],
  };
  const opaqueTexture: DecodedTexture = { w: 32, h: 32, rgba: new Uint8Array(32 * 32 * 4).fill(255) };
  const assets = new Map<AssetKey, DecodedTexture>([
    [assetKey("tiles/hero.tst"), opaqueTexture],
    [assetKey("tiles/layer2.tst"), opaqueTexture],
  ]);
  const view = {
    board: covered, tick: 0, camera: { x: 0, y: 0 }, viewport: { width: 128, height: 128 }, alpha: 0,
    assets,
    include: { shading: false, images: false, sprites: true }, sprites: [sprite],
  } as const;
  const heroBlits = (list: ReturnType<typeof composeBoard>) => list.commands.filter((c) => c.kind === "blit" && "asset" in c.source && c.source.asset === assetKey("tiles/hero.tst"));

  equal(heroBlits(composeBoard({ ...view, spriteTranslucency: 0 })).length, 1, "at 0 a covered sprite is simply hidden");
  equal(heroBlits(composeBoard(view)).length, 2, "the default is 50, so the ghost redraw is on");
  const list = composeBoard({ ...view, spriteTranslucency: 25 });
  const blits = heroBlits(list);
  equal(blits.length, 2);
  const redraw = blits[1];
  if (redraw?.kind !== "blit") throw new Error("expected a blit");
  equal(redraw.alpha, 64);
  equal(redraw.blend, "translucent", "a normal blit would replace pixels and ignore alpha");
  deepEqual(redraw.dst, { x: 32, y: 32, w: 24, h: 32 });
  deepEqual(redraw.src, { x: 8, y: 0, w: 24, h: 32 });
  const lastTile = list.commands.map((c, i) => (c.kind === "blit" && "asset" in c.source && c.source.asset === assetKey("tiles/layer2.tst") ? i : -1)).reduce((a, b) => Math.max(a, b));
  equal(list.commands.indexOf(redraw) > lastTile, true, "the translucent redraw follows the covering tiles");
});
test("E-31 asset-free coverage redraws once at the highest tile layer", () => {
  const heroAsset = assetKey("tiles/hero.tst");
  const upperAsset = assetKey("tiles/upper.tst");
  const lowerTileAsset = assetKey("tiles/layer2.tst");
  const upperTileAsset = assetKey("tiles/layer3.tst");
  const spritePixels = new Uint8Array(32 * 32 * 4);
  const upperPixels = new Uint8Array(32 * 32 * 4);
  const lowerTilePixels = new Uint8Array(32 * 32 * 4);
  const upperTilePixels = new Uint8Array(32 * 32 * 4);
  for (let i = 0; i < 32 * 32; i += 1) {
    spritePixels.set([200, 100, 50, 255], i * 4);
    upperPixels.set([10, 30, 220, 255], i * 4);
    lowerTilePixels.set([80, 120, 160, 255], i * 4);
    upperTilePixels.set([40, 200, 60, 255], i * 4);
  }
  upperTilePixels.set([0, 1, 2, 255], (8 * 32 + 8) * 4);
  const assets = new Map<AssetKey, DecodedTexture>([
    [heroAsset, { w: 32, h: 32, rgba: spritePixels }],
    [upperAsset, { w: 32, h: 32, rgba: upperPixels }],
    [lowerTileAsset, { w: 32, h: 32, rgba: lowerTilePixels }],
    [upperTileAsset, { w: 32, h: 32, rgba: upperTilePixels }],
  ]);
  const emptyTiles = (): (WorldBoard["layers"][number]["tiles"][number])[] => Array.from({ length: 16 }, () => null);
  const lowerTiles = emptyTiles();
  lowerTiles[5] = { asset: lowerTileAsset, tile: 1 };
  const upperTiles = emptyTiles();
  upperTiles[5] = { asset: upperTileAsset, tile: 1 };
  const board: WorldBoard = {
    ...baseBoard,
    layers: [{ tiles: emptyTiles() }, { tiles: lowerTiles }, { tiles: upperTiles }],
  };
  const lower: SpriteDraw = {
    id: "hero", key: "player", layer: 1, x: 40, y: 64, drawId: 1, width: 32, height: 32,
    frame: { asset: heroAsset, tile: 1, transparent: { r: 0, g: 1, b: 2 } },
  };
  const upper: SpriteDraw = {
    ...lower, id: "upper", key: "npc", layer: 3, x: 60, drawId: 2, frame: { asset: upperAsset, tile: 1 },
  };
  const view = {
    board, tick: 0, camera: { x: 0, y: 0 }, viewport: { width: 128, height: 128 }, alpha: 0,
    include: { shading: false, images: false, sprites: true }, sprites: [lower, upper],
  } as const;
  const list = composeBoard(view);
  const rendered = rasterize(list, assets);
  equal(rendered.error, null);
  const pixel = (x: number, y: number) => Array.from(rendered.rgba.subarray((y * 128 + x) * 4, (y * 128 + x) * 4 + 4));
  deepEqual(pixel(40, 40), [140, 110, 105, 255],
    "a keyed upper canopy gap keeps the lower tile and receives one actor redraw");
  deepEqual(pixel(42, 40), [120, 150, 55, 255],
    "an opaque upper canopy leaf receives one actor redraw instead of a double blend");
  deepEqual(pixel(50, 40), [10, 30, 220, 255],
    "the higher-layer actor remains above the conservative canopy redraw");
  const lowerTileTexture = assets.get(lowerTileAsset);
  if (lowerTileTexture === undefined) throw new Error("expected the lower canopy fixture texture");
  const partialView = { ...view, assets: new Map<AssetKey, DecodedTexture>([[lowerTileAsset, lowerTileTexture]]) };
  const partialRendered = rasterize(composeBoard(partialView), assets);
  equal(partialRendered.error, null);
  const partialPixel = (x: number, y: number) =>
    Array.from(partialRendered.rgba.subarray((y * 128 + x) * 4, (y * 128 + x) * 4 + 4));
  deepEqual(partialPixel(40, 40), [140, 110, 105, 255],
    "a missing upper texture still replaces the lower tile redraw through keyed gaps");
  deepEqual(partialPixel(42, 40), [120, 150, 55, 255],
    "partial texture availability does not double-blend opaque canopy pixels");
});

test("E-31 missing upper tile coverage owns pixels already covered by a positioned image", () => {
  const heroAsset = assetKey("tiles/hero.tst");
  const imageAsset = assetKey("images/layer2.png");
  const tileAsset = assetKey("tiles/layer3.tst");
  const heroPixels = new Uint8Array(32 * 32 * 4);
  const imagePixels = new Uint8Array(32 * 32 * 4);
  const tilePixels = new Uint8Array(32 * 32 * 4);
  for (let i = 0; i < 32 * 32; i += 1) {
    heroPixels.set([200, 100, 50, 255], i * 4);
    imagePixels.set([80, 120, 160, 255], i * 4);
    tilePixels.set([40, 200, 60, 255], i * 4);
  }
  tilePixels.set([0, 1, 2, 255], (8 * 32 + 8) * 4);
  const allAssets = new Map<AssetKey, DecodedTexture>([
    [heroAsset, { w: 32, h: 32, rgba: heroPixels }],
    [imageAsset, { w: 32, h: 32, rgba: imagePixels }],
    [tileAsset, { w: 32, h: 32, rgba: tilePixels }],
  ]);
  const tileLayer = Array.from({ length: 16 }, () => null) as (WorldBoard["layers"][number]["tiles"][number])[];
  tileLayer[5] = { asset: tileAsset, tile: 1 };
  const board: WorldBoard = {
    ...baseBoard,
    sizeL: 3,
    layers: [
      { tiles: Array.from({ length: 16 }, () => null) },
      { tiles: Array.from({ length: 16 }, () => null) },
      { tiles: tileLayer },
    ],
    images: [{
      file: "layer2.png", asset: imageAsset, left: 32, top: 32, layer: 2, drawType: 0,
      transparent: { r: 0, g: 1, b: 2 }, reserved: 0,
    }],
  };
  const hero: SpriteDraw = {
    id: "hero", key: "player", layer: 1, x: 40, y: 64, drawId: 1, width: 32, height: 32,
    frame: { asset: heroAsset, tile: 1, transparent: { r: 0, g: 1, b: 2 } },
  };
  const view = {
    board, tick: 0, camera: { x: 0, y: 0 }, viewport: { width: 128, height: 128 }, alpha: 0,
    include: { shading: false, images: true, sprites: true }, sprites: [hero],
    assets: new Map<AssetKey, DecodedTexture>([
      [heroAsset, allAssets.get(heroAsset)!],
      [imageAsset, allAssets.get(imageAsset)!],
    ]),
  } as const;
  const rendered = rasterize(composeBoard(view), allAssets);
  equal(rendered.error, null);
  const pixel = (x: number, y: number) => Array.from(rendered.rgba.subarray((y * 128 + x) * 4, (y * 128 + x) * 4 + 4));
  deepEqual(pixel(40, 40), [140, 110, 105, 255],
    "the keyed layer-3 gap keeps the image-backed scene and receives one E-31 blend");
  deepEqual(pixel(42, 40), [120, 150, 55, 255],
    "the opaque layer-3 leaf also receives one blend");
});

test("E-31 assigns missing tile-bitmap coverage across decoded tile layers", () => {
  const heroAsset = assetKey("tiles/hero.tst");
  const groundAsset = assetKey("tiles/ground.tst");
  const canopyAsset = assetKey("tiles/canopy.tst");
  const heroPixels = new Uint8Array(32 * 32 * 4);
  const groundPixels = new Uint8Array(32 * 32 * 4);
  const canopyPixels = new Uint8Array(32 * 32 * 4);
  for (let i = 0; i < 32 * 32; i += 1) {
    heroPixels.set([200, 100, 50, 255], i * 4);
    groundPixels.set([80, 120, 160, 255], i * 4);
    canopyPixels.set([40, 200, 60, 255], i * 4);
  }
  canopyPixels.set([0, 1, 2, 255], (8 * 32 + 8) * 4);
  const assets = new Map<AssetKey, DecodedTexture>([
    [heroAsset, { w: 32, h: 32, rgba: heroPixels }],
    [groundAsset, { w: 32, h: 32, rgba: groundPixels }],
    [canopyAsset, { w: 32, h: 32, rgba: canopyPixels }],
  ]);
  const emptyLayer = (): (WorldBoard["layers"][number]["tiles"][number])[] => Array.from({ length: 16 }, () => null);
  const groundTiles = emptyLayer();
  groundTiles[5] = { asset: groundAsset, tile: 1 };
  const board: WorldBoard = {
    ...baseBoard,
    sizeL: 3,
    layers: [{ tiles: emptyLayer() }, { tiles: groundTiles }, { tiles: emptyLayer() }],
    images: [{
      file: "canopy.tbm", left: 32, top: 32, layer: 3, drawType: 0,
      transparent: { r: 0, g: 1, b: 2 }, reserved: 0,
      cells: [{ x: 0, y: 0, tile: { asset: canopyAsset, tile: 1, transparent: { r: 0, g: 1, b: 2 } } }],
    }],
  };
  const hero: SpriteDraw = {
    id: "hero", key: "player", layer: 1, x: 40, y: 64, drawId: 1, width: 32, height: 32,
    frame: { asset: heroAsset, tile: 1, transparent: { r: 0, g: 1, b: 2 } },
  };
  const view = {
    board, tick: 0, camera: { x: 0, y: 0 }, viewport: { width: 128, height: 128 }, alpha: 0,
    include: { shading: false, images: true, sprites: true }, sprites: [hero],
    assets: new Map<AssetKey, DecodedTexture>([
      [heroAsset, assets.get(heroAsset)!],
      [groundAsset, assets.get(groundAsset)!],
    ]),
  } as const;
  const rendered = rasterize(composeBoard(view), assets);
  equal(rendered.error, null);
  const pixel = (x: number, y: number) => Array.from(rendered.rgba.subarray((y * 128 + x) * 4, (y * 128 + x) * 4 + 4));
  deepEqual(pixel(40, 40), [140, 110, 105, 255],
    "the decoded lower tile remains beneath the keyed upper canopy gap with one actor blend");
  deepEqual(pixel(42, 40), [120, 150, 55, 255],
    "the missing-texture upper canopy cell owns opaque pixels with one actor blend");
});

const newIndexStats = (): RectIndexStats => ({ imageCandidateVisits: 0, imageIndexBuilds: 0, imageIndexBuckets: 0, imageIndexEntries: 0 });

/** A 48x32-cell canopy as one tile-bitmap image (or, as the oracle, as the same cells in a board-grid layer). */
function tileBitmapScene(options: {
  readonly sprites: readonly { readonly x: number; readonly y: number; readonly size?: number }[];
  readonly cellColumns?: number;
  readonly cellRows?: number;
}) {
  const heroAsset = assetKey("tiles/hero.tst");
  const canopyAsset = assetKey("tiles/canopy.tst");
  const columns = options.cellColumns ?? 48;
  const rows = options.cellRows ?? 32;
  const heroPixels = new Uint8Array(96 * 96 * 4);
  const canopyPixels = new Uint8Array(32 * 32 * 4);
  for (let i = 0; i < 96 * 96; i += 1) heroPixels.set([200, 100, 50, 255], i * 4);
  for (let i = 0; i < 32 * 32; i += 1) canopyPixels.set([80, 120, 160, 255], i * 4);
  canopyPixels.set([0, 1, 2, 255], (24 * 32 + 8) * 4);
  const assets = new Map<AssetKey, DecodedTexture>([
    [heroAsset, { w: 96, h: 96, rgba: heroPixels }],
    [canopyAsset, { w: 32, h: 32, rgba: canopyPixels }],
  ]);
  const tile = { asset: canopyAsset, tile: 1 };
  const cells = Array.from({ length: columns * rows }, (_, i) => ({ x: i % columns, y: Math.floor(i / columns), tile }));
  const sizeX = 48;
  const sizeY = 32;
  const emptyLayer = () => Array.from({ length: sizeX * sizeY }, () => null) as (WorldBoard["layers"][number]["tiles"][number])[];
  const gridLayer = emptyLayer();
  for (const cell of cells) gridLayer[cell.y * sizeX + cell.x] = tile;
  const base: WorldBoard = { ...baseBoard, sizeX, sizeY, sizeL: 2, width: sizeX * 32, height: sizeY * 32 };
  const imageBoard: WorldBoard = {
    ...base,
    layers: [{ tiles: emptyLayer() }, { tiles: emptyLayer() }],
    images: [{ file: "canopy.tbm", left: 0, top: 0, layer: 2, drawType: 0, transparent: { r: 0, g: 1, b: 2 }, reserved: 0, cells }],
  };
  const gridBoard: WorldBoard = { ...base, layers: [{ tiles: emptyLayer() }, { tiles: gridLayer }] };
  const sprites: SpriteDraw[] = options.sprites.map((at, i) => {
    const size = at.size ?? 32;
    return {
      id: `s${i}`, key: "player", layer: 1, x: at.x, y: at.y, drawId: i + 1, width: size, height: size,
      frame: { asset: heroAsset, tile: 1, transparent: { r: 0, g: 1, b: 2 } },
    };
  });
  const view = (
    board: WorldBoard,
    loaded: ReadonlyMap<AssetKey, DecodedTexture>,
    stats?: RectIndexStats,
    spriteTranslucency?: number,
  ) => ({
    board, tick: 0, camera: { x: 0, y: 0 }, viewport: { width: sizeX * 32, height: sizeY * 32 }, alpha: 0,
    include: { shading: false, images: true, sprites: true }, sprites, assets: loaded,
    ...(stats === undefined ? {} : { stats }),
    ...(spriteTranslucency === undefined ? {} : { spriteTranslucency }),
  }) as const;
  const decoded = assets;
  const replayOnly = new Map<AssetKey, DecodedTexture>([[heroAsset, assets.get(heroAsset)!]]);
  return { assets, decoded, replayOnly, imageBoard, gridBoard, view };
}

const SPREAD_SPRITES = Array.from({ length: 16 }, (_, i) => ({ x: 48 + (i % 4) * 300, y: 80 + Math.floor(i / 4) * 200 }));

test("E-31 tile-bitmap canopy pixels equal the same cells in a board-grid layer, with and without decoded textures", () => {
  const scene = tileBitmapScene({ sprites: SPREAD_SPRITES });
  for (const [label, loaded] of [["decoded", scene.decoded], ["replay-only", scene.replayOnly]] as const) {
    const image = rasterize(composeBoard(scene.view(scene.imageBoard, loaded)), scene.assets);
    const grid = rasterize(composeBoard(scene.view(scene.gridBoard, loaded)), scene.assets);
    equal(image.error, null);
    equal(grid.error, null);
    let differing = 0;
    for (let i = 0; i < image.rgba.length; i += 1) if (image.rgba[i] !== grid.rgba[i]) differing += 1;
    equal(image.rgba.length, grid.rgba.length);
    equal(differing, 0, `${label}: the tile-bitmap redraw matches the board-grid redraw pixel for pixel`);
    const at = (x: number, y: number) => Array.from(image.rgba.subarray((y * 1536 + x) * 4, (y * 1536 + x) * 4 + 4));
    deepEqual(at(40, 56), [200, 100, 50, 255], `${label}: the keyed canopy hole leaves the Hero visible`);
    deepEqual(at(42, 56), [140, 110, 105, 255], `${label}: an opaque canopy pixel receives one E-31 blend`);
  }
});

test("E-31 tests only nearby tile-bitmap cells for each lower sprite", () => {
  const sprites = 16;
  const wholeLayerScan = 48 * 32 * sprites;
  const visits = (specs: Parameters<typeof tileBitmapScene>[0], loaded: "decoded" | "replayOnly") => {
    const scene = tileBitmapScene(specs);
    const stats = newIndexStats();
    composeBoard(scene.view(scene.imageBoard, scene[loaded], stats));
    return stats.imageCandidateVisits;
  };
  // A 32x32 frame touches at most 4 aligned 32x32 cells: one candidate pass per sprite when textures
  // are decoded, and the fallback trigger plus its coverage pass per sprite when they are replay-only.
  const sparse = visits({ sprites: SPREAD_SPRITES }, "decoded");
  equal(sparse >= sprites && sparse <= sprites * 4, true, `decoded sparse scene tests ${sparse} candidates, not ${wholeLayerScan}`);
  const sparseReplay = visits({ sprites: SPREAD_SPRITES }, "replayOnly");
  equal(sparseReplay >= sprites * 2 && sparseReplay <= sprites * 4 * 2, true, `replay-only sparse scene tests ${sparseReplay} candidates`);
  // Sprites beyond the occupied 12x8 cells touch none of them.
  const away = Array.from({ length: sprites }, (_, i) => ({ x: 640 + (i % 4) * 200, y: 640 + Math.floor(i / 4) * 100 }));
  equal(visits({ sprites: away, cellColumns: 12, cellRows: 8 }, "decoded"), 0, "no overlap visits no candidates");
  equal(visits({ sprites: away, cellColumns: 12, cellRows: 8 }, "replayOnly"), 0, "no overlap visits no candidates when replay-only");
  // Dense: 96x96 frames overlap up to 4x4 cells each.
  const dense = Array.from({ length: sprites }, (_, i) => ({ x: 64 + (i % 4) * 340, y: 130 + Math.floor(i / 4) * 230, size: 96 }));
  const denseVisits = visits({ sprites: dense }, "decoded");
  equal(denseVisits <= sprites * 16, true, `dense scene tests ${denseVisits} candidates`);
  equal(denseVisits >= sprites * 9, true, "the dense scene really does overlap several cells per sprite");
});

test("E-31 builds no image index when sprite translucency is 0 or the board is isometric", () => {
  const scene = tileBitmapScene({ sprites: SPREAD_SPRITES });
  const built = (board: WorldBoard, translucency?: number) => {
    const stats = newIndexStats();
    composeBoard(scene.view(board, scene.replayOnly, stats, translucency));
    return stats;
  };
  const normal = built(scene.imageBoard);
  equal(normal.imageIndexBuilds, 1, "an eligible 2D board indexes the one layer that has lower sprites");
  equal(normal.imageIndexBuckets > 0 && normal.imageIndexEntries > 0, true, "the 1,536 small cells are bucketed");
  for (const [label, stats] of [
    ["0% translucency", built(scene.imageBoard, 0)],
    ["a stacked isometric board", built({ ...scene.imageBoard, coordType: 1 })],
    ["a rotated isometric board", built({ ...scene.imageBoard, coordType: 2 })],
  ] as const) {
    deepEqual(stats, newIndexStats(), `${label} builds nothing and tests no candidates`);
  }
});

test("E-31 scans viewport-sized images instead of bucketing them", () => {
  const wideAsset = assetKey("images/wide.png");
  const heroAsset = assetKey("tiles/hero.tst");
  const widePixels = new Uint8Array(1536 * 1024 * 4);
  for (let i = 0; i < 1536 * 1024; i += 1) widePixels.set([80, 120, 160, 255], i * 4);
  const heroPixels = new Uint8Array(32 * 32 * 4);
  for (let i = 0; i < 32 * 32; i += 1) heroPixels.set([200, 100, 50, 255], i * 4);
  const assets = new Map<AssetKey, DecodedTexture>([
    [wideAsset, { w: 1536, h: 1024, rgba: widePixels }],
    [heroAsset, { w: 32, h: 32, rgba: heroPixels }],
  ]);
  const emptyLayer = () => Array.from({ length: 48 * 32 }, () => null) as (WorldBoard["layers"][number]["tiles"][number])[];
  const board: WorldBoard = {
    ...baseBoard, sizeX: 48, sizeY: 32, sizeL: 2, width: 1536, height: 1024,
    layers: [{ tiles: emptyLayer() }, { tiles: emptyLayer() }],
    images: Array.from({ length: 9 }, () => ({
      file: "wide.png", asset: wideAsset, left: 0, top: 0, layer: 2, drawType: 0,
      transparent: { r: 0, g: 1, b: 2 }, reserved: 0,
    })),
  };
  const sprites: SpriteDraw[] = SPREAD_SPRITES.map((at, i) => ({
    id: `s${i}`, key: "player", layer: 1, x: at.x, y: at.y, drawId: i + 1, width: 32, height: 32,
    frame: { asset: heroAsset, tile: 1, transparent: { r: 0, g: 1, b: 2 } },
  }));
  const stats = newIndexStats();
  const list = composeBoard({
    board, tick: 0, camera: { x: 0, y: 0 }, viewport: { width: 1536, height: 1024 }, alpha: 0,
    include: { shading: false, images: true, sprites: true }, sprites, assets, stats,
  });
  equal(stats.imageIndexBuilds, 1);
  equal(stats.imageIndexBuckets, 0, "viewport-sized images allocate no bucket arrays");
  equal(stats.imageIndexEntries, 0, "viewport-sized images write no bucket entries");
  equal(stats.imageCandidateVisits, 16 * 9, "each of the 16 sprites tests the 9 images once, as a plain scan did");
  const rendered = rasterize(list, assets);
  equal(rendered.error, null);
  deepEqual(Array.from(rendered.rgba.subarray((56 * 1536 + 42) * 4, (56 * 1536 + 42) * 4 + 4)).slice(0, 3), [140, 110, 105],
    "the opaque image over the Hero still blends once");
});

test("E-31 assembles large keyed coverage without overflowing layer insertion", () => {
  const heroAsset = assetKey("tiles/large-hero.tst");
  const canopyAsset = assetKey("tiles/large-canopy.tst");
  const heroPixels = new Uint8Array(1280 * 480 * 4);
  const canopyPixels = new Uint8Array(1280 * 480 * 4);
  for (let y = 0; y < 480; y += 1) {
    for (let x = 0; x < 1280; x += 1) {
      const offset = (y * 1280 + x) * 4;
      heroPixels.set([200, 100, 50, 255], offset);
      canopyPixels.set((x + y) % 2 === 0 ? [0, 1, 2, 255] : [80, 120, 160, 255], offset);
    }
  }
  const assets = new Map<AssetKey, DecodedTexture>([
    [heroAsset, { w: 1280, h: 480, rgba: heroPixels }],
    [canopyAsset, { w: 1280, h: 480, rgba: canopyPixels }],
  ]);
  const upperTiles = Array.from({ length: 16 }, () => null) as (WorldBoard["layers"][number]["tiles"][number])[];
  upperTiles[0] = { asset: canopyAsset, tile: 1, width: 1280, height: 480 };
  const board: WorldBoard = {
    ...baseBoard,
    layers: [{ tiles: Array.from({ length: 16 }, () => null) }, { tiles: upperTiles }],
  };
  const hero: SpriteDraw = {
    id: "hero", key: "player", layer: 1, x: 0, y: 480, drawId: 1, width: 1280, height: 480,
    frame: { asset: heroAsset, tile: 1, transparent: { r: 0, g: 1, b: 2 } },
  };
  const list = composeBoard({
    board, tick: 0, camera: { x: 0, y: 0 }, viewport: { width: 1280, height: 480 }, alpha: 0,
    include: { shading: false, images: false, sprites: true }, sprites: [hero], assets,
  });
  equal(list.commands.length > 125_000, true, "coverage exceeds V8's variadic call-argument limit");
  const rendered = rasterize(list, assets);
  equal(rendered.error, null);
  const pixel = (x: number, y: number) => Array.from(rendered.rgba.subarray((y * 1280 + x) * 4, (y * 1280 + x) * 4 + 4));
  deepEqual(pixel(0, 0), [200, 100, 50, 255], "keyed canopy pixels keep the underlying Hero");
  deepEqual(pixel(1, 0), [140, 110, 105, 255], "opaque canopy pixels receive one E-31 redraw");
});

test("E-31 finds an overhanging tile rooted outside the sprite's cell", () => {
  const heroAsset = assetKey("tiles/hero.tst");
  const wideAsset = assetKey("tiles/wide.iso");
  const heroPixels = new Uint8Array(32 * 32 * 4);
  const widePixels = new Uint8Array(64 * 32 * 4);
  for (let i = 0; i < 32 * 32; i += 1) heroPixels.set([200, 100, 50, 255], i * 4);
  for (let i = 0; i < 64 * 32; i += 1) widePixels.set([0, 1, 2, 255], i * 4);
  widePixels.set([80, 120, 160, 255], (8 * 64 + 56) * 4);
  const assets = new Map<AssetKey, DecodedTexture>([
    [heroAsset, { w: 32, h: 32, rgba: heroPixels }],
    [wideAsset, { w: 64, h: 32, rgba: widePixels }],
  ]);
  const coveringTiles: (WorldBoard["layers"][number]["tiles"][number])[] = Array.from({ length: 16 }, () => null);
  coveringTiles[4] = { asset: wideAsset, tile: 1, width: 64, height: 32 };
  const board: WorldBoard = {
    ...baseBoard,
    layers: [
      { tiles: Array.from({ length: 16 }, () => null) },
      { tiles: coveringTiles },
    ],
  };
  const hero: SpriteDraw = {
    id: "hero", key: "player", layer: 1, x: 48, y: 64, drawId: 1, width: 32, height: 32,
    frame: { asset: heroAsset, tile: 1, transparent: { r: 0, g: 1, b: 2 } },
  };
  const view = {
    board, tick: 0, camera: { x: 0, y: 0 }, viewport: { width: 128, height: 128 }, alpha: 0,
    assets, include: { shading: false, images: false, sprites: true }, sprites: [hero],
  } as const;
  const rendered = rasterize(composeBoard(view), assets);
  equal(rendered.error, null);
  const pixel = (x: number, y: number) => Array.from(rendered.rgba.subarray((y * 128 + x) * 4, (y * 128 + x) * 4 + 4));
  deepEqual(pixel(40, 40), [200, 100, 50, 255], "a keyed pixel in the overhanging tile keeps the actor-only result");
  deepEqual(pixel(56, 40), [140, 110, 105, 255], "an opaque pixel from the prior-cell tile receives the 50% E-31 blend");
});

test("E-31 redraws a lower sprite before drawing an overlapping upper-layer sprite", () => {
  const lower: SpriteDraw = {
    id: "lower", key: "player", layer: 1, x: 40, y: 64, drawId: 1, width: 32, height: 32,
    frame: { asset: assetKey("tiles/hero.tst"), tile: 1, transparent: { r: 0, g: 1, b: 2 } },
  };
  const upper: SpriteDraw = {
    ...lower, id: "upper", key: "npc", layer: 2, x: 48, drawId: 2,
  };
  const covered: WorldBoard = {
    ...baseBoard,
    layers: [
      baseBoard.layers[0]!,
      { tiles: Array.from({ length: 16 }, (_, i) => (i === 5 ? { asset: assetKey("tiles/layer2.tst"), tile: 1 } : null)) },
    ],
  };
  const opaqueTexture: DecodedTexture = { w: 32, h: 32, rgba: new Uint8Array(32 * 32 * 4).fill(255) };
  const assets = new Map<AssetKey, DecodedTexture>([
    [assetKey("tiles/hero.tst"), opaqueTexture],
    [assetKey("tiles/layer2.tst"), opaqueTexture],
  ]);
  const list = composeBoard({
    board: covered,
    tick: 0,
    camera: { x: 0, y: 0 },
    viewport: { width: 128, height: 128 },
    alpha: 0,
    assets,
    include: { shading: false, images: false, sprites: true },
    sprites: [lower, upper],
  });
  const heroBlits = list.commands.filter((command) =>
    command.kind === "blit" && "asset" in command.source && command.source.asset === assetKey("tiles/hero.tst"));
  equal(heroBlits.length, 3);
  const redraw = heroBlits.find((command) => command.kind === "blit" && command.blend === "translucent");
  const upperSprite = heroBlits.find((command) =>
    command.kind === "blit" && command.blend === "normal" && command.dst.x === 32);
  if (redraw?.kind !== "blit" || upperSprite?.kind !== "blit") throw new Error("expected lower redraw and upper sprite blits");
  equal(list.commands.indexOf(redraw) < list.commands.indexOf(upperSprite), true, "the higher-layer sprite stays above the lower sprite's E-31 redraw");
});
test("E-31 only redraws opaque pixels from a third layer and leaves its upper sprite on top", () => {
  const emptyTiles = (): (WorldBoard["layers"][number]["tiles"][number])[] => Array.from({ length: 16 }, () => null);
  const roofAsset = assetKey("tiles/roof.tst");
  const canopyAsset = assetKey("tiles/canopy.tst");
  const heroAsset = assetKey("tiles/hero-wide.png");
  const upperAsset = assetKey("tiles/upper.png");
  const roofPixels = new Uint8Array(32 * 32 * 4);
  const canopyPixels = new Uint8Array(32 * 32 * 4);
  const heroPixels = new Uint8Array(64 * 32 * 4);
  const upperPixels = new Uint8Array(8 * 8 * 4);
  for (let i = 0; i < 32 * 32; i += 1) {
    roofPixels.set([20, 40, 60, 255], i * 4);
    canopyPixels.set([0, 1, 2, 255], i * 4);
  }
  canopyPixels.set([80, 120, 160, 255], (8 * 32 + 18) * 4);
  canopyPixels.set([80, 120, 160, 255], (8 * 32 + 28) * 4);
  for (let i = 0; i < 64 * 32; i += 1) heroPixels.set([200, 100, 50, 255], i * 4);
  for (let i = 0; i < 8 * 8; i += 1) upperPixels.set([240, 30, 10, 255], i * 4);
  const assets = new Map<AssetKey, DecodedTexture>([
    [roofAsset, { w: 32, h: 32, rgba: roofPixels }],
    [canopyAsset, { w: 32, h: 32, rgba: canopyPixels }],
    [heroAsset, { w: 64, h: 32, rgba: heroPixels }],
    [upperAsset, { w: 8, h: 8, rgba: upperPixels }],
  ]);
  const emptyLayer = { tiles: emptyTiles() };
  const roofTiles = emptyTiles();
  roofTiles[5] = { asset: roofAsset, tile: 1 };
  roofTiles[6] = { asset: roofAsset, tile: 1 };
  const topTiles = emptyTiles();
  topTiles[5] = { asset: canopyAsset, tile: 1 };
  topTiles[6] = {
    asset: canopyAsset,
    tile: 1,
    animation: { ticksPerFrame: 1, frames: [null, { asset: canopyAsset, tile: 1 }] },
  };
  const board: WorldBoard = { ...baseBoard, sizeL: 3, layers: [emptyLayer, { tiles: roofTiles }, { tiles: topTiles }] };
  const lower: SpriteDraw = {
    id: "lower", key: "player", layer: 1, x: 56, y: 64, drawId: 1,
    frame: { asset: heroAsset, width: 64, height: 32, anchorX: 32, anchorY: 32, transparent: { r: 0, g: 1, b: 2 } },
  };
  const upper: SpriteDraw = {
    id: "upper", key: "npc", layer: 3, x: 50, y: 48, drawId: 2,
    frame: { asset: upperAsset, width: 8, height: 8, anchorX: 4, anchorY: 8, transparent: { r: 0, g: 1, b: 2 } },
  };
  const view = {
    tick: 0,
    camera: { x: 0, y: 0 },
    viewport: { width: 128, height: 128 },
    alpha: 0,
    include: { shading: false, images: false, sprites: true },
    assets,
  } as const;
  const twoLayer = rasterize(composeBoard({ ...view, board: { ...board, sizeL: 2, layers: board.layers.slice(0, 2) }, sprites: [lower] }), assets);
  const renderedList = composeBoard({ ...view, board, sprites: [lower, upper] });
  const threeLayer = rasterize(renderedList, assets);
  equal(twoLayer.error, null);
  equal(threeLayer.error, null);
  const pixel = (rgba: Uint8Array, x: number, y: number) => {
    const offset = (y * 128 + x) * 4;
    return Array.from(rgba.subarray(offset, offset + 4));
  };
  equal(renderedList.commands.some((command) =>
    command.kind === "blit" && "asset" in command.source && command.source.asset === canopyAsset && command.dst.x === 64), false,
  "the empty animation frame emits no top-layer tile");
  deepEqual(pixel(threeLayer.rgba, 35, 40), pixel(twoLayer.rgba, 35, 40), "the color-keyed canopy hole does not blend the Hero a second time");
  deepEqual(pixel(threeLayer.rgba, 70, 40), pixel(twoLayer.rgba, 70, 40), "a top-layer animation frame selected as empty does not blend the Hero");
  deepEqual(pixel(threeLayer.rgba, 60, 40), [140, 110, 105, 255], "an opaque neighboring canopy pixel still gets the 50% E-31 blend");
  deepEqual(pixel(threeLayer.rgba, 50, 40), [240, 30, 10, 255], "the upper-layer sprite draws after the lower sprite's E-31 redraw");
  const heroRedraws = renderedList.commands
    .map((command, index) => ({ command, index }))
    .filter(({ command }) => command.kind === "blit" && "asset" in command.source && command.source.asset === heroAsset && command.blend === "translucent");
  const upperIndex = renderedList.commands.findIndex((command) =>
    command.kind === "blit" && "asset" in command.source && command.source.asset === upperAsset);
  equal(heroRedraws.length > 0, true);
  equal(upperIndex > heroRedraws.at(-1)!.index, true);
});
test("E-31 uses positioned-image pixels for canopy-gap redraws", () => {
  const canopyAsset = assetKey("images/canopy.png");
  const heroAsset = assetKey("images/hero.png");
  const canopyPixels = new Uint8Array(32 * 32 * 4);
  const heroPixels = new Uint8Array(32 * 32 * 4);
  for (let i = 0; i < 32 * 32; i += 1) {
    canopyPixels.set([0, 1, 2, 255], i * 4);
    heroPixels.set([200, 100, 50, 255], i * 4);
  }
  canopyPixels.set([80, 120, 160, 255], (6 * 32 + 20) * 4);
  const assets = new Map<AssetKey, DecodedTexture>([
    [canopyAsset, { w: 32, h: 32, rgba: canopyPixels }],
    [heroAsset, { w: 32, h: 32, rgba: heroPixels }],
  ]);
  const board: WorldBoard = {
    ...baseBoard,
    layers: [
      { tiles: Array.from({ length: 16 }, () => null) },
      { tiles: Array.from({ length: 16 }, () => null) },
    ],
    sizeL: 2,
    images: [{
      file: "canopy.png", asset: canopyAsset, left: 32, top: 32, layer: 2, drawType: 0,
      transparent: { r: 0, g: 1, b: 2 }, reserved: 0, width: 43, height: 39,
    }],
  };
  const hero: SpriteDraw = {
    id: "hero", key: "player", layer: 1, x: 48, y: 64, drawId: 1,
    frame: { asset: heroAsset, width: 32, height: 32, anchorX: 16, anchorY: 32, transparent: { r: 0, g: 1, b: 2 } },
  };
  const view = {
    board, tick: 0, camera: { x: 0, y: 0 }, viewport: { width: 128, height: 128 }, alpha: 0,
    include: { shading: false, images: true, sprites: true }, sprites: [hero], assets,
  } as const;
  const withImage = rasterize(composeBoard(view), assets);
  const withoutImageBoard = { ...board, images: [] };
  const withoutImage = rasterize(composeBoard({
    ...view, board: withoutImageBoard, include: { shading: false, images: false, sprites: true },
  }), assets);
  equal(withImage.error, null);
  equal(withoutImage.error, null);
  const pixel = (rgba: Uint8Array, x: number, y: number) => Array.from(rgba.subarray((y * 128 + x) * 4, (y * 128 + x) * 4 + 4));
  deepEqual(pixel(withImage.rgba, 35, 40), pixel(withoutImage.rgba, 35, 40), "the positioned image key hole leaves the Hero at its actor-only blend");
  deepEqual(pixel(withImage.rgba, 60, 40), [140, 110, 105, 255], "the positioned image's opaque leaf receives the exact 50% redraw");
});

test("E-31: spriteTranslucency(percent) is a real command that stores a clamped percentage in the sprites section", async () => {
  const { applySpriteEffect, createGameState, MOVEMENT_COMMANDS, CATALOGUE_PLUGIN } = await import("../src/index.ts");
  equal(MOVEMENT_COMMANDS.some((command) => command.name === "spritetranslucency"), true, "the movement pack owns the command");
  equal(CATALOGUE_PLUGIN.commands.some((command) => command.name === "spritetranslucency"), false, "no catalogue stub shadows it");
  const state = createGameState({ seed: 1 });
  equal(state.sprites.translucency, undefined);
  equal(applySpriteEffect(state, "spritetranslucency", [25]), true);
  equal(state.sprites.translucency, 25);
  applySpriteEffect(state, "spritetranslucency", [250]);
  equal(state.sprites.translucency, 250, "stored unclamped");
});

test("E-31: a sprite hidden by under-vector promotion is shown through the promoted rows translucently", () => {
  const sprite: SpriteDraw = {
    id: "hero", key: "player", layer: 1, x: 35, y: 60, drawId: 1, width: 32, height: 32,
    frame: { asset: assetKey("tiles/hero.tst"), tile: 1, transparent: { r: 0, g: 1, b: 2 } },
  };
  const board: WorldBoard = {
    ...baseBoard,
    layers: [baseBoard.layers[0]!, { tiles: Array.from({ length: 16 }, () => null) }],
    vectors: [{ points: [{ x: 10, y: 30 }, { x: 60, y: 30 }, { x: 60, y: 40 }, { x: 10, y: 40 }], attributes: 4, closed: 1, layer: 1, type: 2, handle: "under1" }],
  };
  const view = { board, tick: 0, camera: { x: 0, y: 0 }, viewport: { width: 128, height: 128 }, alpha: 0, include: { shading: false, images: false, sprites: true }, sprites: [sprite] } as const;
  const hero = (list: ReturnType<typeof composeBoard>) => list.commands.filter((c) => c.kind === "blit" && "asset" in c.source && c.source.asset === assetKey("tiles/hero.tst"));
  equal(hero(composeBoard({ ...view, spriteTranslucency: 0 })).length, 1);
  const list = composeBoard({ ...view, spriteTranslucency: 25 });
  const through = hero(list).slice(1);
  equal(through.length > 0, true, "translucent redraws follow the promoted rows");
  for (const blit of through) {
    if (blit.kind !== "blit") throw new Error("blit");
    equal(blit.blend, "translucent");
    equal(blit.alpha, 64);
    equal(blit.dst.y >= 30 && blit.dst.y < 40, true, "only inside the under vector");
  }
});
