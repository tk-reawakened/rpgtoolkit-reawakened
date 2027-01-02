// Builds all characters, items, pickups, NPCs, visible encounters, enemies, special moves, battle backgrounds,
// and rewritten animation/icon/effect assets for the BASIC DEMO! adventure.

import { readdirSync } from "node:fs";
import { join } from "node:path";
import {
  BinaryReader,
  createEmptyCharacter,
  createEmptyItem,
  createEmptySpecialMove,
  readAnimation,
  writeAnimation,
  writeBattleBackground,
  writeCharacter,
  writeEnemy,
  writeItem,
  writeSpecialMove,
} from "@tk-reawakened/core";
import { Canvas, encodePng, rgb } from "./canvas.mjs";
import { readContained, unwrap } from "./fs-safe.mjs";

const collision = { points: [{ x: -15, y: -15 }, { x: 15, y: -15 }, { x: 15, y: 0 }, { x: -15, y: 0 }] };
const activation = { points: [{ x: -28, y: -32 }, { x: 28, y: -32 }, { x: 28, y: 24 }, { x: -28, y: 24 }] };
const wideActivation = { points: [{ x: -36, y: -36 }, { x: 36, y: -36 }, { x: 36, y: 28 }, { x: -36, y: 28 }] };

const sides = (prefix, kind) => [
  `${prefix}/${kind}-south.anm`,
  `${prefix}/${kind}-north.anm`,
  `${prefix}/${kind}-east.anm`,
  `${prefix}/${kind}-west.anm`,
  "", "", "", "",
];

const singleStance = (anm) => [anm, anm, anm, anm, "", "", "", ""];

function emptyMoveSlot() {
  return { file: "", minExp: 0, minLevel: 0, condVar: "", condValue: "" };
}

function makeSpecialSlots(entries) {
  const slots = Array.from({ length: 201 }, emptyMoveSlot);
  for (const [slot, file] of entries) {
    slots[slot] = { file, minExp: 0, minLevel: 0, condVar: "", condValue: "" };
  }
  return slots;
}

function item(fields) {
  const base = createEmptyItem();
  return unwrap(writeItem({
    ...base,
    minor: 7,
    movementAnimations: new Array(8).fill(""),
    idleAnimations: new Array(8).fill(""),
    speed: 0.05,
    idleTime: 3,
    customStances: [],
    vectorBases: [collision, activation],
    ...fields,
  }), fields.name);
}

function enemy({
  name,
  hp,
  smp = 0,
  fp,
  dp,
  canRun = 1,
  aiLevel = 0,
  customAi = 0,
  aiProgram = "",
  exp,
  gp,
  winPrg = "",
  runPrg = "",
  stancePrefix,
}) {
  return unwrap(writeEnemy({
    magic: "RPGTLKIT ENEMY",
    major: 2,
    minor: 1,
    name,
    hp,
    smp,
    fp,
    dp,
    canRun,
    criticalOn: -1,
    criticalBy: -1,
    specialMoves: [],
    weaknesses: [],
    strengths: [],
    aiLevel,
    customAi,
    aiProgram,
    experienceReward: exp,
    goldReward: gp,
    defeatProgram: winPrg,
    runAwayProgram: runPrg,
    // Enemy stance order (enemy.md): 0 REST, 1 FIGHT, 2 DEFEND, 3 SPECIAL MOVE, 4 DIE, 5 spare.
    stances: [
      `${stancePrefix}/rest.anm`,
      `${stancePrefix}/fight.anm`,
      `${stancePrefix}/defend.anm`,
      `${stancePrefix}/special.anm`,
      `${stancePrefix}/die.anm`,
      "",
    ],
    customStances: [],
    residue: new Uint8Array(0),
  }), `enemy ${name}`);
}

function specialMove({ name, damage, smpCost, usableFromMenu = 1, program = "", animation, description }) {
  const base = createEmptySpecialMove();
  return unwrap(writeSpecialMove({
    ...base,
    minor: 2,
    name,
    damage,
    smpCost,
    program,
    usableInBattle: 0,
    usableFromMenu,
    animation,
    description,
  }), `special ${name}`);
}

