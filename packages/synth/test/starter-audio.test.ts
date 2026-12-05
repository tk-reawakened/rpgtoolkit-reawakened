// The BASIC DEMO! music, sound and title-element release (Epic 33.6, #4384): its manifest is true, every cue and effect
// plays through the shipped audio path at a sane level with a clean loop or end, and nothing from the approved
// reference media is in the release.
//
// Duration: the music tests render a whole cue (0.1-0.7 s each, the 56 s title cue is the longest) because a loop's
// level and its wrap can only be judged on the rendered cue; the rest are byte and header checks.

import { deepEqual, equal, ok } from "node:assert/strict";
import { createHash } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { pathToFileURL } from "node:url";
import { BasicMIDI } from "spessasynth_core";
import { FAMILY_ROOT, REPO_ROOT, measureMidi, measureWav, midiTicks, readFamily, wavTicks } from "./starter-audio-measure.ts";

type Asset = {
  readonly id: string;
  readonly kind: "music" | "effect" | "title-image" | "title-data";
  readonly file: string;
  readonly bytes: number;
  readonly sha256: string;
  readonly lengthTicks?: number;
  readonly loop?: boolean;
  readonly bpm?: number;
  readonly group?: string;
  readonly peakDbfs?: number;
  readonly width?: number;
  readonly height?: number;
  readonly dependencies: readonly string[];
  readonly source: { readonly inputs: readonly unknown[] };
  readonly licence: { readonly dedication: string };
};
type Manifest = {
  readonly assets: readonly Asset[];
  readonly sources: readonly { readonly path: string; readonly sha256: string }[];
  readonly dependenciesOutsideFamily: readonly { readonly path: string; readonly sha256: string }[];
  readonly excludedFromRelease: readonly { readonly path: string }[];
};

const manifest = JSON.parse(readFileSync(join(FAMILY_ROOT, "music-sound-title", "manifest.json"), "utf8")) as Manifest;
const sha256 = (bytes: Uint8Array): string => createHash("sha256").update(bytes).digest("hex");
const cues = manifest.assets.filter((a) => a.kind === "music");
const effects = manifest.assets.filter((a) => a.kind === "effect");

const REFERENCE_FILES = [
  "docs/design/basic-demo-title/BASIC-DEMO-Classic.mp4",
  "docs/design/basic-demo-title/BASIC-DEMO-title.png",
  "docs/design/basic-demo-title/Neon-Classic-Rebalanced.mid",
];

test("the family ships exactly the eight cues and eighteen effects the contract names", () => {
  deepEqual(cues.map((c) => c.id).sort(), ["battle", "boss", "dungeon", "interior", "title", "town", "victory", "woodland"]);
  equal(effects.length, 18);
  const count = (group: string): number => effects.filter((e) => e.group === group).length;
  equal(count("footstep"), 3, "three footstep surfaces");
  for (const group of ["navigation", "quest", "pickup", "combat"]) ok(count(group) >= 2, `${group} has effects`);
  ok(count("door-chest") >= 3, "doors and chests");
  equal(effects.map((e) => e.id).length, new Set(effects.map((e) => e.id)).size, "effect ids are unique");
});

test("every asset and source on the manifest is on disk with the recorded size and hash, original and CC0", () => {
  for (const asset of manifest.assets) {
    const bytes = readFamily(asset.file);
    equal(bytes.length, asset.bytes, `${asset.file} size`);
    equal(sha256(bytes), asset.sha256, `${asset.file} hash`);
    equal(asset.licence.dedication, "CC0-1.0", `${asset.file} licence`);
    deepEqual(asset.source.inputs, [], `${asset.file} has no third-party inputs`);
    for (const dependency of asset.dependencies) {
      ok(existsSync(join(FAMILY_ROOT, dependency)) || existsSync(join(REPO_ROOT, dependency)), `${asset.file} dependency ${dependency}`);
    }
  }
  for (const source of manifest.sources) equal(sha256(readFamily(source.path)), source.sha256, `${source.path} hash`);
  for (const dependency of manifest.dependenciesOutsideFamily) {
    equal(sha256(new Uint8Array(readFileSync(join(REPO_ROOT, dependency.path)))), dependency.sha256, `${dependency.path} hash`);
  }
});

test("no approved reference media is in the release, by path, by bytes, or by melody", () => {
  const referenceHashes = new Set(REFERENCE_FILES.map((p) => sha256(new Uint8Array(readFileSync(join(REPO_ROOT, p))))));
  for (const asset of manifest.assets) {
    ok(!asset.file.startsWith("docs/") && !asset.file.includes("basic-demo-title"), `${asset.file} is not under the reference directory`);
    ok(!referenceHashes.has(asset.sha256), `${asset.file} is not a reference file`);
  }
  deepEqual(manifest.excludedFromRelease.map((e) => e.path).sort(), [...REFERENCE_FILES].sort(), "the exclusion record names all three references");
  ok(!manifest.assets.some((a) => /\.(mp4|mov|webm)$/i.test(a.file)), "no video");

  // Melody guard: the original title cue shares no eight-interval run, on any channel, with the supplied-stem arrangement.
  const runs = (bytes: Uint8Array): Set<string> => {
    const midi = BasicMIDI.fromArrayBuffer(bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.length) as ArrayBuffer);
    const byChannel = new Map<number, { tick: number; key: number }[]>();
    for (const track of midi.tracks) {
      for (const event of track.events) {
        if ((event.statusByte & 0xf0) !== 0x90 || (event.data[1] ?? 0) === 0 || (event.statusByte & 0x0f) === 9) continue;
        const channel = event.statusByte & 0x0f;
        const list = byChannel.get(channel) ?? [];
        list.push({ tick: event.ticks, key: event.data[0] ?? 0 });
        byChannel.set(channel, list);
      }
    }
    const found = new Set<string>();
    for (const list of byChannel.values()) {
      const keys = list.sort((a, b) => a.tick - b.tick || b.key - a.key).map((n) => n.key);
      for (let i = 0; i + 8 < keys.length; i += 1) found.add(keys.slice(i, i + 9).map((k, j, all) => (j === 0 ? 0 : k - (all[j - 1] ?? 0))).slice(1).join(","));
    }
    return found;
  };
  const reference = runs(new Uint8Array(readFileSync(join(REPO_ROOT, REFERENCE_FILES[2]!))));
  for (const cue of cues) {
    for (const run of runs(readFamily(cue.file))) ok(!reference.has(run), `${cue.id} repeats a reference run (${run})`);
  }
});

