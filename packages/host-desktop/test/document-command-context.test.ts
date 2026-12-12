import assert from "node:assert/strict";
import test from "node:test";

import { createCommandRegistry, type WorkbenchCommand } from "@tk-reawakened/editor-model";

import { bindDesktopDocumentActions, type DesktopDocumentActions } from "../app/document-command-context.ts";

test("desktop document actions stay bound to the view that published them", () => {
  const owner = {};
  let currentOwner: object | null = owner;
  let focusedViewKey = "primary";
  const calls: Record<keyof DesktopDocumentActions, number> = {
    saveAll: 0, saveAs: 0, revert: 0, close: 0, undo: 0, redo: 0,
  };
  const actions: DesktopDocumentActions = {
    saveAll: () => { calls.saveAll += 1; },
    saveAs: () => { calls.saveAs += 1; },
    revert: () => { calls.revert += 1; },
    close: () => { calls.close += 1; },
    undo: () => { calls.undo += 1; },
    redo: () => { calls.redo += 1; },
  };
  const bind = (): DesktopDocumentActions => bindDesktopDocumentActions(
    actions, owner, focusedViewKey, () => currentOwner, () => focusedViewKey,
  );
  const delayedPrimaryActions = bind();

  focusedViewKey = "split";
  delayedPrimaryActions.close();
  delayedPrimaryActions.revert();
  delayedPrimaryActions.saveAs();
  delayedPrimaryActions.undo();
  delayedPrimaryActions.redo();
  assert.deepEqual(calls, { saveAll: 0, saveAs: 0, revert: 0, close: 0, undo: 0, redo: 0 });

  const currentSplitActions = bind();
  currentSplitActions.close();
  assert.deepEqual(calls, { saveAll: 0, saveAs: 0, revert: 0, close: 1, undo: 0, redo: 0 });
  currentSplitActions.saveAll();
  assert.equal(calls.saveAll, 1);

  currentOwner = {};
  currentSplitActions.close();
  currentSplitActions.saveAll();
  assert.deepEqual(calls, { saveAll: 1, saveAs: 0, revert: 0, close: 1, undo: 0, redo: 0 });
});
test("the command registry can deliver an old Close before the replacement snapshot", () => {
  const registry = createCommandRegistry();
  const owner = {};
  let currentOwner: object | null = owner;
  let focusedViewKey = "primary";
  let closed = 0;
  const bind = (): DesktopDocumentActions => bindDesktopDocumentActions(
    { saveAll() {}, saveAs() {}, revert() {}, close: () => { closed += 1; }, undo() {}, redo() {} },
    owner,
    focusedViewKey,
    () => currentOwner,
    () => focusedViewKey,
  );
  const primary = bind();
  const command: WorkbenchCommand = {
    id: "file.close",
    category: "File",
    label: "Close",
    run: primary.close,
  };
  registry.register(command);
  const queued = registry.getCommand(command.id)!;

  focusedViewKey = "split";
  // Model the renderer receiving a queued main-process invocation before its replacement snapshot is published.
  registry.execute(queued.id);
  assert.equal(closed, 0);

  const split = bind();
  registry.register({ ...command, run: split.close });
  registry.execute(command.id);
  assert.equal(closed, 1);

  currentOwner = {};
  registry.execute(command.id);
  assert.equal(closed, 1);
});
