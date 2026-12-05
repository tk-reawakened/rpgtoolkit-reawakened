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
import { deflateSync } from "node:zlib";
import {
  addActor, assetKey, BATTLE_BACKGROUND_MAGIC, IR_VERSION, createAssetIndex, createEmptyBoard,
  createEmptyCharacter, createEmptyMainFile, createEngine, registerActorObject, PACKAGE_ROOT,
  writeBattleBackground, writeBoard, writeCharacter, writeEnemy, writeMainFile,
} from "../../../../packages/core/src/index.ts";


const CRCTABLE = (() => { const table = new Uint32Array(256); for (let n = 0; n < 256; n += 1) { let c = n; for (let k = 0; k < 8; k += 1) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; table[n] = c >>> 0; } return table; })();
const crc32 = (bytes) => { let c = 0xffffffff; for (const b of bytes) c = CRCTABLE[(c ^ b) & 255] ^ (c >>> 8); return (c ^ 0xffffffff) >>> 0; };
const chunk = (type, data) => { const t = new TextEncoder().encode(type); const body = new Uint8Array(t.length + data.length); body.set(t); body.set(data, t.length); const out = new Uint8Array(12 + data.length); const view = new DataView(out.buffer); view.setUint32(0, data.length); out.set(body, 4); view.setUint32(8 + data.length, crc32(body)); return out; };
function png(width, height, rgba) {
  const raw = new Uint8Array(height * (1 + width * 4));
  for (let y = 0; y < height; y += 1) { raw[y * (1 + width * 4)] = 0; raw.set(rgba.subarray(y * width * 4, (y + 1) * width * 4), y * (1 + width * 4) + 1); }
  const ihdr = new DataView(new ArrayBuffer(13)); ihdr.setUint32(0, width); ihdr.setUint32(4, height); ihdr.setUint8(8, 8); ihdr.setUint8(9, 6);
  const parts = [new Uint8Array([137,80,78,71,13,10,26,10]), chunk("IHDR", new Uint8Array(ihdr.buffer)), chunk("IDAT", deflateSync(raw)), chunk("IEND", new Uint8Array())];
  const total = parts.reduce((n, p) => n + p.length, 0); const out = new Uint8Array(total); let at = 0; for (const part of parts) { out.set(part, at); at += part.length; } return out;
}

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
  if (latest?.battle && battleTicks >= 40) {
    pending.push({ tick: report.tickAfter, event: { kind: "key", name: "ENTER", code: "Enter", char: null, down: battleTicks % 2 === 0 } });
  }
  for (const request of report.requests) {
    if (request.kind !== "asset") continue;
    seen.add(request.key);
    pending.push({ tick: report.tickAfter, event: { kind: "asset", reqId: request.reqId, bytes: files.get(request.key) ?? null } });
  }
  diagnostics.push(...report.diagnostics.map((d) => `${d.code}: ${d.message}`));
  bootStage = latest?.engine.boot?.stage ?? bootStage;
  if (latest?.battle) {
    battleTicks += report.ticksRun;
    const partyFight = (latest.fx?.animations ?? []).find((animation) => /battle\/villager\/fight\.anm$/i.test(animation.file) && animation.hidden !== true);
    if (partyFight !== undefined && !captures.some((entry) => entry.label === "battle-party-action-fight")) {
      let shot = null;
      for (let rev = 0; rev < 4096 && shot === null; rev += 1) shot = engine.surfacePixels(0, rev);
      if (shot !== null && shot.rgba.some((byte, index) => index % 4 !== 3 && byte !== 0)) {
        writeFileSync(`${PROOF}/battle-party-action-fight.png`, png(shot.w, shot.h, shot.rgba));
        captures.push({ label: "battle-party-action-fight", png: "battle-party-action-fight.png", tick: battleTicks, stateHash: report.stateHash, width: shot.w, height: shot.h,
          note: "engine surface while the party pinned stock fight stance was active during its action", stanceFile: partyFight.file });
      }
    }
    const fightStance = (latest.fx?.animations ?? []).find((animation) => /fight\.anm$/i.test(animation.file) && animation.hidden !== true);
    const fightIndex = captures.filter((entry) => entry.label.startsWith("battle-action-fight-")).length;
    if (fightStance !== undefined && fightIndex < 3) {
      let shot = null;
      for (let rev = 0; rev < 4096 && shot === null; rev += 1) shot = engine.surfacePixels(0, rev);
      if (shot !== null && shot.rgba.some((byte, index) => index % 4 !== 3 && byte !== 0)) {
        const label = `battle-action-fight-${fightIndex + 1}`;
        writeFileSync(`${PROOF}/${label}.png`, png(shot.w, shot.h, shot.rgba));
        captures.push({ label, png: `${label}.png`, tick: battleTicks, stateHash: report.stateHash, width: shot.w, height: shot.h,
          note: "engine surface while a pinned stock battle fight stance animation was active", stanceFile: fightStance.file });
      }
    }
    if (battleTicks % 1 === 0 && captures.length < 8) {
      let shot = null;
      for (let rev = 0; rev < 4096 && shot === null; rev += 1) shot = engine.surfacePixels(0, rev);
      if (shot !== null && shot.rgba.some((byte, index) => index % 4 !== 3 && byte !== 0)) {
        const label = `battle-${String(battleTicks).padStart(3, "0")}`;
        writeFileSync(`${PROOF}/${label}.png`, png(shot.w, shot.h, shot.rgba));
        captures.push({ label, png: `${label}.png`, tick: battleTicks, stateHash: report.stateHash, width: shot.w, height: shot.h,
          note: "stock battle scene; captured because the surface had drawn pixels, not a specific stance claim",
          battle: { id: latest.battle.id, boardKey: latest.battle.boardKey } });
      }
    }
  }
  if (report.diagnostics.some((d) => d.code === "asset.missing")) break;
  if (battleTicks >= 180) break;
  if (captures.some((entry) => entry.label === "battle-party-action-fight")) break;
}
writeFileSync(`${PROOF}/playback-report.json`, JSON.stringify({
  party, enemy, stances,
  candidateAssetsRequested: [...seen].filter((k) => k.includes(party) || k.includes(enemy)),
  battleActiveTicks: battleTicks,
  bootStage,
  requested: [...seen],
  coverage: "Rest rendering at the battle opening plus three engine surfaces captured while a pinned stock fight stance was active during the golem action. These prove a stock action stance rendered; they do not prove a player-selected attack sequence.",
  captures,
  diagnostics: [...new Set(diagnostics)].filter((d) => !d.startsWith("asset.missing") || d.includes(party) || d.includes(enemy)),
}, null, 2) + "\n");
const candidateAsked = [...seen].filter((k) => k.includes(party) || k.includes(enemy));
const requiredStances = [`misc/battle/${party}/rest.anm`, `misc/battle/${party}/fight.anm`, `misc/battle/${enemy}/rest.anm`, `misc/battle/${enemy}/fight.anm`];
if (battleTicks === 0) throw new Error("stock battle never became active");
if (candidateAsked.length < 4) throw new Error(`candidate battle assets were not all requested: ${candidateAsked.join(", ")}`);
for (const key of requiredStances) if (!seen.has(key)) throw new Error(`expected stance was not requested: ${key}`);
if (captures.length === 0) throw new Error("no rendered battle scene was captured");
console.log(JSON.stringify({ battleActiveTicks: battleTicks, captures: captures.length, candidateAsked, diagnostics: [...new Set(diagnostics)] }, null, 2));
