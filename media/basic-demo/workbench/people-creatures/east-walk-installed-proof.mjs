/** In-engine east walk of the repaired reviewed candidate world art; tracks near/far boot colours and world planting. */
import { mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";
import { tmpdir } from "node:os";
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
import { contentContribution, parsePackManifest, planContentInstall, verifyContentInstall } from "../../../../packages/editor-model/src/content-pack.ts";

const sourcePack = process.argv[2] ?? "content/library/people-creatures";
const role = process.argv[3] ?? "villager";
const direction = process.argv[4] ?? "east";
const family = role === "courier" ? "townsperson-courier" : "townsperson-villager";
if (!["villager", "courier"].includes(role) || !["east", "west"].includes(direction)) throw new Error("usage: proof <pack> <villager|courier> <east|west>");
const manifestText = readFileSync(join(sourcePack, "pack.json"), "utf8");
const parsedManifest = parsePackManifest(manifestText);
if (!parsedManifest.ok) throw new Error(parsedManifest.problems.join(" "));
const plan = planContentInstall({ release: "proof", packs: [{ manifest: parsedManifest.manifest, read: (path) => readFileSync(join(sourcePack, "files", path)) }] }, [parsedManifest.manifest.id]);
if (!plan.ok) throw new Error(plan.problems.join(" "));
const verified = await verifyContentInstall(plan.plan);
if (!verified.ok) throw new Error(verified.message);
const contribution = contentContribution(plan.plan, verified.files);
const installRoot = mkdtempSync(join(tmpdir(), "tkr-installed-project-"));
process.on("exit", () => rmSync(installRoot, { recursive: true, force: true }));
for (const file of contribution.files) { const target = join(installRoot, file.path); mkdirSync(dirname(target), { recursive: true }); writeFileSync(target, file.bytes); }
const pack = installRoot;
const out = "media/basic-demo/workbench/people-creatures/proof/playback/pack";
mkdirSync(out, { recursive: true });
const files = new Map(); const paths = [];
function walk(dir) { for (const name of readdirSync(dir)) { const p = join(dir, name); if (statSync(p).isDirectory()) walk(p); else { const rel = relative(pack, p).replaceAll("\\", "/"); files.set(assetKey(rel), readFileSync(p)); paths.push(rel); } } }
walk(pack);
const put = (path, bytes) => { files.set(assetKey(path), bytes); paths.push(path); };
const unwrap = (r) => { if (!r.ok) throw new Error(r.error.message); return r.value; };
put("media/fonts/tkr-8x8.fnt", readFileSync("media/fonts/tkr-8x8.fnt"));
put("Bitmap/playback-battle-bg.png", readFileSync("media/basic-demo/workbench/people-creatures/proof/playback/playback-battle-bg.png"));
const empty = createEmptyBoard();
put("Boards/start.brd", unwrap(writeBoard({ ...empty, sizeX: 40, sizeY: 20, sizeL: 1, tileMatrix: Array.from({ length: 800 }, () => 0), tileRuns: [{ lutIndex: 0, count: 800, marker: true }], layerTitles: ["",""], properties: { ...empty.properties, backgroundMusic: "", backgroundImage: "playback-battle-bg.png", enterPrg: "", start: { x: 32, y: 32, layer: 1 } } })));
put("main.gam", unwrap(writeMainFile({ ...createEmptyMainFile(), major: 2, minor: 9, startupPrg: "", initBoard: "start.brd", initChar: "", packagePlugins: [] })));
const character = unwrap(readCharacter(new BinaryReader(readFileSync(join(pack, `Chrs/people/${family}.tem`)), "villager.tem")));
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
      const hero = addActor(state.actors, { kind: "party", source: `people/${family}.tem`, name: "Villager", stats: { hp: 22, maxHp: 22, smp: 8, maxSmp: 8, dp: 3, fp: 4, level: 1 } });
      registerActorObject(state.vm, state.events, state.actors, hero.id); state.party.members = [hero.id]; state.party.selected = hero.id; actorId = hero.id;
      state.sprites = hydrateSprites({ board: state.world.board, players: [{ id: hero.id, kind: "player", source: `people/${family}.tem`, character, x: direction === "east" ? 40 : 200, y: 96, layer: 1, controlled: true, actorId: hero.id }] });
    }
    if (!queued && actorId !== null && state.time.tick >= 20) { queued = true; enqueueDirectionMove(state.sprites, actorId, direction === "east" ? "E" : "W"); }
    const player = state.sprites.players[0];
    if (queued && player !== undefined && player.state === "waiting" && player.x < 300) enqueueDirectionMove(state.sprites, actorId, direction === "east" ? "E" : "W");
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
  const actor = list.commands.find((command) => command.kind === "blit" && command.dst.w === 32 && command.dst.h === 64 && "asset" in command.source && new RegExp(`${family}/${direction}-0`, "i").test(command.source.asset));
  return actor === undefined ? null : { width: rendered.width, height: rendered.height, rgba: rendered.rgba, dst: actor.dst, asset: actor.source.asset };
}
const same = (rgb, target) => rgb[0] === target[0] && rgb[1] === target[1] && rgb[2] === target[2];
const centroid = (points) => points.length ? Math.round((points.reduce((sum, p) => sum + p.x, 0) / points.length) * 10) / 10 : null;

