// Derive the BASIC DEMO! title-screen media from the owner's supplied files, and nothing else
// (docs/design/basic-demo/title-contract.md#derivation).
//
//   node tools/content/basic-demo-title/derive.mjs            write the derived media under content-draft/basic-demo-title/files/
//   node tools/content/basic-demo-title/derive.mjs --verify    check the supplied inputs against their recorded SHA-256 and
//                                                              report how the committed derivatives relate to them
//
// The three inputs live in docs/design/basic-demo-title/ and are never edited:
//
//   BASIC-DEMO-title.png          the chosen still, 1254 x 1254
//   BASIC-DEMO-Classic.mp4        the chosen animation with its audio, 123.17 s at 30 frames per second
//   Neon-Classic-Rebalanced.mid   the chosen music
//
// What is made, and why each step is the minimum the playable view needs:
//
//   1. The still is cropped to the rainbow-rimmed art and the stationary panel below it (the decorative desktop window
//      title bar is the one thing dropped; the production contract says it is not a requirement) and scaled once, with
//      Lanczos, to fit a 640 x 480 view at its own aspect ratio. No pixel is repainted, recoloured or re-composed.
//   2. The scaled still is split at the base of the upper art: a host poster and a stationary script-drawn panel.
//   3. The approved MP4 and editable MIDI are copied byte for byte.
//   4. The still draws New Game as the focused button (a double dotted outline and a play arrow). A menu whose focus can move
//      cannot keep that mark on New Game, so new-game-idle.png is that one button without the mark: the unfocused button
//      style is the still's own Continue button, widened by repeating its middle column, and the "New Game" label pixels are
//      the still's own, moved left to the centre. It is shown only while another control has focus.
//   5. dim.png is one solid black square used to dim a control that cannot be used.
//
// The scaler is ffmpeg's. Its output can differ between ffmpeg versions, so the committed derivatives are the evidence and
// pack.json records their hashes; this tool says which ffmpeg built them.

import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { deflateSync } from "node:zlib";

const here = dirname(fileURLToPath(import.meta.url));
const repoRoot = resolve(here, "..", "..", "..");
export const SOURCE_DIRECTORY = join(repoRoot, "docs", "design", "basic-demo-title");
export const FILES_DIRECTORY = process.env.TKR_TITLE_FILES_DIR ? resolve(process.env.TKR_TITLE_FILES_DIR) : join(repoRoot, "content-draft", "basic-demo-title", "files");

/** The supplied inputs and the SHA-256 they must have: a changed input is a different owner decision, not a rebuild. */
export const INPUTS = {
  still: { file: "BASIC-DEMO-title.png", sha256: "a650653306784ce9f31ab69a901eaca63dca8d8dce0c8d0b9cb42047d92d5d60" },
  video: { file: "BASIC-DEMO-Classic.mp4", sha256: "7e191e9835753bd96379d9d28a0b3d4b52b59b189737bae2dea7c4edf1d5489a" },
  midi: { file: "Neon-Classic-Rebalanced.mid", sha256: "e6a77e08651b40dc761a5ad3e6f1a8707bfaf3cf493e1c754212da26cfd0dfe4" },
};

/** Where the art sits in the still (pixels of the 1254 x 1254 file): the rainbow rim's outer edge to the panel's bottom edge. */
export const CROP = { x: 13, y: 83, w: 1228, h: 1154 };
/** The scaled picture: it fills the 480-pixel height, so the 640-pixel view keeps a black margin either side. */
export const PICTURE = { w: 511, h: 480, x: 64, y: 0 };
/** The boundary between the native video rectangle and the stationary panel, in scaled pixels. */
export const ART_HEIGHT = 346;

/** The picture rectangle (scaled pixels) the idle New Game patch covers, with a margin so the scaling filter meets the still cleanly. */
export const IDLE_PATCH = { x: 12, y: 424, w: 130, h: 42 };
/** New Game and Continue in the native still (1254 x 1254), and the label box whose pixels are carried. */
const NATIVE = { newGame: { x: 49, y: 1110, w: 299, h: 87 }, cont: { x: 374, y: 1110, w: 274 }, label: { x: 126, y: 1128, w: 192, h: 45 }, shift: 23, edge: 44, middle: 50, textLuminance: 48 };

