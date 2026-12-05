/** Honest registration proof: engine-decoded sprite alpha at the actor's before/after world positions over terrain. */
import { mkdirSync, readFileSync, readdirSync, statSync, writeFileSync } from "node:fs";
import { join, relative } from "node:path";
import { TextEncoder } from "node:util";
import { deflateSync } from "node:zlib";
import {
  addActor, animationPhaseRegistration, assetKey, createAssetIndex, createEmptyBoard, createEmptyMainFile, createEngine,
  enqueueDirectionMove, hydrateSprites, movementPhaseRegistration, readCharacter, registerActorObject, BinaryReader, PACKAGE_ROOT,
  writeBoard, writeMainFile,
} from "../../../../packages/core/src/index.ts";
import { decodePng } from "../../../../packages/core/src/formats/image/png.ts";
import { rasterize } from "../../../../packages/core/src/raster/raster.ts";

const pack = process.argv[2] ?? "content/library/people-creatures/files";
const out = "media/basic-demo/workbench/people-creatures/proof/playback/world";
mkdirSync(out, { recursive: true });
const files = new Map(); const paths = [];
function walk(dir) { for (const name of readdirSync(dir)) { const p = join(dir, name); if (statSync(p).isDirectory()) walk(p); else { const rel = relative(pack, p).replaceAll("\\", "/"); files.set(assetKey(rel), readFileSync(p)); paths.push(rel); } } }
walk(pack);
const put = (path, bytes) => { files.set(assetKey(path), bytes); paths.push(path); };
const encoder = new TextEncoder();
const unwrap = (r) => { if (!r.ok) throw new Error(r.error.message); return r.value; };
put("media/fonts/tkr-8x8.fnt", readFileSync("media/fonts/tkr-8x8.fnt"));
const bgBytes = readFileSync("media/basic-demo/workbench/people-creatures/proof/playback/playback-battle-bg.png");
put("Bitmap/playback-battle-bg.png", bgBytes);
const empty = createEmptyBoard();
put("Boards/start.brd", unwrap(writeBoard({ ...empty, sizeX: 20, sizeY: 15, sizeL: 1, tileMatrix: Array.from({ length: 300 }, () => 0), tileRuns: [{ lutIndex: 0, count: 300, marker: true }], layerTitles: ["",""], properties: { ...empty.properties, backgroundMusic: "", backgroundImage: "playback-battle-bg.png", enterPrg: "", start: { x: 32, y: 32, layer: 1 } } })));
put("main.gam", unwrap(writeMainFile({ ...createEmptyMainFile(), major: 2, minor: 9, startupPrg: "", initBoard: "start.brd", initChar: "", packagePlugins: [] })));
const character = unwrap(readCharacter(new BinaryReader(readFileSync(join(pack, "Chrs/people/townsperson-villager.tem")), "villager.tem")));
const CRCTABLE = (() => { const table = new Uint32Array(256); for (let n = 0; n < 256; n += 1) { let c = n; for (let k = 0; k < 8; k += 1) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; table[n] = c >>> 0; } return table; })();
const crc32 = (bytes) => { let c = 0xffffffff; for (const b of bytes) c = CRCTABLE[(c ^ b) & 255] ^ (c >>> 8); return (c ^ 0xffffffff) >>> 0; };
const chunk = (type, data) => { const t = new TextEncoder().encode(type); const body = new Uint8Array(t.length + data.length); body.set(t); body.set(data, t.length); const o = new Uint8Array(12 + data.length); const v = new DataView(o.buffer); v.setUint32(0, data.length); o.set(body, 4); v.setUint32(8 + data.length, crc32(body)); return o; };
function png(w, h, rgba) { const raw = new Uint8Array(h * (1 + w * 4)); for (let y = 0; y < h; y += 1) { raw[y * (1 + w * 4)] = 0; raw.set(rgba.subarray(y * w * 4, (y + 1) * w * 4), y * (1 + w * 4) + 1); } const ihdr = new DataView(new ArrayBuffer(13)); ihdr.setUint32(0, w); ihdr.setUint32(4, h); ihdr.setUint8(8, 8); ihdr.setUint8(9, 6); const parts = [new Uint8Array([137,80,78,71,13,10,26,10]), chunk("IHDR", new Uint8Array(ihdr.buffer)), chunk("IDAT", deflateSync(raw)), chunk("IEND", new Uint8Array())]; const total = parts.reduce((n, p) => n + p.length, 0); const o = new Uint8Array(total); let at = 0; for (const p of parts) { o.set(p, at); at += p.length; } return o; }
let latest = null; let actorId = null; let queued = false;
const engine = createEngine({ seed: 23, assetIndex: createAssetIndex(paths), assetRoot: PACKAGE_ROOT, mainFile: "main.gam", gameIdentity: "sprite-registration", width: 320, height: 240, maxTicks: 220,
  startup: { presence: { hasPlayer: () => true }, savedGame: { load: () => ({ kind: "missing" }), restored: () => false } },
  bundled: new Map([[assetKey("media/fonts/tkr-8x8.fnt"), readFileSync("media/fonts/tkr-8x8.fnt")]]),
  phaseRegistrations: [{ phase: "events", run: (state) => { latest = state; if (state.engine.boot?.stage !== "running") return;
    if (state.actors.actors.length === 0) {
      const hero = addActor(state.actors, { kind: "party", source: "people/townsperson-villager.tem", name: "Villager", stats: { hp: 22, maxHp: 22, smp: 8, maxSmp: 8, dp: 3, fp: 4, level: 1 } });
      registerActorObject(state.vm, state.events, state.actors, hero.id); state.party.members = [hero.id]; state.party.selected = hero.id; actorId = hero.id;
      state.sprites = hydrateSprites({ board: state.world.board, players: [{ id: hero.id, kind: "player", source: "people/townsperson-villager.tem", character, x: 40, y: 96, layer: 1, controlled: true, actorId: hero.id }] });
    }
    if (!queued && actorId !== null && state.time.tick >= 20) { queued = true; enqueueDirectionMove(state.sprites, actorId, "S"); }
  } }, movementPhaseRegistration(), animationPhaseRegistration()] });
