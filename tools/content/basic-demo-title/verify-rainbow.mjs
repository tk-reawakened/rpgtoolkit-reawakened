// Compare the title the runtime plays with the owner's approved animation (docs/design/basic-demo/title-contract.md).
//
//   node tools/content/basic-demo-title/verify-rainbow.mjs [--samples 12]
//
// The still, the two animation cycles and the crop and scale all come from `derive.mjs`, so this reads the committed
// `content-draft/basic-demo-title/files/` and the supplied MP4 and measures, frame by frame, how closely the composed title
// reproduces the approved animation:
//
//   * the rainbow rim — the upper rainbow the owner required to stay exactly as created — must match the video;
//   * the rainbow wave band is measured the same way;
//   * the rest of the picture is reported, not asserted: the scroller, the travel of the stars and the glints that follow
//     note starts are not carried (see the contract).
//
// It needs ffmpeg; the committed pictures are the evidence of what ships, and this proves they are the video's own pixels.

import { execFileSync, spawn } from "node:child_process";
import { readFileSync } from "node:fs";
import { join } from "node:path";

import { decodeTexture } from "@tk-reawakened/core";
import { FILES_DIRECTORY, PICTURE, RIM, RIM_CYCLE, SCALE_FILTER, SOURCE_DIRECTORY, WAVE, WAVE_CYCLE } from "./derive.mjs";


const samplesFlag = process.argv.indexOf("--samples");
const sampleCount = samplesFlag === -1 ? 12 : Number(process.argv[samplesFlag + 1]);
if (!Number.isInteger(sampleCount) || sampleCount < 2) {
  console.error("verify-rainbow: --samples needs an integer of at least 2");
  process.exit(2);
}

function picture(path) {
  const decoded = decodeTexture(new Uint8Array(readFileSync(join(FILES_DIRECTORY, ...path.split("/")))), path);
  if (!decoded.ok) throw new Error(`${path}: ${decoded.error.message}`);
  return decoded.value;
}

const base = picture("Bitmap/title/title-base.png");
const rimFrame = (index) => picture(`Bitmap/title/rainbow-rim/rainbow-rim-${String(index).padStart(3, "0")}.png`);
const waveFrame = (index) => picture(`Bitmap/title/rainbow-wave/rainbow-wave-${String(index).padStart(3, "0")}.png`);

/** What the game shows for a video frame: the still with the two overlay pictures over it. */
function composite(videoFrame) {
  const out = new Uint8Array(base.rgba);
  const draw = (overlay, ox, oy) => {
    for (let y = 0; y < overlay.h; y += 1) {
      for (let x = 0; x < overlay.w; x += 1) {
        const from = (y * overlay.w + x) * 4;
        if (overlay.rgba[from + 3] === 0) continue;
        const to = ((oy + y) * PICTURE.w + ox + x) * 4;
        out[to] = overlay.rgba[from];
        out[to + 1] = overlay.rgba[from + 1];
        out[to + 2] = overlay.rgba[from + 2];
      }
    }
  };
  draw(rimFrame((videoFrame / 2) % RIM_CYCLE.frames), 0, 0);
  draw(waveFrame(Math.round((videoFrame * WAVE_CYCLE.frames) / WAVE_CYCLE.videoFrames) % WAVE_CYCLE.frames), WAVE.x, WAVE.y);
  return out;
}

function videoFrames(frames) {
  return new Promise((resolveFrames, reject) => {
    const select = frames.map((frame) => `eq(n\\,${frame})`).join("+");
    const size = PICTURE.w * PICTURE.h * 3;
    const child = spawn("ffmpeg", ["-v", "error", "-i", join(SOURCE_DIRECTORY, "BASIC-DEMO-Classic.mp4"), "-vf", `select=${select},${SCALE_FILTER}`, "-fps_mode", "passthrough", "-f", "rawvideo", "-"]);
    let pending = Buffer.alloc(0);
    const out = [];
    child.stdout.on("data", (data) => {
      pending = Buffer.concat([pending, data]);
      while (pending.length >= size) {
        out.push(pending.subarray(0, size));
        pending = pending.subarray(size);
      }
    });
    child.on("error", reject);
    child.on("close", (code) => (code === 0 && out.length === frames.length ? resolveFrames(out) : reject(new Error(`ffmpeg returned ${out.length} of ${frames.length} frames (exit ${code})`))));
  });
}

