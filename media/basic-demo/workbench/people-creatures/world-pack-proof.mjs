/** Draws the staged world clip and atlases in the real engine and captures the raster. Not actor movement; labelled limited. */
import { mkdirSync, readFileSync, readdirSync, statSync, writeFileSync } from "node:fs";
import { join, relative } from "node:path";
import { TextEncoder } from "node:util";
import { deflateSync } from "node:zlib";
import { assetKey, createAssetIndex, createEmptyBoard, createEmptyMainFile, createEngine, PACKAGE_ROOT, writeBoard, writeMainFile } from "../../../../packages/core/src/index.ts";

const pack = process.argv[2] ?? "/tmp/tkr-people-creatures-pack";
const out = "media/basic-demo/workbench/people-creatures/proof/playback/world";
mkdirSync(out, { recursive: true });
const files = new Map(); const paths = [];
function walk(dir) { for (const name of readdirSync(dir)) { const p = join(dir, name); if (statSync(p).isDirectory()) walk(p); else { const rel = relative(pack, p).replaceAll("\\", "/"); files.set(assetKey(rel), readFileSync(p)); paths.push(rel); } } }
walk(pack);
const put = (path, bytes) => { files.set(assetKey(path), bytes); paths.push(path); };
const encoder = new TextEncoder();
const unwrap = (r) => { if (!r.ok) throw new Error(r.error.message); return r.value; };
put("media/fonts/tkr-8x8.fnt", readFileSync("media/fonts/tkr-8x8.fnt"));
const empty = createEmptyBoard();
put("Boards/start.brd", unwrap(writeBoard({ ...empty, sizeX: 20, sizeY: 15, sizeL: 1, tileMatrix: Array.from({ length: 300 }, () => 0), tileRuns: [{ lutIndex: 0, count: 300, marker: true }], layerTitles: ["",""], properties: { ...empty.properties, backgroundMusic: "", enterPrg: "", start: { x: 32, y: 32, layer: 1 } } })));
put("main.gam", unwrap(writeMainFile({ ...createEmptyMainFile(), major: 2, minor: 9, startupPrg: "start.prg", initBoard: "start.brd", initChar: "", packagePlugins: [] })));
put("Prg/start.prg", encoder.encode(['bitmap("characters/townsperson-villager/atlas.png")', 'bitmap("battle/golem/atlas.png")', 'pinnedanimation("characters/townsperson-villager/walk-south.anm", 96, 120, 1)', "sleep(20)", "end()"].join("\n")));
const CRCTABLE = (() => { const table = new Uint32Array(256); for (let n = 0; n < 256; n += 1) { let c = n; for (let k = 0; k < 8; k += 1) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; table[n] = c >>> 0; } return table; })();
const crc32 = (bytes) => { let c = 0xffffffff; for (const b of bytes) c = CRCTABLE[(c ^ b) & 255] ^ (c >>> 8); return (c ^ 0xffffffff) >>> 0; };
const chunk = (type, data) => { const t = new TextEncoder().encode(type); const body = new Uint8Array(t.length + data.length); body.set(t); body.set(data, t.length); const o = new Uint8Array(12 + data.length); const v = new DataView(o.buffer); v.setUint32(0, data.length); o.set(body, 4); v.setUint32(8 + data.length, crc32(body)); return o; };
function png(w, h, rgba) { const raw = new Uint8Array(h * (1 + w * 4)); for (let y = 0; y < h; y += 1) { raw[y * (1 + w * 4)] = 0; raw.set(rgba.subarray(y * w * 4, (y + 1) * w * 4), y * (1 + w * 4) + 1); } const ihdr = new DataView(new ArrayBuffer(13)); ihdr.setUint32(0, w); ihdr.setUint32(4, h); ihdr.setUint8(8, 8); ihdr.setUint8(9, 6); const parts = [new Uint8Array([137,80,78,71,13,10,26,10]), chunk("IHDR", new Uint8Array(ihdr.buffer)), chunk("IDAT", deflateSync(raw)), chunk("IEND", new Uint8Array())]; const total = parts.reduce((n, p) => n + p.length, 0); const o = new Uint8Array(total); let at = 0; for (const p of parts) { o.set(p, at); at += p.length; } return o; }
const engine = createEngine({ seed: 23, assetIndex: createAssetIndex(paths), assetRoot: PACKAGE_ROOT, mainFile: "main.gam", gameIdentity: "staged-world-pack", width: 320, height: 240, maxTicks: 80,
  startup: { presence: { hasPlayer: () => true }, savedGame: { load: () => ({ kind: "missing" }), restored: () => false } },
  bundled: new Map([[assetKey("media/fonts/tkr-8x8.fnt"), readFileSync("media/fonts/tkr-8x8.fnt")]]) });
const seen = new Set(); const diagnostics = []; let pending = []; let ticks = 0; let capture = null;
for (let i = 0; i < 24; i += 1) {
  const report = engine.advance(5, pending); pending = []; ticks += report.ticksRun;
  engine.drawList(0, { shading: true, images: true, sprites: true });
  for (const request of report.requests) if (request.kind === "asset") { seen.add(request.key); pending.push({ tick: report.tickAfter, event: { kind: "asset", reqId: request.reqId, bytes: files.get(request.key) ?? null } }); }
  diagnostics.push(...report.diagnostics.map((d) => `${d.code}: ${d.message}`));
  if (capture === null && seen.has("misc/characters/townsperson-villager/walk-south.anm") && seen.has("bitmap/characters/townsperson-villager/south-01.png") && seen.has("bitmap/characters/townsperson-villager/atlas.png") && seen.has("bitmap/battle/golem/atlas.png")) {
    let shot = null; for (let rev = 0; rev < 4096 && shot === null; rev += 1) shot = engine.surfacePixels(0, rev);
    if (shot !== null) { writeFileSync(`${out}/world-playback.png`, png(shot.w, shot.h, shot.rgba)); capture = { png: "world-playback.png", tick: ticks, width: shot.w, height: shot.h }; }
  }
  if (capture !== null && ticks >= 20) break;
}
const required = ["misc/characters/townsperson-villager/walk-south.anm", "bitmap/characters/townsperson-villager/south-01.png", "bitmap/characters/townsperson-villager/atlas.png", "bitmap/battle/golem/atlas.png"];
for (const key of required) if (!seen.has(key)) diagnostics.push(`not requested: ${key}`);
const report = { pack, ticks, capture, coverage: "LIMITED: a pinned staged walk-south clip is drawn and raster-captured; this is visible clip playback, not actor movement. Atlases are drawn.", requested: [...seen].filter((k) => k.includes("townsperson-villager") || k.includes("golem")), diagnostics: [...new Set(diagnostics)] };
writeFileSync(`${out}/world-report.json`, JSON.stringify(report, null, 2) + "\n");
if (diagnostics.length > 0) throw new Error([...new Set(diagnostics)].join("; "));
console.log(JSON.stringify({ ticks, capture: capture?.png ?? null, requested: report.requested.length }, null, 2));
