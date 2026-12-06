// Write the BASIC DEMO! title pack manifest and notice (docs/design/basic-demo/title-contract.md).
//
//   node tools/content/basic-demo-title/author.mjs [--check]
//
// The media under `content-draft/basic-demo-title/files/` comes from `derive.mjs` (supplied inputs, never edited) and the program
// `Prg/title.prg` is written by hand. This tool lists every file with its size, hash, purpose and source, writes the
// notice that travels with the game, and writes `pack.json`. Before it writes or checks anything it requires every approved
// output: the MP4 and MIDI byte-identical to the pinned supplied inputs, the poster equal to its reviewed crop of the supplied
// still, the program present, and nothing else. A missing or replaced output fails the run, in either mode, without changing a
// file, so the manifest can never bless a different animation than the one the owner approved. The pack directory, `files`,
// `files/Notices` and both generated destinations (`pack.json`, the notice) must be plain: a symlink or wrong destination
// type is refused before any write, and both destinations are checked before either is written. `--check` also fails when
// the committed manifest or notice differs from what the files on disk would produce, or when a supplied input no longer
// matches its recorded SHA-256. It never rewrites a media file or the program.

import { createHash } from "node:crypto";
import { lstatSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { dirname, isAbsolute, join, relative, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";
import { INPUTS, SOURCE_DIRECTORY, verifyInputs } from "./derive.mjs";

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
      "Supplied to the project by Jensen Chappell as his chosen title screen and music for BASIC DEMO!, made by him with his own AI tooling from his own screenshot and supplied stems. On 2026-12-06 he confirmed: “all that was made by me and my AI tooling. so yes CC0 is fine”. This records the owner's CC0 dedication for his contribution. The still's OpenAI terms (individual and business, effective 2026-01-01) assign OpenAI's interest, if any, and no third-party expression is identified. Asked whether the Flow Music song was made on a paid or free plan, the owner answered verbatim: “Flow music plus plan”. This record takes that as the owner's confirmation that the song was made on Flow Music Plus. Flow Music Plus is the plan priced at $24 a month ($18 a month billed yearly) on flowmusic.app/pricing; it is also the plan included with Google AI Pro. It is not Google AI Plus, whose included Flow Music plan is Starter. Google's Google AI Pro help page lists “Commercial use rights” for Flow Music's Plus plan, and the Google Terms of Service (effective 2026-07-30) and Flow Music's FAQ say Google does not claim ownership of original generated content, with use subject to those Terms and the Generative AI Prohibited Use Policy. No first-party page read addresses a CC0 dedication, or redistribution of the output by people who receive the game; the Terms also bar using AI-generated content from the services to develop machine-learning models. How those terms apply to a CC0 dedication is a question of reading the terms, not a finding that anything is prohibited. The tool that produced the MP4 is a separate point and is still not recorded. Unknown terms are neither a grant nor a prohibition: each intended use stays unresolved until established from the service records.",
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
    tool: "OpenAI image generation, run by Jensen Chappell; the playback poster is cropped with FFmpeg",
    terms:
      "OpenAI image generation produced the still from Jensen's own screenshot of the CORE window (https://www.youtube.com/watch?v=0emL2ACcBkk). OpenAI's individual Terms of Use and business Services Agreement, both effective 2026-01-01, assign OpenAI's interest, if any, to the user or customer. No copied third-party expression is identified in the result; no clearance is claimed for material that is not there.",
    inputs: [input("still")],
    modifications:
      "The supplied still is cropped to the intact upper rainbow artwork for the video poster, without resampling or repainting it.",
    licence: "owner-supplied",
  },
  {
    id: "title-animation",
    method: "imported",
    tool: "The animation was supplied by Jensen Chappell as BASIC-DEMO-Classic.mp4; its animation tool is not recorded.",
    terms:
      "The video combines the animated still, the starter concept's scroller and a TinySoundFont render of the MIDI with the CC0 TK-16 bank, with no Flow recording or CORE footage. The animation tool and its terms are not recorded; this is unverified, not a known restriction. It carries the same composition question as the MIDI below.",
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
      "The MIDI is Jensen's arrangement of his supplied stems, with the lead and upper runs estimated from a shared stem. Asked whether the Flow Music song was made on a paid or free plan, the owner answered verbatim: “Flow music plus plan”. This record takes that as the owner's confirmation that the song was made on Flow Music Plus. Flow Music Plus is the plan priced at $24 a month ($18 a month billed yearly) on flowmusic.app/pricing; it is also the plan included with Google AI Pro. It is not Google AI Plus, whose included Flow Music plan is Starter. Google's Google AI Pro help page lists “Commercial use rights” for Flow Music's Plus plan, and the Google Terms of Service (effective 2026-07-30) and Flow Music's FAQ say Google does not claim ownership of original generated content, with use subject to those Terms and the Generative AI Prohibited Use Policy. No first-party page read addresses a CC0 dedication, or redistribution of the output by people who receive the game; the Terms also bar using AI-generated content from the services to develop machine-learning models. How those terms apply to a CC0 dedication is a question of reading the terms, not a finding that anything is prohibited. The tool that produced the MP4 is a separate point and is still not recorded. Unknown terms are neither a grant nor a prohibition.",
    inputs: [input("midi")],
    modifications: "None. The file is a byte-for-byte copy, so its channel volumes (CC 7) and tempo (about 136 BPM) are as supplied.",
    licence: "owner-supplied",
  },
  {
    id: "title-program",
    method: "manual",
    tool: null,
    terms: null,
    inputs: [],
    modifications: "The start-up program that overlays the live title menu and presents the game's shared Settings.",
    licence: "mit-content",
  },
];

