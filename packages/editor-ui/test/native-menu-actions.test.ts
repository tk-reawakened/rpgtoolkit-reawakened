import assert from "node:assert/strict";
import test from "node:test";

import { createCommandRegistry, type WorkbenchCommand } from "@tk-reawakened/editor-model";

import { createPublishedNativeMenus, resolvePublishedNativeMenuCommand } from "../src/native-menu-actions.ts";

const commandsOf = (registry: ReturnType<typeof createCommandRegistry>): ReadonlyMap<string, WorkbenchCommand> =>
  new Map(registry.getCommands().map((command) => [command.id, command]));

test("a native menu invocation cannot retarget a command after focus changes", () => {
  const registry = createCommandRegistry();
  const published = createPublishedNativeMenus();
  const calls: string[] = [];
  const first: WorkbenchCommand = {
    id: "file.save",
    category: "File",
    label: "Save for first document",
    run: () => { calls.push("first"); },
  };
  registry.register(first);
  published.record(1, commandsOf(registry));
  registry.register({ ...first, label: "Save for second document", run: () => { calls.push("second"); } });
  published.record(2, commandsOf(registry));

  const stale = resolvePublishedNativeMenuCommand(first.id, 1, published, registry);
  if (stale !== null) registry.execute(stale.id);
  assert.equal(stale, null);
  assert.deepEqual(calls, []);

  const current = registry.getCommand(first.id)!;
  assert.equal(resolvePublishedNativeMenuCommand(first.id, 2, published, registry), current);
  registry.execute(first.id);
  assert.deepEqual(calls, ["second"]);
});

// #5073: the host menu still shows revision 1 while the page has published revision 2 for an unrelated change.
test("a native menu click from a recent publication runs when its command was not rebound", () => {
  const registry = createCommandRegistry();
  const published = createPublishedNativeMenus(2);
  const save: WorkbenchCommand = { id: "file.save", category: "File", label: "Save Active Document", run: () => {} };
  const other: WorkbenchCommand = { id: "settings.save", category: "File", label: "Game settings: Save", disabled: true, run: () => {} };
  registry.registerMany([save, other]);
  published.record(1, commandsOf(registry));
  registry.register({ ...other, disabled: false });
  published.record(2, commandsOf(registry));

  assert.equal(resolvePublishedNativeMenuCommand(save.id, 1, published, registry), save);
  assert.equal(resolvePublishedNativeMenuCommand(other.id, 1, published, registry), null, "a rebound command still refuses");

  registry.register({ ...save, disabled: true });
  published.record(3, commandsOf(registry));
  assert.equal(resolvePublishedNativeMenuCommand(save.id, 3, published, registry), null, "a disabled command never runs");
  assert.equal(published.get(1), undefined, "only the most recent publications are kept");
  assert.equal(resolvePublishedNativeMenuCommand(save.id, 1, published, registry), null);
});
