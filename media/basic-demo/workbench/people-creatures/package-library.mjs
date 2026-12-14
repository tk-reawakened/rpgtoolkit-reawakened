/**
 * Bundle the staged family tree into an actual library pack directory with a truthful manifest, notice and catalog.
 * Writes only under the staging root (default /tmp/tkr-people-creatures-pack/packs/people-creatures).
 */
import { createHash } from "node:crypto";
import { copyFileSync, existsSync, mkdirSync, readFileSync, readdirSync, statSync, writeFileSync } from "node:fs";
import { dirname, join, relative, resolve } from "node:path";

const root = resolve(process.argv[2] ?? "/tmp/tkr-people-creatures-pack");
if (!root.startsWith("/tmp/")) throw new Error("refusing to bundle outside /tmp staging");
const pack = join(root, "packs/people-creatures");
mkdirSync(pack, { recursive: true });
const dirs = ["Bitmap", "Misc", "Chrs", "Enemy", "SpcMove"];
const files = [];
function copy(dir) { for (const name of readdirSync(join(root, dir))) { const from = join(root, dir, name); const to = join(pack, dir, name); if (statSync(from).isDirectory()) { mkdirSync(to, { recursive: true }); copy(join(dir, name)); } else { mkdirSync(dirname(to), { recursive: true }); copyFileSync(from, to); } } }
for (const dir of dirs) { mkdirSync(join(pack, dir), { recursive: true }); copy(dir); }
const mapsSource = join(root, "workbench/people-creatures/atlases");
if (existsSync(mapsSource)) { mkdirSync(join(pack, "maps"), { recursive: true }); for (const name of readdirSync(mapsSource)) { if (name.endsWith(".json")) { copyFileSync(join(mapsSource, name), join(pack, "maps", name)); } } }
function hash(bytes) { return createHash("sha256").update(bytes).digest("hex"); }
function sourceFor(path) {
  if (path.startsWith("SpcMove/") && path.endsWith(".spc")) return { source: "procedural-special-moves", licence: "cc0-project", purpose: "starter special-move definition" };
  if (path.startsWith("maps/")) return { source: "clip-and-actor-writers", licence: "cc0-project", purpose: "atlas frame map" };
  if (path.endsWith(".png")) return { source: "generated-image-tools", licence: "cc0-project", purpose: "generated world/battle frame or atlas" };
  if (path.endsWith(".anm")) return { source: "clip-and-actor-writers", licence: "cc0-project", purpose: "world or held battle animation clip" };
  if (path.endsWith(".tem") || path.endsWith(".ene")) return { source: "clip-and-actor-writers", licence: "cc0-project", purpose: "starter character or opponent definition" };
  return { source: "clip-and-actor-writers", licence: "cc0-project", purpose: "family metadata" };
}
function collect(dir) { for (const name of readdirSync(join(pack, dir))) { const p = join(pack, dir, name); if (statSync(p).isDirectory()) collect(join(dir, name)); else { const bytes = readFileSync(p); const path = relative(pack, p).replaceAll("\\", "/"); files.push({ path, bytes: bytes.length, sha256: hash(bytes), ...sourceFor(path) }); } } }
for (const dir of dirs) collect(dir);
if (existsSync(join(pack, "maps"))) collect("maps");
const roles = [
  ["townsperson-villager", "person", "Villager"], ["townsperson-courier", "person", "Courier"],
  ["beetle", "creature", "Beetle"], ["wolf", "creature", "Wolf"], ["wisp", "creature", "Wisp"], ["golem", "creature", "Golem"],
];
const dirs4 = ["south", "west", "east", "north"]; const stances = ["rest", "fight", "defend", "special", "die"];
const manifest = {
  schema: "tkr.family-manifest", schemaVersion: 1, id: "people-creatures", version: "0.2.0-generated-staging",
  title: "People and creatures (generated repair staging)",
  summary: "Six roles (villager, courier, beetle, wolf, wisp, golem) with four-direction world clips and five held battle stances. Hero/Mum and the other family roles are not in this pack.",
  releaseStatus: { state: "provisional", reason: "Generated-image staging bundle. Not release-accepted: awaits independent visual review and the project's release decision on provider terms.", blockers: ["visual-review", "provider-terms-record"] },
  compatibility: { visualQuality: "candidate generated art; idle 55 px humans / 26-30 px creatures; held battle frames", tileSize: 32, actorCell: "32x64", battleCell: "64x64", view: "640x480",
    notes: "World actors share the 32x64 cell and bottom-centre anchor (16,64). Humans face west and creatures face east in battle. Battle clips hold three identical frames per stance; this is a held pose, not animation." },
  licences: [
    { id: "cc0-project", spdx: "CC0-1.0", statement: "Dedicated to the public domain by the project only to the extent it holds rights. These are generated-image outputs; provider terms (OpenAI) also apply and are not waived by this dedication." },
  ],
  sources: [
    { id: "generated-image-tools", method: "generated", tool: "OpenAI image generation through codex", terms: "OpenAI Terms of Use (outputs) https://openai.com/policies/terms-of-use/", inputs: ["project-owned CC0 procedural reference frames and atlases", "text prompts recorded in the workbench proof folders"], modifications: "Cropping, downscaling, contact-point placement, palette mapping and drawn leg redraws; battle poses held as three identical cells.", licence: "cc0-project", provenanceComplete: true },
    { id: "clip-and-actor-writers", method: "procedural", tool: "Node scripts using the repository's own animation, character and enemy writers", terms: "Repository code licence", inputs: ["the generated frames above"], modifications: "Binary .anm clips, atlases and .tem/.ene files written from the staged frames and data; no art.", licence: "cc0-project", provenanceComplete: true },
    { id: "procedural-special-moves", method: "procedural", tool: "Node script write-special-moves.mjs, using the repository's own special-move and character writers.", terms: "Repository code licence.", inputs: ["Chrs/people/pip.tem", "Chrs/people/destiny.tem", "Chrs/people/townsperson-shopkeeper.tem", "Chrs/people/townsperson-courier.tem"], modifications: "Data only: one .spc per selected role and that role's first editor-visible special slot (index 1); the name describes the shipped special stance. No art is written or changed.", licence: "cc0-project", provenanceComplete: true },
  ],
  assets: roles.map(([family, kind, name]) => ({
    id: family, name, kind, source: { world: "generated-image-tools", battle: "generated-image-tools" },
    world: { cell: [32, 64], anchor: [16, 64], directions: dirs4, walkFrames: 4, clips: Object.fromEntries(["walk", "idle"].flatMap((k) => dirs4.map((d) => [`${k}-${d}`, `Misc/${kind === "person" ? "characters" : "creatures"}/${family}/${k}-${d}.anm`]))) },
    battle: { cell: [64, 64], facing: kind === "person" ? "west" : "east", heldFrames: 3, stances: Object.fromEntries(stances.map((s) => [s, `Misc/battle/${family}/${s}.anm`])) },
    atlases: { world: `Bitmap/${kind === "person" ? "characters" : "creatures"}/${family}/atlas.png`, worldMap: `maps/${family}-world.json`, battle: `Bitmap/battle/${family}/atlas.png`, battleMap: `maps/${family}-battle.json` },
    dependsOn: [`Bitmap/${kind === "person" ? "characters" : "creatures"}/${family}/atlas.png`, `Bitmap/battle/${family}/atlas.png`, kind === "person" ? `Chrs/people/${family}.tem` : `Enemy/creatures/${family}.ene`],
  })),
  files,
};
const notice = `# People and creatures (generated repair staging): notice

This bundle contains six roles: villager, courier, beetle, wolf, wisp and golem. Hero, Mum and the rest of the family are not included.

## Source and terms

The artwork was generated with OpenAI image-generation tools through codex, then cropped, downscaled, contact-placed,
palette-mapped and, for Destiny (not in this bundle), redrawn. Inputs were the project's own CC0 procedural reference
frames/atlases and text prompts. Provider terms apply to the generated outputs.

The four starter .spc files are data-only outputs of write-special-moves.mjs, using the repository's special-move
and character writers. No artwork is written or changed by those files.

The project dedicates these files under CC0 1.0 only to the extent it holds rights. This notice is not a claim that
provider terms are waived, and it is not release acceptance.

## Provenance

Prompts, provider/session logs, source sheets and per-frame hashes remain in the repository workbench
(\`media/basic-demo/workbench/people-creatures/proof/candidate-*/\`); release bundles do not carry workbench history.
`;
const catalog = { schema: "tkr.release-catalog", catalogVersion: 1, pack: "people-creatures", version: manifest.version, files, dependencies: [], notices: ["Notices/people-creatures-generated.md"], manifest: "manifest.json" };
for (const [path, data] of [["manifest.json", manifest], ["catalog.json", catalog], ["Notices/people-creatures-generated.md", notice]]) {
  const to = join(pack, path); mkdirSync(dirname(to), { recursive: true }); writeFileSync(to, typeof data === "string" ? data : JSON.stringify(data, null, 2) + "\n");
}
writeFileSync(join(pack, "LICENSE"), "CC0-1.0 to the extent the project holds rights; upstream provider terms apply.\n");
console.log(JSON.stringify({ pack, files: files.length, assets: manifest.assets.length }, null, 2));
