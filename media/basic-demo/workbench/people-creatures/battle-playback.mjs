/**
 * Real stock-battle playback proof for the candidate people/creature clips.
 *
 * Boots the halcyon engine with the real `stock_battle` package, a minimal board and a party member whose
 * battle stances are the committed candidate `.anm` files; the enemy uses the candidate golem stances. The engine
 * requests and decodes the candidate animations and pictures, the stock package draws them, and the screen surface
 * is captured as raw RGBA for conversion into scene-proof PNGs. No workbench single-PNG is used as evidence.
 *
 * Run from the repository root: node media/basic-demo/workbench/people-creatures/battle-playback.mjs
 */
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { TextEncoder } from "node:util";
import {
  addActor, assetKey, BATTLE_BACKGROUND_MAGIC, IR_VERSION, createAssetIndex, createEmptyBoard,
  createEmptyCharacter, createEmptyMainFile, createEngine, registerActorObject, PACKAGE_ROOT,
  writeBattleBackground, writeBoard, writeCharacter, writeEnemy, writeMainFile,
} from "../../../../packages/core/src/index.ts";

const PROOF = "media/basic-demo/workbench/people-creatures/proof/playback";
const CANDIDATES = "media/basic-demo/workbench/people-creatures/proof";
mkdirSync(PROOF, { recursive: true });
const encoder = new TextEncoder();
const files = new Map();
const paths = [];
const put = (path, bytes) => { files.set(assetKey(path), bytes); paths.push(path); };

function unwrap(result) { if (!result.ok) throw new Error(result.error.message); return result.value; }

const party = "villager", enemy = "golem";
const stances = ["fight", "defend", "special", "die", "rest"];
const stanceFiles = (id) => Object.fromEntries(stances.map((s) => [s, `battle/${id}/${s}.anm`]));
put("media/fonts/tkr-8x8.fnt", readFileSync("media/fonts/tkr-8x8.fnt"));
for (const id of [party, enemy]) {
  for (const s of stances) {
    const png = `${CANDIDATES}/candidate-${id}/${id}-battle-${s}-64x64.png`;
    put(`Bitmap/${id}-battle-${s}-64x64.png`, readFileSync(png));
    put(`Misc/battle/${id}/${s}.anm`, readFileSync(`${CANDIDATES}/candidate-${id}/candidate-battle-${s}.anm`));
  }
}

function board() {
  const empty = createEmptyBoard();
  return unwrap(writeBoard({ ...empty, sizeX: 40, sizeY: 30, sizeL: 1,
    tileMatrix: Array.from({ length: 40 * 30 }, () => 0),
    tileRuns: [{ lutIndex: 0, count: 40 * 30, marker: true }],
    layerTitles: ["", ""],
    properties: { ...empty.properties, backgroundMusic: "", enterPrg: "enter.prg", start: { x: 64, y: 64, layer: 1 } } }));
}
function background() {
  return unwrap(writeBattleBackground({ magic: BATTLE_BACKGROUND_MAGIC, major: 2, minor: 2, image: "playback-battle-bg.png", music: "", menuMoveSound: "", menuChooseSound: "", readySound: "", cantDoSound: "", residue: new Uint8Array() }));
}
function enemyFile() {
  return unwrap(writeEnemy({
    magic: "RPGTLKIT ENEMY", major: 2, minor: 1, name: "Golem", hp: 8, smp: 0, fp: 2, dp: 1,
    canRun: 1, criticalOn: 0, criticalBy: 0, specialMoves: [], weaknesses: [], strengths: [],
    aiLevel: 0, customAi: 0, aiProgram: "", experienceReward: 0, goldReward: 0, defeatProgram: "", runAwayProgram: "",
    stances: [stanceFiles(enemy).rest, stanceFiles(enemy).fight, stanceFiles(enemy).defend, stanceFiles(enemy).special, stanceFiles(enemy).die, ""],
    customStances: [], residue: new Uint8Array(),
  }));
}
const main = { ...createEmptyMainFile(), major: 2, minor: 9, startupPrg: "start.prg", initBoard: "start.brd", initChar: "hero.tem", packagePlugins: ["stock_battle"] };
put("main.gam", unwrap(writeMainFile(main)));
put("Boards/start.brd", board());
put("Chrs/hero.tem", unwrap(writeCharacter({ ...createEmptyCharacter(), minor: 5, name: "Villager",
  stats: { experience: 0, hp: 200, maxHp: 200, dp: 20, fp: 40, smp: 40, maxSmp: 40, level: 9 },
  movementAnimations: Array(8).fill(""),
  battleStances: [stanceFiles(party).fight, stanceFiles(party).defend, stanceFiles(party).special, stanceFiles(party).die, stanceFiles(party).rest, ""] })));
