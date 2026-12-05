// The shared generated-content gate for distribution builds (#4579).
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";

const GENERATOR = fileURLToPath(new URL("./generate.mjs", import.meta.url));

/** Throw an actionable error unless `root`'s catalog and embedded bundle are exactly what its packs generate. */
export function assertContentCurrent(root, label) {
  const run = spawnSync(process.execPath, [GENERATOR, "--check"], { env: { ...process.env, TKR_CONTENT_ROOT: root }, encoding: "utf8" });
  if (run.status !== 0) {
    throw new Error(`${label}: generated content is out of date. Run node tools/content/generate.mjs.\n${(run.stderr || run.stdout || "").trim()}`);
  }
}
