/** Publish people-creatures as the accepted tkr.content-pack: payload files/, strict manifest, provenance payload file. */
import { createHash, randomUUID } from "node:crypto";
import { copyFileSync, existsSync, linkSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, renameSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { BinaryReader, readAnimation, readCharacter } from "@tk-reawakened/core";
import { animationClosureProblems, parsePackManifest } from "@tk-reawakened/editor-model/content-validator";

const staging = resolve(process.argv[2] ?? "/tmp/tkr-people-creatures-pack/packs/people-creatures");
const dest = resolve(process.env.TKR_PUBLISH_DEST ?? "content/library/people-creatures");
const proof = "media/basic-demo/workbench/people-creatures/proof";
const repoRoot = resolve(dirname(fileURLToPath(import.meta.url)), "../../../..");
const repoPath = (...parts) => join(repoRoot, ...parts);
const lock = `${dest}.lock`;
const scratch = mkdtempSync(join(dirname(dest), ".people-creatures-build-"));
const token = `${process.pid}-${randomUUID()}`;
const sleep = (ms) => Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);
const holder = (path) => { try { return JSON.parse(readFileSync(path, "utf8")); } catch { return null; } };
const release = () => {
  try { const held = holder(lock); if (held?.token === token) rmSync(lock, { force: true }); } catch {}
  rmSync(scratch, { recursive: true, force: true });
};
process.on("exit", release);
process.on("SIGINT", () => { release(); process.exit(130); });
let lockHeld = false;
const candidate = join(scratch, `lock-${token}`);
writeFileSync(candidate, JSON.stringify({ pid: process.pid, token }));
const lockWaitMs = Number(process.env.TKR_PUBLISH_LOCK_WAIT_MS ?? 60000);
for (let attempt = 0; attempt < Math.max(1, Math.ceil(lockWaitMs / 100)) && !lockHeld; attempt += 1) {
  try { linkSync(candidate, lock); lockHeld = true; break; }
  catch (error) {
    if (error?.code !== "EEXIST") throw error;
    sleep(100);
  }
}
rmSync(candidate, { force: true });
if (!lockHeld) throw new Error(`publication lock ${lock} is still held after the wait window. Fail closed: do not delete it automatically. Verify no publisher is running and remove that lock by hand, then retry.`);
if (process.env.TKR_PUBLISH_TEST_READY_FILE !== undefined) writeFileSync(process.env.TKR_PUBLISH_TEST_READY_FILE, "ready");
if (process.env.TKR_PUBLISH_TEST_RELEASE_FILE !== undefined) {
  while (!existsSync(process.env.TKR_PUBLISH_TEST_RELEASE_FILE)) sleep(100);
} else if (process.env.TKR_PUBLISH_TEST_HOLD_MS !== undefined) sleep(Number(process.env.TKR_PUBLISH_TEST_HOLD_MS));
const build = join(scratch, "build");
const backup = `${dest}.old`;
const previous = `${dest}.previous`;
if (!existsSync(dest) && existsSync(backup)) renameSync(backup, dest);
if (!existsSync(staging)) throw new Error(`staging pack is missing: ${staging}`);
rmSync(build, { recursive: true, force: true });
const roles = [["villager","townsperson-villager","person"],["courier","townsperson-courier","person"],["beetle","beetle","creature"],["wolf","wolf","creature"],["wisp","wisp","creature"],["golem","golem","creature"]];
const familyOf = new Map(roles.map(([id,family]) => [family,id]));
const gaitRepair = JSON.parse(readFileSync(repoPath("media/basic-demo/workbench/people-creatures/proof/candidate-gait-transform.json"), "utf8"));
const gaitBySource = new Map(gaitRepair.records.map((record) => [record.path.split("/").at(-1), record]));
const gaitExpected = new Map();
const filesRoot = join(build, "files");
mkdirSync(filesRoot, { recursive: true });
function copyDir(dir) { for (const name of readdirSync(join(staging, dir))) { const from = join(staging, dir, name); const to = join(filesRoot, dir, name); if (statSync(from).isDirectory()) { mkdirSync(to, { recursive: true }); copyDir(join(dir, name)); } else { mkdirSync(dirname(to), { recursive: true }); copyFileSync(from, to); } } }
for (const dir of ["Bitmap", "Misc", "Chrs", "Enemy", "SpcMove"]) copyDir(dir);
const requiredSpecialMoves = ["pip-tonic-toss.spc", "destiny-signal-burst.spc", "shopkeeper-coin-toss.spc", "courier-parcel-drop.spc"];
for (const name of requiredSpecialMoves) {
  const packPath = `SpcMove/${name}`;
  const stagedPath = join(filesRoot, packPath);
  if (!existsSync(stagedPath)) throw new Error(`staged special move missing: ${packPath}`);
  const sourcePath = join(repoRoot, "media/basic-demo/SpcMove", name);
  if (!readFileSync(stagedPath).equals(readFileSync(sourcePath))) throw new Error(`staged special move bytes differ from source: ${packPath}`);
}
const sourceCourierPath = "media/basic-demo/Chrs/people/townsperson-courier.tem";
const courierPath = "Chrs/people/townsperson-courier.tem";
const sourceCourier = readCharacter(new BinaryReader(readFileSync(join(repoRoot, sourceCourierPath)), sourceCourierPath));
if (!sourceCourier.ok) throw new Error(`Courier source template is unreadable: ${sourceCourier.error.message}`);
const stagedCourier = readCharacter(new BinaryReader(readFileSync(join(filesRoot, courierPath)), courierPath));
if (!stagedCourier.ok) throw new Error(`staged Courier character is unreadable: ${stagedCourier.error.message}`);
if (JSON.stringify(stagedCourier.value.specialMoves) !== JSON.stringify(sourceCourier.value.specialMoves)
  || stagedCourier.value.specialMoveCategory !== sourceCourier.value.specialMoveCategory
  || stagedCourier.value.hasSpecialMoves !== sourceCourier.value.hasSpecialMoves) {
  throw new Error(`staged Courier special-move metadata differs from ${sourceCourierPath}`);
}
// atlas maps live in the reserved Bitmap tree, not a custom maps/ folder
for (const name of readdirSync(join(staging, "maps"))) {
  if (!name.endsWith(".json")) continue;
  const family = name.replace(/-(world|battle)\.json$/, "");
  const battle = name.endsWith("-battle.json");
  const kind = battle ? "battle" : (["townsperson-villager","townsperson-courier"].includes(family) ? "characters" : "creatures");
  const target = join(filesRoot, "Bitmap", kind, family, "atlas.json");
  const map = JSON.parse(readFileSync(join(staging, "maps", name), "utf8"));
  map.image = `Bitmap/${kind}/${family}/atlas.png`;
  mkdirSync(dirname(target), { recursive: true });
  writeFileSync(target, JSON.stringify(map, null, 2) + "\n");
}
mkdirSync(join(filesRoot, "Notices"), { recursive: true });
copyFileSync(join(staging, "Notices/people-creatures-generated.md"), join(filesRoot, "Notices/people-creatures.md"));

