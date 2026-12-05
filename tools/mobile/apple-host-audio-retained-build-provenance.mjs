import { loadPackage, readDistributionManifest } from "@tk-reawakened/core";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { join, resolve } from "node:path";

import {
  COMPRESSED_AUDIO_FIXTURES,
  INVALID_AUDIO_ASSET,
  INVALID_AUDIO_SHA256,
  INVALID_AUDIO_SIZE,
} from "./compressed-audio-proof-contract.mjs";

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

/** Read the retained Capacitor webDir build files, including the package archive itself. */
export function readAppleProofRetainedBuildFromDirectory(distDirectory) {
  const root = resolve(distDirectory);
  return Object.fromEntries(Object.entries(retainedBuildPaths).map(([key, path]) => [
    key,
    readFileSync(join(root, path)),
  ]));
}

function verifyRetainedPackage(packageBytes) {
  const loaded = loadPackage({ kind: "tpk", name: "retained demo.tpk", bytes: packageBytes });
  if (!loaded.ok) throw new Error(`retained package is not a valid TPK archive: ${loaded.error.message}`);
  const manifest = readDistributionManifest(loaded.value);
  if (!manifest.ok) throw new Error(`retained package is not a valid distribution package: ${manifest.error.message}`);
  const members = new Map();
  for (const { path, bytes } of loaded.value.files) {
    const key = path.replaceAll("\\", "/").replace(/^\/+/, "").toLowerCase();
    if (members.has(key)) throw new Error(`retained package contains duplicate member ${path}`);
    members.set(key, bytes);
  }
  const expected = [
    ...COMPRESSED_AUDIO_FIXTURES.map((fixture) => ({
      asset: `Media/${fixture.file}`,
      sha256: fixture.sha256,
      size: fixture.size,
      format: fixture.format,
    })),
    { asset: INVALID_AUDIO_ASSET, sha256: INVALID_AUDIO_SHA256, size: INVALID_AUDIO_SIZE, format: "invalid-ogg" },
  ];
  for (const fixture of expected) {
    const bytes = members.get(fixture.asset.toLowerCase());
    if (bytes === undefined || bytes.byteLength !== fixture.size || sha256(bytes) !== fixture.sha256) {
      throw new Error(`retained package member ${fixture.asset} differs from its independently pinned identity`);
    }
  }
  return expected.map(({ asset, format, sha256: digest, size }) => ({ asset, format, sha256: digest, size }));
}

/**
 * Independently hash retained build bytes and validate each pinned audio member in the retained TPK. Report values are
 * expectations only; neither a report digest nor a whole-package digest substitutes for archive member verification.
 */
export function verifyAppleProofRetainedBuildProvenance(report, retainedBuild) {
  const originalPlayerBytes = requiredBytes(retainedBuild?.originalPlayerBytes, "originalPlayerBytes");
  const instrumentedPlayerBytes = requiredBytes(retainedBuild?.instrumentedPlayerBytes, "instrumentedPlayerBytes");
  const instrumentedWorkletBytes = requiredBytes(retainedBuild?.instrumentedWorkletBytes, "instrumentedWorkletBytes");
  const workletProvenanceBytes = requiredBytes(retainedBuild?.workletProvenanceBytes, "workletProvenanceBytes");
  const packageBytes = requiredBytes(retainedBuild?.packageBytes, "packageBytes");
  const packageMembers = verifyRetainedPackage(packageBytes);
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
    packageMembers,
  };
}