function battleBackground({ image, music }) {
  return unwrap(writeBattleBackground({
    magic: "RPGTLKIT BKG",
    major: 2,
    minor: 3,
    image,
    music,
    menuMoveSound: "sfx/demo-ui-move.wav",
    menuChooseSound: "sfx/demo-ui-confirm.wav",
    readySound: "sfx/demo-ui-confirm.wav",
    cantDoSound: "sfx/demo-ui-denied.wav",
    residue: new Uint8Array(0),
  }), `bkg ${image}`);
}

function oneFrameAnm(imageRef, width = 32, height = 32, delay = 0.15) {
  return unwrap(writeAnimation({
    magic: "RPGTLKIT ANIM",
    major: 2,
    minor: 3,
    width,
    height,
    frames: [{ image: imageRef, transparent: { r: 255, g: 0, b: 255 }, sound: "" }],
    delay,
    residue: new Uint8Array(0),
  }), `anm ${imageRef}`);
}

/** Draw a crisp 32x32 golden plaque marker for the school display case (transparent magenta background). */
function plaqueMarkerPng() {
  const canvas = new Canvas(32, 32);
  canvas.rect(0, 0, 32, 32, [255, 0, 255, 255]);
  canvas.rect(8, 12, 16, 12, rgb("#5c3e34"));
  canvas.rect(9, 13, 14, 10, rgb("#d6b04a"));
  canvas.rect(11, 16, 10, 2, rgb("#7a5240"));
  canvas.rect(11, 19, 8, 2, rgb("#7a5240"));
  return new Uint8Array(encodePng(canvas));
}

/**
 * Copy a folder of `.anm` files from `media/basic-demo/Misc/<srcSub>` into `Misc/<destSub>` and their referenced PNGs
 * from `media/basic-demo/Bitmap/...` into `Bitmap/<destBitmapRoot>/...`, optionally rewriting frame paths.
 */
function copyMediaAnimSet(files, artRoot, srcSub, destAnmPrefix, rewritePrefix) {
  const srcDir = join(artRoot, "Misc", ...srcSub.split("/"));
  for (const name of readdirSync(srcDir).sort()) {
    if (!name.endsWith(".anm")) continue;
    const raw = readContained(srcDir, name);
    const parsed = unwrap(readAnimation(new BinaryReader(raw, `${srcSub}/${name}`)), `${srcSub}/${name}`);
    const frames = [];
    for (const frame of parsed.frames) {
      if (frame.image) {
        const imageBytes = readContained(join(artRoot, "Bitmap"), frame.image);
        const targetImage = rewritePrefix ? `${rewritePrefix}/${frame.image}` : frame.image;
        files.set(`Bitmap/${targetImage}`, imageBytes);
        frames.push({ ...frame, image: targetImage });
      } else {
        frames.push(frame);
      }
    }
    const anmBytes = rewritePrefix
      ? unwrap(writeAnimation({ ...parsed, frames }), `${destAnmPrefix}/${name}`)
      : raw;
    files.set(`Misc/${destAnmPrefix}/${name}`, anmBytes);
  }
}

/** Copy a library combat-effect `.anm` + frames from `content/library/combat-effects` into `Misc/demo/effects/...`. */
function copyLibraryEffect(files, reader, effectName) {
  const srcAnmPath = `Misc/library/effects/${effectName}.anm`;
  const { bytes: raw } = reader.readLibraryFile("combat-effects", srcAnmPath);
  const parsed = unwrap(readAnimation(new BinaryReader(raw, srcAnmPath)), srcAnmPath);
  const frames = parsed.frames.map((frame) => {
    if (!frame.image) return frame;
    const { bytes: pngBytes } = reader.readLibraryFile("combat-effects", `Bitmap/${frame.image}`);
    const fileName = frame.image.split("/").pop();
    const targetRel = `demo/effects/${effectName}/${fileName}`;
    files.set(`Bitmap/${targetRel}`, pngBytes);
    return { ...frame, image: targetRel };
  });
  files.set(`Misc/demo/effects/${effectName}.anm`, unwrap(writeAnimation({ ...parsed, frames }), effectName));
}

