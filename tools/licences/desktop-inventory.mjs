// The desktop artefact's licence inventory (ADR 0013's G6 exception; `guardrail-exception: G6 ADR-0013`).
//
// Electron is MIT, but the binary embeds a Chromium inventory that includes two licences G6 blocks. The ADR records that
// once for both applications and requires the two files it names to be read from the **built artefact**:
//
//   LICENSES.chromium.html   the per-product licence text (ffmpeg LGPL-2.1-or-later, symphonia-core MPL-2.0 blocks)
//   libffmpeg.*              the ffmpeg shared library the binary ships
//
// The check turns on when an Electron distribution exists in the workspace (`node_modules/electron/dist`), when the
// editor has been packaged (`--editor-package`), or when a built artefact is named (`--artifact`). An AppImage is
// unpacked with its own `--appimage-extract` runtime; a macOS `.app` and an electron-builder `*-unpacked` directory are
// scanned in place. A missing artefact is reported as "not built yet", never as zero violations.
//
//   node tools/licences/desktop-inventory.mjs                    check and print the Electron distribution's inventory
//   node tools/licences/desktop-inventory.mjs --editor-package   the packaged editor for this OS (AppImage/.app/win-unpacked)
//   node tools/licences/desktop-inventory.mjs --artifact <path>  a built artefact: directory or AppImage
//   node tools/licences/desktop-inventory.mjs --json             the same, machine-readable

import { execFileSync } from "node:child_process";
import { existsSync, mkdtempSync, readdirSync, rmSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const root = resolve(here, "..", "..");

/** The licences ADR 0013 records for the files below; printed so each built artefact is listed with them. */
export const RECORDED_LICENCES = Object.freeze([
  { file: "LICENSES.chromium.html", licences: ["LGPL-2.1-or-later (ffmpeg)", "MPL-2.0 (symphonia-core)"] },
  { file: "libffmpeg*", licences: ["LGPL-2.1-or-later"] },
]);

/** The Electron distribution this workspace installed, or `null` before a build. */
export function electronDist(searchRoot = root) {
  const dist = join(searchRoot, "node_modules", "electron", "dist");
  return existsSync(dist) ? dist : null;
}

/** The inventory files ADR 0013 names, as `{ name, bytes }`, plus whether each was found. */
export function desktopInventory(dist) {
  if (dist === null) return { built: false, files: [], licences: [], ffmpeg: [] };
  const entries = readdirSync(dist, { recursive: true, encoding: "utf8" })
    .map((entry) => entry.split("\\").join("/"))
    .sort();
  const licences = entries.filter((entry) => entry.endsWith("LICENSES.chromium.html"));
  // Windows Electron names the library `ffmpeg.dll`; macOS and Linux use `libffmpeg.dylib`/`libffmpeg.so`.
  const ffmpeg = entries.filter((entry) => /(^|\/)(libffmpeg(\.[A-Za-z0-9]+)*|ffmpeg\.dll)$/i.test(entry));
  return {
    built: true,
    files: [...licences, ...ffmpeg].map((entry) => ({ name: entry, bytes: statSync(join(dist, entry)).size })),
    licences,
    ffmpeg,
  };
}

/** Whether an inventory has both files ADR 0013 requires. */
export function inventoryComplete(inventory) {
  return inventory.built && inventory.licences.length > 0 && inventory.ffmpeg.length > 0;
}

/**
 * Read the inventory from a built artefact.
 *
 * A directory (a macOS `.app` or electron-builder's `linux-unpacked`/`win-unpacked`) is scanned in place. An AppImage
 * is unpacked with its own runtime, because the files live inside its squashfs image.
 */
export function scanArtefact(target) {
  const stat = statSync(target);
  if (stat.isDirectory()) return { ...desktopInventory(target), source: target };
  if (target.endsWith(".AppImage")) return extractAppImage(target);
  throw new Error(
    `${target} is not a directory or an AppImage. Pass the unpacked application directory (macOS .app, linux-unpacked, win-unpacked); the installer or archive wraps it.`,
  );
}

function extractAppImage(target) {
  const workspace = mkdtempSync(join(tmpdir(), "tkr-editor-inventory-"));
  try {
    execFileSync(target, ["--appimage-extract"], { cwd: workspace, stdio: "pipe" });
    const extracted = join(workspace, "squashfs-root");
    if (!existsSync(extracted)) throw new Error(`AppImage did not produce squashfs-root: ${target}`);
    return { ...desktopInventory(extracted), source: target };
  } finally {
    rmSync(workspace, { recursive: true, force: true });
  }
}

/** The packaged editor for this OS, found in electron-builder's output directory, or `null` before packaging. */
export function editorPackageTarget(searchRoot = root) {
  const output = join(searchRoot, "packages", "host-desktop", "dist-package");
  if (!existsSync(output)) return null;
  const entries = readdirSync(output, { encoding: "utf8" }).sort();
  if (process.platform === "linux") {
    const appImage = entries.find((entry) => entry.endsWith(".AppImage"));
    if (appImage !== undefined) return join(output, appImage);
    const unpacked = join(output, "linux-unpacked");
    return existsSync(unpacked) ? unpacked : null;
  }
  if (process.platform === "darwin") {
    const app = readdirSync(output, { recursive: true, encoding: "utf8" })
      .map((entry) => entry.split("\\").join("/"))
      .filter((entry) => entry.endsWith(".app") && entry.split("/").length <= 2)
      .sort()[0];
    return app === undefined ? null : join(output, app);
  }
  if (process.platform === "win32") {
    const unpacked = join(output, "win-unpacked");
    return existsSync(unpacked) ? unpacked : null;
  }
  return null;
}

function printInventory(inventory) {
  if (!inventory.built) {
    console.log("desktop licence inventory: the Electron distribution is not built yet — the check turns on when it is");
    return 0;
  }
  if (inventory.source !== undefined) console.log(`  artefact: ${inventory.source}`);
  for (const entry of inventory.files) console.log(`  ${entry.name}: ${entry.bytes} bytes`);
  for (const recorded of RECORDED_LICENCES) {
    console.log(`  recorded licences for ${recorded.file}: ${recorded.licences.join(", ")}`);
  }
  const ok = inventoryComplete(inventory);
  console.log(
    `desktop licence inventory: ${inventory.licences.length} licence file(s), ${inventory.ffmpeg.length} ffmpeg library file(s) — ${ok ? "recorded under guardrail-exception: G6 ADR-0013" : "INCOMPLETE"}`,
  );
  return ok ? 0 : 1;
}

function main() {
  const argv = process.argv.slice(2);
  const artifactIndex = argv.indexOf("--artifact");
  const requested =
    artifactIndex !== -1 ? resolve(argv[artifactIndex + 1] ?? "") : argv.includes("--editor-package") ? editorPackageTarget() : electronDist();
  if (requested === null) {
    if (argv.includes("--editor-package")) {
      console.log("desktop licence inventory: the editor is not packaged yet — run `pnpm editor:package`");
      return 1;
    }
    console.log("desktop licence inventory: the Electron distribution is not built yet — the check turns on when it is");
    return 0;
  }
  const inventory = scanArtefact(requested);
  if (argv.includes("--json")) {
    console.log(JSON.stringify({ ...inventory, recordedLicences: RECORDED_LICENCES, complete: inventoryComplete(inventory) }, null, 2));
    return inventoryComplete(inventory) ? 0 : 1;
  }
  return printInventory(inventory);
}

if (process.argv[1] !== undefined && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) process.exitCode = main();
