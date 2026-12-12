import assert from "node:assert/strict";
import test from "node:test";

import { createCommandRegistry, type WorkbenchCommand } from "@tk-reawakened/editor-model";

import { resolvePublishedNativeMenuCommand } from "../src/native-menu-actions.ts";

test("a native menu invocation cannot retarget a command after focus changes", () => {
  const registry = createCommandRegistry();
  const calls: string[] = [];
  const first: WorkbenchCommand = {
    id: "file.save",
    category: "File",
    label: "Save for first document",
    run: () => { calls.push("first"); },
  };
  registry.register(first);
  const published = registry.getCommand(first.id)!;
  const publishedCommands = new Map([[first.id, published]]);
  registry.register({ ...first, label: "Save for second document", run: () => { calls.push("second"); } });

  const stale = resolvePublishedNativeMenuCommand(first.id, 1, 1, publishedCommands, registry);
  if (stale !== null) registry.execute(stale.id);
  assert.equal(stale, null);
  assert.deepEqual(calls, []);

  const current = registry.getCommand(first.id)!;
  const currentInvocation = resolvePublishedNativeMenuCommand(first.id, 2, 2, new Map([[first.id, current]]), registry);
  assert.equal(currentInvocation, current);
  registry.execute(first.id);
  assert.deepEqual(calls, ["second"]);
});
