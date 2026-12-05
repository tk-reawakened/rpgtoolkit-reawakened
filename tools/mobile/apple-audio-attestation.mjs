import { createHash } from "node:crypto";
import { validateAppleCompressedAudioProof } from "./compressed-audio-proof.mjs";

const requireEvidence = (condition, message) => { if (!condition) throw new Error(message); };

/** Review an exact saved report against separately supplied operator testimony, not as cryptographic host identity. */
export function reviewAppleAudioAttestation(reportBytes, attestation) {
  const digest = createHash("sha256").update(reportBytes).digest("hex");
  requireEvidence(attestation?.reportSha256 === digest, "report digest does not match operator attestation");
  requireEvidence(attestation.confirmed === true && typeof attestation.operator === "string" && attestation.operator.trim().length > 0, "operator confirmation is required");
  requireEvidence(typeof attestation.osVersion === "string" && /^\d+\.\d+(?:\.\d+)?$/.test(attestation.osVersion), "exact OS version is required");
  requireEvidence(typeof attestation.appVersion === "string" && attestation.appVersion.trim().length > 0 && typeof attestation.appBuild === "string" && attestation.appBuild.trim().length > 0, "app version and build are required");
  const report = JSON.parse(Buffer.from(reportBytes).toString("utf8"));
  const identity = report.hostIdentity;
  requireEvidence(report.collectionStatus === "complete" && identity && !identity.webdriver && Array.isArray(identity.automationHints) && identity.automationHints.length === 0, "complete non-automated capture required");
  const mac = attestation.host === "macos-safari";
  if (mac) {
    requireEvidence(identity.observedHostPlatform === "macos-safari" && identity.browserName === "Safari" && identity.browserVersion === attestation.appVersion && identity.osVersion === attestation.osVersion && identity.browserIdentity?.preflightVerified === true && identity.browserIdentity?.preflightPageRuntimeAuthenticated === true, "matching Safari active-page preflight required");
    requireEvidence(report.executableIdentityStatus === "verified", "verified fixture snapshot required");
  } else {
    requireEvidence(attestation.host === "capacitor-ios" && identity.observedHostPlatform === "capacitor-ios" && identity.capacitorPlatform === "ios" && ["device", "simulator"].includes(attestation.target) && typeof attestation.model === "string" && attestation.model.trim().length > 0, "Capacitor iOS and operator device inventory required");
    requireEvidence(report.executableIdentityStatus === "verified", "independently verified executed resources required");
  }
  const hostIdentity = { ...identity, osVersion: attestation.osVersion, observedHostPlatform: attestation.host };
  const { platform: _platform, ...inputs } = report;
  const validated = validateAppleCompressedAudioProof({ ...inputs, records: report.workletAudioEvents, hostIdentity });
  const [major, minor] = attestation.osVersion.split(".").map(Number);
  const floor = mac ? [15, 4] : [18, 4];
  const older = major < floor[0] || (major === floor[0] && minor < floor[1]);
  for (const fixture of validated.fixtures) {
    const ogg = fixture.format === "ogg-opus" || fixture.format === "ogg-vorbis";
    requireEvidence(older ? (!ogg || fixture.status === "unsupported") : fixture.status === "played", `host floor not satisfied for ${fixture.format}`);
  }
  return { status: "operator-attested", reportSha256: digest, host: attestation.host, operator: attestation.operator, osVersion: attestation.osVersion, appVersion: attestation.appVersion, appBuild: attestation.appBuild, captureBound: false, webkitEngineVersion: null, fixtures: validated.fixtures, unsupportedControl: validated.unsupportedControl };
}
