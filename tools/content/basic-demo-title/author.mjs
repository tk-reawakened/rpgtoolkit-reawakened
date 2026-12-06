// Write the BASIC DEMO! title pack manifest and notice (docs/design/basic-demo/title-contract.md).
//
//   node tools/content/basic-demo-title/author.mjs [--check]
//
// The media under `content-draft/basic-demo-title/files/` comes from `derive.mjs` (supplied inputs, never edited) and the program
// `Prg/title.prg` is written by hand. This tool lists every file with its size, hash, purpose and source, writes the
// notice that travels with the game, and writes `pack.json`. `--check` fails when the committed manifest or notice differs
// from what the files on disk would produce, or when a supplied input no longer matches its recorded SHA-256. It never
// rewrites a media file or the program.

import { createHash } from "node:crypto";
import { mkdirSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { dirname, join, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { INPUTS, verifyInputs } from "./derive.mjs";

const here = dirname(fileURLToPath(import.meta.url));
const repoRoot = resolve(here, "..", "..", "..");
export const PACK_DIRECTORY = process.env.TKR_CONTENT_PACK_DIR ? resolve(process.env.TKR_CONTENT_PACK_DIR) : join(repoRoot, "content-draft", "basic-demo-title");
export const PACK_ID = "basic-demo-title";
export const PACK_VERSION = "1.0.0";

const SUPPLIED = "docs/design/basic-demo-title";
const input = (name) => `${SUPPLIED}/${INPUTS[name].file} (SHA-256 ${INPUTS[name].sha256})`;

export const LICENCES = [
  {
    id: "owner-supplied",
    spdx: "NOASSERTION",
    statement:
      "Supplied to the project by Jensen Chappell as his chosen title screen and music for BASIC DEMO! (docs/design/basic-demo-title/README.md; owner clarification of 2026-12-05). They were made with third-party services from his own screenshot and supplied stems. No licence grant covering distribution, copying into creator projects, redistribution inside exported games, or installation by theme is recorded for them, and none is claimed here. They are outside the project's CC0 dedication unless their source and tool terms separately permit it. Missing terms are neither a grant nor a prohibition: each intended use stays unresolved until the terms are established from the service records.",
  },
  {
    id: "mit-content",
    spdx: "MIT",
    statement: "Game data and programs written for this project, under the repository's MIT licence.",
  },
];

export const SOURCES = [
  {
    id: "title-still",
    method: "ai-assisted",
    tool: "OpenAI image generation, run by Jensen Chappell; cropped and scaled with ffmpeg by tools/content/basic-demo-title/derive.mjs",
    terms:
      "docs/design/basic-demo-title/README.md records that OpenAI image generation produced the still from Jensen's screenshot of the CORE window (https://www.youtube.com/watch?v=0emL2ACcBkk). The OpenAI terms that applied, and any rights in the screenshot's subject, are not verified here.",
    inputs: [input("still")],
    modifications:
      "Crop the decorative window bar and scale the supplied still once to 511 by 480. Separate the upper poster from the stationary panel by cutting whole rows; no repaint or recolour. The still draws New Game as focused, so a small alternate button uses the still's own Continue style and New Game label pixels when focus moves.",
    licence: "owner-supplied",
  },
  {
    id: "title-animation",
    method: "imported",
    tool: "The animation was supplied by Jensen Chappell as BASIC-DEMO-Classic.mp4; its animation tool is not recorded.",
    terms:
      "docs/design/basic-demo-title/README.md says the video combines the animated still, the starter concept's scroller and a TinySoundFont render of the MIDI with the CC0 TK-16 bank, with no Flow recording or CORE footage. The animation tool and its terms are not recorded and not verified here.",
    inputs: [input("video")],
    modifications:
      "None. The pack carries the whole original MP4 byte for byte; the player crops and scales the display only.",
    licence: "owner-supplied",
  },
  {
    id: "title-music",
    method: "imported",
    tool: "Google Flow Music (https://www.flowmusic.app/song/b6055c90-ddf4-4c77-a763-cfb62ed0ab79), stems supplied by Jensen Chappell; the arrangement of them as MIDI is Jensen's",
    terms:
      "docs/design/basic-demo-title/README.md says the MIDI is an arrangement of Jensen's supplied stems with the lead and upper runs estimated from a shared stem. Flow Music's terms for those stems are not verified here.",
    inputs: [input("midi")],
    modifications: "None. The file is a byte-for-byte copy, so its channel volumes (CC 7) and tempo (about 136 BPM) are as supplied.",
    licence: "owner-supplied",
  },
  {
    id: "title-derivation",
    method: "procedural",
    tool: "tools/content/basic-demo-title/derive.mjs",
    terms: null,
    inputs: [],
    modifications: "One solid black square that dims a button that cannot be used.",
    licence: "mit-content",
  },
  {
    id: "title-program",
    method: "manual",
    tool: null,
    terms: null,
    inputs: [],
    modifications: "The start-up program that presents the supplied animation and mix beneath its stationary control panel.",
    licence: "mit-content",
  },
];

/** Purpose and source for a path; the paths are listed so a new file must be described here before it can ship. */
function describe(path) {
  if (path === "Bitmap/title/title-panel.png") return ["The stationary panel and its four buttons, cut from the supplied still.", "title-still"];
  if (path === "Bitmap/title/new-game-idle.png") return ["The New Game button without the still's focus mark, cut from the still with its own button style and label; shown only while another control has focus.", "title-still"];
  if (path === "Bitmap/title/dim.png") return ["A solid black square, drawn translucently over a button that cannot be used.", "title-derivation"];
  if (path === "Media/movies/basic-demo-poster.png") return ["The upper art from the supplied still, shown before video playback and when motion is reduced.", "title-still"];
  if (path === "Media/movies/basic-demo-classic.mp4") return ["The full approved animation and original audio mix, byte-identical to the supplied MP4.", "title-animation"];
  if (path === "Media/music/neon-classic-rebalanced.mid") return ["The chosen title music, byte-identical to the supplied MIDI.", "title-music"];
  if (path === "Prg/title.prg") return ["The start-up program: picture, music, motion and the New Game, Continue, Settings and Quit controls.", "title-program"];
  if (path === `Notices/${PACK_ID}.md`) return ["Licence and provenance notice that travels with the game.", "title-program"];
  throw new Error(`${path} has no recorded purpose and source; describe it in tools/content/basic-demo-title/author.mjs before it ships.`);
}

const sha256 = (bytes) => createHash("sha256").update(bytes).digest("hex");

function notice() {
  const body = [
    "# BASIC DEMO! title screen and music: licences and sources",
    "",
    `This notice travels with the files of the \`${PACK_ID}\` pack. It is copied into your project so your game keeps it when you package it.`,
    "",
    "**The title picture, its animation and its music are not CC0 and are not cleared for reuse by this notice.** They are the game owner's chosen creative work, made with third-party services. No licence grant is recorded for them. Before you share a game that contains them, establish the terms of the services named below; do not assume they are free to use, and do not assume they are not.",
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

function listTree(directory) {
  const found = [];
  const walk = (current) => {
    for (const entry of readdirSync(current, { withFileTypes: true })) {
      const path = join(current, entry.name);
      if (entry.isDirectory()) walk(path);
      else found.push(relative(directory, path).split("\\").join("/"));
    }
  };
  walk(directory);
  return found.sort();
}

/** The notice and manifest for the files now on disk: `{ notice, manifestText, manifest }`. */
export function build(directory = PACK_DIRECTORY) {
  const filesDirectory = join(directory, "files");
  const noticeBytes = notice();
  const paths = [...new Set([...listTree(filesDirectory).filter((path) => path !== `Notices/${PACK_ID}.md` && !path.endsWith(".DS_Store")), `Notices/${PACK_ID}.md`])].sort();
  const files = paths.map((path) => {
    const bytes = path === `Notices/${PACK_ID}.md` ? noticeBytes : new Uint8Array(readFileSync(join(filesDirectory, ...path.split("/"))));
    const [purpose, source] = describe(path);
    return { path, bytes: bytes.byteLength, sha256: sha256(bytes), purpose, source };
  });
  const manifest = {
    schema: "tkr.content-pack",
    schemaVersion: 1,
    id: PACK_ID,
    version: PACK_VERSION,
    kind: "library",
    title: "BASIC DEMO! title screen and music",
    summary: "The owner's chosen title picture with its rainbow rim and wave animating, a stationary New Game, Continue, Settings and Quit menu, and the chosen title music.",
    dependsOn: [],
    compatibility: { tileSize: null, actorCell: null, view: "640x480", notes: "Laid out for a 640 by 480 view. The Demo's launch settings must name Prg/title.prg as the start-up program." },
    licences: LICENCES,
    sources: SOURCES,
    files,
  };
  return { noticeBytes, manifest, manifestText: `${JSON.stringify(manifest, null, 2)}\n` };
}

const invoked = process.argv[1] !== undefined && resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (invoked) {
  const problems = verifyInputs();
  if (problems.length > 0) {
    console.error(problems.join("\n"));
    process.exit(1);
  }
  const { noticeBytes, manifestText } = build();
  const noticePath = join(PACK_DIRECTORY, "files", "Notices", `${PACK_ID}.md`);
  const manifestPath = join(PACK_DIRECTORY, "pack.json");
  if (process.argv.includes("--check")) {
    const stale = [];
    let committedNotice = "";
    let committedManifest = "";
    try { committedNotice = readFileSync(noticePath, "utf8"); } catch { /* reported below */ }
    try { committedManifest = readFileSync(manifestPath, "utf8"); } catch { /* reported below */ }
    if (committedNotice !== new TextDecoder().decode(noticeBytes)) stale.push(`Notices/${PACK_ID}.md`);
    if (committedManifest !== manifestText) stale.push("pack.json");
    if (stale.length > 0) {
      console.error(`${stale.join(" and ")} differ from the files on disk. Run node tools/content/basic-demo-title/author.mjs.`);
      process.exit(1);
    }
    console.log("title pack manifest and notice are current");
  } else {
    mkdirSync(dirname(noticePath), { recursive: true });
    writeFileSync(noticePath, noticeBytes);
    writeFileSync(manifestPath, manifestText);
    console.log(`wrote pack.json and the notice for ${PACK_ID}`);
  }
}
