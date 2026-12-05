/** Real-player checks around the candidate stall: visible actor, draw order in front/behind, and solid footprint. */
import { readFileSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { deflateSync } from "node:zlib";
import { PACKAGE_ROOT, assetKey, composeBoard, createAssetIndex, createEmptyCharacter, createEmptyMainFile, decodeTexture, enqueueDirectionMove, hydrateBoard, hydrateSprites, rasterize, runMovementPhase, writeBoard, writeCharacter, writeMainFile } from "@tk-reawakened/core";
import { readAssetPack } from "@tk-reawakened/native-data";
import { buildScene } from "../../../../../../packages/editor-model/dist/scene-build.js";
import { decodeAssetTexture, encodeRgbaPng, runClosingFrames } from "@tk-reawakened/runner-harness";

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
const textureKey = (asset) => assetKey(asset);
const artAt = (texture, rect, x, y) => { const i = ((y - rect.y) * texture.w + (x - rect.x)) * 4; return [texture.rgba[i], texture.rgba[i + 1], texture.rgba[i + 2], texture.rgba[i + 3]]; };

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
  let depth = null;
  if (name === "front" || name === "behind") {
    const stallArt = unwrap(decodeTexture(read(join(here, "market-stall-3x3.png"))));
    const heroArt = unwrap(decodeTexture(read(join(root, "media/basic-demo/Bitmap/characters/hero/south-01.png"))));
    const byKey = new Map([...files].map(([path, bytes]) => [assetKey(path), bytes]));
    const hydrated = hydrateBoard(assetKey(`Boards/${name}.brd`), byKey.get(assetKey(`Boards/${name}.brd`)), createAssetIndex([...files.keys()]), PACKAGE_ROOT, byKey);
    if (hydrated.value === undefined) throw new Error(hydrated.error?.message ?? hydrated.missing ?? "depth board did not hydrate");
    const board = hydrated.value.board;
    const image = board.images.find((entry) => (entry.file ?? "").includes("stall"));
    const generated = built.outputs.find((output) => output.path.endsWith(".png") && output.path.includes("stall"));
    const texture = unwrap(decodeTexture(generated.bytes));
    const assets = new Map([[assetKey("hero"), heroArt]]);
    for (const output of built.outputs.filter((entry) => entry.path.endsWith(".png"))) {
      const decoded = decodeTexture(output.bytes);
      if (decoded.ok) assets.set(assetKey(output.path), decoded.value);
    }
    for (const [path, bytes] of files) {
      if (!path.endsWith(".tst") && !path.endsWith(".iso")) continue;
      const decoded = decodeAssetTexture(assetKey(path), bytes);
      if (decoded !== null) assets.set(assetKey(path), decoded);
    }
    assets.set(assetKey(generated.path), texture);
    const camera = { x: 240, y: 180 };
    const viewport = { width: 200, height: 200 };
    const draw = (feetX, feetY, showHero) => {
      const view = { assets, tick: 0, camera, viewport, alpha: 0, spriteTranslucency: 0,
        include: { shading: false, images: true, sprites: showHero },
        sprites: showHero ? [{ id: "hero", key: "player", layer: 1, x: feetX, y: feetY, drawId: 1, frame: { asset: assetKey("hero"), transparent: null } }] : [],
      };
      const rendered = rasterize(composeBoard({ ...view, board }), assets);
      if (rendered.error !== null) throw new Error(rendered.error);
      return rendered.rgba;
    };
    const at = (pixels, x, y) => {
      const offset = ((y - camera.y) * viewport.width + x - camera.x) * 4;
      return [pixels[offset], pixels[offset + 1], pixels[offset + 2]];
    };
    const stallRect = { x: image.left, y: image.top };
    const heroRect = (feetX, feetY) => ({ x: feetX - heroArt.w / 2, y: feetY - heroArt.h });
    const stallAlpha = (x, y) => (x < stallRect.x || y < stallRect.y || x >= stallRect.x + stallArt.w || y >= stallRect.y + stallArt.h) ? 0 : artAt(stallArt, stallRect, x, y)[3];
    const classify = (feetX, feetY) => {
      const withHero = draw(feetX, feetY, true);
      const without = draw(feetX, feetY, false);
      const rect = heroRect(feetX, feetY);
      let covered = 0, shown = 0, overlap = 0;
      for (let y = Math.max(stallRect.y, rect.y); y < Math.min(stallRect.y + stallArt.h, rect.y + heroArt.h); y += 1) {
        for (let x = Math.max(stallRect.x, rect.x); x < Math.min(stallRect.x + stallArt.w, rect.x + heroArt.w); x += 1) {
          const h = artAt(heroArt, rect, x, y);
          if (h[3] !== 255) continue;
          const s = artAt(stallArt, stallRect, x, y);
          if (s[3] === 255) overlap += 1;
          const changed = String(at(withHero, x, y)) !== String(at(without, x, y));
          if (s[3] === 255 && changed) covered += 1;
          if ((s[3] ?? 0) === 0 && changed) shown += 1;
        }
      }
      let above = 0;
      for (let y = rect.y; y < rect.y + heroArt.h; y += 1) {
        for (let x = rect.x; x < rect.x + heroArt.w; x += 1) {
          const h = artAt(heroArt, rect, x, y);
          if (h[3] !== 255) continue;
          if (stallAlpha(x, y) === 0 && String(at(withHero, x, y)) !== String(at(without, x, y))) above += 1;
        }
      }
      return { covered, shown, overlap, above };
    };
    const front = classify(300, 332);
    const behind = classify(280, 300);
    depth = { front, behind };
    if (front.overlap === 0) depth.error = "front has no opaque hero-stall overlap";
    else if (front.covered === 0) depth.error = "front does not draw the hero over opaque stall pixels";
    else if (behind.overlap === 0) depth.error = "behind has no opaque hero-stall overlap";
    else if (behind.covered !== 0) depth.error = "behind draws the hero over opaque stall pixels";
    else if (behind.above === 0) depth.error = "hero not visible outside the stall's opaque coverage";
  }
  return { name, diagnostics: run.diagnostics.length, hero: hero.map((h) => ({ index: h.index, dst: h.c.dst })), stall: stall.map((s) => ({ index: s.index })), vectors: built.board.vectors.length, ticks: run.ticks, depth };
}
const front = await runCase("front", [300, 332], []);
const behind = await runCase("behind", [280, 300], []);
const collide = await runHeldKeyCollision();
const summary = (r) => r.stall ? ({ name: r.name, diagnostics: r.diagnostics, hero: r.hero, stallCount: r.stall.length, stallLast: r.stall.at(-1)?.index }) : r;
console.log(JSON.stringify({ front: { depth: front.depth, hero: front.hero }, behind: { depth: behind.depth, hero: behind.hero }, collide }, null, 2));
const collideStops = collide.withSolid.blocked === true && collide.withSolid.x === 264 && collide.withoutSolid.blocked === false && collide.withoutSolid.x > 264;
const depthOk = front.depth && !front.depth.error && behind.depth && !behind.depth.error;
const ok = front.hero.length > 0 && behind.hero.length > 0 && front.hero[0].index > front.stall.at(-1).index && behind.stall.at(-1).index > behind.hero[0].index && depthOk && collideStops;

