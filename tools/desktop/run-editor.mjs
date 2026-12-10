// Launch the built desktop editor and leave it open: `pnpm editor:run [--project <folder>]`.

import { spawn } from "node:child_process";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { electronBinary } from "./electron-binary.mjs";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..", "..");
const child = spawn(electronBinary(), [join(root, "packages", "host-desktop", "dist"), ...process.argv.slice(2)], {
  stdio: "inherit",
  env: {
    ...process.env,
    // The npm-installed Electron binary has no configured SUID sandbox helper on Linux; set the variable to override.
    ...(process.platform === "linux" && process.env.ELECTRON_DISABLE_SANDBOX === undefined ? { ELECTRON_DISABLE_SANDBOX: "1" } : {}),
  },
});
child.on("exit", (code) => process.exit(code ?? 1));
