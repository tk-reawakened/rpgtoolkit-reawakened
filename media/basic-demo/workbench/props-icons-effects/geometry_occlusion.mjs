/** Prove supplied tall props occlude an actor behind but not in front, with real renderer pixels. */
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
const PACKS = {
  "Bitmap/library/packs/epic-33-street-props.tkrpack": "archived-street-props",
  "Bitmap/library/packs/epic-33-lighting.tkrpack": "archived-lighting",
  "Bitmap/library/packs/epic-33-vehicles.tkrpack": "archived-vehicles",
  "Bitmap/library/packs/world-props-additions.tkrpack": "world-props-additions",
  "Bitmap/library/packs/traditional-extras.tkrpack": "traditional-extras",
};
const parsed = new Map();
for (const [path, id] of Object.entries(PACKS)) parsed.set(path, unwrap(readAssetPack(readFileSync(join(root, `content/library/${id}/files`, path), "utf8")), "assetPack"));
const hero = unwrap(decodeTexture(read("media/basic-demo/Bitmap/characters/hero/south-01.png")));
const underTotal = [...parsed.values()].reduce((sum, pack) => sum + pack.assets.reduce((n, asset) => n + (asset.under?.length ?? 0), 0), 0);
if (underTotal === 0) {
  console.log("BLOCKED: no authored walk-behind regions (withheld pending #4651); occlusion proof is not applicable");
  process.exit(2);
}

