import assert from "node:assert/strict";
import { test } from "node:test";

import { runDeferredDesktopStartup } from "../deferred-startup.mjs";
import { desktopStartupFailure, STARTUP_SNAPSHOT_EXPRESSION } from "../startup-diagnostics.mjs";

const target = {
  id: "selected-page",
  type: "page",
  url: "app://player/player.html?secret=expected",
  title: "Player",
  webSocketDebuggerUrl: "ws://private-debugger",
};

test("rejected deferred navigation preserves command error and one failed snapshot", async () => {
  const launchPid = 71;
  const webContentsId = 19;
  let ownerCalls = 0;
  let pageNavigationCalls = 0;
  let snapshotCalls = 0;
  const debuggerTransport = {
    async send(method) {
      assert.equal(method, "Runtime.evaluate");
      ownerCalls += 1;
      return { result: { value: {
        pid: launchPid,
        userDataDirectory: "/private/profile",
        windows: [{ webContentsId, visible: false }],
      } } };
    },
  };
  const pageTransport = {
    async send(method) {
      if (method === "Page.navigate") {
        pageNavigationCalls += 1;
        throw new Error("Page.navigate transport rejected");
      }
      throw new Error(`unexpected page command ${method}`);
    },
  };
  const evaluatePage = async (expression) => {
    if (expression === STARTUP_SNAPSHOT_EXPRESSION) {
      snapshotCalls += 1;
      throw new Error("snapshot evaluation rejected");
    }
    return {
      href: "about:blank",
      readyState: "complete",
      bootstrap: { processId: launchPid, webContentsId },
    };
  };
  const startupFailure = (reason, originalError) => desktopStartupFailure({
    reason,
    originalError,
    target,
    expectedUrl: target.url,
    evaluatePage,
  });

  await assert.rejects(runDeferredDesktopStartup({
    debuggerTransport,
    pageTransport,
    launchPid,
    userDataDirectory: "/private/profile",
    expectedUrl: target.url,
    audio: {},
    evaluatePage,
    sleep: async () => {},
    installObserver: async () => "proof-token",
    bindDocument: async () => { throw new Error("binding must not run"); },
    startupFailure,
  }), (error) => {
    assert.equal(error.name, "DesktopStartupError");
    assert.match(error.message, /Page\.navigate transport rejected/);
    assert.match(error.message, /snapshot evaluation rejected/);
    assert.match(error.message, /"id":"selected-page"/);
    assert.equal((error.message.match(/snapshot evaluation rejected/g) ?? []).length, 1);
    return true;
  });
  assert.equal(ownerCalls, 1);
  assert.equal(pageNavigationCalls, 1);
  assert.equal(snapshotCalls, 1);
});
