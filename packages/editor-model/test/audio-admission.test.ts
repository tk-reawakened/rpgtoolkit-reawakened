// Audio admission (docs/spec/engine/audio-media.md#audio-admission, story 14.12): the author's bytes and logical name
// survive import for Opus, Vorbis, MP3, FLAC and 24/32-bit or float WAV; a file the game cannot play is reported and
// writes nothing; an MP3 carries the loop note.
import { deepEqual, equal, ok, throws } from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { decodeAudioPlaybackInfo } from "@tk-reawakened/core";
import { createMemoryPlatformServices } from "@tk-reawakened/platform-services/testing";
import { admitAudioFiles, classifyAudioAdmission, listCandidates, MP3_LOOP_BEST_EFFORT, type AudioAdmissionOutcome, type AudioAdmissionReport } from "../src/index.ts";
import type { FileSystemService } from "@tk-reawakened/platform-services";

const ROOT = { projectFolder: "" };
const fixture = (name: string): Uint8Array => new Uint8Array(readFileSync(new URL(`./fixtures/audio/${name}`, import.meta.url)));
const sha256 = (bytes: Uint8Array): string => createHash("sha256").update(bytes).digest("hex");

async function readStored(fs: Pick<FileSystemService, "read">, path: string): Promise<Uint8Array> {
  const read = await fs.read(path);
  ok(read.ok, `expected ${path} to exist`);
  return read.value;
}

/** The batch's report, or a failure that would mean the host could not read or write a file. */
function reportOf(outcome: AudioAdmissionOutcome): AudioAdmissionReport {
  if (!outcome.ok) throw new Error(outcome.message);
  return outcome.report;
}

/** The byte-identity proof: the stored file is the source file, name for name and byte for byte. */
function assertStoredIdentical(stored: Uint8Array, source: Uint8Array): void {
  equal(stored.length, source.length);
  equal(sha256(stored), sha256(source));
  deepEqual(stored, source);
}

const ADMITTED = [
  { name: "tiny.opus", format: "audio.opus", sampleRateHz: 48000, channels: 1 },
  { name: "tiny.ogg", format: "audio.vorbis", sampleRateHz: 48000, channels: 2 },
  { name: "tiny.mp3", format: "audio.mp3", sampleRateHz: 44100, channels: 1 },
  { name: "tiny.flac", format: "audio.flac", sampleRateHz: 48000, channels: 1 },
  { name: "tiny-24.wav", format: "audio.wav", sampleRateHz: 48000, channels: 1 },
  { name: "tiny-float.wav", format: "audio.wav", sampleRateHz: 48000, channels: 1 },
] as const;

test("each admitted format is stored byte-identically under its unchanged name and reads back as playback metadata", async () => {
  for (const row of ADMITTED) {
    const source = fixture(row.name);
    const host = createMemoryPlatformServices({ files: {} });
    const report = reportOf(await admitAudioFiles(host, ROOT, [{ name: row.name, bytes: source }]));
    equal(report.reported.length, 0);
    equal(report.admitted.length, 1);
    const admitted = report.admitted[0]!;
    equal(admitted.name, row.name, "the logical name is the author's");
    equal(admitted.path, `Media/${row.name}`);
    equal(admitted.format, row.format);
    equal(admitted.lengthTicks, 6, "0.1 s at 60 ticks is six ticks, from the headers");
    equal(admitted.sampleRateHz, row.sampleRateHz);
    equal(admitted.channels, row.channels);
    equal(admitted.copied, true);
    deepEqual(admitted.notes, row.name.endsWith(".mp3") ? [MP3_LOOP_BEST_EFFORT] : []);

    const stored = await readStored(host.fs, admitted.path);
    assertStoredIdentical(stored, source);

    // The runner's 32.3 source reads exactly these stored bytes, and core hands back metadata only (G3: no samples).
    const playback = decodeAudioPlaybackInfo(stored);
    ok(playback !== null && playback.ok);
    equal(playback.value.info.format, row.format);
    equal(playback.value.info.lengthTicks, 6);
    deepEqual(Object.keys(playback.value.info).sort(), ["bank", "channels", "format", "lengthTicks", "sampleRateHz"]);
  }
});

test("AAC in .m4a, Ogg FLAC and more than two channels are reported and write nothing", async () => {
  const cases = [
    { name: "tiny.m4a", detectedFormat: null, message: /ISO media container/ },
    { name: "tiny-oggflac.ogg", detectedFormat: null, message: /not Ogg Opus or Ogg Vorbis/ },
    { name: "surround.wav", detectedFormat: "audio.wav", message: /6 channels are not supported/ },
  ] as const;
  for (const row of cases) {
    const host = createMemoryPlatformServices({ files: {} });
    const report = reportOf(await admitAudioFiles(host, ROOT, [{ name: row.name, bytes: fixture(row.name) }]));
    equal(report.admitted.length, 0);
    equal(report.reported.length, 1);
    const finding = report.reported[0]!;
    equal(finding.code, "media.asset-format");
    equal(finding.detectedFormat, row.detectedFormat);
    ok(row.message.test(finding.message), finding.message);
    const listed = await host.fs.list("Media");
    equal(listed.ok, false);
    if (!listed.ok) equal(listed.error.code, "not-found");
  }
});

