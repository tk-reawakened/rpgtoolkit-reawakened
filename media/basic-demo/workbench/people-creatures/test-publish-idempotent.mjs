/** Repeat-generation test: publish twice, compare the manifest, parse it with the accepted parser and check the generator. */
import { createHash } from "node:crypto";
import { execFileSync, spawn } from "node:child_process";
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, renameSync, rmSync, statSync, writeFileSync } from "node:fs";
import { parsePackManifest } from "../../../../packages/editor-model/src/content-pack.ts";
import { tmpdir } from "node:os";

const run = () => execFileSync(process.execPath, ["media/basic-demo/workbench/people-creatures/publish-library.mjs", "/tmp/tkr-people-creatures-pack/packs/people-creatures"], { encoding: "utf8" });
if (!existsSync("content/library/people-creatures") && existsSync("content/library/people-creatures.old")) renameSync("content/library/people-creatures.old", "content/library/people-creatures");
const treeHash = () => {
  const root = "content/library/people-creatures";
  const lines = [];
  const walk = (dir) => { for (const name of readdirSync(dir)) { const p = `${dir}/${name}`; if (statSync(p).isDirectory()) walk(p); else lines.push(`${p}:${createHash("sha256").update(readFileSync(p)).digest("hex")}`); } };
  walk(root); return createHash("sha256").update(lines.sort().join("\n")).digest("hex");
};
for (const name of readdirSync("content/library")) if (name.startsWith(".people-creatures-build-")) rmSync(`content/library/${name}`, { recursive: true, force: true });
const preserved = treeHash();
let missingStageRefused = false;
try { execFileSync(process.execPath, ["media/basic-demo/workbench/people-creatures/publish-library.mjs", "/tmp/tkr-stage-missing"], { encoding: "utf8", stdio: "pipe" }); }
catch { missingStageRefused = true; }
const preservedAfter = treeHash();
if (!missingStageRefused || preserved !== preservedAfter) throw new Error("missing staging did not preserve the existing pack");
let renameFailureRefused = false;
try { execFileSync(process.execPath, ["media/basic-demo/workbench/people-creatures/publish-library.mjs", "/tmp/tkr-people-creatures-pack/packs/people-creatures"], { encoding: "utf8", stdio: "pipe", env: { ...process.env, TKR_PUBLISH_DELETE_TEMP_BEFORE_SWAP: "1" } }); }
catch { renameFailureRefused = true; }
const afterRenameFailure = treeHash();
if (!renameFailureRefused || preserved !== afterRenameFailure) throw new Error("actual rename failure did not preserve every byte of the existing pack");
renameSync("content/library/people-creatures", "content/library/people-creatures.old");
let interruptedRefused = false;
try { execFileSync(process.execPath, ["media/basic-demo/workbench/people-creatures/publish-library.mjs", "/tmp/tkr-stage-missing"], { encoding: "utf8", stdio: "pipe" }); }
catch { interruptedRefused = true; }
const afterInterrupted = treeHash();
if (!interruptedRefused || preserved !== afterInterrupted) throw new Error("interrupted state was not recovered byte-for-byte");
const brokenStage = mkdtempSync(`${tmpdir()}/tkr-stage-broken-`);
cpSync("/tmp/tkr-people-creatures-pack/packs/people-creatures", brokenStage, { recursive: true });
rmSync(`${brokenStage}/Bitmap/characters/townsperson-villager/south-01.png`);
let brokenFrameRefused = false;
try { execFileSync(process.execPath, ["media/basic-demo/workbench/people-creatures/publish-library.mjs", brokenStage], { encoding: "utf8", stdio: "pipe" }); }
catch { brokenFrameRefused = true; }
const afterBrokenFrame = treeHash();
if (!brokenFrameRefused || preserved !== afterBrokenFrame) throw new Error("broken frame did not preserve the existing pack");
rmSync(brokenStage, { recursive: true, force: true });
const runExit = (env = {}) => new Promise((resolve, reject) => {
  const child = spawn(process.execPath, ["media/basic-demo/workbench/people-creatures/publish-library.mjs", "/tmp/tkr-people-creatures-pack/packs/people-creatures"], { env: { ...process.env, ...env } });
  let stderr = "";
  child.stderr.on("data", (chunk) => { stderr += chunk; });
  child.on("error", reject);
  child.on("close", (code) => resolve({ code, stderr }));
});
const runAsync = async (env = {}) => { const result = await runExit(env); if (result.code !== 0) throw new Error(result.stderr || `publisher exited ${result.code}`); };
writeFileSync("content/library/people-creatures.lock", JSON.stringify({ pid: 999999, token: "stale-test" }));
const staleContenders = await Promise.all([runExit({ TKR_PUBLISH_LOCK_WAIT_MS: "2000" }), runExit({ TKR_PUBLISH_LOCK_WAIT_MS: "2000" })]);
const staleLockRefused = staleContenders.every((result) => result.code !== 0);
const staleLockPreserved = existsSync("content/library/people-creatures.lock") && preserved === treeHash();
if (!staleLockRefused || !staleLockPreserved) throw new Error("stale lock was not fail-closed for both contenders");
rmSync("content/library/people-creatures.lock", { force: true });
run();
const staleLockRecovered = !existsSync("content/library/people-creatures.lock");
if (!staleLockRecovered) throw new Error("manual stale-lock recovery did not publish");
const contentionStart = Date.now();
const firstContender = runAsync({ TKR_PUBLISH_TEST_HOLD_MS: "1500" });
await new Promise((resolve) => setTimeout(resolve, 300));
const duringHold = treeHash();
if (duringHold !== preserved) throw new Error("second publisher entered the critical section while the first held the lock");
const secondContender = runAsync();
await Promise.all([firstContender, secondContender]);
const contentionWaited = Date.now() - contentionStart >= 1400;
if (!contentionWaited) throw new Error("contending publisher did not wait for the live lock");
if (existsSync("content/library/people-creatures.lock")) throw new Error("a publisher left its lock behind");
if (readdirSync("content/library").some((name) => name.startsWith(".people-creatures-build-"))) throw new Error("a publisher left private scratch behind");
const concurrent = parsePackManifest(readFileSync("content/library/people-creatures/pack.json", "utf8"));
if (!concurrent.ok) throw new Error("concurrent publication left an invalid pack");
run();
const first = readFileSync("content/library/people-creatures/pack.json");
run();
const second = readFileSync("content/library/people-creatures/pack.json");
const sha = (b) => createHash("sha256").update(b).digest("hex");
const parsed = parsePackManifest(second.toString("utf8"));
const gate = execFileSync(process.execPath, ["tools/content/generate.mjs", "--check"], { encoding: "utf8" });
const report = { firstSha256: sha(first), secondSha256: sha(second), identical: first.equals(second), parser: parsed.ok ? "ok" : parsed.problems, generatorCheck: gate.trim().split("\n").at(-1), missingStageRefused, missingStagePreserved: preserved === preservedAfter, actualRenameFailureRefused: renameFailureRefused, actualRenameFailurePreserved: preserved === afterRenameFailure, interruptedRecovered: preserved === afterInterrupted, brokenFrameRefused, brokenFramePreserved: preserved === afterBrokenFrame, staleLockRefused, staleLockPreserved, staleLockRecovered, contentionWaited, concurrentPublication: concurrent.ok ? "valid" : concurrent.problems };
mkdirSync("media/basic-demo/workbench/people-creatures/proof/install", { recursive: true });
writeFileSync("media/basic-demo/workbench/people-creatures/proof/install/publish-idempotent.json", JSON.stringify(report, null, 2) + "\n");
if (!first.equals(second) || !parsed.ok) throw new Error(JSON.stringify(report));
console.log(JSON.stringify(report, null, 2));
