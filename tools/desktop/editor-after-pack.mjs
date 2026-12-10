// assert the packaged editor contains the licence notices ADR 0013 requires (guardrail-exception: G6 ADR-0013).
//
// electron-builder calls this once per packaging step, after the platform's app directory exists and before the
// installer/archive is written. Failing here stops the build rather than shipping an artefact whose notices are absent.

import { readdirSync } from "node:fs";
import { join } from "node:path";

const required = [
  // Electron's own licence files, copied with the Electron distribution.
  { name: "LICENSE", what: "Electron's MIT licence" },
  { name: "LICENSES.chromium.html", what: "the Chromium per-product licence inventory" },
  // Our project's notices, copied by `extraResources`.
  { name: "THIRD_PARTY_NOTICES", what: "TK Reawakened's third-party notices" },
];

/** @param {{ appOutDir: string, electronPlatformName: string }} context */
export default async function afterPack(context) {
  const entries = readdirSync(context.appOutDir, { recursive: true, encoding: "utf8" })
    .map((entry) => entry.split("\\").join("/"))
    .sort();
  const names = new Set(entries.map((entry) => entry.split("/").pop()));
  const ffmpeg = entries.filter((entry) => /(^|\/)(libffmpeg(\.[A-Za-z0-9]+)*|ffmpeg\.dll)$/i.test(entry));
  const missing = required.filter((file) => !names.has(file.name));
  if (ffmpeg.length === 0) missing.push({ name: "libffmpeg*", what: "the ffmpeg library Electron ships" });
  if (missing.length > 0) {
    throw new Error(
      `packaged editor is missing ${missing.map((file) => `${file.name} (${file.what})`).join(", ")} in ${context.appOutDir}`,
    );
  }
  console.log(
    `editor package notices: ${required.map((file) => file.name).join(", ")}, ${ffmpeg.length} ffmpeg library file(s) in ${join(context.appOutDir)}`,
  );
}
