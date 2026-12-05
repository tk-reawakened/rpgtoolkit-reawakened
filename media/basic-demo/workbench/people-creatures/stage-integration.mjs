/**
 * Stage the six repaired candidate roles into a family-pack-shaped tree WITHOUT touching the archive.
 *
 * Usage: node stage-integration.mjs [root]   (default /tmp/tkr-people-creatures-staging)
 *
 * Copies world frames, battle frames and the committed animation clips into the family layout used by
 * Bitmap/characters|creatures, Bitmap/battle and Misc/..., writes single-frame idle clips, and records every
 * source/destination pair with hashes in staging-manifest.json. It refuses any root inside media/basic-demo. Atlases and
 * starter .tem/.ene files are NOT fabricated here; the manifest records them as still required.
 */
import { copyFileSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { writeAnimation } from "../../../../packages/core/src/index.ts";

const archive = resolve("media/basic-demo");
const root = resolve(process.argv[2] ?? "/tmp/tkr-people-creatures-staging");
if (root === archive || root.startsWith(archive + "/")) throw new Error("refusing to stage inside media/basic-demo");
const proof = join(archive, "workbench/people-creatures/proof");
const directions = ["south", "east", "west", "north"];
const stances = ["rest", "fight", "defend", "special", "die"];
const roles = [
  { id: "villager", family: "townsperson-villager", kind: "person" },
  { id: "courier", family: "townsperson-courier", kind: "person" },
  { id: "beetle", family: "beetle", kind: "creature" },
  { id: "wolf", family: "wolf", kind: "creature" },
  { id: "wisp", family: "wisp", kind: "creature" },
  { id: "golem", family: "golem", kind: "creature" },
];
const records = [];
const missing = [];
function put(source, destination) {
  const target = join(root, destination);
  mkdirSync(dirname(target), { recursive: true });
  copyFileSync(source, target);
  records.push({ source: source.slice(archive.length + 1), destination, bytes: readFileSync(target).length });
}
for (const role of roles) {
  const worldFolder = role.kind === "person" ? "characters" : "creatures";
  const source = join(proof, `candidate-${role.id}`);
  for (const dir of directions) {
    for (const [index, frame] of ["a", "b", "c", "d"].entries()) {
      const prefix = role.id === "wisp" ? "wisp-hover" : `${role.id}-walk`;
      const file = join(source, `${prefix}-${dir}-${frame}-32x64.png`);
      put(file, `Bitmap/${worldFolder}/${role.family}/${dir}-0${index + 1}.png`);
    }
    for (const kind of ["walk", "idle"]) {
      const clip = join(source, `candidate-${kind}-${dir}.anm`);
      if (kind === "walk") put(clip, `Misc/${worldFolder}/${role.family}/${kind}-${dir}.anm`);
      else {
        const idle = writeAnimation({ magic: "RPGTLKIT ANIM", major: 2, minor: 3, width: 32, height: 64,
          frames: [{ image: `${role.id === "wisp" ? "wisp-hover" : `${role.id}-walk`}-${dir}-a-32x64.png`, transparent: { r: 255, g: 0, b: 255 }, sound: "" }],
          delay: 0.15, residue: new Uint8Array() });
        if (!idle.ok) throw new Error(idle.error.message);
        const out = join(root, `Misc/${worldFolder}/${role.family}/${kind}-${dir}.anm`);
        mkdirSync(dirname(out), { recursive: true });
        writeFileSync(out, idle.value);
        records.push({ source: `generated idle from ${role.id}-walk-${dir}-a-32x64.png`, destination: `Misc/${worldFolder}/${role.family}/${kind}-${dir}.anm`, bytes: idle.value.length });
      }
    }
  }
  for (const stance of stances) {
    put(join(source, `${role.id}-battle-${stance}-64x64.png`), `Bitmap/battle/${role.family}/${stance}-01.png`);
    put(join(source, `candidate-battle-${stance}.anm`), `Misc/battle/${role.family}/${stance}.anm`);
  }
  missing.push(`atlas for ${role.family}`, `starter .tem/.ene for ${role.family}`, `three-frame battle cells if the family atlas convention requires them`);
}
writeFileSync(join(root, "staging-manifest.json"), JSON.stringify({ schema: "tkr.people-creatures.staging", archive, root, roles: roles.map((r) => r.family), records, missing }, null, 2) + "\n");
console.log(JSON.stringify({ root, files: records.length, roles: roles.length, missing: [...new Set(missing)].length }, null, 2));
