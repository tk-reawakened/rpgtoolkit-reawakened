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
  COMPRESSED_AUDIO_START_KEY,
  INVALID_AUDIO_ASSET,
  INVALID_AUDIO_BYTES,
} from "../compressed-audio-proof-package.mjs";
import {
  advanceScriptTick, applyInputEvent, CATALOGUE_STUBS_PLUGIN, CORE_PLUGIN, createGameState, createScriptServices, WORLD_PLUGIN,
  IR_VERSION, startProgram,
} from "@tk-reawakened/core";
import { validateCompressedAudioFixtureManifest, validateCompressedAudioProof } from "../compressed-audio-proof.mjs";

import { instrumentDistHostAudioSinkSource, instrumentDistHostAudioSource, instrumentHostAudioSinkSource, instrumentHostAudioSource } from "../host-audio-proof-instrumentation.mjs";
const repositoryRoot = resolve(dirname(fileURLToPath(import.meta.url)), "../../..");

test("proof-only mobile build instrumentation binds the decoder result to its sink load", () => {
  const sink = readFileSync(resolve(repositoryRoot, "packages/runner-web/src/audio-sink.ts"), "utf8");
  const decoder = readFileSync(resolve(repositoryRoot, "packages/runner-web/src/host-audio.ts"), "utf8");
  const instrumentedSink = instrumentHostAudioSinkSource(sink);
  const instrumentedDecoder = instrumentHostAudioSource(decoder);
  assert.match(instrumentedSink, /mobileAudioProof\?\.prepared\(context, message, result, mobileAudioProofRequestId\)/);
  assert.match(instrumentedSink, /__tkrMobileActiveHostAudioRequestId/);
  assert.match(instrumentedDecoder, /tagPrepared\(audio, prepared\)/);
  assert.doesNotMatch(sink, /__tkrMobileHostAudioProof/);
  assert.doesNotMatch(decoder, /__tkrMobileHostAudioProof/);
});

test("proof-only mobile instrumentation reaches the built runner-web decoder modules", () => {
  const sink = readFileSync(resolve(repositoryRoot, "packages/runner-web/dist/audio-sink.js"), "utf8");
  const decoder = readFileSync(resolve(repositoryRoot, "packages/runner-web/dist/host-audio.js"), "utf8");
  const instrumentedSink = instrumentDistHostAudioSinkSource(sink);
  const instrumentedDecoder = instrumentDistHostAudioSource(decoder);
  assert.match(instrumentedSink, /mobileAudioProof\?\.prepared\(context, message, result, mobileAudioProofRequestId\)/);
  assert.match(instrumentedSink, /__tkrMobileActiveHostAudioRequestId/);
  assert.match(instrumentedDecoder, /tagPrepared\(audio, prepared\)/);
  assert.doesNotMatch(sink, /__tkrMobileHostAudioProof/);
  assert.doesNotMatch(decoder, /__tkrMobileHostAudioProof/);
});

test("proof-only bundle instrumentation supports the package build's compiled sink call", () => {
  const compiledSink = `function sendHostLoad(context, adapter, message, onPrepared) {
    try {
    void adapter.decode(context, message.data, message.asset).then((result) => {
      if (result === null) return;
      onPrepared(message, result);
    }, failed);
    } catch (error) {
      failed(error);
    }
  }`;
  const instrumented = instrumentDistHostAudioSinkSource(compiledSink);
  assert.match(instrumented, /mobileAudioProof\?\.begin\(context, message\)/);
  assert.match(instrumented, /mobileProofRequestId = resultProofRequestId/);
  assert.match(instrumented, /mobileAudioProof\?\.prepared\(context, message, result, mobileAudioProofRequestId\)/);
});
 

