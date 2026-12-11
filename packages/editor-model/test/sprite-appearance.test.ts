import { test } from "node:test";
import { deepEqual, equal, ok } from "node:assert/strict";
import {
  CHARACTER_BATTLE_STANCES,
  ENEMY_BATTLE_STANCES,
  SPRITE_DIRECTION_CODES,
  SPRITE_DIRECTIONS,
  defaultSpriteStance,
  planSpriteWalkAssignment,
  spriteAnimationSource,
  spriteBasesSupported,
  spriteBattleSupported,
  spriteCustomSupported,
  spriteIdleSupported,
  spriteStanceEntry,
  spriteStanceGroups,
  spriteTimingSupported,
  spriteWalkSupported,
  type SpriteStanceFields,
} from "../src/sprite-appearance.ts";

// Story 29.3 (#2964; docs/design/definition-authoring-workspace.md#character-appearance-in-detail-story-293-2964):
// the stance list, its version gates and the fixture-only enemy subset. No document provider exists for an enemy yet;
// the enemy case is a contract fixture, and 29.8 owns the real `.ene` document.

const WALKS = ["walk-s.anm", "walk-n.anm", "", "", "", "", "", "walk-sw.anm"];

function characterFields(overrides: Partial<SpriteStanceFields> = {}): SpriteStanceFields {
  return {
    actorType: "character",
    minor: 8,
    movementAnimations: WALKS,
    idleAnimations: Array(8).fill(""),
    battleAnimations: ["fight.anm", "defend.anm", "", "", ""],
    customStances: [{ handle: "Cast spell", animation: "cast.anm" }],
    ...overrides,
  };
}

test("a character lists eight walk, eight idle, five battle and its custom stances in reading order", () => {
  const groups = spriteStanceGroups(characterFields());
  deepEqual(groups.map((group) => group.id), ["walk", "idle", "battle", "custom"]);
  equal(groups[0]!.entries.length, 8);
  equal(groups[1]!.entries.length, 8);
  equal(groups[2]!.entries.length, 5);
  equal(groups[3]!.entries.length, 1);
  deepEqual(groups[0]!.entries.map((entry) => entry.label), [...SPRITE_DIRECTIONS]);
  deepEqual(groups[2]!.entries.map((entry) => entry.label), [...CHARACTER_BATTLE_STANCES]);
  equal(groups[0]!.entries[0]!.file, "walk-s.anm");
  equal(groups[3]!.entries[0]!.label, "Cast spell");
  equal(groups[3]!.entries[0]!.file, "cast.anm");
  ok(groups.every((group) => group.entries.every((entry) => entry.supported)));
});

test("an item has walk, idle and custom stances and never character battle stances", () => {
  const groups = spriteStanceGroups({
    actorType: "item", minor: 7, movementAnimations: WALKS, idleAnimations: Array(8).fill(""), battleAnimations: [""], customStances: [],
  });
  deepEqual(groups.map((group) => group.id), ["walk", "idle", "custom"]);
  ok(groups.every((group) => group.entries.every((entry) => !entry.id.startsWith("battle:"))));
});

test("the enemy-shaped contract has only its documented battle and custom stances", () => {
  const fields = characterFields();
  const groups = spriteStanceGroups(fields, "enemy");
  deepEqual(groups.map((group) => group.id), ["battle", "custom"]);
  deepEqual(groups[0]!.entries.map((entry) => entry.label), [...ENEMY_BATTLE_STANCES]);
  equal(groups[0]!.entries.length, 5);
  ok(groups.every((group) => group.id !== "walk" && group.id !== "idle"));
  // The reusable presentation has no timing or polygon capability for an enemy-shaped contract at all.
  ok(!Object.hasOwn(fields, "speed"));
  ok(!Object.hasOwn(fields, "vectorBases"));
});

test("an older file keeps its groups visible with a note and unsupported entries", () => {
  const groups = spriteStanceGroups(characterFields({ minor: 4 }));
  equal(groups[0]!.supported, false);
  ok(groups[0]!.note !== null);
  ok(groups[0]!.entries.every((entry) => !entry.supported));
  equal(groups[2]!.supported, false, "battle stances arrive with minor 5");
  equal(groups[3]!.supported, false, "custom stances arrive with minor 5");
});

