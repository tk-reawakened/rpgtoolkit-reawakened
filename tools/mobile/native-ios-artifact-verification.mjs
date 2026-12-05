import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, join, resolve } from "node:path";
import { verifyAppleProofRetainedBuildProvenance } from "./apple-host-audio-retained-build-provenance.mjs";


const requiredResources = Object.freeze({
  player: "public/apps/mobile/player-mobile.js",
  worklet: "public/apps/mobile/audio-worklet.js",
  package: "public/public/demo.tpk",
});
const retainedBuildResources = Object.freeze({
  originalPlayer: "public/apps/mobile/player-mobile.original.js",
  workletProvenance: "public/apps/mobile/audio-worklet.provenance.json",
});
const sha256Pattern = /^[a-f0-9]{64}$/;
const sha256 = (bytes) => createHash("sha256").update(bytes).digest("hex");


function readZipEntries(archivePath) {
  const entries = execFileSync("unzip", ["-Z1", archivePath], { encoding: "utf8" })
    .split(/\r?\n/).filter((entry) => entry && !entry.endsWith("/"));
  if (new Set(entries).size !== entries.length) throw new Error(`duplicate native artifact member in ${archivePath}`);
  return entries;
}

function readZipMember(archivePath, member) {
  const escaped = member.replaceAll("[", "[[]").replaceAll("*", "[*]").replaceAll("?", "[?]");
  return execFileSync("unzip", ["-p", archivePath, escaped], { maxBuffer: 128 * 1024 * 1024 });
}

