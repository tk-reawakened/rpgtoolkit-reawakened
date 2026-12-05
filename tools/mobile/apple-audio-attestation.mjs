import { createHash } from "node:crypto";
import { validateAppleCompressedAudioProof } from "./compressed-audio-proof.mjs";
import { verifyNativeIosArtifact } from "./native-ios-artifact-verification.mjs";
import { readAppleProofRetainedBuildFromDirectory, verifyAppleProofRetainedBuildProvenance } from "./apple-host-audio-retained-build-provenance.mjs";

const requireEvidence = (condition, message) => { if (!condition) throw new Error(message); };

/** Review an exact saved report against separately supplied operator testimony, not as cryptographic host identity. */
export function reviewAppleAudioAttestation(reportBytes, attestation) {
  const digest = createHash("sha256").update(reportBytes).digest("hex");
  requireEvidence(attestation?.reportSha256 === digest, "report digest does not match operator attestation");
  requireEvidence(attestation.confirmed === true && typeof attestation.operator === "string" && attestation.operator.trim().length > 0, "operator confirmation is required");
  requireEvidence(typeof attestation.osVersion === "string" && /^\d+\.\d+(?:\.\d+)?$/.test(attestation.osVersion), "exact OS version is required");
  requireEvidence(typeof attestation.osBuild === "string" && attestation.osBuild.trim().length > 0, "exact OS build is required");
  requireEvidence(typeof attestation.appVersion === "string" && attestation.appVersion.trim().length > 0 && typeof attestation.appBuild === "string" && attestation.appBuild.trim().length > 0, "app version and build are required");
  const report = JSON.parse(Buffer.from(reportBytes).toString("utf8"));
  const identity = report.hostIdentity;
  requireEvidence(report.collectionStatus === "complete" && identity && !identity.webdriver && Array.isArray(identity.automationHints) && identity.automationHints.length === 0, "complete non-automated capture required");
  const mac = attestation.host === "macos-safari";
  let nativeArtifact = null;
  if (mac) {
    const preflight = identity.browserIdentity;
    requireEvidence(identity.kind === "unverified-host" && identity.observedHostPlatform === "macos-safari" && identity.browserName === "Safari" && !identity.engineName && identity.browserVersion === attestation.appVersion && identity.osVersion === attestation.osVersion && typeof identity.userAgent === "string" && /Version\/[\d.]+.*Safari\//u.test(identity.userAgent) && !/(?:Chrome|Chromium|CriOS|Edg|OPR)\//u.test(identity.userAgent) && preflight?.preflightVerified === true && preflight.preflightPageRuntimeAuthenticated === true && preflight.binding === "preflight-only-active-safari-page-runtime-nonce-challenge" && preflight.frontmostBundleId === "com.apple.Safari" && /^[a-f0-9]{64}$/.test(preflight.runToken ?? "") && preflight.safariVersion === attestation.appVersion && preflight.currentTabUrl === preflight.requestedPageUrl && preflight.currentTabUrl === `http://127.0.0.1:${new URL(preflight.currentTabUrl).port}/?run=${preflight.runToken}`, "matching Safari active-page preflight required");
    requireEvidence(report.assetDeliveryStatus === "controlled-loopback-fixture-snapshot" && report.executableIdentityStatus === "verified", "verified fixture snapshot required");
    requireEvidence(typeof attestation.buildDirectory === "string" && attestation.buildDirectory.length > 0, "retained Safari build directory required");
    verifyAppleProofRetainedBuildProvenance(report, readAppleProofRetainedBuildFromDirectory(attestation.buildDirectory));
  } else {
    requireEvidence(attestation.host === "capacitor-ios" && identity.kind === "unverified-host" && identity.observedHostPlatform === "capacitor-ios" && identity.capacitorPlatform === "ios"
      && identity.browserName === null && identity.browserVersion === null && identity.browserVersionSource === "not-independently-observed"
      && identity.engineName === undefined
      && identity.osName === null && identity.osVersion === null && identity.osVersionSource === "not-independently-observed"
      && identity.webkitVersion === null && identity.webkitVersionSource === "not-independently-observed"
      && typeof identity.userAgent === "string" && /AppleWebKit\/[\d.]+/u.test(identity.userAgent)
      && !/(?:Chrome|Chromium|CriOS|Edg|OPR)\//u.test(identity.userAgent)
      && identity.webkitUserAgentToken === identity.userAgent.match(/AppleWebKit\/([\d.]+)/u)?.[1]
      && identity.runtimeIdentitySource === "capacitor.getPlatform-and-navigator.userAgent", "unverified Capacitor iOS runtime identity required");
    requireEvidence(report.assetDeliveryStatus === "resource-observation-only" && report.executableIdentityStatus === "unverified", "native resource observation status required");
    requireEvidence(["device", "simulator"].includes(attestation.target) && typeof attestation.model === "string" && attestation.model.trim().length > 0, "Capacitor iOS and operator device inventory required");
    requireEvidence(typeof attestation.artifactPath === "string" && typeof attestation.bundleIdentifier === "string", "native artifact and bundle identifier required");
    nativeArtifact = verifyNativeIosArtifact(attestation.artifactPath, { bundleIdentifier: attestation.bundleIdentifier, version: attestation.appVersion, buildNumber: attestation.appBuild }, report.resourceObservations, attestation.target, report);
  }
  const observations = report.resourceObservations;
  for (const name of ["player", "worklet", "package"]) {
    const sha = mac ? report[`${name}Sha256`] : observations?.[name]?.sha256;
    const size = mac ? report[`${name}Size`] : observations?.[name]?.size;
    requireEvidence(/^[a-f0-9]{64}$/.test(sha ?? "") && Number.isSafeInteger(size) && size > 0 && observations?.[name]?.sha256 === sha && observations[name].size === size && (mac || nativeArtifact.resources[name].size === size), `missing or mismatched ${name} resource identity`);
  }
  requireEvidence(report.package?.sha256 === report.packageSha256 && report.package?.size === report.packageSize && /^[a-f0-9]{64}$/.test(report.buildManifestProvenance?.playerOriginalSha256 ?? "") && /^[a-f0-9]{64}$/.test(report.buildManifestProvenance?.workletOriginalSha256 ?? "") && Number.isSafeInteger(report.buildManifestProvenance?.workletPrefixBytes) && report.buildManifestProvenance.workletPrefixBytes > 0, "missing build provenance");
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
  return { status: "operator-attested", reportSha256: digest, host: attestation.host, operator: attestation.operator, osVersion: attestation.osVersion, osBuild: attestation.osBuild, appVersion: attestation.appVersion, appBuild: attestation.appBuild, ...(mac ? {} : { target: attestation.target, model: attestation.model, nativeArtifact }), captureBound: false, webkitEngineVersion: null, fixtures: validated.fixtures, unsupportedControl: validated.unsupportedControl };
}
