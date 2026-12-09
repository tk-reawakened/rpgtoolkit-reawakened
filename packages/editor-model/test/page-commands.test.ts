import { test } from "node:test";
import { deepEqual, equal, ok } from "node:assert/strict";
import { PAGE_COMMANDS, bindCommands, createCommandRegistry, type PageCommandContext } from "../src/index.ts";

const context = (overrides: Partial<PageCommandContext> = {}): PageCommandContext => ({
  canOpenSelectedGame: true,
  canSaveAll: true,
  canSaveAs: true,
  canRevert: true,
  canClose: true,
  canUndo: true,
  canRedo: true,
  openSelectedGame: () => {},
  saveAll: () => {},
  saveAs: () => {},
  revert: () => {},
  close: () => {},
  undo: () => {},
  redo: () => {},
  toggleSecondView: () => {},
  ...overrides,
});

test("the browser page's frame actions are declared commands with descriptions (ADR 0038)", () => {
  deepEqual(PAGE_COMMANDS.definitions.map((definition) => definition.id), [
    "file.saveAll",
    "file.saveAs",
    "file.revert",
    "file.close",
    "edit.undo",
    "edit.redo",
    "view.secondView",
    "game.openSelected",
  ]);
  for (const definition of PAGE_COMMANDS.definitions) {
    ok(definition.description.trim().length > 40, `${definition.id} says what it does`);
  }
});

test("each page command runs its action", () => {
  const calls: string[] = [];
  const registry = createCommandRegistry(bindCommands(PAGE_COMMANDS, () => context({
    openSelectedGame: () => calls.push("openSelectedGame"),
    saveAll: () => calls.push("saveAll"),
    saveAs: () => calls.push("saveAs"),
    revert: () => calls.push("revert"),
    close: () => calls.push("close"),
    undo: () => calls.push("undo"),
    redo: () => calls.push("redo"),
    toggleSecondView: () => calls.push("toggleSecondView"),
  })));
  for (const { id } of PAGE_COMMANDS.definitions) equal(registry.execute(id), true, id);
  deepEqual(calls, ["saveAll", "saveAs", "revert", "close", "undo", "redo", "toggleSecondView", "openSelectedGame"]);
});

test("each disabled page command says why it cannot run and runs nothing", () => {
  let runs = 0;
  const reasons: ReadonlyArray<readonly [string, Partial<PageCommandContext>, string]> = [
    ["game.openSelected", { canOpenSelectedGame: "Select a game to open first" }, "Select a game to open first"],
    ["file.saveAll", { canSaveAll: "No project is open" }, "No project is open"],
    ["file.saveAs", { canSaveAs: "No document is open" }, "No document is open"],
    ["file.revert", { canRevert: "No document is open" }, "No document is open"],
    ["file.close", { canClose: "No document is open" }, "No document is open"],
    ["edit.undo", { canUndo: "No document is open" }, "No document is open"],
    ["edit.redo", { canRedo: "No document is open" }, "No document is open"],
  ];
  for (const [id, override, reason] of reasons) {
    const registry = createCommandRegistry(bindCommands(PAGE_COMMANDS, () => context({
      ...override,
      openSelectedGame: () => { runs += 1; },
      saveAll: () => { runs += 1; },
      saveAs: () => { runs += 1; },
      revert: () => { runs += 1; },
      close: () => { runs += 1; },
      undo: () => { runs += 1; },
      redo: () => { runs += 1; },
    })));
    equal(registry.execute(id), false, id);
    equal(registry.getCommand(id)?.disabledReason, reason, id);
  }
  equal(runs, 0);
});

test("a page command bound while allowed does not run after the state stops allowing it", () => {
  let canUndo: true | string = true;
  let runs = 0;
  const registry = createCommandRegistry(bindCommands(PAGE_COMMANDS, () => context({ canUndo, undo: () => { runs += 1; } })));
  canUndo = "No document is open";
  registry.execute("edit.undo");
  equal(runs, 0);
});
