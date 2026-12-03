import { createHash } from "node:crypto";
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
let originalWorklet = null;
let workletInstrumented = false;
let cspProbeCreated = false;
try {
  if (packages.error !== undefined) throw packages.error;
  if (!existsSync(worklet)) throw new Error(`desktop worklet bundle is missing: ${worklet}`);
  originalWorklet = readFileSync(worklet);
  writeFileSync(worklet, Buffer.concat([desktopWorkletProofPrefix(), originalWorklet]));
  workletInstrumented = true;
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
  };
  const runs = [
    { label: "SF3 under .sf2", game: packages.sf3, bankKind: "sf3",
      bankBytes: readFileSync(join(root, "packages", "synth", "test", "fixtures", "test-minimal.sf3")) },
    { label: "paired SF2", game: packages.sf2, bankKind: "sf2",
      bankBytes: readFileSync(join(root, "media", "soundfonts", "TK-16.sf2")) },
  ];
  const proofs = [];
  for (const run of runs) {
    console.log(`Desktop production audio proof: ${run.label}`);
    const result = spawnSync(process.execPath, [probe, "--sf3-production", "--expected-bank", run.bankKind, "--game", run.game], {
      cwd: root,
      encoding: "utf8",
      env: process.env,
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
    proofs.push(report.sf3Production);
  }
  for (const [index, run] of runs.entries()) {
    const pairedPcmSha256 = proofs[1 - index].output?.pcmSha256;
    assertDesktopAudioEvidence({
      ...proofs[index],
      pairedPcmSha256,
    }, {
      ...expected,
      bankSha256: createHash("sha256").update(run.bankBytes).digest("hex"),
    });
  }
} finally {
  if (workletInstrumented && originalWorklet !== null) writeFileSync(worklet, originalWorklet);
  if (cspProbeCreated) rmSync(cspProbe, { force: true, maxRetries: 10, retryDelay: 100 });
  rmSync(packages.directory, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
}
