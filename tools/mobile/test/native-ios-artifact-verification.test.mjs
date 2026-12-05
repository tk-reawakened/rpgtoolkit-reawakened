import { deepEqual, equal, throws } from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { verifyNativeIosArtifact } from "../native-ios-artifact-verification.mjs";

const operatorBuild = { bundleIdentifier: "com.example.player", version: "1.2.3", buildNumber: "42" };
const resourceBytes = {
  player: Buffer.from("exact mobile player bundle"),
  worklet: Buffer.from("exact audio worklet bundle"),
  package: Buffer.from("exact demo package bytes"),
};
const resourcePaths = {
  player: "public/apps/mobile/player-mobile.js",
  worklet: "public/apps/mobile/audio-worklet.js",
  package: "public/public/demo.tpk",
};
const expectedResources = Object.fromEntries(Object.entries(resourceBytes).map(([name, bytes]) => [name, {
  sha256: createHash("sha256").update(bytes).digest("hex"),
}]));
const infoPlist = `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0"><dict>
<key>CFBundleIdentifier</key><string>${operatorBuild.bundleIdentifier}</string>
<key>CFBundleShortVersionString</key><string>${operatorBuild.version}</string>
<key>CFBundleVersion</key><string>${operatorBuild.buildNumber}</string>
</dict></plist>`;

function makeApp(appPath, { omit } = {}) {
  mkdirSync(appPath, { recursive: true });
  writeFileSync(join(appPath, "Info.plist"), infoPlist);
  for (const [name, relativePath] of Object.entries(resourcePaths)) {
    if (name === omit) continue;
    const path = join(appPath, relativePath);
    mkdirSync(join(path, ".."), { recursive: true });
    writeFileSync(path, resourceBytes[name]);
  }
  return appPath;
}

function makeIpa(directory, { omit } = {}) {
  const app = makeApp(join(directory, "Payload", "Example.app"), { omit });
  const ipaPath = join(directory, "example.ipa");
  execFileSync("zip", ["-q", "-r", ipaPath, "Payload"], { cwd: directory });
  return { app, ipaPath };
}

function withTempDirectory(run) {
  const directory = mkdtempSync(join(tmpdir(), "native-ios-verifier-test-"));
  try {
    run(directory);
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
}

test("verifies the actual IPA resources and matches operator-supplied app build labels", () => {
  withTempDirectory((directory) => {
    const { ipaPath } = makeIpa(directory);
    const result = verifyNativeIosArtifact(ipaPath, operatorBuild, expectedResources);
    equal(result.status, "artifact-resources-observed");
    equal(result.artifact.kind, "ipa");
    deepEqual(result.observedBuild, operatorBuild);
    for (const [name, path] of Object.entries(resourcePaths)) {
      equal(result.resources[name].path, path);
      equal(result.resources[name].sha256, expectedResources[name].sha256);
      equal(result.resources[name].size, resourceBytes[name].length);
    }
    equal(result.limitations.length, 2);
    equal(result.limitations.some((item) => item.includes("cryptographic binding")), true);
    equal(result.limitations.some((item) => item.includes("does not establish")), true);
  });
});

test("inspects app bundles and xcarchives directly", () => {
  withTempDirectory((directory) => {
    const appPath = makeApp(join(directory, "Example.app"));
    equal(verifyNativeIosArtifact(appPath, operatorBuild, expectedResources).artifact.kind, "app-bundle");
    makeApp(join(directory, "Example.xcarchive", "Products", "Applications", "Example.app"));
    equal(verifyNativeIosArtifact(join(directory, "Example.xcarchive"), operatorBuild, expectedResources).artifact.kind, "xcarchive");
  });
});

test("rejects an altered resource digest and a missing IPA resource", () => {
  withTempDirectory((directory) => {
    const { ipaPath } = makeIpa(directory);
    throws(() => verifyNativeIosArtifact(ipaPath, operatorBuild, {
      ...expectedResources,
      worklet: { sha256: "f".repeat(64) },
    }), /worklet SHA-256 mismatch/);
    const missingIpa = makeIpa(join(directory, "missing"), { omit: "package" }).ipaPath;
    throws(() => verifyNativeIosArtifact(missingIpa, operatorBuild, expectedResources), /missing required resource public\/public\/demo\.tpk/);
  });
});

test("rejects an artifact whose Info.plist build identity differs from the operator record", () => {
  withTempDirectory((directory) => {
    const { ipaPath, app } = makeIpa(directory);
    writeFileSync(join(app, "Info.plist"), infoPlist.replace("<string>42</string>", "<string>43</string>"));
    rmSync(ipaPath);
    execFileSync("zip", ["-q", "-r", ipaPath, "Payload"], { cwd: directory });
    throws(() => verifyNativeIosArtifact(ipaPath, operatorBuild, expectedResources), /buildNumber does not match operator-supplied app build/);
  });
});
