/** Repeat-generation test: publish twice, compare the manifest, parse it with the accepted parser and check the generator. */
import { createHash } from "node:crypto";
import { execFileSync } from "node:child_process";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { parsePackManifest } from "../../../../packages/editor-model/src/content-pack.ts";

const run = () => execFileSync(process.execPath, ["media/basic-demo/workbench/people-creatures/publish-library.mjs", "/tmp/tkr-people-creatures-pack/packs/people-creatures"], { encoding: "utf8" });
const hashCache = () => createHash("sha256").update(readFileSync("content/library/people-creatures/pack.json")).digest("hex");
const preserved = hashCache();
let missingStageRefused = false;
try { execFileSync(process.execPath, ["media/basic-demo/workbench/people-creatures/publish-library.mjs", "/tmp/tkr-stage-missing"], { encoding: "utf8", stdio: "pipe" }); }
catch { missingStageRefused = true; }
const preservedAfter = hashCache();
if (!missingStageRefused || preserved !== preservedAfter) throw new Error("missing staging did not preserve the existing pack");
run();
const first = readFileSync("content/library/people-creatures/pack.json");
run();
const second = readFileSync("content/library/people-creatures/pack.json");
const sha = (b) => createHash("sha256").update(b).digest("hex");
const parsed = parsePackManifest(second.toString("utf8"));
const gate = execFileSync(process.execPath, ["tools/content/generate.mjs", "--check"], { encoding: "utf8" });
const report = { firstSha256: sha(first), secondSha256: sha(second), identical: first.equals(second), parser: parsed.ok ? "ok" : parsed.problems, generatorCheck: gate.trim().split("\n").at(-1), missingStageRefused, missingStagePreserved: preserved === preservedAfter };
mkdirSync("media/basic-demo/workbench/people-creatures/proof/install", { recursive: true });
writeFileSync("media/basic-demo/workbench/people-creatures/proof/install/publish-idempotent.json", JSON.stringify(report, null, 2) + "\n");
if (!first.equals(second) || !parsed.ok) throw new Error(JSON.stringify(report));
console.log(JSON.stringify(report, null, 2));
