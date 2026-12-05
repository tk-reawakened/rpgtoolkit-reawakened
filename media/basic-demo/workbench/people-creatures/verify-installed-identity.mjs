/** Installed pack must carry the reviewed reference-guided world and battle art, not procedural substitutes. */
import { createHash } from "node:crypto";
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { BinaryReader, readAnimation } from "../../../../packages/core/src/index.ts";

const pack = "content/library/people-creatures";
const proof = "media/basic-demo/workbench/people-creatures/proof";
const roles = [["villager", "townsperson-villager", "characters"], ["courier", "townsperson-courier", "characters"], ["beetle", "beetle", "creatures"], ["wolf", "wolf", "creatures"], ["wisp", "wisp", "creatures"], ["golem", "golem", "creatures"]];
const dirs = ["south", "west", "east", "north"];
const stances = ["rest", "fight", "defend", "special", "die"];
const sha = (bytes) => createHash("sha256").update(bytes).digest("hex");
const read = (path) => readFileSync(path);
const failures = [];
const records = [];
for (const [id, family, folder] of roles) {
  const source = join(proof, `candidate-${id}`);
  for (const dir of dirs) {
    const anmPath = join(source, `candidate-walk-${dir}.anm`);
    const anm = readAnimation(new BinaryReader(read(anmPath), anmPath));
    if (!anm.ok) throw new Error(anm.error.message);
    for (const [index, frame] of anm.value.frames.entries()) {
      const expected = sha(read(join(source, frame.image)));
      const actualPath = join(pack, "files", "Bitmap", folder, family, `${dir}-0${index + 1}.png`);
      const actual = sha(read(actualPath));
      records.push({ family, kind: "world", dir, frame: index + 1, source: `candidate-${id}/${frame.image}`, match: expected === actual });
      if (expected !== actual) failures.push(`${family} ${dir}-0${index + 1} does not match the reviewed candidate`);
    }
  }
  for (const stance of stances) {
    const candidate = join(source, `${id}-battle-${stance}-64x64.png`);
    const expected = sha(read(candidate));
    for (let held = 1; held <= 3; held += 1) {
      const actualPath = join(pack, "files", "Bitmap/battle", family, `${stance}-0${held}.png`);
      const actual = sha(read(actualPath));
      records.push({ family, kind: "battle", stance, held, source: `candidate-${id}/${id}-battle-${stance}-64x64.png`, match: expected === actual });
      if (expected !== actual) failures.push(`${family} battle ${stance}-0${held} does not match the reviewed candidate`);
    }
  }
}
const packText = readFileSync(join(pack, "pack.json"), "utf8");
if (packText.includes("procedural-archive")) failures.push("pack.json still declares procedural-archive provenance");
const report = { pack, checked: records.length, worldFrames: records.filter((r) => r.kind === "world").length, battleCells: records.filter((r) => r.kind === "battle").length, failures, records };
writeFileSync(join(proof, "playback/pack/installed-identity.json"), JSON.stringify(report, null, 2) + "\n");
if (failures.length > 0) throw new Error(failures.join("; "));
console.log(JSON.stringify({ checked: report.checked, worldFrames: report.worldFrames, battleCells: report.battleCells }));