async function check(asset, packPath) {
  const scene = { contract: "scene", version: "1.0.0-pre.2", projection: "2d", size: { width: 20, height: 15 },
    floors: [{ id: "ground", tiles: [[300, 1]] }, { id: "objects", tiles: [[300, 0]] }], tilePalette: [{}, { legacy: "tiles/ground.tst1" }],
    atmosphere: { background: { image: "review/pattern.png", type: "normal", color: [0, 0, 0] } },
    placedPacks: [{ instanceId: "subject", pack: packPath, asset, floor: "objects", x: 300, y: 300 }] };
  const files = new Map();
  const built = await buildScene({ scenePath: "Boards/occlusion.tkrscn", scene, resolvePack: async (path) => parsed.get(path) ?? null,
    readSource: async (path) => { for (const [candidate, id] of Object.entries(PACKS)) if (parsed.get(candidate).sources.some((s) => s.file === path)) return read(`content/library/${id}/files/${path}`); return null; },
    terrain: { tilesets: new Map(), loadTile: async () => null, resolveCrop: async () => null } });
  if (!built.ok) throw new Error(built.problems.map((p) => `${p.path}: ${p.message}`).join("; "));
  for (const output of built.outputs) files.set(output.path, output.bytes);
  const ground = new Uint8Array(6 + 32 * 32 * 3); ground[0] = 20; ground[2] = 1; ground[4] = 1; ground.fill(150, 6);
  files.set("Tiles/ground.tst", ground);
  files.set("Boards/occlusion.brd", unwrap(writeBoard(built.board)));
  files.set("Bitmap/review/pattern.png", read("media/basic-demo/Bitmap/epic-33-combined-atlas.png"));
  const byKey = new Map([...files].map(([path, bytes]) => [assetKey(path), bytes]));
  const hydrated = hydrateBoard(assetKey("Boards/occlusion.brd"), byKey.get(assetKey("Boards/occlusion.brd")), createAssetIndex([...files.keys()]), PACKAGE_ROOT, byKey);
  if (hydrated.value === undefined) throw new Error(hydrated.error?.message ?? hydrated.missing ?? "board did not hydrate");
  const board = hydrated.value.board;
  const filesOnly = new Map(files);
  const builtOnly = await buildScene({ scenePath: "Boards/occlusion.tkrscn", scene: { ...scene, placedPacks: [] }, resolvePack: async (path) => parsed.get(path) ?? null,
    readSource: async (path) => read(`content/library/${PACKS[packPath]}/files/${path}`),
    terrain: { tilesets: new Map(), loadTile: async () => null, resolveCrop: async () => null } });
  if (!builtOnly.ok) throw new Error(builtOnly.problems.map((p) => `${p.path}: ${p.message}`).join("; "));
  for (const output of builtOnly.outputs) filesOnly.set(output.path, output.bytes);
  filesOnly.set("Boards/occlusion.brd", unwrap(writeBoard(builtOnly.board)));
  const keysOnly = new Map([...filesOnly].map(([path, bytes]) => [assetKey(path), bytes]));
  const hydratedOnly = hydrateBoard(assetKey("Boards/occlusion.brd"), keysOnly.get(assetKey("Boards/occlusion.brd")), createAssetIndex([...filesOnly.keys()]), PACKAGE_ROOT, keysOnly);
  if (hydratedOnly.value === undefined) throw new Error("actor-only board did not hydrate");
  const boardOnly = hydratedOnly.value.board;
  const assets = new Map([[assetKey("hero"), hero], [assetKey("Bitmap/review/pattern.png"), unwrap(decodeTexture(files.get("Bitmap/review/pattern.png")))], [assetKey("Tiles/ground.tst"), decodeTile(files.get("Tiles/ground.tst"))]]);
  for (const output of built.outputs.filter((o) => o.path.endsWith(".png"))) {
    const decoded = decodeTexture(output.bytes);
    if (decoded.ok) assets.set(assetKey(output.path), decoded.value);
  }
  const image = board.images.find((entry) => entry.left !== undefined);
  const camera = { x: 220, y: 160 }; const viewport = { width: 200, height: 220 };
  const draw = (feetY, show, targetBoard = board) => {
    const view = { assets, tick: 0, camera, viewport, alpha: 0, spriteTranslucency: 0,
      include: { shading: false, images: true, sprites: show },
      sprites: show ? [{ id: "hero", key: "player", layer: 2, x: 300, y: feetY, drawId: 1, frame: { asset: assetKey("hero"), transparent: null } }] : [] };
    const rendered = rasterize(composeBoard({ ...view, board: targetBoard }), assets);
    if (rendered.error !== null) throw new Error(rendered.error);
    return rendered.rgba;
  };
  const at = (pixels, x, y) => { const i = ((y - camera.y) * viewport.width + x - camera.x) * 4; return [pixels[i], pixels[i + 1], pixels[i + 2]]; };
  const propTexture = assets.get(assetKey(built.outputs.find((o) => o.path.endsWith(".png")).path));
  const rect = { x: image.left, y: image.top };
  const propAlpha = (x, y) => (x < rect.x || y < rect.y || x >= rect.x + propTexture.w || y >= rect.y + propTexture.h) ? 0 : propTexture.rgba[((y - rect.y) * propTexture.w + (x - rect.x)) * 4 + 3];
  const heroRect = (feetY) => ({ x: 284, y: feetY - 64 });
  const classify = (feetY) => {
    const on = draw(feetY, true), off = draw(feetY, false), actorOnly = draw(feetY, true, boardOnly);
    const r = heroRect(feetY); let overlap = 0, covered = 0, visible = 0, changed = 0, backgroundChanged = 0, transparentMismatch = 0, controlDifferences = 0;
    for (let y = 0; y < viewport.height; y += 1) for (let x = 0; x < viewport.width; x += 1) {
      const wx = x + camera.x, wy = y + camera.y;
      if (wx >= r.x && wx < r.x + 32 && wy >= r.y && wy < r.y + 64) continue;
      if (String(at(on, wx, wy)) !== String(at(off, wx, wy))) backgroundChanged += 1;
    }
    for (let y = r.y; y < r.y + 64; y += 1) for (let x = r.x; x < r.x + 32; x += 1) {
      if (String(at(on, x, y)) !== String(at(actorOnly, x, y))) controlDifferences += 1;
      const hi = ((y - r.y) * hero.w + (x - r.x)) * 4;
      if (hero.rgba[hi + 3] !== 255) continue;
      const prop = propAlpha(x, y) === 255;
      if (prop) overlap += 1;
      if (String(at(on, x, y)) === String(at(off, x, y))) {
        if (propAlpha(x, y) === 0 && String(at(actorOnly, x, y)) !== String(at(off, x, y))) transparentMismatch += 1;
        continue;
      }
      changed += 1;
      if (prop) covered += 1;
      else {
        visible += 1;
        if (String(at(on, x, y)) !== String(at(actorOnly, x, y))) transparentMismatch += 1;
      }
    }
    for (let y = r.y; y < r.y + 64; y += 1) for (let x = r.x; x < r.x + 32; x += 1) {
      if (String(at(on, x, y)) !== String(at(actorOnly, x, y))) controlDifferences += 1;
      const hi = ((y - r.y) * hero.w + (x - r.x)) * 4;
      if (hero.rgba[hi + 3] === 255 || propAlpha(x, y) !== 0) continue;
      if (String(at(on, x, y)) !== String(at(actorOnly, x, y))) transparentMismatch += 1;
    }
    if (controlDifferences === 0) throw new Error(`${feetY}: actor-only control is identical to the composed render; target board was ignored`);
    return { overlap, covered, visible, changed, backgroundChanged, transparentMismatch, controlDifferences };
  };
  const behind = classify(272);
  const front = classify(330);
  return { asset, behind, front };
}
function decodeTile(bytes) {
  const w = 32, h = 32; const rgba = new Uint8Array(w * h * 4);
  for (let i = 0; i < w * h; i += 1) { rgba[i * 4] = bytes[6 + i * 3]; rgba[i * 4 + 1] = bytes[7 + i * 3]; rgba[i * 4 + 2] = bytes[8 + i * 3]; rgba[i * 4 + 3] = 255; }
  return { w, h, rgba };
}
const results = [];
for (const [asset, pack] of [["potion-vending-front", "Bitmap/library/packs/epic-33-street-props.tkrpack"], ["rune-lamp-single", "Bitmap/library/packs/epic-33-lighting.tkrpack"], ["mums-hatchback-south", "Bitmap/library/packs/epic-33-vehicles.tkrpack"], ["market-stall", "Bitmap/library/packs/world-props-additions.tkrpack"], ["stone-well", "Bitmap/library/packs/traditional-extras.tkrpack"], ["wooden-cart", "Bitmap/library/packs/traditional-extras.tkrpack"]]) {
  results.push(await check(asset, pack));
}
const ok = results.every((r) => r.behind.overlap > 0 && r.behind.covered === 0 && r.behind.visible > 0 && r.behind.transparentMismatch === 0 && r.behind.backgroundChanged === 0 && r.behind.controlDifferences > 0 && r.front.controlDifferences > 0 && r.front.covered > 0 && r.front.transparentMismatch === 0 && r.front.backgroundChanged === 0);
for (const r of results) console.log(`${r.asset}: behind overlap=${r.behind.overlap} covered=${r.behind.covered} visible=${r.behind.visible} bgChanged=${r.behind.backgroundChanged} transparentMismatch=${r.behind.transparentMismatch}; front covered=${r.front.covered} bgChanged=${r.front.backgroundChanged} transparentMismatch=${r.front.transparentMismatch}`);
console.log(ok ? "OCCLUSION OK" : "OCCLUSION FAIL");
if (!ok) process.exitCode = 1;
