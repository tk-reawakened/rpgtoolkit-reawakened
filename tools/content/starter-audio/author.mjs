// The BASIC DEMO! reusable audio library: eight original music cues, the owner's supplied title theme and eighteen sound
// effects, from the sources in `lib/` and the supplied MIDI (docs/design/basic-demo/starter-contract.md, "Music and
// sound"; story 33.6 / #4384, reconciled from draft PR #4553).
//
//   node tools/content/starter-audio/author.mjs            write content/library/starter-audio/ (pack.json, files, notice)
//   node tools/content/starter-audio/author.mjs --check    fail when the committed pack differs from a rebuild
//
// The composed title study from PR #4553 is deliberately not here: the Demo's title music is the owner's supplied MIDI, and
// a stand-in must never replace it (docs/design/basic-demo/title-contract.md). The library's ninth cue is that supplied
// MIDI itself, copied byte for byte as `Media/music/title-theme.mid`: it is checked against the recorded SHA-256 before it
// is copied, never edited, and its rights wording is read from the title pack's committed manifest. The eight other cues
// and all eighteen effects are the original work recorded in tools/content/starter-audio/README.md.

import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { CUES } from "./lib/cues.mjs";
import { EFFECTS, renderEffect, wavBytes } from "./lib/sfx.mjs";
import { GAINS } from "./gains.mjs";

const here = dirname(fileURLToPath(import.meta.url));
const repoRoot = resolve(here, "..", "..", "..");
export const PACK_DIRECTORY = process.env.TKR_CONTENT_PACK_DIR ? resolve(process.env.TKR_CONTENT_PACK_DIR) : join(repoRoot, "content", "library", "starter-audio");
export const PACK_ID = "starter-audio";
export const PACK_VERSION = "1.2.0";
/** The cue PR #4553 wrote for the title; excluded because the Demo's title music is the owner's supplied MIDI. */
export const EXCLUDED = ["title"];

/** The owner's supplied title MIDI, its recorded SHA-256 and where the library keeps its copy. */
export const SUPPLIED_TITLE_PATH = join(repoRoot, "docs", "design", "basic-demo-title", "Neon-Classic-Rebalanced.mid");
export const SUPPLIED_TITLE_SHA256 = "e6a77e08651b40dc761a5ad3e6f1a8707bfaf3cf493e1c754212da26cfd0dfe4";
export const TITLE_THEME_PATH = "Media/music/title-theme.mid";
const TITLE_PACK_MANIFEST = join(repoRoot, "content", "basic-demo", "title", "pack.json");

const CUES_USED = CUES.filter((cue) => !EXCLUDED.includes(cue.id));
if (CUES_USED.length !== 8) throw new Error(`expected eight library cues after excluding ${EXCLUDED.join(", ")}, found ${CUES_USED.length}`);
if (EFFECTS.length !== 18) throw new Error(`expected eighteen effects, found ${EFFECTS.length}`);

const PURPOSE = {
  "title-theme": "The Demo's title theme, the owner's supplied music exactly as supplied; reuse it as a title or opening cue.",
  town: "Hometown and school exterior, looping.",
  woodland: "Woodland path, looping.",
  interior: "Quiet interior such as home or shop, looping.",
  dungeon: "Clubhouse, caves and dungeon, looping.",
  battle: "Ordinary battle, looping.",
  boss: "Boss battle, looping.",
  victory: "Victory fanfare, played once.",
  "game-over": "Game over: a deflating trombone, a swell and the trombone again, played once.",
  "ui-move": "Cursor movement; fires often, so it sits lower.",
  "ui-confirm": "A choice accepted.",
  "ui-cancel": "A screen or choice cancelled.",
  "ui-denied": "A choice refused.",
  "quest-update": "A message or objective arrived.",
  "quest-complete": "A quest finished.",
  "item-pickup": "An item picked up.",
  "treasure-reward": "A chest or treasure reward.",
  "door-open": "A door opened.",
  "door-close": "A door closed.",
  "chest-open": "A chest opened.",
  "footstep-grass": "A step on grass.",
  "footstep-stone": "A step on stone.",
  "footstep-wood": "A step on wood.",
  "combat-hit": "A blow lands.",
  "combat-heal": "Healing restores health.",
  "combat-lightning": "A lightning move.",
  "combat-defeat": "An enemy defeated.",
};

const sha256 = (bytes) => createHash("sha256").update(bytes).digest("hex");

