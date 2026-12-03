// Declared editor commands (story 11.31, ADR 0038 amendment 2026-12-01): validation, binding to an editor's state, the
// disabled reason, the re-check at run time, and key bindings. All DOM-free.
import { deepEqual, equal, ok, throws } from "node:assert/strict";
import { test } from "node:test";
import { bindCommands, createCommandRegistry, defineCommands, isCommandSet, matchesKeys, parseKeys, type CommandDefinition, type WorkbenchCommand } from "../src/index.ts";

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
test("command registry batch indexing does linear id work and preserves ordered snapshot semantics", () => {
  const size = 2_000;
  let idReads = 0;
  const batch = Array.from({ length: size }, (_, at) => {
    const id = `region.${at}`;
    return Object.defineProperties({
      category: "Edit" as const,
      label: `Region ${at}`,
      run: () => {},
    }, {
      id: { enumerable: true, get: () => { idReads += 1; return id; } },
    }) as WorkbenchCommand;
  });
  const registry = createCommandRegistry();
  const unregister = registry.registerMany(batch);
  const batchIdReadLimit = size * 2;
  ok(idReads <= batchIdReadLimit, "batch ID reads stay linear rather than rescanning the growing registry");
  const snapshot = registry.getCommands();
  equal(snapshot, registry.getSnapshot(), "the snapshot aliases the current command list");
  equal(snapshot.length, size);
  const lookupStart = idReads;
  equal(registry.getCommand("region.1999"), batch[1999]);
  equal(registry.getCommand("missing"), undefined);
  ok(idReads - lookupStart <= 4, "individual lookups do not scan the registered command list");
  equal(registry.getCommands(), snapshot, "reads preserve snapshot identity");

  const replacement: WorkbenchCommand = {
    id: "region.10",
    category: "Edit",
    label: "Disabled replacement",
    disabled: true,
    run: () => {},
  };
  registry.registerMany([replacement, { ...replacement, label: "Final replacement", disabled: false }]);
  equal(registry.getCommands()[10], registry.getCommand("region.10"), "replacement keeps its original position");
  equal(registry.getCommand("region.10")?.label, "Final replacement", "later duplicate IDs replace earlier batch entries");
  equal(registry.getCommands()[0], batch[0], "unrelated commands retain order");
  equal(registry.execute("region.10"), true);
  equal(registry.execute("missing"), false);
  const unregisterReplacement = registry.register({ ...replacement, disabled: true });
  equal(registry.execute("region.10"), false, "disabled replacements cannot execute");
  unregisterReplacement();
  equal(registry.getCommand("region.10"), undefined, "unregister removes the command by its ID");
  unregister();
  equal(registry.getCommands().length, 0, "batch unregister removes its IDs after replacement");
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
