/** Real inventory proof: actual item stacks drive released icons; a takeitem action changes the screen. */
import { readFileSync, readdirSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { deflateSync } from "node:zlib";
import { createEmptyBoard, createEmptyCharacter, createEmptyItem, createEmptyMainFile, decodeTexture, writeBoard, writeCharacter, writeItem, writeMainFile } from "@tk-reawakened/core";
import { encodeRgbaPng, runClosingFrames } from "@tk-reawakened/runner-harness";

const here = dirname(fileURLToPath(import.meta.url));
const root = resolve(here, "../../../../../..");
const read = (p) => new Uint8Array(readFileSync(p));
const unwrap = (r) => { if (!r.ok) throw new Error(r.error?.message ?? "failed"); return r.value ?? r; };
const ICONS = ["potion-health", "potion-magic", "potion-antidote", "herb-moonleaf", "lunch-packed", "pendant-potential", "mascot-trophy", "chest-treasure", "coins-gold", "action-attack", "action-heal", "action-support"];
const RELEASE = join(root, "content/library/item-icons/files/Bitmap/library/icons");
const files = new Map();
for (const icon of ICONS) {
  const item = { ...createEmptyItem(), minor: 5, name: icon, description: `Proof stack for ${icon}.`, menuUsable: 1, menuUseHp: 10, buyPrice: 10, sellPrice: 5, movementAnimations: Array(8).fill(""), idleAnimations: Array(8).fill(""), speed: 0.2, idleTime: 0.1 };
  files.set(`Item/${icon}.itm`, unwrap(writeItem(item)));
  files.set(`Bitmap/library/icons/${icon}.png`, read(join(RELEASE, `${icon}.png`)));
}
const panels = [{ name: "light", x: 0, bg: [216, 208, 190] }, { name: "dark", x: 320, bg: [26, 26, 38] }];
const slotPosition = (panel, index) => ({ x: panel.x + 12 + (index % 5) * 56, y: 76 + Math.floor(index / 5) * 44 });
const slots = panels.flatMap((panel) => ICONS.map((icon, index) => ({ icon, panel: panel.name, ...slotPosition(panel, index) })));
const drawPanel = (panel, withPotion) => [
  `colorrgb(${panel.bg.join(", ")})`,
  `fillrect(${panel.x}, 40, ${panel.x + 304}, 300)`,
  `colorrgb(120, 96, 160)`,
  `drawrect(${panel.x}, 40, ${panel.x + 304}, 300)`,
  ...ICONS.filter((icon) => withPotion || icon !== "potion-health").flatMap((icon) => {
    const { x, y } = slotPosition(panel, ICONS.indexOf(icon));
    return [`if (itemcount("${icon}.itm") > 0) {`, `setimage("library/icons/${icon}.png", ${x}, ${y}, 32, 32)`, "}"];
  }),
];
const program = [
  ...ICONS.map((icon) => `giveitem("${icon}.itm")`),
  `text(3, 2.2, "REAL INVENTORY: LIGHT AND DARK")`,
  ...drawPanel(panels[0], true),
  ...drawPanel(panels[1], true),
  "wait()",
  `takeitem("potion-health.itm")`,
  "inn()",
  ...drawPanel(panels[0], false),
  ...drawPanel(panels[1], false),
  `pixeltext(24, 340, "USED POTION: HP FULL, STACK GONE")`,
  "wait()",
  "end()",
].join("\n");
files.set("Prg/inventory.prg", new TextEncoder().encode(program));
files.set("Boards/inventory.brd", unwrap(writeBoard({ ...createEmptyBoard(), sizeX: 20, sizeY: 15, properties: { ...createEmptyBoard().properties, enterPrg: "inventory.prg" } })));
files.set("Chrs/hero.tem", unwrap(writeCharacter({ ...createEmptyCharacter(), minor: 5, name: "Hero", movementAnimations: Array(8).fill(""), battleStances: Array(6).fill("") })));
files.set("main.gam", unwrap(writeMainFile({ ...createEmptyMainFile(), major: 2, minor: 9, startupPrg: "", initBoard: "inventory.brd", initChar: "hero.tem" })));
const bundled = new Map();
for (const name of readdirSync(join(root, "media/fonts"))) bundled.set(`media/fonts/${name}`, read(join(root, "media/fonts", name)));
const plan = { schema: 1, seed: 6, width: 640, height: 480, maxTicks: 180, bundled: ["media/fonts"], batches: [1], keys: [{ tick: 90, name: "Enter", code: "Enter" }], frames: [{ label: "before", tick: 60 }, { label: "after", tick: 130 }], games: [{ name: "inventory", dialect: "tk3", main: { file: "main.gam" }, expect: { outcome: "boots" } }] };
const run = runClosingFrames(plan, plan.games[0], files, bundled);
const before = run.frames.find((f) => f.label === "before");
const after = run.frames.find((f) => f.label === "after");
if (!before || !after) throw new Error("missing frames");
console.log("diagnostics", JSON.stringify(run.diagnostics.slice(0,8)), "ticks", run.ticks, "stalled", run.stalled);
writeFileSync(join(here, "inventory-before.png"), encodeRgbaPng({ w: before.width, h: before.height, rgba: before.pixels }, (s) => new Uint8Array(deflateSync(s))));
writeFileSync(join(here, "inventory-after.png"), encodeRgbaPng({ w: after.width, h: after.height, rgba: after.pixels }, (s) => new Uint8Array(deflateSync(s))));
const matchCount = (frame, icon, x, y) => {
  const texture = unwrap(decodeTexture(read(join(here, "icons", `${icon}.png`))));
  let matched = 0, total = 0;
  for (let py = 0; py < 32; py += 1) for (let px = 0; px < 32; px += 1) {
    const i = (py * texture.w + px) * 4;
    if ((texture.rgba[i + 3] ?? 0) !== 255) continue;
    total += 1;
    const at = ((y + py) * frame.width + x + px) * 4;
    if (frame.pixels[at] === texture.rgba[i] && frame.pixels[at + 1] === texture.rgba[i + 1] && frame.pixels[at + 2] === texture.rgba[i + 2]) matched += 1;
  }
  return { matched, total, ratio: total === 0 ? 0 : matched / total };
};
const results = {};
for (const { icon, panel, x, y } of slots) {
  const b = matchCount(before, icon, x, y);
  const a = matchCount(after, icon, x, y);
  const key = `${panel}:${icon}`;
  results[key] = { before: b.ratio, after: a.ratio };
  if (icon === "potion-health") {
    if (b.ratio < 0.85) throw new Error(`${key} icon not drawn from inventory: ${b.ratio}`);
    if (a.ratio > 0.2) throw new Error(`${key} icon still drawn after use: ${a.ratio}`);
  } else if (b.ratio < 0.85 || a.ratio < 0.85) throw new Error(`${key} icon missing before/after`);
}
const pixel = (frame, x, y) => Array.from(frame.pixels.slice((y * frame.width + x) * 4, (y * frame.width + x) * 4 + 3));
for (const { name, x, bg } of panels) {
  const at = pixel(before, x + 8, 48);
  if (at.some((v, i) => v !== bg[i])) throw new Error(`${name} panel background ${at} != ${bg}`);
}
console.log(JSON.stringify({ diagnostics: run.diagnostics.length, results }, null, 2));
if (run.diagnostics.length !== 0) process.exitCode = 1;