function recorded(id) { const p = repoPath(proof, `candidate-${id}/provenance.json`); return existsSync(p) ? JSON.parse(readFileSync(p, "utf8")) : {}; }
function promptOf(prov, section, fallback) { return section?.prompt?.path ?? prov.turnaround?.prompt?.path ?? prov.prompt?.path ?? fallback; }
function walkSection(prov, dir) { return dir === "south" ? prov.walkSouth : dir === "north" ? prov.walkNorth : prov.walkEastWest; }
function idleLineage(id, dir) {
  const source = join(proof, `candidate-${id}`);
  const anm = `${source}/candidate-idle-${dir}.anm`; const prov = recorded(id);
  if (existsSync(repoPath(anm))) return { candidateSource: anm, prompt: promptOf(prov, prov.turnaround, `${source}/prompt-front.txt`), derivation: "idle cel from reviewed idle ANM" };
  const stand = id === "wisp" ? `${source}/wisp-hover-${dir}-a-32x64.png` : dir === "south" ? (existsSync(repoPath(`${source}/${id}-front-32x64.png`)) ? `${source}/${id}-front-32x64.png` : `${source}/${id}-walk-south-a-32x64.png`) : `${source}/${id}-${dir}-32x64.png`;
  return { candidateSource: stand, prompt: promptOf(prov, dir === "south" ? prov : (prov.turnaround ?? prov), `${source}/prompt-front.txt`), derivation: "standing cel fallback (not an idle ANM); beetle south uses walk A" };
}
function lineage(path) {
  const parts = path.split("/"); const dirName = parts[0]; const family = parts[2]?.replace(/\.(png|anm|tem|ene|json)$/, "");
  const id = familyOf.get(family) ?? family; const source = join(proof, `candidate-${id}`); const name = parts.at(-1);
  if (dirName === "SpcMove" && name.endsWith(".spc")) return { candidateSource: `media/basic-demo/SpcMove/${name}`, prompt: "media/basic-demo/workbench/people-creatures/write-special-moves.mjs", derivation: "data-only special-move output from the repository-owned writer" };
  if (name === "atlas.json") { const battle = parts[1] === "battle"; const prov = recorded(id); return { candidateSource: battle ? promptOf(prov, prov.battle, `${source}/prompt-battle.txt`) : promptOf(prov, walkSection(prov, "east"), `${source}/prompt-front.txt`), prompt: battle ? promptOf(prov, prov.battle, `${source}/prompt-battle.txt`) : promptOf(prov, walkSection(prov, "east"), `${source}/prompt-front.txt`), derivation: battle ? "atlas map for the five reviewed battle cels" : "atlas map for the four reviewed direction clips" }; }
  if (name === "atlas.png") { const battle = parts[1] === "battle"; const prov = recorded(id); const prompt = battle ? promptOf(prov, prov.battle, `${source}/prompt-battle.txt`) : promptOf(prov, walkSection(prov, "east"), `${source}/prompt-front.txt`);
    const inputs = battle
      ? ["rest","fight","defend","special","die"].map((stance) => `${source}/${id}-battle-${stance}-64x64.png`).map((p) => ({ path: p, sha256: createHash("sha256").update(readFileSync(repoPath(p))).digest("hex") }))
      : ["south","east","west","north"].map((dir) => `${source}/candidate-walk-${dir}.anm`).map((p) => ({ path: p, sha256: createHash("sha256").update(readFileSync(repoPath(p))).digest("hex") }));
    return { candidateSource: prompt, prompt, inputs, derivation: battle ? "battle atlas composed from the five reviewed stance cels named in inputs" : "world atlas composed from the four reviewed direction ANMs named in inputs" }; }
  if (dirName === "Bitmap" && parts[1] === "battle") { const stance = name.match(/^(rest|fight|defend|special|die)-0\d\.png$/); if (stance) return { candidateSource: `${source}/${id}-battle-${stance[1]}-64x64.png`, prompt: promptOf(recorded(id), recorded(id).battle, `${source}/prompt-battle.txt`), derivation: "reviewed battle cel duplicated into held frames" }; }
  if (dirName === "Bitmap") {
    const m = name.match(/^(south|west|east|north)-0(\d)\.png$/);
    if (m) { const anmPath = `${source}/candidate-walk-${m[1]}.anm`; const anm = readAnimation(new BinaryReader(readFileSync(repoPath(anmPath)), anmPath)); const frame = anm.ok ? anm.value.frames[Number(m[2]) - 1]?.image : null; const prov = recorded(id); const gait = frame === null ? null : gaitBySource.get(frame);
      if (gait) gaitExpected.set(path, gait.outputSha256);
      return { candidateSource: frame ? `${source}/${frame}` : anmPath, candidateAnm: anmPath, prompt: promptOf(prov, walkSection(prov, m[1]), `${source}/prompt-walk-${m[1]}.txt`), derivation: `reviewed ${m[1]} ANM slot ${Number(m[2])} in reviewed order` + (gait ? `; gait repair input ${gait.input} (${gait.inputSha256}) -> output ${gait.outputSha256}; ${gait.transform}; timing ${JSON.stringify(gait.timing)}` : ""), ...(gait ? { gaitInput: gait.input, gaitInputSha256: gait.inputSha256, gaitOutputSha256: gait.outputSha256, gaitTransform: gait.transform, gaitTiming: gait.timing } : {}) }; }
    const idle = name.match(/^idle-(south|west|east|north)-0\d\.png$/); if (idle) return idleLineage(id, idle[1]);
  }
  if (dirName === "Misc" && name.endsWith(".anm")) {
    const walk = name.match(/^walk-(south|west|east|north)\.anm$/); if (walk) return { candidateSource: `${source}/candidate-walk-${walk[1]}.anm`, prompt: promptOf(recorded(id), walkSection(recorded(id), walk[1]), `${source}/prompt-walk-${walk[1]}.txt`), derivation: "ANM rewritten in reviewed order with reviewed delay" };
    const idle = name.match(/^idle-(south|west|east|north)\.anm$/); if (idle) { const base = idleLineage(id, idle[1]); return { ...base, derivation: `${base.derivation}; staged idle ANM` }; }
    return { candidateSource: `${source}/candidate-battle-${name.slice(0,-4)}.anm`, prompt: promptOf(recorded(id), recorded(id).battle, `${source}/prompt-battle.txt`), derivation: "battle clip holds three identical reviewed frames" };
  }
  if (path.endsWith(".tem") || path.endsWith(".ene")) return { candidateSource: `${source}/candidate-walk-east.anm`, prompt: promptOf(recorded(id), recorded(id).battle, `${source}/prompt-battle.txt`), derivation: "actor/enemy file written from staged clips and family stats" };
  return { candidateSource: "media/basic-demo/workbench/people-creatures/review-remediation.md", prompt: "media/basic-demo/workbench/people-creatures/review-remediation.md", derivation: "pack notice or metadata" };
}
function walk(dir) { return readdirSync(join(filesRoot, dir)).flatMap((name) => { const p = join(filesRoot, dir, name); return statSync(p).isDirectory() ? walk(join(dir, name)) : [join(dir, name).split("\\").join("/")]; }); }
const realFiles = ["Bitmap","Misc","Chrs","Enemy","SpcMove","Notices"].flatMap((dir) => existsSync(join(filesRoot, dir)) ? walk(dir) : []).sort();
const provenance = {};
for (const path of realFiles) provenance[path] = lineage(path);
const provenancePath = "Notices/people-creatures-provenance.json";
provenance[provenancePath] = { candidateSource: "media/basic-demo/workbench/people-creatures/proof", prompt: "media/basic-demo/workbench/people-creatures/proof", derivation: "exact per-file lineage for this pack" };
const provBytes = Buffer.from(JSON.stringify({ schema: "tkr.content-provenance", files: provenance }, null, 2) + "\n");
writeFileSync(join(filesRoot, provenancePath), provBytes);
const all = [...realFiles, provenancePath].sort();
const hash = (b) => createHash("sha256").update(b).digest("hex");
function sourceFor(path) { if (path.startsWith("Bitmap/")) return "generated-image-tools"; if (path.startsWith("SpcMove/")) return "procedural-special-moves"; if (path.startsWith("Notices/")) return "documents"; return "clip-and-actor-writers"; }
function purposeFor(path) { if (path === provenancePath) return "Exact per-file generation, prompt and derivation lineage."; if (path === "Notices/people-creatures.md") return "Licence and provenance notice that travels with the copied files."; if (path.startsWith("SpcMove/")) return "Data-only starter special-move definition."; return `Packaged file; exact lineage in ${provenancePath}.`; }
const manifest = JSON.parse(readFileSync(join(staging, "manifest.json"), "utf8"));
const sources = manifest.sources.map((s) => ({ id: s.id, method: s.method === "generated" ? "ai-assisted" : s.method, tool: s.tool ?? null, terms: s.terms ?? null, inputs: s.inputs ?? [], modifications: s.modifications ?? "", licence: s.licence }))
  .concat([{ id: "documents", method: "procedural", tool: "media/basic-demo/workbench/people-creatures/publish-library.mjs", terms: null, inputs: [], modifications: "Generated provenance payload and notice.", licence: "cc0-project" }]);
