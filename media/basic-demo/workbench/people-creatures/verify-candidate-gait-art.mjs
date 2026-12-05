/** West is the exact mirror of east; near/far boot colours stay inside the native 32 px cell. */
import { readFileSync, writeFileSync } from "node:fs";
import { createHash } from "node:crypto";
import { decodePng } from "../../../../packages/core/src/formats/image/png.ts";
const root = "media/basic-demo/workbench/people-creatures/proof";
const NEAR = [140, 90, 60], FAR = [104, 66, 46];
const equal = (a, b) => a[0] === b[0] && a[1] === b[1] && a[2] === b[2];
const report = { roles: {} };
for (const role of ["villager", "courier"]) {
  const frames = {};
  for (const frame of ["a", "c", "b", "d"]) {
    const east = decodePng(readFileSync(`${root}/candidate-${role}/${role}-walk-east-${frame}-32x64.png`), "east"); if (!east.ok) throw new Error(east.error.message);
    const west = decodePng(readFileSync(`${root}/candidate-${role}/${role}-walk-west-${frame}-32x64.png`), "west"); if (!west.ok) throw new Error(west.error.message);
    let mirrorMismatch = 0;
    for (let y = 0; y < 64; y += 1) for (let x = 0; x < 32; x += 1) {
      const a = (y * 32 + x) * 4, b = (y * 32 + (31 - x)) * 4;
      if (east.value.rgba[a] !== west.value.rgba[b] || east.value.rgba[a + 1] !== west.value.rgba[b + 1] || east.value.rgba[a + 2] !== west.value.rgba[b + 2] || east.value.rgba[a + 3] !== west.value.rgba[b + 3]) mirrorMismatch += 1;
    }
    if (mirrorMismatch !== 0) throw new Error(`${role} ${frame}: west is not the exact east mirror (${mirrorMismatch})`);
    let near = 0, far = 0, edge = 0;
    for (const image of [east, west]) for (let y = 54; y < 64; y += 1) for (let x = 0; x < 32; x += 1) {
      const at = (y * 32 + x) * 4; if (image.value.rgba[at + 3] === 0) continue;
      const rgb = [image.value.rgba[at], image.value.rgba[at + 1], image.value.rgba[at + 2]];
      if (equal(rgb, NEAR)) { near += 1; if (x === 0 || x === 31) edge += 1; }
      else if (equal(rgb, FAR)) { far += 1; if (x === 0 || x === 31) edge += 1; }
    }
    if (near === 0 || far === 0) throw new Error(`${role} ${frame}: missing boot identity colour`);
    if (edge !== 0) throw new Error(`${role} ${frame}: boot colour reaches the native cell edge`);
    frames[frame] = { mirrorMismatch, near, far };
  }
  report.roles[role] = frames;
}
writeFileSync(`${root}/playback/pack/candidate-gait-art.json`, JSON.stringify(report, null, 2) + "\n");
console.log(JSON.stringify(report));