/** Crop and scale the supplied still once before cutting the poster, panel and idle button. */
export const SCALE_FILTER = `format=rgb24,crop=${CROP.w}:${CROP.h}:${CROP.x}:${CROP.y},scale=${PICTURE.w}:${PICTURE.h}:flags=lanczos+accurate_rnd+full_chroma_int,format=rgb24`;
const sha256 = (bytes) => createHash("sha256").update(bytes).digest("hex");

export function ffmpegVersion() {
  return execFileSync("ffmpeg", ["-version"], { encoding: "utf8" }).split("\n")[0].trim();
}

function crc32(bytes) {
  let crc = ~0;
  for (let i = 0; i < bytes.length; i += 1) {
    crc ^= bytes[i];
    for (let k = 0; k < 8; k += 1) crc = (crc >>> 1) ^ (0xedb88320 & -(crc & 1));
  }
  return ~crc >>> 0;
}

function chunk(type, data) {
  const out = Buffer.alloc(12 + data.length);
  out.writeUInt32BE(data.length, 0);
  out.write(type, 4, "latin1");
  data.copy(out, 8);
  out.writeUInt32BE(crc32(out.subarray(4, 8 + data.length)), 8 + data.length);
  return out;
}

/** A PNG from top-down 8-bit pixels: `channels` 3 (RGB) or 4 (RGBA); each row takes whichever of the five PNG filters leaves the smallest residual. */
export function encodePng(width, height, channels, pixels) {
  const stride = width * channels;
  const rows = Buffer.alloc((stride + 1) * height);
  const zero = new Uint8Array(stride);
  const trial = new Uint8Array(stride);
  const residual = (type, row, above) => {
    let cost = 0;
    for (let i = 0; i < stride; i += 1) {
      const a = i >= channels ? row[i - channels] : 0;
      const b = above[i];
      const c = i >= channels ? above[i - channels] : 0;
      let predicted = 0;
      if (type === 1) predicted = a;
      else if (type === 2) predicted = b;
      else if (type === 3) predicted = (a + b) >> 1;
      else if (type === 4) {
        const p = a + b - c;
        const pa = Math.abs(p - a);
        const pb = Math.abs(p - b);
        const pc = Math.abs(p - c);
        predicted = pa <= pb && pa <= pc ? a : pb <= pc ? b : c;
      }
      const d = (row[i] - predicted) & 255;
      trial[i] = d;
      cost += Math.min(d, 256 - d);
    }
    return cost;
  };
  for (let y = 0; y < height; y += 1) {
    const row = pixels.subarray(y * stride, (y + 1) * stride);
    const above = y === 0 ? zero : pixels.subarray((y - 1) * stride, y * stride);
    let best = 0;
    let bestCost = Infinity;
    for (let type = 0; type < 5; type += 1) {
      const cost = residual(type, row, above);
      if (cost < bestCost) {
        bestCost = cost;
        best = type;
      }
    }
    residual(best, row, above);
    const out = y * (stride + 1);
    rows[out] = best;
    rows.set(best === 0 ? row : trial, out + 1);
  }
  const header = Buffer.alloc(13);
  header.writeUInt32BE(width, 0);
  header.writeUInt32BE(height, 4);
  header[8] = 8;
  header[9] = channels === 4 ? 6 : 2;
  return Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), chunk("IHDR", header), chunk("IDAT", deflateSync(rows, { level: 9 })), chunk("IEND", Buffer.alloc(0))]);
}

const readInput = (name) => readFileSync(join(SOURCE_DIRECTORY, INPUTS[name].file));

export function verifyInputs() {
  const problems = [];
  for (const [name, input] of Object.entries(INPUTS)) {
    const path = join(SOURCE_DIRECTORY, input.file);
    if (!existsSync(path)) {
      problems.push(`${input.file} is missing from docs/design/basic-demo-title/.`);
      continue;
    }
    const actual = sha256(readInput(name));
    if (actual !== input.sha256) problems.push(`${input.file} is ${actual}; the recorded input is ${input.sha256}. A changed input is a new owner decision, not a rebuild.`);
  }
  return problems;
}

/** The still, cropped and scaled: top-down RGB. */
function scaledStill() {
  return execFileSync("ffmpeg", ["-v", "error", "-i", join(SOURCE_DIRECTORY, INPUTS.still.file), "-vf", SCALE_FILTER, "-f", "rawvideo", "-"], { maxBuffer: 1 << 28 });
}

const NATIVE_SIZE = 1254;
const luminance = (rgb, i) => (rgb[i] + rgb[i + 1] + rgb[i + 2]) / 3;

