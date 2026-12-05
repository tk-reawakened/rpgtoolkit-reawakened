/**
 * Real in-game moving proof for the Pip walk candidate.
 * - South (Y) movement; the sprite is driven by the candidate walk clip's ANM delay and frame list.
 * - Village board composed through composeBoard + rasterize at 1x, camera follows the actor.
 * - Separate pose-only frames render only the sprite over a magenta field, keyed to transparency, so pose changes
 *   are compared without the moving terrain.
 * Run from the repository root: node media/basic-demo/workbench/people-creatures/moving-walk-proof.mjs
 */
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { deflateSync } from "node:zlib";
import {
  assetKey, composeBoard, createAssetIndex, decodeTexture, expandTileToRgba, frameAt, hydrateBoard, rasterize,
  readAnimation, readTileset, secondsToTicks, tileDimensions, BinaryReader, PACKAGE_ROOT,
} from "../../../../packages/core/src/index.ts";

const here = dirname(fileURLToPath(import.meta.url));
const repo = resolve(here, "..", "..", "..", "..");
const proof = join(here, "proof", "candidate-pip");
const out = join(proof, "moving");
mkdirSync(out, { recursive: true });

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

const animBytes = new Uint8Array(readFileSync(join(proof, "candidate-walk-south.anm")));
const animRead = readAnimation(new BinaryReader(animBytes, "candidate-walk-south.anm"));
if (!animRead.ok) throw new Error(JSON.stringify(animRead.error));
const anim = animRead.value;
const clipFrames = anim.frames.map((frame) => frame.image);
const ticksPerFrame = secondsToTicks(anim.delay);
if (ticksPerFrame < 1) throw new Error("invalid clip delay");

const assets = new Map();
for (const [key, bytes] of fileMap) if (key.endsWith(".tst") || key.endsWith(".iso")) assets.set(key, buildTilesetTexture(key, bytes));
const celKeys = new Map();
for (const name of clipFrames) {
  const decoded = decodeTexture(new Uint8Array(readFileSync(join(proof, name))), name);
  if (!decoded.ok) throw new Error(decoded.error.message);
  const key = assetKey(`Bitmap/candidate-pip/${name}`);
  assets.set(key, decoded.value);
  celKeys.set(name, key);
}

const viewport = { width: 320, height: 240 };
const step = 6;
const magenta = { r: 255, g: 0, b: 255 };
const frames = [];
const poses = [];
for (let i = 0; i < 8; i += 1) {
  const tick = i * ticksPerFrame;
  const clipIndex = frameAt(0, tick, ticksPerFrame, clipFrames.length, true);
  const cel = clipFrames[clipIndex];
  const camera = { x: 32, y: 64 + i * step };
  const worldY = 191 + i * step;
  const sprite = { id: "pip", key: "pip", layer: 1, x: 208, y: worldY, drawId: 1, asset: celKeys.get(cel),
    width: 32, height: 64, src: { x: 0, y: 0, w: 32, h: 64 }, transparent: null, under: [] };
  const list = composeBoard({ board, tick, camera, viewport, alpha: 0, include: { shading: true, images: true, sprites: true },
    sprites: [sprite], assets, globalAmbient: { r: scene.ambient[0], g: scene.ambient[1], b: scene.ambient[2] } });
  const rendered = rasterize(list, assets);
  if (rendered.error !== null) throw new Error(String(rendered.error));
  writeFileSync(join(out, `frame-${i}.png`), png(rendered.width, rendered.height, rendered.rgba));
  frames.push({ i, tick, clipIndex, cel, camera, worldY, rgba: rendered.rgba });

  // Pose-only: same sprite through the same compositor, no board images/tiles, magenta field keyed out afterwards.
  const poseList = composeBoard({ board: { ...board, background: magenta, layers: [] }, tick, camera, viewport, alpha: 0,
    include: { shading: false, images: false, sprites: true }, sprites: [sprite], assets });
  const poseRender = rasterize(poseList, assets);
  if (poseRender.error !== null) throw new Error(String(poseRender.error));
  const pose = Uint8Array.from(poseRender.rgba);
  for (let p = 0; p < pose.length; p += 4) if (pose[p] === 255 && pose[p + 1] === 0 && pose[p + 2] === 255) pose[p + 3] = 0;
  writeFileSync(join(out, `pose-${i}.png`), png(poseRender.width, poseRender.height, pose));
  poses.push({ i, clipIndex, cel, rgba: pose });
}

const pixel = (rgba, x, y) => { const o = (y * viewport.width + x) * 4; return [rgba[o], rgba[o + 1], rgba[o + 2]]; };
const differs = (a, b) => a[0] !== b[0] || a[1] !== b[1] || a[2] !== b[2];
let terrainChanged = 0;
for (let y = 0; y < viewport.height; y += 20) for (let x = 0; x < viewport.width; x += 20)
  if (differs(pixel(frames[0].rgba, x, y), pixel(frames[2].rgba, x, y))) terrainChanged += 1;
if (terrainChanged < 10) throw new Error("Y camera scroll did not change the terrain");

const spriteRect = { x: 160, y: 63, w: 32, h: 64 };
let poseChangedAtoC = 0;
for (let y = spriteRect.y; y < spriteRect.y + spriteRect.h; y += 1) for (let x = spriteRect.x; x < spriteRect.x + spriteRect.w; x += 1) {
  const o = (y * viewport.width + x) * 4;
  const a = [poses[0].rgba[o], poses[0].rgba[o + 1], poses[0].rgba[o + 2], poses[0].rgba[o + 3]];
  const c = [poses[1].rgba[o], poses[1].rgba[o + 1], poses[1].rgba[o + 2], poses[1].rgba[o + 3]];
  if (a.some((v, k) => v !== c[k])) poseChangedAtoC += 1;
}
if (poseChangedAtoC < 20) throw new Error("isolated walk poses did not change");

writeFileSync(join(out, "moving-proof.json"), JSON.stringify({
  note: "South (Y) movement driven by the candidate walk ANM: frame index from frameAt() with the clip's 0.15 s delay; camera follows the actor. Pose-only frames render just the sprite over a magenta field keyed to transparency.",
  viewport, ticksPerFrame, delaySeconds: anim.delay, clipFrames,
  frames: frames.map(({ i, tick, clipIndex, cel, camera, worldY }) => ({ i, tick, clipIndex, cel, camera, worldY, file: `frame-${i}.png`, pose: `pose-${i}.png` })),
  checks: { frames: frames.length, terrainSamplesChanged0to2: terrainChanged, spriteRect, posePixelsChangedAtoC: poseChangedAtoC },
}, null, 2) + "\n");
console.log(JSON.stringify({ frames: frames.length, ticksPerFrame, terrainChanged, poseChangedAtoC }));