/** Purpose and source for a path; the paths are listed so a new file must be described here before it can ship. */
function describe(path) {
  if (path === "Media/movies/basic-demo-poster.png") return ["The full rainbow-framed upper artwork from the supplied still, shown before playback and when motion is reduced.", "title-still"];
  if (path === "Media/movies/basic-demo-classic.mp4") return ["The full approved animation and original audio mix, byte-identical to the supplied MP4.", "title-animation"];
  if (path === "Media/music/neon-classic-rebalanced.mid") return ["The chosen title music, byte-identical to the supplied MIDI.", "title-music"];
  if (path === "Prg/title.prg") return ["The start-up program: the native video and its mix, the live title menu and shared Settings.", "title-program"];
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
    "**The title picture, its animation and its music are the game owner's chosen creative work. He confirms CC0 for his own contribution.** The still's OpenAI services assign their interest, if any, and no third-party expression is identified in it. The owner confirms the Flow Music song was made on the Flow Music Plus plan; Google lists commercial-use rights for that plan and does not claim ownership of generated content, and no first-party page read addresses a CC0 dedication or redistribution to people who receive your game, which is a matter of reading those terms rather than a prohibition. The animation tool for the MP4 is not recorded. Unknown terms are neither a grant nor a prohibition: establish the applicable terms for each use from the services named below; do not assume they are free to use, and do not assume they are not.",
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

/**
 * The approved outputs of the title pack, under `files/`. The MP4 and MIDI are the supplied originals copied byte for byte,
 * so they are pinned by the input they come from. The poster's pinned SHA-256 is the approved exact raster output: the
 * 1228x832 PNG the owner's review accepted, committed as `Media/movies/basic-demo-poster.png`. It is a fixed artefact, not
 * something this tool regenerates, so a different but valid poster (or a different PNG encoder's bytes) is refused. It was
 * made by `derive.mjs` (an FFmpeg crop at `CROP` of the supplied still, FFmpeg 9.1); `verify-derive.mjs` re-runs that by hand
 * and compares. A changed pin is a new owner decision, like a changed input.
 */
export const OUTPUTS = {
  poster: { path: "Media/movies/basic-demo-poster.png", sha256: "85d96244b83853d68d941b74dca4dca19578fec258f26737c708875d446bbf21", width: 1228, height: 832 },
  video: { path: "Media/movies/basic-demo-classic.mp4", copyOf: "video" },
  midi: { path: "Media/music/neon-classic-rebalanced.mid", copyOf: "midi" },
};
/** The hand-written start-up program: it must exist, but it is not derived from an input. */
export const PROGRAM_PATH = "Prg/title.prg";

const PNG_SIGNATURE = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];

/** `lstat` that treats only ENOENT as absent, so a dangling link is still seen as the link it is. */
function lstatOrNull(path) {
  try {
    return lstatSync(path);
  } catch (error) {
    if (error !== null && typeof error === "object" && error.code === "ENOENT") return null;
    throw error;
  }
}

