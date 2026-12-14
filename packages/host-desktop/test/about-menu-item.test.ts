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

test("macOS About falls back natively without the command and routes to the shared dialog when present", () => {
  const invoke = (id: string, revision: number): void => { invocations.push({ id, revision }); };
  const invocations: { readonly id: string; readonly revision: number }[] = [];
  assert.deepEqual(createMacAboutMenuItem([], 4, invoke), { role: "about" });

  const item = createMacAboutMenuItem([about], 7, invoke);
  assert.equal("id" in item ? item.id : null, "tkr:app:about");
  assert.equal("enabled" in item ? item.enabled : null, true);
  if ("click" in item) item.click();
  assert.deepEqual(invocations, [{ id: ABOUT_COMMAND_ID, revision: 7 }]);
});
