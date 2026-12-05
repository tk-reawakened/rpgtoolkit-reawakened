/**
 * Real in-game moving proof for the Pip walk candidate: composes the village board through the core
 * compositor, scrolls the camera, draws the actual 32x64 walk cels as a sprite, and rasterizes 1x frames.
 * Run from the repository root: node media/basic-demo/workbench/people-creatures/moving-walk-proof.mjs
 */
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { deflateSync } from "node:zlib";
import {
  assetKey, composeBoard, createAssetIndex, decodeTexture, expandTileToRgba, hydrateBoard, rasterize,
  readTileset, tileDimensions, PACKAGE_ROOT,
} from "../../../../packages/core/src/index.ts";

const here = dirname(fileURLToPath(import.meta.url));
const repo = resolve(here, "..", "..", "..", "..");
const proof = join(here, "proof", "candidate-pip", "moving");
mkdirSync(proof, { recursive: true });

function png(width, height, rgba) {
  const rows = Buffer.alloc(height * (width * 4 + 1));
  for (let y = 0; y < height; y += 1) Buffer.from(rgba.subarray(y * width * 4, (y + 1) * width * 4)).copy(rows, y * (width * 4 + 1) + 1);
  const table = new Uint32Array(256).map((_, n) => { let c = n; for (let bit = 0; bit < 8; bit += 1) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; return c >>> 0; });
  const crc = (buffer) => { let c = 0xffffffff; for (const byte of buffer) c = table[(c ^ byte) & 255] ^ (c >>> 8); return (c ^ 0xffffffff) >>> 0; };
  const chunk = (type, data) => {
    const head = Buffer.alloc(8); head.writeUInt32BE(data.length, 0); head.write(type, 4, "latin1");
    const tail = Buffer.alloc(4); tail.writeUInt32BE(crc(Buffer.concat([Buffer.from(type, "latin1"), data])), 0);
    return Buffer.concat([head, data, tail]);
  };
  const header = Buffer.alloc(13); header.writeUInt32BE(width, 0); header.writeUInt32BE(height, 4); header.set([8, 6, 0, 0, 0], 8);
  return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk("IHDR", header), chunk("IDAT", deflateSync(rows, { level: 9 })), chunk("IEND", Buffer.alloc(0))]);
}

function buildTilesetTexture(key, bytes) {
  const parsed = readTileset(bytes, key);
  if (!parsed.ok) throw new Error(parsed.error.message);
  const model = parsed.value;
  const { width: storedWidth, height: storedHeight } = tileDimensions(model.detail);
  const scale = model.detail.size === 16 ? 2 : 1;
  const tileWidth = storedWidth * scale, tileHeight = storedHeight * scale;
  const rgba = new Uint8Array(tileWidth * model.tiles.length * tileHeight * 4);
  for (let tile = 1; tile <= model.tiles.length; tile += 1) {
    const expanded = expandTileToRgba(model, tile - 1);
    if (!expanded.ok) throw new Error(expanded.error.message);
    for (let y = 0; y < tileHeight; y += 1) for (let x = 0; x < tileWidth; x += 1) {
      const from = (Math.floor(x / scale) * storedHeight + Math.floor(y / scale)) * 4;
      const to = (y * tileWidth * model.tiles.length + (tile - 1) * tileWidth + x) * 4;
      rgba.set(expanded.value.subarray(from, from + 4), to);
    }
  }
  return { w: tileWidth * model.tiles.length, h: tileHeight, rgba };
}

const scene = JSON.parse(readFileSync(join(repo, "golden", "scenes", "S-01c.json"), "utf8"));
const fileMap = new Map();
for (const file of scene.boardFiles) {
  const bytes = new Uint8Array(readFileSync(join(repo, file)));
  const key = file.includes("/Boards/") ? assetKey(`Boards/${file.split("/Boards/")[1] ?? ""}`)
    : file.includes("/Tiles/") ? assetKey(`Tiles/${file.split("/Tiles/")[1] ?? ""}`)
      : file.includes("/Bitmap/") ? assetKey(`Bitmap/${file.split("/Bitmap/")[1] ?? ""}`) : assetKey(file);
  fileMap.set(key, bytes);
}
const index = createAssetIndex(Array.from(fileMap.keys()));
const boardKey = Array.from(fileMap.keys())[0];
const hydrated = hydrateBoard(boardKey, fileMap.get(boardKey), index, PACKAGE_ROOT, fileMap, 0);
if (hydrated.value === null) throw new Error(hydrated.error?.message ?? "board hydration failed");
const board = hydrated.value.board;

