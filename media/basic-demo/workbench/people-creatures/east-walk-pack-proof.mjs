/** In-engine east walk: capture the engine's own rendered sprite frames and prove the planted sole holds screen x. */
import { mkdirSync, readFileSync, readdirSync, statSync, writeFileSync } from "node:fs";
import { join, relative } from "node:path";
import { TextEncoder } from "node:util";
import { deflateSync } from "node:zlib";
import {
  addActor, assetKey, createAssetIndex, createEmptyBoard, createEmptyMainFile, createEngine,
  enqueueDirectionMove, hydrateSprites, movementPhaseRegistration, readCharacter, registerActorObject, BinaryReader, PACKAGE_ROOT,
  writeBoard, writeMainFile,
} from "../../../../packages/core/src/index.ts";
import { decodePng } from "../../../../packages/core/src/formats/image/png.ts";
import { rasterize } from "../../../../packages/core/src/raster/raster.ts";

const pack = process.argv[2] ?? "/tmp/tkr-people-creatures-installed";
const out = "media/basic-demo/workbench/people-creatures/proof/playback/world";
mkdirSync(out, { recursive: true });
const files = new Map(); const paths = [];
function walk(dir) { for (const name of readdirSync(dir)) { const p = join(dir, name); if (statSync(p).isDirectory()) walk(p); else { const rel = relative(pack, p).replaceAll("\\", "/"); files.set(assetKey(rel), readFileSync(p)); paths.push(rel); } } }
walk(pack);
const archiveFrames = "media/basic-demo/Bitmap/characters/townsperson-villager";
for (const name of readdirSync(archiveFrames)) { if (!name.endsWith(".png")) continue; const path = `Bitmap/characters/townsperson-villager/${name}`; files.set(assetKey(path), readFileSync(join(archiveFrames, name))); paths.push(path); }
const archiveAnms = "media/basic-demo/Misc/characters/townsperson-villager";
for (const name of readdirSync(archiveAnms)) { if (!name.endsWith(".anm")) continue; const path = `Misc/characters/townsperson-villager/${name}`; files.set(assetKey(path), readFileSync(join(archiveAnms, name))); paths.push(path); }
const put = (path, bytes) => { files.set(assetKey(path), bytes); paths.push(path); };
const unwrap = (r) => { if (!r.ok) throw new Error(r.error.message); return r.value; };
put("media/fonts/tkr-8x8.fnt", readFileSync("media/fonts/tkr-8x8.fnt"));
put("Bitmap/playback-battle-bg.png", readFileSync("media/basic-demo/workbench/people-creatures/proof/playback/playback-battle-bg.png"));
const empty = createEmptyBoard();
put("Boards/start.brd", unwrap(writeBoard({ ...empty, sizeX: 40, sizeY: 20, sizeL: 1, tileMatrix: Array.from({ length: 800 }, () => 0), tileRuns: [{ lutIndex: 0, count: 800, marker: true }], layerTitles: ["",""], properties: { ...empty.properties, backgroundMusic: "", backgroundImage: "playback-battle-bg.png", enterPrg: "", start: { x: 32, y: 32, layer: 1 } } })));
put("main.gam", unwrap(writeMainFile({ ...createEmptyMainFile(), major: 2, minor: 9, startupPrg: "", initBoard: "start.brd", initChar: "", packagePlugins: [] })));
const character = unwrap(readCharacter(new BinaryReader(readFileSync(join(pack, "Chrs/people/townsperson-villager.tem")), "villager.tem")));
const CRCTABLE = (() => { const table = new Uint32Array(256); for (let n = 0; n < 256; n += 1) { let c = n; for (let k = 0; k < 8; k += 1) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; table[n] = c >>> 0; } return table; })();
const crc32 = (bytes) => { let c = 0xffffffff; for (const b of bytes) c = CRCTABLE[(c ^ b) & 255] ^ (c >>> 8); return (c ^ 0xffffffff) >>> 0; };
const chunk = (type, data) => { const t = new TextEncoder().encode(type); const body = new Uint8Array(t.length + data.length); body.set(t); body.set(data, t.length); const o = new Uint8Array(12 + data.length); const v = new DataView(o.buffer); v.setUint32(0, data.length); o.set(body, 4); v.setUint32(8 + data.length, crc32(body)); return o; };
function png(w, h, rgba) { const raw = new Uint8Array(h * (1 + w * 4)); for (let y = 0; y < h; y += 1) { raw[y * (1 + w * 4)] = 0; raw.set(rgba.subarray(y * w * 4, (y + 1) * w * 4), y * (1 + w * 4) + 1); } const ihdr = new DataView(new ArrayBuffer(13)); ihdr.setUint32(0, w); ihdr.setUint32(4, h); ihdr.setUint8(8, 8); ihdr.setUint8(9, 6); const parts = [new Uint8Array([137,80,78,71,13,10,26,10]), chunk("IHDR", new Uint8Array(ihdr.buffer)), chunk("IDAT", deflateSync(raw)), chunk("IEND", new Uint8Array())]; const total = parts.reduce((n, p) => n + p.length, 0); const o = new Uint8Array(total); let at = 0; for (const p of parts) { o.set(p, at); at += p.length; } return o; }
let latest = null; let actorId = null; let queued = false;
const engine = createEngine({ seed: 23, assetIndex: createAssetIndex(paths), assetRoot: PACKAGE_ROOT, mainFile: "main.gam", gameIdentity: "installed-east-walk", width: 320, height: 240, maxTicks: 600,
  startup: { presence: { hasPlayer: () => true }, savedGame: { load: () => ({ kind: "missing" }), restored: () => false } },
  bundled: new Map([[assetKey("media/fonts/tkr-8x8.fnt"), readFileSync("media/fonts/tkr-8x8.fnt")]]),
  phaseRegistrations: [{ phase: "events", run: (state) => { latest = state; if (state.engine.boot?.stage !== "running") return;
    if (state.actors.actors.length === 0) {
      const hero = addActor(state.actors, { kind: "party", source: "people/townsperson-villager.tem", name: "Villager", stats: { hp: 22, maxHp: 22, smp: 8, maxSmp: 8, dp: 3, fp: 4, level: 1 } });
      registerActorObject(state.vm, state.events, state.actors, hero.id); state.party.members = [hero.id]; state.party.selected = hero.id; actorId = hero.id;
      state.sprites = hydrateSprites({ board: state.world.board, players: [{ id: hero.id, kind: "player", source: "people/townsperson-villager.tem", character, x: 40, y: 96, layer: 1, controlled: true, actorId: hero.id }] });
    }
    if (!queued && actorId !== null && state.time.tick >= 20) { queued = true; enqueueDirectionMove(state.sprites, actorId, "E"); }
    const player = state.sprites.players[0];
    if (queued && player !== undefined && player.state === "waiting" && player.x < 300) enqueueDirectionMove(state.sprites, actorId, "E");
  } }, movementPhaseRegistration()] });