put("Enemy/golem.ene", enemyFile());
put("Bitmap/playback-battle-bg.png", readFileSync("media/basic-demo/workbench/people-creatures/proof/playback/playback-battle-bg.png"));
put("Bkrounds/night.bkg", background());
put("Prg/start.prg", encoder.encode("end()\n"));
put("Prg/enter.prg", encoder.encode(["sleep(2)", "FightEnemy(\"golem\", \"night.bkg\")", "end()"].join("\n")));
const catalogue = (() => {
  const folder = "stock/stock_battle";
  const manifest = JSON.parse(readFileSync(`${folder}/manifest.json`, "utf8"));
  return [{ name: manifest.name, version: manifest.version, namespace: manifest.namespace, requests: manifest.requests,
    definition: { id: manifest.name, version: manifest.version, commands: [] },
    startup: { kind: "inline", text: readFileSync(`${folder}/${manifest.program}`, "utf8"), ir: IR_VERSION, dialect: "tk3" } }];
})();

let latest = null;
const engine = createEngine({
  seed: 23, assetIndex: createAssetIndex(paths), assetRoot: PACKAGE_ROOT, mainFile: "main.gam",
  gameIdentity: "candidate-battle-playback", width: 320, height: 240, maxTicks: 900, packageCatalogue: catalogue,
  startup: { presence: { hasPlayer: () => true }, savedGame: { load: () => ({ kind: "missing" }), restored: () => false } },
  bundled: new Map([[assetKey("media/fonts/tkr-8x8.fnt"), readFileSync("media/fonts/tkr-8x8.fnt")]]),
  phaseRegistrations: [{ phase: "events", run: (state) => {
    latest = state;
    if (state.engine.boot?.stage !== "running") return;
    if (state.actors.actors.length > 0) return;
    const hero = addActor(state.actors, { kind: "party", source: "hero.tem", name: "Villager", stats: { hp: 200, maxHp: 200, smp: 40, maxSmp: 40, dp: 20, fp: 40, level: 9 } });
    registerActorObject(state.vm, state.events, state.actors, hero.id);
    state.party.members = [hero.id]; state.party.selected = hero.id;
  } }],
});
const seen = new Set();
const diagnostics = [];
const captures = [];
let battleTicks = 0;
let pending = [];
let bootStage = null;
for (let i = 0; i < 300; i += 1) {
  const report = engine.advance(5, pending);
  pending = [];
  for (const request of report.requests) {
    if (request.kind !== "asset") continue;
    seen.add(request.key);
    pending.push({ tick: report.tickAfter, event: { kind: "asset", reqId: request.reqId, bytes: files.get(request.key) ?? null } });
  }
  diagnostics.push(...report.diagnostics.map((d) => `${d.code}: ${d.message}`));
  bootStage = latest?.engine.boot?.stage ?? bootStage;
  if (latest?.battle) {
    battleTicks += report.ticksRun;
    if (battleTicks % 1 === 0 && captures.length < 8) {
      let shot = null;
      for (let rev = 0; rev < 4096 && shot === null; rev += 1) shot = engine.surfacePixels(0, rev);
      if (shot !== null && shot.rgba.some((byte, index) => index % 4 !== 3 && byte !== 0)) {
        const label = `battle-${String(battleTicks).padStart(3, "0")}`;
        writeFileSync(`${PROOF}/${label}.rgba`, shot.rgba);
        captures.push({ label, tick: battleTicks, stateHash: report.stateHash, width: shot.w, height: shot.h, battle: { id: latest.battle.id, boardKey: latest.battle.boardKey } });
      }
    }
  }
  if (report.diagnostics.some((d) => d.code === "asset.missing")) break;
}
writeFileSync(`${PROOF}/playback-report.json`, JSON.stringify({
  party, enemy, stances,
  candidateAssetsRequested: [...seen].filter((k) => k.includes(party) || k.includes(enemy)),
  battleActiveTicks: battleTicks,
  bootStage,
  requested: [...seen],
  captures,
  diagnostics: [...new Set(diagnostics)].filter((d) => !d.startsWith("asset.missing") || d.includes(party) || d.includes(enemy)),
}, null, 2) + "\n");
const candidateAsked = [...seen].filter((k) => k.includes(party) || k.includes(enemy));
if (battleTicks === 0) throw new Error("stock battle never became active");
if (candidateAsked.length < 4) throw new Error(`candidate battle assets were not all requested: ${candidateAsked.join(", ")}`);
if (captures.length === 0) throw new Error("no rendered battle scene was captured");
console.log(JSON.stringify({ battleActiveTicks: battleTicks, captures: captures.length, candidateAsked, diagnostics: [...new Set(diagnostics)] }, null, 2));
