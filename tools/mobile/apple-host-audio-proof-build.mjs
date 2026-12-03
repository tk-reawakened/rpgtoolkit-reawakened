import { spawnSync } from "node:child_process";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const root = resolve(here, "..", "..");
const output = join(root, "artifacts", "mobile-apple-proof");
const packageBuild = spawnSync(process.execPath, [join(here, "sf3-proof-package.mjs"), "--out", output], {
  cwd: root, stdio: "inherit",
});
if (packageBuild.status !== 0) process.exit(packageBuild.status ?? 1);
const build = spawnSync(process.execPath, [join(here, "build.mjs")], {
  cwd: root,
  stdio: "inherit",
  env: {
    ...process.env,
    MOBILE_APPLE_PROOF: "1",
    MOBILE_PROVENANCE_INSTRUMENT: "1",
    MOBILE_PROOF_PACKAGE: join(output, "demo.tpk"),
  },
});
process.exit(build.status ?? 1);