test("version gates match character and item formats at their boundaries", () => {
  equal(spriteWalkSupported("character", 4), false);
  equal(spriteWalkSupported("character", 5), true);
  equal(spriteWalkSupported("item", 3), false);
  equal(spriteWalkSupported("item", 4), true);
  equal(spriteIdleSupported("character", 5), false);
  equal(spriteIdleSupported("character", 6), true);
  equal(spriteIdleSupported("item", 4), false);
  equal(spriteIdleSupported("item", 5), true);
  equal(spriteBattleSupported("item", 9), false);
  equal(spriteBattleSupported("character", 4), false);
  equal(spriteBattleSupported("character", 5), true);
  equal(spriteCustomSupported("item", 3), false);
  equal(spriteCustomSupported("item", 4), true);
  equal(spriteTimingSupported("character", 6), false);
  equal(spriteTimingSupported("character", 7), true);
  equal(spriteTimingSupported("item", 4), false);
  equal(spriteTimingSupported("item", 5), true);
  equal(spriteBasesSupported("character", 7), false);
  equal(spriteBasesSupported("character", 8), true);
  equal(spriteBasesSupported("item", 6), false);
  equal(spriteBasesSupported("item", 7), true);
});

test("the detail opens on walk South, then the first assigned slot, then the first supported slot", () => {
  equal(defaultSpriteStance(spriteStanceGroups(characterFields()))?.id, "walk:0");
  const battleOnly = [{
    id: "battle" as const,
    label: "Battle stances",
    supported: true,
    note: null,
    entries: [
      { id: "battle:0", group: "battle" as const, index: 0, label: "Attack", file: "", supported: true },
      { id: "battle:1", group: "battle" as const, index: 1, label: "Defend", file: "defend.anm", supported: true },
    ],
  }];
  equal(defaultSpriteStance(battleOnly)?.id, "battle:1");
  const noneSupported = spriteStanceGroups(characterFields({
    minor: 4, movementAnimations: Array(8).fill(""), idleAnimations: Array(8).fill(""), battleAnimations: Array(5).fill(""), customStances: [],
  }));
  ok(noneSupported.every((group) => !group.supported));
  equal(defaultSpriteStance(noneSupported), null);
  equal(defaultSpriteStance([]), null);
});

test("stance lookup resolves a selected id to its group and entry", () => {
  const groups = spriteStanceGroups(characterFields());
  equal(spriteStanceEntry(groups, "battle:4")?.label, "Rest");
  equal(spriteStanceEntry(groups, "custom:0")?.file, "cast.anm");
  equal(spriteStanceEntry(groups, "walk:99"), null);
  equal(spriteStanceEntry(groups, null), null);
});

test("a preview names the source type without reading a file", () => {
  equal(spriteAnimationSource("").kind, "empty");
  equal(spriteAnimationSource("hero.anm").label, "Animation file (.anm)");
  equal(spriteAnimationSource("hero.GIF").label, "Animated GIF");
  equal(spriteAnimationSource("hero.tan").label, "Tile animation (.tan)");
  equal(spriteAnimationSource("village.tst3").label, "Tileset tile");
  equal(spriteAnimationSource("tile.gph").label, "Single tile (.gph)");
  equal(spriteAnimationSource("frame.tbm").label, "Tile bitmap (.tbm)");
  equal(spriteAnimationSource("hero.bmp").label, "Picture file");
});

test("the walk wizard plans all eight assignments before anything is written", () => {
  const plan = planSpriteWalkAssignment("hero_walk_*.anm", WALKS);
  if (!plan.ok) throw new Error(plan.message);
  deepEqual(plan.rows.map((row) => row.code), [...SPRITE_DIRECTION_CODES]);
  deepEqual(plan.rows.map((row) => row.direction), [...SPRITE_DIRECTIONS]);
  equal(plan.rows[0]!.file, "hero_walk_S.anm");
  equal(plan.rows[0]!.previous, "walk-s.anm");
  equal(plan.rows[7]!.file, "hero_walk_SE.anm");
  equal(plan.rows[7]!.previous, "walk-sw.anm");
  deepEqual(plan.rows.map((row) => row.index), [0, 1, 2, 3, 4, 5, 6, 7]);
});

test("a template needs exactly one direction placeholder", () => {
  const none = planSpriteWalkAssignment("hero_walk.anm", WALKS);
  equal(none.ok, false);
  ok(!none.ok && none.message.includes("exactly one *"));
  const two = planSpriteWalkAssignment("hero_*_*.anm", WALKS);
  equal(two.ok, false);
  ok(!two.ok && two.message.includes("exactly one *"));
});
