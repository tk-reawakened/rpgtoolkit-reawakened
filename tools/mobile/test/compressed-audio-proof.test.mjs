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
  INVALID_AUDIO_SHA256,
  INVALID_AUDIO_SIZE,
} from "../compressed-audio-proof-package.mjs";
import {
  advanceScriptTick, applyInputEvent, CATALOGUE_STUBS_PLUGIN, CORE_PLUGIN, createGameState, createScriptServices, WORLD_PLUGIN,
  IR_VERSION, startProgram,
} from "@tk-reawakened/core";
import { validateAppleCompressedAudioProof, validateCompressedAudioFixtureManifest, validateCompressedAudioProof } from "../compressed-audio-proof.mjs";

import { instrumentDistHostAudioSinkSource, instrumentDistHostAudioSource, instrumentHostAudioSinkSource, instrumentHostAudioSource }
  from "../host-audio-proof-instrumentation.mjs";
import { derivePlayerBundle } from "../player-bundle.mjs";
const repositoryRoot = resolve(dirname(fileURLToPath(import.meta.url)), "../../..");

test("proof-only mobile build instrumentation binds the decoder result to its sink load", () => {
  const sink = readFileSync(resolve(repositoryRoot, "packages/runner-web/src/audio-sink.ts"), "utf8");
  const decoder = readFileSync(resolve(repositoryRoot, "packages/runner-web/src/host-audio.ts"), "utf8");
  const instrumentedSink = instrumentHostAudioSinkSource(sink);
  const instrumentedDecoder = instrumentHostAudioSource(decoder);
  assert.match(instrumentedSink, /mobileAudioProof\?\.prepared\?\.\(context, message, result, mobileAudioProofRequestId\)/);
  assert.match(instrumentedSink, /__tkrMobileActiveHostAudioRequestId/);
  assert.match(instrumentedSink, /__tkrMobileAudioProofGraph = \{ context, node \}/);
  assert.match(instrumentedSink, /__tkrAppleAudioProofAttach\?\.\(context, node\)/);
  assert.match(instrumentedDecoder, /__tkrMobileHostAudioProof\?\.decoderInput\?\.\(decodeContext, input\.buffer\)/);
  assert.match(instrumentedDecoder, /tagPrepared\?\.\(audio, prepared, requestId\)/);
  assert.doesNotMatch(sink, /__tkrMobileHostAudioProof/);
  assert.doesNotMatch(decoder, /__tkrMobileHostAudioProof/);
});

test("the compiled mobile player includes proof hooks in its actual runner-web dist modules", async () => {
  const player = await derivePlayerBundle(repositoryRoot, { instrumented: true, target: "safari15" });
  const builtPlayer = player.toString("utf8");
  assert.ok(builtPlayer.includes("__tkrAppleAudioProofAttach"));
  assert.match(builtPlayer, /__tkrMobileAudioProofGraph = \{ context, node: node\d+ \}/);
  assert.ok(builtPlayer.includes("resultProofRequestId") && builtPlayer.includes("mobileAudioProof?.prepared?.(context, message"));
  assert.ok(builtPlayer.includes("tagPrepared?.(audio, prepared, requestId)"));
  assert.ok(builtPlayer.includes("resultProofRequestId") && builtPlayer.includes("mobileAudioProof?.prepared?.(context, message"));
});

test("proof-only bundle instrumentation supports the package build's compiled sink call", () => {
  const compiledSink = `function sendHostLoad(context, adapter, message, onPrepared) {
    const sink = { notifyWorkletFailure() {} };
    const node = { port: {} };
    try {
      void adapter.decode(context, message.data, message.asset).then((result) => {
        if (result === null) return;
        onPrepared(message, result);
      }, failed);
            node.port.onmessage = (event) => {
        sink.notifyWorkletFailure(message.voice, code, error instanceof Error ? error.message : String(error));
            };
    } catch (error) {
      failed(error);
    }
  }`;
  const instrumented = instrumentDistHostAudioSinkSource(compiledSink);
  assert.match(instrumented, /mobileAudioProof\?\.begin\?\.\(context, message\)/);
  assert.match(instrumented, /mobileProofRequestId = resultProofRequestId/);
  assert.match(instrumented, /mobileAudioProof\?\.prepared\?\.\(context, message, result, mobileAudioProofRequestId\)/);
});
 

