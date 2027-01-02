// Author the BASIC DEMO adventure pack (stories 33.2, 33.9, 33.10; docs/design/basic-demo/adventure-contract.md).
//
//   node tools/content/basic-demo-opening/author.mjs [--check]
//
// Composes all six boards from verified CC0 library tiles/stamps, writes all RPGCode programs, cast, items, pickups,
// visible encounters, enemies, special moves, and battle backgrounds with the repository's own format writers, copies
// verified music/SFX and archived character/creature/effect assets, and writes `content/basic-demo/opening/`.
// `--check` rebuilds everything in memory and fails when the committed tree differs by a single byte.
// Regeneration retains the previous pack in a printed sibling `.opening-stage-*/previous` path; failed staging may
// retain `generated` there too. Inspect and remove these directories manually once their contents are no longer needed.

import { existsSync, lstatSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync, renameSync, rmdirSync, writeFileSync } from "node:fs";
import { basename, dirname, join, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { buildBattleAndCastData } from "./battle-data.mjs";
import { createLibraryReader } from "./compose.mjs";
import { assertDestinationShape, assertNoSymlinkComponents, contained, readContained, sha256 } from "./fs-safe.mjs";
import { acquireContentLock } from "../lock.mjs";
import {
  BOSS_DARREN,
  BOSS_DARREN_RUN,
  BOSS_DARREN_WIN,
  CHEST_PENDANT,
  CLUBHOUSE_ENTER,
  DARREN_AI,
  DESTINY,
  DISPLAY_CASE,
  DISPLAY_ROOM_ENTER,
  DOOR_CLUBHOUSE_TO_WOODLAND,
  DOOR_DISPLAY_TO_TOWN,
  DOOR_HOME_TO_TOWN,
  DOOR_SHOP_TO_TOWN,
  DOOR_TOWN_TO_DISPLAY,
  DOOR_TOWN_TO_HOME,
  DOOR_TOWN_TO_SHOP,
  DOOR_TOWN_TO_WOODLAND,
  DOOR_WOODLAND_TO_CLUBHOUSE,
  DOOR_WOODLAND_TO_TOWN,
  ENC_WOODLAND_1,
  ENC_WOODLAND_1_WIN,
  ENC_WOODLAND_2,
  ENC_WOODLAND_2_WIN,
  ENC_WOODLAND_RUN,
  GAME_MENU,
  GAME_OVER,
  HERB_MOONLEAF,
  HERB_REDCAP,
  HERB_SUNBELL,
  HOME_ENTER,
  MUM,
  PIP_RECRUIT,
  SHOPKEEPER,
  SHOP_ENTER,
  SPECIAL_THUNDERSTORM,
  TOWN_ENTER,
  VILLAGER,
  WOODLAND_ENTER,
} from "./programs.mjs";
import { buildAllScenes } from "./scenes.mjs";

export { contained, readContained };

const here = dirname(fileURLToPath(import.meta.url));
const repoRoot = resolve(here, "..", "..", "..");
export const PACK_DIRECTORY = process.env.TKR_CONTENT_PACK_DIR
  ? resolve(process.env.TKR_CONTENT_PACK_DIR)
  : join(repoRoot, "content", "basic-demo", "opening");
const ART = join(repoRoot, "media", "basic-demo");

export const PACK_ID = "basic-demo-opening";
export const PACK_VERSION = "2.1.1";
const HOME_MUSIC = "home.mid";
const LIBRARY_AUDIO = join(repoRoot, "content", "library", "starter-audio");
const LIBRARY_CUE = "Media/music/interior.mid";

const text = (value) => Uint8Array.from(value, (character) => {
  const code = character.charCodeAt(0);
  if (code > 126) throw new Error(`non-ASCII character in a program: ${character}`);
  return code;
});

/**
 * The library's quiet-interior cue with the licence and source it is recorded under, all read from the library's committed
 * manifest. It stops the build when the file is not the one the manifest lists, or its rights record has changed kind.
 */
export function readHomeMusic(library = LIBRARY_AUDIO) {
  const manifest = JSON.parse(Buffer.from(readContained(library, "pack.json")).toString("utf8"));
  const listed = manifest.files.find((file) => file.path === LIBRARY_CUE);
  if (listed === undefined) throw new Error(`the starter-audio pack no longer lists ${LIBRARY_CUE}`);
  const source = manifest.sources.find((entry) => entry.id === listed.source);
  const licence = manifest.licences.find((entry) => entry.id === source?.licence);
  if (licence?.spdx !== "CC0-1.0") throw new Error(`the starter-audio pack no longer records ${LIBRARY_CUE} as CC0-1.0`);
  const bytes = readContained(library, `files/${LIBRARY_CUE}`);
  if (sha256(bytes) !== listed.sha256) throw new Error(`${LIBRARY_CUE} does not match the starter-audio manifest`);
  return { bytes, licence, source: { ...source, id: "home-music" }, sha256: listed.sha256 };
}

const MUSIC = readHomeMusic();

const AUDIO_COPIES = [
  ["Media/music/home.mid", "Media/music/interior.mid", "Quiet home, shop, and display-room music, looping."],
  ["Media/music/demo-town.mid", "Media/music/town.mid", "Hometown music, looping."],
  ["Media/music/demo-woodland.mid", "Media/music/woodland.mid", "Woodland trail music, looping."],
  ["Media/music/demo-clubhouse.mid", "Media/music/dungeon.mid", "Rival clubhouse music, looping."],
  ["Media/music/demo-battle.mid", "Media/music/battle.mid", "Ordinary battle music, looping."],
  ["Media/music/demo-boss.mid", "Media/music/boss.mid", "Darren boss battle music, looping."],
  ["Media/music/demo-victory.mid", "Media/music/victory.mid", "Victory fanfare cue for the ending."],
  ["Media/music/demo-game-over.mid", "Media/music/game-over.mid", "Game over cue for the defeat screen, played once."],
  ["Media/sfx/demo-door.wav", "Media/sfx/door-close.wav", "Door transition sound effect."],
  ["Media/sfx/demo-pickup.wav", "Media/sfx/item-pickup.wav", "Herb and chest pickup sound effect."],
  ["Media/sfx/demo-quest.wav", "Media/sfx/quest-update.wav", "Quest, companion, and victory reward sound effect."],
  ["Media/sfx/demo-ui-move.wav", "Media/sfx/ui-move.wav", "Battle menu cursor sound effect."],
  ["Media/sfx/demo-ui-confirm.wav", "Media/sfx/ui-confirm.wav", "Battle menu confirm and ready sound effect."],
  ["Media/sfx/demo-ui-denied.wav", "Media/sfx/ui-denied.wav", "Battle menu denied sound effect."],
];

const PROGRAM_ENTRIES = [
  ["Prg/home-enter.prg", HOME_ENTER, "The opening: starting gear, supplies, Destiny's message, and main objective."],
  ["Prg/mum.prg", MUM, "Mum's conversation, one Packed Lunch, Pip cameo, and optional banter."],
  ["Prg/town-enter.prg", TOWN_ENTER, "Hometown enter program."],
  ["Prg/shop-enter.prg", SHOP_ENTER, "Corner shop enter program."],
  ["Prg/woodland-enter.prg", WOODLAND_ENTER, "Woodland enter program: hides collected pickups, recruited Pip, and cleared fights."],
  ["Prg/clubhouse-enter.prg", CLUBHOUSE_ENTER, "Clubhouse enter program: hides Darren once defeated."],
  ["Prg/display-room-enter.prg", DISPLAY_ROOM_ENTER, "Display room enter program."],
  ["Prg/door-home-to-town.prg", DOOR_HOME_TO_TOWN, "Door transition from home to hometown."],
  ["Prg/door-town-to-home.prg", DOOR_TOWN_TO_HOME, "Door transition from hometown to home."],
  ["Prg/door-town-to-shop.prg", DOOR_TOWN_TO_SHOP, "Door transition from hometown to corner shop."],
  ["Prg/door-shop-to-town.prg", DOOR_SHOP_TO_TOWN, "Door transition from corner shop to hometown."],
  ["Prg/door-town-to-display.prg", DOOR_TOWN_TO_DISPLAY, "Door transition from hometown to display room."],
  ["Prg/door-display-to-town.prg", DOOR_DISPLAY_TO_TOWN, "Door transition from display room to hometown."],
  ["Prg/door-town-to-woodland.prg", DOOR_TOWN_TO_WOODLAND, "Trail transition from hometown east into the woodland."],
  ["Prg/door-woodland-to-town.prg", DOOR_WOODLAND_TO_TOWN, "Trail transition from woodland west into hometown."],
  ["Prg/door-woodland-to-clubhouse.prg", DOOR_WOODLAND_TO_CLUBHOUSE, "Door transition from woodland into the rival clubhouse."],
  ["Prg/door-clubhouse-to-woodland.prg", DOOR_CLUBHOUSE_TO_WOODLAND, "Door transition from clubhouse back to the woodland."],
  ["Prg/destiny.prg", DESTINY, "Destiny's town briefing and stage reminders."],
  ["Prg/villager.prg", VILLAGER, "Townsperson hint dialogue."],
  ["Prg/shopkeeper.prg", SHOPKEEPER, "Shopkeeper intro, one-time 3-herb exchange, and stock shop."],
  ["Prg/herb-moonleaf.prg", HERB_MOONLEAF, "One-time pickup for Moonleaf Herb."],
  ["Prg/herb-redcap.prg", HERB_REDCAP, "One-time pickup for Redcap Herb."],
  ["Prg/herb-sunbell.prg", HERB_SUNBELL, "One-time pickup for Sunbell Herb."],
  ["Prg/chest-pendant.prg", CHEST_PENDANT, "One-time treasure chest granting Pendant of Slightly More Potential."],
  ["Prg/pip-recruit.prg", PIP_RECRUIT, "Pip joins the party before the clubhouse guard battle."],
  ["Prg/enc-woodland-1.prg", ENC_WOODLAND_1, "Visible encounter 1 on the woodland trail."],
  ["Prg/enc-woodland-1-win.prg", ENC_WOODLAND_1_WIN, "Encounter 1 win handler."],
  ["Prg/enc-woodland-2.prg", ENC_WOODLAND_2, "Visible encounter 2 guarding the rival clubhouse."],
  ["Prg/enc-woodland-2-win.prg", ENC_WOODLAND_2_WIN, "Encounter 2 win handler."],
  ["Prg/enc-woodland-run.prg", ENC_WOODLAND_RUN, "Escape handler leaving visible encounters active."],
  ["Prg/boss-darren.prg", BOSS_DARREN, "Boss encounter with Darren and his Slime Attendant."],
  ["Prg/darren-ai.prg", DARREN_AI, "Darren's custom AI with telegraphed Cape Slam."],
  ["Prg/boss-darren-win.prg", BOSS_DARREN_WIN, "Darren boss win handler awarding the mascot trophy."],
  ["Prg/boss-darren-run.prg", BOSS_DARREN_RUN, "Darren boss escape handler."],
  ["Prg/display-case.prg", DISPLAY_CASE, "School display case interaction and Scope Creep ending."],
  ["Prg/special-thunderstorm.prg", SPECIAL_THUNDERSTORM, "Rowan's Budget Storm multi-target special program."],
  ["Prg/game-menu.prg", GAME_MENU, "Rowan's phone: the game menu with messages, quests, party, items, equipment, saves and settings."],
  ["Prg/game-over.prg", GAME_OVER, "Defeat screen with unsaved-progress warning and Load Save / Restart."],
];

const LICENCES = [
  { id: "cc0-art", spdx: "CC0-1.0", statement: "Artwork made for BASIC DEMO and dedicated to the public domain under CC0 1.0 to the extent the project holds rights in it (media/basic-demo/README.md)." },
  { id: "mit-content", spdx: "MIT", statement: "Game data and programs written for this project, under the repository's MIT licence." },
  MUSIC.licence,
];

const SOURCES = [
  {
    id: "library-scenery-composed",
    method: "procedural",
    tool: "tools/content/basic-demo-opening/scenes.mjs composing verified CC0 packs (interiors, buildings, terrain-outdoor, nature-plants, world-props-additions)",
    terms: "All composed tiles and stamps are read and hash-verified from the CC0-1.0 library packs in content/library/.",
    inputs: [
      "content/library/interiors/files/Bitmap/library/scenery/terrain-interior.png",
      "content/library/interiors/files/Bitmap/library/scenery/furniture.png",
      "content/library/buildings/files/Bitmap/library/scenery/buildings.png",
      "content/library/buildings/files/Bitmap/library/scenery/architecture-archive.png",
      "content/library/terrain-outdoor/files/Bitmap/library/scenery/terrain-outdoor.png",
      "content/library/nature-plants/files/Bitmap/library/scenery/nature.png",
      "content/library/world-props-additions/files/Bitmap/library/props/world-props-additions.png",
    ],
    modifications: "Composed at 32-pixel scale with authored solid and walk-behind geometry, sliced into deduplicated 24-bit tilesets and two battle backdrops.",
    licence: "cc0-art",
  },
  {
    id: "hero-mum-archive",
    method: "imported",
    tool: null,
    terms: "Jensen confirmed the supplied Hero and Mum artwork is CC0 (media/basic-demo/README.md). The generating provider, account and applicable terms for the corrected sheets were not recorded. The separately documented Mum study used OpenAI image generation; that does not establish which tools produced the corrected sheets.",
    inputs: ["media/basic-demo/Misc/characters/hero", "media/basic-demo/Misc/characters/mum", "media/basic-demo/Bitmap/characters"],
    modifications: "None. Only the clips and frames for Rowan and Mum world movement are included at their opening-contract paths.",
    licence: "cc0-art",
  },
  {
    id: "cast-creature-art",
    method: "imported",
    tool: "Copied from media/basic-demo (CC0-1.0 project artwork; see media/basic-demo/workbench/people-creatures/README.md for per-asset generation records).",
    terms: "Dedicated CC0-1.0 to the extent the project holds rights in it, per owner direction (2026-12-06 / 2026-12-07).",
    inputs: [
      "media/basic-demo/Misc/characters",
      "media/basic-demo/Misc/creatures",
      "media/basic-demo/Misc/battle",
      "media/basic-demo/Bitmap",
    ],
    modifications: "Placed under demo/ namespaces with frame references updated so library packs never collide with the Demo.",
    licence: "cc0-art",
  },
  {
    id: "library-icons-effects",
    method: "imported",
    tool: "Copied from verified CC0-1.0 packs content/library/item-icons and content/library/combat-effects.",
    terms: "CC0-1.0 per the source library packs' manifests.",
    inputs: ["content/library/item-icons", "content/library/combat-effects"],
    modifications: "Placed under demo/ namespaces with pickup animations and a procedural display-case plaque marker.",
    licence: "cc0-art",
  },
  {
    id: "authored-data",
    method: "procedural",
    tool: "tools/content/basic-demo-opening/author.mjs with the repository's board, character, item, enemy, special-move, and battle-background writers",
    terms: null,
    inputs: [],
    modifications: "Layout, stats, collision, encounters, items, specials, and battle backgrounds written from the opening and adventure contracts.",
    licence: "mit-content",
  },
  {
    id: "authored-programs",
    method: "manual",
    tool: null,
    terms: null,
    inputs: [],
    modifications: "Supplied lines from starter-game-concept.md are preserved alongside authored adventure, battle, shop, and defeat scripts.",
    licence: "mit-content",
  },
  {
    ...MUSIC.source,
    id: "home-music",
    inputs: [`content/library/starter-audio/pack.json (verified CC0-1.0 music and SFX)`],
    modifications: "Byte-for-byte copies of verified cues and sound effects from starter-audio under demo-prefixed filenames (plus home.mid).",
  },
];

const PURPOSES = {
  "Boards/home.brd": ["Home interior board with Mum, opening trigger, and south exit to hometown.", "authored-data"],
  "Boards/town.brd": ["Hometown plaza with Home, Shop, High School, Destiny, and east woodland trail.", "authored-data"],
  "Boards/shop.brd": ["Corner shop interior with the Shopkeeper and south exit.", "authored-data"],
  "Boards/woodland.brd": ["Woodland path with three herbs, side-path chest, Pip, and two visible encounters.", "authored-data"],
  "Boards/clubhouse.brd": ["Rival clubhouse interior with Darren's boss encounter.", "authored-data"],
  "Boards/display-room.brd": ["High school display room where the recovered mascot is returned.", "authored-data"],
  "Tiles/home-interior.tst": ["Home interior 32 by 32 tileset composed from library interiors.", "library-scenery-composed"],
  "Tiles/demo-interiors.tst": ["Shared 32 by 32 tileset for shop, clubhouse, and display room.", "library-scenery-composed"],
  "Tiles/demo-exteriors.tst": ["Shared 32 by 32 tileset for hometown and woodland.", "library-scenery-composed"],
  "Bitmap/demo/battle-woodland.png": ["Woodland battle backdrop composed from library nature and terrain.", "library-scenery-composed"],
  "Bitmap/demo/battle-clubhouse.png": ["Clubhouse boss battle backdrop composed from library interiors.", "library-scenery-composed"],
  "Chrs/rowan.tem": ["Rowan, the starting hero character.", "authored-data"],
  "Chrs/pip.tem": ["Pip, the recruitable rival-school healer companion.", "authored-data"],
  "SpcMove/rowan-dramatic-slash.spc": ["Rowan's strong single-target special move.", "authored-data"],
  "SpcMove/rowan-thunderstorm.spc": ["Rowan's multi-target lightning special move.", "authored-data"],
  "SpcMove/pip-hotfix.spc": ["Pip's ally-healing special move.", "authored-data"],
  "Bkrounds/woodland-battle.bkg": ["Ordinary woodland fight background.", "authored-data"],
  "Bkrounds/boss-clubhouse.bkg": ["Darren boss fight background.", "authored-data"],
};

const STATE = [
  { key: "demo_opening_done", type: "number", meaning: "0 before the opening has run, 1 once it has." },
  { key: "demo_lunch_given", type: "number", meaning: "1 once Mum has handed over the Packed Lunch." },
  { key: "demo_mum_chats", type: "number", meaning: "How many optional banter lines Mum has said." },
  { key: "phone_msg_count", type: "number", meaning: "How many phone messages exist." },
  { key: "phone_msg_1_from", type: "string", meaning: "The sender of phone message 1." },
  { key: "phone_msg_1_text", type: "string", meaning: "The text of phone message 1." },
  { key: "phone_msg_2_from", type: "string", meaning: "The sender of phone message 2." },
  { key: "phone_msg_2_text", type: "string", meaning: "The text of phone message 2." },
  { key: "phone_msg_3_from", type: "string", meaning: "The sender of phone message 3." },
  { key: "phone_msg_3_text", type: "string", meaning: "The text of phone message 3." },
  { key: "phone_msg_4_from", type: "string", meaning: "The sender of phone message 4." },
  { key: "phone_msg_4_text", type: "string", meaning: "The text of phone message 4." },
  { key: "phone_msg_5_from", type: "string", meaning: "The sender of phone message 5." },
  { key: "phone_msg_5_text", type: "string", meaning: "The text of phone message 5." },
  { key: "quest_main_stage", type: "number", meaning: "0 unset, 1 opening, 2 briefed, 3 mascot recovered, 4 returned/complete." },
  { key: "quest_main_title", type: "string", meaning: "A short title for the main objective." },
  { key: "quest_main_objective", type: "string", meaning: "The next step in plain language." },
  { key: "demo_destiny_briefed", type: "number", meaning: "1 once Destiny has delivered the town briefing." },
  { key: "demo_shop_intro", type: "number", meaning: "1 once the shopkeeper's intro banter has played." },
  { key: "demo_herb_quest_stage", type: "number", meaning: "0 unoffered, 1 active, 2 three herbs exchanged for two potions." },
  { key: "demo_herb_moonleaf", type: "number", meaning: "1 once Moonleaf Herb has been collected." },
  { key: "demo_herb_redcap", type: "number", meaning: "1 once Redcap Herb has been collected." },
  { key: "demo_herb_sunbell", type: "number", meaning: "1 once Sunbell Herb has been collected." },
  { key: "demo_chest_pendant", type: "number", meaning: "1 once the Pendant chest has been opened." },
  { key: "demo_enc_woodland_1", type: "number", meaning: "1 once woodland encounter 1 is defeated." },
  { key: "demo_pip_recruited", type: "number", meaning: "1 once Pip has joined the party." },
  { key: "demo_mum_pip_chat", type: "number", meaning: "1 once Mum has reacted to Pip." },
  { key: "demo_enc_woodland_2", type: "number", meaning: "1 once woodland encounter 2 is defeated." },
  { key: "demo_boss_darren_cleared", type: "number", meaning: "1 once Darren's boss battle is won." },
  { key: "demo_mascot_recovered", type: "number", meaning: "1 while the mascot trophy is carried." },
  { key: "demo_ending_done", type: "number", meaning: "1 once the mascot is returned and the Scope Creep ending played." },
  { key: "demo_darren_turn", type: "number", meaning: "Turn counter for Darren's telegraphed boss AI." },
  { key: "demo_darren_charged", type: "number", meaning: "1 when Darren telegraphed Executive Cape Slam on his previous turn." },
];

function notice() {
  const body = [
    "# BASIC DEMO adventure: licences and sources",
    "",
    "This notice travels with the files of the `basic-demo-opening` pack. It is copied into your project so your game keeps it when you package it.",
    "",
    "## Licences",
    "",
    ...LICENCES.map((licence) => `- **${licence.spdx}** (${licence.id}): ${licence.statement}`),
    "",
    "## Sources",
    "",
    ...SOURCES.flatMap((source) => [
      `- **${source.id}** (${source.method}, licence ${source.licence}): ${source.modifications}`,
      ...(source.tool === null ? [] : [`  - Tool: ${source.tool}`]),
      ...(source.terms === null ? [] : [`  - Terms: ${source.terms}`]),
      ...(source.inputs.length === 0 ? [] : [`  - Inputs: ${source.inputs.join(", ")}`]),
    ]),
    "",
    "## Full MIT licence text (LICENSE, verbatim)",
    "",
    ...readFileSync(join(repoRoot, "LICENSE"), "utf8").trimEnd().split("\n"),
    "",
    "",
  ].join("\n");
  return new TextEncoder().encode(body);
}

function classifyFile(path, extraPurposes) {
  if (PURPOSES[path]) return PURPOSES[path];
  if (extraPurposes.has(path)) return extraPurposes.get(path);
  if (path.startsWith("Notices/")) return ["Licence and provenance notice that travels with the game.", "authored-programs"];
  if (path.startsWith("Item/") || path.startsWith("Enemy/")) return ["Authored game item, sprite, or enemy definition.", "authored-data"];
  if (path.startsWith("Misc/characters/hero/") || path.startsWith("Misc/characters/mum/") || path.startsWith("Bitmap/characters/")) {
    return [path.endsWith(".anm") ? "Hero or Mum clip from the archived artwork." : "Hero or Mum frame from the archived artwork.", "hero-mum-archive"];
  }
  if (path.startsWith("Misc/demo/effects/") || path.startsWith("Bitmap/demo/effects/") || path.startsWith("Misc/demo/pickups/") || path.startsWith("Bitmap/demo/icons/")) {
    return ["Effect or pickup icon asset from verified CC0 library packs.", "library-icons-effects"];
  }
  if (path.startsWith("Misc/demo/") || path.startsWith("Bitmap/demo/")) {
    return [path.endsWith(".anm") ? "Cast, creature, or battle clip from archived project art." : "Cast, creature, or battle frame from archived project art.", "cast-creature-art"];
  }
  throw new Error(`unclassified pack file: ${path}`);
}

/** Everything the pack holds, in memory: `{ files: Map<path, bytes>, manifest }`. */
export function buildOpening() {
  const reader = createLibraryReader(repoRoot);
  const map = new Map();
  const extraPurposes = new Map();

  for (const [path, bytes] of buildAllScenes(reader)) map.set(path, bytes);
  for (const [path, bytes] of buildBattleAndCastData(ART, reader)) map.set(path, bytes);
  for (const [path, src, purpose] of PROGRAM_ENTRIES) {
    map.set(path, text(src));
    extraPurposes.set(path, [purpose, "authored-programs"]);
  }
  for (const [destPath, libraryPath, purpose] of AUDIO_COPIES) {
    const { bytes } = reader.readLibraryFile("starter-audio", libraryPath);
    map.set(destPath, bytes);
    extraPurposes.set(destPath, [purpose, "home-music"]);
  }
  map.set(`Notices/${PACK_ID}.md`, notice());

  const files = [...map.keys()].sort().map((path) => {
    const [purpose, source] = classifyFile(path, extraPurposes);
    return { path, bytes: map.get(path).byteLength, sha256: sha256(map.get(path)), purpose, source };
  });

  const manifest = {
    schema: "tkr.content-pack",
    schemaVersion: 1,
    id: PACK_ID,
    version: PACK_VERSION,
    kind: "demo",
    title: "BASIC DEMO! adventure",
    summary: "Playable six-board adventure across home, hometown, shop, woodland, rival clubhouse, and display room with Pip, visible battles, specials, gear, quests, music, and defeat handler.",
    dependsOn: [],
    compatibility: { tileSize: 32, actorCell: "32x64", view: "640x480", notes: "Made for the archived Hero/Mum and library scenery scales; mixing other scales is not promised." },
    licences: LICENCES,
    sources: SOURCES,
    files,
    start: {
      initBoard: "home.brd",
      initChar: "rowan.tem",
      startupPrg: "",
      menuPlugin: "tk3menu.dll",
      fightPlugin: "tk3fight.dll",
      gameOverPrg: "game-over.prg",
      fightingDisabled: 1,
      // game_menu comes after stock_menu, so its main, items, equipment and abilities screens are the phone.
      packagePlugins: ["stock_battle", "stock_menu", "game_menu"],
    },
    state: STATE,
  };
  return { files: map, manifest };
}

function listTree(directory, knownDirectories = null) {
  const root = lstatSync(directory, { throwIfNoEntry: false });
  if (!root) return [];
  if (root.isSymbolicLink()) throw new Error(`refusing symlinked root ${directory}`);
  const files = [];
  function visit(path) {
    for (const entry of readdirSync(join(directory, path), { withFileTypes: true })) {
      const name = path ? `${path}/${entry.name}` : entry.name;
      if (entry.isSymbolicLink()) throw new Error(`refusing symlinked path component ${name}`);
      if (entry.isDirectory()) {
        if (knownDirectories && !knownDirectories.has(name)) files.push(`${name}/`);
        else visit(name);
      } else files.push(name);
    }
  }
  visit("");
  return files.sort();
}

/** Stage a complete pack before replacing the old one, restoring it if the swap fails. */
export function replacePack(directory, tree, lockPath = null) {
  const releaseLock = lockPath === null ? () => {} : acquireContentLock(lockPath);
  try {
    replacePackLocked(directory, tree);
  } finally {
    releaseLock();
  }
}

function replacePackLocked(directory, tree) {
  const knownDirectories = new Set();
  for (const path of tree.keys()) {
    let parent = dirname(path);
    while (parent !== ".") {
      knownDirectories.add(parent.split("\\").join("/"));
      parent = dirname(parent);
    }
  }
  for (const [path] of tree) assertDestinationShape(directory, path);
  const unexpected = listTree(directory, knownDirectories).filter((path) => !tree.has(path));
  if (unexpected.length > 0) {
    throw new Error(`content:opening is not regenerated because ${directory} holds files the generator does not own:\n${unexpected.join("\n")}\nMove or remove them, then run again. Nothing was changed.`);
  }

  function snapshot(root) {
    const stat = lstatSync(root, { throwIfNoEntry: false });
    if (!stat) return null;
    if (stat.isSymbolicLink()) throw new Error(`refusing symlinked root ${root}`);
    const paths = listTree(root, knownDirectories);
    const entries = [""];
    for (const path of knownDirectories) if (existsSync(join(root, path))) entries.push(path);
    for (const path of paths) entries.push(path);
    return entries.sort().map((path) => {
      const file = path ? assertNoSymlinkComponents(root, path) : root;
      const stat = lstatSync(file, { bigint: true });
      if (stat.isSymbolicLink()) throw new Error(`refusing symlinked path component ${path}`);
      return [path, String(stat.dev), String(stat.ino), stat.isFile() ? sha256(readContained(root, path)) : null];
    });
  }
  const before = snapshot(directory);
 
  const parent = dirname(directory);
  mkdirSync(parent, { recursive: true });
  const staging = mkdtempSync(join(parent, ".opening-stage-"));
  const backup = join(staging, "previous");
  const generated = join(staging, "generated");
  try {
    for (const [path, bytes] of tree) {
      const file = assertNoSymlinkComponents(generated, path);
      mkdirSync(dirname(file), { recursive: true });
      writeFileSync(file, bytes, { flag: "wx" });
    }
    const hadPack = before !== null;
    if (hadPack) renameSync(directory, backup);
    try {
      if (JSON.stringify(snapshot(backup)) !== JSON.stringify(before)) {
        throw new Error("previous pack changed during staging; refusing replacement");
      }
      renameSync(generated, directory);
    } catch (error) {
      if (hadPack) {
        try {
          renameSync(backup, directory);
        } catch (rollbackError) {
          throw new AggregateError([error, rollbackError], `Pack replacement failed: ${error.message}; rollback failed: ${rollbackError.message}. Previous pack retained at ${backup}; restore it manually.`);
        }
      }
      throw error;
    }
    if (hadPack) console.error(`Previous pack retained at ${backup}; remove it manually when no longer needed.`);
  } finally {
    if (existsSync(backup) || existsSync(generated)) {
      if (existsSync(generated)) console.error(`Staged files retained at ${generated}; remove them manually when no longer needed.`);
    } else {
      try {
        rmdirSync(staging);
      } catch (error) {
        console.error(`Staging retained at ${staging}: ${error.message}`);
      }
    }
  }
}

/** The pack as it should appear on disk: relative path to bytes. */
export function packTree() {
  const { files, manifest } = buildOpening();
  const tree = new Map([["pack.json", new TextEncoder().encode(`${JSON.stringify(manifest, null, 2)}\n`)]]);
  for (const [path, bytes] of files) tree.set(`files/${path}`, bytes);
  return tree;
}

function main(argv) {
  const check = argv.includes("--check");
  const tree = packTree();
  if (check) {
    const present = listTree(PACK_DIRECTORY);
    const problems = [];
    for (const path of present) if (!tree.has(path)) problems.push(`unexpected ${path}`);
    for (const [path, bytes] of tree) {
      const file = join(PACK_DIRECTORY, path);
      if (!existsSync(file)) problems.push(`missing ${path}`);
      else if (Buffer.compare(Buffer.from(readContained(PACK_DIRECTORY, path)), Buffer.from(bytes)) !== 0) problems.push(`differs ${path}`);
    }
    if (problems.length > 0) {
      console.error(`content:opening is out of date (run node tools/content/basic-demo-opening/author.mjs):\n${problems.join("\n")}`);
      return 1;
    }
    console.log(`content:opening ok (${tree.size} files)`);
    return 0;
  }
  if (lstatSync(PACK_DIRECTORY, { throwIfNoEntry: false })?.isSymbolicLink()) {
    throw new Error(`refusing symlinked root ${PACK_DIRECTORY}`);
  }
  const parent = dirname(PACK_DIRECTORY);
  let existing = parent;
  while (!existsSync(existing)) existing = dirname(existing);
  const resolvedDirectory = join(resolve(realpathSync(existing), relative(existing, parent)), basename(PACK_DIRECTORY));
  replacePack(resolvedDirectory, tree, join(repoRoot, "content", "catalog.json.generate.lock"));
  console.log(`content:opening wrote ${tree.size} files to ${relative(repoRoot, resolvedDirectory)}`);
  return 0;
}

if (process.argv[1] !== undefined && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  process.exitCode = main(process.argv.slice(2));
}
