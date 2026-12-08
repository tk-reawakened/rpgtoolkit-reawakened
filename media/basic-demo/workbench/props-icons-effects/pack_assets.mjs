/** Print the asset ids/names of the family's scene packs as JSON (native-data parser).
 *
 * argv[2] and argv[3], when given, are staged copies of the world-props-additions and
 * traditional-extras pack documents. The builder counts a pack before it is published, so it must
 * be able to read the staged document instead of the one in content/ (which is absent on a clean build). */
import { readFileSync } from "node:fs";
import { readAssetPack } from "@tk-reawakened/native-data";
const PACKS = [
  ["archived-vehicles", "epic-33-vehicles.tkrpack"],
  ["archived-street-props", "epic-33-street-props.tkrpack"],
  ["archived-lighting", "epic-33-lighting.tkrpack"],
  ["world-props-additions", "world-props-additions.tkrpack"],
  ["traditional-extras", "traditional-extras.tkrpack"],
];
const staged = { "world-props-additions": process.argv[2], "traditional-extras": process.argv[3] };
const out = {};
for (const [id, file] of PACKS) {
  const path = staged[id] ?? `content/library/${id}/files/Bitmap/library/packs/${file}`;
  const text = readFileSync(path, "utf8");
  const read = readAssetPack(text);
  if (!read.ok) throw new Error(`${id}: ${read.problems.map((p) => p.message).join("; ")}`);
  out[id] = read.assetPack.assets.map((asset) => ({ id: asset.id, name: asset.name, category: asset.category ?? null }));
}
const family = JSON.parse(readFileSync("content/library/archived-art.family.json", "utf8"));
const inputs = family.proofInputs ?? {};
out["item-icons"] = (inputs.icons ?? []).map((icon) => ({ id: icon.id, name: icon.name, category: icon.group ?? null }));
out["combat-effects"] = (inputs.effects ?? []).map((effect) => ({ id: effect.id, name: effect.name, category: effect.purpose ?? null }));
console.log(JSON.stringify(out));
