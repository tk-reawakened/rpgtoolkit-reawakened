// Build the draft BASIC DEMO! title media from the untouched supplied files.
// See docs/design/basic-demo/title-contract.md.
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { copyFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("../../../", import.meta.url));
export const SOURCE_DIRECTORY = join(root, "docs", "design", "basic-demo-title");
export const FILES_DIRECTORY = process.env.TKR_TITLE_FILES_DIR ? resolve(process.env.TKR_TITLE_FILES_DIR) : join(root, "content", "basic-demo", "title", "files");

/** A changed input is a new owner decision, not a rebuild. */
export const INPUTS = {
  still: { file: "BASIC-DEMO-title.png", sha256: "a650653306784ce9f31ab69a901eaca63dca8d8dce0c8d0b9cb42047d92d5d60" },
  video: { file: "BASIC-DEMO-Classic.mp4", sha256: "7e191e9835753bd96379d9d28a0b3d4b52b59b189737bae2dea7c4edf1d5489a" },
  midi: { file: "Neon-Classic-Rebalanced.mid", sha256: "e6a77e08651b40dc761a5ad3e6f1a8707bfaf3cf493e1c754212da26cfd0dfe4" },
};

// The rainbow square in the supplied still and video: both are trimmed to it, with no new scale or paint. It leaves out the
// title bar and the menu painted into the supplied picture, because Prg/title.prg draws the real menu.
export const CROP = { x: 13, y: 83, w: 1228, h: 832 };

export function verifyInputs() {
  const problems = [];
  for (const { file, sha256 } of Object.values(INPUTS)) {
    const path = join(SOURCE_DIRECTORY, file);
    if (!existsSync(path)) {
      problems.push(`${file} is missing from docs/design/basic-demo-title/.`);
      continue;
    }
    const actual = createHash("sha256").update(readFileSync(path)).digest("hex");
    if (actual !== sha256) problems.push(`${file} is ${actual}; the recorded input is ${sha256}. A changed input is a new owner decision, not a rebuild.`);
  }
  return problems;
}

if (process.argv[1] !== undefined && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const problems = verifyInputs();
  if (problems.length > 0) throw new Error(problems.join("\n"));
  if (process.argv.includes("--verify")) {
    for (const { file, sha256 } of Object.values(INPUTS)) console.log(`${file} sha256 ${sha256}`);
  } else {
    const poster = execFileSync("ffmpeg", [
      "-v", "error", "-i", join(SOURCE_DIRECTORY, INPUTS.still.file),
      "-vf", `crop=${CROP.w}:${CROP.h}:${CROP.x}:${CROP.y}:exact=1`, "-frames:v", "1", "-f", "image2pipe", "-c:v", "png", "-",
    ], { maxBuffer: 8 * 1024 * 1024 });
    mkdirSync(join(FILES_DIRECTORY, "Media/movies"), { recursive: true });
    mkdirSync(join(FILES_DIRECTORY, "Media/music"), { recursive: true });
    writeFileSync(join(FILES_DIRECTORY, "Media/movies/basic-demo-poster.png"), poster);
    // Trimmed and re-encoded so a first visit to the editor does not download 44 MB (#5072): the full 2:03 at 30 fps, with
    // its sound. Cropping at full chroma keeps the odd crop offset from shifting colour. `aac_at` needs macOS.
    execFileSync("ffmpeg", [
      "-nostdin", "-v", "error", "-y", "-i", join(SOURCE_DIRECTORY, INPUTS.video.file),
      "-vf", `format=yuv444p,crop=${CROP.w}:${CROP.h}:${CROP.x}:${CROP.y}:exact=1,format=yuv420p`,
      "-c:v", "libx264", "-preset", "slower", "-crf", "29", "-profile:v", "high", "-colorspace", "bt709", "-color_range", "tv", "-g", "120",
      "-c:a", "aac_at", "-b:a", "160k", "-map_metadata", "-1", "-movflags", "+faststart",
      join(FILES_DIRECTORY, "Media/movies/basic-demo-classic.mp4"),
    ]);
    copyFileSync(join(SOURCE_DIRECTORY, INPUTS.midi.file), join(FILES_DIRECTORY, "Media/music/neon-classic-rebalanced.mid"));
    console.log("wrote the native-size poster, the trimmed MP4 and the unchanged MIDI");
  }
}
