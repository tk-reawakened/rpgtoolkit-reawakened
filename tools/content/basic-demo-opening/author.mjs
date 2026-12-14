// Author the BASIC DEMO opening pack (story 33.2, docs/design/basic-demo/opening-contract.md).
//
//   node tools/content/basic-demo-opening/author.mjs [--check]
//
// It draws the home interior by rule, writes the board, character, items and programs with the repository's own format
// writers, copies the archived Hero and Mum art and the starter library's quiet-interior song, and writes `content/basic-demo/opening/` (`pack.json` plus `files/`).
// `--check` rebuilds everything in memory and fails when the committed tree differs by a single byte. Output is
// deterministic: fixed hashed texture, sorted paths and no clock.

import { createHash } from "node:crypto";
import { existsSync, lstatSync, mkdirSync, readFileSync, readdirSync, renameSync, statSync, writeFileSync } from "node:fs";
import { dirname, isAbsolute, join, relative, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";
import {
  BinaryReader,
  createEmptyBoard,
  createEmptyCharacter,
  createEmptyItem,
  readAnimation,
  tilesetDetail,
  writeBoard,
  writeCharacter,
  writeItem,
  writeTileset,
} from "@tk-reawakened/core";
import { COLUMNS, CELL, MUM_POSITION, PLAYER_START, ROWS, SOLID_REGIONS, UNDER_REGIONS, drawHome } from "./home-scene.mjs";
import { HOME_ENTER, MUM } from "./programs.mjs";

const here = dirname(fileURLToPath(import.meta.url));
const repoRoot = resolve(here, "..", "..", "..");
export const PACK_DIRECTORY = process.env.TKR_CONTENT_PACK_DIR ? resolve(process.env.TKR_CONTENT_PACK_DIR) : join(repoRoot, "content", "basic-demo", "opening");
const ART = join(repoRoot, "media", "basic-demo");

export const PACK_ID = "basic-demo-opening";
export const PACK_VERSION = "1.1.0";
const TILESET = "home-interior.tst";
/** The home's music: the library's quiet-interior cue under its own name, so this pack and the library install together. */
const HOME_MUSIC = "home.mid";
const LIBRARY_AUDIO = join(repoRoot, "content", "library", "starter-audio");
const LIBRARY_CUE = "Media/music/interior.mid";
/** The tileset's own transparent key; the interior has no transparent pixels, which `tileset()` asserts. */
const KEY = [0, 1, 2];

/** A path under `root`, refusing an absolute path, a backslash or a `..` escape (#4584). */
export function contained(root, path) {
  if (isAbsolute(path) || path.includes("\\")) throw new Error(`refusing non-relative path ${JSON.stringify(path)}`);
  const resolved = resolve(root, path);
  const rel = relative(root, resolved);
  if (rel === "" || rel.startsWith("..") || isAbsolute(rel)) throw new Error(`refusing path outside ${root}: ${path}`);
  return resolved;
}

/** Refuse any symlinked component of `path` under `root`, not only the final one (#4584). */
function assertNoSymlinkComponents(root, path) {
  if (existsSync(root) && lstatSync(root).isSymbolicLink()) throw new Error(`refusing symlinked root ${root}`);
  const file = contained(root, path);
  let current = root;
  for (const part of relative(root, file).split(sep)) {
    current = join(current, part);
    if (existsSync(current) && lstatSync(current).isSymbolicLink()) throw new Error(`refusing symlinked path component ${relative(root, current)}`);
  }
  return file;
}

/** Refuse a destination that is not a file, or whose existing ancestor is not a directory, before any write (#4581). */
function assertDestinationShape(root, path) {
  const file = contained(root, path);
  let current = root;
  const parts = relative(root, file).split(sep);
  for (let index = 0; index < parts.length; index += 1) {
    current = join(current, parts[index]);
    if (!existsSync(current)) continue;
    const stat = lstatSync(current);
    if (stat.isSymbolicLink()) throw new Error(`refusing symlinked path component ${relative(root, current)}`);
    if (index === parts.length - 1) {
      if (!stat.isFile()) throw new Error(`refusing ${path}: the destination is not a file`);
    } else if (!stat.isDirectory()) {
      throw new Error(`refusing ${path}: ${relative(root, current)} is not a directory`);
    }
  }
  return file;
}

/** Read a file under `root` after refusing symlinks on the file or any parent, so a link cannot redirect the read (#4584). */
export function readContained(root, path) {
  return new Uint8Array(readFileSync(assertNoSymlinkComponents(root, path)));
}

const unwrap = (result, label) => {
  if (!result.ok) throw new Error(`${label}: ${result.error.message}`);
  return result.value;
};

const text = (value) => Uint8Array.from(value, (character) => {
  const code = character.charCodeAt(0);
  if (code > 126) throw new Error(`non-ASCII character in a program: ${character}`);
  return code;
});

/** Slice the painted room into unique 32 by 32 tiles, stored column-major as 24-bit RGB (docs/spec/formats/tiles.md). */
function tileset(canvas) {
  const detail = tilesetDetail(1);
  const unique = new Map();
  const tiles = [];
  const grid = [];
  for (let row = 0; row < ROWS; row += 1) {
    for (let column = 0; column < COLUMNS; column += 1) {
      const pixels = new Uint8Array(CELL * CELL * 3);
      for (let x = 0; x < CELL; x += 1) {
        for (let y = 0; y < CELL; y += 1) {
          const [r, g, b, a] = canvas.get(column * CELL + x, row * CELL + y);
          if (a !== 255) throw new Error(`the interior must be opaque (cell ${column},${row})`);
          if (r === KEY[0] && g === KEY[1] && b === KEY[2]) throw new Error(`pixel ${x},${y} in cell ${column},${row} equals the tileset's transparent key`);
          pixels.set([r, g, b], (x * CELL + y) * 3);
        }
      }
      const key = Buffer.from(pixels).toString("base64");
      if (!unique.has(key)) {
        unique.set(key, tiles.length + 1);
        tiles.push({ pixels });
      }
      grid.push(unique.get(key));
    }
  }
  return { bytes: unwrap(writeTileset({ version: 20, detail, tiles, residue: new Uint8Array() }), "tileset"), grid, count: tiles.length };
}


function board(grid) {
  const base = createEmptyBoard();
  const cells = COLUMNS * ROWS;
  // Layer 1 holds the room and layer 2 is left empty for the creator; both are stored as runs of equal cells.
  const matrix = [...grid, ...new Array(cells).fill(0)];
  const runs = [];
  for (let start = 0; start < matrix.length;) {
    let end = start + 1;
    while (end < matrix.length && matrix[end] === matrix[start]) end += 1;
    runs.push({ lutIndex: matrix[start], count: end - start, marker: end - start > 1 });
    start = end;
  }
  const lut = [""];
  for (let index = 1; index <= Math.max(...grid); index += 1) lut.push(`${TILESET}${index}`);
  const vector = (label, points, type, attributes) => ({ points: points.map(([x, y]) => ({ x, y })), attributes, closed: -1, layer: 1, type, handle: label });
  return {
    ...base,
    sizeX: COLUMNS,
    sizeY: ROWS,
    sizeL: 2,
    coordType: 0,
    lut,
    tileMatrix: matrix,
    tileRuns: runs,
    layerTitles: ["", "", ""],
    vectors: [
      ...SOLID_REGIONS.map(([label, points]) => vector(label, points.map(({ x, y }) => [x, y]), 1, 0)),
      ...UNDER_REGIONS.map(([label, points]) => vector(label, points.map(({ x, y }) => [x, y]), 2, 0)),
    ],
    sprites: [{
      itemFile: "mum.itm",
      activationPrg: "",
      multitaskPrg: "",
      initialVar: "",
      initialValue: "",
      finalVar: "",
      finalValue: "",
      loadingVar: "",
      loadingValue: "",
      activate: 0,
      activationType: 1,
      x: MUM_POSITION.x,
      y: MUM_POSITION.y,
      layer: 1,
      reserved: -1,
    }],
    properties: {
      ...base.properties,
      backgroundMusic: `music/${HOME_MUSIC}`,
      enterPrg: "home-enter.prg",
      allowBattles: 0,
      disableSaving: 0,
      start: { x: PLAYER_START.x, y: PLAYER_START.y, layer: 1 },
    },
  };
}

/** Animation references, in the order S, N, E, W, NW, NE, SW, SE; the diagonals fall back to the nearest side. */
const sides = (prefix, kind) => [`characters/${prefix}/${kind}-south.anm`, `characters/${prefix}/${kind}-north.anm`, `characters/${prefix}/${kind}-east.anm`, `characters/${prefix}/${kind}-west.anm`, "", "", "", ""];

const collision = { points: [{ x: -15, y: -15 }, { x: 15, y: -15 }, { x: 15, y: 0 }, { x: -15, y: 0 }] };
const activation = { points: [{ x: -24, y: -24 }, { x: 24, y: -24 }, { x: 24, y: 8 }, { x: -24, y: 8 }] };

function rowan() {
  const base = createEmptyCharacter();
  return unwrap(writeCharacter({
    ...base,
    minor: 8,
    name: "Rowan",
    stats: { ...base.stats, hp: 40, maxHp: 40, dp: 2, fp: 4, smp: 8, maxSmp: 8, level: 1 },
    bodySlots: [0, 1, 1, 1, 1, 1, 1],
    movementAnimations: sides("hero", "walk"),
    battleStances: new Array(6).fill(""),
    idleAnimations: sides("hero", "idle"),
    idleTime: 3,
    speed: 0.05,
    customStances: [],
    vectorBases: [collision, activation],
  }), "Rowan");
}

function item(fields) {
  const base = createEmptyItem();
  return unwrap(writeItem({ ...base, minor: 7, movementAnimations: new Array(8).fill(""), idleAnimations: new Array(8).fill(""), speed: 0.05, idleTime: 3, customStances: [], vectorBases: [collision, activation], ...fields }), fields.name);
}

function equipment(name, description, slot, bonus, prices) {
  const base = createEmptyItem();
  const slots = [...base.equipSlots];
  slots[slot] = 1;
  return item({ name, description, equipable: 1, usedBy: 0, buyPrice: prices[0], sellPrice: prices[1], equipSlots: slots, equipBonus: bonus });
}

const items = () => [
  ["Item/fencing-foil.itm", equipment("Fencing Foil", "A school fencing foil with a safety charm. Technically sports equipment.", 4, [0, 0, 3, 0], [40, 10])],
  ["Item/varsity-jacket.itm", equipment("Varsity Jacket", "A Computer Science varsity jacket. Padded, and surprisingly well fitted.", 5, [0, 3, 0, 0], [30, 8])],
  ["Item/packed-lunch.itm", item({ name: "Packed Lunch", description: "Mum's lunch: a sandwich, a note, and an apple that must be eaten. Restores 20 HP.", menuUsable: 1, battleUsable: 1, menuUseHp: 20, battleUseHp: 20, buyPrice: 0, sellPrice: 2 })],
  ["Item/mum.itm", item({ name: "Mum", description: "Warrior Two, specifically.", boardUsable: 1, movementAnimations: sides("mum", "idle"), idleAnimations: sides("mum", "idle"), activationProgram: "mum.prg" })],
];

/** The Hero's walk and idle clips and the frames they name, plus Mum's idle clips, copied unchanged from the archive. */
function art() {
  const files = [];
  const wanted = [["hero", ["walk", "idle"]], ["mum", ["idle"]]];
  for (const [who, kinds] of wanted) {
    for (const kind of kinds) {
      for (const direction of ["south", "north", "east", "west"]) {
        const clip = `Misc/characters/${who}/${kind}-${direction}.anm`;
        const bytes = readContained(ART, clip);
        files.push([clip, bytes]);
        const parsed = unwrap(readAnimation(new BinaryReader(bytes, clip)), clip);
        for (const frame of parsed.frames) {
          const png = `Bitmap/${frame.image}`;
          if (!files.some(([path]) => path === png)) files.push([png, readContained(ART, png)]);
        }
      }
    }
  }
  return files;
}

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

const sha256 = (bytes) => createHash("sha256").update(bytes).digest("hex");
const MUSIC = readHomeMusic();

const LICENCES = [
  { id: "cc0-art", spdx: "CC0-1.0", statement: "Artwork made for BASIC DEMO and dedicated to the public domain under CC0 1.0 to the extent the project holds rights in it (media/basic-demo/README.md)." },
  { id: "mit-content", spdx: "MIT", statement: "Game data and programs written for this project, under the repository's MIT licence." },
  MUSIC.licence,
];

const SOURCES = [
  {
    id: "interior-recipe",
    method: "procedural",
    tool: "tools/content/basic-demo-opening/home-scene.mjs (this repository)",
    terms: null,
    inputs: [],
    modifications: "PLACEHOLDER STUDY, not release art. Drawn by integer rules with fixed hashed texture and sliced into unique 32 by 32 tiles; no third-party image is used. Owner review (2026-12-05) found it does not visually match the Hero/Mum/Brookvale reference, so it must be replaced by reviewed interior art before the opening claims polished acceptance.",
    licence: "cc0-art",
  },
  {
    id: "hero-mum-archive",
    method: "imported",
    tool: null,
    terms: "Copied unchanged from media/basic-demo. That folder records Jensen's corrected Hero and Mum directional sheets and an OpenAI image-generation study for Mum (OpenAI Terms of Use); generation details for the corrected sheets are not recorded there, so tool terms are not verified here.",
    inputs: ["media/basic-demo/Misc/characters/hero", "media/basic-demo/Misc/characters/mum", "media/basic-demo/Bitmap/characters"],
    modifications: "None. Only the clips and frames this scene uses are included.",
    licence: "cc0-art",
  },
  {
    id: "authored-data",
    method: "procedural",
    tool: "tools/content/basic-demo-opening/author.mjs with the repository's board, character, item and tileset writers",
    terms: null,
    inputs: [],
    modifications: "Layout, stats, collision and item data written from the opening contract.",
    licence: "mit-content",
  },
  {
    id: "authored-programs",
    method: "manual",
    tool: null,
    terms: null,
    inputs: [],
    modifications: "Supplied opening lines (Mum/Rowan and Destiny) are kept verbatim from the starter-game concept. Mum's lunch wording, the objective sentence and the optional banter are added production copy pending owner review; they assert no character identity, ancestry or appearance.",
    licence: "mit-content",
  },
  {
    ...MUSIC.source,
    inputs: [`content/library/starter-audio/files/${LIBRARY_CUE} (SHA-256 ${MUSIC.sha256})`],
    modifications: "None: a byte-for-byte copy of the starter library's quiet-interior cue, an original written for this project.",
  },
];

const PURPOSES = {
  "Boards/home.brd": ["The home interior board: tiles, collision, walk-behind, Mum's placement, the enter program and the board music.", "authored-data"],
  [`Tiles/${TILESET}`]: ["The interior's 32 by 32 tiles.", "interior-recipe"],
  "Chrs/rowan.tem": ["Rowan, the first character.", "authored-data"],
  "Item/fencing-foil.itm": ["Starting equipment: right-hand weapon.", "authored-data"],
  "Item/varsity-jacket.itm": ["Starting equipment: body armour.", "authored-data"],
  "Item/packed-lunch.itm": ["The Packed Lunch, usable from the menu and in battle.", "authored-data"],
  "Item/mum.itm": ["Mum as a board sprite with her conversation program.", "authored-data"],
  [`Media/music/${HOME_MUSIC}`]: ["The home's music, looping; the library's quiet-interior cue.", "home-music"],
  "Prg/home-enter.prg": ["The opening: starting gear, Destiny's message and the main objective.", "authored-programs"],
  "Prg/mum.prg": ["Mum's conversation and the one Packed Lunch.", "authored-programs"],
};

const STATE = [
  { key: "demo_opening_done", type: "number", meaning: "0 before the opening has run, 1 once it has." },
  { key: "demo_lunch_given", type: "number", meaning: "1 once Mum has handed over the Packed Lunch." },
  { key: "demo_mum_chats", type: "number", meaning: "How many optional banter lines Mum has said." },
  { key: "phone_msg_count", type: "number", meaning: "How many phone messages exist." },
  { key: "phone_msg_1_from$", type: "string", meaning: "The sender of phone message 1." },
  { key: "phone_msg_1_text$", type: "string", meaning: "The text of phone message 1." },
  { key: "phone_msg_2_from$", type: "string", meaning: "The sender of phone message 2." },
  { key: "phone_msg_2_text$", type: "string", meaning: "The text of phone message 2." },
  { key: "phone_msg_3_from$", type: "string", meaning: "The sender of phone message 3." },
  { key: "phone_msg_3_text$", type: "string", meaning: "The text of phone message 3." },
  { key: "quest_main_stage", type: "number", meaning: "0 no objective yet, 1 the objective Destiny gives in the opening." },
  { key: "quest_main_title$", type: "string", meaning: "A short title for the main objective." },
  { key: "quest_main_objective$", type: "string", meaning: "The next step in plain language." },
];

function notice() {
  const body = [
    "# BASIC DEMO opening: licences and sources",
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

/** Everything the pack holds, in memory: `{ files: Map<path, bytes>, manifest }`. */
export function buildOpening() {
  const canvas = drawHome();
  const { bytes: tiles, grid } = tileset(canvas);
  const map = new Map();
  map.set("Boards/home.brd", unwrap(writeBoard(board(grid)), "board"));
  map.set(`Tiles/${TILESET}`, tiles);
  map.set("Chrs/rowan.tem", rowan());
  for (const [path, bytes] of items()) map.set(path, bytes);
  map.set("Prg/home-enter.prg", text(HOME_ENTER));
  map.set("Prg/mum.prg", text(MUM));
  map.set(`Media/music/${HOME_MUSIC}`, MUSIC.bytes);
  for (const [path, bytes] of art()) map.set(path, bytes);
  map.set(`Notices/${PACK_ID}.md`, notice());
  const heroMum = SOURCES.find((source) => source.id === "hero-mum-archive").id;
  const files = [...map.keys()].sort().map((path) => {
    const known = PURPOSES[path];
    const [purpose, source] = known ?? (path.startsWith("Notices/")
      ? ["Licence and provenance notice that travels with the game.", "authored-programs"]
      : [path.endsWith(".anm") ? "Hero or Mum clip from the archived artwork." : "Hero or Mum frame from the archived artwork.", heroMum]);
    return { path, bytes: map.get(path).byteLength, sha256: sha256(map.get(path)), purpose, source };
  });
  const manifest = {
    schema: "tkr.content-pack",
    schemaVersion: 1,
    id: PACK_ID,
    version: PACK_VERSION,
    kind: "demo",
    title: "BASIC DEMO! opening",
    summary: "The home interior with Mum, Rowan's fencing foil and varsity jacket, a Packed Lunch, quiet home music, and Destiny's message and main objective saved as ordinary game state.",
    dependsOn: [],
    compatibility: { tileSize: 32, actorCell: "32x64", view: "640x480", notes: "Made for the archived Hero and Mum art; mixing other scales is not promised." },
    licences: LICENCES,
    sources: SOURCES,
    files,
    start: { initBoard: "home.brd", initChar: "rowan.tem", startupPrg: "", menuPlugin: "tk3menu.dll", fightPlugin: "tk3fight.dll", fightingDisabled: 1 },
    state: STATE,
  };
  return { files: map, manifest };
}

function listTree(directory) {
  if (!existsSync(directory)) return [];
  return readdirSync(directory, { recursive: true, encoding: "utf8" }).map((entry) => entry.split("\\").join("/")).filter((entry) => statSync(join(directory, entry)).isFile()).sort();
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
  if (!check) {
    // Refuse unexpected files instead of deleting the pack: an untracked handoff survives (#4581).
    const unexpected = listTree(PACK_DIRECTORY).filter((path) => !tree.has(path));
    if (unexpected.length > 0) {
      console.error(`content:opening is not regenerated because ${PACK_DIRECTORY} holds files the generator does not own:\n${unexpected.join("\n")}\nMove or remove them, then run again. Nothing was changed.`);
      return 1;
    }
  }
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
  // Preflight every destination before replacing anything, so a later bad path cannot leave a new manifest beside old assets.
  for (const [path] of tree) assertDestinationShape(PACK_DIRECTORY, path);
  const ordered = [...tree].filter(([path]) => path !== "pack.json");
  ordered.push(["pack.json", tree.get("pack.json")]);
  for (const [path, bytes] of ordered) {
    // Every write stays under the pack directory; each file is replaced atomically so a failure keeps the old bytes.
    const file = assertNoSymlinkComponents(PACK_DIRECTORY, path);
    mkdirSync(dirname(file), { recursive: true });
    const temporary = `${file}.tmp.${process.pid}`;
    writeFileSync(temporary, bytes);
    renameSync(temporary, file);
  }
  console.log(`content:opening wrote ${tree.size} files to ${relative(repoRoot, PACK_DIRECTORY)}`);
  return 0;
}

if (process.argv[1] !== undefined && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) process.exitCode = main(process.argv.slice(2));
