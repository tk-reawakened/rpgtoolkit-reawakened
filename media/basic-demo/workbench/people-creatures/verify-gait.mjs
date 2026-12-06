/** Anatomical boot identity and in-cell sole integrity for all six human roles.
 * Runtime order is A, C, B, D. Boots are identified by their exact base colours, not by front/rear screen position.
 * World x = cel x + configured advance; planted boots must hold one world x while the body advances.
 */
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { decodePng } from "../../../../packages/core/src/formats/image/png.ts";

const timing = JSON.parse(readFileSync("media/basic-demo/workbench/people-creatures/proof/gait-verification.json", "utf8")).actualClipTiming;
const advance = timing.advancePerFramePx;
if (advance !== 12) throw new Error(`expected the configured 12 px advance per frame, got ${advance}`);
const rolls = [
  ["destiny", [246, 242, 238], [167, 164, 161], false],
  ["darren", [246, 246, 250], [167, 167, 170], false],
  ["pip", [120, 76, 48], [81, 51, 32], false],
  ["townsperson-courier", [236, 232, 226], [160, 157, 153], true],
  ["townsperson-shopkeeper", [74, 52, 44], [50, 35, 29], false],
  ["townsperson-villager", [116, 74, 50], [78, 50, 34], false],
];
const same = (rgb, target) => rgb[0] === target[0] && rgb[1] === target[1] && rgb[2] === target[2];
const centroid = (points) => points.length ? { x: Math.round((points.reduce((sum, point) => sum + point.x, 0) / points.length) * 10) / 10, pixels: points.length } : null;
const spread = (values) => Math.max(...values) - Math.min(...values);
const result = { method: "Near/far shoe bases identified by their exact base colours at rows 58-61; world x adds the configured advance in runtime order A,C,B,D. Sole colours must not touch x=0 or x=31.", advancePerFramePx: advance, roles: {} };
for (const [role, nearColour, farColour, socks] of rolls) {
  const roleResult = {};
  for (const [dir, sign] of [["east", 1], ["west", -1]]) {
    const frames = [];
    for (let frame = 1; frame <= 4; frame += 1) {
      const path = join("media/basic-demo/Bitmap/characters", role, `${dir}-${String(frame).padStart(2, "0")}.png`);
      const decoded = decodePng(readFileSync(path), path);
      if (!decoded.ok) throw new Error(decoded.error.message);
      const { w, rgba } = decoded.value;
      const near = [], far = [];
      for (let y = 58; y <= 61; y += 1) for (let x = 0; x < w; x += 1) {
        const at = (y * w + x) * 4; if (rgba[at + 3] === 0) continue;
        const rgb = [rgba[at], rgba[at + 1], rgba[at + 2]];
        if (same(rgb, nearColour)) near.push({ x });
        else if (same(rgb, farColour)) far.push({ x });
      }
      const localNear = centroid(near), localFar = centroid(far);
      if (localNear === null || localFar === null) throw new Error(`${role} ${dir} ${frame}: missing near/far sole base`);
      for (const point of [...near, ...far]) if (point.x === 0 || point.x === w - 1) throw new Error(`${role} ${dir} ${frame}: sole base touches cell edge at x=${point.x}`);
      const offset = sign * advance * (frame - 1);
      frames.push({ frame, localNear, localFar, worldNear: Math.round((localNear.x + offset) * 10) / 10, worldFar: Math.round((localFar.x + offset) * 10) / 10 });
    }
    const nearPlant = [frames[0].worldNear, frames[1].worldNear, frames[2].worldNear];
    const farPlant = [frames[2].worldFar, frames[3].worldFar, Math.round((frames[0].localFar.x + sign * advance * 4) * 10) / 10];
    const nearSpread = spread(nearPlant), farSpread = spread(farPlant);
    if (nearSpread > 0.1) throw new Error(`${role} ${dir}: near boot not planted across A-C-B (${nearSpread} px)`);
    if (farSpread > 0.1) throw new Error(`${role} ${dir}: far boot not planted across B-D-next A (${farSpread} px)`);
    roleResult[dir] = { frames, planted: { nearFrames: ["A", "C", "B"], nearWorld: nearPlant, nearSpreadPx: nearSpread, farFrames: ["B", "D", "next A"], farWorld: farPlant, farSpreadPx: farSpread } };
  }
  if (socks) {
    for (const dir of ["east", "west"]) for (let frame = 1; frame <= 4; frame += 1) {
      const path = join("media/basic-demo/Bitmap/characters", role, `${dir}-${String(frame).padStart(2, "0")}.png`);
      const decoded = decodePng(readFileSync(path), path); if (!decoded.ok) throw new Error(decoded.error.message);
      const { w, rgba } = decoded.value; let run = 0, longest = 0;
      for (let x = 0; x < w; x += 1) {
        let hit = false;
        for (const y of [54, 55]) { const at = (y * w + x) * 4; if (rgba[at + 3] !== 0 && rgba[at] > 210 && rgba[at + 1] > 205 && rgba[at + 2] > 200) hit = true; }
        run = hit ? run + 1 : 0; longest = Math.max(longest, run);
      }
      if (longest > 3) throw new Error(`${role} ${dir} ${frame}: sock band bridges the legs (${longest} px run)`);
    }
    roleResult.socks = "separate ankle bands, no run wider than 3 px";
  }
  result.roles[role] = roleResult;
}
writeFileSync("media/basic-demo/workbench/people-creatures/proof/gait-anatomy.json", JSON.stringify(result, null, 2) + "\n");
console.log(JSON.stringify(Object.fromEntries(Object.entries(result.roles).map(([role, data]) => [role, { east: data.east.planted, west: data.west.planted, socks: data.socks }])), null, 2));