const pack = {
  schema: "tkr.content-pack", schemaVersion: 1, id: "people-creatures", version: "1.0.1", kind: "library",
  title: manifest.title, summary: manifest.summary, dependsOn: [],
  compatibility: { tileSize: 32, actorCell: "32x64", view: "640x480", notes: manifest.compatibility.notes },
  licences: manifest.licences.map((l) => ({ id: l.id, spdx: l.spdx, statement: l.statement })),
  sources,
  files: all.map((path) => { const bytes = readFileSync(join(filesRoot, path)); return { path, bytes: bytes.length, sha256: hash(bytes), purpose: purposeFor(path), source: sourceFor(path) }; }),
};
for (const [path, expected] of gaitExpected) { const entry = pack.files.find((file) => file.path === path); if (entry === undefined || entry.sha256 !== expected) throw new Error(`staged gait output mismatch for ${path}`); }
for (const clip of gaitRepair.clips) {
  const entry = pack.files.find((file) => file.path === clip.path);
  const bytes = entry === undefined ? undefined : readFileSync(join(filesRoot, entry.path));
  const sourceFamily = clip.path.split("/")[2];
  const sourceRole = sourceFamily === "townsperson-courier" ? "courier" : "villager";
  const sourceDir = clip.path.match(/walk-(east|west)\.anm$/)[1];
  const sourceClip = `media/basic-demo/workbench/people-creatures/proof/candidate-${sourceRole}/candidate-walk-${sourceDir}.anm`;
  const sourceHash = createHash("sha256").update(readFileSync(repoPath(sourceClip))).digest("hex");
  if (sourceHash !== clip.outputSha256) throw new Error(`candidate gait clip mismatch for ${clip.path}`);
  if (entry === undefined) throw new Error(`staged gait clip missing for ${clip.path}`);
  const parsedClip = readAnimation(new BinaryReader(bytes, clip.path));
  if (!parsedClip.ok || parsedClip.value.delay !== clip.delay) throw new Error(`staged gait clip delay mismatch for ${clip.path}`);
  const sourceAnm = readAnimation(new BinaryReader(readFileSync(repoPath(sourceClip)), sourceClip));
  if (!sourceAnm.ok || sourceAnm.value.frames.length !== parsedClip.value.frames.length) throw new Error(`staged gait clip frame count mismatch for ${clip.path}`);
  for (const [index, frame] of parsedClip.value.frames.entries()) {
    const expectedPath = join("media/basic-demo/workbench/people-creatures/proof", `candidate-${sourceRole}`, sourceAnm.value.frames[index].image);
    const stagedPath = join(filesRoot, "Bitmap", frame.image);
    if (!readFileSync(repoPath(expectedPath)).equals(readFileSync(stagedPath))) throw new Error(`staged gait clip frame order mismatch for ${clip.path} frame ${index + 1}`);
  }
}
for (const [id, family, kind] of roles) {
  const source = `media/basic-demo/workbench/people-creatures/proof/candidate-${id}`;
  for (const dir of ["south", "west", "east", "north"]) {
    const clipPath = `Misc/${kind === "person" ? "characters" : "creatures"}/${family}/walk-${dir}.anm`;
    const entry = pack.files.find((file) => file.path === clipPath);
    if (entry === undefined) throw new Error(`staged walk clip missing for ${clipPath}`);
    const stagedAnm = readAnimation(new BinaryReader(readFileSync(join(filesRoot, entry.path)), clipPath));
    const sourceAnm = readAnimation(new BinaryReader(readFileSync(repoPath(source, `candidate-walk-${dir}.anm`)), `${id}-walk-${dir}`));
    if (!stagedAnm.ok || !sourceAnm.ok || stagedAnm.value.frames.length !== sourceAnm.value.frames.length) throw new Error(`staged walk clip frame count mismatch for ${clipPath}`);
    if (stagedAnm.value.delay !== sourceAnm.value.delay) throw new Error(`staged clip delay mismatch for ${clipPath}: ${stagedAnm.value.delay} vs reviewed ${sourceAnm.value.delay}`);
    for (const [index, frame] of stagedAnm.value.frames.entries()) {
      const expectedPath = join(source, sourceAnm.value.frames[index].image);
      const stagedPath = join(filesRoot, "Bitmap", frame.image);
      if (!readFileSync(repoPath(expectedPath)).equals(readFileSync(stagedPath))) throw new Error(`staged clip frame order mismatch for ${clipPath} frame ${index + 1}`);
    }
  }
  for (const stance of ["rest", "fight", "defend", "special", "die"]) {
    const clipPath = `Misc/battle/${family}/${stance}.anm`;
    const entry = pack.files.find((file) => file.path === clipPath);
    if (entry === undefined) throw new Error(`staged battle clip missing for ${clipPath}`);
    const stagedAnm = readAnimation(new BinaryReader(readFileSync(join(filesRoot, entry.path)), clipPath));
    if (!stagedAnm.ok) throw new Error(stagedAnm.error.message);
    for (const [index, frame] of stagedAnm.value.frames.entries()) {
      const expected = join(source, `${id}-battle-${stance}-64x64.png`);
      if (!readFileSync(repoPath(expected)).equals(readFileSync(join(filesRoot, "Bitmap", frame.image)))) throw new Error(`staged battle cel mismatch for ${clipPath} frame ${index + 1}`);
    }
  }
}
const packText = JSON.stringify(pack, null, 2) + "\n";
const parsed = parsePackManifest(packText);
if (!parsed.ok) throw new Error(`publisher produced an invalid pack: ${parsed.problems.join(" ")}`);
const tempFiles = new Map();
for (const file of all) tempFiles.set(file, readFileSync(join(filesRoot, file)));
const closure = animationClosureProblems(all, (file) => tempFiles.get(file));
if (closure.length > 0) throw new Error(`publisher produced a broken animation closure: ${closure.join(" ")}`);
writeFileSync(join(build, "pack.json"), packText);
writeFileSync(join(build, "pack.sha256"), pack.files.map((f) => `${f.sha256}  ${f.path}`).join("\n") + "\n");
rmSync(previous, { recursive: true, force: true });
if (existsSync(backup)) renameSync(backup, previous);
const hadOld = existsSync(dest);
if (process.env.TKR_PUBLISH_TEST_SWAP_MARKER === "1") process.stderr.write("TKR_PUBLISH_TEST_SWAP_ATTEMPT\n");
if (hadOld) renameSync(dest, backup);
try {
  if (process.env.TKR_PUBLISH_DELETE_TEMP_BEFORE_SWAP === "1") rmSync(build, { recursive: true, force: true });
  renameSync(build, dest);
} catch (error) {
  if (hadOld && !existsSync(dest)) renameSync(backup, dest);
  throw error;
}
rmSync(backup, { recursive: true, force: true });
rmSync(previous, { recursive: true, force: true });
console.log(JSON.stringify({ dest, files: pack.files.length, sources: pack.sources.length }, null, 2));
release();
