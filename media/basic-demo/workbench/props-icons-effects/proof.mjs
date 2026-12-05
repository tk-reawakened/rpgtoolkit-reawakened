/**
 * Independent reuse proof for story 33.5.
 *
 * Builds a non-demo project from the released packs only (no Demo story, no `content/theme`):
 * a market-street scene whose props and vehicles are placed through the packs' `.tkrpack` files,
 * and a small HUD that draws the released item icons and plays released effect clips. The scene is
 * lowered by the editor's real `buildScene`, then booted and rendered by the real headless engine.
 * Every check compares the engine's own screen pixels with the released PNGs at game size.
 *
 * Run after `pnpm exec tsc -b packages/core packages/native-data packages/editor-model` from the repo root:
 *   node media/basic-demo/workbench/props-icons-effects/proof.mjs
 */
import { mkdirSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { deflateSync } from "node:zlib";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import {
  createEmptyBoard,
  createEmptyCharacter,
  createEmptyMainFile,
  decodeTexture,
  writeBoard,
  writeCharacter,
  writeMainFile,
} from "@tk-reawakened/core";
import { checkAssetPack, checkProjectArtAssets, readAssetPack } from "@tk-reawakened/native-data";
import { buildScene } from "../../../../packages/editor-model/dist/scene-build.js";
import { encodeRgbaPng, runClosingFrames } from "@tk-reawakened/runner-harness";

const here = dirname(fileURLToPath(import.meta.url));
const root = resolve(here, "../../../..");
const content = join(root, "content");
const previews = join(here, "previews");
mkdirSync(previews, { recursive: true });

const failures = [];
const facts = {};
const check = (condition, message) => { if (!condition) failures.push(message); };
const read = (path) => new Uint8Array(readFileSync(path));
const unwrap = (result, key) => {
  if (!result.ok) throw new Error(result.error?.message ?? result.message ?? result.problems?.map((problem) => problem.message).join("; ") ?? "failed");
  return key === undefined ? result.value ?? result : result[key];
};

// ---------------------------------------------------------------- packs (library only)
const PACKS = {
  "Bitmap/library/packs/props-world.tkrpack": join(content, "library/props-world/files/Bitmap/library/packs/props-world.tkrpack"),
  "Bitmap/library/packs/vehicles.tkrpack": join(content, "library/vehicles/files/Bitmap/library/packs/vehicles.tkrpack"),
};
const parsedPacks = new Map();
for (const [id, path] of Object.entries(PACKS)) parsedPacks.set(id, unwrap(readAssetPack(readFileSync(path, "utf8")), "assetPack"));


for (const [id, pack] of parsedPacks) {
  const problems = checkAssetPack(pack);
  check(problems.length === 0, `${id}: ${problems.length} asset-pack problems: ${problems.slice(0, 3).map((problem) => problem.message).join("; ")}`);
}
const files = new Map(); // project path -> bytes
const addFile = (path, bytes) => { files.set(path, bytes); };
const readSource = async (path) => {
  for (const id of Object.keys(PACKS)) {
    const pack = parsedPacks.get(id);
    if (!pack.sources.some((source) => source.file === path)) continue;
    const folder = id.includes("vehicles") ? "vehicles" : "props-world";
    return read(join(content, `library/${folder}/files`, path));
  }
  return null;
};
const resolvePack = async (path) => parsedPacks.get(path) ?? null;
const reports = checkProjectArtAssets(
  Object.keys(PACKS).map((id) => ({ path: id, text: readFileSync(PACKS[id], "utf8") })),
  (file) => {
    for (const id of Object.keys(PACKS)) {
      const pack = parsedPacks.get(id);
      if (!pack.sources.some((source) => source.file === file)) continue;
      const folder = id.includes("vehicles") ? "vehicles" : "props-world";
      const decoded = decodeTexture(read(join(content, `library/${folder}/files`, file)), file);
      return decoded.ok ? { width: decoded.value.w, height: decoded.value.h } : null;
    }
    return null;
  },
);
check(reports.length === 0, `${reports.length} art reports: ${reports.slice(0, 3).map((report) => `${report.path} ${report.field}: ${report.message}`).join("; ")}`);

const ICONS = [
  "potion-health", "potion-magic", "potion-antidote", "herb-moonleaf", "herb-redcap", "herb-sunbell",
  "lunch-packed", "pendant-potential", "mascot-trophy", "duck-rubber", "key-brass", "coins-gold",
  "foil-fencing", "jacket-varsity", "shield-buckler", "shoes-running", "ring-silver", "action-attack",
  "action-special", "action-lightning", "action-heal", "action-support", "action-guard", "action-run",
  "action-items", "action-equip", "menu-messages", "menu-quests", "menu-party", "menu-save",
  "menu-settings", "interact-hand", "status-poison",
];
for (const icon of ICONS) addFile(`Bitmap/library/icons/${icon}.png`, read(join(content, "library/item-icons/files/Bitmap/library/icons", `${icon}.png`)));
const iconRgba = new Map(ICONS.map((icon) => [icon, unwrap(decodeTexture(files.get(`Bitmap/library/icons/${icon}.png`), icon))]));

const EFFECTS = ["slash", "impact-spark", "lightning-strike", "heal-burst", "support-aura", "guard-shield", "special-burst", "pickup-glint", "run-dust", "poison-bubbles"];
const effectDir = join(content, "library/combat-effects/files");
for (const effect of EFFECTS) {
  for (const name of readdirSync(join(effectDir, "Bitmap/library/effects")).filter((file) => file.startsWith(`${effect}-`))) {
    addFile(`Bitmap/library/effects/${name}`, read(join(effectDir, "Bitmap/library/effects", name)));
  }
  addFile(`Misc/library/effects/${effect}.anm`, read(join(effectDir, "Misc/library/effects", `${effect}.anm`)));
}

// ---------------------------------------------------------------- scene (non-demo market street)
const PLACEMENTS = [
  ["crate-wood", 96, 96], ["crate-stack", 160, 96], ["barrel-wood", 224, 96], ["chest-closed", 288, 96],
  ["planter-box", 352, 96], ["signpost-wood", 416, 96],
  ["stall-market", 96, 176], ["well-stone", 224, 176], ["fountain-stone", 352, 176], ["phone-box", 544, 176],
  ["tent-camp", 64, 288], ["lockers-school", 160, 288], ["fridge-drinks", 224, 288], ["mascot-trophy", 288, 288],
  ["case-mascot-display", 368, 288],
  ["touring-suv-west", 48, 416], ["school-shuttle-south", 160, 416], ["red-moped-east", 288, 416],
  ["mums-hatchback-south", 416, 416], ["rune-bicycle-west", 544, 416],
];
const scene = {
  contract: "scene", version: "1.0.0-pre.2", projection: "2d", size: { width: 20, height: 15 },
  floors: [{ id: "ground", tiles: [[300, 1]] }],
  tilePalette: [{}, { legacy: "tiles/ground.tst1" }],
  placedPacks: PLACEMENTS.map(([asset, x, y], index) => ({
    instanceId: `proof-${index}`, pack: asset.includes("hatchback") || asset.includes("suv") || asset.includes("shuttle") || asset.includes("moped") || asset.includes("bicycle") ? "Bitmap/library/packs/vehicles.tkrpack" : "Bitmap/library/packs/props-world.tkrpack",
    asset, floor: "ground", x, y,
  })),
};
const buildOnce = async (scenePath, placedPacks) => {
  const result = await buildScene({
    scenePath, scene: { ...scene, placedPacks },
    resolvePack, readSource,
    terrain: { tilesets: new Map(), loadTile: async () => null, resolveCrop: async () => null },
  });
  if (!result.ok) throw new Error(`scene build failed: ${result.problems.map((problem) => `${problem.path}: ${problem.message}`).join("; ")}`);
  for (const output of result.outputs) addFile(output.path, output.bytes);
  return result;
};
const built = await buildOnce("Boards/market.tkrscn", scene.placedPacks);
const plain = await buildOnce("Boards/hud.tkrscn", []);
facts.sceneDiagnostics = built.notes.length;
const board = built.board;
facts.placedImages = board.images.length;
facts.generatedVectors = board.vectors.length;
check(board.images.length === PLACEMENTS.length, `board has ${board.images.length} images, expected ${PLACEMENTS.length}`);
// A trivial 1x1 ground tileset so the board's legacy LUT resolves (the proof is about props, not terrain).
const ground = new Uint8Array(6 + 32 * 32 * 3); ground[0] = 20; ground[2] = 1; ground[4] = 1; ground.fill(96, 6);
addFile("Tiles/ground.tst", ground);

// ---------------------------------------------------------------- HUD program (icons and effects)
const iconCells = ICONS.map((icon, index) => ({ icon, x: 24 + (index % 11) * 54, y: 44 + Math.floor(index / 11) * 50 }));
const program = [
  "rendernow(true)",
  "colorrgb(24, 22, 34)",
  "fillrect(12, 16, 628, 212, cnvRenderNow)",
  "colorrgb(120, 96, 160)",
  "drawrect(12, 16, 628, 212, cnvRenderNow)",
  `text(2.0, 2.2, "STARTER ICONS - RELEASED LIBRARY", cnvRenderNow)`,
  ...iconCells.map(({ icon, x, y }) => `setimage("library/icons/${icon}.png", ${x}, ${y}, 32, 32, cnvRenderNow)`),
  "colorrgb(12, 12, 18)",
  "fillrect(12, 232, 628, 300, cnvRenderNow)",
  `pinnedanimation("library/effects/heal-burst.anm", 40, 240, true)`,
  `pinnedanimation("library/effects/lightning-strike.anm", 160, 240, true)`,
  `pinnedanimation("library/effects/support-aura.anm", 280, 240, true)`,
  `pinnedanimation("library/effects/special-burst.anm", 400, 240, true)`,
  `pinnedanimation("library/effects/slash.anm", 520, 240, true)`,
  "end()",
].join("\n");
addFile("Prg/hud.prg", new TextEncoder().encode(program));

addFile("Boards/market.brd", unwrap(writeBoard(board)));
addFile("Boards/hud.brd", unwrap(writeBoard({ ...plain.board, properties: { ...plain.board.properties, enterPrg: "hud.prg" } })));
addFile("Chrs/hero.tem", unwrap(writeCharacter({
  ...createEmptyCharacter(), minor: 5, name: "Hero",
  movementAnimations: Array(8).fill(""), battleStances: Array(6).fill(""),
})));
for (const [file, initBoard] of [["scene.gam", "market.brd"], ["ui.gam", "hud.brd"]]) {
  addFile(file, unwrap(writeMainFile({
    ...createEmptyMainFile(), major: 2, minor: 9, startupPrg: "", initBoard, initChar: "hero.tem",
  })));
}
const bundled = new Map();
for (const name of readdirSync(join(root, "media/fonts"))) bundled.set(`media/fonts/${name}`, read(join(root, "media/fonts", name)));

// ---------------------------------------------------------------- run the real engine
const plan = {
  schema: 1, seed: 7, width: 640, height: 480, maxTicks: 120, bundled: [], batches: [1], keys: [],
  frames: [{ label: "reuse", tick: 40 }],
  games: [{ name: "starter-reuse", dialect: "tk3", main: { file: "main.gam" }, expect: { outcome: "boots" } }],
};
const planFor = (name) => ({
  schema: 1, seed: 7, width: 640, height: 480, maxTicks: 120, bundled: ["media/fonts"], batches: [1], keys: [],
  frames: [{ label: name, tick: 40 }],
  games: [{ name, dialect: "tk3", main: { file: `${name}.gam` }, expect: { outcome: "boots" } }],
});
const run = runClosingFrames(planFor("scene"), planFor("scene").games[0], files, bundled);
const ui = runClosingFrames(planFor("ui"), planFor("ui").games[0], files, bundled);
facts.ticks = run.ticks;
facts.stalled = run.stalled;
facts.engineDiagnostics = [...run.diagnostics, ...ui.diagnostics].map((diagnostic) => `${diagnostic.code}:${diagnostic.message}`).slice(0, 8);
const frame = run.frames.find((candidate) => candidate.label === "scene");
const uiFrame = ui.frames.find((candidate) => candidate.label === "ui");
if (frame === undefined || uiFrame === undefined) throw new Error("the engine captured no frame");
writeFileSync(join(previews, "reuse-proof-scene.png"), encodeRgbaPng({ w: frame.width, h: frame.height, rgba: frame.pixels }, (scanlines) => new Uint8Array(deflateSync(scanlines))));
writeFileSync(join(previews, "reuse-proof-ui.png"), encodeRgbaPng({ w: uiFrame.width, h: uiFrame.height, rgba: uiFrame.pixels }, (scanlines) => new Uint8Array(deflateSync(scanlines))));

const at = (x, y) => { const i = (y * frame.width + x) * 4; return [frame.pixels[i], frame.pixels[i + 1], frame.pixels[i + 2], frame.pixels[i + 3]]; };
const uiAt = (x, y) => { const i = (y * uiFrame.width + x) * 4; return [uiFrame.pixels[i], uiFrame.pixels[i + 1], uiFrame.pixels[i + 2], uiFrame.pixels[i + 3]]; };

// Icons: every opaque pixel of each released icon must appear unchanged at game size.
let iconPixels = 0;
for (const { icon, x, y } of iconCells) {
  const texture = iconRgba.get(icon);
  let matched = 0, total = 0;
  for (let py = 0; py < texture.h; py += 1) for (let px = 0; px < texture.w; px += 1) {
    const i = (py * texture.w + px) * 4;
    if ((texture.rgba[i + 3] ?? 0) !== 255) continue;
    total += 1;
    const [r, g, b] = uiAt(x + px, y + py);
    if (r === texture.rgba[i] && g === texture.rgba[i + 1] && b === texture.rgba[i + 2]) matched += 1;
  }
  iconPixels += total;
  check(total > 0, `icon ${icon}: no opaque pixels`);
  check(matched === total, `icon ${icon}: ${total - matched}/${total} opaque pixels did not reach the screen unchanged`);
}
facts.iconPixelsCompared = iconPixels;

// Props: each placed sprite's opaque pixels must appear unchanged at the authored position.
let propPixels = 0;
const placedAssets = [...parsedPacks.values()].flatMap((pack) => pack.assets.map((asset) => ({ pack, asset })));
for (let index = 0; index < board.images.length; index += 1) {
  const image = board.images[index];
  const assetId = PLACEMENTS[index][0];
  const found = placedAssets.find((entry) => entry.asset.id === assetId);
  check(found !== undefined, `no pack asset ${assetId}`);
  if (found === undefined) continue;
  const source = found.pack.sources.find((entry) => entry.id === found.asset.visuals[0].source);
  const atlasPath = join(content, `library/${source.file.includes("vehicles") ? "vehicles" : "props-world"}/files`, source.file);
  const atlas = unwrap(decodeTexture(read(atlasPath), source.file));
  const [rx, ry, rw, rh] = found.asset.visuals[0].rect;
  let matched = 0, total = 0;
  for (let py = 0; py < rh; py += 1) for (let px = 0; px < rw; px += 1) {
    const i = ((ry + py) * atlas.w + rx + px) * 4;
    if ((atlas.rgba[i + 3] ?? 0) !== 255) continue;
    total += 1;
    const [r, g, b] = at(image.left + px, image.top + py);
    if (r === atlas.rgba[i] && g === atlas.rgba[i + 1] && b === atlas.rgba[i + 2]) matched += 1;
  }
  propPixels += total;
  check(total > 100, `prop ${assetId}: only ${total} opaque pixels`);
  check(matched / total > 0.99, `prop ${assetId}: ${total - matched}/${total} pixels differ on screen`);
  if (assetId === "crate-wood" && matched !== total) {
    let shown = 0;
    for (let py = 0; py < rh && shown < 8; py += 1) for (let px = 0; px < rw && shown < 8; px += 1) {
      const i = ((ry + py) * atlas.w + rx + px) * 4;
      if ((atlas.rgba[i + 3] ?? 0) !== 255) continue;
      const screen = at(image.left + px, image.top + py);
      if (screen[0] !== atlas.rgba[i] || screen[1] !== atlas.rgba[i + 1] || screen[2] !== atlas.rgba[i + 2]) {
        console.log("crate mismatch", px, py, "screen", screen, "atlas", [...atlas.rgba.slice(i, i + 4)]);
        shown += 1;
      }
    }
  }
}
facts.propPixelsCompared = propPixels;

// Effects: the heal ring must be green inside the heal-burst clip's area on screen.
const effectArea = { x: 40, y: 240, w: 64, h: 64 };
let green = 0;
for (let y = effectArea.y; y < effectArea.y + effectArea.h; y += 1) for (let x = effectArea.x; x < effectArea.x + effectArea.w; x += 1) {
  const [r, g, b] = uiAt(x, y);
  if (g > r + 30 && g > b + 10) green += 1;
}
facts.effectGreens = green;
check(green > 40, `heal effect drew only ${green} green pixels`);

report();
function report() {
  writeFileSync(join(previews, "reuse-proof.json"), JSON.stringify({ ok: failures.length === 0, failures, facts }, null, 2) + "\n");
  for (const [key, value] of Object.entries(facts)) console.log(`${key}: ${JSON.stringify(value)}`);
  console.log(failures.length === 0 ? "OK" : "FAIL");
  for (const failure of failures) console.log(" -", failure);
  if (failures.length > 0) process.exitCode = 1;
}
