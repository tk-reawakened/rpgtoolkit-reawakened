/**
 * Write the family's starter actor definitions: a `.tem` for each person who can join a party and an
 * `.ene` for each creature and for Darren as an opponent. They carry plain starter numbers; a game that
 * adopts them tunes stats, moves and rewards for itself.
 *
 * Run from the repository root after write-animations.mjs:
 *   node media/basic-demo/workbench/people-creatures/write-actors.mjs
 */
import { mkdirSync, writeFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { createEmptyCharacter, writeCharacter, writeEnemy } from "../../../../packages/core/src/index.ts";

const archive = resolve(dirname(fileURLToPath(import.meta.url)), "..", "..");

/** Directions in file order: S, N, E, W, NW, NE, SW, SE. Diagonals fall back to the nearest side view. */
const order = ["south", "north", "east", "west", "", "", "", ""];
const directional = (id, kind) => order.map((d) => (d === "" ? "" : `characters/${id}/${kind}-${d}.anm`));
const rect = (x0, y0, x1, y1) => ({ points: [{ x: x0, y: y0 }, { x: x1, y: y0 }, { x: x1, y: y1 }, { x: x0, y: y1 }] });

const people = [
  { id: "destiny", name: "Destiny", hp: 24, dp: 3, fp: 5, smp: 8 },
  { id: "pip", name: "Pip", hp: 26, dp: 3, fp: 4, smp: 14 },
  { id: "darren", name: "Darren", hp: 34, dp: 5, fp: 7, smp: 6 },
  { id: "townsperson-shopkeeper", name: "Shopkeeper", hp: 30, dp: 4, fp: 4, smp: 6 },
  { id: "townsperson-villager", name: "Villager", hp: 22, dp: 3, fp: 4, smp: 8 },
  { id: "townsperson-courier", name: "Courier", hp: 24, dp: 3, fp: 6, smp: 6 },
];

function write(relative, result) {
  if (!result.ok) throw new Error(`${relative}: ${result.error.message}`);
  const destination = resolve(archive, relative);
  mkdirSync(dirname(destination), { recursive: true });
  writeFileSync(destination, result.value);
}

for (const person of people) {
  const v = person.name;
  const base = createEmptyCharacter();
  write(`Chrs/people/${person.id}.tem`, writeCharacter({
    ...base,
    minor: 8,
    name: person.name,
    variableNames: [`${v}[exp]!`, `${v}[dp]!`, `${v}[fp]!`, `${v}[hp]!`, `${v}[maxhp]!`, `${v}[name]$`, `${v}[smp]!`, `${v}[maxsmp]!`, `${v}[level]!`],
    stats: { experience: 0, hp: person.hp, maxHp: person.hp, dp: person.dp, fp: person.fp, smp: person.smp, maxSmp: person.smp, level: 1 },
    bodySlots: [0, 1, 1, 1, 1, 1, 1],
    firstLevelExp: 50,
    experienceIncrease: 50,
    maxLevel: 20,
    levelIncreases: [10, 10, 10, 10],
    sizeType: 0,
    movementAnimations: directional(person.id, "walk"),
    idleAnimations: directional(person.id, "idle"),
    battleStances: ["fight", "defend", "special", "die", "rest"].map((s) => `battle/${person.id}/${s}.anm`).concat([""]),
    idleTime: 3,
    speed: 0.05,
    customStances: [],
    vectorBases: [rect(-15, -15, 15, 0), rect(-24, -24, 24, 8)],
  }));
}

/** Creatures: world art is `creatures/<id>/`, battle art is `battle/<id>/`. */
const creatures = [
  { id: "slime", name: "Slime", hp: 12, fp: 3, dp: 1, smp: 0, exp: 5, gp: 3 },
  { id: "bat", name: "Bat", hp: 10, fp: 4, dp: 1, smp: 0, exp: 6, gp: 4 },
  { id: "beetle", name: "Beetle", hp: 16, fp: 4, dp: 3, smp: 0, exp: 7, gp: 4 },
  { id: "wolf", name: "Wolf", hp: 20, fp: 6, dp: 2, smp: 0, exp: 10, gp: 6 },
  { id: "wisp", name: "Wisp", hp: 14, fp: 5, dp: 1, smp: 6, exp: 9, gp: 5 },
  { id: "golem", name: "Golem", hp: 32, fp: 6, dp: 5, smp: 0, exp: 14, gp: 9 },
  { id: "darren", name: "Darren", hp: 34, fp: 7, dp: 5, smp: 6, exp: 20, gp: 15, art: "darren-enemy" },
];
for (const c of creatures) {
  const art = c.art ?? c.id;
  write(`Enemy/${c.art === undefined ? "creatures" : "people"}/${c.id}.ene`, writeEnemy({
    magic: "RPGTLKIT ENEMY",
    major: 2,
    minor: 1,
    name: c.name,
    hp: c.hp,
    smp: c.smp,
    fp: c.fp,
    dp: c.dp,
    canRun: 1,
    criticalOn: 20,
    criticalBy: 30,
    specialMoves: [],
    weaknesses: [],
    strengths: [],
    aiLevel: 1,
    customAi: 0,
    aiProgram: "",
    experienceReward: c.exp,
    goldReward: c.gp,
    defeatProgram: "",
    runAwayProgram: "",
    stances: ["rest", "fight", "defend", "special", "die"].map((s) => `battle/${art}/${s}.anm`).concat([""]),
    customStances: [],
    residue: new Uint8Array(),
  }));
}
console.log(`${people.length} characters, ${creatures.length} enemies written`);
