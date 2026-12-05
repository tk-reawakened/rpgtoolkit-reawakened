import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { test } from "node:test";

import { writeDistributionPackage, writeZipArchive } from "@tk-reawakened/core";
import { addCompressedAudioProofAssets, COMPRESSED_AUDIO_FIXTURES, INVALID_AUDIO_ASSET, INVALID_AUDIO_BYTES } from "../compressed-audio-proof-package.mjs";
import { observedCapacitorIosIdentity } from "../apple-host-audio-runtime-identity.mjs";

const repositoryRoot = resolve(dirname(fileURLToPath(import.meta.url)), "../../..");
const cliPath = join(repositoryRoot, "tools/mobile/review-apple-audio-attestation.mjs");
const hash = (bytes) => createHash("sha256").update(bytes).digest("hex");
const bytesIdentity = (bytes) => ({ sha256: hash(bytes), size: bytes.length });
function realTpkBytes(files, main) {
  const entries = [...files].map(([path, bytes]) => ({ path, bytes }));
  const result = writeDistributionPackage({
    files: entries,
    manifest: { schema: 1, main, index: entries.map(({ path }) => path) },
  });
  assert.equal(result.ok, true, result.ok ? "" : result.error.message);
  return result.value;
}

function fixtureOnlyTpkBytes() {
  const fixtureRoot = join(repositoryRoot, "tools/browser/fixtures/host-audio");
  const files = COMPRESSED_AUDIO_FIXTURES.map(({ file }) => ({
    path: `Media/${file}`,
    bytes: readFileSync(join(fixtureRoot, file)),
  }));
  files.push({ path: INVALID_AUDIO_ASSET, bytes: INVALID_AUDIO_BYTES });
  const result = writeZipArchive(files);
  assert.equal(result.ok, true, result.ok ? "" : result.error.message);
  return result.value;
}

function syntheticCapturedReport(packageMetadata, resources) {
  const nodeIdentity = "1:1";
  const periodFrames = 24_000;
  const records = [];
  const hostAudioDecodeInputs = [];
  const loopCaptures = [];
  const fixtures = packageMetadata.fixtures.map((fixture, index) => {
    const voice = index + 1;
    const sequence = index * 4 + 1;
    const requestId = `capture-request-${index}`;
    const asset = fixture.asset.toLowerCase();
    hostAudioDecodeInputs.push({
      requestId, resultRequestId: requestId, nodeIdentity, contextId: 1, seq: sequence,
      asset, voice, resultVoice: voice, resultAsset: asset,
      byteLength: fixture.decoderInputSize, sha256: fixture.decoderInputSha256,
    });
    records.push(
      { direction: "out", kind: "prepared", requestId, asset, voice, seq: sequence + 1, nodeIdentity,
        lengthTicks: 30, periodFrames, outputRateHz: 48_000, sampleRate: 48_000, track: "music" },
      { direction: "in", kind: "ready", asset, voice, seq: sequence + 2, nodeIdentity, lengthTicks: 30 },
      { direction: "out", kind: "play", asset, voice, seq: sequence + 3, nodeIdentity,
        cue: voice, loop: true, positionTicks: 27, currentFrame: index * 200_000, track: "music" },
    );
    const startFrame = index * 200_000;
    loopCaptures.push({
      nodeIdentity, asset, voice, track: "music", loop: true, lengthTicks: 30,
      sampleRate: 48_000, outputRateHz: 48_000, channels: 1, periodFrames,
      targetFrames: 96_000, capturedFrames: 96_000, startFrame, firstOutputFrame: startFrame,
      stopFrame: startFrame + 96_000, frameSequenceValid: true, channelLayoutValid: true,
      soleContributor: true, complete: true, outputPeak: 0.25, repeatMaxError: 0,
      sourceGain: 1, sourceMaxError: 0,
      periodStatistics: Array.from({ length: 4 }, (_, period) => ({ period: period + 1, sampleCount: periodFrames, rms: 0.1 })),
      repeatComparisons: Array.from({ length: 3 }, (_, pair) => ({
        fromPeriod: pair + 1, toPeriod: pair + 2, sampleCount: periodFrames, rmsError: 0, maxError: 0,
      })),
    });
    return {
      format: fixture.format, asset: fixture.asset, sha256: fixture.sha256, size: fixture.size,
      decoderInputSha256: fixture.decoderInputSha256, decoderInputSize: fixture.decoderInputSize,
      expectedLengthTicks: fixture.expectedLengthTicks,
    };
  });

  const invalid = packageMetadata.invalid;
  const invalidVoice = 99;
  const invalidStartFrame = fixtures.length * 200_000;
  records.push(
    { direction: "out", kind: "load", requestId: "invalid-request", asset: invalid.asset.toLowerCase(), voice: invalidVoice,
      seq: 100, nodeIdentity, currentFrame: invalidStartFrame, track: "music",
      assetDataByteLength: invalid.size, assetBytesSha256: invalid.sha256 },
    { direction: "in", kind: "error", requestId: "invalid-request", asset: invalid.asset.toLowerCase(), voice: invalidVoice,
      seq: 101, nodeIdentity, code: "format.unsupported" },
    { direction: "out", kind: "stop", asset: invalid.asset.toLowerCase(), voice: invalidVoice,
      seq: 102, nodeIdentity, currentFrame: invalidStartFrame + 24_000, track: "music" },
  );
  const packagedAssetIntegrity = [
    ...fixtures.map(({ format, asset, sha256, size }) => ({ format, asset, sha256, size, formatIdentity: format })),
    { format: "invalid", asset: invalid.asset, sha256: invalid.sha256, size: invalid.size, formatIdentity: "invalid" },
  ];
  const compressedAudio = {
    fixtures,
    invalid,
    scriptPath: packageMetadata.scriptPath,
    sequence: packageMetadata.sequence,
  };
  return {
    collectionStatus: "complete",
    compressedAudio,
    packageSha256: resources.package.sha256,
    packageSize: resources.package.size,
    packagedAssetIntegrity,
    workletAudioEvents: records,
    hostAudioDecodeInputs,
    loopCaptures,
    invalidAudioSilenceCaptures: [{
      nodeIdentity, voice: invalidVoice, asset: invalid.asset.toLowerCase(), track: "music",
      startFrame: invalidStartFrame, firstOutputFrame: invalidStartFrame, stopFrame: invalidStartFrame + 24_000,
      capturedFrames: 24_000, sampleRate: 48_000, frameSequenceValid: true, complete: true,
      outputPeak: 0, isolated: true,
    }],
    unsupportedHostSilenceCaptures: [],
    invalidAudioWarning: "audio: format.unsupported: synthetic invalid Ogg control",
    assetDeliveryStatus: "resource-observation-only",
    executableIdentityStatus: "unverified",
    resourceObservations: resources,
    package: { sha256: resources.package.sha256, size: resources.package.size },
    playerSha256: resources.player.sha256,
    workletSha256: resources.worklet.sha256,
    buildManifestProvenance: {
      playerOriginalSha256: resources.playerOriginalSha256,
      workletOriginalSha256: resources.workletOriginalSha256,
      workletPrefixBytes: resources.workletPrefixBytes,
    },
    hostIdentity: observedCapacitorIosIdentity(
      "Mozilla/5.0 (iPhone; CPU iPhone OS 18_4 like Mac OS X) AppleWebKit/605.1.15",
      [],
      { buildIdentity: { capacitorCoreVersion: "8.5.3", capacitorIosVersion: "8.4.3", capacitorCliVersion: "8.6.2" } },
    ),
  };
}

