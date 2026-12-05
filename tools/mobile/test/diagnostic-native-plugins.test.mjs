import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { observedCapacitorIosIdentity } from "../apple-host-audio-runtime-identity.mjs";
import { validateAppleHostIdentity } from "../compressed-audio-proof.mjs";

const repositoryRoot = resolve(dirname(fileURLToPath(import.meta.url)), "../../..");

test("iOS runtime diagnostics expose platform and user agent without native identity claims", () => {
  const identity = observedCapacitorIosIdentity(
    "Mozilla/5.0 (iPhone; CPU iPhone OS 18_4 like Mac OS X) AppleWebKit/605.1.15",
    [],
    {
      buildIdentity: { capacitorCoreVersion: "8.5.3", capacitorIosVersion: "8.4.3", capacitorCliVersion: "8.6.2" },
      playerSha256: "a".repeat(64),
      workletSha256: "b".repeat(64),
    },
  );

  assert.equal(identity.kind, "unverified-host");
  assert.equal(identity.observedHostPlatform, "capacitor-ios");
  assert.equal(identity.capacitorPlatform, "ios");
  assert.equal(identity.userAgent, "Mozilla/5.0 (iPhone; CPU iPhone OS 18_4 like Mac OS X) AppleWebKit/605.1.15");
  assert.equal(identity.webkitUserAgentToken, "605.1.15");
  assert.equal(identity.browserName, null);
  assert.equal(identity.osName, null);
  assert.equal(identity.osVersion, null);
  assert.equal(identity.webkitVersion, null);
  assert.equal("playerSha256" in identity, false);
  assert.equal("workletSha256" in identity, false);
  assert.throws(() => validateAppleHostIdentity(identity), /were observed; native app identity.*not independently observed/u);
});

test("ordinary mobile dependencies do not install proof-only native App or Device plugins", () => {
  const mobilePackage = JSON.parse(readFileSync(resolve(repositoryRoot, "packages/runner-mobile/package.json"), "utf8"));
  const lock = readFileSync(resolve(repositoryRoot, "pnpm-lock.yaml"), "utf8");

  assert.equal(mobilePackage.dependencies["@capacitor/app"], undefined);
  assert.equal(mobilePackage.dependencies["@capacitor/device"], undefined);
  assert.doesNotMatch(lock, /@capacitor\/(?:app|device)/u);
});