const inRing = (x, y) => x < RIM.thickness || y < RIM.thickness || x >= RIM.w - RIM.thickness || y >= RIM.h - RIM.thickness;
const inWaveArea = (x, y) => x >= WAVE.x && x < WAVE.x + WAVE.w && y >= WAVE.y && y < WAVE.y + WAVE.h;
/** The wave itself is the coloured arc; the boast line the still draws across the band is grey and is not this overlay. */
const saturation = (rgb, at) => Math.max(rgb[at], rgb[at + 1], rgb[at + 2]) - Math.min(rgb[at], rgb[at + 1], rgb[at + 2]);
const inWave = (actual, expected, x, y, width) => {
  if (!inWaveArea(x, y)) return false;
  return saturation(actual, (y * width + x) * 4) >= 40 || saturation(expected, (y * width + x) * 3) >= 40;
};

function errors(actual, expected) {
  const bands = { rim: [], wave: [], other: [] };
  const means = { rim: 0, wave: 0, other: 0 };
  const counts = { rim: 0, wave: 0, other: 0 };
  const worst = { rim: 0, wave: 0, other: 0 };
  for (let y = 0; y < PICTURE.h; y += 1) {
    for (let x = 0; x < PICTURE.w; x += 1) {
      const colourful = saturation(actual, (y * PICTURE.w + x) * 4) >= 40 || saturation(expected, (y * PICTURE.w + x) * 3) >= 40;
      const band = y < RIM.h && inRing(x, y) && colourful ? "rim" : inWave(actual, expected, x, y, PICTURE.w) ? "wave" : "other";
      const from = (y * PICTURE.w + x) * 4;
      const to = (y * PICTURE.w + x) * 3;
      const difference = Math.max(Math.abs(actual[from] - expected[to]), Math.abs(actual[from + 1] - expected[to + 1]), Math.abs(actual[from + 2] - expected[to + 2]));
      means[band] += difference;
      counts[band] += 1;
      if (difference > worst[band]) worst[band] = difference;
      bands[band].push(difference);
    }
  }
  const result = {};
  for (const band of Object.keys(bands)) {
    bands[band].sort((a, b) => a - b);
    result[band] = { mean: means[band] / counts[band], worst: worst[band], p95: bands[band][Math.floor(bands[band].length * 0.95)] ?? 0 };
  }
  return result;
}

// Sample each cycle at its own source frames: the rim over its first 212-frame loop, the wave over its 586-frame loop.
const spread = (count, span) => Array.from({ length: count }, (_, index) => Math.round((index * span) / count / 2) * 2).filter((frame) => frame < span);
const rimFrames = [...new Set(spread(sampleCount, RIM_CYCLE.videoFrames))];
const waveFrames = [...new Set(spread(sampleCount, WAVE_CYCLE.videoFrames))];
const laterRimFrames = [...new Set(spread(sampleCount, WAVE_CYCLE.videoFrames).filter((frame) => frame >= RIM_CYCLE.videoFrames))];
const frames = [...new Set([...rimFrames, ...waveFrames, ...laterRimFrames])].sort((a, b) => a - b);
const video = await videoFrames(frames);
const measured = new Map(frames.map((frame, index) => [frame, errors(composite(frame), video[index])]));

const mean = (list, pick) => list.reduce((sum, frame) => sum + pick(measured.get(frame)), 0) / Math.max(1, list.length);
const worstOf = (list, pick) => Math.max(...list.map((frame) => pick(measured.get(frame))));
const rimMean = mean(rimFrames, (row) => row.rim.mean);
const rimWorst = worstOf(rimFrames, (row) => row.rim.worst);
const waveMean = mean(waveFrames, (row) => row.wave.mean);
const waveWorst = worstOf(waveFrames, (row) => row.wave.worst);

console.log(`rim sample video frames: ${rimFrames.join(", ")}`);
console.log(`rim (upper rainbow, first cycle): mean ${rimMean.toFixed(2)}, worst ${rimWorst}`);
console.log(`wave (rainbow band):             mean ${waveMean.toFixed(2)}, worst ${waveWorst}`);
console.log(`rim after the loop repeats:      mean ${laterRimFrames.length === 0 ? "n/a" : mean(laterRimFrames, (row) => row.rim.mean).toFixed(2)} (the 212-frame loop is not perfectly periodic, so later passes drift by these levels)`);
console.log(`rest of the picture:             mean ${mean(frames, (row) => row.other.mean).toFixed(2)} (reported only: the scroller, star travel and glints are not carried)`);
console.log(`ffmpeg: ${execFileSync("ffmpeg", ["-version"], { encoding: "utf8" }).split("\n")[0].trim()}`);

const limits = { rimMean: 2, rimWorst: 24, waveMean: 2, waveWorst: 24 };
if (rimMean > limits.rimMean || rimWorst > limits.rimWorst || waveMean > limits.waveMean || waveWorst > limits.waveWorst) {
  console.error(`verify-rainbow: the rainbow does not reproduce the approved animation (limits ${JSON.stringify(limits)})`);
  process.exit(1);
}
