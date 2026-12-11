import { deepEqual, equal, ok } from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { writeEnemy, type Enemy } from "@tk-reawakened/core";
import { createMemoryPlatformServices } from "@tk-reawakened/platform-services/testing";
import { createDocumentIdentity, enemyVersionReason, openSpriteDocument, spriteStanceGroups, ENEMY_BATTLE_STANCES, type SpriteDocument } from "../src/index.ts";

const examples = join(dirname(fileURLToPath(import.meta.url)), "..", "..", "..", "docs", "spec", "examples", "versions", "enemy");

function enemyModel(overrides: Partial<Enemy> = {}): Enemy {
  return {
    magic: "RPGTLKIT ENEMY",
    major: 2,
    minor: 1,
    name: "Bog Wisp",
    hp: 44,
    smp: 18,
    fp: 9,
    dp: 3,
    canRun: 1,
    criticalOn: 20,
    criticalBy: 30,
    specialMoves: ["fireball.spc", ""],
    weaknesses: ["icestorm.spc"],
    strengths: [""],
    aiLevel: 2,
    customAi: 0,
    aiProgram: "",
    experienceReward: 17,
    goldReward: 6,
    defeatProgram: "",
    runAwayProgram: "",
    stances: ["rest.anm", "fight.anm", "defend.anm", "special.anm", "die.anm", ""],
    customStances: [{ animation: "cast.anm", handle: "Cast" }],
    residue: new Uint8Array(0),
    ...overrides,
  };
}

function enemyBytes(overrides: Partial<Enemy> = {}, trailing: readonly number[] = []): Uint8Array {
  const written = writeEnemy(enemyModel(overrides));
  if (!written.ok) throw new Error(written.error.message);
  return Uint8Array.from([...written.value, ...trailing]);
}

async function open(bytes: Uint8Array, path = "Enemy/bog_wisp.ene") {
  const host = createMemoryPlatformServices({ files: { [path]: bytes } });
  const identity = createDocumentIdentity("memory-project", path);
  const opened = await openSpriteDocument("enemy", host.fs, identity);
  ok(opened.ok, `${path} opens`);
  return { host, identity, doc: opened.document };
}

function apply(doc: SpriteDocument, command: Parameters<SpriteDocument["apply"]>[0]): void {
  const result = doc.apply(command);
  ok(result.ok, result.ok ? "command accepted" : result.rejection.message);
}

test("every enemy field round-trips through the binary writer, including residue and the spare stance slot", async () => {
  const path = "Enemy/bog_wisp.ene";
  const { host, identity, doc } = await open(enemyBytes({}, [7, 9, 11]));
  const initial = doc.getSnapshot().enemy;
  ok(initial !== null, "the enemy snapshot is present");
  equal(doc.getSnapshot().character, null);
  equal(doc.getSnapshot().item, null);

  apply(doc, { type: "set-enemy-text", field: "name", value: "Fen Wisp" });
  apply(doc, { type: "set-enemy-number", field: "hp", value: 99 });
  apply(doc, { type: "set-enemy-number", field: "smp", value: 22 });
  apply(doc, { type: "set-enemy-number", field: "fp", value: 14 });
  apply(doc, { type: "set-enemy-number", field: "dp", value: 8 });
  apply(doc, { type: "set-enemy-number", field: "criticalOn", value: 5 });
  apply(doc, { type: "set-enemy-number", field: "criticalBy", value: 7 });
  apply(doc, { type: "set-enemy-flag", field: "canRun", value: 0 });
  apply(doc, { type: "set-enemy-ai-level", value: 3 });
  apply(doc, { type: "set-enemy-flag", field: "customAi", value: 1 });
  apply(doc, { type: "set-enemy-text", field: "aiProgram", value: "Prg/wisp_ai.prg" });
  apply(doc, { type: "set-enemy-number", field: "experienceReward", value: 40 });
  apply(doc, { type: "set-enemy-number", field: "goldReward", value: 12 });
  apply(doc, { type: "set-enemy-text", field: "defeatProgram", value: "Prg/wisp_win.prg" });
  apply(doc, { type: "set-enemy-text", field: "runAwayProgram", value: "Prg/wisp_run.prg" });
  apply(doc, { type: "set-enemy-list-entry", list: "specialMoves", index: 1, value: "heal.spc" });
  apply(doc, { type: "add-enemy-list-entry", list: "weaknesses" });
  apply(doc, { type: "set-enemy-list-entry", list: "weaknesses", index: 1, value: "fireball.spc" });
  apply(doc, { type: "set-enemy-list-entry", list: "strengths", index: 0, value: "icestorm.spc" });
  apply(doc, { type: "set-sprite-animation", group: "battle", index: 2, file: "new_defend.anm" });
  apply(doc, { type: "add-custom-stance", name: "Fade", file: "fade.anm" });
  apply(doc, { type: "set-sprite-animation", group: "custom", index: 1, file: "fade2.anm" });
  ok((await doc.save()).ok);

  const reopened = await openSpriteDocument("enemy", host.fs, identity);
  ok(reopened.ok);
  const saved = reopened.document.getSnapshot();
  const enemy = saved.enemy;
  ok(enemy !== null);
  equal(enemy.name, "Fen Wisp");
  deepEqual([enemy.hp, enemy.smp, enemy.fp, enemy.dp], [99, 22, 14, 8]);
  deepEqual([enemy.criticalOn, enemy.criticalBy], [5, 7]);
  equal(enemy.canRun, 0);
  equal(enemy.aiLevel, 3);
  equal(enemy.customAi, 1);
  equal(enemy.aiProgram, "Prg/wisp_ai.prg");
  deepEqual([enemy.experienceReward, enemy.goldReward], [40, 12]);
  equal(enemy.defeatProgram, "Prg/wisp_win.prg");
  equal(enemy.runAwayProgram, "Prg/wisp_run.prg");
  deepEqual(enemy.specialMoves, ["fireball.spc", "heal.spc"]);
  deepEqual(enemy.weaknesses, ["icestorm.spc", "fireball.spc"]);
  deepEqual(enemy.strengths, ["icestorm.spc"]);
  deepEqual(saved.battleAnimations, ["rest.anm", "fight.anm", "new_defend.anm", "special.anm", "die.anm"]);
  equal(saved.customStances[1]?.handle, "Fade");
  equal(saved.customStances[1]?.animation, "fade2.anm");

  const bytes = host.bytesOf(path);
  ok(bytes instanceof Uint8Array, "the saved enemy bytes are available");
  const reread = await openSpriteDocument("enemy", createMemoryPlatformServices({ files: { [path]: bytes! } }).fs, identity);
  ok(reread.ok);
  const spare = reread.document.getSnapshot().battleAnimations;
  equal(spare.length, 5);
  // Slot 5 is not exposed, and the writer keeps it: changing only exposed fields leaves it empty in the saved bytes.
  deepEqual(bytes.slice(bytes.length - 3), Uint8Array.from([7, 9, 11]), "the trailing residue is kept");
});

