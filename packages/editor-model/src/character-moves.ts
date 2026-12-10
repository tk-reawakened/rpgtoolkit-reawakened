import type { Character, CharacterSpecialMove } from "@tk-reawakened/core";

/**
 * The character's special moves as an author edits them (story 29.4, #2965;
 * docs/design/definition-authoring-workspace.md#character-moves-in-detail-story-294-2965 and
 * docs/spec/engine/progression-and-levels.md#special-moves).
 *
 * A move is configured only when its stored file is not empty. The editor keeps every stored slot's number: the file
 * stores 201 slots, the editor uses 1-200, and an empty slot is not a configured move. The unlock summary reports the
 * documented any-condition rule and never invents a per-move enabled flag.
 */

/** The first special-move slot the editor offers (stored slot 0 is not reachable; docs/spec/formats/character.md#layout). */
export const CHARACTER_MOVE_FIRST_SLOT = 1;
/** The last special-move slot the editor offers. */
export const CHARACTER_MOVE_LAST_SLOT = 200;
/** The fixed number of special-move slots the file stores, including slot 0. */
export const CHARACTER_MOVE_STORED_SLOTS = 201;

/** The whole-number range of the stored minimum experience and minimum level (`int`). */
export const CHARACTER_MOVE_INTEGER_MIN = -2_147_483_648;
export const CHARACTER_MOVE_INTEGER_MAX = 2_147_483_647;
/** The message beside a minimum-experience or minimum-level field that cannot be stored. */
export const CHARACTER_MOVE_NUMBER_MESSAGE = `Enter a whole number from ${CHARACTER_MOVE_INTEGER_MIN} to ${CHARACTER_MOVE_INTEGER_MAX}.`;
/** The message beside a move text field that cannot be stored. */
export const CHARACTER_MOVE_TEXT_MESSAGE = "This field cannot contain NUL.";

/** The character fields the Moves section reads and writes. */
export type CharacterMovesFields = Pick<Character, "specialMoves" | "specialMoveCategory" | "hasSpecialMoves">;

export type CharacterMoveNumberField = "minExp" | "minLevel";
export type CharacterMoveTextField = "file" | "condVar" | "condValue";
export type CharacterMoveField = CharacterMoveNumberField | CharacterMoveTextField;

/** One stored unlock rule, in the order the engine evaluates it (docs/spec/engine/progression-and-levels.md#special-moves). */
export interface CharacterMoveCondition {
  readonly kind: "experience" | "level" | "variable";
  /** The rule in words, carrying the stored value. */
  readonly label: string;
  /** The rule is satisfied by any character value: a minimum experience or level of 0 or less. */
  readonly alwaysMet: boolean;
}

/** The documented any-condition reading of one move's three stored rules. */
export interface CharacterMoveAvailability {
  readonly conditions: readonly CharacterMoveCondition[];
  /** Whether a variable rule exists. It exists only when the variable name is non-empty. */
  readonly variableRuleConfigured: boolean;
  /** A stored required value with no variable name; it is not an active rule and is called out. */
  readonly unusedRequiredValue: string | null;
  /** An always-met experience or level rule means the move is available from the start. */
  readonly availableFromStart: boolean;
  /** One sentence naming every rule and the OR behaviour, for the list and the selected slot. */
  readonly summary: string;
}

/** One configured move slot, in stored order. */
export interface CharacterMoveRow {
  readonly slot: number;
  readonly move: CharacterSpecialMove;
  readonly availability: CharacterMoveAvailability;
}

/** The stored move file's own name, for a compact list label; the full reference stays in the detail. */
export function characterMoveFileName(file: string): string {
  const name = file.split(/[\\/]/).at(-1) ?? "";
  return name === "" ? file : name;
}

/** The three stored rules read as the documented OR, including what a zero or empty value means. */
export function characterMoveAvailability(move: CharacterSpecialMove): CharacterMoveAvailability {
  const experience: CharacterMoveCondition = {
    kind: "experience",
    label: `experience at least ${move.minExp}`,
    alwaysMet: move.minExp <= 0,
  };
  const level: CharacterMoveCondition = {
    kind: "level",
    label: `level at least ${move.minLevel}`,
    alwaysMet: move.minLevel <= 0,
  };
  const variableRuleConfigured = move.condVar !== "";
  const unusedRequiredValue = variableRuleConfigured || move.condValue === "" ? null : move.condValue;
  const numeric = variableRuleConfigured
    && move.condVar.trim() !== "" && Number.isFinite(Number(move.condVar))
    && move.condValue.trim() !== "" && Number.isFinite(Number(move.condValue));
  const variable: CharacterMoveCondition | null = variableRuleConfigured
    ? {
        kind: "variable",
        label: move.condValue === ""
          ? `variable "${move.condVar}" is empty${numeric ? " (compared as numbers)" : ""}`
          : `variable "${move.condVar}" equals "${move.condValue}"${numeric ? " (compared as numbers)" : ""}`,
        alwaysMet: false,
      }
    : null;
  const conditions = variable === null ? [experience, level] : [experience, level, variable];
  const clauses = conditions.map((condition) => condition.alwaysMet ? `${condition.label} (always met)` : condition.label);
  if (!variableRuleConfigured) clauses.push("no variable rule (its name is empty)");
  const availableFromStart = experience.alwaysMet || level.alwaysMet;
  let summary = `Unlocked when any one of these is met: ${clauses.join("; ")}.`;
  if (availableFromStart) summary += " An always-met rule makes the move available from the start.";
  if (unusedRequiredValue !== null) {
    summary += ` The required value "${unusedRequiredValue}" is not a rule because no variable name is set.`;
  }
  return {
    conditions,
    variableRuleConfigured,
    unusedRequiredValue,
    availableFromStart,
    summary,
  };
}

/**
 * The configured move slots in stored order. Slot numbers are the stored indices and are never compacted: an empty
 * slot between two moves leaves the later move at its own number. Stored slot 0 is not offered by the editor.
 */
export function configuredCharacterMoves(fields: Pick<CharacterMovesFields, "specialMoves">): readonly CharacterMoveRow[] {
  const rows: CharacterMoveRow[] = [];
  for (let slot = CHARACTER_MOVE_FIRST_SLOT; slot <= CHARACTER_MOVE_LAST_SLOT; slot += 1) {
    const move = fields.specialMoves[slot];
    if (move === undefined || move.file === "") continue;
    rows.push({ slot, move, availability: characterMoveAvailability(move) });
  }
  return rows;
}

/** Parse a minimum-experience or minimum-level draft; `null` when it cannot be stored. */
export function parseCharacterMoveNumber(raw: string): number | null {
  if (raw.trim() === "") return null;
  const value = Number(raw);
  return Number.isSafeInteger(value) && value >= CHARACTER_MOVE_INTEGER_MIN && value <= CHARACTER_MOVE_INTEGER_MAX ? value : null;
}

/** Why a move field's draft cannot be stored, or `null` when it can. */
export function characterMoveFieldProblem(field: CharacterMoveField, raw: string): string | null {
  if (field === "minExp" || field === "minLevel") {
    return parseCharacterMoveNumber(raw) === null ? CHARACTER_MOVE_NUMBER_MESSAGE : null;
  }
  return raw.includes("\0") ? CHARACTER_MOVE_TEXT_MESSAGE : null;
}