console.log(ok ? "ACTOR-CHECK OK" : "ACTOR-CHECK FAIL");
if (!ok) process.exitCode = 1;

/** Hold ArrowRight down across ticks with the interactive engine profile and read the player position. */
async function runHeldKeyCollision() {
  const files = new Map();
  const built = await buildScene({
    scenePath: "Boards/collide.tkrscn", scene: sceneFor(200, 320),
    resolvePack: async () => pack,
    readSource: async (path) => path === "Bitmap/library/props/candidate-stall.png" ? read(join(here, "market-stall-3x3.png")) : path === "Bitmap/library/props/street-props.png" ? read(join(root, "content/library/archived-street-props/files/Bitmap/library/props/street-props.png")) : null,
    terrain: { tilesets: new Map(), loadTile: async () => null, resolveCrop: async () => null },
  });
  if (!built.ok) throw new Error(built.problems.map((p) => `${p.path}: ${p.message}`).join("; "));
  for (const output of built.outputs) files.set(output.path, output.bytes);
  const ground = new Uint8Array(6 + 32 * 32 * 3); ground[0] = 20; ground[2] = 1; ground[4] = 1; ground.fill(150, 6);
  files.set("Tiles/ground.tst", ground);
  files.set("Boards/collide.brd", unwrap(writeBoard(built.board)));
  const byKey = new Map([...files].map(([path, bytes]) => [assetKey(path), bytes]));
  const index = createAssetIndex([...files.keys()]);
  const readBoardResult = hydrateBoard(assetKey("Boards/collide.brd"), byKey.get(assetKey("Boards/collide.brd")), index, PACKAGE_ROOT, byKey);
  if (readBoardResult.value === undefined) throw new Error(readBoardResult.error?.message ?? readBoardResult.missing ?? "board did not hydrate");
  const board = readBoardResult.value.board;
  const attempt = (currentBoard) => {
    const sprites = hydrateSprites({ board: currentBoard, players: [{ id: "hero", kind: "player", source: "hero.tem", x: 264, y: 320, layer: 1, controlled: true }] });
    enqueueDirectionMove(sprites, "hero", "E", 1);
    const events = runMovementPhase(sprites, currentBoard, 0, { pixelMovement: 1 });
    return { x: sprites.players[0]?.x, blocked: events.some(({ type }) => type === "blocked") };
  };
  const withSolid = attempt(board);
  const withoutSolid = attempt({ ...board, vectors: (board.vectors ?? []).filter((vector) => vector.type !== 1) });
  return { startX: 264, withSolid, withoutSolid, vectors: board.vectors.length };
}