function rowanCharacter() {
  const base = createEmptyCharacter();
  return unwrap(writeCharacter({
    ...base,
    minor: 8,
    name: "Rowan",
    stats: { ...base.stats, hp: 40, maxHp: 40, dp: 2, fp: 5, smp: 12, maxSmp: 12, level: 1 },
    // Slot 0 empty (#4824); slots 1..2 hold Rowan's single-target and multi-target specials.
    specialMoves: makeSpecialSlots([
      [1, "rowan-dramatic-slash.spc"],
      [2, "rowan-thunderstorm.spc"],
    ]),
    specialMoveCategory: "Special",
    hasSpecialMoves: 0,
    bodySlots: [0, 1, 1, 1, 1, 1, 1],
    firstLevelExp: 100,
    experienceIncrease: 100,
    maxLevel: 10,
    levelIncreases: [8, 1, 2, 3],
    levelUpType: 1,
    movementAnimations: sides("characters/hero", "walk"),
    battleStances: [
      "demo/battle/hero/fight.anm",
      "demo/battle/hero/defend.anm",
      "demo/battle/hero/special.anm",
      "demo/battle/hero/die.anm",
      "demo/battle/hero/rest.anm",
      "",
    ],
    idleAnimations: sides("characters/hero", "idle"),
    idleTime: 3,
    speed: 0.05,
    customStances: [],
    vectorBases: [collision, activation],
  }), "Rowan");
}

function pipCharacter() {
  const base = createEmptyCharacter();
  return unwrap(writeCharacter({
    ...base,
    minor: 8,
    name: "Pip",
    stats: { ...base.stats, hp: 36, maxHp: 36, dp: 2, fp: 4, smp: 12, maxSmp: 12, level: 1 },
    specialMoves: makeSpecialSlots([[1, "pip-hotfix.spc"]]),
    specialMoveCategory: "Special",
    hasSpecialMoves: 0,
    bodySlots: [0, 1, 1, 1, 1, 1, 1],
    firstLevelExp: 100,
    experienceIncrease: 100,
    maxLevel: 10,
    levelIncreases: [7, 1, 1, 4],
    levelUpType: 1,
    movementAnimations: sides("demo/characters/pip", "walk"),
    battleStances: [
      "demo/battle/pip/fight.anm",
      "demo/battle/pip/defend.anm",
      "demo/battle/pip/special.anm",
      "demo/battle/pip/die.anm",
      "demo/battle/pip/rest.anm",
      "",
    ],
    idleAnimations: sides("demo/characters/pip", "idle"),
    idleTime: 3,
    speed: 0.05,
    customStances: [],
    vectorBases: [collision, activation],
  }), "Pip");
}

function npcOrEncounterItem({ name, description = "", activationProgram, movementAnimations, idleAnimations, vectorBases = [collision, activation] }) {
  return item({
    name,
    description,
    boardUsable: 1,
    activationProgram,
    movementAnimations,
    idleAnimations,
    vectorBases,
  });
}

