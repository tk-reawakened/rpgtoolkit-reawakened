// The cue and effect ids the family ships, read from the family manifest so tests and reports cannot drift from it.
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { FAMILY_ROOT } from "./starter-audio-measure.ts";

type ManifestAsset = { readonly id: string; readonly kind: string; readonly loop?: boolean; readonly file: string };
const manifest = JSON.parse(readFileSync(join(FAMILY_ROOT, "music-sound-title", "manifest.json"), "utf8")) as { readonly assets: readonly ManifestAsset[] };

export const CUES = manifest.assets.filter((a) => a.kind === "music").map((a) => ({ id: a.id, loop: a.loop === true }));
export const EFFECTS = manifest.assets.filter((a) => a.kind === "effect").map((a) => ({ id: a.id }));
