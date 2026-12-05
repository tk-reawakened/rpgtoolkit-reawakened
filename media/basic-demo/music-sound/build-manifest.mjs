// Writes music-sound/manifest.json: every audio asset of the BASIC DEMO! family with its purpose, format, size, SHA-256,
// licence record and dependencies, plus the hashes of the sources that make it. Run after build-audio.mjs:
//
//   node media/basic-demo/workbench/audio/build-audio.mjs
//   node media/basic-demo/music-sound/build-manifest.mjs
//
// This is a per-family fragment, delivered on its own for review. The shared release-manifest schema belongs to story
// 33.2 and the aggregate catalog to 33.11; nothing here assumes either exists yet.

import { createHash } from "node:crypto";
import { readFileSync, readdirSync, writeFileSync } from "node:fs";
import { dirname, join, relative } from "node:path";
import { fileURLToPath } from "node:url";
import { CUES } from "../workbench/audio/lib/cues.mjs";
import { EFFECTS, RATE } from "../workbench/audio/lib/sfx.mjs";
import { GAINS } from "../workbench/audio/gains.mjs";

const here = dirname(fileURLToPath(import.meta.url));
const root = join(here, "..");
const sha = (path) => createHash("sha256").update(readFileSync(join(root, path))).digest("hex");
const size = (path) => readFileSync(join(root, path)).length;
const PPQ = 480;

const SOUNDFONT = { path: "media/soundfonts/TK-16.sf2", licence: "CC0-1.0", sha256: "a79fa6d4ae3b8ab8b3f3e3ddd4ab3d59a0ac24222caffcdd914435d76872ede2" };
const RIGHTS = "music-sound/README.md#rights-and-provenance";

const licence = { dedication: "CC0-1.0", holder: "RPG Toolkit Reawakened project (Jensen Chappell), to the extent rights are held", record: RIGHTS };
const originalSource = (script, extra = {}) => ({ method: "procedural: original code and data written for this project", script, inputs: [], ...extra });

// ---------------------------------------------------------------- music
const music = CUES.map((cue) => {
  const score = cue.build();
  const { bpm, bars, key, loop, name } = score.meta;
  const file = `Media/music/${cue.id}.mid`;
  const N = bars * 4 * PPQ * Math.round(60_000_000 / bpm);
  return {
    id: cue.id,
    kind: "music",
    file,
    title: name,
    purpose: cue.role,
    format: "Standard MIDI File, type 1, 480 PPQN",
    bytes: size(file),
    sha256: sha(file),
    bpm,
    bars,
    key,
    loop,
    lengthTicks: Math.floor((12 * N + 100000 * PPQ) / (200000 * PPQ)),
    seconds: Math.round((bars * 4 * 60 / bpm) * 100) / 100,
    voices: [...score.voices.entries()].map(([voice, v]) => ({ voice, channel: v.channel + 1, program: v.channel === 9 ? "drum kit" : v.program })),
    levelTuning: GAINS[cue.id],
    compatibleScale: "not scale-dependent",
    playback: "Plays through the TK-16 Classic SoundFont (the bundled default); the player's own bank choice may replace it.",
    dependencies: [SOUNDFONT.path],
    variants: [],
    source: originalSource("workbench/audio/lib/cues.mjs", { generator: "workbench/audio/build-audio.mjs" }),
    licence,
  };
});

// ---------------------------------------------------------------- effects
const effects = EFFECTS.map((effect) => {
  const file = `Media/sfx/${effect.id}.wav`;
  const data = readFileSync(join(root, file));
  const frames = (data.length - 44) / 2;
  return {
    id: effect.id,
    kind: "effect",
    file,
    group: effect.group,
    purpose: effect.purpose,
    format: `WAV, PCM 16-bit, mono, ${RATE} Hz`,
    bytes: data.length,
    sha256: sha(file),
    lengthTicks: Math.max(1, Math.floor((120 * frames + RATE) / (2 * RATE))),
    seconds: Math.round((frames / RATE) * 1000) / 1000,
    peakDbfs: effect.peakDb,
    compatibleScale: "not scale-dependent",
    dependencies: [],
    variants: [],
    source: originalSource("workbench/audio/lib/sfx.mjs", { generator: "workbench/audio/build-audio.mjs" }),
    licence,
  };
});

// ---------------------------------------------------------------- sources
const walk = (dir) =>
  readdirSync(join(root, dir), { withFileTypes: true }).flatMap((entry) =>
    entry.isDirectory() ? walk(join(dir, entry.name)) : [join(dir, entry.name)],
  );
const sourceFiles = [...walk("workbench/audio"), "music-sound/build-manifest.mjs"].sort().map((path) => ({
  path,
  sha256: sha(path),
  licence: "MIT (repository code licence)",
}));

const manifest = {
  schema: "basic-demo.family-manifest.fragment/1",
  family: "music-sound",
  story: "33.6",
  issue: 4384,
  scope: "Audio only. The title elements are a separate, still-provisional delivery; no image, layout or catalog entry is included here.",
  note: "Per-family fragment for the music and sound release. The shared manifest schema is owned by 33.2 and the aggregate catalog by 33.11; nothing here assumes either has landed.",
  inventory: { music: music.length, effects: effects.length, required: { music: 8, effects: 18 } },
  licence: {
    spdx: "CC0-1.0",
    text: "CC0-1.0.txt",
    record: RIGHTS,
    notice: "music-sound/NOTICE.txt",
    scope: "Every asset below. The scripts that generate them are under the repository's code licence.",
  },
  dependenciesOutsideFamily: [SOUNDFONT],
  excludedFromRelease: [
    { path: "docs/design/basic-demo-title/BASIC-DEMO-Classic.mp4", reason: "Approved design reference; combines an AI-generated still, a render of the supplied-stem MIDI and screen text. Outside the CC0 dedication." },
    { path: "docs/design/basic-demo-title/BASIC-DEMO-title.png", reason: "Approved design reference still, made with OpenAI image generation from a screenshot of third-party software. Not a release asset." },
    { path: "docs/design/basic-demo-title/Neon-Classic-Rebalanced.mid", reason: "Arrangement of supplied Flow Music stems with estimated lead lines. Source and tool terms are unverified, so it is not released or transcribed; Media/music/title.mid is an independent original." },
  ],
  assets: [...music, ...effects],
  sources: sourceFiles,
  evidence: { levels: "music-sound/reports/audio-levels.json" },
};

writeFileSync(join(here, "manifest.json"), `${JSON.stringify(manifest, null, 2)}\n`);
console.log(`wrote ${relative(process.cwd(), join(here, "manifest.json"))}: ${manifest.assets.length} assets, ${sourceFiles.length} sources`);