const sha = (digit) => digit.repeat(64);
const compressedAudio = {
  fixtures: COMPRESSED_AUDIO_FIXTURES.map((fixture) => ({
    format: fixture.format,
    asset: `Media/${fixture.file}`,
    sha256: fixture.sha256,
    size: fixture.size,
    decoderInputSha256: fixture.decoderInputSha256,
    decoderInputSize: fixture.decoderInputSize,
    expectedLengthTicks: COMPRESSED_AUDIO_EXPECTED_LENGTH_TICKS,
  })),
  invalid: { asset: INVALID_AUDIO_ASSET, sha256: INVALID_AUDIO_SHA256, size: INVALID_AUDIO_SIZE },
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
      sampleRate: 48_000, outputRateHz: 48_000, channels: 1, periodFrames, targetFrames: 96_000, capturedFrames: 96_000,
      startFrame: 100, firstOutputFrame: 100, stopFrame: 100_200, frameSequenceValid: true, channelLayoutValid: true,
      soleContributor: true, complete: true, outputPeak: 0.25, repeatMaxError: 0, sourceGain: 1, sourceMaxError: 0,
      periodStatistics: Array.from({ length: 4 }, (_, period) => ({ period: period + 1, sampleCount: periodFrames, rms: 0.1 })),
      repeatComparisons: Array.from({ length: 3 }, (_, pair) => ({
        fromPeriod: pair + 1, toPeriod: pair + 2, sampleCount: periodFrames, rmsError: 0, maxError: 0,
      })) });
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
    packageSize: 654_785,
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
function appleOnly(proof) {
  const { apkSha256, platform, deviceModel, webView, ...appleProof } = proof;
  return appleProof;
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

test("Apple proof preserves strict PCM validation but fails closed on pre-capture or UA-only identity", () => {
  const proof = observedProof();
  const hostIdentity = {
    kind: "unverified-host",
    observedHostPlatform: "macos-safari",
    identityFailure: "Safari was only checked before capture; no capture-bound identity or independently observed WebKit engine version is available.",
    browserName: "Safari",
    browserVersion: "26.1",
    browserVersionSource: "same-host-osascript-safari-app-version",
    browserIdentity: {
      source: "osascript-frontmost-safari-current-tab",
      verified: false,
      preflightVerified: true,
      binding: "preflight-only-active-safari-page-runtime-nonce-challenge",
      pageRuntimeAuthenticated: false,
      preflightPageRuntimeAuthenticated: true,
      captureBoundToReport: false,
      authenticationScope: "Preflight only: Safari active-tab JavaScript nonce checked before capture; neither the player capture nor the final report is authenticated.",
      runToken: "a".repeat(64),
      frontmostBundleId: "com.apple.Safari",
      currentTabUrl: `http://127.0.0.1:4176/?run=${"a".repeat(64)}`,
      requestedPageUrl: `http://127.0.0.1:4176/?run=${"a".repeat(64)}`,
      safariVersion: "26.1",
    },
    capacitorPlatform: null,
    userAgent: "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 Version/26.1 Safari/605.1.15",
    osName: "macOS",
    osVersion: "15.4.1",
    osVersionSource: "same-host-sw_vers",
    webkitVersion: null,
    webkitVersionSource: "not-independently-observed",
    webkitUserAgentToken: "605.1.15",
    automationHints: [],
    webdriver: false,
    buildIdentity: {
      appId: "com.tkreawakened.player",
      appVersion: null,
      appBuild: null,
      capacitorCoreVersion: "8.5.3",
      capacitorAppVersion: "8.0.1",
      capacitorDeviceVersion: "8.0.1",
      capacitorIosVersion: "8.4.3",
      capacitorCliVersion: "8.6.2",
    },
    playerSha256: sha("c"),
    workletSha256: sha("d"),
  };
  assert.throws(() => validateAppleCompressedAudioProof({ ...proof, hostIdentity }), /Android proof fields cannot be relabeled/);
  const result = validateAppleCompressedAudioProof({ ...appleOnly(proof), hostIdentity });
  assert.equal(result.status, "observed");
  assert.equal(result.platform, "unverified-host");
  assert.equal(result.hostIdentity.browserVersion, "26.1");
  assert.equal(result.hostIdentity.webkitVersion, null);
  assert.equal(result.hostIdentity.webkitUserAgentToken, "605.1.15");
  assert.equal(result.fixtures.length, COMPRESSED_AUDIO_FIXTURES.length);
  assert.equal(result.acceptanceStatus, "fail");
  assert.equal(result.hostIdentityStatus, "unverified");
  assert.match(result.hostIdentityFailure, /no capture-bound identity/u);

  const preCaptureSafari = {
    ...hostIdentity,
    kind: "macos-safari-capture-bound",
    webkitVersion: "605.1.15",
    webkitVersionSource: "independent-runtime-engine-version",
    browserIdentity: {
      ...hostIdentity.browserIdentity,
      verified: true,
      captureBoundToReport: false,
      captureDigest: sha("e"),
      captureId: "capture-1",
    },
  };
  const rejectedPreCapture = validateAppleCompressedAudioProof({ ...appleOnly(proof), hostIdentity: preCaptureSafari });
  assert.equal(rejectedPreCapture.acceptanceStatus, "fail");
  assert.match(rejectedPreCapture.hostIdentityFailure, /diagnostic-only; no production capture-bound Safari/u);

  const iosResult = validateAppleCompressedAudioProof({
    ...appleOnly(proof),
    hostIdentity: {
      ...hostIdentity,
      kind: "unverified-host",
      observedHostPlatform: "capacitor-ios",
      identityFailure: "Capacitor DeviceInfo.webViewVersion is not an independently observed WKWebView engine build.",
      browserName: "WKWebView",
      browserVersion: null,
      browserVersionSource: "not-independently-observed",
      capacitorPlatform: "ios",
      userAgent: "Mozilla/5.0 (iPhone; CPU iPhone OS 18_4 like Mac OS X) AppleWebKit/605.1.15",
      osName: "iOS",
      osVersion: "18.4",
      osVersionSource: "capacitor-native-device",
      browserIdentity: undefined,
      webkitVersion: null,
      webkitVersionSource: "not-independently-observed",
      webkitUserAgentToken: "605.1.15",
      nativeIdentity: {
        source: "capacitor-native-plugins",
        deviceInfo: { platform: "ios", operatingSystem: "ios", osVersion: "18.4",
          webViewVersion: null, webViewVersionFromPlugin: "18.4", webViewVersionAcceptedAsEngineIdentity: false,
          model: "iPhone", isVirtual: false },
        appInfo: { id: "com.tkreawakened.player", name: "Player", version: "1.0", build: "1" },
      },
      buildIdentity: { ...hostIdentity.buildIdentity, appVersion: "1.0", appBuild: "1" },
    },
  });
  assert.equal(iosResult.platform, "unverified-host");
  assert.equal(iosResult.hostIdentity.osVersion, "18.4");
  assert.equal(iosResult.hostIdentity.webkitVersion, null);
  assert.equal(iosResult.acceptanceStatus, "fail");
  assert.equal(iosResult.hostIdentityStatus, "unverified");
  assert.match(iosResult.hostIdentityFailure, /not an independently observed WKWebView engine build/u);
  const purportedIOSPass = {
    ...iosResult.hostIdentity,
    kind: "capacitor-ios-engine-version-observed",
    identityFailure: undefined,
    webkitVersion: "605.1.15",
    webkitVersionSource: "independent-runtime-engine-version",
    nativeIdentity: { ...iosResult.hostIdentity.nativeIdentity, webkitVersion: "605.1.15" },
  };
  const rejectedIOSPass = validateAppleCompressedAudioProof({ ...appleOnly(proof), hostIdentity: purportedIOSPass });
  assert.equal(rejectedIOSPass.acceptanceStatus, "fail");
  assert.match(rejectedIOSPass.hostIdentityFailure, /diagnostic-only; no production capture-bound Safari/u);

  const automated = validateAppleCompressedAudioProof({
    ...appleOnly(proof),
    hostIdentity: { ...preCaptureSafari, automationHints: ["Playwright global present"] },
  });
  assert.equal(automated.acceptanceStatus, "fail");
  assert.match(automated.hostIdentityFailure, /diagnostic-only; no production capture-bound Safari/u);
  const spoofed = validateAppleCompressedAudioProof({
    ...appleOnly(proof),
    hostIdentity: { ...hostIdentity, browserIdentity: undefined },
  });
  assert.equal(spoofed.acceptanceStatus, "fail");
  assert.equal(spoofed.hostIdentityStatus, "unverified");
  assert.match(spoofed.hostIdentityFailure, /no capture-bound identity/u);
  const unsupported = validateAppleCompressedAudioProof({
    ...appleOnly(proof),
    hostIdentity: { kind: "playwright-webkit", userAgent: "Playwright", automationHints: [] },
  });
  assert.equal(unsupported.status, "observed");
  assert.equal(unsupported.acceptanceStatus, "fail");
  assert.equal(unsupported.hostIdentityStatus, "unverified");
  assert.equal(unsupported.fixtures.length, COMPRESSED_AUDIO_FIXTURES.length);
  const incomplete = { ...appleOnly(proof), loopCaptures: proof.loopCaptures.map((capture, index) =>
    index === 0 ? { ...capture, capturedFrames: capture.capturedFrames - 1 } : capture) };
  assert.throws(() => validateAppleCompressedAudioProof({ ...incomplete, hostIdentity }), /full-period loop/u);
});


test("older Safari host diagnostics preserve unsupported-format evidence but remain unaccepted", () => {
  const older = appleOnly(observedProof());
  const hostIdentity = {
    kind: "unverified-host",
    observedHostPlatform: "macos-safari",
    identityFailure: "Safari was only checked before capture; no capture-bound identity or independently observed WebKit engine version is available.",
    browserName: "Safari",
    browserVersion: "17.4",
    browserVersionSource: "same-host-osascript-safari-app-version",
    browserIdentity: {
      source: "osascript-frontmost-safari-current-tab",
      verified: false,
      preflightVerified: true,
      binding: "preflight-only-active-safari-page-runtime-nonce-challenge",
      pageRuntimeAuthenticated: false,
      preflightPageRuntimeAuthenticated: true,
      captureBoundToReport: false,
      authenticationScope: "Preflight only: Safari active-tab JavaScript nonce checked before capture; neither the player capture nor the final report is authenticated.",
      runToken: "b".repeat(64),
      frontmostBundleId: "com.apple.Safari",
      currentTabUrl: `http://127.0.0.1:4176/?run=${"b".repeat(64)}`,
      requestedPageUrl: `http://127.0.0.1:4176/?run=${"b".repeat(64)}`,
      safariVersion: "17.4",
    },
    capacitorPlatform: null,
    userAgent: "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 Version/17.4 Safari/605.1.15",
    osName: "macOS",
    osVersion: "14.4.1",
    osVersionSource: "same-host-sw_vers",
    webkitVersion: null,
    webkitVersionSource: "not-independently-observed",
    webkitUserAgentToken: "605.1.15",
    automationHints: [],
    webdriver: false,
    buildIdentity: {
      appId: "com.tkreawakened.player",
      appVersion: null,
      appBuild: null,
      capacitorCoreVersion: "8.5.3",
      capacitorAppVersion: "8.0.1",
      capacitorDeviceVersion: "8.0.1",
      capacitorIosVersion: "8.4.3",
      capacitorCliVersion: "8.6.2",
    },
    playerSha256: sha("c"),
    workletSha256: sha("d"),
  };
  older.unsupportedHostSilenceCaptures = [];
  for (const [index, fixture] of compressedAudio.fixtures.filter(({ format }) =>
    format === "ogg-opus" || format === "ogg-vorbis").entries()) {
    const asset = fixture.asset.toLowerCase();
    const input = older.hostAudioDecodeInputs.find((row) => row.asset === asset);
    assert.ok(input);
    input.resultRequestId = null;
    input.resultVoice = null;
    input.resultAsset = null;
    older.records = older.records.filter((row) => row.asset !== asset
      || !["prepared", "ready", "play"].includes(row.kind));
    older.loopCaptures = older.loopCaptures.filter((row) => row.asset !== asset);
    const startFrame = 300_000 + index * 20_000;
    const voice = input.voice;
    const nodeIdentity = input.nodeIdentity;
    older.records.push(
      { direction: "out", kind: "load", asset, voice, requestId: input.requestId, seq: 1_000 + index * 3, nodeIdentity,
        currentFrame: startFrame, track: "music", assetDataByteLength: fixture.size, assetBytesSha256: fixture.sha256 },
      { direction: "in", kind: "error", asset, voice, requestId: input.requestId,
        seq: 1_001 + index * 3, nodeIdentity, code: "format.unsupported" },
      { direction: "out", kind: "stop", asset, voice, seq: 1_002 + index * 3, nodeIdentity, currentFrame: startFrame + 12_000, track: "music" },
    );
    older.unsupportedHostSilenceCaptures.push({
      nodeIdentity, voice, asset, track: "music", startFrame, firstOutputFrame: startFrame,
      stopFrame: startFrame + 12_000, capturedFrames: 12_000, sampleRate: 48_000,
      frameSequenceValid: true, complete: true, isolated: true, outputPeak: 0,
    });
  }

  const observed = validateAppleCompressedAudioProof({ ...older, hostIdentity });
  assert.equal(observed.acceptanceStatus, "fail");
  assert.equal(observed.hostIdentityStatus, "unverified");
  assert.deepEqual(observed.fixtures.filter(({ format }) => format.startsWith("ogg-")).map(({ status, code }) => [status, code]),
    [["unsupported", "format.unsupported"], ["unsupported", "format.unsupported"]]);
  const oldOggRows = observed.fixtures.filter(({ format }) => format.startsWith("ogg-"));
  assert.ok(oldOggRows.every(({ requiredBySupportFloor, sampleRateHz }) => requiredBySupportFloor === true && sampleRateHz === 48_000));
  const oldPlayedNonOgg = observed.fixtures.find(({ format }) => format === "mp3");
  assert.equal(oldPlayedNonOgg.requiredBySupportFloor, false);
  assert.equal(oldPlayedNonOgg.sampleRateHz, 48_000);
  const mismatch = structuredClone(older);
  const mismatchedAsset = compressedAudio.fixtures.find(({ format }) => format === "ogg-opus").asset.toLowerCase();
  mismatch.records.find((record) => record.kind === "error" && record.asset === mismatchedAsset).requestId = "other-request";
  assert.throws(() => validateAppleCompressedAudioProof({ ...mismatch, hostIdentity }), /exact request/u);

  const otherFailure = structuredClone(older);
  const mp3 = compressedAudio.fixtures.find(({ format }) => format === "mp3");
  const mp3Asset = mp3.asset.toLowerCase();
  const mp3Input = otherFailure.hostAudioDecodeInputs.find((row) => row.asset === mp3Asset);
  assert.ok(mp3Input);
  mp3Input.resultRequestId = null;
  mp3Input.resultVoice = null;
  mp3Input.resultAsset = null;
  otherFailure.records = otherFailure.records.filter((row) => row.asset !== mp3Asset
    || !["prepared", "ready", "play"].includes(row.kind));
  otherFailure.loopCaptures = otherFailure.loopCaptures.filter((row) => row.asset !== mp3Asset);
  const mp3Start = 400_000;
  otherFailure.records.push(
    { direction: "out", kind: "load", asset: mp3Asset, voice: mp3Input.voice, requestId: mp3Input.requestId, seq: 2_000,
      nodeIdentity: mp3Input.nodeIdentity, currentFrame: mp3Start, track: "music",
      assetDataByteLength: mp3.size, assetBytesSha256: mp3.sha256 },
    { direction: "in", kind: "error", asset: mp3Asset, voice: mp3Input.voice, requestId: mp3Input.requestId,
      seq: 2_001, nodeIdentity: mp3Input.nodeIdentity, code: "decoder.failed" },
    { direction: "out", kind: "stop", asset: mp3Asset, voice: mp3Input.voice, seq: 2_002,
      nodeIdentity: mp3Input.nodeIdentity, currentFrame: mp3Start + 12_000, track: "music" },
  );
  otherFailure.unsupportedHostSilenceCaptures.push({
    nodeIdentity: mp3Input.nodeIdentity, voice: mp3Input.voice, asset: mp3Asset, track: "music",
    startFrame: mp3Start, firstOutputFrame: mp3Start, stopFrame: mp3Start + 12_000,
    capturedFrames: 12_000, sampleRate: 48_000, frameSequenceValid: true, complete: true, isolated: true, outputPeak: 0,
  });
  const otherFailureResult = validateAppleCompressedAudioProof({ ...otherFailure, hostIdentity });
  assert.equal(otherFailureResult.acceptanceStatus, "fail");
  assert.equal(otherFailureResult.hostIdentityStatus, "unverified");
  assert.deepEqual(
    otherFailureResult.fixtures.find(({ format }) => format === "mp3")?.status,
    "failed",
  );

  const nonSilent = structuredClone(older);
  nonSilent.unsupportedHostSilenceCaptures[0].outputPeak = 0.01;
  const nonSilentResult = validateAppleCompressedAudioProof({ ...nonSilent, hostIdentity });
  assert.equal(nonSilentResult.acceptanceStatus, "fail");
  assert.equal(nonSilentResult.fixtures.find(({ format }) => format === "ogg-opus").status, "failed");

  const oggPlayed = validateAppleCompressedAudioProof({ ...appleOnly(observedProof()), hostIdentity });
  assert.equal(oggPlayed.fixtures.filter(({ format }) => format.startsWith("ogg-")).every(({ status }) => status === "played"), true);
  assert.equal(oggPlayed.acceptanceStatus, "fail");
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
  const decoderInput = decoderSpan;
  assert.equal(mp3Metadata.size, mp3Bytes.byteLength);
  assert.equal(mp3Metadata.sha256, createHash("sha256").update(mp3Bytes).digest("hex"));
  assert.equal(mp3Metadata.decoderInputSize, 2_736);
  assert.equal(mp3Metadata.decoderInputSha256, "a69ceb76bd04332eecbcf60fe9e67364b5d391caba0cd34d3ac3e2bf8b0085ff");
  assert.equal(mp3Metadata.decoderInputSha256, createHash("sha256").update(decoderInput).digest("hex"));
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