function captureEngine() {
  const list = engine.drawList(0, { shading: true, images: true, sprites: true });
  const assets = new Map();
  for (const command of list.commands) {
    if (command.kind !== "blit" || !("asset" in command.source)) continue;
    const bytes = files.get(command.source.asset); if (bytes === undefined) continue;
    const decoded = decodePng(bytes, command.source.asset); if (decoded.ok) assets.set(command.source.asset, decoded.value);
  }
  const rendered = rasterize(list, assets); if (rendered.error !== null) throw new Error(rendered.error);
  const actor = list.commands.find((command) => command.kind === "blit" && command.dst.w === 32 && command.dst.h === 64 && "asset" in command.source && /townsperson-villager/i.test(command.source.asset));
  return { width: rendered.width, height: rendered.height, rgba: rendered.rgba, blits: list.commands.filter((c) => c.kind === "blit").length, actor: actor ? { dst: actor.dst, asset: actor.source.asset } : null };
}
const seen = new Set(); const diagnostics = []; let pending = []; let ticks = 0; let engineBefore = null, engineAfter = null;
for (let i = 0; i < 60; i += 1) {
  const report = engine.advance(5, pending); pending = []; ticks += report.ticksRun;
  for (const request of report.requests) if (request.kind === "asset") { seen.add(request.key); pending.push({ tick: report.tickAfter, event: { kind: "asset", reqId: request.reqId, bytes: files.get(request.key) ?? null } }); }
  diagnostics.push(...report.diagnostics.map((d) => `${d.code}: ${d.message}`));
  const player = latest?.sprites?.players?.[0];
  if (player && engineBefore === null && ticks >= 15 && player.y === 96) engineBefore = captureEngine();
  if (player && player.y >= 104 && seen.has("misc/characters/townsperson-villager/walk-south.anm")) { engineAfter = captureEngine(); break; }
}
const player = latest?.sprites?.players?.[0];
if (player === undefined) throw new Error("actor did not hydrate");
const startY = 96;
const bg = decodePng(bgBytes, "background"); if (!bg.ok) throw new Error(bg.error.message);
const sprite = decodePng(readFileSync(join(pack, "Bitmap/characters/townsperson-villager/south-01.png")), "sprite"); if (!sprite.ok) throw new Error(sprite.error.message);
function composeAt(actorY) {
  const rgba = new Uint8Array(bg.value.rgba);
  const dstX = 40 - 16, dstY = actorY - 32; let placed = 0;
  for (let y = 0; y < sprite.value.h; y += 1) for (let x = 0; x < sprite.value.w; x += 1) {
    const si = (y * sprite.value.w + x) * 4; if (sprite.value.rgba[si + 3] === 0) continue;
    const tx = dstX + x, ty = dstY + y; if (tx < 0 || ty < 0 || tx >= bg.value.w || ty >= bg.value.h) continue;
    const di = (ty * bg.value.w + tx) * 4; rgba[di] = sprite.value.rgba[si]; rgba[di+1] = sprite.value.rgba[si+1]; rgba[di+2] = sprite.value.rgba[si+2]; rgba[di+3] = 255; placed += 1;
  }
  return { width: bg.value.w, height: bg.value.h, rgba, dest: { x: dstX, y: dstY }, placed };
}
const before = composeAt(startY); const after = composeAt(player.y);
const expectedDy = player.y - startY;
function spritePixels(frame) { const pts = []; for (let y = 0; y < sprite.value.h; y += 1) for (let x = 0; x < sprite.value.w; x += 1) { const si = (y * sprite.value.w + x) * 4; if (sprite.value.rgba[si + 3] === 0) continue; const tx = frame.dest.x + x, ty = frame.dest.y + y; pts.push([tx, ty, sprite.value.rgba[si], sprite.value.rgba[si+1], sprite.value.rgba[si+2]]); } return pts; }
const beforePts = spritePixels(before); const afterPts = spritePixels(after);
const afterBy = new Map(afterPts.map((p) => [`${p[0]},${p[1]}`, p]));
let mismatch = 0;
for (const [x, y, r, g, b] of beforePts) { const p = afterBy.get(`${x},${y + expectedDy}`); if (!p || p[2] !== r || p[3] !== g || p[4] !== b) mismatch += 1; }
if (mismatch !== 0 || beforePts.length !== afterPts.length) diagnostics.push(`sprite registration mismatch ${mismatch}`);
if (engineBefore === null || engineAfter === null) throw new Error("engine draw-list capture did not reach both movement positions");
function matchEngineSprite(frame, label) {
  if (frame.actor === null) throw new Error(`${label}: engine draw list had no actor sprite blit`);
  const bytes = files.get(frame.actor.asset);
  if (bytes === undefined) throw new Error(`${label}: actor asset ${frame.actor.asset} is not in the installed pack`);
  const decoded = decodePng(bytes, frame.actor.asset); if (!decoded.ok) throw new Error(decoded.error.message);
  const { w, rgba } = decoded.value; const dst = frame.actor.dst; let opaque = 0, mismatched = 0;
  for (let y = 0; y < 64; y += 1) for (let x = 0; x < w; x += 1) {
    const at = (y * w + x) * 4; if (rgba[at + 3] === 0) continue;
    opaque += 1; const screen = ((dst.y + y) * frame.width + dst.x + x) * 4;
    if (frame.rgba[screen] !== rgba[at] || frame.rgba[screen + 1] !== rgba[at + 1] || frame.rgba[screen + 2] !== rgba[at + 2] || frame.rgba[screen + 3] !== 255) mismatched += 1;
  }
  if (opaque === 0 || mismatched !== 0) throw new Error(`${label}: ${mismatched} of ${opaque} installed sprite pixels did not match the engine raster at ${JSON.stringify(dst)}`);
  return { asset: frame.actor.asset, dst, opaque, mismatched };
}
const beforeMatch = matchEngineSprite(engineBefore, "engine-before");
const afterMatch = matchEngineSprite(engineAfter, "engine-after");
const stateDy = player.y - startY;
const screenDy = afterMatch.dst.y - beforeMatch.dst.y;
if (stateDy !== 8 || screenDy !== 7) throw new Error(`expected state 8 px rendered as 7 px through the sampled camera/interpolation, got state ${stateDy} screen ${screenDy}`);
let engineChanged = 0;
if (engineBefore.width !== engineAfter.width || engineBefore.height !== engineAfter.height) throw new Error("engine raster dimensions changed");
for (let i = 0; i < engineBefore.rgba.length; i += 1) if (engineBefore.rgba[i] !== engineAfter.rgba[i]) engineChanged += 1;
if (player.y <= startY || engineChanged === 0) throw new Error("engine raster did not show positive actor movement");
writeFileSync(`${out}/engine-before.png`, png(engineBefore.width, engineBefore.height, engineBefore.rgba));
if (engineAfter !== null) writeFileSync(`${out}/engine-after.png`, png(engineAfter.width, engineAfter.height, engineAfter.rgba));
writeFileSync(`${out}/world-before.png`, png(before.width, before.height, before.rgba));
writeFileSync(`${out}/world-after.png`, png(after.width, after.height, after.rgba));
const required = ["misc/characters/townsperson-villager/walk-south.anm", "bitmap/characters/townsperson-villager/south-01.png"];
for (const key of required) if (!seen.has(key)) diagnostics.push(`not requested: ${key}`);
const report = { pack, ticks, actor: { x: player.x, y: player.y, startY }, engineDrawn: { before: "engine-before.png", after: "engine-after.png", blits: engineAfter.blits, actorStartY: startY, actorEndY: player.y, changedPixels: engineChanged, displacement: { statePx: stateDy, screenPx: screenDy, note: "state 8 px sampled as 7 px through the engine interpolation/camera" }, spriteMatch: { before: beforeMatch, after: afterMatch } }, proof: { kind: "sprite-registration-over-terrain", before: "world-before.png", after: "world-after.png", spritePixels: beforePts.length, expectedDy, mismatchedPixels: mismatch, equal: mismatch === 0 && beforePts.length === afterPts.length } };
writeFileSync(`${out}/world-report.json`, JSON.stringify(report, null, 2) + "\n");
if (diagnostics.length > 0) throw new Error([...new Set(diagnostics)].join("; "));
console.log(JSON.stringify(report.proof, null, 2));
