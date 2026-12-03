import { createHash, randomUUID } from "node:crypto";
import { existsSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { spawnSync } from "node:child_process";
import { createSf3GamePackages } from "./sf3-game-package.mjs";
import { assertDesktopAudioEvidence } from "./sf3-proof-contract.mjs";
import { desktopWorkletProofPrefix } from "./worklet-proof-observer.mjs";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..", "..");
const probe = join(root, "tools", "desktop", "probe-input.mjs");
const packages = createSf3GamePackages(root);
const cspProbe = join(root, "apps", "desktop", "sf3-csp-eval-probe.js");
const worklet = join(root, "apps", "desktop", "audio-worklet.js");
const proofWorkletName = `audio-worklet-proof-${randomUUID()}.js`;
const proofWorklet = join(root, "apps", "desktop", proofWorkletName);
const proofWorkletUrl = `app://player/apps/desktop/${proofWorkletName}`;
let proofWorkletCreated = false;
let cspProbeCreated = false;
function pcmControlDistance(left, right) {
  if (!Array.isArray(left.normalizedRmsProfile) || left.normalizedRmsProfile.length === 0
    || left.normalizedRmsProfile.length !== right.normalizedRmsProfile?.length
    || !(left.rms > 0) || !(right.rms > 0)) return Number.POSITIVE_INFINITY;
  let profileError = 0;
  for (let index = 0; index < left.normalizedRmsProfile.length; index += 1) {
    const difference = left.normalizedRmsProfile[index] - right.normalizedRmsProfile[index];
    profileError += difference * difference;
  }
  const profileDistance = Math.sqrt(profileError / left.normalizedRmsProfile.length);
  return Math.hypot(Math.log(left.rms / right.rms), profileDistance);
}

function sameBankControlDistances(sf3Proof, sameBankProof, sf2Proof) {
  const sameBank = pcmControlDistance(sf3Proof.output, sameBankProof.output);
  const pairedBank = pcmControlDistance(sf3Proof.output, sf2Proof.output);
  if (sf3Proof.bank.sha256 !== sameBankProof.bank.sha256
    || sf3Proof.bank.bankSha !== sameBankProof.bank.bankSha
    || sf3Proof.midi.sha256 !== sameBankProof.midi.sha256
    || sf3Proof.output.sampleRate !== sameBankProof.output.sampleRate
    || sf3Proof.output.loopFrames !== sameBankProof.output.loopFrames
    || sameBank > 0.25 || pairedBank <= Math.max(0.1, sameBank * 3)) {
    throw new Error(`same-bank control did not bound repeat PCM variation below the SF3/SF2 distinction: ${JSON.stringify({
      sameBank, pairedBank, sf3BankSha256: sf3Proof.bank.sha256, repeatBankSha256: sameBankProof.bank.sha256,
      sf3MidiSha256: sf3Proof.midi.sha256, repeatMidiSha256: sameBankProof.midi.sha256,
    })}`);
  }
  return { sameBank, pairedBank };
}

try {
  if (packages.error !== undefined) throw packages.error;
  const originalWorklet = readFileSync(worklet);
  const proofPrefix = desktopWorkletProofPrefix();
  const proofPrefixLines = proofPrefix.toString().split("\n").length - 1;
  const servedWorklet = Buffer.concat([proofPrefix, originalWorklet]);
  const originalWorkletSha256 = createHash("sha256").update(originalWorklet).digest("hex");
  const servedOriginalPayloadSha256 = createHash("sha256").update(servedWorklet.subarray(proofPrefix.length)).digest("hex");
  if (servedOriginalPayloadSha256 !== originalWorkletSha256) throw new Error("proof worklet copy does not preserve the canonical worklet bytes");
  writeFileSync(proofWorklet, servedWorklet, { flag: "wx" });
  proofWorkletCreated = true;
  if (existsSync(cspProbe)) throw new Error(`refusing to overwrite ${cspProbe}`);
  cspProbeCreated = true;
  writeFileSync(cspProbe, `try {
  new Function('return 1')();
  window.__desktopSf3EvalProbe = 'allowed';
} catch (error) {
  window.__desktopSf3EvalProbe = error instanceof EvalError ? 'blocked' : \`error:\${error.name}\`;
}
`);
  const midiBytes = readFileSync(join(root, "packages", "core", "test", "fixtures", "audio", "files", "midi0-480-default-tempo.mid"));
  const expected = {
    bankAsset: "media/game.sf2",
    midiAsset: "media/vip - title2.mid",
    midiSha256: createHash("sha256").update(midiBytes).digest("hex"),
    proofWorkletUrl,
    originalWorkletSha256,
    servedOriginalPayloadSha256,
    proofPrefixLines,
  };
  const sf3BankBytes = readFileSync(join(root, "packages", "synth", "test", "fixtures", "test-minimal.sf3"));
  const sf2BankBytes = readFileSync(join(root, "media", "soundfonts", "TK-16.sf2"));
  const runs = [
    { label: "SF3 under .sf2", game: packages.sf3, bankKind: "sf3", bankBytes: sf3BankBytes },
    { label: "same-bank SF3 control", game: packages.sf3, bankKind: "sf3", bankBytes: sf3BankBytes },
    { label: "paired SF2", game: packages.sf2, bankKind: "sf2", bankBytes: sf2BankBytes },
  ];
  const proofs = [];
  const probeEnv = {
    ...process.env,
    TKR_DESKTOP_SF3_PROOF_WORKLET_URL: proofWorkletUrl,
    TKR_DESKTOP_SF3_ORIGINAL_WORKLET_SHA256: originalWorkletSha256,
    TKR_DESKTOP_SF3_SERVED_ORIGINAL_PAYLOAD_SHA256: servedOriginalPayloadSha256,
    TKR_DESKTOP_SF3_PROOF_PREFIX_LINES: String(proofPrefixLines),
  };
  for (const run of runs) {
    console.log(`Desktop production audio proof: ${run.label}`);
    const result = spawnSync(process.execPath, [probe, "--sf3-production", "--expected-bank", run.bankKind, "--game", run.game], {
      cwd: root,
      encoding: "utf8",
      env: probeEnv,
    });
    if (result.error !== undefined) throw result.error;
    if (result.stdout !== "") console.log(result.stdout.trim());
    if (result.stderr !== "") process.stderr.write(result.stderr);
    if (result.status !== 0) throw new Error(`${run.label} desktop production proof exited ${result.status ?? result.signal}`);
    let report;
    try {
      report = JSON.parse(result.stdout);
    } catch (error) {
      throw new Error(`${run.label} desktop production proof did not emit its JSON report: ${String(error)}`);
    }
    if (report.sf3Production === undefined) throw new Error(`${run.label} desktop production proof omitted evidence`);
    if (report.sf3Production.workletIdentity?.requestedUrl !== "app://player/apps/desktop/audio-worklet.js"
      || report.sf3Production.workletIdentity?.servedUrl !== proofWorkletUrl
      || report.sf3Production.workletIdentity?.canonicalSha256 !== originalWorkletSha256
      || report.sf3Production.workletIdentity?.servedOriginalPayloadSha256 !== originalWorkletSha256) {
      throw new Error(`${run.label} desktop proof did not preserve and identify the canonical/served worklet pair`);
    }
    proofs.push(report.sf3Production);
  }
  const [sf3Proof, sameBankProof, sf2Proof] = proofs;
  const controlDistances = sameBankControlDistances(sf3Proof, sameBankProof, sf2Proof);
  console.log(`Same-bank SF3 PCM variation ${controlDistances.sameBank.toFixed(6)}; paired SF3/SF2 PCM distance ${controlDistances.pairedBank.toFixed(6)}.`);
  for (const [index, run] of runs.entries()) {
    const pairedPcmSha256 = run.bankKind === "sf3" ? sf2Proof.output?.pcmSha256 : sf3Proof.output?.pcmSha256;
    assertDesktopAudioEvidence({
      ...proofs[index],
      pairedPcmSha256,
    }, {
      ...expected,
      sameBankPcmDistance: controlDistances.sameBank,
      pairedPcmDistance: controlDistances.pairedBank,
      bankSha256: createHash("sha256").update(run.bankBytes).digest("hex"),
    });
  }
  const swapped = spawnSync(process.execPath, [probe, "--sf3-production", "--expected-bank", "sf3", "--game", packages.sf2], {
    cwd: root, encoding: "utf8", env: probeEnv, maxBuffer: 16 * 1024 * 1024, timeout: 60_000,
  });
  if (swapped.error !== undefined) throw swapped.error;
  let swappedReport;
  try {
    swappedReport = JSON.parse(swapped.stdout);
  } catch (error) {
    throw new Error(`live swapped-bank negative control emitted no report: ${String(error)}`);
  }
  if (swapped.status === 0 || !String(swappedReport.error).includes("did not bind the packaged bank and game music cue in order")) {
    throw new Error(`live swapped-bank negative control did not reject the SF2 package against expected SF3 bytes: ${JSON.stringify(swappedReport)}`);
  }
  console.log("Live swapped-bank negative control rejected the paired SF2 game when expected SF3 bytes were supplied.");

  const missing = spawnSync(process.execPath, [probe, "--sf3-production", "--expected-bank", "sf3", "--game", packages.missing], {
    cwd: root, encoding: "utf8", env: { ...probeEnv, TKR_DESKTOP_SF3_MISSING_BANK_CONTROL: "1" },
    maxBuffer: 16 * 1024 * 1024, timeout: 60_000,
  });
  if (missing.error !== undefined) throw missing.error;
  let missingReport;
  try {
    missingReport = JSON.parse(missing.stdout);
  } catch (error) {
    throw new Error(`live missing-bank negative control emitted no report: ${String(error)}`);
  }
  const missingProof = missingReport.sf3Production;
  if (missing.status !== 0 || missingProof?.missingBankControl !== true
    || missingProof.bankEvidence?.traceComplete !== true || missingProof.bankEvidence?.traceCorrelated !== true
    || missingProof.bankEvidence?.expectedGameBankAbsent !== true
    || missingProof.bankEvidence?.diagnostic?.phaseAligned !== true
    || missingProof.bankEvidence?.diagnostic?.complete !== true
    || missingProof.bankEvidence?.diagnostic?.frames !== missingProof.bankEvidence?.diagnostic?.loopFrames
    || !Array.isArray(missingProof.bankEvidence?.requests) || !Array.isArray(missingProof.bankEvidence?.acceptances)
    || missingProof.workletIdentity?.canonicalSha256 !== originalWorkletSha256) {
    throw new Error(`live missing-bank negative control did not demonstrate absence of the expected game bank through its full-loop request/acceptance trace: ${JSON.stringify(missingReport)}`);
  }
  console.log("Live missing-bank negative control did not install the expected game bank bytes.");
} finally {
  if (proofWorkletCreated) rmSync(proofWorklet, { force: true, maxRetries: 10, retryDelay: 100 });
  if (cspProbeCreated) rmSync(cspProbe, { force: true, maxRetries: 10, retryDelay: 100 });
  rmSync(packages.directory, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
}
