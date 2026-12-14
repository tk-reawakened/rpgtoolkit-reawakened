import assert from "node:assert/strict";
import test from "node:test";

import { createCommandRegistry } from "@tk-reawakened/editor-model";
import { ABOUT_COMMAND_ID } from "@tk-reawakened/editor-ui";

import { registerDesktopAboutCommand } from "../app/about-command.ts";

test("the desktop Help > About command invokes the host opener", () => {
  const commands = createCommandRegistry();
  let opened = 0;
  registerDesktopAboutCommand(commands, () => { opened++; });

  const about = commands.getCommand(ABOUT_COMMAND_ID);
  assert.equal(about?.category, "Help");
  assert.equal(about?.label, "About TK Reawakened");
  commands.execute(ABOUT_COMMAND_ID);
  assert.equal(opened, 1);
});