test("a truncated file is refused with the decoder's own reason and writes nothing", async () => {
  const host = createMemoryPlatformServices({ files: {} });
  const truncated = fixture("tiny.flac").subarray(0, 10);
  const report = reportOf(await admitAudioFiles(host, ROOT, [{ name: "broken.flac", bytes: truncated }]));
  equal(report.reported[0]?.code, "media.asset-format");
  equal(report.reported[0]?.detectedFormat, "audio.flac");
  equal((await host.fs.stat("Media/broken.flac")).ok, false);
});

test("bytes no decoder accepts are refused, and a refusal does not stop the rest of the batch", async () => {
  const host = createMemoryPlatformServices({ files: {} });
  const report = reportOf(await admitAudioFiles(host, ROOT, [
    { name: "song.opus", bytes: fixture("tiny.opus") },
    { name: "mystery.bin", bytes: new Uint8Array([1, 2, 3, 4]) },
    { name: "theme.flac", bytes: fixture("tiny.flac") },
  ]));
  deepEqual(report.admitted.map((entry) => entry.name), ["song.opus", "theme.flac"]);
  equal(report.reported.length, 1);
  equal(report.reported[0]!.name, "mystery.bin");
  equal(report.reported[0]!.detectedFormat, null);
  const listed = await host.fs.list("Media");
  ok(listed.ok);
  deepEqual(listed.value.map((entry) => entry.name).sort(), ["song.opus", "theme.flac"]);
});

test("an existing Media file with different bytes is reported and never overwritten", async () => {
  const kept = new Uint8Array([9, 9, 9]);
  const host = createMemoryPlatformServices({ files: { "Media/tiny.opus": kept } });
  const report = reportOf(await admitAudioFiles(host, ROOT, [{ name: "tiny.opus", bytes: fixture("tiny.opus") }]));
  equal(report.admitted.length, 0);
  equal(report.reported[0]?.code, "media.asset-conflict");
  deepEqual(await readStored(host.fs, "Media/tiny.opus"), kept);
});

test("a file already holding the same bytes is admitted without a write, keeping the stored spelling", async () => {
  const source = fixture("tiny.flac");
  const host = createMemoryPlatformServices({ files: { "Media/Theme.FLAC": source } });
  const report = reportOf(await admitAudioFiles(host, ROOT, [{ name: "theme.flac", bytes: source }]));
  equal(report.reported.length, 0);
  equal(report.admitted[0]?.path, "Media/Theme.FLAC");
  equal(report.admitted[0]?.copied, false);
  assertStoredIdentical(await readStored(host.fs, "Media/Theme.FLAC"), source);
});

test("an import sub-folder keeps its relative path and each file keeps its name", async () => {
  const host = createMemoryPlatformServices({ files: {} });
  const report = reportOf(await admitAudioFiles(host, ROOT, [{ name: "boss.opus", bytes: fixture("tiny.opus") }], "Music\\Battle"));
  equal(report.admitted[0]?.path, "Media/Music/Battle/boss.opus");
  assertStoredIdentical(await readStored(host.fs, "Media/Music/Battle/boss.opus"), fixture("tiny.opus"));
});

test("classification reads a header, not samples: every admitted file reports metadata that needs no decode", () => {
  const decision = classifyAudioAdmission(fixture("tiny-24.wav"));
  if (decision.kind !== "admitted") throw new Error(decision.message);
  equal(decision.info.format, "audio.wav");
  deepEqual(Object.keys(decision.info).sort(), ["bank", "channels", "format", "lengthTicks", "sampleRateHz"]);
});

test("the asset picker offers a compressed audio file kept under an unlisted extension, judged by 64 header bytes", async () => {
  const host = createMemoryPlatformServices({ files: { "Media/score.bin": fixture("tiny.opus"), "Media/readme.txt": new Uint8Array([65]) } });
  const listed = await listCandidates(host.fs, ROOT, "media", [".wav"], "audio");
  deepEqual(listed.candidates.map((candidate) => candidate.reference), ["score.bin"]);
});

// Negative control: the assertion above is only worth something if a write that alters the bytes fails it. A host
// wrapper that re-encodes on write (here: replacing the first byte) makes the same proof throw.
test("negative control: a write path that re-encodes the file fails the byte-identity proof", async () => {
  const host = createMemoryPlatformServices({ files: {} });
  const source = fixture("tiny.opus");
  const transcoding = {
    fs: {
      list: (path: string) => host.fs.list(path),
      read: (path: string) => host.fs.read(path),
      write: (path: string, bytes: Uint8Array) => host.fs.write(path, new Uint8Array([0x00, ...bytes.subarray(1)])),
    },
  };
  reportOf(await admitAudioFiles(transcoding, ROOT, [{ name: "tiny.opus", bytes: source }]));
  const stored = await readStored(host.fs, "Media/tiny.opus");
  equal(stored.length, source.length);
  throws(() => assertStoredIdentical(stored, source));
});
