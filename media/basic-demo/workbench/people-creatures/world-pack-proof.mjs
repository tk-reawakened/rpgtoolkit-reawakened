/** Real engine proof that the staged world clip and atlases load and draw (independent of actor movement). */
import { mkdirSync, readFileSync, readdirSync, statSync, writeFileSync } from "node:fs";
import { join, relative } from "node:path";
import { TextEncoder } from "node:util";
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
put("Prg/start.prg", encoder.encode([
  'bitmap("characters/townsperson-villager/atlas.png")',
  'bitmap("battle/golem/atlas.png")',
  'pinnedanimation("characters/townsperson-villager/walk-south.anm", 96, 120, 1)',
  "sleep(20)",
  "end()",
].join("\n")));
const engine = createEngine({ seed: 23, assetIndex: createAssetIndex(paths), assetRoot: PACKAGE_ROOT, mainFile: "main.gam", gameIdentity: "staged-world-pack", width: 320, height: 240, maxTicks: 80,
  startup: { presence: { hasPlayer: () => true }, savedGame: { load: () => ({ kind: "missing" }), restored: () => false } },
  bundled: new Map([[assetKey("media/fonts/tkr-8x8.fnt"), readFileSync("media/fonts/tkr-8x8.fnt")]]) });
const seen = new Set(); const diagnostics = []; let pending = []; let ticks = 0;
for (let i = 0; i < 20; i += 1) {
  const report = engine.advance(5, pending); pending = []; ticks += report.ticksRun;
  engine.drawList(0, { shading: true, images: true, sprites: true });
  for (const request of report.requests) if (request.kind === "asset") { seen.add(request.key); pending.push({ tick: report.tickAfter, event: { kind: "asset", reqId: request.reqId, bytes: files.get(request.key) ?? null } }); }
  diagnostics.push(...report.diagnostics.map((d) => `${d.code}: ${d.message}`));
  if (seen.has("misc/characters/townsperson-villager/walk-south.anm") && seen.has("bitmap/characters/townsperson-villager/south-01.png") && seen.has("bitmap/characters/townsperson-villager/atlas.png") && seen.has("bitmap/battle/golem/atlas.png") && ticks >= 20) break;
}
const required = ["misc/characters/townsperson-villager/walk-south.anm", "bitmap/characters/townsperson-villager/south-01.png", "bitmap/characters/townsperson-villager/atlas.png", "bitmap/battle/golem/atlas.png"];
for (const key of required) if (!seen.has(key)) diagnostics.push(`not requested: ${key}`);
const report = { pack, ticks, requested: [...seen].filter((k) => k.includes("townsperson-villager") || k.includes("golem")), diagnostics: [...new Set(diagnostics)] };
writeFileSync(`${out}/world-report.json`, JSON.stringify(report, null, 2) + "\n");
if (diagnostics.length > 0) throw new Error([...new Set(diagnostics)].join("; "));
console.log(JSON.stringify({ ticks, requested: report.requested.length }, null, 2));