const assets = new Map();
for (const [key, bytes] of fileMap) if (key.endsWith(".tst") || key.endsWith(".iso")) assets.set(key, buildTilesetTexture(key, bytes));

const cels = [
  "pip-walk-a-32x64.png", "pip-walk-c-32x64.png", "pip-walk-b-32x64.png", "pip-walk-d-32x64.png",
];
const celKeys = [];
for (const name of cels) {
  const bytes = new Uint8Array(readFileSync(join(proof, "..", name)));
  const decoded = decodeTexture(bytes, name);
  if (!decoded.ok) throw new Error(decoded.error.message);
  const key = assetKey(`Bitmap/candidate-pip/${name}`);
  assets.set(key, decoded.value);
  celKeys.push(key);
}

const viewport = { width: 320, height: 240 };
const frames = [];
const step = 6;
for (let i = 0; i < 8; i += 1) {
  const cel = celKeys[i % 4];
  const cameraX = 32 + i * step;
  const worldX = 208 + i * step;
  const list = composeBoard({
    board, tick: i * 9, camera: { x: cameraX, y: 64 }, viewport, alpha: 0,
    include: { shading: true, images: true, sprites: true },
    sprites: [{ id: "pip", key: "pip", layer: 1, x: worldX, y: 191, drawId: 1, asset: cel, width: 32, height: 64,
      src: { x: 0, y: 0, w: 32, h: 64 }, transparent: null, under: [] }],
    assets, globalAmbient: { r: scene.ambient[0], g: scene.ambient[1], b: scene.ambient[2] },
  });
  const rendered = rasterize(list, assets);
  if (rendered.error !== null) throw new Error(String(rendered.error));
  frames.push({ i, cameraX, worldX, cel: cels[i % 4], rgba: rendered.rgba, width: rendered.width, height: rendered.height });
  writeFileSync(join(proof, `frame-${i}.png`), png(rendered.width, rendered.height, rendered.rgba));
}
const first = frames[0].rgba, last = frames[7].rgba;
let differing = 0;
for (let p = 0; p < first.length; p += 4) if (first[p] !== last[p] || first[p + 1] !== last[p + 1] || first[p + 2] !== last[p + 2]) differing += 1;
if (differing < 1000) throw new Error("terrain did not scroll between first and last frame");
// The sprite world x and camera both advance by 4, so the sprite stays at screen x 160..191, y 63..126.
const spriteRect = { x: 160, y: 63, w: 32, h: 64 };
const pixel = (rgba, x, y) => { const o = (y * viewport.width + x) * 4; return [rgba[o], rgba[o + 1], rgba[o + 2]]; };
const differs = (a, b) => a[0] !== b[0] || a[1] !== b[1] || a[2] !== b[2];
let spriteChangedAtoC = 0;
for (let y = spriteRect.y; y < spriteRect.y + spriteRect.h; y += 1) for (let x = spriteRect.x; x < spriteRect.x + spriteRect.w; x += 1)
  if (differs(pixel(frames[0].rgba, x, y), pixel(frames[1].rgba, x, y))) spriteChangedAtoC += 1;
if (spriteChangedAtoC < 20) throw new Error("walk frames did not change in the game frame");
const terrainSamples = [[8, 8], [8, 200], [300, 8], [300, 220]];
const terrainChanged = terrainSamples.filter(([x, y]) => differs(pixel(frames[0].rgba, x, y), pixel(frames[2].rgba, x, y))).length;
if (terrainChanged < 2) throw new Error("camera did not scroll the terrain");
const spritePixels = (() => { let n = 0; for (let p = 3; p < frames[0].rgba.length; p += 4) if (frames[0].rgba[p] !== 0) n += 1; return n; })();
writeFileSync(join(proof, "moving-proof.json"), JSON.stringify({
  note: "Real in-game composition: village board through composeBoard + rasterize at 1x, camera scrolling, Pip walk cels drawn as an image sprite.",
  viewport, frames: frames.map(({ i, cameraX, worldX, cel }) => ({ i, cameraX, worldX, cel, file: `frame-${i}.png` })),
  checks: { frames: frames.length, terrainPixelsChangedFirstToLast: differing,
    spriteScreenRect: spriteRect, spritePixelsChangedAtoC: spriteChangedAtoC, terrainSampleChanges0to2: terrainChanged,
    opaquePixelsFrame0: spritePixels },
}, null, 2) + "\n");
console.log(JSON.stringify({ frames: frames.length, differing, spritePixels }));
