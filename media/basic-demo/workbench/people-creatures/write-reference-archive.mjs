/** Write archive walk/idle/battle ANMs from the installed reference frames. */
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { writeAnimation } from "../../../../packages/core/src/index.ts";

if (process.env.TKR_PROMOTE_PROPOSALS !== "1") throw new Error("proposal tooling only: set TKR_PROMOTE_PROPOSALS=1 after independent identity review to write the archive");
const archive = "media/basic-demo";
const roles = [["destiny", "characters"], ["pip", "characters"], ["darren", "characters"], ["townsperson-shopkeeper", "characters"], ["townsperson-villager", "characters"], ["townsperson-courier", "characters"], ["slime", "creatures"], ["bat", "creatures"], ["beetle", "creatures"], ["wolf", "creatures"], ["wisp", "creatures"], ["golem", "creatures"]];
const dirs = ["south", "east", "north", "west"];
const stances = ["rest", "fight", "defend", "special", "die"];
function write(path, width, height, images, delay) {
  const result = writeAnimation({ magic: "RPGTLKIT ANIM", major: 2, minor: 3, width, height, frames: images.map((image) => ({ image, transparent: { r: 255, g: 0, b: 255 }, sound: "" })), delay, residue: new Uint8Array() });
  if (!result.ok) throw new Error(result.error.message);
  writeFileSync(path, result.value);
}
for (const role of ["hero", "mum"]) {
  for (const stance of stances) {
    const delay = { rest: 0.35, fight: 0.12, defend: 0.25, special: 0.2, die: 0.3 }[stance];
    write(join(archive, "Misc/battle", role, `${stance}.anm`), 64, 64,
      [1, 2, 3].map((index) => `battle/${role}/${stance}-0${index}.png`), delay);
  }
  console.log(JSON.stringify({ role, wrote: 5 }));
}
for (const [role, folder] of roles) {
  for (const direction of dirs) {
    const images = [1, 2, 3, 4].map((index) => `${folder}/${role}/${direction}-0${index}.png`);
    for (const image of images) if (!readFileSync(join(archive, "Bitmap", image)).length) throw new Error(`missing ${image}`);
    write(join(archive, "Misc", folder, role, `walk-${direction}.anm`), 32, 64, images, direction === "east" || direction === "west" ? 0.15 : 0.12);
    write(join(archive, "Misc", folder, role, `idle-${direction}.anm`), 32, 64, [images[0]], 0.15);
  }
  for (const stance of stances) {
    const delay = { rest: 0.35, fight: 0.12, defend: 0.25, special: 0.2, die: 0.3 }[stance];
    write(join(archive, "Misc/battle", role, `${stance}.anm`), 64, 64,
      [1, 2, 3].map((index) => `battle/${role}/${stance}-0${index}.png`), delay);
    if (role === "darren") write(join(archive, "Misc/battle/darren-enemy", `${stance}.anm`), 64, 64,
      [1, 2, 3].map((index) => `battle/darren-enemy/${stance}-0${index}.png`), delay);
  }
  console.log(JSON.stringify({ role, wrote: 9 }));
}
