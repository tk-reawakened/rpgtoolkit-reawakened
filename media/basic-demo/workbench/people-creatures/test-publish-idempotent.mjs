/** Repeat-generation test: publish twice, compare the manifest, parse it with the accepted parser and check the generator. */
import { createHash } from "node:crypto";
import { execFileSync, spawn } from "node:child_process";
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, renameSync, rmSync, statSync, writeFileSync } from "node:fs";
import { parsePackManifest } from "@tk-reawakened/editor-model/content-validator";
import { BinaryReader, readAnimation, readCharacter, writeAnimation } from "@tk-reawakened/core";
import { tmpdir } from "node:os";
import { join, dirname } from "node:path";

const shippedManifest = readFileSync("content/library/people-creatures/pack.json");
const testRoot = mkdtempSync("/tmp/tkr-publish-test-");
if (process.env.TKR_PUBLISH_TEST_ROOT_MARKER !== undefined) writeFileSync(process.env.TKR_PUBLISH_TEST_ROOT_MARKER, testRoot);
process.on("exit", () => rmSync(testRoot, { recursive: true, force: true }));
if (process.env.TKR_TEST_PERTURB_STAGING === "1") throw new Error("perturbed staging failure");
const stagingRoot = join(testRoot, "staging");
execFileSync(process.execPath, ["media/basic-demo/workbench/people-creatures/build-family-pack.mjs", stagingRoot], { encoding: "utf8" });
execFileSync(process.execPath, ["media/basic-demo/workbench/people-creatures/package-library.mjs", stagingRoot], { encoding: "utf8" });
const staging = join(stagingRoot, "packs/people-creatures");
const dest = join(testRoot, "content/library/people-creatures");
mkdirSync(dirname(dest), { recursive: true });
mkdirSync(join(testRoot, "packages/editor-model/src"), { recursive: true });
cpSync("content/library/people-creatures", dest, { recursive: true });
const destEnv = { TKR_PUBLISH_DEST: dest };
const run = (env = {}) => execFileSync(process.execPath, ["media/basic-demo/workbench/people-creatures/publish-library.mjs", staging], { encoding: "utf8", env: { ...process.env, ...destEnv, ...env } });


