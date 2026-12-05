/** Publish the staged six-role pack to the shared content library with per-cel provenance. */
import { createHash } from "node:crypto";
import { copyFileSync, existsSync, mkdirSync, readFileSync, readdirSync, statSync, writeFileSync } from "node:fs";
import { dirname, join, relative, resolve } from "node:path";
import { BinaryReader, readAnimation } from "../../../../packages/core/src/index.ts";

const staging = resolve(process.argv[2] ?? "/tmp/tkr-people-creatures-pack/packs/people-creatures");
const dest = resolve("content/library/people-creatures");
if (dest.includes("media/basic-demo")) throw new Error("shared library is not the demo archive");
const proof = "media/basic-demo/workbench/people-creatures/proof";
const roles = [["villager","townsperson-villager","person"],["courier","townsperson-courier","person"],["beetle","beetle","creature"],["wolf","wolf","creature"],["wisp","wisp","creature"],["golem","golem","creature"]];
const familyOf = new Map(roles.map(([id,family]) => [family,id]));
function idleSource(id, dir) {
  const source = join(proof, `candidate-${id}`);
  const anm = `${source}/candidate-idle-${dir}.anm`;
  if (existsSync(anm)) return { candidateSource: anm, prompt: `${source}/prompt-front.txt`, derivation: "idle cel from reviewed idle ANM" };
  const stand = id === "wisp" ? `${source}/wisp-hover-${dir}-a-32x64.png` : dir === "south" ? (existsSync(`${source}/${id}-front-32x64.png`) ? `${source}/${id}-front-32x64.png` : `${source}/${id}-walk-south-a-32x64.png`) : `${source}/${id}-${dir}-32x64.png`;
  return { candidateSource: stand, prompt: `${source}/prompt-front.txt`, derivation: "standing cel fallback (not an idle ANM); beetle south uses walk A" };
}
const dirs = ["Bitmap","Misc","Chrs","Enemy","maps","Notices"];
mkdirSync(dest, { recursive: true });
function copyDir(dir) { for (const name of readdirSync(join(staging, dir))) { const from = join(staging, dir, name); const to = join(dest, dir, name); if (statSync(from).isDirectory()) { mkdirSync(to, { recursive: true }); copyDir(join(dir, name)); } else { mkdirSync(dirname(to), { recursive: true }); copyFileSync(from, to); } } }
for (const dir of dirs) { if (!existsSync(join(staging, dir))) continue; mkdirSync(join(dest, dir), { recursive: true }); copyDir(dir); }
copyFileSync(join(staging, "LICENSE"), join(dest, "LICENSE"));
const hash = (b) => createHash("sha256").update(b).digest("hex");
function walk(dir) { return readdirSync(join(dest, dir)).flatMap((name) => { const p = join(dest, dir, name); return statSync(p).isDirectory() ? walk(join(dir, name)) : [join(dir, name).split("\\").join("/")]; }); }
const files = dirs.flatMap((dir) => existsSync(join(dest, dir)) ? walk(dir) : []).sort();
function candidateFor(path) {
  const parts = path.split("/");
  const family = parts[2]?.replace(/\.(png|anm|tem|ene)$/, "");
  const id = familyOf.get(family) ?? family;
  const source = join(proof, `candidate-${id}`);
  if (path.startsWith("Bitmap/") && path.endsWith(".png")) {
    const name = parts.at(-1); const stance = name.match(/^(rest|fight|defend|special|die)-0\d\.png$/);
    if (stance) return { candidateSource: `${source}/${id}-battle-${stance[1]}-64x64.png`, prompt: `${source}/prompt-battle.txt`, derivation: "cropped battle cel duplicated into three held cells" };
    const m = name.match(/^(south|west|east|north)-0(\d)\.png$/);
    if (m) {
      const anmPath = `${source}/candidate-walk-${m[1]}.anm`;
      const anm = readAnimation(new BinaryReader(readFileSync(anmPath), anmPath));
      const frame = anm.ok ? anm.value.frames[Number(m[2]) - 1]?.image : null;
      const promptCandidate = [`${source}/prompt-walk-${m[1]}.txt`, `${source}/prompt-walk-${m[1]}-v2.txt`, `${source}/prompt-walk-${m[1]}-v3.txt`, `${source}/prompt-walk-side.txt`, `${source}/prompt-walk-rear.txt`].find((p) => existsSync(p));
      return { candidateSource: frame ? `${source}/${frame}` : anmPath, candidateAnm: anmPath, prompt: promptCandidate ?? `${source}/prompt-walk-${m[1]}.txt`, derivation: `reviewed ANM slot ${Number(m[2])} (order A,C,B,D), cropped/downscaled/palette-mapped` };
    }
    if (name.startsWith("atlas.")) return { candidateSource: `${source}/candidate-walk-east.anm`, prompt: `${source}/prompt-walk-side.txt`, derivation: "atlas composed from staged frames" };
    const idle = name.match(/^idle-(south|east|west|north)-0\d\.png$/);
    if (idle) { return idleSource(id, idle[1]); }
  }
  if (path.startsWith("Misc/") && path.endsWith(".anm")) {
    const name = parts.at(-1);
    if (name.startsWith("walk-")) return { candidateSource: `${source}/candidate-walk-${name.slice(5, -4)}.anm`, prompt: `${source}/prompt-walk-${name.slice(5, -4)}.txt`, derivation: "ANM rewritten in staged frame order with reviewed delay" };
    const idle = name.match(/^idle-(south|east|west|north)\.anm$/);
    if (idle) { const base = idleSource(id, idle[1]); return { candidateSource: base.candidateSource, prompt: base.prompt, derivation: `${base.derivation}; staged idle ANM` }; }
    return { candidateSource: `${source}/candidate-battle-${name.slice(0, -4)}.anm`, prompt: `${source}/prompt-battle.txt`, derivation: "battle clip held three identical frames" };
  }
  if (path.startsWith("maps/")) {
    const family = parts[1].replace(/-(world|battle)\.json$/, ""); const rid = familyOf.get(family) ?? family; const src = join(proof, `candidate-${rid}`);
    return { candidateSource: `${src}/candidate-walk-east.anm`, prompt: existsSync(`${src}/prompt-walk-side.txt`) ? `${src}/prompt-walk-side.txt` : `${src}/prompt-front.txt`, derivation: "atlas map generated from the staged frame slots" };
  }
  if (path.endsWith(".tem") || path.endsWith(".ene")) return { candidateSource: `${source}/candidate-walk-east.anm`, prompt: `${source}/prompt-battle.txt`, derivation: "actor/enemy file written from staged clips and family stats" };
  return { candidateSource: "media/basic-demo/workbench/people-creatures/review-remediation.md", prompt: "media/basic-demo/workbench/people-creatures/review-remediation.md", derivation: "pack notice or metadata" };
}
const manifest = JSON.parse(readFileSync(join(staging, "manifest.json"), "utf8"));
const pack = {
  schema: "tkr.library-pack", schemaVersion: 1, id: "people-creatures", version: manifest.version,
  title: manifest.title, summary: manifest.summary,
  discovery: { kind: "shared-library-pack", entry: "pack.json" },
  rights: { state: "provisional-generated", note: "Generated-image outputs. CC0 dedication only to the extent the project holds rights; OpenAI provider terms apply. Not release-accepted." },
  compatibility: manifest.compatibility,
  licences: manifest.licences, sources: manifest.sources, assets: manifest.assets,
  notices: ["Notices/people-creatures-generated.md"],
  files: files.map((path) => { const bytes = readFileSync(join(dest, path)); return { path, bytes: bytes.length, sha256: hash(bytes), licence: path.startsWith("Bitmap/") ? "cc0-project" : "cc0-project", ...candidateFor(path) }; }),
  mapRoot: "maps",
};
writeFileSync(join(dest, "pack.json"), JSON.stringify(pack, null, 2) + "\n");
writeFileSync(join(dest, "pack.sha256"), pack.files.map((f) => `${f.sha256}  ${f.path}`).join("\n") + "\n");
console.log(JSON.stringify({ dest, files: pack.files.length, assets: pack.assets.length }, null, 2));
