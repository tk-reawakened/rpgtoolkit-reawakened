import assert from "node:assert/strict";
import test from "node:test";

import { createCommandRegistry } from "@tk-reawakened/editor-model";
import { ABOUT_COMMAND_ID, ABOUT_LINK_COMMAND_IDS, ABOUT_LINKS } from "@tk-reawakened/editor-ui";

import { registerDesktopAboutCommand } from "../app/about-command.ts";

test("desktop Help commands register About and its external-link actions", () => {
  const commands = createCommandRegistry();
  let openedAbout = 0;
  const openedLinks: string[] = [];
  registerDesktopAboutCommand(commands, () => { openedAbout++; }, (url) => { openedLinks.push(url); });

  const about = commands.getCommand(ABOUT_COMMAND_ID);
  assert.equal(about?.category, "Help");
  assert.equal(about?.label, "About TK Reawakened");
  commands.execute(ABOUT_COMMAND_ID);
  assert.equal(openedAbout, 1);

  const links = [
    [ABOUT_LINK_COMMAND_IDS.license, ABOUT_LINKS.license],
    [ABOUT_LINK_COMMAND_IDS.notices, ABOUT_LINKS.notices],
    [ABOUT_LINK_COMMAND_IDS.codicons, ABOUT_LINKS.codicons],
    [ABOUT_LINK_COMMAND_IDS.creativeCommons, ABOUT_LINKS.creativeCommons],
  ] as const;
  for (const [id] of links) {
    const command = commands.getCommand(id);
    assert.equal(command?.category, "Help");
    assert.ok(command?.description?.trim());
    assert.equal(commands.execute(id), true);
  }
  assert.deepEqual(openedLinks, links.map(([, url]) => url));
});
test("the project license Help action does not shadow Open Project Folder in the palette", () => {
  const commands = createCommandRegistry();
  registerDesktopAboutCommand(commands, () => {}, () => {});
  commands.register({
    id: "file.openProject",
    category: "File",
    label: "Open Project Folder…",
    run: () => {},
  });

  const matches = commands.filter("Open Project");
  assert.deepEqual(matches.map(({ id }) => id), ["file.openProject"]);
});