test("iOS attestation CLI reviews a native-shaped capture and retained build artifact", () => {
  const directory = mkdtempSync(join(tmpdir(), "apple-audio-attestation-cli-"));
  try {
    const assets = new Map();
    const packageMetadata = addCompressedAudioProofAssets(assets, repositoryRoot);
    const originalPlayerBytes = Buffer.from("synthetic original player bundle");
    const playerPrefix = Buffer.from("proof player instrumentation\n");
    const instrumentedPlayerBytes = Buffer.concat([playerPrefix, originalPlayerBytes]);
    const originalWorkletBytes = Buffer.from("synthetic original worklet module");
    const workletPrefix = Buffer.from("proof worklet instrumentation\n");
    const instrumentedWorkletBytes = Buffer.concat([workletPrefix, originalWorkletBytes]);
    const playerProvenance = {
      playerOriginalSha256: hash(originalPlayerBytes),
      playerInstrumentedSha256: hash(instrumentedPlayerBytes),
    };
    const workletProvenance = Buffer.from(JSON.stringify({
      prefixBytes: workletPrefix.length,
      unmodifiedSha256: hash(originalWorkletBytes),
      recoveredSha256: hash(originalWorkletBytes),
      instrumentedSha256: hash(instrumentedWorkletBytes),
      playerOriginalSha256: playerProvenance.playerOriginalSha256,
      playerInstrumentedSha256: playerProvenance.playerInstrumentedSha256,
    }));
    const packageBytes = realTpkBytes(assets, packageMetadata.scriptPath);
    const resources = {
      player: bytesIdentity(instrumentedPlayerBytes),
      worklet: bytesIdentity(instrumentedWorkletBytes),
      package: bytesIdentity(packageBytes),
      playerOriginalSha256: playerProvenance.playerOriginalSha256,
      workletOriginalSha256: hash(originalWorkletBytes),
      workletPrefixBytes: workletPrefix.length,
    };
    const report = syntheticCapturedReport(packageMetadata, resources);
    const reportPath = join(directory, "original-report.json");
    let reportBytes = Buffer.from(JSON.stringify(report));
    writeFileSync(reportPath, reportBytes);

    const bundleIdentifier = "org.example.tkreawakened";
    const version = "1.2.3";
    const buildNumber = "456";
    const appPrefix = "Payload/Example.app";
    const infoPlist = `<?xml version="1.0" encoding="UTF-8"?>\n<plist version="1.0"><dict>\n<key>CFBundleIdentifier</key><string>${bundleIdentifier}</string>\n<key>CFBundleShortVersionString</key><string>${version}</string>\n<key>CFBundleVersion</key><string>${buildNumber}</string>\n<key>CFBundleSupportedPlatforms</key><array><string>iPhoneOS</string></array>\n</dict></plist>`;
    const artifactRoot = join(directory, "artifact");
    const appRoot = join(artifactRoot, appPrefix);
    mkdirSync(join(appRoot, "public/apps/mobile"), { recursive: true });
    mkdirSync(join(appRoot, "public/public"), { recursive: true });
    writeFileSync(join(appRoot, "Info.plist"), infoPlist);
    writeFileSync(join(appRoot, "public/apps/mobile/player-mobile.original.js"), originalPlayerBytes);
    writeFileSync(join(appRoot, "public/apps/mobile/player-mobile.js"), instrumentedPlayerBytes);
    writeFileSync(join(appRoot, "public/apps/mobile/audio-worklet.js"), instrumentedWorkletBytes);
    writeFileSync(join(appRoot, "public/apps/mobile/audio-worklet.provenance.json"), workletProvenance);
    writeFileSync(join(appRoot, "public/public/demo.tpk"), packageBytes);
    const artifactPath = join(directory, "synthetic-captured-app.ipa");
    execFileSync("zip", ["-q", "-r", artifactPath, "Payload"], { cwd: artifactRoot });

    const attestation = {
      host: "capacitor-ios",
      operator: "Synthetic test operator",
      confirmed: true,
      reportSha256: hash(reportBytes),
      osVersion: "18.4",
      osBuild: "22E240",
      appVersion: version,
      appBuild: buildNumber,
      model: "Synthetic iPhone",
      target: "device",
      artifactPath,
      bundleIdentifier,
    };
    const attestationPath = join(directory, "operator-attestation.json");
    writeFileSync(attestationPath, JSON.stringify(attestation));

    const output = execFileSync(process.execPath, [cliPath, reportPath, attestationPath], { encoding: "utf8" });
    const review = JSON.parse(output);
    assert.equal(review.status, "operator-attested");
    assert.equal(review.host, "capacitor-ios");
    assert.equal(review.captureBound, false);
    assert.equal(review.reportSha256, hash(reportBytes));
    assert.equal(review.nativeArtifact.observedBuild.bundleIdentifier, bundleIdentifier);
    assert.equal(review.nativeArtifact.observedBuild.version, version);
    assert.equal(review.nativeArtifact.observedBuild.buildNumber, buildNumber);
    assert.equal(review.nativeArtifact.retainedBuildProvenance.playerOriginalSha256, hash(originalPlayerBytes));
    assert.equal(review.nativeArtifact.retainedBuildProvenance.workletOriginalSha256, hash(originalWorkletBytes));
    assert.equal(review.nativeArtifact.retainedBuildProvenance.resources.package.sha256, resources.package.sha256);
    assert.equal(review.fixtures.length, packageMetadata.fixtures.length);
    assert.ok(review.fixtures.every((fixture) => fixture.status === "played"));
    assert.equal(review.unsupportedControl.code, "format.unsupported");

    const fixtureOnlyPackage = fixtureOnlyTpkBytes();
    const fixtureOnlyIdentity = bytesIdentity(fixtureOnlyPackage);
    report.packageSha256 = fixtureOnlyIdentity.sha256;
    report.packageSize = fixtureOnlyIdentity.size;
    report.package = fixtureOnlyIdentity;
    report.resourceObservations.package = fixtureOnlyIdentity;
    reportBytes = Buffer.from(JSON.stringify(report));
    writeFileSync(reportPath, reportBytes);
    writeFileSync(join(appRoot, "public/public/demo.tpk"), fixtureOnlyPackage);
    attestation.reportSha256 = hash(reportBytes);
    writeFileSync(attestationPath, JSON.stringify(attestation));
    rmSync(artifactPath, { force: true });
    execFileSync("zip", ["-q", "-r", artifactPath, "Payload"], { cwd: artifactRoot });
    assert.throws(
      () => execFileSync(process.execPath, [cliPath, reportPath, attestationPath], { encoding: "utf8" }),
      (error) => String(error.stderr).includes("not a valid distribution package"),
    );
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
});
