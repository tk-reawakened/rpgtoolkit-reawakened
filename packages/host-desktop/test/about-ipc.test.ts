import assert from "node:assert/strict";
import test from "node:test";

import { ABOUT_LINKS } from "@tk-reawakened/editor-ui";

import { createAboutIpcHandlers } from "../src/about-ipc.ts";
import { EDITOR_DOCUMENT_URL, isTrustedEditorIpcSender } from "../src/security.ts";

interface TestIpcEvent {
  readonly frame: { readonly url: string; readonly parent: unknown } | null;
  readonly senderWindow: object | null;
  readonly senderWindowDestroyed: boolean;
}

test("About IPC rejects a spoofed editor URL from another window before calling the shell", async () => {
  const mainWindow = {};
  const spoofedWindow = {};
  const event: TestIpcEvent = {
    frame: { url: EDITOR_DOCUMENT_URL, parent: null },
    senderWindow: spoofedWindow,
    senderWindowDestroyed: false,
  };
  const isTrusted = (candidate: TestIpcEvent): boolean => isTrustedEditorIpcSender(
    candidate.frame,
    candidate.senderWindow,
    mainWindow,
    candidate.senderWindowDestroyed,
  );
  assert.equal(isTrustedEditorIpcSender(event.frame, mainWindow, mainWindow, false), true);

  const shellCalls: string[] = [];
  const handlers = createAboutIpcHandlers({
    isTrusted,
    getVersion: () => "test-version",
    openExternal: async (url) => { shellCalls.push(url); },
  });

  const opened = await handlers.openLink(event, ABOUT_LINKS.license);
  assert.deepEqual(shellCalls, []);
  assert.equal(opened.ok, false);
  if (opened.ok) assert.fail("spoofed sender opened an About link");
  assert.equal(opened.error.code, "permission-denied");

  const version = handlers.version(event);
  assert.equal(version.ok, false);
  if (version.ok) assert.fail("spoofed sender received the desktop version");
  assert.equal(version.error.code, "permission-denied");
  assert.equal(isTrusted(event), false);
});

test("help IPC opens a spec URL only for a trusted editor sender", async () => {
  const trusted = "https://github.com/tk-reawakened/rpgtoolkit-reawakened/blob/main/docs/spec/engine/events.md#E-12";
  const calls: string[] = [];
  const handlers = createAboutIpcHandlers({
    isTrusted: (event: string) => event === "editor",
    getVersion: () => "test-version",
    openExternal: async (url) => { calls.push(url); },
  });
  assert.equal((await handlers.openHelpLink("editor", trusted)).ok, true);
  assert.equal((await handlers.openHelpLink("other", trusted)).ok, false);
  assert.equal((await handlers.openHelpLink("editor", "https://github.com/tk-reawakened/rpgtoolkit-reawakened")).ok, false);
  assert.equal((await handlers.openLink("editor", trusted)).ok, false);
  assert.equal((await handlers.openHelpLink("editor", ABOUT_LINKS.license)).ok, false);
  assert.deepEqual(calls, [trusted]);
});

test("help IPC keeps fixed About destinations and rejects unapproved destinations", async () => {
  const calls: string[] = [];
  const handlers = createAboutIpcHandlers({
    isTrusted: () => true,
    getVersion: () => "test-version",
    openExternal: async (url) => { calls.push(url); },
  });
  assert.equal((await handlers.openLink("editor", ABOUT_LINKS.license)).ok, true);
  assert.equal((await handlers.openLink("editor", "https://github.com/tk-reawakened/rpgtoolkit-reawakened/blob/main/docs/spec/engine/events.md")).ok, false);
  assert.deepEqual(calls, [ABOUT_LINKS.license]);
});
