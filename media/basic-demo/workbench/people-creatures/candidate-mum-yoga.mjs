/**
 * Write the staged yoga-pose clip for the Mum opening candidate and print the supplied Mum hashes that must not change.
 *
 *   node media/basic-demo/workbench/people-creatures/candidate-mum-yoga.mjs
 */
import { createHash } from "node:crypto";
import { mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { writeAnimation } from "../../../../packages/core/src/index.ts";

const here = dirname(fileURLToPath(import.meta.url));
const archive = resolve(here, "..", "..");
const dir = join(here, "proof", "candidate-mum-yoga");
const project = join(dir, "project");
mkdirSync(join(project, "Misc", "characters", "mum"), { recursive: true });
mkdirSync(join(project, "Bitmap", "characters", "mum"), { recursive: true });

const frame = new Uint8Array(readFileSync(join(dir, "mum-yoga-32x64.png")));
writeFileSync(join(project, "Bitmap", "characters", "mum", "yoga-tree-01.png"), frame);
const result = writeAnimation({
  magic: "RPGTLKIT ANIM", major: 2, minor: 3, width: 32, height: 64,
  frames: [{ image: "characters/mum/yoga-tree-01.png", transparent: { r: 255, g: 0, b: 255 }, sound: "" }],
  delay: 0.5, residue: new Uint8Array(),
});
if (!result.ok) throw new Error(result.error.message);
writeFileSync(join(project, "Misc", "characters", "mum", "yoga-tree.anm"), result.value);

// Supplied Mum files that must stay byte-identical (the candidate adds files; it never edits these).
const supplied = [
  ...readdirSync(join(archive, "Bitmap", "characters", "mum")).filter((name) => name.endsWith(".png")).sort()
    .map((name) => `Bitmap/characters/mum/${name}`),
  ...readdirSync(join(archive, "Misc", "characters", "mum")).filter((name) => name.endsWith(".anm")).sort()
    .map((name) => `Misc/characters/mum/${name}`),
];
const hashes = Object.fromEntries(supplied.map((path) => [path, createHash("sha256").update(readFileSync(join(archive, path))).digest("hex")]));
writeFileSync(join(dir, "supplied-mum-hashes.json"), JSON.stringify(hashes, null, 2) + "\n");
console.log(`staged yoga clip; recorded ${supplied.length} supplied Mum hashes`);