test("rebuilding the audio from its scripts reproduces the committed files byte for byte", async () => {
  const module = (await import(pathToFileURL(join(FAMILY_ROOT, "workbench", "audio", "build-audio.mjs")).href)) as {
    build(): [string, Uint8Array][];
  };
  const built = module.build();
  equal(built.length, cues.length + effects.length);
  for (const [path, bytes] of built) {
    const committed = readFamily(path);
    ok(bytes.length === committed.length && bytes.every((byte, i) => byte === committed[i]), `${path} is what the scripts make`);
  }
});

for (const cue of cues) {
  test(`cue ${cue.id}: length agrees with core, plays through TK-16 at level, ${cue.loop === true ? "loops without a click" : "ends cleanly"}`, () => {
    const bytes = readFamily(cue.file);
    equal(midiTicks(bytes), cue.lengthTicks, "core AudioInfo length equals the manifest");
    const m = measureMidi(bytes, cue.loop === true);
    ok(m.leadSilence < 0.5, `starts at once (${m.leadSilence.toFixed(2)} s of silence)`);
    equal(m.clipped, 0, "no clipped samples");
    ok(m.peakDb <= -3, `peak ${m.peakDb.toFixed(1)} dBFS leaves headroom`);
    ok(m.loudestWindowDb >= -26 && m.loudestWindowDb <= -18, `busiest 400 ms sits at ${m.loudestWindowDb.toFixed(1)} dBFS RMS (-26 to -18)`);
    ok(Math.abs(m.dcOffset) < 0.002, "no DC offset");
    ok(m.tailPeakDb <= -50, `the last 0.5 ms is ${m.tailPeakDb.toFixed(0)} dBFS, so the end and the loop wrap carry no click`);
    if (cue.loop === true) {
      ok(m.secondPassRepeats, "the restarted pass has the first pass's loudness shape");
      ok(m.seamStep <= Math.max(0.002, m.precedingMaxStep), "the step across the wrap is no larger than the music's own steps");
    }
  });
}

for (const effect of effects) {
  test(`effect ${effect.id}: length agrees with core, peaks as recorded, starts and ends without a click`, () => {
    const bytes = readFamily(effect.file);
    equal(wavTicks(bytes), effect.lengthTicks, "core AudioInfo length equals the manifest");
    const m = measureWav(bytes);
    equal(m.clipped, 0, "no clipped samples");
    ok(Math.abs(m.peakDb - (effect.peakDbfs ?? 0)) < 1, `peak ${m.peakDb.toFixed(1)} dBFS against ${effect.peakDbfs} (resampling to 48 kHz moves it a fraction of a dB)`);
    ok(m.leadSilence < 0.01, "starts within 10 ms");
    ok(m.tailPeakDb <= -45, `ends at ${m.tailPeakDb.toFixed(0)} dBFS`);
    ok(m.seconds <= 1.6, "short enough to be an effect");
  });
}

test("the title layout names real files inside the 640x480 view, and the scroller has text to scroll", () => {
  const layout = JSON.parse(readFileSync(join(FAMILY_ROOT, "Misc", "title", "title-elements.json"), "utf8")) as {
    view: { width: number; height: number };
    layers: { file: string; x: number; y: number; w: number; h: number; tiles?: string }[];
    glints: { sheet: string; frameSize: number; frames: number; anchors: { x: number; y: number }[] };
    music: { file: string };
    scroller: { file: string };
  };
  const dimensions = new Map(manifest.assets.filter((a) => a.kind === "title-image").map((a) => [a.file, a]));
  for (const layer of layout.layers) {
    const image = dimensions.get(layer.file);
    ok(image !== undefined, `${layer.file} is a manifest asset`);
    equal(layer.w, image.width, `${layer.file} width`);
    equal(layer.h, image.height, `${layer.file} height`);
    if (layer.tiles === undefined) ok(layer.x >= 0 && layer.y >= 0 && layer.x + layer.w <= layout.view.width && layer.y + layer.h <= layout.view.height, `${layer.file} fits the view`);
  }
  const sheet = dimensions.get(layout.glints.sheet);
  equal(sheet?.width, layout.glints.frameSize * layout.glints.frames, "glint sheet holds every frame");
  equal(sheet?.height, layout.glints.frameSize);
  for (const anchor of layout.glints.anchors) ok(anchor.x >= 0 && anchor.x < layout.view.width && anchor.y >= 0 && anchor.y < layout.view.height, "glint anchor is in view");
  ok(manifest.assets.some((a) => a.file === layout.music.file), "the title music is a manifest asset");
  // The shipped boasts are plain ASCII; a creator's edits are not read here.
  const lines = String.fromCharCode(...readFamily(layout.scroller.file)).split("\n").filter((line: string) => line !== "");
  ok(lines.length >= 5, "several messages");
  for (const line of lines) ok(line.length <= 100, `message fits one line: ${line}`);
});
