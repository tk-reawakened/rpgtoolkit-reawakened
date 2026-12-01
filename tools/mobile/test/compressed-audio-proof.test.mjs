import { readFileSync } from "node:fs";
import assert from "node:assert/strict";
import test from "node:test";
import { createHash } from "node:crypto";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import {
  addCompressedAudioProofAssets,
  COMPRESSED_AUDIO_CUE_START_LATENCY_MARGIN_SECONDS,
  COMPRESSED_AUDIO_EXPECTED_LENGTH_TICKS,
  COMPRESSED_AUDIO_FIXTURES,
  COMPRESSED_AUDIO_LOOP_SECONDS,
  COMPRESSED_AUDIO_REQUIRED_REPEAT_COUNT,
  INVALID_AUDIO_ASSET,
  INVALID_AUDIO_BYTES,
} from "../compressed-audio-proof-package.mjs";
import { validateCompressedAudioFixtureManifest, validateCompressedAudioProof } from "../compressed-audio-proof.mjs";

const repositoryRoot = resolve(dirname(fileURLToPath(import.meta.url)), "../../..");

const sha = (digit) => digit.repeat(64);
const compressedAudio = {
  fixtures: COMPRESSED_AUDIO_FIXTURES.map(({ format, file }, index) => ({
    format,
    asset: `Media/${file}`,
    sha256: sha(String(index + 1)),
    size: index + 100,
    expectedLengthTicks: COMPRESSED_AUDIO_EXPECTED_LENGTH_TICKS,
  })),
  invalid: { asset: INVALID_AUDIO_ASSET, sha256: sha("f"), size: INVALID_AUDIO_BYTES.length },
  scriptPath: "Prg/mobile-compressed-audio-proof.prg",
  sequence: {
    fixtureCount: COMPRESSED_AUDIO_FIXTURES.length,
    expectedLengthTicks: COMPRESSED_AUDIO_EXPECTED_LENGTH_TICKS,
    requiredRepeatCount: COMPRESSED_AUDIO_REQUIRED_REPEAT_COUNT,
    cueStartLatencyMarginSeconds: COMPRESSED_AUDIO_CUE_START_LATENCY_MARGIN_SECONDS,
    perFixtureSeconds: COMPRESSED_AUDIO_LOOP_SECONDS,
  },
};

function observedProof() {
  const records = [];
  const loopCaptures = [];
  const periodFrames = 24_000;
  for (const [index, fixture] of compressedAudio.fixtures.entries()) {
    const voice = index + 1;
    records.push({ direction: "out", kind: "prepared", asset: fixture.asset.toLowerCase(), voice,
      lengthTicks: COMPRESSED_AUDIO_EXPECTED_LENGTH_TICKS, periodFrames, outputRateHz: 48_000, sampleRate: 48_000, track: "music" });
    records.push({ direction: "out", kind: "play", asset: fixture.asset.toLowerCase(), voice,
      cue: voice, loop: true, positionTicks: 27, currentFrame: 100, track: "music" });
    loopCaptures.push({ asset: fixture.asset.toLowerCase(), voice, track: "music", loop: true,
      lengthTicks: COMPRESSED_AUDIO_EXPECTED_LENGTH_TICKS,
      sampleRate: 48_000, outputRateHz: 48_000, periodFrames, targetFrames: 96_000, capturedFrames: 96_000,
      startFrame: 100, firstOutputFrame: 100, stopFrame: 100_200, complete: true, outputPeak: 0.25, repeatMaxError: 0 });
  }
  return {
    compressedAudio,
    packageSha256: sha("a"),
    apkSha256: sha("b"),
    platform: "Android 16 API 36 x86_64",
    deviceModel: "Pixel 2",
    webView: { package: "com.google.android.webview", version: "140.0.7339.0" },
    records,
    loopCaptures,
    invalidAudioWarning: "audio: format.unsupported: invalid Ogg stream",
  };
}

test("compressed-audio mobile proof validates all actual-format identities and four output periods", () => {
  const proof = validateCompressedAudioProof(observedProof());
  assert.equal(proof.status, "observed");
  assert.equal(proof.platform, "Android 16 API 36 x86_64");
  assert.equal(proof.fixtures.length, 7);
  assert.deepEqual(proof.fixtures.map(({ format }) => format), COMPRESSED_AUDIO_FIXTURES.map(({ format }) => format));
  assert.equal(proof.fixtures[0].startPositionTicks, 27);
  assert.equal(proof.fixtures[0].observedLoopSeconds, 0.5);
  assert.equal(proof.unsupportedControl.prepared, false);
  assert.equal(proof.unsupportedControl.played, false);
  assert.ok(proof.capture.includes("not Android speaker/acoustic evidence"));
});

