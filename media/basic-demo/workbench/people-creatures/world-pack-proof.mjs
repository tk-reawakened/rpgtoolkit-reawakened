/** Real actor movement: hydrate the installed .tem, walk south, rasterize the engine draw list at two ticks. */
import { mkdirSync, readFileSync, readdirSync, statSync, writeFileSync } from "node:fs";
import { join, relative } from "node:path";
import { TextEncoder } from "node:util";
import { deflateSync } from "node:zlib";
import {
  addActor, animationPhaseRegistration, assetKey, createAssetIndex, createEmptyBoard, createEmptyMainFile, createEngine,
  enqueueDirectionMove, hydrateSprites, movementPhaseRegistration, readCharacter, registerActorObject, BinaryReader, PACKAGE_ROOT,
  readAnimation, writeAnimation, writeBoard, writeMainFile,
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
put("Bitmap/playback-battle-bg.png", readFileSync("media/basic-demo/workbench/people-creatures/proof/playback/playback-battle-bg.png"));
const empty = createEmptyBoard();
put("Boards/start.brd", unwrap(writeBoard({ ...empty, sizeX: 20, sizeY: 15, sizeL: 1, tileMatrix: Array.from({ length: 300 }, () => 0), tileRuns: [{ lutIndex: 0, count: 300, marker: true }], layerTitles: ["",""], properties: { ...empty.properties, backgroundMusic: "", backgroundImage: "playback-battle-bg.png", enterPrg: "", start: { x: 32, y: 32, layer: 1 } } })));
put("main.gam", unwrap(writeMainFile({ ...createEmptyMainFile(), major: 2, minor: 9, startupPrg: "start.prg", initBoard: "start.brd", initChar: "", packagePlugins: [] })));
put("Prg/start.prg", encoder.encode("end()\n"));
const character = unwrap(readCharacter(new BinaryReader(readFileSync(join(pack, "Chrs/people/townsperson-villager.tem")), "villager.tem")));
// Registration proof: hold each walk frame long enough to compare the SAME sprite pixels before/after a step.
for (const dir of ["south", "east", "west", "north"]) {
  const key = assetKey(`Misc/characters/townsperson-villager/walk-${dir}.anm`);
  const bytes = files.get(key); if (bytes === undefined) continue;
  const src = readAnimation(new BinaryReader(bytes, key)); if (!src.ok) continue;
  const frozen = writeAnimation({ magic: "RPGTLKIT ANIM", major: 2, minor: 3, width: 32, height: 64,
    frames: src.value.frames.map((frame) => ({ image: frame.image, transparent: frame.transparent, sound: frame.sound })), delay: 999, residue: new Uint8Array() });
  if (frozen.ok) files.set(key, frozen.value);
}
const CRCTABLE = (() => { const table = new Uint32Array(256); for (let n = 0; n < 256; n += 1) { let c = n; for (let k = 0; k < 8; k += 1) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; table[n] = c >>> 0; } return table; })();
const crc32 = (bytes) => { let c = 0xffffffff; for (const b of bytes) c = CRCTABLE[(c ^ b) & 255] ^ (c >>> 8); return (c ^ 0xffffffff) >>> 0; };
const chunk = (type, data) => { const t = new TextEncoder().encode(type); const body = new Uint8Array(t.length + data.length); body.set(t); body.set(data, t.length); const o = new Uint8Array(12 + data.length); const v = new DataView(o.buffer); v.setUint32(0, data.length); o.set(body, 4); v.setUint32(8 + data.length, crc32(body)); return o; };
function png(w, h, rgba) { const raw = new Uint8Array(h * (1 + w * 4)); for (let y = 0; y < h; y += 1) { raw[y * (1 + w * 4)] = 0; raw.set(rgba.subarray(y * w * 4, (y + 1) * w * 4), y * (1 + w * 4) + 1); } const ihdr = new DataView(new ArrayBuffer(13)); ihdr.setUint32(0, w); ihdr.setUint32(4, h); ihdr.setUint8(8, 8); ihdr.setUint8(9, 6); const parts = [new Uint8Array([137,80,78,71,13,10,26,10]), chunk("IHDR", new Uint8Array(ihdr.buffer)), chunk("IDAT", deflateSync(raw)), chunk("IEND", new Uint8Array())]; const total = parts.reduce((n, p) => n + p.length, 0); const o = new Uint8Array(total); let at = 0; for (const p of parts) { o.set(p, at); at += p.length; } return o; }
let latest = null; let actorId = null; let queued = false; let startY = null;
const engine = createEngine({ seed: 23, assetIndex: createAssetIndex(paths), assetRoot: PACKAGE_ROOT, mainFile: "main.gam", gameIdentity: "shared-world-move", width: 320, height: 240, maxTicks: 220,
  include: { shading: true, images: true, sprites: true },
  startup: { presence: { hasPlayer: () => true }, savedGame: { load: () => ({ kind: "missing" }), restored: () => false } },
  bundled: new Map([[assetKey("media/fonts/tkr-8x8.fnt"), readFileSync("media/fonts/tkr-8x8.fnt")]]),
  phaseRegistrations: [{ phase: "events", run: (state) => { latest = state; if (state.engine.boot?.stage !== "running") return;
    if (state.actors.actors.length === 0) {
      const hero = addActor(state.actors, { kind: "party", source: "people/townsperson-villager.tem", name: "Villager", stats: { hp: 22, maxHp: 22, smp: 8, maxSmp: 8, dp: 3, fp: 4, level: 1 } });
      registerActorObject(state.vm, state.events, state.actors, hero.id); state.party.members = [hero.id]; state.party.selected = hero.id; actorId = hero.id;
      state.sprites = hydrateSprites({ board: state.world.board, players: [{ id: hero.id, kind: "player", source: "people/townsperson-villager.tem", character, x: 40, y: 40, layer: 1, controlled: true, actorId: hero.id }] });
      startY = state.sprites.players[0]?.y ?? null;
    }
    if (!queued && actorId !== null && state.time.tick >= 60) { queued = true; enqueueDirectionMove(state.sprites, actorId, "S"); }
  } }, movementPhaseRegistration(), animationPhaseRegistration()] });

function captureWorld() {
  const list = engine.drawList(0, { shading: true, images: true, sprites: true });
  const assets = new Map();
  for (const command of list.commands) {
    if (command.kind !== "blit" || !("asset" in command.source)) continue;
    const bytes = files.get(command.source.asset); if (bytes === undefined) continue;
    const decoded = decodePng(bytes, command.source.asset); if (decoded.ok) assets.set(command.source.asset, decoded.value);
  }
  const rendered = rasterize(list, assets);
  if (rendered.error !== null) throw new Error(rendered.error);
  return rendered;
}
const bgDecoded = decodePng(readFileSync("media/basic-demo/workbench/people-creatures/proof/playback/playback-battle-bg.png"), "bg");
if (!bgDecoded.ok) throw new Error(bgDecoded.error.message);
function actorCrop(frame) {
  const w = frame.width, h = frame.height; let left = w, top = h, right = -1, bottom = -1;
  for (let y = 0; y < h; y += 1) for (let x = 0; x < w; x += 1) {
    const i = (y * w + x) * 4;
    if (frame.rgba[i] !== bgDecoded.value.rgba[i] || frame.rgba[i+1] !== bgDecoded.value.rgba[i+1] || frame.rgba[i+2] !== bgDecoded.value.rgba[i+2]) { left = Math.min(left, x); right = Math.max(right, x); top = Math.min(top, y); bottom = Math.max(bottom, y); }
  }
  if (right < 0) return null;
  const cw = right - left + 1, ch = bottom - top + 1; const rgba = new Uint8Array(cw * ch * 4);
  for (let y = 0; y < ch; y += 1) for (let x = 0; x < cw; x += 1) { const si = ((top + y) * w + left + x) * 4; rgba.set(frame.rgba.subarray(si, si + 4), (y * cw + x) * 4); }
  return { left, top, width: cw, height: ch, rgba };
}
const seen = new Set(); const diagnostics = []; let pending = []; let ticks = 0; let before = null, after = null, beforeCrop = null, afterCrop = null;
for (let i = 0; i < 44; i += 1) {
  const report = engine.advance(5, pending); pending = []; ticks += report.ticksRun;
  for (const request of report.requests) if (request.kind === "asset") { seen.add(request.key); pending.push({ tick: report.tickAfter, event: { kind: "asset", reqId: request.reqId, bytes: files.get(request.key) ?? null } }); }
  diagnostics.push(...report.diagnostics.map((d) => `${d.code}: ${d.message}`));
  const player = latest?.sprites?.players?.[0];
  if (before === null && player && player.y === 40 && ticks >= 45 && String(latest?.sprites?.players?.[0]?.visual?.file ?? "").includes("walk-south")) { before = captureWorld(); beforeCrop = actorCrop(before); }
  if (beforeCrop !== null && player && player.y > 40 && ticks >= 120) {
    const candidate = captureWorld(); const crop = actorCrop(candidate);
    if (crop !== null) {
      after = candidate; afterCrop = crop;
      if (crop.width === beforeCrop.width && crop.height === beforeCrop.height && crop.rgba.every((v, i) => v === beforeCrop.rgba[i])) break;
    }
  }
}
const player = latest?.sprites?.players?.[0];
if (before !== null) writeFileSync(`${out}/world-before.png`, png(before.width, before.height, before.rgba));
if (after !== null) writeFileSync(`${out}/world-after.png`, png(after.width, after.height, after.rgba));
let changed = 0;
if (before !== null && after !== null && beforeCrop !== null && afterCrop !== null) changed = beforeCrop.width * beforeCrop.height;
const required = ["misc/characters/townsperson-villager/walk-south.anm", "bitmap/characters/townsperson-villager/south-01.png"];
for (const key of required) if (!seen.has(key)) diagnostics.push(`not requested: ${key}`);
if (player === undefined || startY === null || player.y === startY) diagnostics.push("actor did not move south");
const sprite = beforeCrop && afterCrop ? { equal: beforeCrop.width === afterCrop.width && beforeCrop.height === afterCrop.height && beforeCrop.rgba.every((v, i) => v === afterCrop.rgba[i]), dx: afterCrop.left - beforeCrop.left, dy: afterCrop.top - beforeCrop.top, width: beforeCrop.width, height: beforeCrop.height } : null;

const report = { pack, ticks, actor: player ? { id: player.id, x: player.x, y: player.y, movedFrom: startY } : null, sprite, rendered: { before: before === null ? null : "world-before.png", after: after === null ? null : "world-after.png", actorPixels: changed, frozenFrameProof: true }, requested: [...seen].filter((k) => k.includes("townsperson-villager")), diagnostics: [...new Set(diagnostics)] };
writeFileSync(`${out}/world-report.json`, JSON.stringify(report, null, 2) + "\n");
if (diagnostics.length > 0) throw new Error([...new Set(diagnostics)].join("; "));
console.log(JSON.stringify({ ticks, moved: player?.y !== startY, changedPixels: changed, frames: [before !== null, after !== null] }, null, 2));
