/**
 * The character progression preview (story 29.5, #2966; docs/design/character-progression-preview.md).
 *
 * Pure projection of the configured character growth: no DOM, no document, no running engine and no script. The
 * recurrence and truncation rules are the compatibility contract in docs/spec/engine/progression-and-levels.md; the
 * unit tests cross-check the result against `core`'s actor advancement so the editor cannot drift from the runtime.
 */

/** How many levels the preview may show, counted from the character's starting level. */
export const CHARACTER_PROGRESSION_PREVIEW_LEVELS = 10;
/** Deriving a starting level's requirement needs one step per level; above this the preview is refused, not looped. */
export const CHARACTER_PROGRESSION_PREVIEW_MAX_STARTING_LEVEL = 10_000;

/** Where an invalid progression policy was found, for a message beside the field. */
export type CharacterProgressionField =
  | "startingLevel"
  | "firstLevelExp"
  | "experienceIncrease"
  | "maxLevel"
  | "levelUpType"
  | "levelIncreases.hp"
  | "levelIncreases.dp"
  | "levelIncreases.fp"
  | "levelIncreases.smp"
  | "startingStats.maxHp"
  | "startingStats.dp"
  | "startingStats.fp"
  | "startingStats.maxSmp";

/** The character values the preview reads; `startingStats` are the intrinsic values, without equipment. */
export type CharacterProgressionPolicy = {
  readonly startingLevel: number;
  readonly firstLevelExp: number;
  readonly experienceIncrease: number;
  readonly maxLevel: number;
  readonly levelUpType: number;
  /** HP, DP, FP and SMP growth per level, in the character file's order. */
  readonly levelIncreases: readonly number[];
  readonly startingStats: {
    readonly maxHp: number;
    readonly dp: number;
    readonly fp: number;
    readonly maxSmp: number;
  };
};

export type CharacterProgressionRow = {
  readonly level: number;
  /** Total accumulated experience needed to reach this level. */
  readonly totalExperience: number;
  /** Additional experience the next level needs; null when the window ends at the maximum level. */
  readonly nextLevelExperience: number | null;
  readonly maxHp: number;
  readonly dp: number;
  readonly fp: number;
  readonly maxSmp: number;
};

export type CharacterProgressionProjection =
  | {
      readonly kind: "preview";
      readonly rows: readonly CharacterProgressionRow[];
      /** True when the window stopped at the maximum level rather than at the 10-level limit. */
      readonly cappedByMaximum: boolean;
    }
  | {
      readonly kind: "disabled";
      readonly reason: "maximum-level-zero" | "already-at-maximum" | "starting-level-limit";
      readonly message: string;
    }
  | { readonly kind: "invalid"; readonly field: CharacterProgressionField; readonly message: string };

const UNSAFE = "must be a whole number in the safe integer range.";
const NON_NEGATIVE = "must be a whole number of 0 or more.";
const OVERFLOW = "The progression values exceed the largest safe whole number.";

type Failure = { readonly field: CharacterProgressionField; readonly message: string };

function nonNegative(value: number, field: CharacterProgressionField): Failure | null {
  return Number.isSafeInteger(value) && value >= 0 ? null : { field, message: Number.isSafeInteger(value) ? NON_NEGATIVE : UNSAFE };
}

function add(value: number, amount: number, field: CharacterProgressionField): number | Failure {
  const result = value + amount;
  return Number.isSafeInteger(result) ? result : { field, message: OVERFLOW };
}

function nextRequirement(requirement: number, policy: CharacterProgressionPolicy): number | Failure {
  if (policy.levelUpType === 1) return add(requirement, policy.experienceIncrease, "experienceIncrease");
  const product = requirement * policy.experienceIncrease;
  if (!Number.isSafeInteger(product)) return { field: "experienceIncrease", message: OVERFLOW };
  return add(requirement, Math.trunc(product / 100), "experienceIncrease");
}

function growStat(base: number, configured: number, type: number, field: CharacterProgressionField): number | Failure {
  if (type === 1) return add(base, configured, field);
  const product = base * configured;
  if (!Number.isSafeInteger(product)) return { field, message: OVERFLOW };
  return add(base, Math.trunc(product / 100), field);
}

/**
 * Project the configured default growth over a bounded window. Rows start at the character's starting level and end
 * at `maxLevel` or after {@link CHARACTER_PROGRESSION_PREVIEW_LEVELS} levels, whichever comes first.
 */
