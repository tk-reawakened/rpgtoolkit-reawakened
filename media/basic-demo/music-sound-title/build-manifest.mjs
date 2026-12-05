// Writes music-sound-title/manifest.json: every release asset of this family with its purpose, format, size, SHA-256,
// licence record and dependencies, plus the hashes of the sources that make it. Run after build-audio.mjs and
// build-title-elements.mjs:
//
//   node media/basic-demo/music-sound-title/build-manifest.mjs
//
// The manifest is a per-family fragment. The shared release-manifest schema belongs to story 33.2 and the aggregate
// catalog to 33.11; this file records only what this family ships and where it came from.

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
const RIGHTS = "music-sound-title/README.md#rights-and-provenance";

const licence = { dedication: "CC0-1.0", holder: "RPG Toolkit Reawakened project (Jensen Chappell), to the extent rights are held", record: RIGHTS };
const originalSource = (script, extra = {}) => ({ method: "procedural: original code and data written for this project", script, inputs: [], ...extra });

// ---------------------------------------------------------------- music
const music = CUES.map((cue) => {
  const score = cue.build();
  const { bpm, bars, key, loop, name } = score.meta;
  const file = `Media/music/${cue.id}.mid`;
  const ticks = bars * 4 * PPQ;
  const tempo = Math.round(60_000_000 / bpm);
  const N = ticks * tempo;
  const lengthTicks = Math.floor((12 * N + 100000 * PPQ) / (200000 * PPQ));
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
    lengthTicks,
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

// ---------------------------------------------------------------- title elements
const layout = JSON.parse(readFileSync(join(root, "Misc/title/title-elements.json"), "utf8"));
const png = (name) => `Bitmap/title/${name}.png`;
const imageInfo = (file) => {
  const data = readFileSync(join(root, file));
  return { width: data.readUInt32BE(16), height: data.readUInt32BE(20) };
};
const IMAGE_PURPOSE = {
  "title-logo-basic": ["Stacked chrome lettering, first line: BASIC.", "svg/title-logo-basic.svg"],
  "title-logo-demo": ["Stacked chrome lettering, second line: DEMO!.", "svg/title-logo-demo.svg"],
  "starfield-far": ["Far star layer; tiles in both directions at 640x480.", "svg/starfield-far.svg"],
  "starfield-mid": ["Middle star layer with short streaks; tiles in both directions.", "svg/starfield-mid.svg"],
  "starfield-near": ["Near star layer with long streaks; tiles in both directions.", "svg/starfield-near.svg"],
  "rainbow-wave": ["Wavy rainbow ribbon; repeats every 640 px horizontally (two sine periods).", "svg/rainbow-wave.svg"],
  "rainbow-rim": ["Four-pixel rainbow frame around the 640x480 view.", "svg/rainbow-rim.svg"],
  "glint-sheet": ["Eight 48x48 sparkle frames, growing then fading; for glints that follow note starts.", "svg/glint-sheet.svg"],
};
// The title images are a procedural working drawing: useful, editable, and not visually approved. Say so in the record
// rather than letting a later catalog read them as finished art.
const TITLE_REVIEW = "working drawing; not visually approved; pending review against docs/design/basic-demo-title/";
const images = Object.entries(IMAGE_PURPOSE).map(([name, [purpose, svg]]) => {
  const file = png(name);
  const { width, height } = imageInfo(file);
  return {
    id: name,
    kind: "title-image",
    file,
    purpose,
    reviewStatus: TITLE_REVIEW,
    format: "PNG, 8-bit RGBA, transparent background",
    bytes: size(file),
    sha256: sha(file),
    width,
    height,
    compatibleScale: "640x480 logical view at 1:1 pixels; the SVG master scales to any size",
    dependencies: [],
    variants: [`workbench/title-elements/${svg}`],
    source: originalSource("workbench/title-elements/build-title-elements.mjs", {
      master: `workbench/title-elements/${svg}`,
      rasteriser: "Chromium (Playwright) screenshot of the SVG master",
    }),
    licence,
  };
});
const data = [
  {
    id: "title-elements",
    kind: "title-data",
    file: "Misc/title/title-elements.json",
    purpose: "Editable layer order, positions, tiling, glint anchors, palette and reduced-motion note for the title elements.",
    reviewStatus: TITLE_REVIEW,
    format: "JSON",
    compatibleScale: "640x480 logical view",
    dependencies: [...new Set([...layout.layers.map((l) => l.file), layout.glints.sheet, layout.scroller.file, layout.music.file])].sort(),
  },
  {
    id: "title-scroller",
    kind: "title-data",
    file: "Misc/title/scroller.txt",
    purpose: "The boasts and greeting the title scroller shows, one per line.",
    format: "UTF-8 text",
    compatibleScale: "not scale-dependent",
    dependencies: [],
  },
].map((entry) => ({
  ...entry,
  bytes: size(entry.file),
  sha256: sha(entry.file),
  variants: [],
  source: originalSource("workbench/title-elements/build-title-elements.mjs", { note: "Text adapted from the project's own starter concept; no third-party text." }),
  licence,
}));

// ---------------------------------------------------------------- sources
const walk = (dir) =>
  readdirSync(join(root, dir), { withFileTypes: true }).flatMap((entry) =>
    entry.isDirectory() ? walk(join(dir, entry.name)) : [join(dir, entry.name)],
  );
const sourceFiles = [...walk("workbench/audio"), ...walk("workbench/title-elements"), "music-sound-title/build-manifest.mjs"].sort().map((path) => ({ path, sha256: sha(path), licence: "MIT (repository code licence) for scripts; CC0-1.0 for the SVG masters" }));

const manifest = {
  schema: "basic-demo.family-manifest.fragment/1",
  family: "music-sound-title",
  story: "33.6",
  issue: 4384,
  note: "Per-family fragment for the music, sound and title-element release. The shared manifest schema is owned by 33.2 and the aggregate catalog by 33.11. The music and effects are finished for review; the title images are a working drawing awaiting visual review (see each asset's reviewStatus).",
  inventory: {
    music: music.length,
    effects: effects.length,
    titleImages: images.length,
    titleData: data.length,
    required: { music: 8, effects: 18 },
  },
  licence: {
    spdx: "CC0-1.0",
    text: "CC0-1.0.txt",
    record: RIGHTS,
    notice: "music-sound-title/NOTICE.txt",
    scope: "Every asset below. Scripts that generate them are under the repository's code licence.",
  },
  dependenciesOutsideFamily: [SOUNDFONT],
  excludedFromRelease: [
    { path: "docs/design/basic-demo-title/BASIC-DEMO-Classic.mp4", reason: "Approved design reference; combines an AI-generated still, a render of the supplied-stem MIDI and screen text. Outside the CC0 dedication." },
    { path: "docs/design/basic-demo-title/BASIC-DEMO-title.png", reason: "Approved design reference still, made with OpenAI image generation from a screenshot of third-party software. Not redistributed as a release asset; the title elements here are redrawn originals." },
    { path: "docs/design/basic-demo-title/Neon-Classic-Rebalanced.mid", reason: "Arrangement of supplied Flow Music stems with estimated lead lines. Source and tool terms are unverified, so it is not released or transcribed; media/basic-demo/Media/music/title.mid is an independent original." },
  ],
  assets: [...music, ...effects, ...images, ...data],
  sources: sourceFiles,
  evidence: {
    levels: "music-sound-title/reports/audio-levels.json",
    titleComposite: "music-sound-title/reports/title-elements-composite.png",
  },
};

writeFileSync(join(here, "manifest.json"), `${JSON.stringify(manifest, null, 2)}\n`);
console.log(`wrote ${relative(process.cwd(), join(here, "manifest.json"))}: ${manifest.assets.length} assets, ${sourceFiles.length} sources`);
