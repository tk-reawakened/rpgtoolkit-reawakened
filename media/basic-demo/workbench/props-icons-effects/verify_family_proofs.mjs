/**
 * Gate for the missing families: refuses to pass without real icons and effects.
 * When declared, verifies every effect clip's frame references/count/delay with core readAnimation
 * and every icon file exists. Exits 2 while blocked (empty proof inputs), 1 on inconsistency.
 */
import { readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { BinaryReader, readAnimation } from "@tk-reawakened/core";

const here = fileURLToPath(new URL(".", import.meta.url));
const root = resolve(here, "../../../..");
const family = JSON.parse(readFileSync(join(root, "content/library/archived-art.family.json"), "utf8"));
const inputs = family.proofInputs ?? { icons: [], effects: [] };
const blocked = [];
if ((inputs.icons ?? []).length === 0) blocked.push("icons: no released icon/item declarations");
if ((inputs.effects ?? []).length === 0) blocked.push("effects: no released effect declarations");
if (blocked.length > 0) {
  console.error("BLOCKED: " + blocked.join("; "));
  process.exit(2);
}
const problems = [];
for (const icon of inputs.icons) {
  try { readFileSync(join(root, icon.file)); } catch { problems.push(`icon ${icon.id}: missing ${icon.file}`); }
  if (!icon.itemSource) problems.push(`icon ${icon.id}: no item source/handle declaration`);
}
for (const effect of inputs.effects) {
  let bytes;
  try { bytes = new Uint8Array(readFileSync(join(root, effect.clip))); } catch { problems.push(`effect ${effect.id}: missing clip ${effect.clip}`); continue; }
  const read = readAnimation(new BinaryReader(bytes, effect.clip));
  if (!read.ok) { problems.push(`effect ${effect.id}: clip does not decode: ${read.error?.message ?? "error"}`); continue; }
  const frames = read.value.frames.map((frame) => `Bitmap/${frame.image}`.replaceAll("\\", "/"));
  const declared = effect.frameFiles.map((file) => file.replace(/^content\/library\/combat-effects\/files\//, ""));
  if (frames.length !== effect.frames) problems.push(`effect ${effect.id}: clip has ${frames.length} frames, manifest says ${effect.frames}`);
  if (frames.join("|") !== declared.join("|")) problems.push(`effect ${effect.id}: clip frame references differ from the manifest`);
  if (Math.abs(read.value.delay - effect.delay) > 1e-9) problems.push(`effect ${effect.id}: clip delay ${read.value.delay} != ${effect.delay}`);
}
if (problems.length > 0) {
  console.error(problems.join("\n"));
  process.exit(1);
}
console.log(`proof inputs verified: ${inputs.icons.length} icons, ${inputs.effects.length} effects`);