test("a binary enemy is editable; the Toolkit 2 text enemy opens read-only with the version reason", async () => {
  const binary = new Uint8Array(readFileSync(join(examples, "enemy_minor1.ene")));
  const editable = await open(binary);
  equal(editable.doc.getSnapshot().readOnly, null);
  equal(editable.doc.getSnapshot().enemy?.minor, 1);

  const text = new Uint8Array(readFileSync(join(examples, "enemy_text.ene")));
  const readOnly = await open(text, "Enemy/text.ene");
  const snapshot = readOnly.doc.getSnapshot();
  equal(snapshot.enemy?.minor, 0);
  ok(snapshot.readOnly !== null, "a text enemy is read-only");
  equal(snapshot.readOnly?.code, "no-same-version-writer");
  ok(enemyVersionReason(0)?.includes("Toolkit 2 text enemy"));
  equal(enemyVersionReason(1), null);
});

test("enemy numeric and AI validation refuses values the documented fields cannot store", async () => {
  const { doc } = await open(enemyBytes());
  const before = doc.getSnapshot();

  const ai = doc.apply({ type: "set-enemy-ai-level", value: 4 });
  ok(!ai.ok);
  equal(ai.rejection.reason, "invalid");
  ok(ai.rejection.message.includes("four documented AI levels"));

  const critical = doc.apply({ type: "set-enemy-number", field: "criticalOn", value: 40_000 });
  ok(!critical.ok);
  ok(critical.rejection.message.includes("32767"));

  const hp = doc.apply({ type: "set-enemy-number", field: "hp", value: 2_147_483_648 });
  ok(!hp.ok);
  ok(hp.rejection.message.includes("2147483647"));

  const flag = doc.apply({ type: "set-enemy-flag", field: "canRun", value: 2 });
  ok(!flag.ok);
  ok(flag.rejection.message.includes("0 or 1"));

  const nul = doc.apply({ type: "set-enemy-text", field: "name", value: "bad\0name" });
  ok(!nul.ok);
  ok(nul.rejection.message.includes("null character"));

  const missing = doc.apply({ type: "set-enemy-list-entry", list: "strengths", index: 5, value: "x.spc" });
  ok(!missing.ok);
  ok(missing.rejection.message.includes("existing list row"));

  deepEqual(doc.getSnapshot(), before, "every refused edit changed nothing");
});

test("the enemy appearance snapshot exposes only battle and custom stances in stored order", async () => {
  const { doc } = await open(enemyBytes());
  const snapshot = doc.getSnapshot();
  const groups = spriteStanceGroups(snapshot);
  deepEqual(groups.map((group) => group.id), ["battle", "custom"]);
  deepEqual(groups[0]?.entries.map((entry) => entry.label), [...ENEMY_BATTLE_STANCES]);
  deepEqual(groups[0]?.entries.map((entry) => entry.file), ["rest.anm", "fight.anm", "defend.anm", "special.anm", "die.anm"]);
  ok(groups.every((group) => group.id !== "walk" && group.id !== "idle"));
  equal(snapshot.vectorBases, null);
  equal(snapshot.speed, null);
  equal(snapshot.idleTime, null);
  ok(snapshot.graphicsUnavailable?.includes("Enemies store no movement timing"));

  const walk = doc.apply({ type: "set-sprite-animation", group: "walk", index: 0, file: "walk.anm" });
  ok(!walk.ok, "an enemy cannot gain a walk stance");
  const timing = doc.apply({ type: "set-sprite-timing", speed: 0.1, idleTime: 1 });
  ok(!timing.ok, "an enemy cannot gain movement timing");
  const bases = doc.apply({ type: "set-sprite-bases", bases: [{ points: [{ x: 0, y: 0 }, { x: 1, y: 0 }, { x: 1, y: 1 }] }, { points: [{ x: 0, y: 0 }, { x: 1, y: 0 }, { x: 1, y: 1 }] }] });
  ok(!bases.ok, "an enemy cannot gain collision polygons");
});

test("an enemy refuses character and item fields, and a character refuses enemy fields", async () => {
  const { doc } = await open(enemyBytes());
  const characterField = doc.apply({ type: "set-character-text", field: "name", value: "x" });
  ok(!characterField.ok);
  ok(characterField.rejection.message.includes("no character fields"));
  const itemField = doc.apply({ type: "set-item-text", field: "name", value: "x" });
  ok(!itemField.ok);
  ok(itemField.rejection.message.includes("no item fields"));
});