const NEAR_BOOT = [140, 90, 60], FAR_BOOT = [104, 66, 46];
const sameRgb = (rgb, target) => rgb[0] === target[0] && rgb[1] === target[1] && rgb[2] === target[2];
const centre = (points) => points.length ? Math.round((points.reduce((sum, p) => sum + p.x, 0) / points.length) * 10) / 10 : null;
const transitions = [];
let lastFrame = null;
let ticksChecked = 0, missingBlits = 0, clippedBlits = 0, tickPixelMismatches = 0;
let pendingAssets = [];
for (let i = 0; i < 1600 && transitions.length < 9; i += 1) {
  const report = engine.advance(1, pendingAssets); pendingAssets = [];
  for (const request of report.requests) if (request.kind === "asset") pendingAssets.push({ tick: report.tickAfter, event: { kind: "asset", reqId: request.reqId, bytes: files.get(request.key) ?? null } });
  const player = latest?.sprites?.players?.[0];
  if (player === undefined) { if (transitions.length === 0) continue; missingBlits += 1; throw new Error(`missing actor blit at tick ${latest.time.tick}`); }
  let shot = render();
  if (process.env.TKR_EAST_TEST_PERTURB_MISSING === "1" && transitions.length >= 1) shot = null;
  if (shot === null) { if (transitions.length === 0) continue; missingBlits += 1; throw new Error(`missing actor blit at tick ${latest.time.tick}`); }
  ticksChecked += 1;
  if (shot.dst.x < 0 || shot.dst.y < 0 || shot.dst.x + shot.dst.w > shot.width || shot.dst.y + shot.dst.h > shot.height) { clippedBlits += 1; throw new Error(`clipped actor blit at tick ${latest.time.tick}`); }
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
  const boot = [], nearBoot = [], farBoot = [];
  for (let y = 54; y <= 61; y += 1) for (let x = 0; x < w; x += 1) {
    const at = (y * w + x) * 4; if (rgba[at + 3] !== 0) boot.push({ x });
    const rgb = [rgba[at], rgba[at + 1], rgba[at + 2]];
    if (sameRgb(rgb, NEAR_BOOT)) nearBoot.push({ x }); else if (sameRgb(rgb, FAR_BOOT)) farBoot.push({ x });
  }
  if (mismatched !== 0) throw new Error(`${frameName}: ${mismatched}/${opaque} archive pixels did not match the engine surface`);
  const centres = [];
  const xs = [...new Set(boot.map((point) => point.x))].sort((a, b) => a - b);
  let runStart = null, previous = null;
  for (const x of xs) { if (runStart === null) { runStart = x; } else if (x !== previous + 1) { centres.push((runStart + previous) / 2); runStart = x; } previous = x; }
  if (runStart !== null) centres.push((runStart + previous) / 2);
  const nearLocal = centre(nearBoot), farLocal = centre(farBoot);
  if (nearLocal === null || farLocal === null || nearBoot.length === 0 || farBoot.length === 0) throw new Error(`${frameName}: missing anatomical boot colour`);
  transitions.push({
    frame: frameName, tick: latest.time.tick, actorX: player.x, screenDstX: shot.dst.x,
    bootClusters: centres, worldBootClusters: centres.map((centre) => Math.round((player.x - 16 + centre) * 10) / 10),
    nearLocal, farLocal, nearPixels: nearBoot.length, farPixels: farBoot.length,
    nearWorld: Math.round((player.x - 16 + nearLocal) * 10) / 10,
    farWorld: Math.round((player.x - 16 + farLocal) * 10) / 10,
    opaque, mismatched, rgba: shot.rgba.slice(), width: shot.width, height: shot.height, shot,
  });
}
const expectedSequence = Array.from({ length: 9 }, (_, index) => `${direction}-0${(index % 4) + 1}`);
if (transitions.length !== 9) throw new Error(`expected nine actual transitions, got ${transitions.map((f) => f.frame).join(",")}`);
for (let i = 0; i < 9; i += 1) if (transitions[i].frame !== expectedSequence[i]) throw new Error(`transition ${i} was ${transitions[i].frame}, expected ${expectedSequence[i]}`);
const allCadence = transitions.slice(1).map((frame, index) => frame.tick - transitions[index].tick);
const steady = transitions.slice(4);
const steadyCadence = steady.slice(1).map((frame, index) => frame.tick - steady[index].tick);
const steadyActorDeltas = steady.slice(1).map((frame, index) => frame.actorX - steady[index].actorX);
if (steadyCadence.some((gap) => gap !== 9)) throw new Error(`installed candidate cadence was unexpected: ${steadyCadence.join(",")}`);
const expectedDelta = direction === "east" ? 12 : -12;
if (steadyActorDeltas.some((delta) => delta !== expectedDelta)) throw new Error(`installed candidate actor advance was unexpected: ${steadyActorDeltas.join(",")}`);
const planted = {
  nearWorld: [steady[0].nearWorld, steady[1].nearWorld, steady[2].nearWorld],
  farWorld: [steady[2].farWorld, steady[3].farWorld, steady[4].farWorld],
};
planted.nearSpreadPx = Math.max(...planted.nearWorld) - Math.min(...planted.nearWorld);
planted.farSpreadPx = Math.max(...planted.farWorld) - Math.min(...planted.farWorld);
if (planted.nearSpreadPx > 2 || planted.farSpreadPx > 2) throw new Error(`installed candidate planting failed: ${JSON.stringify(planted)}`);
for (let i = 0; i < steady.length; i += 1) writeFileSync(`${out}/east-walk-installed-${role}-${direction}-${i + 1}.png`, png(steady[i].width, steady[i].height, steady[i].rgba));
const report = {
  pack: sourcePack, install: "planContentInstall + verifyContentInstall into a fresh project", direction: "east",
  scope: `published installed candidate pack with manual lower-limb gait repair; ${role} ${direction}; anatomical near/far boots tracked by colour`,
  role, direction,
  transitions: transitions.map(({ rgba, shot, ...rest }) => rest),
  frames: steady.map(({ rgba, shot, ...rest }) => rest),
  allTransitionCadenceTicks: transitions.slice(1).map((frame, index) => frame.tick - transitions[index].tick),
  steadyCadenceTicks: steadyCadence,
  actorDeltasPx: steadyActorDeltas,
  planted,
  tickChecks: { ticksChecked, missingBlits, clippedBlits, tickPixelMismatches },
  plantingSampling: "frame transitions only; continuous sub-frame planting is not claimed",
  note: `Actual installed ${role} ${direction} reference-guided candidate sprites and clips with manually authored lower limbs. Near/far boot colours are tracked to world planting; cadence 9 ticks and actor advance 12 px.`,
};
writeFileSync(`${out}/east-walk-installed-${role}-${direction}.json`, JSON.stringify(report, null, 2) + "\n");
console.log(JSON.stringify({ cadence: steadyCadence, actorDeltas: steadyActorDeltas, planted }, null, 2));