/** A path under `root`, refusing an absolute path, a backslash or a `..` escape (the opening author's convention, #4584). */
export function contained(root, path) {
  if (isAbsolute(path) || path.includes("\\")) throw new Error(`refusing non-relative path ${JSON.stringify(path)}`);
  const resolved = resolve(root, path);
  const rel = relative(root, resolved);
  if (rel === "" || rel.startsWith("..") || isAbsolute(rel)) throw new Error(`refusing path outside ${root}: ${path}`);
  return resolved;
}

/**
 * The destination of a generated file under `root`: no symlinked pack directory or component, and a plain file or nothing
 * at the end (the opening author's convention, #4581). Throws before anything is written, so a later bad destination cannot
 * leave the first output replaced.
 */
export function destinationFile(root, path) {
  if (lstatOrNull(root)?.isSymbolicLink()) throw new Error(`refusing symlinked pack directory ${root}`);
  const file = contained(root, path);
  let current = root;
  const parts = relative(root, file).split(sep);
  for (let index = 0; index < parts.length; index += 1) {
    current = join(current, parts[index]);
    const stat = lstatOrNull(current);
    if (stat === null) continue;
    if (stat.isSymbolicLink()) throw new Error(`refusing symlinked path component ${relative(root, current)}`);
    if (index === parts.length - 1) {
      if (!stat.isFile()) throw new Error(`refusing ${path}: the destination is not a file`);
    } else if (!stat.isDirectory()) {
      throw new Error(`refusing ${path}: ${relative(root, current)} is not a directory`);
    }
  }
  return file;
}

/**
 * Shape problems for the pack directory, its `files` root, the `files/Notices` directory and both generated destinations
 * (`pack.json` and the notice): each must be plain, and a symlink is reported without being followed. Empty when they are.
 */
export function verifyPackPaths(directory = PACK_DIRECTORY) {
  const problems = [];
  const name = (path) => relative(directory, path) || directory;
  const wrong = (path, expected, stat) => problems.push(`${name(path)} is ${stat.isSymbolicLink() ? "a symlink" : stat.isDirectory() ? "a directory" : "not a plain file"}; the title pack needs ${expected} there, and a link is never followed.`);
  const directoryAt = (path) => {
    const stat = lstatOrNull(path);
    if (stat === null) return true;
    if (stat.isDirectory()) return true;
    wrong(path, "a plain directory", stat);
    return false;
  };
  const fileAt = (path) => {
    const stat = lstatOrNull(path);
    if (stat === null) return true;
    if (stat.isFile()) return true;
    wrong(path, "a plain file", stat);
    return false;
  };
  if (!directoryAt(directory)) return problems;
  const files = join(directory, "files");
  if (!directoryAt(files)) return problems;
  if (!directoryAt(join(files, "Notices"))) return problems;
  fileAt(join(files, "Notices", `${PACK_ID}.md`));
  fileAt(join(directory, "pack.json"));
  return problems;
}

/**
 * The reasons the title pack's outputs are not exactly the approved ones; empty when they are. First checks the pack
 * directory's shape (no symlinked root, `files`, `Notices`, notice or `pack.json`, and no wrong destination type), then that
 * every expected output exists, that the MP4 and MIDI are byte-identical to the pinned supplied inputs they claim to be, that
 * the poster is the approved exact raster, and that nothing unexpected (including a name with a literal backslash) ships
 * beside them. Reads only, never through a link; the caller writes nothing until this is empty.
 */
