import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import test from "node:test";
import { reviewAppleAudioAttestation } from "../apple-audio-attestation.mjs";

const userAgent = "Mozilla/5.0 (iPhone; CPU iPhone OS 18_4 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Mobile/15E148";
const baseReport = {
  collectionStatus: "complete",
  hostIdentity: {
    kind: "unverified-host",
    observedHostPlatform: "capacitor-ios",
    browserName: null,
    browserVersion: null,
    browserVersionSource: "not-independently-observed",
    capacitorPlatform: "ios",
    userAgent,
    osName: null,
    osVersion: null,
    osVersionSource: "not-independently-observed",
    webkitVersion: null,
    webkitVersionSource: "not-independently-observed",
    webkitUserAgentToken: "605.1.15",
    webdriver: false,
    automationHints: [],
    runtimeIdentitySource: "capacitor.getPlatform-and-navigator.userAgent",
  },
  assetDeliveryStatus: "resource-observation-only",
  executableIdentityStatus: "unverified",
};
const attestationFor = (report) => {
  const bytes = Buffer.from(JSON.stringify(report));
  return [bytes, {
    reportSha256: createHash("sha256").update(bytes).digest("hex"),
    confirmed: true,
    operator: "test operator",
    host: "capacitor-ios",
    osVersion: "18.4",
    osBuild: "test-os-build",
    appVersion: "1.0",
    appBuild: "1",
    target: "device",
    model: "test device",
    artifactPath: "/not-reached.ipa",
    bundleIdentifier: "example.test",
  }];
};

for (const [name, mutate, expected] of [
  ["rejects fabricated Blink engine identity", (report) => { report.hostIdentity.engineName = "Blink"; }, /unverified Capacitor iOS runtime identity/],
  ["rejects Chromium/Blink user agents", (report) => { report.hostIdentity.userAgent += " Chrome/130.0.0.0"; }, /unverified Capacitor iOS runtime identity/],
  ["rejects unsupported host kinds", (report) => { report.hostIdentity.kind = "unsupported-host"; }, /unverified Capacitor iOS runtime identity/],
  ["rejects fabricated browser identity", (report) => { report.hostIdentity.browserName = "Safari"; report.hostIdentity.browserVersion = "18.4"; }, /unverified Capacitor iOS runtime identity/],
  ["rejects loopback snapshot delivery claims", (report) => { report.assetDeliveryStatus = "controlled-loopback-fixture-snapshot"; report.executableIdentityStatus = "verified"; }, /native resource observation status/],
]) {
  test(name, () => {
    const report = structuredClone(baseReport);
    mutate(report);
    const [bytes, attestation] = attestationFor(report);
    assert.throws(() => reviewAppleAudioAttestation(bytes, attestation), expected);
  });
}
