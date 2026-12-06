// Manual check, not part of the unit tests: re-run `derive.mjs` into a scratch directory and confirm it reproduces the
// approved title outputs (the pinned poster hash in `author.mjs`, and the MP4 and MIDI byte for byte).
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

const here = dirname(fileURLToPath(import.meta.url));
const scratch = mkdtempSync(join(tmpdir(), "tkr-title-derive-"));
try {
  const run = spawnSync(process.execPath, [join(here, "derive.mjs")], { env: { ...process.env, TKR_TITLE_FILES_DIR: join(scratch, "files") }, encoding: "utf8" });
  if (run.status !== 0) {
    console.error(`derive.mjs failed:\n${run.stdout}${run.stderr}`);
    process.exit(1);
  }
  const committed = resolve(here, "..", "..", "..", "content-draft", "basic-demo-title", "files");
  const problems = [];
  for (const { path } of Object.values(OUTPUTS)) {
    const derived = readFileSync(join(scratch, "files", ...path.split("/")));
    const approved = readFileSync(join(committed, ...path.split("/")));
    if (!derived.equals(approved)) problems.push(`${path}: derived ${createHash("sha256").update(derived).digest("hex")} differs from the approved ${createHash("sha256").update(approved).digest("hex")}`);
  }
  if (problems.length > 0) {
    console.error(problems.join("\n"));
    process.exit(1);
  }
  console.log("derive.mjs reproduces the approved poster, MP4 and MIDI");
} finally {
  rmSync(scratch, { recursive: true, force: true });
}