export function verifyOutputs(directory = PACK_DIRECTORY) {
  const layout = verifyPackPaths(directory);
  if (layout.length > 0) return layout;
  const filesDirectory = join(directory, "files");
  const problems = [];
  const read = (path) => {
    const file = join(filesDirectory, ...path.split("/"));
    let regular = false;
    try {
      regular = lstatSync(file).isFile();
    } catch {
      problems.push(`${path} is missing from the title pack; the approved output must be present (node tools/content/basic-demo-title/derive.mjs rebuilds the media).`);
      return null;
    }
    if (!regular) {
      problems.push(`${path} is not a regular file (a symlink or directory is refused); the approved output must be the file itself.`);
      return null;
    }
    return readFileSync(file);
  };

  const poster = read(OUTPUTS.poster.path);
  if (poster !== null) {
    const isPng = PNG_SIGNATURE.every((byte, index) => poster[index] === byte);
    const width = isPng && poster.byteLength >= 24 ? poster.readUInt32BE(16) : 0;
    const height = isPng && poster.byteLength >= 24 ? poster.readUInt32BE(20) : 0;
    if (!isPng || width !== OUTPUTS.poster.width || height !== OUTPUTS.poster.height) {
      problems.push(`${OUTPUTS.poster.path} is not a ${OUTPUTS.poster.width}x${OUTPUTS.poster.height} PNG.`);
    }
    const actual = sha256(poster);
    if (actual !== OUTPUTS.poster.sha256) problems.push(`${OUTPUTS.poster.path} is ${actual}; the reviewed crop of the supplied still is ${OUTPUTS.poster.sha256}.`);
  }

  for (const output of [OUTPUTS.video, OUTPUTS.midi]) {
    const bytes = read(output.path);
    if (bytes === null) continue;
    const input = INPUTS[output.copyOf];
    const actual = sha256(bytes);
    let original = null;
    try {
      original = readFileSync(join(SOURCE_DIRECTORY, input.file));
    } catch { /* verifyInputs reports a missing input */ }
    if (actual !== input.sha256 || (original !== null && !bytes.equals(original))) {
      problems.push(`${output.path} is ${actual}; it must be a byte-for-byte copy of ${input.file} (${input.sha256}).`);
    }
  }

  const program = read(PROGRAM_PATH);
  if (program !== null && program.byteLength === 0) problems.push(`${PROGRAM_PATH} is empty.`);

  const expected = new Set([OUTPUTS.poster.path, OUTPUTS.video.path, OUTPUTS.midi.path, PROGRAM_PATH, `Notices/${PACK_ID}.md`]);
  let present = [];
  try { present = listTree(filesDirectory); } catch { /* the missing outputs are already reported */ }
  for (const path of present) {
    if (path.includes("\\")) problems.push(`${path} has a literal backslash in its name, which is ambiguous with a path separator; rename it.`);
    else if (!expected.has(path) && !path.endsWith(".DS_Store")) problems.push(`${path} is not an approved title output; remove it or describe and approve it in tools/content/basic-demo-title/author.mjs.`);
  }
  return problems;
}

function listTree(directory) {
  const found = [];
  const walk = (current) => {
    for (const entry of readdirSync(current, { withFileTypes: true })) {
      const path = join(current, entry.name);
      if (entry.isDirectory()) walk(path);
      else found.push(relative(directory, path).split(sep).join("/"));
    }
  };
  walk(directory);
  return found.sort();
}

/**
 * The notice and manifest for the files now on disk: `{ noticeBytes, manifest, manifestText }`.
 * Throws, before computing anything, unless every approved output is present and exact (see `verifyOutputs`).
 */
export function build(directory = PACK_DIRECTORY) {
  const filesDirectory = join(directory, "files");
  const problems = verifyOutputs(directory);
  if (problems.length > 0) throw new Error(`The title pack's outputs are not the approved ones; nothing was written.\n${problems.join("\n")}`);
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
  // Everything is verified before anything is written, so a failed run changes no file.
  const problems = verifyInputs();
  if (problems.length > 0) {
    console.error(problems.join("\n"));
    process.exit(1);
  }
  let built;
  try {
    built = build();
  } catch (error) {
    console.error(error instanceof Error ? error.message : String(error));
    process.exit(1);
  }
  const { noticeBytes, manifestText } = built;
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
    // Both destinations are checked before either is written, so a late bad destination cannot leave a new notice beside an old manifest.
    try {
      destinationFile(PACK_DIRECTORY, `files/Notices/${PACK_ID}.md`);
      destinationFile(PACK_DIRECTORY, "pack.json");
    } catch (error) {
      console.error(error instanceof Error ? error.message : String(error));
      process.exit(1);
    }
    mkdirSync(dirname(noticePath), { recursive: true });
    writeFileSync(noticePath, noticeBytes);
    writeFileSync(manifestPath, manifestText);
    console.log(`wrote pack.json and the notice for ${PACK_ID}`);
  }
}
