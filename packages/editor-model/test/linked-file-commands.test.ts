// The reasons the character and board object commands give when they cannot run (#5302, #5362).
import { test } from "node:test";
import { deepEqual, equal } from "node:assert/strict";
import { BOARD_INSPECTOR_OBJECT_COMMANDS, CHARACTER_AUTHORING_COMMANDS, CHARACTER_MOVE_COMMANDS } from "../src/index.ts";

interface Commands { readonly definitions: readonly { readonly id: string; readonly enabled?: ((context: never) => boolean | string) | undefined }[] }
const answer = (commands: Commands, id: string, context: object): boolean | string =>
  commands.definitions.find((command) => command.id === id)!.enabled!(context as never);

test("a linked program or move says whether its name or the host stops it from opening", () => {
  const level = (levelUpProgram: string, canOpenLevelUpProgram: boolean) => answer(CHARACTER_AUTHORING_COMMANDS, "character.openLevelUpProgram", { levelUpProgram, canOpenLevelUpProgram });
  deepEqual([level("", false), level("grow.txt", false), level("grow.PRG", false), level("grow.prg", true)],
    ["No level-up program", "Enter .prg file", "Opening unavailable", true]);
  const move = (moveFile: string, canOpenMoveFile: boolean) => answer(CHARACTER_MOVE_COMMANDS, "character.openMoveFile", { moveFile, canOpenMoveFile });
  deepEqual([move("", false), move("fire.txt", false), move("fire.SPC", false), move("fire.spc", true)],
    ["No move file", "Enter .spc file", "Opening unavailable", true]);
});

test("a move problem is not offered for fixing while the character cannot be edited", () => {
  const fix = (hiddenMoveProblem: number | null, disabled: boolean) => answer(CHARACTER_AUTHORING_COMMANDS, "character.showMoveProblem", { hiddenMoveProblem, disabled });
  deepEqual([fix(3, false), fix(3, true), fix(null, false), fix(null, true)], [true, "Editing unavailable", "No hidden problems", "No hidden problems"]);
});

test("moving or removing a board object waits for a save by name", () => {
  const board = { saving: true, hasDraft: false, editable: false, locked: false, canRemove: false, canMoveUp: false, canMoveDown: false };
  for (const id of ["remove", "moveUp", "moveDown"]) {
    equal(answer(BOARD_INSPECTOR_OBJECT_COMMANDS, `board.object.${id}`, board), "Save in progress", id);
    equal(answer(BOARD_INSPECTOR_OBJECT_COMMANDS, `board.object.${id}`, { ...board, saving: false }), "Board not editable", id);
  }
});
