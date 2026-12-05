/** Installed candidate gait traces: both roles, east and west, transition-sampled planting. */
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import assert from "node:assert/strict";
const traces = [
  ["villager", "east", 12],
  ["villager", "west", -12],
  ["courier", "east", 12],
  ["courier", "west", -12],
];
for (const [role, direction, delta] of traces) {
  execFileSync(process.execPath, ["media/basic-demo/workbench/people-creatures/east-walk-installed-proof.mjs", "content/library/people-creatures", role, direction], { encoding: "utf8" });
  const report = JSON.parse(readFileSync(`media/basic-demo/workbench/people-creatures/proof/playback/pack/east-walk-installed-${role}-${direction}.json`, "utf8"));
  assert.equal(report.frames.length, 5);
  assert.deepEqual(report.frames.map((frame) => frame.frame), [`${direction}-01`, `${direction}-02`, `${direction}-03`, `${direction}-04`, `${direction}-01`]);
  assert.ok(report.frames.every((frame) => frame.mismatched === 0 && frame.opaque > 0));
  assert.deepEqual(report.steadyCadenceTicks, [9, 9, 9, 9]);
  assert.deepEqual(report.actorDeltasPx, [delta, delta, delta, delta]);
  assert.equal(report.gait.bootClusters.length, 5);
  assert.ok(report.gait.bootClusters.every((clusters) => clusters.length === 2));
  assert.ok(report.gait.strideSpreadPx <= 4);
  assert.equal(report.tickChecks.ticksChecked, 72);
  assert.equal(report.tickChecks.missingBlits, 0);
  assert.equal(report.tickChecks.clippedBlits, 0);
  assert.equal(report.tickChecks.tickPixelMismatches, 0);
  assert.match(report.scope, /reference-guided pack/);
  assert.equal(report.plantingSampling, "frame transitions only; continuous sub-frame planting is not claimed");
}
console.log(JSON.stringify({ traces: traces.length }));
