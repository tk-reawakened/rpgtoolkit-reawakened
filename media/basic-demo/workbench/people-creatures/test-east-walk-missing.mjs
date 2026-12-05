/** Ensure a missing actor blit after capture starts fails the installed east proof. */
import { spawn } from "node:child_process";
const child = spawn(process.execPath, ["media/basic-demo/workbench/people-creatures/east-walk-installed-proof.mjs", "content/library/people-creatures"], { env: { ...process.env, TKR_EAST_TEST_PERTURB_MISSING: "1" } });
let stderr = "";
child.stderr.on("data", (chunk) => { stderr += chunk; });
const code = await new Promise((resolve) => child.on("close", resolve));
if (code === 0) throw new Error("missing-blit perturbation unexpectedly passed");
if (!/perturbed missing actor blit/.test(stderr)) throw new Error(`wrong failure: ${stderr}`);
console.log(JSON.stringify({ code, failedClosed: true }));
