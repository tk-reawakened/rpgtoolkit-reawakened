import assert from "node:assert/strict";
import test from "node:test";

import { ABOUT_COMMAND_ID } from "@tk-reawakened/editor-ui";
import type { NativeMenuSnapshot } from "@tk-reawakened/platform-services";

type NativeMenuCommand = NativeMenuSnapshot["commands"][number];

import { createMacAboutMenuItem } from "../src/about-menu-item.ts";

const about: NativeMenuCommand = {
  id: ABOUT_COMMAND_ID,
  category: "Help",
  label: "About TK Reawakened",
  enabled: true,
  shortcut: null,
  keys: null,
};

test("macOS About routes to the shared dialog before and after a workbench menu is published", () => {
  const invoke = (id: string, revision: number): void => { invocations.push({ id, revision }); };
  const invocations: { readonly id: string; readonly revision: number }[] = [];

  const startup = createMacAboutMenuItem([], 0, invoke, true);
  assert.ok("click" in startup);
  assert.deepEqual({ id: startup.id, label: startup.label, enabled: startup.enabled }, {
    id: "tkr:app:about",
    label: "About TK Reawakened",
    enabled: true,
  });
  startup.click();

  const active = createMacAboutMenuItem([about], 7, invoke, true);
  assert.ok("click" in active);
  assert.equal(active.id, "tkr:app:about");
  assert.equal(active.label, about.label);
  assert.equal(active.enabled, true);
  active.click();
  assert.deepEqual(invocations, [
    { id: ABOUT_COMMAND_ID, revision: 0 },
    { id: ABOUT_COMMAND_ID, revision: 7 },
  ]);
});

test("macOS About restores the native role when no ready editor window can receive a command", () => {
  const native = createMacAboutMenuItem([about], 7, () => {}, false);
  assert.deepEqual(native, { id: "tkr:app:about", role: "about" });
});