const sha = (digit) => digit.repeat(64);
const compressedAudio = {
  fixtures: COMPRESSED_AUDIO_FIXTURES.map(({ format, file }, index) => ({
    format,
    asset: `Media/${file}`,
    sha256: sha(String(index + 1)),
    size: index + 100,
    decoderInputSha256: format === "mp3" ? sha("e") : sha(String(index + 1)),
    decoderInputSize: format === "mp3" ? 50 : index + 100,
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
    startKey: COMPRESSED_AUDIO_START_KEY,
  },
};

function observedProof() {
  const records = [];
  const hostAudioDecodeInputs = [];
  const loopCaptures = [];
  const periodFrames = 24_000;
  const nodeIdentity = "1:1";
  for (const [index, fixture] of compressedAudio.fixtures.entries()) {
    const voice = index + 1;
    const sequence = index * 4 + 1;
    hostAudioDecodeInputs.push({
      requestId: `request-${index}`, resultRequestId: `request-${index}`,
      nodeIdentity, contextId: 1, seq: sequence, asset: fixture.asset.toLowerCase(),
      voice, resultVoice: voice, resultAsset: fixture.asset.toLowerCase(),
      byteLength: fixture.decoderInputSize, sha256: fixture.decoderInputSha256,
    });
    records.push({ direction: "out", kind: "prepared", requestId: `request-${index}`,
      asset: fixture.asset.toLowerCase(), voice, seq: sequence + 1, nodeIdentity,
      lengthTicks: COMPRESSED_AUDIO_EXPECTED_LENGTH_TICKS, periodFrames, outputRateHz: 48_000, sampleRate: 48_000, track: "music" });
    records.push({ direction: "in", kind: "ready", asset: fixture.asset.toLowerCase(), voice, seq: sequence + 2, nodeIdentity,
      lengthTicks: COMPRESSED_AUDIO_EXPECTED_LENGTH_TICKS });
    records.push({ direction: "out", kind: "play", asset: fixture.asset.toLowerCase(), voice, seq: sequence + 3, nodeIdentity,
      cue: voice, loop: true, positionTicks: 27, currentFrame: 100, track: "music" });
    loopCaptures.push({ nodeIdentity, asset: fixture.asset.toLowerCase(), voice, track: "music", loop: true,
      lengthTicks: COMPRESSED_AUDIO_EXPECTED_LENGTH_TICKS,
      sampleRate: 48_000, outputRateHz: 48_000, periodFrames, targetFrames: 96_000, capturedFrames: 96_000,
      startFrame: 100, firstOutputFrame: 100, stopFrame: 100_200, frameSequenceValid: true, channelLayoutValid: true,
      soleContributor: true, complete: true, outputPeak: 0.25, repeatMaxError: 0, sourceGain: 1, sourceMaxError: 0 });
  }
  const invalidVoice = 99;
  const invalidStartFrame = 200_000;
  records.push({ direction: "out", kind: "load", asset: INVALID_AUDIO_ASSET.toLowerCase(), voice: invalidVoice, seq: 100,
    nodeIdentity, currentFrame: invalidStartFrame, track: "music", assetDataByteLength: compressedAudio.invalid.size,
    assetBytesSha256: compressedAudio.invalid.sha256 });
  records.push({ direction: "in", kind: "error", asset: INVALID_AUDIO_ASSET.toLowerCase(), voice: invalidVoice, seq: 101,
    nodeIdentity, code: "format.unsupported" });
  records.push({ direction: "out", kind: "stop", asset: INVALID_AUDIO_ASSET.toLowerCase(), voice: invalidVoice, seq: 102,
    nodeIdentity, currentFrame: invalidStartFrame + 24_000, track: "music" });
  const packagedAssetIntegrity = compressedAudio.fixtures.map((fixture) => ({
    format: fixture.format, asset: fixture.asset, size: fixture.size, sha256: fixture.sha256, formatIdentity: fixture.format,
  }));
  packagedAssetIntegrity.push({
    format: "invalid", asset: compressedAudio.invalid.asset, size: compressedAudio.invalid.size,
    sha256: compressedAudio.invalid.sha256, formatIdentity: "invalid",
  });
  return {
    compressedAudio,
    packageSha256: sha("a"),
    apkSha256: sha("b"),
    packagedAssetIntegrity,
    platform: "Android 16 API 36 x86_64",
    deviceModel: "Pixel 2",
    webView: { package: "com.google.android.webview", version: "140.0.7339.0" },
    records,
    hostAudioDecodeInputs,
    loopCaptures,
    invalidAudioSilenceCaptures: [{
      nodeIdentity, voice: invalidVoice, asset: INVALID_AUDIO_ASSET.toLowerCase(), track: "music",
      startFrame: invalidStartFrame, firstOutputFrame: invalidStartFrame, stopFrame: invalidStartFrame + 24_000,
      capturedFrames: 24_000, sampleRate: 48_000, frameSequenceValid: true, complete: true, outputPeak: 0, isolated: true,
    }],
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
  assert.doesNotMatch(script, /^threadSleep\(getThreadId\(\), 12\)/m, "the sequence no longer starts on a board-entry timer");
  const gateEnd = script.indexOf("}\n");
  assert.ok(gateEnd > 0 && gateEnd < script.indexOf("mediaStop(") && gateEnd < script.indexOf("mediaPlay(")
    && gateEnd < script.indexOf("threadSleep("), "nothing touches the music track or sleeps before the key gate");
  assert.ok(script.includes(`threadSleep(getThreadId(), ${COMPRESSED_AUDIO_LOOP_SECONDS})`));
  assert.ok(COMPRESSED_AUDIO_LOOP_SECONDS >= (COMPRESSED_AUDIO_EXPECTED_LENGTH_TICKS / 60)
    * COMPRESSED_AUDIO_REQUIRED_REPEAT_COUNT + COMPRESSED_AUDIO_CUE_START_LATENCY_MARGIN_SECONDS);
  assert.ok(script.includes("loop: true"));
  assert.ok(script.includes("Media/mobile-invalid-audio.ogg"));
});

test("the packaged compressed-audio sequence waits in the engine for the harness start key, not for time", () => {
  const files = new Map();
  const metadata = addCompressedAudioProofAssets(files, repositoryRoot);
  const script = new TextDecoder().decode(files.get(metadata.scriptPath));
  // Run the generated gate in the real script VM; the first music command is replaced by an observable marker.
  const gate = `${script.slice(0, script.indexOf("mediaStop("))}gatePassed = 1\nend()\n`;
  const state = createGameState({ seed: 0 });
  startProgram(state.vm, { kind: "inline", text: gate, ir: IR_VERSION });
  const services = createScriptServices(state,
    [{ definition: CORE_PLUGIN }, { definition: CATALOGUE_STUBS_PLUGIN }, { definition: WORLD_PLUGIN }]);
  for (let tick = 0; tick < 600; tick += 1) advanceScriptTick(state, services);
  // RPGCode globals are case-insensitive and stored lower-case.
  assert.equal(state.vm.globals.gatepassed, undefined, "ten seconds of ticks alone do not start the sequence");
  assert.equal(state.vm.threads[0]?.wait?.kind, "input.key", "the gate parks on a key wait instead of spinning");
  for (const [name, code] of [["ENTER", "Enter"], ["UP", "ArrowUp"], [" ", "Space"]]) {
    applyInputEvent(state.input, { kind: "key", name, code, char: null, down: true });
    advanceScriptTick(state, services);
    advanceScriptTick(state, services);
  }
  assert.equal(state.vm.globals.gatepassed, undefined, "title-entry, movement and confirm keys do not start the sequence");
  applyInputEvent(state.input, { kind: "key", name: COMPRESSED_AUDIO_START_KEY, code: `Key${COMPRESSED_AUDIO_START_KEY}`,
    char: COMPRESSED_AUDIO_START_KEY.toLowerCase(), down: true });
  advanceScriptTick(state, services);
  advanceScriptTick(state, services);
  assert.equal(state.vm.globals.gatepassed, 1);

  const timed = structuredClone(compressedAudio);
  timed.sequence.initialDelaySeconds = 12;
  assert.throws(() => validateCompressedAudioFixtureManifest(timed), /key gate/);
  const ungated = structuredClone(compressedAudio);
  delete ungated.sequence.startKey;
  assert.throws(() => validateCompressedAudioFixtureManifest(ungated), /key gate/);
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
  wrongDuration.records.find((record) => record.kind === "prepared").lengthTicks = 31;
  assert.throws(() => validateCompressedAudioProof(wrongDuration), /prepared\/actual-ready length mismatch/);

  const shortLoop = observedProof();
  shortLoop.loopCaptures[0].capturedFrames -= 128;
  assert.throws(() => validateCompressedAudioProof(shortLoop), /bounded full-period loop/);
});

test("compressed-audio proof preserves a late valid cue position and rejects invalid or misbound starts", () => {
  const latePreparedStart = observedProof();
  assert.equal(latePreparedStart.records.find((record) => record.kind === "play").positionTicks, 27);
  assert.equal(validateCompressedAudioProof(latePreparedStart).fixtures[0].startPositionTicks, 27);

  const outOfRange = observedProof();
  outOfRange.records.find((record) => record.kind === "play").positionTicks = COMPRESSED_AUDIO_EXPECTED_LENGTH_TICKS;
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

test("compressed-audio proof rejects wrong-source periodic output, node/frame gaps, and missing actual readiness", () => {
  const wrongSource = observedProof();
  wrongSource.loopCaptures[0].sourceMaxError = 0.25;
  assert.equal(wrongSource.loopCaptures[0].repeatMaxError, 0);
  assert.throws(() => validateCompressedAudioProof(wrongSource), /does not match the selected prepared PCM/);

  const wrongInputBytes = observedProof();
  wrongInputBytes.hostAudioDecodeInputs[0].sha256 = sha("f");
  assert.throws(() => validateCompressedAudioProof(wrongInputBytes), /exactly one observed input/);

  const wrongInputNode = observedProof();
  wrongInputNode.hostAudioDecodeInputs[0].nodeIdentity = "another-node";
  assert.throws(() => validateCompressedAudioProof(wrongInputNode), /decoder input\/result are not bound/);

  const missingInput = observedProof();
  missingInput.hostAudioDecodeInputs.splice(0, 1);
  assert.throws(() => validateCompressedAudioProof(missingInput), /host decoder input evidence is incomplete/);

  const mixedVoice = observedProof();
  mixedVoice.loopCaptures[0].soleContributor = false;
  assert.throws(() => validateCompressedAudioProof(mixedVoice), /sole prepared voice/);

  const nodeMixup = observedProof();
  nodeMixup.loopCaptures[0].nodeIdentity = "another-node";
  assert.throws(() => validateCompressedAudioProof(nodeMixup), /decoder input\/result are not bound/);

  const frameGap = observedProof();
  frameGap.loopCaptures[0].frameSequenceValid = false;
  assert.throws(() => validateCompressedAudioProof(frameGap), /frame gap/);

  const missingReady = observedProof();
  missingReady.records.splice(missingReady.records.findIndex((record) => record.kind === "ready"), 1);
  assert.throws(() => validateCompressedAudioProof(missingReady), /actual worklet ready event/);

  const wrongReadyNode = observedProof();
  wrongReadyNode.records.find((record) => record.kind === "ready").nodeIdentity = "unselected-node";
  assert.throws(() => validateCompressedAudioProof(wrongReadyNode), /decoder input\/result are not bound/);

  const wrongReadyLength = observedProof();
  wrongReadyLength.records.find((record) => record.kind === "ready").lengthTicks = 31;
  assert.throws(() => validateCompressedAudioProof(wrongReadyLength), /prepared\/actual-ready length mismatch/);
});

test("MP3 decoder identity is the demuxed audio span, distinct from the packaged file identity", () => {
  const files = new Map();
  const metadata = addCompressedAudioProofAssets(files, repositoryRoot);
  const mp3Metadata = metadata.fixtures.find((fixture) => fixture.format === "mp3");
  const mp3Bytes = files.get(mp3Metadata.asset);
  const decoderSpan = mp3Bytes.subarray(237, 2973);
  assert.equal(mp3Metadata.size, mp3Bytes.byteLength);
  assert.equal(mp3Metadata.sha256, createHash("sha256").update(mp3Bytes).digest("hex"));
  assert.equal(mp3Metadata.decoderInputSize, 2_736);
  assert.equal(mp3Metadata.decoderInputSha256, "a69ceb76bd04332eecbcf60fe9e67364b5d391caba0cd34d3ac3e2bf8b0085ff");
  assert.equal(mp3Metadata.decoderInputSha256, createHash("sha256").update(decoderSpan).digest("hex"));
  assert.notEqual(mp3Metadata.decoderInputSha256, mp3Metadata.sha256);
});

test("compressed-audio proof rejects swapped or misidentified decoder results", () => {
  const wrongResult = observedProof();
  wrongResult.hostAudioDecodeInputs[0].resultRequestId = "another-request";
  assert.throws(() => validateCompressedAudioProof(wrongResult), /decoder input\/result are not bound/);

  const swappedResult = observedProof();
  const first = swappedResult.hostAudioDecodeInputs[0];
  const second = swappedResult.hostAudioDecodeInputs[1];
  [first.resultRequestId, second.resultRequestId] = [second.resultRequestId, first.resultRequestId];
  [first.resultVoice, second.resultVoice] = [second.resultVoice, first.resultVoice];
  [first.resultAsset, second.resultAsset] = [second.resultAsset, first.resultAsset];
  assert.throws(() => validateCompressedAudioProof(swappedResult), /decoder input\/result are not bound/);

  const resultForWrongVoice = observedProof();
  resultForWrongVoice.hostAudioDecodeInputs[0].resultVoice = resultForWrongVoice.hostAudioDecodeInputs[1].voice;
  assert.throws(() => validateCompressedAudioProof(resultForWrongVoice), /decoder input\/result are not bound/);
  const wrongWorkletRequest = observedProof();
  wrongWorkletRequest.records.find((record) => record.kind === "prepared").requestId = "other-context-request";
  assert.throws(() => validateCompressedAudioProof(wrongWorkletRequest), /decoder input\/result are not bound/);

  const wrongContext = observedProof();
  wrongContext.hostAudioDecodeInputs[0].contextId = 2;
  assert.throws(() => validateCompressedAudioProof(wrongContext), /decoder input\/result are not bound/);
});


test("compressed-audio proof requires same-voice invalid rejection, measured silence, and APK asset bytes", () => {
  const missingError = observedProof();
  missingError.records.splice(missingError.records.findIndex((record) => record.kind === "error"), 1);
  assert.throws(() => validateCompressedAudioProof(missingError), /same-node\/voice unsupported load-to-error sequence/);

  const missingSilence = observedProof();
  missingSilence.invalidAudioSilenceCaptures = [];
  assert.throws(() => validateCompressedAudioProof(missingSilence), /exactly one isolated silence capture/);

  const nonSilent = observedProof();
  nonSilent.invalidAudioSilenceCaptures[0].outputPeak = 0.01;
  assert.throws(() => validateCompressedAudioProof(nonSilent), /measured-silence interval/);

  const truncatedSilence = observedProof();
  truncatedSilence.invalidAudioSilenceCaptures[0].capturedFrames -= 128;
  assert.throws(() => validateCompressedAudioProof(truncatedSilence), /complete isolated, continuous/);

  const wrongInvalidBytes = observedProof();
  wrongInvalidBytes.records.find((record) => record.kind === "load" && record.asset === INVALID_AUDIO_ASSET.toLowerCase())
    .assetBytesSha256 = sha("e");
  assert.throws(() => validateCompressedAudioProof(wrongInvalidBytes), /expected decoder bytes/);

  const alteredAsset = observedProof();
  alteredAsset.packagedAssetIntegrity[0].sha256 = sha("f");
  assert.throws(() => validateCompressedAudioProof(alteredAsset), /packaged APK do not match/);

  const alteredFormat = observedProof();
  alteredFormat.packagedAssetIntegrity[0].formatIdentity = "ogg-vorbis";
  assert.throws(() => validateCompressedAudioProof(alteredFormat), /packaged APK do not match/);
});

test("Apple/WebKit evidence remains explicitly unproven until operator runs are recorded", () => {
  const evidencePath = resolve(
    repositoryRoot,
    "_bmad-output/initiative-rpgtoolkit-reawakened/epic-runtime-audio-formats/discovery/mobile-webkit-compressed-audio-evidence.md",
  );
  const evidence = readFileSync(evidencePath, "utf8");
  for (const host of [
    "Capacitor iOS, iOS/iPadOS 18.4+",
    "Safari on macOS 15.4+",
    "Capacitor iOS below 18.4",
    "Safari on macOS below 15.4",
  ]) {
    const row = evidence.split("\n").find((line) => line.startsWith(`| ${host} |`));
    assert.ok(row, `missing platform evidence row: ${host}`);
    assert.ok(row.includes("Unproven"), `unexpected result for ${host}`);
  }
  for (const host of [
    "Safari on iOS/iPadOS 18.4+",
    "Safari on iOS/iPadOS below 18.4",
  ]) {
    const row = evidence.split("\n").find((line) => line.startsWith(`| ${host} |`));
    assert.ok(row?.includes("Supplemental only"), `missing supplemental-host scope: ${host}`);
    assert.ok(row.includes("optional, not a #3673 closure requirement"), `iOS Safari became a closure requirement: ${host}`);
    assert.ok(row.includes("Unproven"), `optional host result was overstated: ${host}`);
  }
});
