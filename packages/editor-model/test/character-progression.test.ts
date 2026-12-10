import { deepEqual, equal, ok } from "node:assert/strict";
import { test } from "node:test";
import {
  addActor,
  actorInputFromCharacter,
  awardExperience,
  BinaryReader,
  createActorsSection,
  getActor,
  readCharacter,
} from "@tk-reawakened/core";
import {
  CHARACTER_PROGRESSION_PREVIEW_LEVELS,
  CHARACTER_PROGRESSION_PREVIEW_MAX_STARTING_LEVEL,
  projectCharacterProgression,
  type CharacterProgressionPolicy,
  type CharacterProgressionProjection,
  type CharacterProgressionRow,
} from "../src/index.ts";
import { exampleCharacter } from "./fixtures.ts";

/** The sample character: level 1, first requirement 50, 20% growth, maximum level 20, 30/4/6/10 stats. */
function samplePolicy(overrides: Partial<CharacterProgressionPolicy> = {}): CharacterProgressionPolicy {
  return {
    startingLevel: 1,
    firstLevelExp: 50,
    experienceIncrease: 20,
    maxLevel: 20,
    levelUpType: 0,
    levelIncreases: [10, 5, 5, 10],
    startingStats: { maxHp: 30, dp: 4, fp: 6, maxSmp: 10 },
    ...overrides,
  };
}

function previewRows(projection: CharacterProgressionProjection): readonly CharacterProgressionRow[] {
  if (projection.kind !== "preview") throw new Error(`expected a preview, got ${projection.kind}`);
  return projection.rows;
}

function cells(row: CharacterProgressionRow): readonly (number | string)[] {
  return [row.level, row.totalExperience, row.nextLevelExperience ?? "—", row.maxHp, row.dp, row.fp, row.maxSmp];
}

test("percentage thresholds and stat growth match the documented sample", () => {
  const projection = projectCharacterProgression(samplePolicy());
  if (projection.kind !== "preview") throw new Error(`expected a preview, got ${projection.kind}`);
  equal(projection.cappedByMaximum, false);
  equal(projection.rows.length, CHARACTER_PROGRESSION_PREVIEW_LEVELS);
  deepEqual(projection.rows.map(cells), [
    [1, 0, 50, 30, 4, 6, 10],
    [2, 50, 60, 33, 4, 6, 11],
    [3, 110, 72, 36, 4, 6, 12],
    [4, 182, 86, 39, 4, 6, 13],
    [5, 268, 103, 42, 4, 6, 14],
    [6, 371, 123, 46, 4, 6, 15],
    [7, 494, 147, 50, 4, 6, 16],
    [8, 641, 176, 55, 4, 6, 17],
    [9, 817, 211, 60, 4, 6, 18],
    [10, 1028, 253, 66, 4, 6, 19],
  ]);
});

test("fixed-point growth adds the increase directly for thresholds and stats", () => {
  const projection = projectCharacterProgression(samplePolicy({ levelUpType: 1 }));
  const rows = previewRows(projection);
  deepEqual(rows.map((row) => [row.level, row.totalExperience, row.nextLevelExperience]), [
    [1, 0, 50], [2, 50, 70], [3, 120, 90], [4, 210, 110], [5, 320, 130],
    [6, 450, 150], [7, 600, 170], [8, 770, 190], [9, 960, 210], [10, 1170, 230],
  ]);
  deepEqual(rows.slice(0, 3).map((row) => [row.maxHp, row.dp, row.fp, row.maxSmp]), [
    [30, 4, 6, 10],
    [40, 9, 11, 20],
    [50, 14, 16, 30],
  ]);
});

test("percentage growth truncates only after the full calculation", () => {
  const thresholds = previewRows(projectCharacterProgression(samplePolicy({ firstLevelExp: 100, experienceIncrease: 50 })));
  deepEqual(thresholds.slice(0, 3).map((row) => row.nextLevelExperience), [100, 150, 225]);
  const stats = previewRows(projectCharacterProgression(samplePolicy({
    levelIncreases: [10, 0, 0, 0],
    startingStats: { maxHp: 35, dp: 0, fp: 0, maxSmp: 0 },
  })));
  equal(stats[1]?.maxHp, 38, "3.5 truncates to 3, giving 38 rather than 39");
  const halves = previewRows(projectCharacterProgression(samplePolicy({ firstLevelExp: 10, experienceIncrease: 35 })));
  deepEqual(halves.slice(0, 2).map((row) => row.nextLevelExperience), [10, 13], "3.5 truncates to 3, not 4");
});

test("the window starts at the character's level with its starting values", () => {
  const projection = projectCharacterProgression(samplePolicy({ startingLevel: 5, maxLevel: 20 }));
  const rows = previewRows(projection);
  deepEqual(rows.slice(0, 3).map(cells), [
    [5, 268, 103, 30, 4, 6, 10],
    [6, 371, 123, 33, 4, 6, 11],
    [7, 494, 147, 36, 4, 6, 12],
  ]);
  equal(rows.length, CHARACTER_PROGRESSION_PREVIEW_LEVELS);
});

