/** Failure perturbation: a thrown contention assertion must still release/await the owner and remove its fixture. */
import { spawn, execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const markerDir = mkdtempSync(`${tmpdir()}/tkr-cleanup-marker-`);
const marker = join(markerDir, "root");
const ownerExit = `${marker}.owner-exited`;
const child = spawn(process.execPath, ["media/basic-demo/workbench/people-creatures/test-publish-idempotent.mjs"], { env: { ...process.env, TKR_PUBLISH_TEST_PERTURB_CLEANUP: "1", TKR_PUBLISH_TEST_ROOT_MARKER: marker, TKR_PUBLISH_TEST_OWNER_EXIT_MARKER: ownerExit } });
let stderr = "";
child.stderr.on("data", (chunk) => { stderr += chunk; });
const code = await new Promise((resolve) => child.on("close", resolve));
if (code === 0) throw new Error("perturbed run unexpectedly succeeded");
if (!existsSync(marker)) throw new Error("perturbed run did not report its fixture root");
const fixture = readFileSync(marker, "utf8").trim();
if (existsSync(fixture)) throw new Error(`perturbed run left its fixture behind: ${fixture}`);
if (!existsSync(ownerExit)) throw new Error("owner was not awaited before fixture removal");
const before = ["content/catalog.json", "packages/editor-model/src/bundled-content.generated.ts"].map((path) => createHash("sha256").update(readFileSync(path)).digest("hex"));
for (const args of [["--root"], ["--root", ""], ["--root", "--check"]]) { try { execFileSync(process.execPath, ["tools/content/generate.mjs", ...args], { stdio: "pipe" }); throw new Error(`malformed root accepted: ${args.join(" ")}`); } catch (error) { if (error.status !== 2) throw error; } }
const after = ["content/catalog.json", "packages/editor-model/src/bundled-content.generated.ts"].map((path) => createHash("sha256").update(readFileSync(path)).digest("hex"));
if (before.join() !== after.join()) throw new Error("malformed root changed checkout outputs");
if (!/perturbed after contender refusal/.test(stderr)) throw new Error(`perturbed run failed for the wrong reason: ${stderr}`);
const stagingMarkerDir = mkdtempSync(`${tmpdir()}/tkr-cleanup-staging-marker-`);
const stagingMarker = join(stagingMarkerDir, "root");
const stagingChild = spawn(process.execPath, ["media/basic-demo/workbench/people-creatures/test-publish-idempotent.mjs"], { env: { ...process.env, TKR_TEST_PERTURB_STAGING: "1", TKR_PUBLISH_TEST_ROOT_MARKER: stagingMarker } });
let stagingStderr = "";
stagingChild.stderr.on("data", (chunk) => { stagingStderr += chunk; });
const stagingCode = await new Promise((resolve) => stagingChild.on("close", resolve));
if (stagingCode === 0) throw new Error("perturbed staging run unexpectedly succeeded");
if (!/perturbed staging failure/.test(stagingStderr)) throw new Error(`staging perturbation failed for the wrong reason: ${stagingStderr}`);
if (!existsSync(stagingMarker)) throw new Error("perturbed staging run did not report its fixture root");
const stagingFixture = readFileSync(stagingMarker, "utf8").trim();
if (existsSync(stagingFixture)) throw new Error(`perturbed staging run left its fixture behind: ${stagingFixture}`);
rmSync(markerDir, { recursive: true, force: true });
rmSync(stagingMarkerDir, { recursive: true, force: true });
console.log(JSON.stringify({ code, fixtureRemoved: true, stagingCode, stagingFixtureRemoved: true }));
