/** Repeat-generation test: publish twice, compare the manifest, parse it with the accepted parser and check the generator. */
import { createHash } from "node:crypto";
import { execFileSync } from "node:child_process";
import { cpSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { parsePackManifest } from "../../../../packages/editor-model/src/content-pack.ts";

const run = () => execFileSync(process.execPath, ["media/basic-demo/workbench/people-creatures/publish-library.mjs", "/tmp/tkr-people-creatures-pack/packs/people-creatures"], { encoding: "utf8" });
const hashCache = () => createHash("sha256").update(readFileSync("content/library/people-creatures/pack.json")).digest("hex");
const preserved = hashCache();
let missingStageRefused = false;
try { execFileSync(process.execPath, ["media/basic-demo/workbench/people-creatures/publish-library.mjs", "/tmp/tkr-stage-missing"], { encoding: "utf8", stdio: "pipe" }); }
catch { missingStageRefused = true; }
const preservedAfter = hashCache();
if (!missingStageRefused || preserved !== preservedAfter) throw new Error("missing staging did not preserve the existing pack");
let renameFailureRefused = false;
try { execFileSync(process.execPath, ["media/basic-demo/workbench/people-creatures/publish-library.mjs", "/tmp/tkr-people-creatures-pack/packs/people-creatures"], { encoding: "utf8", stdio: "pipe", env: { ...process.env, TKR_PUBLISH_SIMULATE_RENAME_FAILURE: "1" } }); }
catch { renameFailureRefused = true; }
const afterRenameFailure = hashCache();
if (!renameFailureRefused || preserved !== afterRenameFailure) throw new Error("rename failure did not preserve the existing pack");
rmSync("/tmp/tkr-stage-broken", { recursive: true, force: true });
cpSync("/tmp/tkr-people-creatures-pack/packs/people-creatures", "/tmp/tkr-stage-broken", { recursive: true });
rmSync("/tmp/tkr-stage-broken/Bitmap/characters/townsperson-villager/south-01.png");
let brokenFrameRefused = false;
try { execFileSync(process.execPath, ["media/basic-demo/workbench/people-creatures/publish-library.mjs", "/tmp/tkr-stage-broken"], { encoding: "utf8", stdio: "pipe" }); }
catch { brokenFrameRefused = true; }
const afterBrokenFrame = hashCache();
if (!brokenFrameRefused || preserved !== afterBrokenFrame) throw new Error("broken frame did not preserve the existing pack");
run();
const first = readFileSync("content/library/people-creatures/pack.json");
run();
const second = readFileSync("content/library/people-creatures/pack.json");
const sha = (b) => createHash("sha256").update(b).digest("hex");
const parsed = parsePackManifest(second.toString("utf8"));
const gate = execFileSync(process.execPath, ["tools/content/generate.mjs", "--check"], { encoding: "utf8" });
const report = { firstSha256: sha(first), secondSha256: sha(second), identical: first.equals(second), parser: parsed.ok ? "ok" : parsed.problems, generatorCheck: gate.trim().split("\n").at(-1), missingStageRefused, missingStagePreserved: preserved === preservedAfter, renameFailureRefused, renameFailurePreserved: preserved === afterRenameFailure, brokenFrameRefused, brokenFramePreserved: preserved === afterBrokenFrame };
mkdirSync("media/basic-demo/workbench/people-creatures/proof/install", { recursive: true });
writeFileSync("media/basic-demo/workbench/people-creatures/proof/install/publish-idempotent.json", JSON.stringify(report, null, 2) + "\n");
if (!first.equals(second) || !parsed.ok) throw new Error(JSON.stringify(report));
console.log(JSON.stringify(report, null, 2));
