import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import test from "node:test";
import { verifyAppleProofArtifactProvenance } from "../apple-host-audio-proof-provenance.mjs";

const hash = (bytes) => createHash("sha256").update(bytes).digest("hex");

function proofArtifacts() {
  const originalPlayerBytes = Buffer.from("exact original player bundle");
  const originalWorkletBytes = Buffer.from("exact original worklet bundle");
  const prefix = Buffer.from([0x61, 0x70, 0x70]);
  const instrumentedWorkletBytes = Buffer.concat([prefix, originalWorkletBytes]);
  const playerSha256 = hash(Buffer.from("instrumented player bundle"));
  const workletSha256 = hash(instrumentedWorkletBytes);
  const originalWorkletSha256 = hash(originalWorkletBytes);
  const manifest = {
    playerSha256,
    workletSha256,
    provenance: {
      playerOriginalSha256: hash(originalPlayerBytes),
      workletOriginalSha256: originalWorkletSha256,
      workletPrefixBytes: prefix.length,
    },
  };
  const workletProvenance = {
    prefixBytes: prefix.length,
    unmodifiedSha256: originalWorkletSha256,
    instrumentedSha256: workletSha256,
    recoveredSha256: originalWorkletSha256,
    playerOriginalSha256: manifest.provenance.playerOriginalSha256,
    playerInstrumentedSha256: playerSha256,
  };
  return { manifest, originalPlayerBytes, instrumentedWorkletBytes, workletProvenance };
}

test("Apple proof rehashes the recovered original player and worklet bytes", async () => {
  const artifacts = proofArtifacts();
  const verified = await verifyAppleProofArtifactProvenance(...Object.values(artifacts));
  assert.equal(verified.playerOriginalSha256, artifacts.manifest.provenance.playerOriginalSha256);
  assert.equal(verified.workletOriginalSha256, artifacts.manifest.provenance.workletOriginalSha256);
  assert.equal(verified.workletPrefixBytes, artifacts.manifest.provenance.workletPrefixBytes);
});

test("Apple proof rejects well-formed wrong source digests and a wrong instrumentation prefix", async () => {
  const wrongPlayerDigest = proofArtifacts();
  wrongPlayerDigest.manifest.provenance.playerOriginalSha256 = "f".repeat(64);
  await assert.rejects(() => verifyAppleProofArtifactProvenance(...Object.values(wrongPlayerDigest)), /original player bytes/u);

  const wrongWorkletDigest = proofArtifacts();
  wrongWorkletDigest.manifest.provenance.workletOriginalSha256 = "e".repeat(64);
  wrongWorkletDigest.workletProvenance.unmodifiedSha256 = "e".repeat(64);
  wrongWorkletDigest.workletProvenance.recoveredSha256 = "e".repeat(64);
  await assert.rejects(() => verifyAppleProofArtifactProvenance(...Object.values(wrongWorkletDigest)), /original worklet bytes/u);

  const wrongPrefix = proofArtifacts();
  wrongPrefix.manifest.provenance.workletPrefixBytes += 1;
  wrongPrefix.workletProvenance.prefixBytes += 1;
  await assert.rejects(() => verifyAppleProofArtifactProvenance(...Object.values(wrongPrefix)), /recover the approved original worklet/u);
});
