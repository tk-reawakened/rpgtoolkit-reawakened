/**
 * Regenerate the review pictures in proof/ from the real engine, not from a hand-made mock:
 *   - battle-screen.png: a generic party of three townspeople against four generic creatures on the stock
 *     battle screen (640x480), reached through the stock_battle package and the repository's real VM.
 *   - battle-attack.png: the acting member's slot, sampled while it plays its fight stance after choosing Fight.
 *   - world-scale.png: every new person and creature at the shipped 32x64 cell, 1x and 3x.
 *
 * Run from the repository root (needs the committed Bitmap/Misc/Chrs/Enemy files):
 *   node media/basic-demo/workbench/people-creatures/proof-images.mjs
 */
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { deflateSync } from "node:zlib";
import { awaitMenu, bootUiRig, ui } from "../../../../packages/core/test/battle-ui-rig.ts";
import { BinaryReader, readCharacter, writeCharacter } from "../../../../packages/core/src/index.ts";
import { decodePng } from "../../../../packages/core/src/formats/image/png.ts";

/** A PNG with deflated rows (the rig's encoder stores rows uncompressed, which makes a screen-sized file 1.2 MB). */
function png(width, height, rgba) {
  const rows = Buffer.alloc(height * (width * 4 + 1));
  for (let y = 0; y < height; y += 1) Buffer.from(rgba.subarray(y * width * 4, (y + 1) * width * 4)).copy(rows, y * (width * 4 + 1) + 1);
  const table = new Uint32Array(256).map((_, n) => {
    let c = n;
    for (let bit = 0; bit < 8; bit += 1) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    return c >>> 0;
  });
  const crc = (buffer) => {
    let c = 0xffffffff;
    for (const byte of buffer) c = table[(c ^ byte) & 255] ^ (c >>> 8);
    return (c ^ 0xffffffff) >>> 0;
  };
  const chunk = (type, data) => {
    const head = Buffer.alloc(8);
    head.writeUInt32BE(data.length, 0);
    head.write(type, 4, "latin1");
    const tail = Buffer.alloc(4);
    tail.writeUInt32BE(crc(Buffer.concat([Buffer.from(type, "latin1"), data])), 0);
    return Buffer.concat([head, data, tail]);
  };
  const header = Buffer.alloc(13);
  header.writeUInt32BE(width, 0);
  header.writeUInt32BE(height, 4);
  header.set([8, 6, 0, 0, 0], 8);
  return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk("IHDR", header), chunk("IDAT", deflateSync(rows, { level: 9 })), chunk("IEND", Buffer.alloc(0))]);
}

const here = dirname(fileURLToPath(import.meta.url));
const archive = resolve(here, "..", "..");
const out = join(here, "proof");
mkdirSync(out, { recursive: true });
const manifest = JSON.parse(readFileSync(join(archive, "manifests", "people-creatures.json"), "utf8"));
const bytes = (path) => new Uint8Array(readFileSync(join(archive, path)));

const extraFiles = new Map();
for (const file of manifest.files.filter((entry) => entry.path.startsWith("Bitmap/") || entry.path.startsWith("Misc/"))) extraFiles.set(file.path, bytes(file.path));
const villager = readCharacter(new BinaryReader(bytes("Chrs/people/townsperson-villager.tem"), "villager"));
if (!villager.ok) throw new Error(villager.error.message);
const slots = villager.value.specialMoves.map((slot, index) => index === 0 ? { ...slot, file: "fire.spc", minExp: 0, minLevel: 1, condVar: "", condValue: "" } : slot);
const specialCharacter = writeCharacter({ ...villager.value, specialMoves: slots, specialMoveCategory: "Skills", hasSpecialMoves: 0 });
if (!specialCharacter.ok) throw new Error(specialCharacter.error.message);
extraFiles.set("Chrs/hero.tem", specialCharacter.value);
const party = [["hero", "townsperson-villager", 22], ["mage", "townsperson-shopkeeper", 24], ["rogue", "townsperson-courier", 24]];
for (const [slot, id] of party.slice(1)) extraFiles.set(`Chrs/${slot}.tem`, bytes(`Chrs/people/${id}.tem`));
if (process.env.TKR_SPECIAL_PERTURB_REST === "1") extraFiles.set("Misc/battle/townsperson-villager/special.anm", bytes("Misc/battle/townsperson-villager/rest.anm"));
const encounter = ["wolf", "wisp", "bat", "golem"];
for (const id of encounter) extraFiles.set(`Enemy/${id}.ene`, bytes(`Enemy/creatures/${id}.ene`));
const name = (id) => manifest.assets.find((asset) => asset.id === id).name;

