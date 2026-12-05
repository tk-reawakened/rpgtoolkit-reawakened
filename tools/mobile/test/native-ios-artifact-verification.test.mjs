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
function infoPlist(supportedPlatforms = ["iPhoneOS"]) {
  const platforms = supportedPlatforms === null ? "" : `<key>CFBundleSupportedPlatforms</key><array>${supportedPlatforms.map((platform) => `<string>${platform}</string>`).join("")}</array>`;
  return `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0"><dict>
<key>CFBundleIdentifier</key><string>${operatorBuild.bundleIdentifier}</string>
<key>CFBundleShortVersionString</key><string>${operatorBuild.version}</string>
<key>CFBundleVersion</key><string>${operatorBuild.buildNumber}</string>
${platforms}
</dict></plist>`;
}

function makeApp(appPath, { omit, supportedPlatforms = ["iPhoneOS"] } = {}) {
  mkdirSync(appPath, { recursive: true });
  writeFileSync(join(appPath, "Info.plist"), infoPlist(supportedPlatforms));
  for (const [name, relativePath] of Object.entries(resourcePaths)) {
    if (name === omit) continue;
    const path = join(appPath, relativePath);
    mkdirSync(join(path, ".."), { recursive: true });
    writeFileSync(path, resourceBytes[name]);
  }
  return appPath;
}

function makeIpa(directory, { omit, supportedPlatforms = ["iPhoneOS"] } = {}) {
  const app = makeApp(join(directory, "Payload", "Example.app"), { omit, supportedPlatforms });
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
    const result = verifyNativeIosArtifact(ipaPath, operatorBuild, expectedResources, "device");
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
    equal(verifyNativeIosArtifact(appPath, operatorBuild, expectedResources, "device").artifact.kind, "app-bundle");
    makeApp(join(directory, "Example.xcarchive", "Products", "Applications", "Example.app"));
    equal(verifyNativeIosArtifact(join(directory, "Example.xcarchive"), operatorBuild, expectedResources, "device").artifact.kind, "xcarchive");
  });
});

test("reads binary Info.plist in a native app", () => {
  withTempDirectory((directory) => {
    const appPath = makeApp(join(directory, "Example.app"));
    const binary = execFileSync("python3", ["-c", "import plistlib,sys; sys.stdout.buffer.write(plistlib.dumps(plistlib.loads(sys.stdin.buffer.read()),fmt=plistlib.FMT_BINARY))"], { input: infoPlist() });
    writeFileSync(join(appPath, "Info.plist"), binary);
    deepEqual(verifyNativeIosArtifact(appPath, operatorBuild, expectedResources, "device").observedBuild, operatorBuild);
  });
});

test("rejects an altered resource digest and a missing IPA resource", () => {
  withTempDirectory((directory) => {
    const { ipaPath } = makeIpa(directory);
    throws(() => verifyNativeIosArtifact(ipaPath, operatorBuild, {
      ...expectedResources,
      worklet: { sha256: "f".repeat(64) },
    }, "device"), /worklet SHA-256 mismatch/);
    const missingIpa = makeIpa(join(directory, "missing"), { omit: "package" }).ipaPath;
    throws(() => verifyNativeIosArtifact(missingIpa, operatorBuild, expectedResources, "device"), /missing required resource public\/public\/demo\.tpk/);
  });
});

test("rejects an artifact whose Info.plist build identity differs from the operator record", () => {
  withTempDirectory((directory) => {
    const { ipaPath, app } = makeIpa(directory);
    writeFileSync(join(app, "Info.plist"), infoPlist().replace("<string>42</string>", "<string>43</string>"));
    rmSync(ipaPath);
    execFileSync("zip", ["-q", "-r", ipaPath, "Payload"], { cwd: directory });
    throws(() => verifyNativeIosArtifact(ipaPath, operatorBuild, expectedResources, "device"), /buildNumber does not match operator-supplied app build/);
  });
});
test("requires CFBundleSupportedPlatforms to match the attested target", () => {
  withTempDirectory((directory) => {
    const deviceApp = makeApp(join(directory, "Device.app"), { supportedPlatforms: ["iPhoneOS"] });
    const simulatorApp = makeApp(join(directory, "Simulator.app"), { supportedPlatforms: ["iPhoneSimulator"] });
    equal(verifyNativeIosArtifact(deviceApp, operatorBuild, expectedResources, "device").status, "artifact-resources-observed");
    equal(verifyNativeIosArtifact(simulatorApp, operatorBuild, expectedResources, "simulator").status, "artifact-resources-observed");
    throws(() => verifyNativeIosArtifact(simulatorApp, operatorBuild, expectedResources, "device"), /CFBundleSupportedPlatforms must be \[iPhoneOS\]/);
    throws(() => verifyNativeIosArtifact(deviceApp, operatorBuild, expectedResources, "simulator"), /CFBundleSupportedPlatforms must be \[iPhoneSimulator\]/);

    const missingPlatformApp = makeApp(join(directory, "MissingPlatform.app"), { supportedPlatforms: null });
    const nonIosApp = makeApp(join(directory, "NonIos.app"), { supportedPlatforms: ["MacOSX"] });
    throws(() => verifyNativeIosArtifact(missingPlatformApp, operatorBuild, expectedResources, "device"), /CFBundleSupportedPlatforms must be \[iPhoneOS\]/);
    throws(() => verifyNativeIosArtifact(nonIosApp, operatorBuild, expectedResources, "device"), /CFBundleSupportedPlatforms must be \[iPhoneOS\]/);
  });
});