/** The native still with New Game drawn unfocused (see the header). Top-down RGB, same size as the still. */
export function nativeStillWithIdleNewGame() {
  const native = execFileSync("ffmpeg", ["-v", "error", "-i", join(SOURCE_DIRECTORY, INPUTS.still.file), "-f", "rawvideo", "-pix_fmt", "rgb24", "-"], { maxBuffer: 1 << 28 });
  const out = Buffer.from(native);
  const at = (x, y) => (y * NATIVE_SIZE + x) * 3;
  const { newGame, cont, label, shift, edge, middle, textLuminance } = NATIVE;
  for (let y = 0; y < newGame.h; y += 1) {
    for (let x = 0; x < newGame.w; x += 1) {
      const sourceX = x < edge ? x : x >= newGame.w - edge ? cont.w - (newGame.w - x) : middle;
      native.copy(out, at(newGame.x + x, newGame.y + y), at(cont.x + sourceX, cont.y + y), at(cont.x + sourceX, cont.y + y) + 3);
    }
  }
  for (let y = label.y; y < label.y + label.h; y += 1) {
    for (let x = label.x; x < label.x + label.w; x += 1) {
      const from = at(x, y);
      if (luminance(native, from) > textLuminance) native.copy(out, at(x - shift, y), from, from + 3);
    }
  }
  return out;
}

/** The idle New Game patch as top-down RGB, cut from the scaled idle still at IDLE_PATCH. */
function idlePatch() {
  const native = nativeStillWithIdleNewGame();
  const scaled = execFileSync("ffmpeg", ["-v", "error", "-f", "rawvideo", "-pix_fmt", "rgb24", "-s", `${NATIVE_SIZE}x${NATIVE_SIZE}`, "-i", "-", "-vf", SCALE_FILTER, "-f", "rawvideo", "-"], { input: native, maxBuffer: 1 << 28 });
  const out = Buffer.alloc(IDLE_PATCH.w * IDLE_PATCH.h * 3);
  for (let y = 0; y < IDLE_PATCH.h; y += 1) scaled.copy(out, y * IDLE_PATCH.w * 3, ((IDLE_PATCH.y + y) * PICTURE.w + IDLE_PATCH.x) * 3, ((IDLE_PATCH.y + y) * PICTURE.w + IDLE_PATCH.x + IDLE_PATCH.w) * 3);
  return out;
}

/** Copy a set of whole RGB rows from the scaled still, without another resample. */
function stillRows(still, first, count) {
  const stride = PICTURE.w * 3;
  return encodePng(PICTURE.w, count, 3, still.subarray(first * stride, (first + count) * stride));
}

/** The authored pack files under `files/`, keyed by project path. */
export function derive() {
  const problems = verifyInputs();
  if (problems.length > 0) throw new Error(problems.join("\n"));
  const files = new Map();
  const still = scaledStill();
  files.set("Media/movies/basic-demo-poster.png", stillRows(still, 0, ART_HEIGHT));
  files.set("Bitmap/title/title-panel.png", stillRows(still, ART_HEIGHT, PICTURE.h - ART_HEIGHT));
  files.set("Bitmap/title/new-game-idle.png", encodePng(IDLE_PATCH.w, IDLE_PATCH.h, 3, idlePatch()));
  files.set("Bitmap/title/dim.png", encodePng(4, 4, 3, Buffer.alloc(4 * 4 * 3)));

  files.set("Media/movies/basic-demo-classic.mp4", readInput("video"));
  files.set("Media/music/neon-classic-rebalanced.mid", new Uint8Array(readInput("midi")));
  return files;
}

function write(files) {
  for (const [path, bytes] of files) {
    const target = join(FILES_DIRECTORY, ...path.split("/"));
    mkdirSync(dirname(target), { recursive: true });
    writeFileSync(target, bytes);
  }
}

const invoked = process.argv[1] !== undefined && resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (invoked) {
  if (process.argv.includes("--verify")) {
    const problems = verifyInputs();
    for (const input of Object.values(INPUTS)) console.log(`${input.file} sha256 ${sha256(readFileSync(join(SOURCE_DIRECTORY, input.file)))}`);
    console.log(ffmpegVersion());
    if (problems.length > 0) {
      console.error(problems.join("\n"));
      process.exit(1);
    }
  } else {
    const files = derive();
    write(files);
    let total = 0;
    for (const bytes of files.values()) total += bytes.byteLength;
    console.log(`wrote ${files.size} files, ${total} bytes; ${ffmpegVersion()}`);
  }
}
