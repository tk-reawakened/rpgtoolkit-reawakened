/** Parse the archived scene packs with native-data and verify every atlas crop lies inside its PNG. */
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { checkAssetPack, checkProjectArtAssets, readAssetPack } from "@tk-reawakened/native-data";
import { decodeTexture } from "@tk-reawakened/core";

const PACKS = [
  ["archived-vehicles", "epic-33-vehicles.tkrpack"],
  ["archived-street-props", "epic-33-street-props.tkrpack"],
  ["archived-lighting", "epic-33-lighting.tkrpack"],
  ["world-props-additions", "world-props-additions.tkrpack"],
  ["traditional-extras", "traditional-extras.tkrpack"],
];
const problems = [];
const summary = [];
for (const [id, file] of PACKS) {
  const dir = `content/library/${id}/files`;
  const text = readFileSync(join(dir, "Bitmap/library/packs", file), "utf8");
  const read = readAssetPack(text);
  if (!read.ok) { problems.push(`${id}: ${read.problems.map((p) => p.message).join("; ")}`); continue; }
  for (const problem of checkAssetPack(read.assetPack)) problems.push(`${id}: ${problem.message}`);
  const reports = checkProjectArtAssets([{ path: file, text }], (sourceFile) => {
    const bytes = new Uint8Array(readFileSync(join(dir, sourceFile)));
    const decoded = decodeTexture(bytes, sourceFile);
    return decoded.ok ? { width: decoded.value.w, height: decoded.value.h } : null;
  });
  for (const report of reports) problems.push(`${id}: ${report.field}: ${report.message}`);
  summary.push(`${id}: ${read.assetPack.assets.length} assets`);
}
if (problems.length > 0) {
  console.error(problems.join("\n"));
  process.exit(1);
}
console.log(summary.join("; "));