/** Build all characters, items, enemies, specials, battle backgrounds, and supporting art assets. */
export function buildBattleAndCastData(artRoot, reader) {
  const files = new Map();

  // Characters
  files.set("Chrs/rowan.tem", rowanCharacter());
  files.set("Chrs/pip.tem", pipCharacter());

  // Special moves
  files.set("SpcMove/rowan-dramatic-slash.spc", specialMove({
    name: "Dramatic Slash",
    damage: 14,
    smpCost: 3,
    animation: "demo/effects/focus-sparks.anm",
    description: "An unnecessarily dramatic single-target fencing strike.",
  }));
  files.set("SpcMove/rowan-thunderstorm.spc", specialMove({
    name: "Budget Storm",
    damage: 0,
    smpCost: 4,
    program: "special-thunderstorm.prg",
    animation: "demo/effects/arcane-ward.anm",
    description: "Modest lightning across every living enemy.",
  }));
  files.set("SpcMove/pip-hotfix.spc", specialMove({
    name: "Hotfix",
    damage: -18,
    smpCost: 3,
    usableFromMenu: 0,
    animation: "demo/effects/sunburst-heal.anm",
    description: "Addresses the immediate problem: restores 18 HP to one ally.",
  }));

  // Equipment, consumables, quest items & mascot
  files.set("Item/fencing-foil.itm", item({
    name: "Fencing Foil",
    description: "One semester of school fencing.",
    equipable: 1,
    buyPrice: 25,
    sellPrice: 12,
    equipSlots: [0, 0, 0, 0, 1, 0, 0, 0],
    equipBonus: [0, 0, 3, 0],
  }));
  files.set("Item/varsity-jacket.itm", item({
    name: "Varsity Jacket",
    description: "Lettered in Computer Science.",
    equipable: 1,
    buyPrice: 30,
    sellPrice: 15,
    equipSlots: [0, 0, 0, 0, 0, 1, 0, 0],
    equipBonus: [0, 2, 0, 0],
  }));
  files.set("Item/pendant-potential.itm", item({
    name: "Pendant of Slightly More Potential",
    description: "Boosts maximum enthusiasm (+6 SMP, +1 DP).",
    equipable: 1,
    buyPrice: 0,
    sellPrice: 20,
    equipSlots: [0, 0, 1, 0, 0, 0, 0, 0],
    equipBonus: [0, 1, 0, 6],
  }));
  files.set("Item/packed-lunch.itm", item({
    name: "Packed Lunch",
    description: "Mum's idea of field rations. Restores 20 HP.",
    menuUsable: 1,
    battleUsable: 1,
    menuUseHp: 20,
    battleUseHp: 20,
    battleAnimation: "demo/effects/sunburst-heal.anm",
  }));
  files.set("Item/health-potion.itm", item({
    name: "Health Potion",
    description: "Restores 18 HP in the field or in battle.",
    menuUsable: 1,
    battleUsable: 1,
    buyPrice: 20,
    sellPrice: 10,
    menuUseHp: 18,
    battleUseHp: 18,
    battleAnimation: "demo/effects/sunburst-heal.anm",
  }));
  files.set("Item/magic-tonic.itm", item({
    name: "Magic Tonic",
    description: "Restores 10 SMP in the field or in battle.",
    menuUsable: 1,
    battleUsable: 1,
    buyPrice: 25,
    sellPrice: 12,
    menuUseSmp: 10,
    battleUseSmp: 10,
    battleAnimation: "demo/effects/arcane-ward.anm",
  }));
  files.set("Item/herb-moonleaf.itm", item({
    name: "Moonleaf Herb",
    description: "Cool woodland herb sought by the corner shop.",
    keyItem: 1,
  }));
  files.set("Item/herb-redcap.itm", item({
    name: "Redcap Herb",
    description: "Bright red woodland herb sought by the corner shop.",
    keyItem: 1,
  }));
  files.set("Item/herb-sunbell.itm", item({
    name: "Sunbell Herb",
    description: "Golden woodland herb sought by the corner shop.",
    keyItem: 1,
  }));
  files.set("Item/mascot-trophy.itm", item({
    name: "The Main MacGuffin",
    description: "The local high school's proud, unidentifiable mascot trophy.",
    keyItem: 1,
  }));

  // Copy verified icons from item-icons for pickups, chest & display case
  for (const icon of ["herb-moonleaf", "herb-redcap", "herb-sunbell", "chest-treasure"]) {
    const { bytes } = reader.readLibraryFile("item-icons", `Bitmap/library/icons/${icon}.png`);
    files.set(`Bitmap/demo/icons/${icon}.png`, bytes);
    files.set(`Misc/demo/pickups/${icon}.anm`, oneFrameAnm(`demo/icons/${icon}.png`, 32, 32));
  }
  files.set("Bitmap/demo/icons/plaque-marker.png", plaqueMarkerPng());
  files.set("Misc/demo/pickups/plaque-marker.anm", oneFrameAnm("demo/icons/plaque-marker.png", 32, 32));

  // Pickup, chest & display-case board items
  files.set("Item/herb-moonleaf-pickup.itm", npcOrEncounterItem({
    name: "Moonleaf Sprig",
    activationProgram: "herb-moonleaf.prg",
    movementAnimations: singleStance("demo/pickups/herb-moonleaf.anm"),
    idleAnimations: singleStance("demo/pickups/herb-moonleaf.anm"),
  }));
  files.set("Item/herb-redcap-pickup.itm", npcOrEncounterItem({
    name: "Redcap Sprig",
    activationProgram: "herb-redcap.prg",
    movementAnimations: singleStance("demo/pickups/herb-redcap.anm"),
    idleAnimations: singleStance("demo/pickups/herb-redcap.anm"),
  }));
  files.set("Item/herb-sunbell-pickup.itm", npcOrEncounterItem({
    name: "Sunbell Sprig",
    activationProgram: "herb-sunbell.prg",
    movementAnimations: singleStance("demo/pickups/herb-sunbell.anm"),
    idleAnimations: singleStance("demo/pickups/herb-sunbell.anm"),
  }));
  files.set("Item/pendant-chest.itm", npcOrEncounterItem({
    name: "Woodland Chest",
    activationProgram: "chest-pendant.prg",
    movementAnimations: singleStance("demo/pickups/chest-treasure.anm"),
    idleAnimations: singleStance("demo/pickups/chest-treasure.anm"),
  }));
  files.set("Item/display-case.itm", npcOrEncounterItem({
    name: "Mascot Display Case",
    activationProgram: "display-case.prg",
    movementAnimations: singleStance("demo/pickups/plaque-marker.anm"),
    idleAnimations: singleStance("demo/pickups/plaque-marker.anm"),
    vectorBases: [collision, wideActivation],
  }));

  // NPCs & visible encounter sprites
  files.set("Item/mum.itm", npcOrEncounterItem({
    name: "Mum",
    description: "Balancing on one leg on her yoga mat.",
    activationProgram: "mum.prg",
    movementAnimations: singleStance("characters/mum/yoga-tree.anm"),
    idleAnimations: singleStance("characters/mum/yoga-tree.anm"),
  }));
  files.set("Item/destiny.itm", npcOrEncounterItem({
    name: "Destiny",
    activationProgram: "destiny.prg",
    movementAnimations: sides("demo/characters/destiny", "walk"),
    idleAnimations: sides("demo/characters/destiny", "idle"),
  }));
  files.set("Item/villager.itm", npcOrEncounterItem({
    name: "Villager",
    activationProgram: "villager.prg",
    movementAnimations: sides("demo/characters/townsperson-villager", "walk"),
    idleAnimations: sides("demo/characters/townsperson-villager", "idle"),
  }));
  files.set("Item/shopkeeper.itm", npcOrEncounterItem({
    name: "Shopkeeper",
    activationProgram: "shopkeeper.prg",
    movementAnimations: sides("demo/characters/townsperson-shopkeeper", "walk"),
    idleAnimations: sides("demo/characters/townsperson-shopkeeper", "idle"),
    vectorBases: [collision, wideActivation],
  }));
  files.set("Item/pip-npc.itm", npcOrEncounterItem({
    name: "Pip",
    activationProgram: "pip-recruit.prg",
    movementAnimations: sides("demo/characters/pip", "walk"),
    idleAnimations: sides("demo/characters/pip", "idle"),
  }));
  files.set("Item/darren-npc.itm", npcOrEncounterItem({
    name: "Lord Slightly Inconvenient",
    activationProgram: "boss-darren.prg",
    movementAnimations: sides("demo/characters/darren", "walk"),
    idleAnimations: sides("demo/characters/darren", "idle"),
    vectorBases: [collision, wideActivation],
  }));
  files.set("Item/slime-patrol.itm", npcOrEncounterItem({
    name: "Overworked Slime",
    activationProgram: "enc-woodland-1.prg",
    movementAnimations: sides("demo/creatures/slime", "walk"),
    idleAnimations: sides("demo/creatures/slime", "idle"),
  }));
  files.set("Item/woodland-ambush.itm", npcOrEncounterItem({
    name: "Clubhouse Guards",
    activationProgram: "enc-woodland-2.prg",
    movementAnimations: sides("demo/creatures/bat", "walk"),
    idleAnimations: sides("demo/creatures/bat", "idle"),
  }));

  // Enemies (note BAT-8: winPrg on the LAST enemy in FightEnemy that defines one)
  files.set("Enemy/slime-scout.ene", enemy({
    name: "Overworked Slime",
    hp: 20, fp: 6, dp: 1, exp: 12, gp: 15,
    winPrg: "enc-woodland-1-win.prg",
    runPrg: "enc-woodland-run.prg",
    stancePrefix: "demo/battle/slime",
  }));
  files.set("Enemy/slime-guard.ene", enemy({
    name: "Slime Guard",
    hp: 16, fp: 6, dp: 1, exp: 10, gp: 10,
    stancePrefix: "demo/battle/slime",
  }));
  files.set("Enemy/bat-guard.ene", enemy({
    name: "Clubhouse Bat",
    hp: 18, fp: 7, dp: 1, exp: 18, gp: 20,
    winPrg: "enc-woodland-2-win.prg",
    runPrg: "enc-woodland-run.prg",
    stancePrefix: "demo/battle/bat",
  }));
  files.set("Enemy/darren.ene", enemy({
    name: "Darren",
    hp: 48, smp: 10, fp: 9, dp: 2, exp: 50, gp: 50,
    customAi: 1,
    aiProgram: "darren-ai.prg",
    winPrg: "boss-darren-win.prg",
    runPrg: "boss-darren-run.prg",
    stancePrefix: "demo/battle/darren-enemy",
  }));
  files.set("Enemy/slime-attendant.ene", enemy({
    name: "Slime Attendant",
    hp: 16, fp: 6, dp: 1, exp: 10, gp: 10,
    stancePrefix: "demo/battle/slime",
  }));

  // Battle backgrounds
  files.set("Bkrounds/woodland-battle.bkg", battleBackground({
    image: "demo/battle-woodland.png",
    music: "music/demo-battle.mid",
  }));
  files.set("Bkrounds/boss-clubhouse.bkg", battleBackground({
    image: "demo/battle-clubhouse.png",
    music: "music/demo-boss.mid",
  }));

  // Opening Hero & Mum world art stays at its exact opening-contract paths
  copyMediaAnimSet(files, artRoot, "characters/hero", "characters/hero", null);
  copyMediaAnimSet(files, artRoot, "characters/mum", "characters/mum", null);

  // Additional Demo characters, creatures, battle stances & combat effects live under demo/ (no library path collisions)
  for (const sub of [
    "characters/destiny",
    "characters/pip",
    "characters/darren",
    "characters/townsperson-shopkeeper",
    "characters/townsperson-villager",
    "creatures/slime",
    "creatures/bat",
    "battle/hero",
    "battle/pip",
    "battle/slime",
    "battle/bat",
    "battle/darren-enemy",
  ]) {
    copyMediaAnimSet(files, artRoot, sub, `demo/${sub}`, "demo");
  }
  for (const effect of ["focus-sparks", "arcane-ward", "sunburst-heal"]) {
    copyLibraryEffect(files, reader, effect);
  }

  return files;
}