/**
 * The owner's supplied title MIDI and the rights records that describe it, read from where they already live. The file
 * must still be the one the owner supplied, and the committed title pack must still record that same file with the
 * owner's dedication, or the library refuses to build: a changed or substituted cue cannot be copied in silently. The
 * paths are parameters only so the refusals can be tested against altered copies.
 */
export function readSuppliedTitleTheme(midiPath = SUPPLIED_TITLE_PATH, manifestPath = TITLE_PACK_MANIFEST) {
  if (!existsSync(midiPath)) throw new Error(`the owner's supplied title MIDI is missing: ${relative(repoRoot, midiPath)}`);
  const bytes = new Uint8Array(readFileSync(midiPath));
  if (sha256(bytes) !== SUPPLIED_TITLE_SHA256) throw new Error(`${relative(repoRoot, midiPath)} is not the MIDI the owner supplied (expected SHA-256 ${SUPPLIED_TITLE_SHA256}); the library never carries an edited title theme`);
  const manifest = JSON.parse(readFileSync(manifestPath, "utf8"));
  const licence = manifest.licences?.find((entry) => entry.id === "owner-dedication");
  const source = manifest.sources?.find((entry) => entry.id === "title-music");
  if (licence === undefined || licence.spdx !== "CC0-1.0") throw new Error("the title pack no longer records the owner's CC0 dedication (licence owner-dedication)");
  if (source === undefined || source.licence !== "owner-dedication" || !source.inputs.some((input) => input.includes(SUPPLIED_TITLE_SHA256))) throw new Error("the title pack no longer records the supplied title MIDI and its SHA-256 (source title-music)");
  const packed = manifest.files?.find((entry) => entry.source === "title-music");
  if (packed === undefined || packed.sha256 !== SUPPLIED_TITLE_SHA256) throw new Error("the title pack's music file is not the supplied MIDI");
  return { bytes, licence: { id: licence.id, spdx: licence.spdx, statement: licence.statement }, source: { id: source.id, method: source.method, tool: source.tool, terms: source.terms, inputs: [...source.inputs], modifications: source.modifications, licence: source.licence } };
}
const TITLE_THEME = readSuppliedTitleTheme();

export const LICENCES = [
  {
    id: "project-dedication",
    spdx: "CC0-1.0",
    statement:
      "Music and sound effects written for BASIC DEMO with Anthropic's Claude in coding sessions directed by Jensen Chappell, dedicated to the public domain under CC0 1.0 Universal only to the extent the project holds rights in them. Both Anthropic's Consumer Terms section 4 and Commercial Terms section B assign Anthropic's interest, if any, in outputs to the user or customer; which account's terms governed the sessions was not recorded, so the dedication is bounded to the extent held and is not a warranty that no other rights exist.",
  },
  TITLE_THEME.licence,
  {
    id: "mit-documents",
    spdx: "MIT",
    statement: "The generator scripts and metadata in this repository are under the repository's MIT licence.",
  },
];

export const SOURCES = [
  {
    id: "composed-cues",
    method: "procedural",
    tool: "tools/content/starter-audio/lib/cues.mjs and score.mjs (hand-entered note/beat strings and chord lists), run by Node.js",
    terms: "Anthropic Consumer Terms section 4, https://www.anthropic.com/legal/consumer-terms, and Commercial Terms section B, https://www.anthropic.com/legal/commercial-terms (both assign Anthropic's interest, if any, in Outputs to the user or customer; the governing account was not recorded). No generative audio model produced any note. The TK-16 SoundFont plays the MIDI and is not embedded.",
    inputs: [],
    modifications: "None: every cue is an original written for this project. At the owner's request (2026-12-14) game-over.mid takes the title theme's key, tempo, instruments and gestures, but copies none of its notes. Levels were set by channel volume (CC 7) and velocity from measurements; see gains.mjs.",
    licence: "project-dedication",
  },
  {
    id: "synthesised-effects",
    method: "procedural",
    tool: "tools/content/starter-audio/lib/sfx.mjs (oscillators, shaped noise from a fixed-seed generator and envelopes), run by Node.js",
    terms: "No samples, recordings or third-party audio were read into any effect.",
    inputs: [],
    modifications: "None: every effect is an original rendered to mono 16-bit PCM at 44.1 kHz.",
    licence: "project-dedication",
  },
  TITLE_THEME.source,
  {
    id: "documents",
    method: "procedural",
    tool: "tools/content/starter-audio/author.mjs",
    terms: null,
    inputs: [],
    modifications: "The pack manifest and notice.",
    licence: "mit-documents",
  },
];

