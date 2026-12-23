// A side drawer collapsed to its icon rail (#5003). Rendered under the DOM shim.
import { after, afterEach, before, test } from "node:test";
import { deepEqual, equal, ok } from "node:assert/strict";
import { GlobalRegistrator } from "@happy-dom/global-registrator";
import { createLayoutModel, DEFAULT_WORKBENCH_PANELS } from "@tk-reawakened/editor-model";

let act: (callback: () => void) => Promise<void> | void;
let createElement: typeof import("preact").createElement;
let render: typeof import("preact").render;
let PanelResizeHandle: typeof import("../dist/workbench.js").PanelResizeHandle;
let Workbench: typeof import("../dist/workbench.js").Workbench;
before(async () => {
  GlobalRegistrator.register();
  ({ act } = await import("preact/test-utils"));
  ({ createElement, render } = await import("preact"));
  ({ PanelResizeHandle, Workbench } = await import("../dist/workbench.js"));
});
after(() => GlobalRegistrator.unregister());

let root: HTMLElement;
afterEach(() => { render(null, root); root.remove(); });

function show(showPanelTogglesInHeader: boolean, ids: readonly string[]): void {
  root = document.createElement("div");
  document.body.append(root);
  const layout = createLayoutModel(DEFAULT_WORKBENCH_PANELS.filter((panel) => ids.includes(panel.id)));
  const panels = Object.fromEntries(ids.map((id) => [id, id]));
  act(() => render(createElement(Workbench, { layout, panels, tabs: null, showPanelTogglesInHeader, children: "Editor" }), root));
}
const button = (name: string): HTMLButtonElement => {
  const found = [...root.querySelectorAll<HTMLButtonElement>("button")].find((each) => (each.getAttribute("aria-label") ?? each.textContent) === name);
  ok(found !== undefined, `${name} is drawn`);
  return found;
};

test("collapsing and expanding a drawer from its own button keeps the keyboard focus on it (#5003)", () => {
  show(false, ["game", "files", "tests"]);
  const collapse = button("Collapse left sidebar");
  collapse.focus();
  // A browser drops focus from an element that is moved, which the DOM shim does not, so check that it is never moved.
  let moved = false;
  const parent = collapse.closest(".tkr-dock-header")!;
  const insert = parent.insertBefore.bind(parent);
  parent.insertBefore = (node, before) => { if (node.contains(collapse)) moved = true; return insert(node, before); };
  act(() => collapse.click());
  equal(moved, false);
  ok(root.querySelector(".tkr-dock-rail") !== null);
  equal(document.activeElement?.getAttribute("aria-label"), "Expand left sidebar");
  act(() => (document.activeElement as HTMLButtonElement).click());
  ok(root.querySelector(".tkr-dock-rail") === null);
  equal(document.activeElement?.getAttribute("aria-label"), "Collapse left sidebar");
});

test("a side that holds one tabbed group still collapses to a rail (#5003)", () => {
  show(true, ["game", "files"]);
  act(() => button("Collapse left sidebar").click());
  equal([...root.querySelectorAll(".tkr-dock-rail button svg")].length, 2);
  // Its buttons are reached with Tab and it can lie flat, so it is not a toolbar, which would promise arrow keys (#5316).
  const rail = root.querySelector(".tkr-dock-rail")!;
  deepEqual([rail.getAttribute("role"), rail.getAttribute("aria-label"), rail.hasAttribute("aria-orientation")], ["group", "Collapsed left sidebar", false]);
});

test("hiding an inspector from its divider gives the keyboard to the active editor where no toggle is drawn (#5291)", async () => {
  root = document.createElement("div");
  root.className = "tkr-workbench";
  document.body.append(root);
  const panel = createLayoutModel(DEFAULT_WORKBENCH_PANELS).getPanels().find((each) => each.side === "right")!;
  const layout = createLayoutModel(DEFAULT_WORKBENCH_PANELS);
  const draw = (shown: boolean): void => {
    act(() => render(createElement("div", null,
      createElement("div", { class: "tkr-editor-slot", tabIndex: -1 }),
      createElement("div", { class: "tkr-editor-slot tkr-editor-slot-split", tabIndex: -1, "data-active-editor-pane": "true" }),
      shown ? createElement(PanelResizeHandle, { layout, panel, controls: "inspector", title: "Inspector", onHide: () => draw(false) }) : null), root));
  };
  draw(true);
  const handle = root.querySelector<HTMLElement>("[role=separator]")!;
  handle.focus();
  act(() => { handle.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true })); });
  ok(root.querySelector("[role=separator]") === null);
  ok(document.activeElement === root.querySelector(".tkr-editor-slot-split"), "the active pane has the keyboard");
});