test("the window stops at the maximum level and marks the last row", () => {
  const projection = projectCharacterProgression(samplePolicy({ maxLevel: 4 }));
  if (projection.kind !== "preview") throw new Error(`expected a preview, got ${projection.kind}`);
  equal(projection.cappedByMaximum, true);
  deepEqual(projection.rows.map((row) => [row.level, row.nextLevelExperience]), [
    [1, 50], [2, 60], [3, 72], [4, null],
  ]);
});

test("maximum level 0 disables advancement without claiming it is unlimited", () => {
  const projection = projectCharacterProgression(samplePolicy({ maxLevel: 0 }));
  if (projection.kind !== "disabled") throw new Error(`expected a disabled state, got ${projection.kind}`);
  equal(projection.reason, "maximum-level-zero");
  ok(projection.message.includes("maximum level is 0"));
  ok(projection.message.includes("Awarded experience is still recorded"));
  ok(!projection.message.toLowerCase().includes("unlimited"));
});

test("a starting level at or above the maximum level has no growth to show", () => {
  const projection = projectCharacterProgression(samplePolicy({ startingLevel: 8, maxLevel: 8 }));
  if (projection.kind !== "disabled") throw new Error(`expected a disabled state, got ${projection.kind}`);
  equal(projection.reason, "already-at-maximum");
  ok(projection.message.includes("level 8"));
});

test("an extreme starting level disables the preview instead of looping", () => {
  const projection = projectCharacterProgression(samplePolicy({
    startingLevel: CHARACTER_PROGRESSION_PREVIEW_MAX_STARTING_LEVEL + 1,
    maxLevel: CHARACTER_PROGRESSION_PREVIEW_MAX_STARTING_LEVEL + 5,
  }));
  if (projection.kind !== "disabled") throw new Error(`expected a disabled state, got ${projection.kind}`);
  equal(projection.reason, "starting-level-limit");
});

test("invalid policies are located and never produce rows", () => {
  const cases: readonly [Partial<CharacterProgressionPolicy>, string][] = [
    [{ levelUpType: 2 }, "levelUpType"],
    [{ experienceIncrease: -1 }, "experienceIncrease"],
    [{ maxLevel: 3.5 }, "maxLevel"],
    [{ startingLevel: -1 }, "startingLevel"],
    [{ firstLevelExp: Number.MAX_SAFE_INTEGER + 1 }, "firstLevelExp"],
    [{ levelIncreases: [10, 5, 5] }, "levelIncreases.smp"],
    [{ levelIncreases: [10, 5, -5, 10] }, "levelIncreases.fp"],
    [{ firstLevelExp: 0 }, "firstLevelExp"],
  ];
  for (const [overrides, field] of cases) {
    const projection = projectCharacterProgression(samplePolicy(overrides));
    if (projection.kind !== "invalid") throw new Error(`expected ${field} to be rejected, got ${projection.kind}`);
    equal(projection.field, field);
  }
});

test("overflowing arithmetic is an error, not a rounded or partial table", () => {
  const threshold = projectCharacterProgression(samplePolicy({
    firstLevelExp: Number.MAX_SAFE_INTEGER,
    experienceIncrease: 100,
  }));
  if (threshold.kind !== "invalid") throw new Error(`expected an invalid threshold, got ${threshold.kind}`);
  equal(threshold.field, "experienceIncrease");
  const stats = projectCharacterProgression(samplePolicy({
    levelIncreases: [100, 0, 0, 0],
    startingStats: { maxHp: Number.MAX_SAFE_INTEGER, dp: 0, fp: 0, maxSmp: 0 },
  }));
  if (stats.kind !== "invalid") throw new Error(`expected an invalid stat policy, got ${stats.kind}`);
  equal(stats.field, "levelIncreases.hp");
});

test("the projection agrees with core's actor advancement", () => {
  const parsed = readCharacter(new BinaryReader(exampleCharacter(), "Chrs/ada.tem"));
  ok(parsed.ok);
  const character = parsed.value;
  const section = createActorsSection();
  const actor = addActor(section, actorInputFromCharacter("Chrs/ada.tem", "party", character));
  const projection = projectCharacterProgression(samplePolicy());
  const rows = previewRows(projection);
  for (const row of rows.slice(1)) {
    const current = getActor(section, actor.id);
    ok(current !== null);
    const requirement = current.progression.remainingExperience;
    ok(requirement > 0);
    awardExperience(section, actor.id, requirement);
    const advanced = getActor(section, actor.id);
    ok(advanced !== null);
    equal(advanced.stats.level, row.level);
    equal(advanced.stats.maxHp, row.maxHp, `max HP at level ${row.level}`);
    equal(advanced.stats.dp, row.dp, `DP at level ${row.level}`);
    equal(advanced.stats.fp, row.fp, `FP at level ${row.level}`);
    equal(advanced.stats.maxSmp, row.maxSmp, `max SMP at level ${row.level}`);
    equal(advanced.stats.hp, character.stats.hp, `current HP is not refilled at level ${row.level}`);
    equal(advanced.stats.smp, character.stats.smp, `current SMP is not refilled at level ${row.level}`);
  }
});