function notice() {
  const body = [
    "# BASIC DEMO! music and sound effects: licences and sources",
    "",
    `This notice travels with the files of the \`${PACK_ID}\` pack. It is copied into your project so your game keeps it when you package it.`,
    "",
    "Eight of the nine music cues and all eighteen sound effects are original work written for this project and dedicated under CC0 1.0 to the extent the project holds rights. The ninth cue, `title-theme.mid`, is the owner's supplied title music, copied byte for byte, and is dedicated under CC0 1.0 by the owner himself, to the extent he holds rights in it; the Demo's title pack carries the same file.",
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

/** Everything the pack holds, in memory: `{ files: Map<path, bytes>, manifest, noticeBytes }`. */
export function build() {
  const map = new Map();
  for (const cue of CUES_USED) {
    const score = cue.build();
    map.set(`Media/music/${cue.id}.mid`, score.toMidi(GAINS[cue.id] ?? {}));
  }
  for (const effect of EFFECTS) map.set(`Media/sfx/${effect.id}.wav`, wavBytes(renderEffect(effect)));
  map.set(TITLE_THEME_PATH, TITLE_THEME.bytes);
  map.set(`Notices/${PACK_ID}.md`, notice());
  const files = [...map.keys()].sort().map((path) => {
    const bytes = map.get(path);
    const cue = path.startsWith("Media/music/") ? path.slice("Media/music/".length, -4) : null;
    const effect = path.startsWith("Media/sfx/") ? path.slice("Media/sfx/".length, -4) : null;
    const source = path === TITLE_THEME_PATH ? TITLE_THEME.source.id : cue === null && effect === null ? "documents" : cue === null ? "synthesised-effects" : "composed-cues";
    return { path, bytes: bytes.byteLength, sha256: sha256(bytes), purpose: PURPOSE[cue ?? effect] ?? "Licence and provenance notice that travels with the game.", source };
  });
  const manifest = {
    schema: "tkr.content-pack",
    schemaVersion: 1,
    id: PACK_ID,
    version: PACK_VERSION,
    kind: "library",
    title: "BASIC DEMO! music and sound effects",
    summary: "Nine music cues (eight original ones and the owner's supplied title theme) and eighteen original sound effects for ordinary games, playable with the stock audio commands and the bundled TK-16 SoundFont.",
    dependsOn: [],
    compatibility: { tileSize: null, actorCell: null, view: null, notes: "Audio only. MIDI plays through the player's SoundFont; the bundled default is media/soundfonts/TK-16.sf2. Effects are mono 16-bit 44.1 kHz WAV." },
    licences: LICENCES,
    sources: SOURCES,
    files,
  };
  return { files: map, manifest, manifestText: `${JSON.stringify(manifest, null, 2)}\n`, noticeBytes: map.get(`Notices/${PACK_ID}.md`) };
}

function writePack({ files, manifestText }) {
  for (const [path, bytes] of files) {
    const target = join(PACK_DIRECTORY, "files", ...path.split("/"));
    mkdirSync(dirname(target), { recursive: true });
    writeFileSync(target, bytes);
  }
  writeFileSync(join(PACK_DIRECTORY, "pack.json"), manifestText);
}

const invoked = process.argv[1] !== undefined && resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (invoked) {
  const built = build();
  if (process.argv.includes("--check")) {
    let stale = 0;
    for (const [path, bytes] of built.files) {
      const target = join(PACK_DIRECTORY, "files", ...path.split("/"));
      if (!existsSync(target) || !Buffer.from(bytes).equals(readFileSync(target))) {
        console.error(`differs from a rebuild: ${path}`);
        stale += 1;
      }
    }
    const manifestPath = join(PACK_DIRECTORY, "pack.json");
    if (!existsSync(manifestPath) || readFileSync(manifestPath, "utf8") !== built.manifestText) {
      console.error(`differs from a rebuild: ${relative(repoRoot, manifestPath)}`);
      stale += 1;
    }
    if (stale > 0) process.exit(1);
    console.log("starter audio pack is current");
  } else {
    writePack(built);
    let total = 0;
    for (const bytes of built.files.values()) total += bytes.byteLength;
    console.log(`wrote ${built.files.size} files, ${total} bytes`);
  }
}
