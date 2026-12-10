// assert the packaged editor contains the licence notices ADR 0013 requires (guardrail-exception: G6 ADR-0013).
//
// electron-builder calls this once per packaging step, after the platform's app directory exists and before the
// installer/archive is written. Failing here stops the build rather than shipping an artefact whose notices are absent.
//
// Electron's own MIT licence is renamed by electron-builder (`LICENSE.electron.txt` on macOS and Linux; Windows may use
// another name), so it is recognised by its content, not by a fixed path. Our project licence is a separate file and
// must match the repository `LICENSE` exactly, so Electron's file can never stand in for it.

import { readdirSync, readFileSync, statSync } from "node:fs";
import { basename, dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const projectLicense = normalize(readFileSync(join(here, "..", "..", "LICENSE"), "utf8"));
const electronMarker = "Copyright (c) Electron contributors";
const thirdPartyMarker = "Third-Party Software and Asset Notices";

function normalize(text) {
  return text.replaceAll("\r\n", "\n").trim();
}

/** candidate licence texts, keyed by their path in the app directory; the Chromium inventory is read separately. */
function licenseCandidates(appOutDir, entries) {
  const candidates = [];
  for (const entry of entries) {
    const name = basename(entry);
    if (!/^licen[cs]e(\.[^/]*)?$/i.test(name) || /^licenses\./i.test(name)) continue;
    const path = join(appOutDir, entry);
    // Electron's licence and ours are both about 1 KiB; anything larger is not a licence text we need to read.
    if (statSync(path).size > 1024 * 1024) continue;
    candidates.push({ name: entry, text: normalize(readFileSync(path, "utf8")) });
  }
  return candidates;
}

/** @param {{ appOutDir: string, electronPlatformName: string }} context */
export default async function afterPack(context) {
  const entries = readdirSync(context.appOutDir, { recursive: true, encoding: "utf8" })
    .map((entry) => entry.split("\\").join("/"))
    .sort();
  const names = new Set(entries.map((entry) => basename(entry)));
  const missing = [];

  const candidates = licenseCandidates(context.appOutDir, entries);
  const electronLicense = candidates.find((candidate) => candidate.text.includes(electronMarker));
  if (electronLicense === undefined) {
    missing.push(`Electron's MIT licence (a LICENSE* file containing "${electronMarker}")`);
  }
  const projectNotice = candidates.find((candidate) => candidate.text === projectLicense);
  if (projectNotice === undefined) {
    missing.push("the project LICENSE (text identical to the repository LICENSE)");
  }

  const thirdParty = entries.find((entry) => basename(entry) === "THIRD_PARTY_NOTICES");
  const thirdPartyText = thirdParty === undefined ? "" : readFileSync(join(context.appOutDir, thirdParty), "utf8");
  if (!thirdPartyText.includes(thirdPartyMarker)) {
    missing.push("THIRD_PARTY_NOTICES (our third-party notices)");
  }

  const chromiumInventory = entries.filter((entry) => entry.endsWith("LICENSES.chromium.html"));
  if (chromiumInventory.length === 0) missing.push("LICENSES.chromium.html (the Chromium per-product licence inventory)");

  // Windows Electron names the library `ffmpeg.dll`; macOS and Linux use `libffmpeg.dylib`/`libffmpeg.so`.
  const ffmpeg = entries.filter((entry) => /(^|\/)(libffmpeg(\.[A-Za-z0-9]+)*|ffmpeg\.dll)$/i.test(entry));
  if (ffmpeg.length === 0) missing.push("libffmpeg* (the ffmpeg library Electron ships)");

  if (missing.length > 0) {
    const found = candidates.map((candidate) => candidate.name).join(", ") || "none";
    throw new Error(`packaged editor is missing ${missing.join(", ")} in ${context.appOutDir} (LICENSE files found: ${found})`);
  }
  console.log(
    `editor package notices: Electron MIT text ${electronLicense.name}; project LICENSE ${projectNotice.name}; ` +
      `THIRD_PARTY_NOTICES ${thirdParty}; ${chromiumInventory[0]}; ${ffmpeg.length} ffmpeg library file(s) (${ffmpeg.join(", ")})`,
  );
}