function parsePlist(bytes) {
  const directory = mkdtempSync(join(tmpdir(), "native-ios-artifact-"));
  const plistPath = join(directory, "Info.plist");
  try {
    writeFileSync(plistPath, bytes);
    return JSON.parse(execFileSync("plutil", ["-convert", "json", "-o", "-", plistPath], { encoding: "utf8" }));
  } catch (error) {
    throw new Error(`native artifact Info.plist is invalid: ${error.message}`, { cause: error });
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
}

function locateArtifact(artifactPath) {
  const resolvedPath = resolve(artifactPath);
  if (!existsSync(resolvedPath)) throw new Error(`native iOS artifact does not exist: ${artifactPath}`);
  if (resolvedPath.endsWith(".app")) {
    const infoPath = join(resolvedPath, "Info.plist");
    if (!existsSync(infoPath)) throw new Error(`native app bundle is missing Info.plist: ${infoPath}`);
    return {
      kind: "app-bundle",
      read: (member) => readFileSync(join(resolvedPath, member)),
      info: () => parsePlist(readFileSync(infoPath)),
    };
  }
  if (resolvedPath.endsWith(".xcarchive")) {
    const appsDirectory = join(resolvedPath, "Products", "Applications");
    const appNames = existsSync(appsDirectory)
      ? readdirSync(appsDirectory).filter((name) => name.endsWith(".app")).map((name) => join(appsDirectory, name))
      : [];
    if (appNames.length !== 1) throw new Error(`native xcarchive must contain exactly one Products/Applications/*.app (found ${appNames.length})`);
    const appPath = appNames[0];
    const infoPath = join(appPath, "Info.plist");
    if (!existsSync(infoPath)) throw new Error(`native app bundle is missing Info.plist: ${infoPath}`);
    return {
      kind: "xcarchive",
      read: (member) => readFileSync(join(appPath, member)),
      info: () => parsePlist(readFileSync(infoPath)),
    };
  }

  const entries = readZipEntries(resolvedPath);
  const infoMembers = entries.filter((entry) => /^Payload\/[^/]+\.app\/Info\.plist$/.test(entry));
  if (infoMembers.length !== 1) throw new Error(`IPA must contain exactly one Payload/*.app/Info.plist (found ${infoMembers.length})`);
  const appPrefix = infoMembers[0].slice(0, -"Info.plist".length);
  const members = new Set(entries);
  return {
    kind: "ipa",
    read: (member) => {
      const archiveMember = `${appPrefix}${member}`;
      if (!members.has(archiveMember)) throw new Error(`native IPA is missing required resource ${member}`);
      return readZipMember(resolvedPath, archiveMember);
    },
    info: () => parsePlist(readZipMember(resolvedPath, infoMembers[0])),
  };
}

function requireBuildValue(value, key) {
  if (typeof value !== "string" || value.length === 0) throw new Error(`operatorBuild.${key} must be a non-empty string`);
  return value;
}

/**
 * Inspect an exported IPA, an .app bundle, or an .xcarchive and compare its actual bundled web resources with
 * operator-supplied SHA-256 expectations. When `report` is supplied, also independently verify original source
 * provenance and package identity against retained bytes inside the native artifact.
 *
 * API: verifyNativeIosArtifact(artifactPath, operatorBuild, expectedResources, target, report). `report` is the Apple
 * proof report; its hashes are expectations and are never treated as validation without rehashing actual bytes.
 * The bundle's supported platform must match the attested target. This remains operator-attested: it does not
 * cryptographically bind the artifact to the operator's capture.
 */
export function verifyNativeIosArtifact(artifactPath, operatorBuild, expectedResources, target, report) {
  if (target !== "device" && target !== "simulator") {
    throw new Error('target must be "device" or "simulator"');
  }
  const expectedPlatform = target === "device" ? "iPhoneOS" : "iPhoneSimulator";
  const expectedBuild = {
    bundleIdentifier: requireBuildValue(operatorBuild?.bundleIdentifier, "bundleIdentifier"),
    version: requireBuildValue(operatorBuild?.version, "version"),
    buildNumber: requireBuildValue(operatorBuild?.buildNumber, "buildNumber"),
  };
  for (const name of Object.keys(requiredResources)) {
    if (!sha256Pattern.test(expectedResources?.[name]?.sha256 ?? "")) {
      throw new Error(`expectedResources.${name}.sha256 must be a lowercase SHA-256 digest`);
    }
  }

  const artifact = locateArtifact(artifactPath);
  const info = artifact.info();
  const supportedPlatforms = info.CFBundleSupportedPlatforms;
  if (!Array.isArray(supportedPlatforms) || supportedPlatforms.length !== 1 || supportedPlatforms[0] !== expectedPlatform) {
    throw new Error(`native artifact CFBundleSupportedPlatforms must be [${expectedPlatform}] for target ${target}; got ${JSON.stringify(supportedPlatforms)}`);
  }
  const observedBuild = {
    bundleIdentifier: info.CFBundleIdentifier,
    version: info.CFBundleShortVersionString,
    buildNumber: info.CFBundleVersion,
  };
  for (const key of Object.keys(expectedBuild)) {
    if (observedBuild[key] !== expectedBuild[key]) {
      throw new Error(`native artifact ${key} does not match operator-supplied app build: ${String(observedBuild[key])} != ${expectedBuild[key]}`);
    }
  }

  const resources = {};
  const resourceBytes = {};
  for (const [name, path] of Object.entries(requiredResources)) {
    const bytes = artifact.read(path);
    const actualSha256 = sha256(bytes);
    const expectedSha256 = expectedResources[name].sha256;
    if (actualSha256 !== expectedSha256) {
      throw new Error(`native artifact ${name} SHA-256 mismatch: ${actualSha256} != ${expectedSha256}`);
    }
    resources[name] = { path, size: bytes.length, sha256: actualSha256 };
    resourceBytes[name] = bytes;
  }
  let retainedBuildProvenance;
  if (report !== undefined) {
    retainedBuildProvenance = verifyAppleProofRetainedBuildProvenance(report, {
      originalPlayerBytes: artifact.read(retainedBuildResources.originalPlayer),
      instrumentedPlayerBytes: resourceBytes.player,
      instrumentedWorkletBytes: resourceBytes.worklet,
      workletProvenanceBytes: artifact.read(retainedBuildResources.workletProvenance),
      packageBytes: resourceBytes.package,
    });
  }
  return {
    schema: 1,
    status: "artifact-resources-observed",
    artifact: { name: basename(resolve(artifactPath)), kind: artifact.kind },
    operatorBuild: expectedBuild,
    observedBuild,
    resources,
    ...(retainedBuildProvenance ? { retainedBuildProvenance } : {}),
    limitations: [
      "Resource hashes and app-build labels are observations from the supplied artifact, not a cryptographic binding to the operator's capture.",
      "This verification does not establish that the app was installed, launched, or executed on an iOS device.",
    ],
  };
}
