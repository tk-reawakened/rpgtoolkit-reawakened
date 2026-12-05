/** Real-player checks around the candidate stall: visible actor, draw order in front/behind, and solid footprint. */
import { readFileSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { deflateSync } from "node:zlib";
import { createEmptyCharacter, createEmptyMainFile, writeBoard, writeCharacter, writeMainFile } from "@tk-reawakened/core";
import { readAssetPack } from "@tk-reawakened/native-data";
import { buildScene } from "../../../../../../packages/editor-model/dist/scene-build.js";
import { encodeRgbaPng, runClosingFrames } from "@tk-reawakened/runner-harness";

const here = dirname(fileURLToPath(import.meta.url));
const root = resolve(here, "../../../../../..");
const read = (p) => new Uint8Array(readFileSync(p));
const unwrap = (r, key) => { if (!r.ok) throw new Error(r.problems?.map((p) => p.message).join("; ") ?? "failed"); return key ? r[key] : r.value ?? r; };
const supplied = unwrap(readAssetPack(readFileSync(join(root, "content/library/archived-street-props/files/Bitmap/library/packs/epic-33-street-props.tkrpack"), "utf8")), "assetPack");
const byId = new Map(supplied.assets.map((a) => [a.id, a]));
const pack = {
  contract: "asset-pack", version: "1.0.0-pre.1", name: "Candidate actor check", projection: "2d", grid: { tileWidth: 32, tileHeight: 32 },
  sources: [
    { id: "candidate", file: "Bitmap/library/props/candidate-stall.png", transparent: { mode: "alpha" } },
    { id: "street", file: "Bitmap/library/props/street-props.png", transparent: { mode: "alpha" } },
  ],
  assets: [
    { id: "candidate-stall", name: "Market stall candidate", kind: "prop", anchor: { x: 48, y: 94, snap: "bottom-center" },
      visuals: [{ source: "candidate", rect: [0, 0, 96, 96] }],
      solid: [{ label: "Footprint", closed: true, points: [[-40, -8], [40, -8], [40, 0], [-40, 0]] }],
      under: [{ label: "Awning", closed: true, attributes: 1, points: [[-40, -90], [40, -90], [40, -10], [-40, -10]] }] },
    ...["solar-bench-front"].map((id) => ({ id, name: byId.get(id).name, kind: "prop", anchor: byId.get(id).anchor, visuals: [{ source: "street", rect: byId.get(id).visuals[0].rect }] })),
  ],
};
const sceneFor = (startX, startY) => ({
  contract: "scene", version: "1.0.0-pre.2", projection: "2d", size: { width: 20, height: 15 },
  floors: [{ id: "ground", tiles: [[300, 1]] }],
  tilePalette: [{}, { legacy: "tiles/ground.tst1" }],
  start: { x: startX, y: startY, floor: "ground" },
  placedPacks: [
    { instanceId: "stall", pack: "Bitmap/library/packs/candidate.tkrpack", asset: "candidate-stall", floor: "ground", x: 320, y: 320 },
    { instanceId: "bench", pack: "Bitmap/library/packs/candidate.tkrpack", asset: "solar-bench-front", floor: "ground", x: 180, y: 320 },
  ],
});
async function runCase(name, start, keys) {
  const files = new Map();
  const built = await buildScene({
    scenePath: `Boards/${name}.tkrscn`, scene: sceneFor(start[0], start[1]),
    resolvePack: async () => pack,
    readSource: async (path) => path === "Bitmap/library/props/candidate-stall.png" ? read(join(here, "market-stall-3x3.png")) : path === "Bitmap/library/props/street-props.png" ? read(join(root, "content/library/archived-street-props/files/Bitmap/library/props/street-props.png")) : null,
    terrain: { tilesets: new Map(), loadTile: async () => null, resolveCrop: async () => null },
  });
  if (!built.ok) throw new Error(built.problems.map((p) => `${p.path}: ${p.message}`).join("; "));
  for (const output of built.outputs) files.set(output.path, output.bytes);
  const ground = new Uint8Array(6 + 32 * 32 * 3); ground[0] = 20; ground[2] = 1; ground[4] = 1; ground.fill(150, 6);
  files.set("Tiles/ground.tst", ground);
  files.set(`Boards/${name}.brd`, unwrap(writeBoard(built.board)));
  for (const clip of ["idle-south", "idle-north", "walk-south", "walk-north", "walk-east", "walk-west", "idle-east", "idle-west"]) files.set(`Misc/characters/hero/${clip}.anm`, read(join(root, "media/basic-demo/Misc/characters/hero", `${clip}.anm`)));
  for (const dir of ["south", "north", "east", "west"]) for (let n = 1; n <= 4; n += 1) files.set(`Bitmap/characters/hero/${dir}-0${n}.png`, read(join(root, "media/basic-demo/Bitmap/characters/hero", `${dir}-0${n}.png`)));
  const movements = Array(8).fill("");
  ["south", "north", "east", "west"].forEach((dir, index) => { movements[index] = `characters/hero/walk-${dir}.anm`; });
  const idle = Array(8).fill("");
  ["south", "north", "east", "west"].forEach((dir, index) => { idle[index] = `characters/hero/idle-${dir}.anm`; });
  files.set("Chrs/hero.tem", unwrap(writeCharacter({ ...createEmptyCharacter(), minor: 5, name: "Hero", movementAnimations: movements, idleAnimations: idle, speed: 0.15, idleTime: 0.1, battleStances: Array(6).fill("") })));
  files.set("main.gam", unwrap(writeMainFile({ ...createEmptyMainFile(), major: 2, minor: 9, startupPrg: "", initBoard: `${name}.brd`, initChar: "hero.tem" })));
  const plan = { schema: 1, seed: 9, width: 640, height: 480, maxTicks: 170, bundled: [], batches: [1], keys: keys.map((tick) => ({ tick, name: "ArrowRight", code: "ArrowRight" })), frames: [{ label: name, tick: 150 }], games: [{ name, dialect: "tk3", main: { file: "main.gam" }, expect: { outcome: "boots" } }] };
  const run = runClosingFrames(plan, plan.games[0], files, new Map(), { interactiveRuntime: {
    features: { touch: false, pointer: "none", keyboard: false, gamepad: false, haptics: false, orientation: null },
    displayGeometry: { content: { width: 640, height: 480 }, game: { x: 0, y: 0, width: 640, height: 480 }, safeArea: { top: 0, right: 0, bottom: 0, left: 0 } },
  } });
  const frame = run.frames[0];
  if (!frame) throw new Error(`${name}: no frame`);
  writeFileSync(join(here, `actor-${name}-1x.png`), encodeRgbaPng({ w: frame.width, h: frame.height, rgba: frame.pixels }, (scan) => new Uint8Array(deflateSync(scan))));
  const commands = frame.drawList.commands.filter((c) => c.kind === "blit");
  const hero = commands.map((c, index) => ({ c, index })).filter(({ c }) => c.kind === "blit" && "asset" in c.source && c.source.asset.includes("characters/hero"));
  const stall = commands.map((c, index) => ({ c, index })).filter(({ c }) => c.kind === "blit" && "asset" in c.source && c.source.asset.includes("candidate") || c.kind === "blit" && "asset" in c.source && c.source.asset.includes("stall"));
  return { name, diagnostics: run.diagnostics.length, hero: hero.map((h) => ({ index: h.index, dst: h.c.dst })), stall: stall.map((s) => ({ index: s.index })), vectors: built.board.vectors.length, ticks: run.ticks };
}
const front = await runCase("front", [300, 380], []);
const behind = await runCase("behind", [300, 250], []);
const taps = Array.from({ length: 70 }, (_, i) => 10 + i * 2);
const collide = await runCase("collide", [200, 320], taps);
const summary = (r) => ({ name: r.name, diagnostics: r.diagnostics, hero: r.hero, stallCount: r.stall.length, stallLast: r.stall.at(-1)?.index });
console.log(JSON.stringify({ front: summary(front), behind: summary(behind), collide: summary(collide) }, null, 2));
const ok = front.hero.length > 0 && behind.hero.length > 0 && front.hero[0].index > front.stall.at(-1).index && behind.stall.at(-1).index > behind.hero[0].index && collide.vectors > 0;
console.log(JSON.stringify({ collisionNote: "closing plan presses and releases within one tick, so held-key walking is not exercised; solid vector presence is asserted instead" }));
console.log(ok ? "ACTOR-CHECK OK" : "ACTOR-CHECK FAIL");
if (!ok) process.exitCode = 1;
