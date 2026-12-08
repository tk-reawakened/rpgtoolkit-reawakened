/**
 * Exact audit of the owner-supplied scene packs: every asset's rect, alpha, anchor/baseline,
 * collision metadata and duplicate silhouettes, plus a heuristic design grouping.
 * Writes content/library/archived-assets.audit.json and prints a summary. No art is modified.
 */
import { createHash } from "node:crypto";
import { readFileSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { decodeTexture } from "@tk-reawakened/core";
import { readAssetPack } from "@tk-reawakened/native-data";

const here = fileURLToPath(new URL(".", import.meta.url));
const root = resolve(here, "../../../..");
const PACKS = [
  ["archived-vehicles", "epic-33-vehicles.tkrpack", "vehicles", 5],
  ["archived-street-props", "epic-33-street-props.tkrpack", "street props", 40],
  ["archived-lighting", "epic-33-lighting.tkrpack", "lighting", 0],
];
const VIEW = /\s+(south|north|east|west|front|back|rear|side a|side b|variant|raised flag a|raised flag b|red handle)$/i;
const problems = [];
const summary = [];
const audit = { schema: "tkr.supplied-asset-audit", version: 1, generatedFor: "story 33.5", packs: {} };

for (const [packId, file, label, minimumDesigns] of PACKS) {
  const dir = join(root, "content/library", packId, "files");
  const read = readAssetPack(readFileSync(join(dir, "Bitmap/library/packs", file), "utf8"));
  if (!read.ok) throw new Error(`${packId}: ${read.problems.map((p) => p.message).join("; ")}`);
  const pack = read.assetPack;
  const atlases = new Map();
  for (const source of pack.sources) {
    const decoded = decodeTexture(new Uint8Array(readFileSync(join(dir, source.file))), source.file);
    if (!decoded.ok) throw new Error(`${packId}: cannot decode ${source.file}`);
    atlases.set(source.id, decoded.value);
  }
  const records = [];
  const hashes = new Map();
  const designs = new Map();
  let solidCount = 0, underCount = 0, baselineMismatch = 0, edgeTouch = 0, partialAlpha = 0, duplicates = 0;
  const padding = [];
  for (const asset of pack.assets) {
    const visual = asset.visuals[0];
    const source = pack.sources.find((entry) => entry.id === visual.source);
    const atlas = atlases.get(visual.source);
    const [x, y, w, h] = visual.rect;
    if (x < 0 || y < 0 || x + w > atlas.w || y + h > atlas.h) problems.push(`${packId}/${asset.id}: rect outside ${source.file}`);
    const rgba = new Uint8Array(w * h * 4);
    for (let row = 0; row < h; row += 1) rgba.set(atlas.rgba.subarray(((y + row) * atlas.w + x) * 4, ((y + row) * atlas.w + x + w) * 4), row * w * 4);
    let left = w, top = h, right = -1, bottom = -1, alphaPartial = false;
    for (let row = 0; row < h; row += 1) for (let col = 0; col < w; col += 1) {
      const alpha = rgba[(row * w + col) * 4 + 3];
      if (alpha !== 0 && alpha !== 255) alphaPartial = true;
      if (alpha === 0) continue;
      left = Math.min(left, col); top = Math.min(top, row); right = Math.max(right, col); bottom = Math.max(bottom, row);
    }
    if (right < 0) problems.push(`${packId}/${asset.id}: empty`);
    if (left === 0 || top === 0 || right === w - 1 || bottom === h - 1) edgeTouch += 1;
    if (alphaPartial) partialAlpha += 1;
    const baseline = right < 0 ? null : bottom;
    if (baseline !== null && baseline !== asset.anchor.y) baselineMismatch += 1;
    if (baseline !== null) padding.push(asset.anchor.y - baseline);
    if (!(asset.anchor.x >= 0 && asset.anchor.x < w && asset.anchor.y >= 0 && asset.anchor.y < h)) problems.push(`${packId}/${asset.id}: anchor outside the rect`);
    solidCount += asset.solid?.length ?? 0;
    underCount += asset.under?.length ?? 0;
    const hash = createHash("sha256").update(rgba).digest("hex");
    if (hashes.has(hash)) duplicates += 1;
    hashes.set(hash, asset.id);
    const designName = (asset.name ?? asset.id).replace(VIEW, "").trim();
    const designKey = packId === "archived-vehicles" ? (asset.category ?? designName) : (asset.category ?? "") + " / " + designName;
    designs.set(designKey, (designs.get(designKey) ?? 0) + 1);
    records.push({ id: asset.id, name: asset.name, category: asset.category ?? null, rect: visual.rect, anchor: asset.anchor,
      solid: asset.solid?.length ?? 0, under: asset.under?.length ?? 0, artBbox: right < 0 ? null : [left, top, right + 1, bottom + 1],
      baselineRow: baseline, anchorMatchesBaseline: baseline === asset.anchor.y });
  }
  const designGroups = [...designs.entries()].map(([name, frames]) => ({ name, frames }));
  const estimate = packId === "archived-vehicles" ? 5 : designGroups.length;
  audit.packs[packId] = { file, label, assets: records, designGroups, designEstimate: estimate,
    designEstimateKind: packId === "archived-vehicles" ? "known five supplied designs" : "heuristic grouping by category + name without view suffix; require design audit",
    anchorPadding: padding.length === 0 ? null : { max: Math.max(...padding), min: Math.min(...padding),
      classification: Math.max(...padding) <= 2 ? "intentional 1-2 px outline padding inside the cell; not a consumer-visible float" : "needs review" },
    totals: { assets: pack.assets.length, solidVectors: solidCount, underVectors: underCount, baselineMismatch, edgeTouch, partialAlpha, duplicateFrames: duplicates } };
  summary.push(`${packId}: ${pack.assets.length} frames, ${designGroups.length} name groups, solid ${solidCount}, under ${underCount}, baseline mismatch ${baselineMismatch}, edge-touch ${edgeTouch}, partial alpha ${partialAlpha}, duplicate frames ${duplicates}${minimumDesigns ? `, minimum designs ${minimumDesigns}` : ""}`);
}
writeFileSync(join(root, "content/library/archived-assets.audit.json"), JSON.stringify(audit, null, 2) + "\n");
for (const line of summary) console.log(line);
if (problems.length > 0) { console.error(problems.join("\n")); process.exit(1); }
console.log("audit written: content/library/archived-assets.audit.json");