function render() {
  const list = engine.drawList(0, { shading: true, images: true, sprites: true });
  const assets = new Map();
  for (const command of list.commands) {
    if (command.kind !== "blit" || !("asset" in command.source)) continue;
    const bytes = files.get(command.source.asset); if (bytes === undefined) continue;
    const decoded = decodePng(bytes, command.source.asset); if (decoded.ok) assets.set(command.source.asset, decoded.value);
  }
  const rendered = rasterize(list, assets); if (rendered.error !== null) throw new Error(rendered.error);
  const actor = list.commands.find((command) => command.kind === "blit" && command.dst.w === 32 && command.dst.h === 64 && "asset" in command.source && /townsperson-villager\/east-0/i.test(command.source.asset));
  return actor === undefined ? null : { width: rendered.width, height: rendered.height, rgba: rendered.rgba, dst: actor.dst, asset: actor.source.asset };
}
const same = (rgb, target) => rgb[0] === target[0] && rgb[1] === target[1] && rgb[2] === target[2];
const centroid = (points) => points.length ? Math.round((points.reduce((sum, p) => sum + p.x, 0) / points.length) * 10) / 10 : null;
const nearColour = [116, 74, 50], farColour = [78, 50, 34];
const transitions = [];
let lastFrame = null;
let pendingAssets = [];
let ticksChecked = 0, clippedBlits = 0, missingBlits = 0, tickPixelMismatches = 0;
for (let i = 0; i < 1600 && transitions.length < 9; i += 1) {
  const report = engine.advance(1, pendingAssets); pendingAssets = [];
  for (const request of report.requests) if (request.kind === "asset") pendingAssets.push({ tick: report.tickAfter, event: { kind: "asset", reqId: request.reqId, bytes: files.get(request.key) ?? null } });
  const player = latest?.sprites?.players?.[0]; if (player === undefined) continue;
  const shot = render(); if (shot === null) { if (transitions.length === 0) continue; missingBlits += 1; throw new Error(`missing actor blit at tick ${latest.time.tick}`); }
  ticksChecked += 1;
  if (shot.dst.x < 0 || shot.dst.y < 0 || shot.dst.x + shot.dst.w > shot.width || shot.dst.y + shot.dst.h > shot.height) { clippedBlits += 1; throw new Error(`clipped actor blit at tick ${latest.time.tick}: ${JSON.stringify(shot.dst)}`); }
  const tickDecoded = decodePng(files.get(shot.asset), shot.asset); if (!tickDecoded.ok) throw new Error(tickDecoded.error.message);
  for (let y = 0; y < 64; y += 1) for (let x = 0; x < tickDecoded.value.w; x += 1) {
    const at = (y * tickDecoded.value.w + x) * 4; if (tickDecoded.value.rgba[at + 3] === 0) continue;
    const screen = ((shot.dst.y + y) * shot.width + shot.dst.x + x) * 4;
    if (shot.rgba[screen] !== tickDecoded.value.rgba[at] || shot.rgba[screen + 1] !== tickDecoded.value.rgba[at + 1] || shot.rgba[screen + 2] !== tickDecoded.value.rgba[at + 2]) tickPixelMismatches += 1;
  }
  const frameName = shot.asset.split("/").at(-1).replace(".png", "");
  if (frameName === lastFrame) continue;
  lastFrame = frameName;
  const bytes = files.get(shot.asset); const decoded = decodePng(bytes, shot.asset); if (!decoded.ok) throw new Error(decoded.error.message);
  const { w, rgba } = decoded.value; let opaque = 0, mismatched = 0;
  for (let y = 0; y < 64; y += 1) for (let x = 0; x < w; x += 1) {
    const at = (y * w + x) * 4; if (rgba[at + 3] === 0) continue; opaque += 1;
    const screen = ((shot.dst.y + y) * shot.width + shot.dst.x + x) * 4;
    if (shot.rgba[screen] !== rgba[at] || shot.rgba[screen + 1] !== rgba[at + 1] || shot.rgba[screen + 2] !== rgba[at + 2] || shot.rgba[screen + 3] !== 255) mismatched += 1;
  }
  const near = [], far = [];
  for (let y = 58; y <= 61; y += 1) for (let x = 0; x < w; x += 1) {
    const at = (y * w + x) * 4; if (rgba[at + 3] === 0) continue;
    const rgb = [rgba[at], rgba[at + 1], rgba[at + 2]];
    if (same(rgb, nearColour)) near.push({ x }); else if (same(rgb, farColour)) far.push({ x });
  }
  if (mismatched !== 0) throw new Error(`${frameName}: ${mismatched}/${opaque} archive pixels did not match the engine surface`);
  const localNear = centroid(near), localFar = centroid(far);
  if (localNear === null || localFar === null) throw new Error(`${frameName}: missing sole colour`);
  transitions.push({
    frame: frameName, tick: latest.time.tick, actorX: player.x, screenDstX: shot.dst.x,
    localNear, localFar,
    screenNear: Math.round((shot.dst.x + localNear) * 10) / 10, screenFar: Math.round((shot.dst.x + localFar) * 10) / 10,
    worldNear: Math.round((player.x - 16 + localNear) * 10) / 10, worldFar: Math.round((player.x - 16 + localFar) * 10) / 10,
    opaque, mismatched, rgba: shot.rgba.slice(), width: shot.width, height: shot.height, shot,
  });
}
const expectedSequence = ["east-01", "east-02", "east-03", "east-04", "east-01", "east-02", "east-03", "east-04", "east-01"];
if (transitions.length !== 9) throw new Error(`expected nine actual transitions, got ${transitions.map((f) => f.frame).join(",")}`);
for (let i = 0; i < 9; i += 1) if (transitions[i].frame !== expectedSequence[i]) throw new Error(`transition ${i} was ${transitions[i].frame}, expected ${expectedSequence[i]}`);
const allCadence = transitions.slice(1).map((frame, index) => frame.tick - transitions[index].tick);
const steady = transitions.slice(4);
const cadence = steady.slice(1).map((frame, index) => frame.tick - steady[index].tick);
if (cadence.some((gap) => gap !== 9)) throw new Error(`steady engine cadence was not 9 ticks: ${cadence.join(",")}`);
const actorDeltas = steady.slice(1).map((frame, index) => frame.actorX - steady[index].actorX);
if (actorDeltas.some((delta) => delta !== 12)) throw new Error(`steady actor advance was not 12 px/frame: ${actorDeltas.join(",")}`);
const spread = (values) => Math.max(...values) - Math.min(...values);
const nearWorldSpread = spread(steady.slice(0, 3).map((frame) => frame.worldNear));
const farWorldSpread = spread([steady[2].worldFar, steady[3].worldFar, steady[4].worldFar]);
const nearScreenSpread = spread(steady.slice(0, 3).map((frame) => frame.screenNear));
const farScreenSpread = spread([steady[2].screenFar, steady[3].screenFar, steady[4].screenFar]);
if (nearWorldSpread > 1 || farWorldSpread > 0.1) throw new Error(`steady world planting failed: near ${nearWorldSpread}, far ${farWorldSpread}`);
for (let i = 0; i < steady.length; i += 1) writeFileSync(`${out}/east-walk-${i + 1}.png`, png(steady[i].width, steady[i].height, steady[i].rgba));
const report = {
  pack, direction: "east",
  scope: "fixed media/basic-demo archive cels/clips loaded over the installed actor template; not the published candidate pack",
  transitions: transitions.map(({ rgba, shot, ...rest }) => rest),
  frames: steady.map(({ rgba, shot, ...rest }) => rest),
  allTransitionCadenceTicks: allCadence, steadyCadenceTicks: cadence,
  actorDeltasPx: actorDeltas,
  planted: {
    nearFrames: ["steady A", "steady C", "steady B"], nearWorld: steady.slice(0, 3).map((frame) => frame.worldNear), nearWorldSpreadPx: nearWorldSpread,
    farFrames: ["steady B", "steady D", "next steady A"], farWorld: [steady[2].worldFar, steady[3].worldFar, steady[4].worldFar], farWorldSpreadPx: farWorldSpread,
    nearScreenSpreadPx: nearScreenSpread, farScreenSpreadPx: farScreenSpread,
  },
  spriteAnchorX: 16,
  tickChecks: { ticksChecked, missingBlits, clippedBlits, tickPixelMismatches },
  note: "Every actual transition is recorded from a steady cycle. World x is actor state x minus the 16 px sprite anchor plus the archive cel sole centroid; every tick is checked for a present, unclipped, pixel-exact actor blit. Cadence must be 9 ticks and actor advance 12 px per frame.",
};
writeFileSync(`${out}/east-walk-report.json`, JSON.stringify(report, null, 2) + "\n");
console.log(JSON.stringify(report.planted, null, 2));