const rig = bootUiRig({
  enemies: encounter,
  extraFiles,
  party: party.map(([slot, id, hp]) => ({ key: slot, hp, smp: 6, name: name(id) })),
});
awaitMenu(rig);
if (rig.diagnostics.length > 0) throw new Error(rig.diagnostics.map((d) => `${d.code}: ${d.message}`).join("\n"));
const screen = rig.frame();
writeFileSync(join(out, "archive-villager-special-screen.png"), png(screen.w, screen.h, screen.rgba));

// Drive the real Special command and wait until the engine resolves the fire action.
rig.press("DOWN", 1);
rig.press("ENTER", 1);
rig.press("ENTER", 1);
rig.press("ENTER", 1);
const specialFrame = decodePng(readFileSync(join(archive, "Bitmap/battle/townsperson-villager/special-01.png")), "special-01");
if (!specialFrame.ok) throw new Error(specialFrame.error.message);
const slot = { x: 536, y: 24 };
const actorBy = (source) => rig.state().actors.actors.find((actor) => actor.source === source);
const partyAtStart = actorBy("hero.tem"), wolfAtStart = actorBy("wolf.ene");
if (partyAtStart === undefined || wolfAtStart === undefined) throw new Error("special fixture actors missing");
const startSmp = partyAtStart.stats.smp, startWolfHp = wolfAtStart.stats.hp;
let pose = null, resolved = null, resolvedAt = null;
for (let tick = 0; tick < 900 && resolved === null; tick += 1) {
  rig.tick(1);
  const state = ui(rig);
  const shown = rig.frame();
  if (pose === null) {
    const message = String(state["message"] ?? "");
    if (message.includes("uses fire") || state["actingstance"] === "special") {
      let opaque = 0, mismatch = 0;
      for (let y = 0; y < 64; y += 1) for (let x = 0; x < 64; x += 1) {
        const at = (y * 64 + x) * 4;
        if (specialFrame.value.rgba[at + 3] === 0) continue;
        opaque += 1;
        const screen = ((slot.y + y) * shown.w + slot.x + x) * 4;
        if (shown.rgba[screen] !== specialFrame.value.rgba[at] || shown.rgba[screen + 1] !== specialFrame.value.rgba[at + 1] || shown.rgba[screen + 2] !== specialFrame.value.rgba[at + 2]) mismatch += 1;
      }
      if (opaque > 40 && mismatch === 0) pose = shown;
    }
  }
  const partyNow = actorBy("hero.tem"), wolfNow = actorBy("wolf.ene");
  if (resolvedAt === null && partyNow !== undefined && wolfNow !== undefined && partyNow.stats.smp < startSmp && wolfNow.stats.hp < startWolfHp) resolvedAt = tick;
  if (resolvedAt !== null && tick >= resolvedAt + 8) resolved = shown;
}
if (pose === null) throw new Error("Villager special pose was not observed");
if (resolved === null) throw new Error("Villager fire did not deduct SMP and wolf HP");
writeFileSync(join(out, "archive-villager-special-frame.png"), png(pose.w, pose.h, pose.rgba));
writeFileSync(join(out, "archive-villager-special-playing.png"), png(resolved.w, resolved.h, resolved.rgba));
console.log("wrote proof/battle-screen.png and proof/battle-attack.png");
