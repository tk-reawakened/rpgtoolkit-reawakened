/** Focused engine east-walk check: the proof must capture five real engine frames with no pixel or planting drift. */
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import assert from "node:assert/strict";

execFileSync(process.execPath, ["media/basic-demo/workbench/people-creatures/east-walk-pack-proof.mjs", "/tmp/tkr-people-creatures-installed"], { encoding: "utf8" });
const report = JSON.parse(readFileSync("media/basic-demo/workbench/people-creatures/proof/playback/world/east-walk-report.json", "utf8"));
assert.equal(report.frames.length, 5);
assert.deepEqual(report.frames.map((frame) => frame.frame), ["east-01", "east-02", "east-03", "east-04", "east-01"]);
assert.ok(report.frames.every((frame) => frame.mismatched === 0 && frame.opaque > 0));
assert.deepEqual(report.steadyCadenceTicks, [9, 9, 9, 9]);
assert.deepEqual(report.actorDeltasPx, [12, 12, 12, 12]);
assert.ok(report.planted.nearWorldSpreadPx <= 1);
assert.ok(report.planted.farWorldSpreadPx <= 0.1);
assert.match(report.scope, /not the published candidate pack/);
console.log(JSON.stringify(report.planted));