const treeHash = () => {
  const root = dest;
  const lines = [];
  const walk = (dir) => { for (const name of readdirSync(dir)) { const p = `${dir}/${name}`; if (statSync(p).isDirectory()) walk(p); else lines.push(`${p}:${createHash("sha256").update(readFileSync(p)).digest("hex")}`); } };
  walk(root); return createHash("sha256").update(lines.sort().join("\n")).digest("hex");
};
const preserved = treeHash();
let missingStageRefused = false;
try { execFileSync(process.execPath, ["media/basic-demo/workbench/people-creatures/publish-library.mjs", "/tmp/tkr-stage-missing"], { encoding: "utf8", stdio: "pipe", env: { ...process.env, ...destEnv } }); }
catch { missingStageRefused = true; }
const preservedAfter = treeHash();
if (!missingStageRefused || preserved !== preservedAfter) throw new Error("missing staging did not preserve the existing pack");
let renameFailureRefused = false;
try { execFileSync(process.execPath, ["media/basic-demo/workbench/people-creatures/publish-library.mjs", staging], { encoding: "utf8", stdio: "pipe", env: { ...process.env, ...destEnv, TKR_PUBLISH_DELETE_TEMP_BEFORE_SWAP: "1" } }); }
catch { renameFailureRefused = true; }
const afterRenameFailure = treeHash();
if (!renameFailureRefused || preserved !== afterRenameFailure) throw new Error("actual rename failure did not preserve every byte of the existing pack");
renameSync(dest, `${dest}.old`);
let interruptedRefused = false;
try { execFileSync(process.execPath, ["media/basic-demo/workbench/people-creatures/publish-library.mjs", "/tmp/tkr-stage-missing"], { encoding: "utf8", stdio: "pipe", env: { ...process.env, ...destEnv } }); }
catch { interruptedRefused = true; }
const afterInterrupted = treeHash();
if (!interruptedRefused || preserved !== afterInterrupted) throw new Error("interrupted state was not recovered byte-for-byte");
const refusal = (stage) => {
  try { execFileSync(process.execPath, ["media/basic-demo/workbench/people-creatures/publish-library.mjs", stage], { encoding: "utf8", stdio: "pipe", env: { ...process.env, ...destEnv } }); }
  catch (error) { return String(error.stderr ?? ""); }
  return null;
};
const brokenStage = join(testRoot, "stage-broken");
mkdirSync(brokenStage);
cpSync(staging, brokenStage, { recursive: true });
rmSync(`${brokenStage}/Bitmap/characters/townsperson-villager/south-01.png`);
const brokenFrameRefusal = refusal(brokenStage);
const brokenFrameRefused = brokenFrameRefusal !== null;
const afterBrokenFrame = treeHash();
if (!brokenFrameRefused || preserved !== afterBrokenFrame) throw new Error("broken frame did not preserve the existing pack");
const reorderedStage = join(testRoot, "stage-reordered");
mkdirSync(reorderedStage);
cpSync(staging, reorderedStage, { recursive: true });
const reorderPath = `${reorderedStage}/Misc/characters/townsperson-villager/walk-east.anm`;
const reorderAnm = readAnimation(new BinaryReader(readFileSync(reorderPath), reorderPath));
if (!reorderAnm.ok) throw new Error(reorderAnm.error.message);
const reversed = writeAnimation({ ...reorderAnm.value, frames: [...reorderAnm.value.frames].reverse(), residue: new Uint8Array() });
if (!reversed.ok) throw new Error(reversed.error.message);
writeFileSync(reorderPath, reversed.value);
const reorderedRefusal = refusal(reorderedStage);
const afterReordered = treeHash();
if (reorderedRefusal === null || preserved !== afterReordered) throw new Error("reordered staged frames were not rejected");
const reorderedDiagnostic = "staged gait clip frame order mismatch for Misc/characters/townsperson-villager/walk-east.anm frame 1";
if (!reorderedRefusal.includes(reorderedDiagnostic)) throw new Error(`reordered frames failed for the wrong reason: ${reorderedRefusal}`);
const duplicateStage = join(testRoot, "stage-duplicated");
mkdirSync(duplicateStage);
cpSync(staging, duplicateStage, { recursive: true });
const duplicatePath = `${duplicateStage}/Misc/characters/townsperson-villager/walk-east.anm`;
const duplicateAnm = readAnimation(new BinaryReader(readFileSync(duplicatePath), duplicatePath));
if (!duplicateAnm.ok) throw new Error(duplicateAnm.error.message);
const duplicated = writeAnimation({ ...duplicateAnm.value, frames: [duplicateAnm.value.frames[0], duplicateAnm.value.frames[0], ...duplicateAnm.value.frames.slice(2)], residue: new Uint8Array() });
if (!duplicated.ok) throw new Error(duplicated.error.message);
writeFileSync(duplicatePath, duplicated.value);
const duplicateRefusal = refusal(duplicateStage);
const afterDuplicate = treeHash();
if (duplicateRefusal === null || preserved !== afterDuplicate) throw new Error("duplicated staged frames were not rejected");
const duplicateDiagnostic = "staged gait clip frame order mismatch for Misc/characters/townsperson-villager/walk-east.anm frame 2";
if (!duplicateRefusal.includes(duplicateDiagnostic)) throw new Error(`duplicated frames failed for the wrong reason: ${duplicateRefusal}`);
const delayedStage = join(testRoot, "stage-delayed");
mkdirSync(delayedStage);
cpSync(staging, delayedStage, { recursive: true });
const delayedPath = `${delayedStage}/Misc/characters/townsperson-villager/walk-east.anm`;
const delayedAnm = readAnimation(new BinaryReader(readFileSync(delayedPath), delayedPath));
if (!delayedAnm.ok) throw new Error(delayedAnm.error.message);
const delayed = writeAnimation({ ...delayedAnm.value, delay: 0.12, residue: new Uint8Array() });
if (!delayed.ok) throw new Error(delayed.error.message);
writeFileSync(delayedPath, delayed.value);
const delayedRefusal = refusal(delayedStage);
const afterDelayed = treeHash();
if (delayedRefusal === null || preserved !== afterDelayed) throw new Error("wrong staged delay was not rejected");
const delayedDiagnostic = "staged gait clip delay mismatch for Misc/characters/townsperson-villager/walk-east.anm";
if (!delayedRefusal.includes(delayedDiagnostic)) throw new Error(`wrong delay failed for the wrong reason: ${delayedRefusal}`);
const runExit = (env = {}) => new Promise((resolve, reject) => {
  const child = spawn(process.execPath, ["media/basic-demo/workbench/people-creatures/publish-library.mjs", staging], { env: { ...process.env, ...destEnv, ...env } });
  let stderr = "";
  child.stderr.on("data", (chunk) => { stderr += chunk; });
  child.on("error", reject);
  child.on("close", (code) => resolve({ code, stderr }));
});
const runAsync = async (env = {}) => { const result = await runExit(env); if (result.code !== 0) throw new Error(result.stderr || `publisher exited ${result.code}`); };
writeFileSync(`${dest}.lock`, JSON.stringify({ pid: 999999, token: "stale-test" }));
const staleContenders = await Promise.all([runExit({ TKR_PUBLISH_LOCK_WAIT_MS: "2000" }), runExit({ TKR_PUBLISH_LOCK_WAIT_MS: "2000" })]);
const staleLockRefused = staleContenders.every((result) => result.code !== 0 && /Fail closed/.test(result.stderr));
const staleLockPreserved = existsSync(`${dest}.lock`) && preserved === treeHash();
if (!staleLockRefused || !staleLockPreserved) throw new Error("stale lock was not fail-closed for both contenders");
rmSync(`${dest}.lock`, { force: true });
run();
const staleLockRecovered = !existsSync(`${dest}.lock`);
if (!staleLockRecovered) throw new Error("manual stale-lock recovery did not publish");
const beforeOwner = treeHash();
const ready = join(testRoot, "owner-ready");
const release = join(testRoot, "owner-release");
let ownerRun = null;
let ownerResult = null;
let contenderRefusedWhileHeld = false;
try {
  ownerRun = runExit({ TKR_PUBLISH_TEST_READY_FILE: ready, TKR_PUBLISH_TEST_RELEASE_FILE: release }).then((result) => {
    if (process.env.TKR_PUBLISH_TEST_OWNER_EXIT_MARKER !== undefined) writeFileSync(process.env.TKR_PUBLISH_TEST_OWNER_EXIT_MARKER, "owner-exited");
    return result;
  });
  for (let attempt = 0; attempt < 100 && !existsSync(ready); attempt += 1) await new Promise((resolve) => setTimeout(resolve, 50));
  if (!existsSync(ready)) throw new Error("owner never signalled that it held the lock");
  const contenderWhileHeld = await runExit({ TKR_PUBLISH_LOCK_WAIT_MS: "0" });
  contenderRefusedWhileHeld = contenderWhileHeld.code !== 0 && /Fail closed/.test(contenderWhileHeld.stderr);
  const duringHold = treeHash();
  if (!contenderRefusedWhileHeld || duringHold !== beforeOwner) throw new Error(`contender did not fail closed while the owner held the lock: code=${contenderWhileHeld.code}`);
  if (process.env.TKR_PUBLISH_TEST_PERTURB_CLEANUP === "1") throw new Error("perturbed after contender refusal");
  writeFileSync(release, "release");
  ownerResult = await ownerRun;
  if (ownerResult.code !== 0) throw new Error(ownerResult.stderr || "owner publication failed");
} finally {
  if (!existsSync(release)) writeFileSync(release, "cleanup");
  if (ownerRun !== null && ownerResult === null) {
    try { await ownerRun; } catch {}
  }
}
await runAsync();
const contenderSucceededAfterRelease = !existsSync(`${dest}.lock`) && existsSync(`${dest}/pack.json`);
if (!contenderSucceededAfterRelease) throw new Error("contender did not publish after lock release");
if (existsSync(`${dest}.lock`)) throw new Error("a publisher left its lock behind");
if (readdirSync(dirname(dest)).some((name) => name.startsWith(".people-creatures-build-"))) throw new Error("a publisher left private scratch behind");
const concurrent = parsePackManifest(readFileSync(`${dest}/pack.json`, "utf8"));
if (!concurrent.ok) throw new Error("concurrent publication left an invalid pack");
run();
const first = readFileSync(`${dest}/pack.json`);
run();
const second = readFileSync(`${dest}/pack.json`);
const sha = (b) => createHash("sha256").update(b).digest("hex");
const parsed = parsePackManifest(second.toString("utf8"));
const published = JSON.parse(second.toString("utf8"));
const publishedFiles = new Map(published.files.map((file) => [file.path, file]));
for (const name of ["pip-tonic-toss.spc", "destiny-signal-burst.spc", "shopkeeper-coin-toss.spc", "courier-parcel-drop.spc"]) {
  const path = `SpcMove/${name}`;
  if (publishedFiles.get(path)?.source !== "procedural-special-moves") throw new Error(`published special move lacks its procedural source: ${path}`);
  if (!readFileSync(`${dest}/files/${path}`).equals(readFileSync(`media/basic-demo/SpcMove/${name}`))) throw new Error(`published special move differs from its source: ${path}`);
}
const courierPath = "Chrs/people/townsperson-courier.tem";
const courier = readCharacter(new BinaryReader(readFileSync(`${dest}/files/${courierPath}`), courierPath));
if (!courier.ok) throw new Error(`published Courier character is unreadable: ${courier.error.message}`);
if (courier.value.specialMoves[1]?.file !== "courier-parcel-drop.spc") throw new Error("published Courier character lost its editor-visible slot-1 special move");
if (courier.value.specialMoveCategory !== "Skills" || courier.value.hasSpecialMoves !== 0) throw new Error("published Courier character lost its special-menu metadata");
execFileSync(process.execPath, ["tools/content/generate.mjs", "--root", testRoot], { encoding: "utf8" });
const gate = execFileSync(process.execPath, ["tools/content/generate.mjs", "--check", "--root", testRoot], { encoding: "utf8" });
if (gate.trim() !== "content:generate ok") throw new Error(`private fixture generator check failed: ${gate}`);
const report = { firstSha256: sha(first), secondSha256: sha(second), identical: first.equals(second), parser: parsed.ok ? "ok" : parsed.problems, generatorCheck: gate.trim().split("\n").at(-1), matchesShippedManifest: readFileSync(`${dest}/pack.json`).equals(shippedManifest), shippedManifestSha256: sha(shippedManifest), freshManifestSha256: sha(readFileSync(`${dest}/pack.json`)), delayedRefused: delayedRefusal !== null, delayedPreserved: preserved === afterDelayed, delayedDiagnostic: delayedRefusal?.includes(delayedDiagnostic) ?? false, missingStageRefused, missingStagePreserved: preserved === preservedAfter, actualRenameFailureRefused: renameFailureRefused, actualRenameFailurePreserved: preserved === afterRenameFailure, interruptedRecovered: preserved === afterInterrupted, brokenFrameRefused, brokenFramePreserved: preserved === afterBrokenFrame, reorderedRefused: reorderedRefusal !== null, reorderedPreserved: preserved === afterReordered, reorderedDiagnostic: reorderedRefusal?.includes(reorderedDiagnostic) ?? false, duplicatedRefused: duplicateRefusal !== null, duplicatedPreserved: preserved === afterDuplicate, duplicatedDiagnostic: duplicateRefusal?.includes(duplicateDiagnostic) ?? false, staleLockRefused, staleLockPreserved, staleLockRecovered, contenderRefusedWhileHeld, contenderSucceededAfterRelease, concurrentPublication: concurrent.ok ? "valid" : concurrent.problems };
mkdirSync("media/basic-demo/workbench/people-creatures/proof/install", { recursive: true });
writeFileSync("media/basic-demo/workbench/people-creatures/proof/install/publish-idempotent.json", JSON.stringify(report, null, 2) + "\n");
const matchesShippedManifest = readFileSync(`${dest}/pack.json`).equals(shippedManifest);
if (!matchesShippedManifest) throw new Error(`fresh publish manifest differs from the shipped reviewed manifest: ${sha(readFileSync(`${dest}/pack.json`))} vs ${sha(shippedManifest)}`);
if (!first.equals(second) || !parsed.ok) throw new Error(JSON.stringify(report));
console.log(JSON.stringify(report, null, 2));
rmSync(testRoot, { recursive: true, force: true });
