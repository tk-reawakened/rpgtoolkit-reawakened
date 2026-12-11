import { test } from "node:test";
import { deepEqual, equal, ok } from "node:assert/strict";
import {
  CHARACTER_MOVE_INTEGER_MAX,
  CHARACTER_MOVE_INTEGER_MIN,
  CHARACTER_MOVE_NUMBER_MESSAGE,
  CHARACTER_MOVE_TEXT_MESSAGE,
  characterMoveAvailability,
  characterMoveFieldProblem,
  characterMoveFileName,
  configuredCharacterMoves,
  parseCharacterMoveNumber,
} from "../src/character-moves.ts";
import type { CharacterSpecialMove } from "@tk-reawakened/core";

// Story 29.4 (#2965; docs/design/definition-authoring-workspace.md#character-moves-in-detail-story-294-2965 and
// docs/spec/engine/progression-and-levels.md#special-moves): sparse slots keep their stored number, and the summary
// states the documented any-condition rule including what zero and empty values mean.

function move(overrides: Partial<CharacterSpecialMove> = {}): CharacterSpecialMove {
  return { file: "", minExp: 0, minLevel: 0, condVar: "", condValue: "", ...overrides };
}

function slots(entries: Readonly<Record<number, CharacterSpecialMove>>): CharacterSpecialMove[] {
  const stored = Array.from({ length: 201 }, () => move());
  for (const [slot, entry] of Object.entries(entries)) stored[Number(slot)] = entry;
  return stored;
}

test("configured moves are the non-empty files in stored order, with their own slot numbers", () => {
  const rows = configuredCharacterMoves({
    specialMoves: slots({
      0: move({ file: "SpcMove/unreachable.spc" }),
      1: move({ file: "SpcMove/fire.spc" }),
      12: move({ file: "SpcMove/meteor.spc" }),
      200: move({ file: "SpcMove/flare.spc" }),
    }),
  });
  deepEqual(rows.map((row) => row.slot), [1, 12, 200]);
  equal(rows[1]!.move.file, "SpcMove/meteor.spc");
  // A gap in the stored slots is never compacted: 12 stays 12 and 200 stays 200.
  equal(rows[2]!.slot, 200);
  equal(characterMoveFileName("SpcMove/meteor.spc"), "meteor.spc");
  equal(characterMoveFileName("sub\\fire.spc"), "fire.spc");
});

test("an empty file is not a configured move even when its unlock fields are set", () => {
  const rows = configuredCharacterMoves({
    specialMoves: slots({ 3: move({ file: "", minExp: 99, minLevel: 9, condVar: "Quest!", condValue: "done" }) }),
  });
  deepEqual(rows, []);
});

test("zero minima are always met, and the summary still states the OR rule", () => {
  const availability = characterMoveAvailability(move({ minExp: 0, minLevel: 0 }));
  equal(availability.availableFromStart, true);
  equal(availability.variableRuleConfigured, false);
  equal(availability.unusedRequiredValue, null);
  deepEqual(availability.conditions.map((condition) => condition.kind), ["experience", "level"]);
  ok(availability.summary.startsWith("Unlocked when any one of these is met:"), availability.summary);
  ok(availability.summary.includes("experience at least 0 (always met)"), availability.summary);
  ok(availability.summary.includes("level at least 0 (always met)"), availability.summary);
  ok(availability.summary.includes("no variable rule (its name is empty)"), availability.summary);
  ok(availability.summary.includes("available from the start"), availability.summary);
});

test("all three rules are shown with their values, and the variable rule is only configured by a name", () => {
  const availability = characterMoveAvailability(move({ minExp: 900, minLevel: 9, condVar: "Quest[meteor]!", condValue: "ready" }));
  equal(availability.availableFromStart, false);
  equal(availability.variableRuleConfigured, true);
  deepEqual(availability.conditions.map((condition) => condition.kind), ["experience", "level", "variable"]);
  ok(availability.summary.includes("experience at least 900"), availability.summary);
  ok(availability.summary.includes("level at least 9"), availability.summary);
  ok(availability.summary.includes('variable "Quest[meteor]!" equals "ready"'), availability.summary);
  ok(!availability.summary.includes("always met"), "a positive minimum is not always met");
  ok(!availability.summary.includes("available from the start"), availability.summary);
});

test("a required value without a variable name is called out as not a rule", () => {
  const availability = characterMoveAvailability(move({ minExp: 5, minLevel: 2, condValue: "ready" }));
  equal(availability.variableRuleConfigured, false);
  equal(availability.unusedRequiredValue, "ready");
  ok(availability.summary.includes("no variable rule"), availability.summary);
  ok(availability.summary.includes('"ready" is not a rule because no variable name is set'), availability.summary);
});

test("an empty required value matches an empty variable, and numeric values say they compare as numbers", () => {
  const empty = characterMoveAvailability(move({ condVar: "Flag!", condValue: "" }));
  ok(empty.summary.includes('variable "Flag!" is empty'), empty.summary);
  const numeric = characterMoveAvailability(move({ condVar: "12", condValue: "34" }));
  ok(numeric.summary.includes('variable "12" equals "34" (compared as numbers)'), numeric.summary);
  const text = characterMoveAvailability(move({ condVar: "Count!", condValue: "twelve" }));
  ok(text.summary.includes('variable "Count!" equals "twelve"'), text.summary);
  ok(!text.summary.includes("compared as numbers"), text.summary);
  const mixed = characterMoveAvailability(move({ condVar: "Count!", condValue: "12" }));
  ok(!mixed.summary.includes("compared as numbers"), "both values must read as finite numbers");
});

test("move numbers keep the stored int range and reject blanks, fractions and overflow", () => {
  equal(parseCharacterMoveNumber(String(CHARACTER_MOVE_INTEGER_MIN)), CHARACTER_MOVE_INTEGER_MIN);
  equal(parseCharacterMoveNumber(String(CHARACTER_MOVE_INTEGER_MAX)), CHARACTER_MOVE_INTEGER_MAX);
  equal(parseCharacterMoveNumber(""), null);
  equal(parseCharacterMoveNumber("1.5"), null);
  equal(parseCharacterMoveNumber(String(CHARACTER_MOVE_INTEGER_MAX + 1)), null);
  equal(characterMoveFieldProblem("minExp", "12"), null);
  equal(characterMoveFieldProblem("minLevel", "1.5"), CHARACTER_MOVE_NUMBER_MESSAGE);
  equal(characterMoveFieldProblem("file", "meteor\0.spc"), CHARACTER_MOVE_TEXT_MESSAGE);
  equal(characterMoveFieldProblem("condValue", "ready"), null);
});