export function projectCharacterProgression(policy: CharacterProgressionPolicy): CharacterProgressionProjection {
  if (policy.levelUpType !== 0 && policy.levelUpType !== 1) {
    return { kind: "invalid", field: "levelUpType", message: "must be 0 (percentage) or 1 (fixed-point)." };
  }
  const growthFields: readonly [CharacterProgressionField, number | undefined][] = [
    ["levelIncreases.hp", policy.levelIncreases[0]],
    ["levelIncreases.dp", policy.levelIncreases[1]],
    ["levelIncreases.fp", policy.levelIncreases[2]],
    ["levelIncreases.smp", policy.levelIncreases[3]],
  ];
  const growth: number[] = [];
  for (const [field, value] of growthFields) {
    if (value === undefined) {
      return { kind: "invalid", field, message: "must have four values: HP, DP, FP and SMP." };
    }
    const problem = nonNegative(value, field);
    if (problem !== null) return { kind: "invalid", ...problem };
    growth.push(value);
  }
  for (const [field, value] of [
    ["startingLevel", policy.startingLevel],
    ["firstLevelExp", policy.firstLevelExp],
    ["experienceIncrease", policy.experienceIncrease],
    ["maxLevel", policy.maxLevel],
  ] as const) {
    const problem = nonNegative(value, field);
    if (problem !== null) return { kind: "invalid", ...problem };
  }
  for (const [field, value] of [
    ["startingStats.maxHp", policy.startingStats.maxHp],
    ["startingStats.dp", policy.startingStats.dp],
    ["startingStats.fp", policy.startingStats.fp],
    ["startingStats.maxSmp", policy.startingStats.maxSmp],
  ] as const) {
    if (!Number.isSafeInteger(value)) return { kind: "invalid", field, message: UNSAFE };
  }
  if (policy.maxLevel === 0) {
    return {
      kind: "disabled",
      reason: "maximum-level-zero",
      message: "Level advancement is disabled because the maximum level is 0. Awarded experience is still recorded, but the character does not level up and its stats do not grow.",
    };
  }
  if (policy.startingLevel >= policy.maxLevel) {
    return {
      kind: "disabled",
      reason: "already-at-maximum",
      message: `This character starts at level ${policy.startingLevel}, at or above the maximum level ${policy.maxLevel}, so it does not advance.`,
    };
  }
  if (policy.startingLevel > CHARACTER_PROGRESSION_PREVIEW_MAX_STARTING_LEVEL) {
    return {
      kind: "disabled",
      reason: "starting-level-limit",
      message: `The starting level is above ${CHARACTER_PROGRESSION_PREVIEW_MAX_STARTING_LEVEL}, which is too far to preview. Lower the starting level or the maximum level to see the growth.`,
    };
  }
  if (policy.firstLevelExp <= 0) {
    return {
      kind: "invalid",
      field: "firstLevelExp",
      message: "must be more than 0 while level advancement is enabled.",
    };
  }

  let requirement = policy.firstLevelExp;
  let totalExperience = 0;
  // Walk from level 1 to the starting level once, so the requirement and accumulated total are exact there too.
  for (let level = 1; level < policy.startingLevel; level += 1) {
    const total = add(totalExperience, requirement, "firstLevelExp");
    if (typeof total !== "number") return { kind: "invalid", ...total };
    totalExperience = total;
    const next = nextRequirement(requirement, policy);
    if (typeof next !== "number") return { kind: "invalid", ...next };
    requirement = next;
  }

  const lastLevel = Math.min(policy.startingLevel + CHARACTER_PROGRESSION_PREVIEW_LEVELS - 1, policy.maxLevel);
  const rows: CharacterProgressionRow[] = [];
  let stats = {
    maxHp: policy.startingStats.maxHp,
    dp: policy.startingStats.dp,
    fp: policy.startingStats.fp,
    maxSmp: policy.startingStats.maxSmp,
  };
  for (let level = policy.startingLevel; level <= lastLevel; level += 1) {
    if (level > policy.startingLevel) {
      const total = add(totalExperience, requirement, "firstLevelExp");
      if (typeof total !== "number") return { kind: "invalid", ...total };
      totalExperience = total;
      const next = nextRequirement(requirement, policy);
      if (typeof next !== "number") return { kind: "invalid", ...next };
      requirement = next;
      const maxHp = growStat(stats.maxHp, growth[0] ?? 0, policy.levelUpType, "levelIncreases.hp");
      if (typeof maxHp !== "number") return { kind: "invalid", ...maxHp };
      const dp = growStat(stats.dp, growth[1] ?? 0, policy.levelUpType, "levelIncreases.dp");
      if (typeof dp !== "number") return { kind: "invalid", ...dp };
      const fp = growStat(stats.fp, growth[2] ?? 0, policy.levelUpType, "levelIncreases.fp");
      if (typeof fp !== "number") return { kind: "invalid", ...fp };
      const maxSmp = growStat(stats.maxSmp, growth[3] ?? 0, policy.levelUpType, "levelIncreases.smp");
      if (typeof maxSmp !== "number") return { kind: "invalid", ...maxSmp };
      stats = { maxHp, dp, fp, maxSmp };
    }
    rows.push({
      level,
      totalExperience,
      nextLevelExperience: level < policy.maxLevel ? requirement : null,
      ...stats,
    });
  }
  return { kind: "preview", rows, cappedByMaximum: lastLevel === policy.maxLevel };
}
