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
import { awaitMenu, bootUiRig } from "../../../../packages/core/test/battle-ui-rig.ts";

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
const party = [["hero", "townsperson-shopkeeper", 24], ["mage", "townsperson-villager", 22], ["rogue", "townsperson-courier", 24]];
for (const [slot, id] of party) extraFiles.set(`Chrs/${slot}.tem`, bytes(`Chrs/people/${id}.tem`));
const encounter = ["darren"];
for (const id of encounter) extraFiles.set(`Enemy/${id}.ene`, bytes(`Enemy/people/${id}.ene`));
const name = (id) => manifest.assets.find((asset) => asset.id === id).name;

const rig = bootUiRig({
  enemies: encounter,
  extraFiles,
  party: party.map(([slot, id, hp]) => ({ key: slot, hp, smp: 6, name: name(id) })),
});
awaitMenu(rig);
if (rig.diagnostics.length > 0) throw new Error(rig.diagnostics.map((d) => `${d.code}: ${d.message}`).join("\n"));
const screen = rig.frame();
writeFileSync(join(out, "archive-darren-boss-screen.png"), png(screen.w, screen.h, screen.rgba));

// Fight, then the first target; sample the acting member's 64x64 slot while the stance plays.
rig.press("ENTER", 1);
rig.press("ENTER", 1);
const slot = { x: 536, y: 24 };
const columns = 12;
const strip = new Uint8Array(columns * 64 * 64 * 4);
for (let frame = 0; frame < columns; frame += 1) {
  rig.tick(4);
  const shown = rig.frame();
  for (let row = 0; row < 64; row += 1) {
    for (let column = 0; column < 64; column += 1) {
      const from = ((slot.y + row) * shown.w + slot.x + column) * 4;
      const to = ((row * columns + frame) * 64 + column) * 4;
      strip.set(shown.rgba.subarray(from, from + 4), to);
    }
  }
}
writeFileSync(join(out, "archive-darren-boss-attack.png"), png(columns * 64, 64, strip));
if (rig.diagnostics.length > 0) throw new Error(rig.diagnostics.map((d) => `${d.code}: ${d.message}`).join("\n"));
console.log("wrote proof/battle-screen.png and proof/battle-attack.png");
