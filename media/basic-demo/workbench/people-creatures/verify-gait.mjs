/** Anatomical boot identity and world planting for Destiny's runtime east/west cels.
 * Runtime order is A, C, B, D (frames 1..4). Boot identity follows the near/far base-colour, not the front/rear screen position.
 * World x adds the configured advance per animation frame; the planted boot must stay at one world x while the body moves.
 */
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { decodePng } from "../../../../packages/core/src/formats/image/png.ts";

const timing = JSON.parse(readFileSync("media/basic-demo/workbench/people-creatures/proof/gait-verification.json", "utf8")).actualClipTiming;
const advance = timing.advancePerFramePx;
if (advance !== 12) throw new Error(`expected the configured 12 px advance per frame, got ${advance}`);
const root = "media/basic-demo/Bitmap/characters/destiny";
const inRange = (value, low, high) => value >= low && value <= high;

function centroid(points) {
  if (points.length === 0) return null;
  return { x: Math.round((points.reduce((sum, point) => sum + point.x, 0) / points.length) * 10) / 10, pixels: points.length };
}

const result = { method: "Near and far boot bases are distinguished by colour at rows 58-61, then placed at world x = cel x + advance × (frame−1). Runtime order A,C,B,D. Passing frames are reported as overlap/occlusion, not planting.", advancePerFramePx: advance, directions: {} };
for (const [dir, sign] of [["east", 1], ["west", -1]]) {
  const frames = [];
  for (let frame = 1; frame <= 4; frame += 1) {
    const path = join(root, `${dir}-${String(frame).padStart(2, "0")}.png`);
    const decoded = decodePng(readFileSync(path), path);
    if (!decoded.ok) throw new Error(decoded.error.message);
    const { w, rgba } = decoded.value;
    const near = [], far = [];
    for (let y = 58; y <= 61; y += 1) for (let x = 0; x < w; x += 1) {
      const at = (y * w + x) * 4;
      if (rgba[at + 3] === 0) continue;
      const [r, g] = [rgba[at], rgba[at + 1]];
      // Pure white is the shared rim highlight on both boots; it cannot identify a side.
      if (inRange(r, 235, 249) && inRange(g, 230, 247)) near.push({ x });
      else if (inRange(r, 160, 172) && inRange(g, 158, 170)) far.push({ x });
    }
    const localNear = centroid(near), localFar = centroid(far);
    const offset = sign * advance * (frame - 1);
    frames.push({ frame, localNear, localFar, worldNear: localNear ? Math.round((localNear.x + offset) * 10) / 10 : null, worldFar: localFar ? Math.round((localFar.x + offset) * 10) / 10 : null });
  }
  const nearPlant = [frames[0].worldNear, frames[1].worldNear, frames[2].worldNear];
  const farPlant = [frames[2].worldFar, frames[3].worldFar, Math.round((frames[0].localFar.x + sign * advance * 4) * 10) / 10];
  const spread = (values) => Math.max(...values) - Math.min(...values);
  const nearSpread = spread(nearPlant), farSpread = spread(farPlant);
  if (nearSpread > 0.1) throw new Error(`${dir}: near boot is not planted across A-C-B (${nearSpread} px)`);
  if (farSpread > 2.5) throw new Error(`${dir}: far boot is not planted across B-D-A (${farSpread} px)`);
  result.directions[dir] = { frames, planted: { nearFrames: ["A", "C", "B"], nearWorld: nearPlant, nearSpreadPx: nearSpread, farFrames: ["B", "D", "next A"], farWorld: farPlant, farSpreadPx: farSpread }, overlaps: ["C", "D"] };
}
writeFileSync("media/basic-demo/workbench/people-creatures/proof/gait-anatomy.json", JSON.stringify(result, null, 2) + "\n");
console.log(JSON.stringify(result.directions, null, 2));
