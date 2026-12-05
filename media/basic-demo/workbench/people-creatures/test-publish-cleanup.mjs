/** Failure perturbation: a thrown contention assertion must still release/await the owner and remove its fixture. */
import { spawn } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const marker = join(mkdtempSync(`${tmpdir()}/tkr-cleanup-marker-`), "root");
const child = spawn(process.execPath, ["media/basic-demo/workbench/people-creatures/test-publish-idempotent.mjs"], { env: { ...process.env, TKR_PUBLISH_TEST_PERTURB_CLEANUP: "1", TKR_PUBLISH_TEST_ROOT_MARKER: marker } });
let stderr = "";
child.stderr.on("data", (chunk) => { stderr += chunk; });
const code = await new Promise((resolve) => child.on("close", resolve));
if (code === 0) throw new Error("perturbed run unexpectedly succeeded");
if (!existsSync(marker)) throw new Error("perturbed run did not report its fixture root");
const fixture = readFileSync(marker, "utf8").trim();
if (existsSync(fixture)) throw new Error(`perturbed run left its fixture behind: ${fixture}`);
if (!/perturbed after contender refusal/.test(stderr)) throw new Error(`perturbed run failed for the wrong reason: ${stderr}`);
rmSync(join(marker, ".."), { recursive: true, force: true });
console.log(JSON.stringify({ code, fixtureRemoved: true }));
