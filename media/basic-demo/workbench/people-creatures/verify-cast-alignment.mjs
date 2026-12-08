/** Verify the cast alignment proof is still the current bytes, not a stale contact sheet. */
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";

const recordPath = "media/basic-demo/workbench/people-creatures/proof/candidate-cast-alignment.json";
const record = JSON.parse(readFileSync(recordPath, "utf8"));
const sha = (path) => createHash("sha256").update(readFileSync(path)).digest("hex");
const failures = [];
if (record.nativeScale !== 1) failures.push("the comparison is not marked native 1x");
const native = record.outputs["media/basic-demo/workbench/people-creatures/proof/candidate-cast-alignment-1x.png"];
if (native === undefined || native.scale !== undefined) failures.push("the 1x output record is missing or has a scale");
else if (native.size[0] !== 240 || native.size[1] !== 134) failures.push(`the 1x output is ${native.size.join("x")}, not the native 240x134 grid`);
const enlarged = record.outputs["media/basic-demo/workbench/people-creatures/proof/candidate-cast-alignment-4x.png"];
if (enlarged === undefined || enlarged.scale !== 4) failures.push("the separate 4x enlargement is missing or mislabelled");
for (const [path, expected] of Object.entries(record.outputs)) {
  const actual = sha(path);
  if (actual !== expected.sha256) failures.push(`${path} no longer matches its recorded digest`);
}
for (const source of record.sources) {
  if (source.origin !== "pack" && source.origin !== "archive") failures.push(`${source.id} has unknown origin ${source.origin}`);
  if (source.origin === "pack" && !source.path.startsWith("content/library/people-creatures/files/")) failures.push(`${source.id} does not read the installed payload`);
  const actual = sha(source.path);
  if (actual !== source.sha256) failures.push(`${source.id} is stale: ${source.path} now hashes ${actual}`);
}
if (record.sources.length !== 14) failures.push(`the family alignment shows ${record.sources.length} sources, not 14`);
console.log(JSON.stringify({ sources: record.sources.length, native: native?.size ?? null, enlarged: enlarged?.size ?? null, failures }));
if (failures.length > 0) throw new Error(failures.join("; "));
