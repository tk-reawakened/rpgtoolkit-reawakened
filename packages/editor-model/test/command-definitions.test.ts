// Declared editor commands (story 11.31, ADR 0038 amendment 2026-12-01): validation, binding to an editor's state, the
// disabled reason, the re-check at run time, and key bindings. All DOM-free.
import { deepEqual, equal, throws } from "node:assert/strict";
import { test } from "node:test";
import { bindCommands, createCommandRegistry, defineCommands, isCommandSet, matchesKeys, parseKeys, type CommandDefinition } from "../src/index.ts";

interface Counter { value: number; readonly runs: number[] }

const increment: CommandDefinition<Counter> = {
  id: "counter.increment",
  label: "Increment",
  description: "Adds one to the counter. The value changes immediately.",
  category: "Edit",
  keys: "Ctrl+Shift+I",
  icon: "plus",
  enabled: (counter) => counter.value < 2 || "The counter is full",
  run: (counter) => { counter.value += 1; counter.runs.push(counter.value); },
};

test("defineCommands accepts a valid set and refuses malformed definitions when the module loads", () => {
  const set = defineCommands([increment]);
  equal(isCommandSet(set), true);
  equal(isCommandSet({ definitions: [] }), false);
  equal(set.definitions.length, 1);
  throws(() => defineCommands([{ ...increment, id: "Counter" }]), /area\.action/);
  throws(() => defineCommands([{ ...increment, id: "counter.Increment" }]), /area\.action/);
  throws(() => defineCommands([increment, increment]), /defined twice/);
  throws(() => defineCommands([{ ...increment, description: " " }]), /no description/);
  throws(() => defineCommands([{ ...increment, label: "" }]), /no label/);
  throws(() => defineCommands([{ ...increment, category: "Nope" as never }]), /unknown category/);
  throws(() => defineCommands([{ ...increment, keys: "Hyper+I" }]), /unknown modifier/);
});

test("bound commands carry the disabled reason and re-check it when they run", () => {
  const counter: Counter = { value: 0, runs: [] };
  const set = defineCommands([increment]);
  const [ready] = bindCommands(set, () => counter);
  equal(ready!.disabled, undefined);
  equal(ready!.shortcut, "Ctrl+Shift+I");
  equal(ready!.keys, "Ctrl+Shift+I");
  equal(ready!.icon, "plus");
  equal(ready!.description, increment.description);

  const registry = createCommandRegistry();
  registry.registerMany(bindCommands(set, () => counter));
  equal(registry.execute("counter.increment"), true);
  equal(registry.execute("counter.increment"), true);
  deepEqual(counter.runs, [1, 2]);

  // `ready` was bound while enabled. Run now, it re-checks and refuses, because the state no longer allows it.
  void ready!.run();
  deepEqual(counter.runs, [1, 2]);

  const [full] = bindCommands(set, () => counter);
  equal(full!.disabled, true);
  equal(full!.disabledReason, "The counter is full");
  registry.registerMany([full!]);
  equal(registry.execute("counter.increment"), false);
});

test("key bindings parse once and match presses, with Ctrl also meaning Cmd", () => {
  deepEqual(parseKeys("Ctrl+Shift+R"), { key: "R", ctrl: true, shift: true, alt: false });
  deepEqual(parseKeys("Delete"), { key: "Delete", ctrl: false, shift: false, alt: false });
  throws(() => parseKeys("Ctrl+"), /no key/);
  throws(() => parseKeys("Ctrl+Ctrl+R"), /repeats/);
  const press = (key: string, extra: Partial<{ ctrlKey: boolean; metaKey: boolean; shiftKey: boolean; altKey: boolean }> = {}) =>
    ({ key, ctrlKey: false, metaKey: false, shiftKey: false, altKey: false, ...extra });
  equal(matchesKeys("Ctrl+Shift+R", press("r", { ctrlKey: true, shiftKey: true })), true);
  equal(matchesKeys("Ctrl+Shift+R", press("R", { metaKey: true, shiftKey: true })), true);
  equal(matchesKeys("Ctrl+Shift+R", press("r", { ctrlKey: true })), false, "Shift is part of the binding");
  equal(matchesKeys("D", press("d")), true);
  equal(matchesKeys("D", press("d", { ctrlKey: true })), false, "an unmodified binding ignores a chord");
  equal(matchesKeys("Delete", press("Delete")), true);
  equal(matchesKeys("Delete", press("delete")), false, "named keys compare exactly");
});
