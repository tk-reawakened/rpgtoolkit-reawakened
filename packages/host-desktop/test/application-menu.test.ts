import assert from "node:assert/strict";
import test from "node:test";

import type { NativeMenuCommand, NativeMenuSnapshot } from "@tk-reawakened/platform-services";

import { createNativeMenuService, NATIVE_MENU_RECENT_REVISIONS } from "../src/native-menu-client.ts";
import {
  isNativeMenuPublication,
  isNativeMenuSnapshot,
  isTrustedNativeMenuSender,
  type NativeMenuBridge,
  type NativeMenuFrame,
  type NativeMenuInvocation,
} from "../src/native-menu-ipc.ts";

const command: NativeMenuCommand = {
  id: "file.save",
  category: "File",
  label: "Save",
  enabled: true,
  shortcut: "Ctrl+S",
  keys: null,
};

function snapshot(revision: number, commands: readonly NativeMenuCommand[] = [command]): NativeMenuSnapshot {
  return { revision, commands };
}

test("native menu snapshots reject malformed commands and duplicate ids", () => {
  assert.equal(isNativeMenuSnapshot(snapshot(1)), true);
  assert.equal(isNativeMenuSnapshot({ revision: 0, commands: [] }), false);
  assert.equal(isNativeMenuSnapshot({ revision: 1, commands: [command, command] }), false);
  assert.equal(isNativeMenuSnapshot({ revision: 1, commands: [{ ...command, category: "Filesystem" }] }), false);
  assert.equal(isNativeMenuSnapshot({ revision: 1, commands: [{ ...command, label: "Save\nNow" }] }), false);
  assert.equal(isNativeMenuSnapshot({ revision: 1, commands: [{ ...command, enabled: undefined }] }), false);
});

test("native menu publications are scoped to the current editor document generation", () => {
  assert.equal(isNativeMenuPublication({ generation: 3, snapshot: snapshot(1) }, 3), true);
  assert.equal(isNativeMenuPublication({ generation: 2, snapshot: snapshot(1) }, 3), false);
  assert.equal(isNativeMenuPublication({ generation: 3, snapshot: { revision: 0, commands: [] } }, 3), false);
});

test("native menu sender authorization accepts only the editor top frame", () => {
  const mainFrame: NativeMenuFrame = { url: "app://editor/index.html", parent: null };
  const sameOriginSubframe: NativeMenuFrame = { url: mainFrame.url, parent: mainFrame };
  const impostorMainFrame: NativeMenuFrame = { url: mainFrame.url, parent: null };

  assert.equal(isTrustedNativeMenuSender({ sender: { mainFrame }, senderFrame: mainFrame }, (url) => url === mainFrame.url), true);
  assert.equal(isTrustedNativeMenuSender({ sender: { mainFrame }, senderFrame: sameOriginSubframe }, (url) => url === mainFrame.url), false);
  assert.equal(isTrustedNativeMenuSender({ sender: { mainFrame }, senderFrame: impostorMainFrame }, (url) => url === mainFrame.url), false);
  assert.equal(isTrustedNativeMenuSender({ sender: { mainFrame }, senderFrame: mainFrame }, () => false), false);
  assert.equal(isTrustedNativeMenuSender({ sender: { mainFrame }, senderFrame: null }, (url) => url === mainFrame.url), false);
});

test("a host menu revision invokes its renderer command while it is recent and the menu is active", () => {
  const sent: NativeMenuSnapshot[] = [];
  const listeners = new Set<(invocation: NativeMenuInvocation) => void>();
  const bridge: NativeMenuBridge = {
    publish: (value) => sent.push(value),
    onCommand: (listener) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
  };
  const menu = createNativeMenuService(bridge);
  const invoked: { id: string; revision: number }[] = [];
  menu.onCommand((invocation) => invoked.push(invocation));
  const click = (revision: number): void => { for (const listener of listeners) listener({ id: command.id, revision }); };

  menu.publish(snapshot(1));
  const first = sent[0]!;
  menu.publish(snapshot(2, [{ ...command, enabled: false }]));
  const second = sent[1]!;
  // #5073: the host may still show revision 1 while revision 2 is crossing IPC. The renderer's own revision goes
  // with the click, so the page decides against exactly what it published then.
  click(first.revision);
  click(second.revision);
  click(first.revision + 1000);
  assert.deepEqual(invoked, [{ id: command.id, revision: 1 }, { id: command.id, revision: 2 }]);

  for (let revision = 3; revision < 3 + NATIVE_MENU_RECENT_REVISIONS; revision++) menu.publish(snapshot(revision));
  click(first.revision);
  assert.equal(invoked.length, 2, "a revision older than the recent window is refused");

  menu.deactivate();
  click(sent[sent.length - 2]!.revision);
  assert.equal(invoked.length, 2, "a retired menu invokes nothing");
});
test("staged menu ownership isolates cancellation and late retirement from the active menu", () => {
  const sent: NativeMenuSnapshot[] = [];
  const bridge: NativeMenuBridge = {
    publish: (value) => sent.push(value),
    onCommand: () => () => {},
  };
  const activeCommand = { ...command, label: "Active project save" };
  const stagedCommand = { ...command, label: "Staged project save" };
  const nextCommand = { ...command, label: "Next project save" };
  const active = createNativeMenuService(bridge);
  active.publish(snapshot(1, [activeCommand]));

  const cancelled = createNativeMenuService(bridge, false);
  cancelled.publish(snapshot(1, [stagedCommand]));
  cancelled.deactivate();
  cancelled.publish(snapshot(2, []));
  assert.deepEqual(sent[sent.length - 1]!.commands, [activeCommand], "cancelling a staged candidate leaves the active menu intact");

  const next = createNativeMenuService(bridge, false);
  next.publish(snapshot(1, [nextCommand]));
  active.deactivate();
  next.activate();
  active.publish(snapshot(2, []));
  assert.deepEqual(sent[sent.length - 1]!.commands, [nextCommand], "the retired workbench cannot erase its successor's menu");
});
