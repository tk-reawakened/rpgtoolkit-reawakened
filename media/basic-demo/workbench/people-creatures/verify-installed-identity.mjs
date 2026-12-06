/** Install the published library through the real project creator, then prove every installed art byte and its provenance. */
import { createHash } from "node:crypto";
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { BinaryReader, readAnimation } from "../../../../packages/core/src/index.ts";
import { contentContribution, packStarter, parsePackManifest, planContentInstall, verifyContentInstall } from "../../../../packages/editor-model/src/content-pack.ts";
import { BUNDLED_CATALOG } from "../../../../packages/editor-model/src/bundled-content.ts";
import { createNewProject } from "../../../../packages/editor-model/src/new-project.ts";
import { createMemoryPlatformServices } from "../../../../packages/platform-services/src/testing.ts";

const pack = "content/library/people-creatures";
const proof = "media/basic-demo/workbench/people-creatures/proof";
const provenancePath = "Notices/people-creatures-provenance.json";
const roles = [["villager", "townsperson-villager", "characters"], ["courier", "townsperson-courier", "characters"], ["beetle", "beetle", "creatures"], ["wolf", "wolf", "creatures"], ["wisp", "wisp", "creatures"], ["golem", "golem", "creatures"]];
const dirs = ["south", "west", "east", "north"];
const stances = ["rest", "fight", "defend", "special", "die"];
const sha = (bytes) => createHash("sha256").update(bytes).digest("hex");
const read = (path) => readFileSync(path);
const failures = [];
const records = [];

const planned = planContentInstall(BUNDLED_CATALOG, ["people-creatures"]);
if (!planned.ok) throw new Error(planned.problems.join(" "));
const verified = await verifyContentInstall(planned.plan);
if (!verified.ok) throw new Error(verified.message);
const contribution = contentContribution(planned.plan, verified.files);
const host = createMemoryPlatformServices({ files: {} });
const starter = packStarter(BUNDLED_CATALOG, "people-creatures", { id: "people-creatures", excludes: [] });
if (starter.contribute === null) throw new Error("the published people-creatures pack cannot be installed");
const created = await createNewProject(host.fs, { gameName: "Identity check", mainFile: "Identity.gam", starters: ["people-creatures"] }, [starter]);
if (!created.ok) throw new Error(created.ok ? "" : created.message);

const packText = readFileSync(join(pack, "pack.json"), "utf8");
const parsed = parsePackManifest(packText);
if (!parsed.ok) throw new Error(parsed.problems.join(" "));
const packFiles = new Map(parsed.manifest.files.map((file) => [file.path, file]));
const installedProvenance = host.bytesOf(provenancePath);
if (installedProvenance === undefined) throw new Error(`${provenancePath} was not installed`);
const provenance = JSON.parse(Buffer.from(installedProvenance).toString("utf8"));
const expectedContribution = new Map(contribution.files.map((file) => [file.path, sha(file.bytes)]));
for (const [path, digest] of expectedContribution) {
  const actual = host.bytesOf(path);
  if (actual === undefined) {
    failures.push(`${path} was planned but not installed`);
    continue;
  }
  if (sha(actual) !== digest) failures.push(`${path} differs from the verified contribution`);
  const packed = packFiles.get(path);
  if (packed === undefined) failures.push(`${path} is not listed in the published pack manifest`);
  else if (packed.sha256 !== digest) failures.push(`${path} differs from the pack manifest digest`);
  const line = provenance.files?.[path];
  if (line === undefined) failures.push(`${path} has no installed provenance record`);
}

for (const [id, family, folder] of roles) {
  const source = join(proof, `candidate-${id}`);
  for (const dir of dirs) {
    const anmPath = join(source, `candidate-walk-${dir}.anm`);
    const anm = readAnimation(new BinaryReader(read(anmPath), anmPath));
    if (!anm.ok) throw new Error(anm.error.message);
    for (const [index, frame] of anm.value.frames.entries()) {
      const expected = sha(read(join(source, frame.image)));
      const relative = `Bitmap/${folder}/${family}/${dir}-0${index + 1}.png`;
      const actualBytes = host.bytesOf(relative);
      if (actualBytes === undefined) {
        failures.push(`${relative} was not installed`);
        continue;
      }
      const actual = sha(actualBytes);
      const packed = packFiles.get(relative);
      const line = provenance.files?.[relative];
      const issue = packed === undefined ? "no pack manifest entry" : provenance.files?.[relative] === undefined ? "no installed provenance entry" : null;
      if (issue !== null) failures.push(`${relative} has ${issue}`);
      const sourceEntry = packed === undefined ? undefined : parsed.manifest.sources.find((candidate) => candidate.id === packed.source);
      if (sourceEntry === undefined || sourceEntry.method === "procedural" || /procedural-archive/.test(sourceEntry.id)) failures.push(`${relative} is not attributed to generated reference art`);
      records.push({
        family, kind: "world", dir, frame: index + 1,
        source: `candidate-${id}/${frame.image}`, sourceSha256: expected,
        installedPath: relative, installedSha256: actual, match: expected === actual,
        packSha256: packed?.sha256 ?? null, packSource: packed?.source ?? null, packMethod: sourceEntry?.method ?? null,
        provenance: line?.candidateSource ?? null, prompt: line?.prompt ?? null,
      });
      if (expected !== actual) failures.push(`${family} ${dir}-0${index + 1} does not match the reviewed candidate`);
    }
  }
  for (const stance of stances) {
    const candidate = join(source, `${id}-battle-${stance}-64x64.png`);
    const expected = sha(read(candidate));
    for (let held = 1; held <= 3; held += 1) {
      const relative = `Bitmap/battle/${family}/${stance}-0${held}.png`;
      const actualBytes = host.bytesOf(relative);
      if (actualBytes === undefined) {
        failures.push(`${relative} was not installed`);
        continue;
      }
      const actual = sha(actualBytes);
      const packed = packFiles.get(relative);
      const line = provenance.files?.[relative];
      if (packed === undefined) failures.push(`${relative} has no pack manifest entry`);
      if (line === undefined) failures.push(`${relative} has no installed provenance entry`);
      const sourceEntry = packed === undefined ? undefined : parsed.manifest.sources.find((source) => source.id === packed.source);
      if (sourceEntry === undefined || sourceEntry.method === "procedural" || /procedural-archive/.test(sourceEntry.id)) failures.push(`${relative} is not attributed to generated reference art`);
      records.push({
        family, kind: "battle", stance, held, source: `candidate-${id}/${id}-battle-${stance}-64x64.png`,
        sourceSha256: expected, installedPath: relative, installedSha256: actual, match: expected === actual,
        packSha256: packed?.sha256 ?? null, packSource: packed?.source ?? null, packMethod: sourceEntry?.method ?? null,
        provenance: line?.candidateSource ?? null, prompt: line?.prompt ?? null,
      });
      if (expected !== actual) failures.push(`${family} battle ${stance}-0${held} does not match the reviewed candidate`);
    }
  }
}
const report = {
  pack,
  method: "createNewProject installed the verified published pack; every compared byte was read from the installed project file system",
  checked: records.length,
  worldFrames: records.filter((r) => r.kind === "world").length,
  battleCells: records.filter((r) => r.kind === "battle").length,
  failures,
  records,
};
writeFileSync(join(proof, "playback/pack/installed-identity.json"), JSON.stringify(report, null, 2) + "\n");
if (failures.length > 0) throw new Error(failures.join("; "));
console.log(JSON.stringify({ checked: report.checked, worldFrames: report.worldFrames, battleCells: report.battleCells, method: "installed" }));
