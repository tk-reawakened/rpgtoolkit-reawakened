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

test("hiding the inspector returns focus to the active non-board editor pane", async () => {
  const workbench = document.createElement("div");
  const inactive = document.createElement("div");
  inactive.className = "tkr-editor-slot";
  inactive.innerHTML = '<section data-tkr-editor="Inactive"><button>Inactive</button></section>';
  const active = document.createElement("div");
  active.className = "tkr-editor-slot";
  active.dataset.activeEditorPane = "true";
  active.innerHTML = '<div hidden><section data-tkr-editor="Board"><button class="tkr-board-open-inspector">Hidden Board</button></section></div>';
  const editor = document.createElement("section");
  editor.dataset.tkrEditor = "Script";
  const editorControl = document.createElement("input");
  editor.append(editorControl);
  active.append(editor);
  const dock = document.createElement("div");
  workbench.append(inactive, active, dock);
  document.body.append(workbench);
  const mounted = mountBoardInspectorDock(dock);
  mounted.setTarget(null, true); // A board remains visible in a different pane.
  mounted.reveal();
  equal(dock.querySelector("[data-command='board.hideInspector']"), null, "the dock has no competing Hide control");
  await act(() => mounted.toggle());
  equal(document.activeElement, editorControl);
  mounted.reveal();
  mounted.setTarget(null, false);
  equal(dock.hidden, true, "without a board on screen the shelf leaves room for the active editor");
  mounted.dispose();
  workbench.remove();
});
