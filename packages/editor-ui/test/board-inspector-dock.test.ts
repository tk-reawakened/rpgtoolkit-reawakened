import { after, before, test } from "node:test";
import { equal, ok } from "node:assert/strict";
import { GlobalRegistrator } from "@happy-dom/global-registrator";
import type * as DockModule from "../dist/board-inspector-dock.js";

let mountBoardInspectorDock: typeof DockModule.mountBoardInspectorDock;
let act: (callback: () => void | Promise<void>) => Promise<void> | void;

before(async () => {
  GlobalRegistrator.register();
  ({ act } = await import("preact/test-utils"));
  // Preact must be initialized only after happy-dom installs the browser globals.
  ({ mountBoardInspectorDock } = await import("../dist/board-inspector-dock.js"));
});

after(() => GlobalRegistrator.unregister());

test("hiding the inspector returns focus to the active board command", async () => {
  const workbench = document.createElement("div");
  const active = document.createElement("div");
  active.className = "tkr-editor-slot";
  active.dataset.activeEditorPane = "true";
  const board = document.createElement("section");
  board.dataset.tkrEditor = "Board";
  const showInspector = document.createElement("button");
  showInspector.className = "tkr-board-open-inspector";
  showInspector.textContent = "Show Board Inspector";
  board.append(showInspector);
  active.append(board);
  const target = document.createElement("div");
  const dock = document.createElement("div");
  workbench.append(active, dock);
  document.body.append(workbench);
  const mounted = mountBoardInspectorDock(dock, { showHideButton: false });
  mounted.setTarget(target, true);
  mounted.reveal();
  equal(dock.querySelector("[data-command='board.hideInspector']"), null, "browser chrome owns the inspector toggle");
  await act(() => mounted.toggle());
  equal(document.activeElement, showInspector);
  mounted.reveal();
  mounted.setTarget(target, false);
  equal(dock.hidden, true, "the inspector leaves room when the board is no longer active");
  mounted.dispose();
  workbench.remove();
});

test("desktop dock exposes Hide Board Inspector and can reopen it", async () => {
  const workbench = document.createElement("div");
  const dock = document.createElement("div");
  workbench.append(dock);
  document.body.append(workbench);
  const mounted = mountBoardInspectorDock(dock);
  mounted.setTarget(document.createElement("div"), true);
  const hide = dock.querySelector<HTMLButtonElement>("[data-command='board.hideInspector']");
  ok(hide);
  await act(() => hide.click());
  equal(dock.hidden, true);
  await act(() => mounted.reveal());
  equal(dock.hidden, false);
  mounted.dispose();
  workbench.remove();
});