test("mobile proof package records the exact authored fixture bytes and bounded script", () => {
  const files = new Map();
  const metadata = addCompressedAudioProofAssets(files, repositoryRoot);
  validateCompressedAudioFixtureManifest(metadata);
  for (const fixture of metadata.fixtures) {
    const bytes = files.get(fixture.asset);
    assert.ok(bytes instanceof Uint8Array);
    assert.equal(bytes.byteLength, fixture.size);
    assert.equal(createHash("sha256").update(bytes).digest("hex"), fixture.sha256);
  }
  assert.deepEqual(files.get(INVALID_AUDIO_ASSET), new Uint8Array(INVALID_AUDIO_BYTES));
  const script = new TextDecoder().decode(files.get(metadata.scriptPath));
  assert.equal((script.match(/mediaPlay\(/g) ?? []).length, COMPRESSED_AUDIO_FIXTURES.length + 1);
  assert.ok(script.includes("threadSleep(getThreadId(), 12)"));
  assert.ok(script.includes(`threadSleep(getThreadId(), ${COMPRESSED_AUDIO_LOOP_SECONDS})`));
  assert.ok(COMPRESSED_AUDIO_LOOP_SECONDS >= (COMPRESSED_AUDIO_EXPECTED_LENGTH_TICKS / 60)
    * COMPRESSED_AUDIO_REQUIRED_REPEAT_COUNT + COMPRESSED_AUDIO_CUE_START_LATENCY_MARGIN_SECONDS);
  assert.ok(script.includes("loop: true"));
  assert.ok(script.includes("Media/mobile-invalid-audio.ogg"));
});

test("compressed-audio fixture manifest rejects duplicate, missing, or tampered inputs", () => {
  const duplicate = structuredClone(compressedAudio);
  duplicate.fixtures.push(duplicate.fixtures[0]);
  assert.throws(() => validateCompressedAudioFixtureManifest(duplicate), /duplicate/);

  const missing = structuredClone(compressedAudio);
  missing.fixtures.pop();
  assert.throws(() => validateCompressedAudioFixtureManifest(missing), /incomplete/);

  const tampered = structuredClone(compressedAudio);
  tampered.fixtures[0].asset = "Media/other.ogg";
  assert.throws(() => validateCompressedAudioFixtureManifest(tampered), /asset mismatch/);
});

test("compressed-audio mobile proof rejects non-header-derived durations and incomplete loops", () => {
  const wrongDuration = observedProof();
  wrongDuration.records[0].lengthTicks = 31;
  assert.throws(() => validateCompressedAudioProof(wrongDuration), /header\/ready length mismatch/);

  const shortLoop = observedProof();
  shortLoop.loopCaptures[0].capturedFrames -= 128;
  assert.throws(() => validateCompressedAudioProof(shortLoop), /full-period loop window/);
});

test("compressed-audio proof preserves a late valid cue position and rejects invalid or misbound starts", () => {
  const latePreparedStart = observedProof();
  assert.equal(latePreparedStart.records[1].positionTicks, 27);
  assert.equal(validateCompressedAudioProof(latePreparedStart).fixtures[0].startPositionTicks, 27);

  const outOfRange = observedProof();
  outOfRange.records[1].positionTicks = COMPRESSED_AUDIO_EXPECTED_LENGTH_TICKS;
  assert.throws(() => validateCompressedAudioProof(outOfRange), /valid cue-time position/);

  const misboundCapture = observedProof();
  misboundCapture.loopCaptures[0].startFrame += 128;
  assert.throws(() => validateCompressedAudioProof(misboundCapture), /not bound to the prepared looping cue/);
});

test("compressed-audio mobile proof rejects silence, repeat drift, and missing unsupported control", () => {
  const silence = observedProof();
  silence.loopCaptures[0].outputPeak = 0;
  assert.throws(() => validateCompressedAudioProof(silence), /silent/);

  const drift = observedProof();
  drift.loopCaptures[0].repeatMaxError = 0.001;
  assert.throws(() => validateCompressedAudioProof(drift), /did not repeat/);

  const missingControl = observedProof();
  missingControl.invalidAudioWarning = "";
  assert.throws(() => validateCompressedAudioProof(missingControl), /did not surface/);
});

test("Apple/WebKit evidence remains explicitly unproven until operator runs are recorded", () => {
  const evidencePath = resolve(
    repositoryRoot,
    "_bmad-output/initiative-rpgtoolkit-reawakened/epic-runtime-audio-formats/discovery/mobile-webkit-compressed-audio-evidence.md",
  );
  const evidence = readFileSync(evidencePath, "utf8");
  for (const host of [
    "Safari on macOS 15.4 or later",
    "Safari on iOS/iPadOS 18.4 or later",
    "Safari/WebKit older than macOS 15.4 / iOS 18.4",
  ]) {
    const row = evidence.split("\n").find((line) => line.startsWith(`| ${host} |`));
    assert.ok(row, `missing platform evidence row: ${host}`);
    assert.ok(row.includes("| Unproven — operator run required |"), `unexpected result for ${host}`);
  }
});
