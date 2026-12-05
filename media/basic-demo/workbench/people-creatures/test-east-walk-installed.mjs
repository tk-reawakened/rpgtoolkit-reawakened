/** Installed candidate pack east walk: actual pack sprites/clips, no archive overlay, no planting claim. */
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import assert from "node:assert/strict";

execFileSync(process.execPath, ["media/basic-demo/workbench/people-creatures/east-walk-installed-proof.mjs", "content/library/people-creatures"], { encoding: "utf8" });
const report = JSON.parse(readFileSync("media/basic-demo/workbench/people-creatures/proof/playback/pack/east-walk-installed-report.json", "utf8"));
assert.equal(report.frames.length, 5);
assert.deepEqual(report.frames.map((frame) => frame.frame), ["east-01", "east-02", "east-03", "east-04", "east-01"]);
assert.ok(report.frames.every((frame) => frame.mismatched === 0 && frame.opaque > 0));
assert.deepEqual(report.steadyCadenceTicks, [9, 9, 9, 9]);
assert.deepEqual(report.actorDeltasPx, [12, 12, 12, 12]);
assert.ok(report.frames.every((frame) => frame.bootClusters.length > 0));
assert.deepEqual(report.planted.nearWorld, [100.1,100.1,100.1]);
assert.deepEqual(report.planted.farWorld, [124.1,124.1,124.1]);
assert.equal(report.planted.nearSpreadPx, 0);
assert.equal(report.planted.farSpreadPx, 0);
assert.match(report.scope, /published installed candidate pack/);
assert.match(report.scope, /anatomical near\/far boots/);
assert.equal(report.tickChecks.missingBlits, 0);
assert.equal(report.tickChecks.clippedBlits, 0);
assert.equal(report.tickChecks.tickPixelMismatches, 0);
console.log(JSON.stringify({ cadence: report.steadyCadenceTicks, deltas: report.actorDeltasPx }));
