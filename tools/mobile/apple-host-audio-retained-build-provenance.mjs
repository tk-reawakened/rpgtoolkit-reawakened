import { readFileSync } from "node:fs";
import { join, resolve } from "node:path";

import { createHash } from "node:crypto";

const sha256Pattern = /^[a-f0-9]{64}$/;
const sha256 = (bytes) => createHash("sha256").update(bytes).digest("hex");
const isBytes = (value) => value instanceof Uint8Array;

function requiredBytes(value, name) {
  if (!isBytes(value)) throw new Error(`retained build ${name} must be bytes`);
  return value;
}

function requireDigest(value, name) {
  if (typeof value !== "string" || !sha256Pattern.test(value)) {
    throw new Error(`${name} must be a lowercase SHA-256 digest`);
  }
  return value;
}

const retainedBuildPaths = Object.freeze({
  originalPlayerBytes: "apps/mobile/player-mobile.original.js",
  instrumentedPlayerBytes: "apps/mobile/player-mobile.js",
  instrumentedWorkletBytes: "apps/mobile/audio-worklet.js",
  workletProvenanceBytes: "apps/mobile/audio-worklet.provenance.json",
  packageBytes: "public/demo.tpk",
});

/** Read the retained Capacitor webDir build files without extracting a native archive. */
export function readAppleProofRetainedBuildFromDirectory(distDirectory) {
  const root = resolve(distDirectory);
  return Object.fromEntries(Object.entries(retainedBuildPaths).map(([key, path]) => [
    key,
    readFileSync(join(root, path)),
  ]));
}

/**
 * Independently hash the retained build bytes behind an Apple proof report. Report values are expectations only;
 * this function does not accept a digest as a substitute for the corresponding bytes.
 */
export function verifyAppleProofRetainedBuildProvenance(report, retainedBuild) {
  const originalPlayerBytes = requiredBytes(retainedBuild?.originalPlayerBytes, "originalPlayerBytes");
  const instrumentedPlayerBytes = requiredBytes(retainedBuild?.instrumentedPlayerBytes, "instrumentedPlayerBytes");
  const instrumentedWorkletBytes = requiredBytes(retainedBuild?.instrumentedWorkletBytes, "instrumentedWorkletBytes");
  const workletProvenanceBytes = requiredBytes(retainedBuild?.workletProvenanceBytes, "workletProvenanceBytes");
  const packageBytes = requiredBytes(retainedBuild?.packageBytes, "packageBytes");
  const provenance = report?.buildManifestProvenance;
  if (!provenance || !Number.isSafeInteger(provenance.workletPrefixBytes) || provenance.workletPrefixBytes <= 0) {
    throw new Error("Apple proof report lacks exact build source provenance");
  }

  let workletProvenance;
  try {
    workletProvenance = JSON.parse(new TextDecoder().decode(workletProvenanceBytes));
  } catch (error) {
    throw new Error(`retained worklet provenance is invalid: ${error.message}`, { cause: error });
  }

  const observed = {
    player: { sha256: sha256(instrumentedPlayerBytes), size: instrumentedPlayerBytes.byteLength },
    worklet: { sha256: sha256(instrumentedWorkletBytes), size: instrumentedWorkletBytes.byteLength },
    package: { sha256: sha256(packageBytes), size: packageBytes.byteLength },
  };
  for (const name of ["player", "worklet", "package"]) {
    const expected = report.resourceObservations?.[name];
    if (!expected || requireDigest(expected.sha256, `resourceObservations.${name}.sha256`) !== observed[name].sha256
      || expected.size !== observed[name].size) {
      throw new Error(`retained ${name} bytes differ from report resource observations`);
    }
  }
  if (report.playerSha256 != null && report.playerSha256 !== observed.player.sha256) {
    throw new Error("retained player bytes differ from report player SHA-256");
  }
  if (report.workletSha256 != null && report.workletSha256 !== observed.worklet.sha256) {
    throw new Error("retained worklet bytes differ from report worklet SHA-256");
  }
  if (report.packageSha256 !== observed.package.sha256 || report.packageSize !== observed.package.size
    || report.package?.sha256 !== observed.package.sha256 || report.package?.size !== observed.package.size) {
    throw new Error("retained package bytes differ from report package identity");
  }

  const originalPlayerSha256 = sha256(originalPlayerBytes);
  if (requireDigest(provenance.playerOriginalSha256, "buildManifestProvenance.playerOriginalSha256") !== originalPlayerSha256) {
    throw new Error("retained original player bytes differ from build manifest provenance");
  }
  const prefixBytes = workletProvenance?.prefixBytes;
  if (!Number.isSafeInteger(prefixBytes) || prefixBytes <= 0 || prefixBytes >= instrumentedWorkletBytes.byteLength
    || prefixBytes !== provenance.workletPrefixBytes) {
    throw new Error("retained worklet instrumentation prefix does not match build manifest provenance");
  }
  const recoveredWorkletBytes = instrumentedWorkletBytes.subarray(prefixBytes);
  const originalWorkletSha256 = sha256(recoveredWorkletBytes);
  if (requireDigest(provenance.workletOriginalSha256, "buildManifestProvenance.workletOriginalSha256") !== originalWorkletSha256
    || workletProvenance.unmodifiedSha256 !== originalWorkletSha256
    || workletProvenance.recoveredSha256 !== originalWorkletSha256
    || workletProvenance.instrumentedSha256 !== observed.worklet.sha256
    || workletProvenance.playerOriginalSha256 !== originalPlayerSha256
    || workletProvenance.playerInstrumentedSha256 !== observed.player.sha256) {
    throw new Error("retained worklet bytes and provenance do not recover the reported original source");
  }

  return {
    playerOriginalSha256: originalPlayerSha256,
    workletOriginalSha256: originalWorkletSha256,
    workletPrefixBytes: prefixBytes,
    resources: observed,
  };
}
