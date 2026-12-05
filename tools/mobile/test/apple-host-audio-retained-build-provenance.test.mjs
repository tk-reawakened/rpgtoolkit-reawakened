import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import {
  readAppleProofRetainedBuildFromDirectory,
  verifyAppleProofRetainedBuildProvenance,
} from "../apple-host-audio-retained-build-provenance.mjs";

const hash = (bytes) => createHash("sha256").update(bytes).digest("hex");

function proofFixture() {
  const originalPlayerBytes = Buffer.from("retained exact original player bundle");
  const instrumentedPlayerBytes = Buffer.from("retained exact instrumented player bundle");
  const originalWorkletBytes = Buffer.from("retained exact original worklet bundle");
  const prefix = Buffer.from([0x61, 0x70, 0x70, 0x6c]);
  const instrumentedWorkletBytes = Buffer.concat([prefix, originalWorkletBytes]);
  const packageBytes = Buffer.from("retained exact compressed-audio package");
  const workletProvenance = {
    prefixBytes: prefix.length,
    unmodifiedSha256: hash(originalWorkletBytes),
    recoveredSha256: hash(originalWorkletBytes),
    instrumentedSha256: hash(instrumentedWorkletBytes),
    playerOriginalSha256: hash(originalPlayerBytes),
    playerInstrumentedSha256: hash(instrumentedPlayerBytes),
  };
  const resourceObservations = {
    player: { sha256: hash(instrumentedPlayerBytes), size: instrumentedPlayerBytes.length },
    worklet: { sha256: hash(instrumentedWorkletBytes), size: instrumentedWorkletBytes.length },
    package: { sha256: hash(packageBytes), size: packageBytes.length },
  };
  const report = {
    ...Object.fromEntries(["player", "worklet"].map((name) => [`${name}Sha256`, resourceObservations[name].sha256])),
    packageSha256: resourceObservations.package.sha256,
    packageSize: resourceObservations.package.size,
    resourceObservations,
    package: { ...resourceObservations.package, file: "demo.tpk" },
    buildManifestProvenance: {
      playerOriginalSha256: hash(originalPlayerBytes),
      workletOriginalSha256: hash(originalWorkletBytes),
      workletPrefixBytes: prefix.length,
    },
  };
  const retainedBuild = {
    originalPlayerBytes,
    instrumentedPlayerBytes,
    instrumentedWorkletBytes,
    workletProvenanceBytes: Buffer.from(JSON.stringify(workletProvenance)),
    packageBytes,
  };
  return { report, retainedBuild, originalWorkletBytes };
}

test("loads exact retained Apple proof bytes from the Capacitor webDir", () => {
  const { retainedBuild } = proofFixture();
  const directory = mkdtempSync(join(tmpdir(), "apple-retained-build-test-"));
  const paths = {
    originalPlayerBytes: "apps/mobile/player-mobile.original.js",
    instrumentedPlayerBytes: "apps/mobile/player-mobile.js",
    instrumentedWorkletBytes: "apps/mobile/audio-worklet.js",
    workletProvenanceBytes: "apps/mobile/audio-worklet.provenance.json",
    packageBytes: "public/demo.tpk",
  };
  try {
    for (const [key, path] of Object.entries(paths)) {
      const output = join(directory, path);
      mkdirSync(join(output, ".."), { recursive: true });
      writeFileSync(output, retainedBuild[key]);
    }
    const loaded = readAppleProofRetainedBuildFromDirectory(directory);
    for (const key of Object.keys(paths)) assert.deepEqual(loaded[key], retainedBuild[key]);
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
});


test("recomputes reported resource and source identities from retained build bytes", () => {
  const { report, retainedBuild, originalWorkletBytes } = proofFixture();
  const verified = verifyAppleProofRetainedBuildProvenance(report, retainedBuild);
  assert.equal(verified.playerOriginalSha256, report.buildManifestProvenance.playerOriginalSha256);
  assert.equal(verified.workletOriginalSha256, hash(originalWorkletBytes));
  assert.equal(verified.workletPrefixBytes, report.buildManifestProvenance.workletPrefixBytes);
  assert.deepEqual(verified.resources, report.resourceObservations);
});

test("rejects self-consistent report hash mutations that do not match retained package bytes", () => {
  const { report, retainedBuild } = proofFixture();
  report.packageSha256 = "f".repeat(64);
  report.package.sha256 = report.packageSha256;
  report.resourceObservations.package.sha256 = report.packageSha256;
  assert.throws(() => verifyAppleProofRetainedBuildProvenance(report, retainedBuild), /retained package bytes/u);
});

test("rejects altered original source digests and a substituted instrumentation prefix", () => {
  const wrongPlayer = proofFixture();
  wrongPlayer.report.buildManifestProvenance.playerOriginalSha256 = "e".repeat(64);
  assert.throws(() => verifyAppleProofRetainedBuildProvenance(wrongPlayer.report, wrongPlayer.retainedBuild), /original player bytes/u);

  const wrongWorklet = proofFixture();
  wrongWorklet.report.buildManifestProvenance.workletOriginalSha256 = "d".repeat(64);
  assert.throws(() => verifyAppleProofRetainedBuildProvenance(wrongWorklet.report, wrongWorklet.retainedBuild), /recover the reported original source/u);

  const wrongPrefix = proofFixture();
  const metadata = JSON.parse(wrongPrefix.retainedBuild.workletProvenanceBytes.toString("utf8"));
  metadata.prefixBytes += 1;
  wrongPrefix.retainedBuild.workletProvenanceBytes = Buffer.from(JSON.stringify(metadata));
  wrongPrefix.report.buildManifestProvenance.workletPrefixBytes += 1;
  assert.throws(() => verifyAppleProofRetainedBuildProvenance(wrongPrefix.report, wrongPrefix.retainedBuild), /recover the reported original source|prefix/u);
});
