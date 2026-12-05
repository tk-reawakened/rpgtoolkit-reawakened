/** Publish a tkr.content-pack library with payload under files/ and exact per-cel provenance. */
import { createHash } from "node:crypto";
import { copyFileSync, existsSync, mkdirSync, readFileSync, readdirSync, statSync, writeFileSync } from "node:fs";
import { dirname, join, relative, resolve } from "node:path";
import { BinaryReader, readAnimation } from "../../../../packages/core/src/index.ts";

const staging = resolve(process.argv[2] ?? "/tmp/tkr-people-creatures-pack/packs/people-creatures");
const dest = resolve("content/library/people-creatures");
const proof = "media/basic-demo/workbench/people-creatures/proof";
const roles = [["villager","townsperson-villager","person"],["courier","townsperson-courier","person"],["beetle","beetle","creature"],["wolf","wolf","creature"],["wisp","wisp","creature"],["golem","golem","creature"]];
const familyOf = new Map(roles.map(([id,family]) => [family,id]));
const payload = "files";
const dirs = ["Bitmap","Misc","Chrs","Enemy","maps"];
mkdirSync(join(dest, payload), { recursive: true });
function copyDir(dir) { for (const name of readdirSync(join(staging, dir))) { const from = join(staging, dir, name); const to = join(dest, payload, dir, name); if (statSync(from).isDirectory()) { mkdirSync(to, { recursive: true }); copyDir(join(dir, name)); } else { mkdirSync(dirname(to), { recursive: true }); copyFileSync(from, to); } } }
for (const dir of dirs) { if (!existsSync(join(staging, dir))) continue; mkdirSync(join(dest, payload, dir), { recursive: true }); copyDir(dir); }
mkdirSync(join(dest, "files/Notices"), { recursive: true });
copyFileSync(join(staging, "Notices/people-creatures-generated.md"), join(dest, "files/Notices/people-creatures.md"));
copyFileSync(join(staging, "LICENSE"), join(dest, "files/LICENSE"));
// repoint map image paths from the staging-relative form to this pack's payload
const mapsRoot = join(dest, payload, "maps");
for (const name of readdirSync(mapsRoot)) {
  if (!name.endsWith(".json")) continue;
  const p = join(mapsRoot, name); const map = JSON.parse(readFileSync(p, "utf8"));
  const family = name.replace(/-(world|battle)\.json$/, "");
  const kind = name.endsWith("-world.json") ? (["townsperson-villager","townsperson-courier"].includes(family) ? "characters" : "creatures") : "battle";
  map.image = `Bitmap/${kind}/${family}/atlas.png`;
  writeFileSync(p, JSON.stringify(map, null, 2) + "\n");
}
const hash = (b) => createHash("sha256").update(b).digest("hex");
function walk(dir) { return readdirSync(join(dest, dir)).flatMap((name) => { const p = join(dest, dir, name); return statSync(p).isDirectory() ? walk(join(dir, name)) : [join(dir, name).split("\\").join("/")]; }); }
const files = [payload].flatMap((dir) => existsSync(join(dest, dir)) ? (statSync(join(dest, dir)).isDirectory() ? walk(dir) : [dir]) : []).sort();
function recorded(id) { const p = join(proof, `candidate-${id}/provenance.json`); return existsSync(p) ? JSON.parse(readFileSync(p, "utf8")) : {}; }
function recordedPrompt(prov, section, fallback) { return section?.prompt?.path ?? prov.turnaround?.prompt?.path ?? prov.prompt?.path ?? fallback; }
function walkSection(prov, dir) { return dir === "south" ? prov.walkSouth : dir === "north" ? prov.walkNorth : prov.walkEastWest; }
function idleSource(id, dir) {
  const source = join(proof, `candidate-${id}`);
  const anm = `${source}/candidate-idle-${dir}.anm`;
  const prov = recorded(id);
  if (existsSync(anm)) return { candidateSource: anm, prompt: recordedPrompt(prov, prov.turnaround, `${source}/prompt-front.txt`), derivation: "idle cel from reviewed idle ANM" };
  const stand = id === "wisp" ? `${source}/wisp-hover-${dir}-a-32x64.png` : dir === "south" ? (existsSync(`${source}/${id}-front-32x64.png`) ? `${source}/${id}-front-32x64.png` : `${source}/${id}-walk-south-a-32x64.png`) : `${source}/${id}-${dir}-32x64.png`;
  const base = dir === "south" ? prov : (prov.turnaround ?? prov);
  return { candidateSource: stand, prompt: recordedPrompt(prov, base, `${source}/prompt-front.txt`), derivation: "standing cel fallback (not an idle ANM); beetle south uses walk A" };
}
function provenance(path) {
  const parts = path.split("/"); // files/<dir>/<kind>/<family>/...
  const dirName = parts[1]; const family = parts[3]?.replace(/\.(png|anm|tem|ene)$/, "");
  const id = familyOf.get(family) ?? family; const source = join(proof, `candidate-${id}`);
  const name = parts.at(-1);
  if (dirName === "Bitmap" && name === "atlas.png") {
    const battle = parts[2] === "battle";
    const prov = recorded(id);
    const worldPrompt = recordedPrompt(prov, walkSection(prov, "east"), `${source}/prompt-front.txt`);
    const battlePrompt = recordedPrompt(prov, prov.battle, `${source}/prompt-battle.txt`);
    return { candidateSource: battle ? battlePrompt : worldPrompt, prompt: battle ? battlePrompt : worldPrompt, derivation: battle ? "battle atlas composed from five reviewed stance cels" : "world atlas composed from the four reviewed direction clips" };
  }
  if (dirName === "Bitmap" && parts[2] === "battle") {
    const stance = name.match(/^(rest|fight|defend|special|die)-0\d\.png$/);
    if (stance) return { candidateSource: `${source}/${id}-battle-${stance[1]}-64x64.png`, prompt: `${source}/prompt-battle.txt`, derivation: "reviewed battle cel duplicated into held frames" };
  }
  if (dirName === "Bitmap") {
    const m = name.match(/^(south|west|east|north)-0(\d)\.png$/);
    if (m) {
      const anmPath = `${source}/candidate-walk-${m[1]}.anm`; const anm = readAnimation(new BinaryReader(readFileSync(anmPath), anmPath));
      const frame = anm.ok ? anm.value.frames[Number(m[2]) - 1]?.image : null;
      const prov = recorded(id); const section = walkSection(prov, m[1]);
      return { candidateSource: frame ? `${source}/${frame}` : anmPath, candidateAnm: anmPath, prompt: recordedPrompt(prov, section, `${source}/prompt-walk-${m[1]}.txt`), derivation: `reviewed ${m[1]} ANM slot ${Number(m[2])} (reviewed order), cropped/downscaled/palette-mapped` };
    }
    const idle = name.match(/^idle-(south|east|west|north)-0\d\.png$/);
    if (idle) return idleSource(id, idle[1]);
  }
  if (dirName === "Misc" && name.endsWith(".anm")) {
    const walk = name.match(/^walk-(south|east|west|north)\.anm$/);
    if (walk) return { candidateSource: `${source}/candidate-walk-${walk[1]}.anm`, prompt: `${source}/prompt-walk-${walk[1]}.txt`, derivation: "ANM rewritten in reviewed order with reviewed delay" };
    const idle = name.match(/^idle-(south|east|west|north)\.anm$/);
    if (idle) { const base = idleSource(id, idle[1]); return { candidateSource: base.candidateSource, prompt: base.prompt, derivation: `${base.derivation}; staged idle ANM` }; }
    const stance = name.replace(/\.anm$/, "");
    return { candidateSource: `${source}/candidate-battle-${stance}.anm`, prompt: recordedPrompt(recorded(id), recorded(id).battle, `${source}/prompt-battle.txt`), derivation: "battle clip holds three identical reviewed frames" };
  }
  if (dirName === "maps") {
    const family = parts[2].replace(/-(world|battle)\.json$/, ""); const rid = familyOf.get(family) ?? family; const src = join(proof, `candidate-${rid}`);
    const prov = recorded(rid); return { candidateSource: `${src}/candidate-walk-east.anm`, prompt: recordedPrompt(prov, walkSection(prov, "east"), `${src}/prompt-front.txt`), derivation: "atlas map generated from the reviewed staged frame slots" };
  }
  if (path.endsWith(".tem") || path.endsWith(".ene")) return { candidateSource: `${source}/candidate-walk-east.anm`, prompt: `${source}/prompt-battle.txt`, derivation: "actor/enemy file written from staged clips and family stats" };
  return { candidateSource: "media/basic-demo/workbench/people-creatures/review-remediation.md", prompt: "media/basic-demo/workbench/people-creatures/review-remediation.md", derivation: "pack notice or metadata" };
}
const manifest = JSON.parse(readFileSync(join(staging, "manifest.json"), "utf8"));
const assets = manifest.assets.map((asset) => ({ ...asset,
  atlases: { world: `${payload}/${asset.atlases.world}`, worldMap: `${payload}/${asset.atlases.worldMap}`, battle: `${payload}/${asset.atlases.battle}`, battleMap: `${payload}/${asset.atlases.battleMap}` },
  dependsOn: asset.dependsOn.map((p) => `${payload}/${p}`),
}));
const pack = {
  schema: "tkr.content-pack", schemaVersion: 1, id: "people-creatures", version: "1.0.0", kind: "library",
  title: manifest.title, summary: manifest.summary,
  dependsOn: [],
  compatibility: manifest.compatibility, licences: manifest.licences, sources: manifest.sources.map((s) => ({ ...s, method: s.method === "generated" ? "ai-assisted" : s.method })),
  files: files.map((physical) => {
    const path = physical.startsWith(`${payload}/`) ? physical.slice(payload.length + 1) : physical;
    const bytes = readFileSync(join(dest, physical));
    const prov = provenance(physical);
    return { path, bytes: bytes.length, sha256: hash(bytes), source: path.startsWith("Bitmap/") ? "generated-image-tools" : "clip-and-actor-writers", purpose: prov.derivation, ...prov };
  }),
};
writeFileSync(join(dest, "pack.json"), JSON.stringify(pack, null, 2) + "\n");
writeFileSync(join(dest, "pack.sha256"), pack.files.map((f) => `${f.sha256}  ${f.path}`).join("\n") + "\n");
console.log(JSON.stringify({ dest, files: pack.files.length, assets: pack.assets.length }, null, 2));
