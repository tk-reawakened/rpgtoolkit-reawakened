import { readAnimation, writeAnimation, BinaryReader } from "../../../../packages/core/src/index.ts";
import { readFileSync, writeFileSync } from "node:fs";
for (const id of ["villager", "courier"]) for (const dir of ["east", "west"]) {
  const path = `media/basic-demo/workbench/people-creatures/proof/candidate-${id}/candidate-walk-${dir}.anm`;
  const input = `media/basic-demo/workbench/people-creatures/proof/candidate-gait-originals/${id}-candidate-walk-${dir}.anm`;
  const parsed = readAnimation(new BinaryReader(readFileSync(input), input));
  if (!parsed.ok) throw new Error(parsed.error.message);
  const written = writeAnimation({ ...parsed.value, delay: 0.15, residue: new Uint8Array() });
  if (!written.ok) throw new Error(written.error.message);
  writeFileSync(path, written.value);
}
console.log("candidate side clips retimed to 0.15 s");
