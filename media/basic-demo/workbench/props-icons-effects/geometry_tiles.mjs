/** Evidence for #4651: a populated tile layer is redrawn over an actor behind transparent prop pixels. */
import { readFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { PACKAGE_ROOT, assetKey, composeBoard, createAssetIndex, decodeTexture, hydrateBoard, rasterize, writeBoard } from "@tk-reawakened/core";
import { readAssetPack } from "@tk-reawakened/native-data";
import { buildScene } from "../../../../packages/editor-model/dist/scene-build.js";

const here = dirname(fileURLToPath(import.meta.url));
const root = resolve(here, "../../../..");
const read = (p) => new Uint8Array(readFileSync(join(root, p)));
const unwrap = (r, key) => { if (!r.ok) throw new Error(r.problems?.map((p) => p.message).join("; ") ?? "failed"); return key ? r[key] : r.value ?? r; };
const packPath = "Bitmap/library/packs/epic-33-street-props.tkrpack";
const pack = unwrap(readAssetPack(readFileSync(join(root, "content/library/archived-street-props/files", packPath), "utf8")), "assetPack");
const hero = unwrap(decodeTexture(read("media/basic-demo/Bitmap/characters/hero/south-01.png")));
const palette = [{}, { legacy: "tiles/ground.tst1" }];

async function boardWithPlacement(place) {
  const files = new Map();
  const scene = { contract: "scene", version: "1.0.0-pre.2", projection: "2d", size: { width: 20, height: 15 },
    floors: [{ id: "ground", tiles: [[300, 1]] }], tilePalette: palette,
    placedPacks: place ? [{ instanceId: "subject", pack: packPath, asset: "potion-vending-front", floor: "ground", x: 300, y: 300 }] : [] };
  const built = await buildScene({ scenePath: "Boards/tiles.tkrscn", scene, resolvePack: async () => pack,
    readSource: async (path) => read(`content/library/archived-street-props/files/${path}`),
    terrain: { tilesets: new Map(), loadTile: async () => null, resolveCrop: async () => null } });
  if (!built.ok) throw new Error(built.problems.map((p) => `${p.path}: ${p.message}`).join("; "));
  for (const output of built.outputs) files.set(output.path, output.bytes);
  const ground = new Uint8Array(6 + 32 * 32 * 3); ground[0] = 20; ground[2] = 1; ground[4] = 1; ground.fill(150, 6);
  files.set("Tiles/ground.tst", ground);
  files.set("Boards/tiles.brd", unwrap(writeBoard(built.board)));
  const byKey = new Map([...files].map(([path, bytes]) => [assetKey(path), bytes]));
  const hydrated = hydrateBoard(assetKey("Boards/tiles.brd"), byKey.get(assetKey("Boards/tiles.brd")), createAssetIndex([...files.keys()]), PACKAGE_ROOT, byKey);
  if (hydrated.value === undefined) throw new Error(hydrated.error?.message ?? hydrated.missing ?? "board did not hydrate");
  const assets = new Map([[assetKey("hero"), hero], [assetKey("Tiles/ground.tst"), decodeTile(files.get("Tiles/ground.tst"))]]);
  for (const output of built.outputs.filter((o) => o.path.endsWith(".png"))) { const decoded = decodeTexture(output.bytes); if (decoded.ok) assets.set(assetKey(output.path), decoded.value); }
  return { board: hydrated.value.board, assets, outputs: built.outputs };
}
function decodeTile(bytes) { const w = 32, h = 32; const rgba = new Uint8Array(w * h * 4); for (let i = 0; i < w * h; i += 1) { rgba[i*4]=bytes[6+i*3]; rgba[i*4+1]=bytes[7+i*3]; rgba[i*4+2]=bytes[8+i*3]; rgba[i*4+3]=255; } return { w, h, rgba }; }
const withProp = await boardWithPlacement(true);
const withoutProp = await boardWithPlacement(false);
const camera = { x: 220, y: 160 }; const viewport = { width: 200, height: 220 };
const view = (board, assets) => ({ assets, tick: 0, camera, viewport, alpha: 0, spriteTranslucency: 0,
  include: { shading: false, images: true, sprites: true },
  sprites: [{ id: "hero", key: "player", layer: 1, x: 300, y: 272, drawId: 1, frame: { asset: assetKey("hero"), transparent: null } }] });
const on = rasterize(composeBoard({ ...view(withProp.board, withProp.assets), board: withProp.board }), withProp.assets);
const off = rasterize(composeBoard({ ...view(withoutProp.board, withoutProp.assets), board: withoutProp.board }), withoutProp.assets);
if (on.error || off.error) throw new Error(on.error ?? off.error);
const image = withProp.board.images.find((entry) => entry.left !== undefined);
const propTexture = withProp.assets.get(assetKey(withProp.outputs.find((o) => o.path.endsWith(".png")).path));
const rect = { x: image.left, y: image.top };
const propAlpha = (x, y) => (x < rect.x || y < rect.y || x >= rect.x + propTexture.w || y >= rect.y + propTexture.h) ? 0 : propTexture.rgba[((y - rect.y) * propTexture.w + (x - rect.x)) * 4 + 3];
const at = (pixels, x, y) => { const i = ((y - camera.y) * viewport.width + x - camera.x) * 4; return [pixels[i], pixels[i+1], pixels[i+2]].join(","); };
const heroRect = { x: 284, y: 208 };
let transparentOverdraw = 0, opaqueCovered = 0;
for (let y = heroRect.y; y < heroRect.y + 64; y += 1) for (let x = heroRect.x; x < heroRect.x + 32; x += 1) {
  const hi = ((y - heroRect.y) * hero.w + (x - heroRect.x)) * 4;
  if (hero.rgba[hi + 3] !== 255) continue;
  if (propAlpha(x, y) === 0 && at(on.rgba, x, y) !== at(off.rgba, x, y)) transparentOverdraw += 1;
  if (propAlpha(x, y) === 255 && at(on.rgba, x, y) === at(off.rgba, x, y)) opaqueCovered += 1;
}
console.log(JSON.stringify({ transparentOverdraw, opaqueCovered, note: "transparentOverdraw > 0 demonstrates #4651: same-layer tiles redraw over actor pixels behind transparent prop art." }));
