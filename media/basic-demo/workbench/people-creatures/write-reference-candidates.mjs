/** Write candidate walk/idle/battle clips from the derived reference frames and their provenance records. */
import { createHash } from "node:crypto";
import { copyFileSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { writeAnimation } from "../../../../packages/core/src/index.ts";

const proof = "media/basic-demo/workbench/people-creatures/proof";
const roles = ["destiny", "pip", "darren", "townsperson-shopkeeper", "townsperson-villager", "townsperson-courier", "slime", "bat", "beetle", "wolf", "wisp", "golem"];
const dirs = ["south", "east", "north", "west"];
const stances = ["rest", "fight", "defend", "special", "die"];
const sha = (path) => createHash("sha256").update(readFileSync(path)).digest("hex");
const clip = (path, images, delay) => {
  const written = writeAnimation({ magic: "RPGTLKIT ANIM", major: 2, minor: 3, width: 32, height: 64,
    frames: images.map((image) => ({ image, transparent: { r: 255, g: 0, b: 255 }, sound: "" })), delay, residue: new Uint8Array() });
  if (!written.ok) throw new Error(written.error.message);
  writeFileSync(path, written.value);
};
for (const role of roles) {
  const folder = join(proof, "reference", role, "derived");
  mkdirSync(folder, { recursive: true });
  for (const direction of dirs) {
    const images = "abcd".split("").map((letter) => `${role}-walk-${direction}-${letter}-32x64.png`);
    for (const image of images) if (!readFileSync(join(folder, image)).length) throw new Error(`${role} ${direction} frame is empty`);
    clip(join(folder, `candidate-walk-${direction}.anm`), images, direction === "east" || direction === "west" ? 0.15 : 0.12);
    clip(join(folder, `candidate-idle-${direction}.anm`), [images[0]], 0.15);
  }
  for (const stance of stances) {
    const bytes = writeAnimation({ magic: "RPGTLKIT ANIM", major: 2, minor: 3, width: 64, height: 64,
      frames: [1, 2, 3].map(() => ({ image: `${role}-battle-${stance}-64x64.png`, transparent: { r: 255, g: 0, b: 255 }, sound: "" })),
      delay: { rest: 0.35, fight: 0.12, defend: 0.25, special: 0.2, die: 0.3 }[stance], residue: new Uint8Array() });
    if (!bytes.ok) throw new Error(bytes.error.message);
    writeFileSync(join(folder, `candidate-battle-${stance}.anm`), bytes.value);
  }
  const derivation = JSON.parse(readFileSync(join(folder, "reference-derivation.json"), "utf8"));
  const prompt = { path: join(proof, `reference/${role}/prompt-world.txt`), sha256: sha(join(proof, `reference/${role}/prompt-world.txt`)) };
  const battle = { path: join(proof, `reference/${role}/prompt-battle.txt`), sha256: sha(join(proof, `reference/${role}/prompt-battle.txt`)) };
  const provenance = {
    source: derivation.worldSource, battleSource: derivation.battleSource,
    prompt, turnaround: { prompt }, walkSouth: { prompt }, walkNorth: { prompt }, walkEastWest: { prompt }, battle: { prompt: battle },
  };
  writeFileSync(join(folder, "provenance.json"), JSON.stringify(provenance, null, 2) + "\n");
  copyFileSync(join(proof, `reference/${role}/prompt-world.txt`), join(folder, "prompt-world.txt"));
  copyFileSync(join(proof, `reference/${role}/prompt-battle.txt`), join(folder, "prompt-battle.txt"));
  console.log(JSON.stringify({ role, world: 16, battle: 5 }));
}
