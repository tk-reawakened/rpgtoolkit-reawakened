// Package the built desktop editor as the OS artefact people install: a macOS `.app` plus dmg/zip, a Windows NSIS
// installer plus portable exe, or a Linux AppImage. Unsigned test builds only: signing, notarisation, updates and
// publication belong to entry 15.8, so signing is disabled explicitly and nothing is ever published.
//
//   node tools/desktop/package-editor.mjs                 package packages/host-desktop/dist for this OS
//   node tools/desktop/package-editor.mjs --platform linux
//
// The renderer, main process and preload come from tools/desktop/build-editor.mjs; `pnpm editor:package` runs that build
// first, and this script never rebuilds it.

import { execFileSync } from "node:child_process";
import { existsSync, readFileSync, readdirSync, rmSync, statSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

import { inventoryComplete, scanArtefact } from "../licences/desktop-inventory.mjs";

const here = dirname(fileURLToPath(import.meta.url));
const root = resolve(here, "..", "..");
const editor = join(root, "packages", "host-desktop");
const dist = join(editor, "dist");
const output = join(editor, "dist-package");

const platforms = {
  linux: { flag: "--linux", installers: [".AppImage"], expected: 1, payload: "linux-unpacked" },
  darwin: { flag: "--mac", installers: [".dmg", ".zip"], expected: 2, payload: "mac" },
  win32: { flag: "--win", installers: [".exe"], expected: 2, payload: "win-unpacked" },
};

const argv = process.argv.slice(2);
const platformIndex = argv.indexOf("--platform");
const platform = platformIndex === -1 ? process.platform : argv[platformIndex + 1];
const target = platforms[platform];
if (target === undefined) {
  console.error(`unsupported platform '${platform}': expected linux, darwin or win32`);
  process.exit(2);
}

if (!existsSync(join(dist, "main.js"))) {
  console.error("packages/host-desktop/dist/main.js is missing: run `pnpm editor:build` first");
  process.exit(1);
}

// A stale output directory would let yesterday's installer pass for today's; rebuild it from nothing.
rmSync(output, { recursive: true, force: true });

const { devDependencies } = JSON.parse(readFileSync(join(root, "package.json"), "utf8"));
const electronVersion = devDependencies.electron;
if (typeof electronVersion !== "string") {
  console.error("package.json has no pinned electron devDependency; the packaged shell would be undefined");
  process.exit(1);
}

// `afterPack` and the inventory reader run in this process, so the Electron version the app is wrapped in is pinned here
// rather than inferred from the app directory (whose package.json is the editor's own, not the workspace's).
execFileSync(
  process.execPath,
  [
    join(root, "node_modules", "electron-builder", "cli.js"),
    "--config",
    join(here, "editor-package.json"),
    "--publish",
    "never",
    `-c.electronVersion=${electronVersion}`,
    target.flag,
  ],
  {
    cwd: root,
    stdio: "inherit",
    env: {
      ...process.env,
      // Never discover a signing identity or notarisation credentials: these are unsigned test builds (entry 15.8).
      CSC_IDENTITY_AUTO_DISCOVERY: "false",
    },
  },
);

const entries = readdirSync(output, { encoding: "utf8" }).sort();
const installers = entries.filter((entry) => target.installers.some((extension) => entry.endsWith(extension)));
if (installers.length < target.expected) {
  console.error(
    `electron-builder produced ${installers.length} of ${target.expected} expected ${target.installers.join("/")} artefacts in ${output}`,
  );
  process.exit(1);
}
for (const installer of installers) {
  console.log(`  ${join(output, installer)}: ${statSync(join(output, installer)).size} bytes`);
}

// Read the inventory from the payload every artefact wraps, and — on Linux — from the AppImage itself, proving the
// files ADR 0013 names survive packaging rather than only existing in the unpacked directory.
const payload = target.payload === "mac" ? findApp() : join(output, target.payload);
if (payload === null || !existsSync(payload)) {
  console.error(`electron-builder produced no unpacked application directory in ${output}`);
  process.exit(1);
}
const checked = [payload, ...installers.filter((entry) => entry.endsWith(".AppImage")).map((entry) => join(output, entry))];
for (const artefact of checked) verifyInventory(artefact);

function findApp() {
  const app = readdirSync(output, { recursive: true, encoding: "utf8" })
    .map((entry) => entry.split("\\").join("/"))
    .filter((entry) => entry.endsWith(".app") && entry.split("/").length <= 2)
    .sort()[0];
  return app === undefined ? null : join(output, app);
}

function verifyInventory(artefact) {
  const inventory = scanArtefact(artefact);
  if (!inventoryComplete(inventory)) {
    console.error(`licence inventory incomplete for ${artefact}: LICENSES.chromium.html and libffmpeg* are required`);
    process.exit(1);
  }
  console.log(
    `inventory ${artefact}: ${inventory.licences.join(", ")}; ${inventory.ffmpeg.join(", ")} (guardrail-exception: G6 ADR-0013)`,
  );
}
