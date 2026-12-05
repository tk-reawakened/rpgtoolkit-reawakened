/** Anatomical boot identity: contacts on opposite legs, not the same foreground leg twice. */
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { decodePng } from "../../../../packages/core/src/formats/image/png.ts";
const root = "media/basic-demo/Bitmap/characters/darren";
const out = {};
for (const dir of ["east", "west"]) {
  const frames = [];
  for (let i = 1; i <= 4; i += 1) {
    const decoded = decodePng(readFileSync(join(root, `${dir}-${String(i).padStart(2, "0")}.png`)), `${dir}-${i}`);
    if (!decoded.ok) throw new Error(decoded.error.message);
    const { w: width, rgba } = decoded.value;
    const side = (from, to) => { let sum = 0, count = 0; for (let y = 57; y <= 62; y += 1) for (let x = from; x < to; x += 1) { const i = (y * width + x) * 4; if (rgba[i + 3] === 0) continue; sum += (rgba[i] + rgba[i + 1] + rgba[i + 2]) / 3; count += 1; } return { mean: count ? Math.round(sum / count) : null, pixels: count }; };
    frames.push({ frame: i, left: side(0, 16), right: side(16, 32) });
  }
  const contrast = (f) => f.left.mean - f.right.mean;
  const contactA = frames[0], contactC = frames[2];
  const alternates = Math.sign(contrast(contactA)) === -Math.sign(contrast(contactC)) && Math.abs(contrast(contactA)) > 15 && Math.abs(contrast(contactC)) > 15;
  const passing = [frames[1], frames[3]].every((f) => Math.abs(contrast(f)) <= 5);
  out[dir] = { frames, contactAlternates: alternates, passingBalanced: passing };
  if (!alternates) throw new Error(`${dir}: contacts do not alternate the anatomical leg`);
}
writeFileSync("media/basic-demo/workbench/people-creatures/proof/gait-anatomy.json", JSON.stringify({ method: "Boot brightness by half-cell at rows 57-62. Contacts A/C must put the shaded far leg on opposite sides; passing frames stay balanced.", directions: out }, null, 2) + "\n");
console.log(JSON.stringify(out, null, 2));
