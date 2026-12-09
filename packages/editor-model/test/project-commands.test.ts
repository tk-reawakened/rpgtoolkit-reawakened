import { test } from "node:test";
import { deepEqual, equal, ok } from "node:assert/strict";
import { PROJECT_OPEN_COMMANDS, bindCommands, createCommandRegistry, type ProjectOpenCommandContext } from "../src/index.ts";

const context = (overrides: Partial<ProjectOpenCommandContext> = {}): ProjectOpenCommandContext => ({
  ready: true,
  canOpenFolder: true,
  canReopen: true,
  openFolder: () => {},
  newProject: () => {},
  reopenProject: () => {},
  ...overrides,
});

test("the welcome screen's project actions are declared commands with descriptions (ADR 0038)", () => {
  deepEqual(PROJECT_OPEN_COMMANDS.definitions.map((definition) => definition.id), ["file.openProject", "file.newProject", "file.reopenProject"]);
  for (const definition of PROJECT_OPEN_COMMANDS.definitions) {
    equal(definition.category, "File");
    ok(definition.description.trim().length > 40, `${definition.id} says what it does`);
  }
});

test("each welcome command runs its action and is disabled with the reason it cannot", () => {
  const calls: string[] = [];
  const registry = createCommandRegistry(bindCommands(PROJECT_OPEN_COMMANDS, () => context({
    openFolder: () => calls.push("open"),
    newProject: () => calls.push("new"),
    reopenProject: () => calls.push("reopen"),
  })));
  equal(registry.execute("file.openProject"), true);
  equal(registry.execute("file.newProject"), true);
  equal(registry.execute("file.reopenProject"), true);
  deepEqual(calls, ["open", "new", "reopen"]);

  const unavailable = createCommandRegistry(bindCommands(PROJECT_OPEN_COMMANDS, () => context({
    canOpenFolder: "This browser cannot open folders",
    canReopen: "No project has been opened here yet",
  })));
  equal(unavailable.execute("file.openProject"), false);
  equal(unavailable.getCommand("file.openProject")?.disabledReason, "This browser cannot open folders");
  equal(unavailable.getCommand("file.reopenProject")?.disabledReason, "No project has been opened here yet");
  equal(unavailable.execute("file.newProject"), true);

  const busy = createCommandRegistry(bindCommands(PROJECT_OPEN_COMMANDS, () => context({ ready: "Another project is still being opened", newProject: () => calls.push("new") })));
  equal(busy.getCommand("file.newProject")?.disabledReason, "Another project is still being opened");
  equal(busy.execute("file.newProject"), false);
  deepEqual(calls, ["open", "new", "reopen"]);
});

test("a command bound while ready does not run after the state stops allowing it", () => {
  let ready: true | string = true;
  let runs = 0;
  const registry = createCommandRegistry(bindCommands(PROJECT_OPEN_COMMANDS, () => context({ ready, newProject: () => { runs += 1; } })));
  ready = "Another project is still being opened";
  registry.execute("file.newProject");
  equal(runs, 0);
});
