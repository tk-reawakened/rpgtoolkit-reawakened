import { existsSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { spawnSync } from "node:child_process";
import { createSf3GamePackages } from "./sf3-game-package.mjs";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..", "..");
const probe = join(root, "tools", "desktop", "probe-input.mjs");
const packages = createSf3GamePackages(root);
const cspProbe = join(root, "apps", "desktop", "sf3-csp-eval-probe.js");
let cspProbeCreated = false;
try {
  if (packages.error !== undefined) throw packages.error;
  if (existsSync(cspProbe)) throw new Error(`refusing to overwrite ${cspProbe}`);
  cspProbeCreated = true;
  writeFileSync(cspProbe, `try {
  new Function('return 1')();
  window.__desktopSf3EvalProbe = 'allowed';
} catch (error) {
  window.__desktopSf3EvalProbe = error instanceof EvalError ? 'blocked' : \`error:\${error.name}\`;
}
`);
  for (const [label, game] of [["SF3 under .sf2", packages.sf3], ["paired SF2", packages.sf2]]) {
    console.log(`Desktop production audio proof: ${label}`);
    const result = spawnSync(process.execPath, [probe, "--sf3-production", "--game", game], {
      cwd: root,
      stdio: "inherit",
      env: process.env,
    });
    if (result.error !== undefined) throw result.error;
    if (result.status !== 0) throw new Error(`${label} desktop production proof exited ${result.status ?? result.signal}`);
  }
} finally {
  if (cspProbeCreated) rmSync(cspProbe, { force: true, maxRetries: 10, retryDelay: 100 });
  rmSync(packages.directory, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
}
