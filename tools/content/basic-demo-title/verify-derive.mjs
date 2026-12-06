// Manual check, not part of the unit tests: re-run `derive.mjs` into a scratch directory and confirm it reproduces the
// approved title outputs (the poster's pinned emitted hash in `author.mjs`, and the MP4 and MIDI source pins in `derive.mjs`).
//
//   node tools/content/basic-demo-title/verify-derive.mjs
//
// Needs FFmpeg on PATH, as `derive.mjs` does. A poster mismatch can mean a different FFmpeg encoder, not a changed input;
// the committed poster stays the approved output either way.

import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { OUTPUTS } from "./author.mjs";
import { INPUTS } from "./derive.mjs";

const here = dirname(fileURLToPath(import.meta.url));
export const SCRATCH_PREFIX = "tkr-title-derive-";

/** The approved pins: the poster's reviewed output and the MP4 and MIDI source hashes. */
export const PINNED = {
  [OUTPUTS.poster.path]: OUTPUTS.poster.sha256,
  [OUTPUTS.video.path]: INPUTS.video.sha256,
  [OUTPUTS.midi.path]: INPUTS.midi.sha256,
};

/** The reasons derived files under `filesDirectory` differ from the approved pins; empty when they match. */
export function compareDerived(filesDirectory) {
  const problems = [];
  for (const [path, expected] of Object.entries(PINNED)) {
    let bytes;
    try {
      bytes = readFileSync(join(filesDirectory, ...path.split("/")));
    } catch {
      problems.push(`${path} was not derived`);
      continue;
    }
    const actual = createHash("sha256").update(bytes).digest("hex");
    if (actual !== expected) problems.push(`${path}: derived ${actual} is not the approved ${expected}`);
  }
  return problems;
}

function main() {
  const scratch = mkdtempSync(join(tmpdir(), SCRATCH_PREFIX));
  let problems;
  try {
    const run = spawnSync(process.execPath, [join(here, "derive.mjs")], { env: { ...process.env, TKR_TITLE_FILES_DIR: join(scratch, "files") }, encoding: "utf8" });
    problems = run.status === 0
      ? compareDerived(join(scratch, "files"))
      : [`derive.mjs failed (is FFmpeg installed?):\n${run.stdout}${run.stderr}`];
  } finally {
    // The scratch directory is removed before any exit, so a failed run leaves nothing behind.
    rmSync(scratch, { recursive: true, force: true });
  }
  if (problems.length > 0) {
    console.error(problems.join("\n"));
    process.exitCode = 1;
    return;
  }
  console.log("derive.mjs reproduces the approved poster, MP4 and MIDI");
}

const invoked = process.argv[1] !== undefined && resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (invoked) main();
