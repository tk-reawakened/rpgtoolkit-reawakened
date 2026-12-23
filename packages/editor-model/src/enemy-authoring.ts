import type { Enemy } from "@tk-reawakened/core";

/**
 * The enemy authoring contract (story 29.8, #1734;
 * docs/design/definition-authoring-workspace.md#enemy-sections-story-298-1734 and docs/editor-features.md T-56).
 *
 * An enemy document stores one binary shape, minor 1; minor 0 is the Toolkit 2 text form and has no same-version
 * writer, so it opens read-only. This module names the editable fields, the one version gate, the stored integer
 * widths and the AI levels the format documents. It is pure: no DOM, no file, no state.
 */

/** The only enemy minor the binary layout defines (docs/spec/formats/enemy.md#layout). */
export const ENEMY_BINARY_MINOR = 1;

/** The documented AI levels; any other stored byte is left alone (docs/spec/engine/plugins-and-battle.md#enemy-ai). */
export const ENEMY_AI_LEVELS = [
  { value: 0, label: "Low", summary: "Random target, mixed attacks", behaviour: "Random target; half physical attacks, half special moves." },
  { value: 1, label: "Medium", summary: "Moves until SMP empty", behaviour: "Special moves until special-move power runs out." },
  { value: 2, label: "High", summary: "Weakest target, mixed attacks", behaviour: "The weakest target; half physical attacks, half special moves." },
  { value: 3, label: "Very high", summary: "Weakest target, moves first", behaviour: "The weakest target, using special moves first." },
] as const;

export type EnemyAiLevelValue = (typeof ENEMY_AI_LEVELS)[number]["value"];

/** The palette command for one AI level; the workspace and the section use this one spelling. */
export function enemyAiLevelCommandId(level: number): string {
  const label = ENEMY_AI_LEVELS.find((candidate) => candidate.value === level)?.label ?? "";
  const suffix = label.split(/\s+/).filter(Boolean).map((word) => `${word[0]?.toUpperCase() ?? ""}${word.slice(1)}`).join("");
  return `enemy.setAiLevel${suffix}`;
}

export type EnemyTextField = "name" | "aiProgram" | "defeatProgram" | "runAwayProgram";
export const ENEMY_TEXT_FIELDS: readonly EnemyTextField[] = ["name", "aiProgram", "defeatProgram", "runAwayProgram"];

export type EnemyVitalField = "hp" | "smp" | "fp" | "dp";
export type EnemyRewardField = "experienceReward" | "goldReward";
export type EnemyCriticalField = "criticalOn" | "criticalBy";
export type EnemyNumberField = EnemyVitalField | EnemyRewardField | EnemyCriticalField;
export type EnemyFlagField = "canRun" | "customAi";
export type EnemyListField = "specialMoves" | "weaknesses" | "strengths";

export const ENEMY_LIST_FIELDS: readonly EnemyListField[] = ["specialMoves", "weaknesses", "strengths"];

export const ENEMY_LIST_LABELS: Readonly<Record<EnemyListField, string>> = {
  specialMoves: "Special moves",
  weaknesses: "Weaknesses",
  strengths: "Strengths",
};

/** What each list means, in game-author words (docs/spec/formats/enemy.md#layout fields 11–13). */
export const ENEMY_LIST_NOTES: Readonly<Record<EnemyListField, string>> = {
  specialMoves: "Special moves this enemy can use. Each entry names a .spc file.",
  weaknesses: "Special moves that hurt this enemy more than usual.",
  strengths: "Special moves this enemy resists. The original editor had no screen for this list, but the format stores it and the editor preserves and edits it here.",
};

export const INT8_MIN = -128;
export const INT8_MAX = 127;
export const INT16_MIN = -32_768;
export const INT16_MAX = 32_767;
export const INT32_MIN = -2_147_483_648;
export const INT32_MAX = 2_147_483_647;

/** The enemy fields the shared document exposes to its editor; the stance subset stays in the sprite snapshot. */
export type EnemyAuthoringFields = Pick<Enemy,
  | "minor" | "name"
  | "hp" | "smp" | "fp" | "dp"
  | "canRun" | "criticalOn" | "criticalBy"
  | "specialMoves" | "weaknesses" | "strengths"
  | "aiLevel" | "customAi" | "aiProgram"
  | "experienceReward" | "goldReward" | "defeatProgram" | "runAwayProgram"
>;

/** The one place the version gate is decided: only the binary minor 1 has a same-version writer. */
export function enemyMinorSupported(minor: number): boolean {
  return minor === ENEMY_BINARY_MINOR;
}

/** Why an enemy version cannot be edited, or null when it can. Minor 0 is the Toolkit 2 text form. */
export function enemyVersionReason(minor: number): string | null {
  if (enemyMinorSupported(minor)) return null;
  return minor === 0
    ? "This is a Toolkit 2 text enemy. There is no same-version text writer, so it opens read-only; convert it to the binary 2.1 form before editing."
    : `Enemy file version ${minor} has no same-version writer, so it opens read-only.`;
}

/** The stored integer width of a field (docs/spec/formats/enemy.md#layout). */
export function enemyNumberRange(field: EnemyNumberField): { readonly minimum: number; readonly maximum: number } {
  if (field === "criticalOn" || field === "criticalBy") return { minimum: INT16_MIN, maximum: INT16_MAX };
  return { minimum: INT32_MIN, maximum: INT32_MAX };
}

/** What is wrong with a typed number, or null. Whole numbers in the stored width only. */
export function enemyNumberProblem(field: EnemyNumberField, value: number): string | null {
  const range = enemyNumberRange(field);
  if (!Number.isInteger(value)) return "Enter a whole number.";
  if (value < range.minimum || value > range.maximum) {
    return `This field stores a number from ${range.minimum} to ${range.maximum}.`;
  }
  return null;
}

/** A flag field stores 0 or 1 (docs/spec/formats/enemy.md#layout fields 8 and 15). */
export function enemyFlagProblem(value: number): string | null {
  return value === 0 || value === 1 ? null : "This flag is 0 or 1.";
}

/** The four documented AI levels; an undocumented stored value is preserved, not rewritten. */
export function enemyAiLevelProblem(value: number): string | null {
  return ENEMY_AI_LEVELS.some((level) => level.value === value)
    ? null
    : "Choose one of the four documented AI levels.";
}

/** Stored text cannot hold a NUL character. */
export function enemyTextProblem(value: string): string | null {
  return value.includes("\0") ? "Text fields cannot contain a null character." : null;
}

/** A list entry edit needs an existing slot. */
export function enemyListIndexProblem(index: number, length: number): string | null {
  return Number.isInteger(index) && index >= 0 && index < length ? null : "Choose an existing list row.";
}

export function enemyAiLevelLabel(value: number): string {
  return ENEMY_AI_LEVELS.find((level) => level.value === value)?.label ?? `Undocumented level ${value}`;
}

export function enemyAiLevelBehaviour(value: number): string {
  return ENEMY_AI_LEVELS.find((level) => level.value === value)?.summary
    ?? "Unknown level kept";
}

/** Whether the player may run from this enemy, in game-author words. The engine takes any value but 0 as yes. */
export function enemyCanRunLabel(canRun: number): string {
  return canRun !== 0 ? "Player may run" : "Player cannot run";
}

/** The two critical fields are separate chances, described in the one-in-N wording the format uses. */
export const ENEMY_CRITICAL_LABELS = {
  criticalOn: "Critical chance on this enemy (1 in N)",
  criticalBy: "Critical chance by this enemy (1 in N)",
} as const;
