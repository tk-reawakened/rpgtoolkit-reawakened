// The editor command toolkit (story 11.31, ADR 0038 amendment 2026-12-01): controls drawn from declared commands, the
// disabled reason, key dispatch, menus, and the workbench bridge for a focused scope. Rendered under the DOM shim.
import { after, afterEach, before, test } from "node:test";
import { equal, ok, throws } from "node:assert/strict";
import { GlobalRegistrator } from "@happy-dom/global-registrator";
import { bindCommands, createCommandRegistry, createLayoutModel, defineCommands, type CommandRegistry } from "@tk-reawakened/editor-model";
import type { WorkbenchCommandBar as WorkbenchCommandBarType } from "../dist/command-palette.js";

type Toolkit = typeof import("../dist/command-scope.js");
type Adapter = typeof import("../dist/editor-commands.js");
let act: (callback: () => void | Promise<void>) => Promise<void> | void;
let h: typeof import("preact").h;
let render: typeof import("preact").render;
let useState: typeof import("preact/hooks").useState;
let toolkit: Toolkit;
let connectEditorCommands: Adapter["connectEditorCommands"];
let WorkbenchCommandBar: typeof WorkbenchCommandBarType;

before(async () => {
  GlobalRegistrator.register();
  ({ act } = await import("preact/test-utils"));
  ({ h, render } = await import("preact"));
  ({ useState } = await import("preact/hooks"));
  toolkit = await import("../dist/command-scope.js");
  ({ connectEditorCommands } = await import("../dist/editor-commands.js"));
  // Register the DOM globals before loading editor UI modules, which bind browser APIs at import time.
  ({ WorkbenchCommandBar } = await import("../dist/command-palette.js"));
});
after(() => GlobalRegistrator.unregister());

let host: HTMLElement;
let dispose = (): void => {};
afterEach(() => { dispose(); dispose = () => {}; render(null, host); document.body.replaceChildren(); });

interface Shelf { readonly items: number; readonly add: () => void; readonly clear: () => void }

const shelfCommands = defineCommands<Shelf>([
  {
    id: "shelf.add",
    label: "Add item",
    description: "Puts one more item on the shelf. The count goes up by one at once.",
    category: "Edit",
    keys: "Ctrl+Shift+A",
    icon: "plus",
    enabled: (shelf) => shelf.items < 2 || "The shelf is full",
    run: (shelf) => shelf.add(),
  },
  {
    id: "shelf.clear",
    label: "Clear shelf",
    description: "Removes every item from the shelf at once.",
    category: "Edit",
    enabled: (shelf) => shelf.items > 0 || "The shelf is already empty",
    run: (shelf) => shelf.clear(),
  },
]);

let exposed: CommandRegistry | null = null;
function ShelfView({ menu = false }: { readonly menu?: boolean }) {
  const [items, setItems] = useState(0);
  const [open, setOpen] = useState(menu);
  const commands = toolkit.useEditorCommands(shelfCommands, { items, add: () => setItems((n) => n + 1), clear: () => setItems(0) });
  exposed = commands;
  return h(toolkit.CommandScope, { commands, as: "section", "aria-label": "Shelf", class: "shelf" },
    h("p", { class: "count" }, String(items)),
    h(toolkit.CommandButton, { command: "shelf.add" }),
    h(toolkit.CommandButton, { command: "shelf.add", display: "icon" }),
    h(toolkit.CommandButton, { command: "shelf.clear" }, "Empty it"),
    h("input", { type: "text", "aria-label": "Note" }),
    open ? h(toolkit.CommandMenu, { commands: ["shelf.add", "shelf.clear"], label: "Shelf actions", onClose: () => setOpen(false) }) : null);
}

async function mountShelf(menu = false): Promise<HTMLElement> {
  host = document.createElement("div");
  document.body.append(host);
  await act(() => { render(h(ShelfView, { menu }), host); });
  return host.querySelector<HTMLElement>("section.shelf")!;
}
const unavailableCommands = defineCommands<{ readonly run: () => void }>([
  {
    id: "game.openSettings",
    label: "Game settings",
    description: "Open the editable settings for the active game.",
    category: "View",
    enabled: () => "Open a game to edit its settings",
    run: (context) => context.run(),
  },
]);
function UnavailableView() {
  const commands = toolkit.useEditorCommands(unavailableCommands, { run: () => {} });
  return h(toolkit.CommandScope, { commands, as: "section" },
    h(toolkit.CommandButton, { command: "game.openSettings", class: "tkr-game-settings", focusableWhenDisabled: true }),
    h(toolkit.CommandMenuItem, { command: "game.openSettings" }));
}
async function mountUnavailable(): Promise<HTMLElement> {
  host = document.createElement("div");
  document.body.append(host);
  await act(() => { render(h(UnavailableView, {}), host); });
  return host.querySelector<HTMLElement>("section")!;
}
const count = (root: HTMLElement): string => root.querySelector(".count")!.textContent ?? "";
const buttons = (root: HTMLElement, id: string): HTMLButtonElement[] => Array.from(root.querySelectorAll<HTMLButtonElement>(`[data-command="${id}"]`));

test("controls drawn from a command take its label, icon, shortcut and native disabled state", async () => {
  const shelf = await mountShelf();
  ok(shelf.hasAttribute("data-tkr-command-scope"), "the view's own root is the scope; no wrapper element");
  const [text, icon] = buttons(shelf, "shelf.add");
  equal(text!.textContent, "Add item");
  equal(text!.getAttribute("aria-keyshortcuts"), "Control+Shift+A");
  equal(icon!.getAttribute("aria-label"), "Add item", "an icon button is named by the command's label");
  equal(icon!.getAttribute("aria-keyshortcuts"), "Control+Shift+A");
  ok(icon!.querySelector("svg") !== null);
  const [clear] = buttons(shelf, "shelf.clear");
  equal(clear!.textContent, "Empty it", "a view may word the button for its place");
  equal(clear!.disabled, true, "reasoned commands retain native disabled semantics by default");
  equal(clear!.getAttribute("aria-disabled"), null);
  equal(clear!.title, "The shelf is already empty", "a disabled control says why");

  await act(() => { text!.click(); });
  equal(count(shelf), "1");
  equal(buttons(shelf, "shelf.clear")[0]!.disabled, false, "enabled state follows the editor's state");
  await act(() => { icon!.click(); });
  equal(count(shelf), "2");
  equal(buttons(shelf, "shelf.add")[0]!.disabled, true);
  equal(buttons(shelf, "shelf.add")[0]!.getAttribute("aria-disabled"), null);
  equal(buttons(shelf, "shelf.add")[0]!.title, "The shelf is full");
  equal(exposed!.execute("shelf.add"), false, "the registry refuses a disabled command too");
  equal(count(shelf), "2");
});

test("disabled commands keep their reason available to keyboard and assistive technology", async () => {
  const root = await mountUnavailable();
  const controls = Array.from(root.querySelectorAll<HTMLButtonElement>('[data-command="game.openSettings"]'));
  equal(controls.length, 2);
  for (const control of controls) {
    equal(control.disabled, false, "a reasoned disabled command remains focusable");
    equal(control.getAttribute("aria-disabled"), "true");
    const reasonId = control.getAttribute("aria-describedby");
    ok(reasonId !== null);
    equal(root.querySelector(`#${reasonId}`)?.textContent, "Open a game to edit its settings");
    control.focus();
    equal(document.activeElement, control);
  }
});

test("a scope dispatches its key bindings, except where a text field owns the key", async () => {
  const shelf = await mountShelf();
  const press = async (target: Element, init: KeyboardEventInit): Promise<KeyboardEvent> => {
    const event = new KeyboardEvent("keydown", { bubbles: true, cancelable: true, ...init });
    await act(() => { target.dispatchEvent(event); });
    return event;
  };
  const button = buttons(shelf, "shelf.add")[0]!;
  const handled = await press(button, { key: "a", ctrlKey: true, shiftKey: true });
  equal(count(shelf), "1");
  equal(handled.defaultPrevented, true);
  await press(button, { key: "a", metaKey: true, shiftKey: true });
  equal(count(shelf), "2", "Ctrl also means Cmd");
  await act(() => { exposed!.execute("shelf.clear"); });
  const typed = await press(shelf.querySelector("input")!, { key: "a", ctrlKey: true, shiftKey: true });
  equal(count(shelf), "0", "a text field keeps its keys");
  equal(typed.defaultPrevented, false);
  await press(button, { key: "a", ctrlKey: true });
  equal(count(shelf), "0", "a different chord does nothing");
});

test("a command menu lists commands, moves with arrows, runs one and closes, and Escape closes it", async () => {
  const shelf = await mountShelf(true);
  const menu = shelf.querySelector<HTMLElement>("[role=menu]")!;
  equal(menu.getAttribute("aria-label"), "Shelf actions");
  const items = Array.from(menu.querySelectorAll<HTMLButtonElement>("[role=menuitem]"));
  equal(items.length, 2);
  equal(items[1]!.disabled, false, "the disabled item remains keyboard-focusable to expose its reason");
  equal(items[1]!.getAttribute("aria-disabled"), "true");
  ok(items[1]!.getAttribute("aria-describedby") !== null);
  ok(items[0]!.querySelector("kbd")?.textContent === "Ctrl+Shift+A");
  await act(() => { items[0]!.click(); });
  equal(count(shelf), "1");
  equal(shelf.querySelector("[role=menu]"), null, "running an item closes the menu");

  render(null, host);
  const reopened = await mountShelf(true);
  const again = reopened.querySelector<HTMLElement>("[role=menu]")!;
  await act(() => { again.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true })); });
  equal(reopened.querySelector("[role=menu]"), null);
});

test("a menu has the keyboard as soon as it is in the page, before anything is drawn (#5371)", () => {
  host = document.createElement("div");
  document.body.append(host);
  // No `act`: it would also run the effects that a browser runs only after the paint.
  render(h(ShelfView, { menu: true }), host);
  ok(document.activeElement === host.querySelector("[role=menuitem]"), "the first item has the keyboard");
});

test("Escape closes an open menu from its toggle, so a fast Escape cannot leave it open", async () => {
  host = document.createElement("div");
  document.body.append(host);
  const registry = createCommandRegistry(bindCommands(shelfCommands, () => ({ items: 0, add: () => {}, clear: () => {} })));
  await act(() => {
    render(h(toolkit.CommandProvider, { commands: registry },
      h(toolkit.CommandMenuButton, { commands: ["shelf.add", "shelf.clear"], label: "Shelf actions" }, "Shelf actions")), host);
  });
  const toggle = host.querySelector<HTMLButtonElement>("button[aria-haspopup=menu]")!;
  await act(() => { toggle.click(); });
  equal(toggle.getAttribute("aria-expanded"), "true");
  await act(() => { toggle.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true })); });
  equal(toggle.getAttribute("aria-expanded"), "false", "Escape on the toggle closes the menu");
  equal(host.querySelector("[role=menu]"), null);
  await act(() => { toggle.click(); });
  equal(toggle.getAttribute("aria-expanded"), "true", "the next click opens it again");
});

test("a control naming an undefined command fails loudly", () => {
  const registry = createCommandRegistry();
  host = document.createElement("div");
  document.body.append(host);
  throws(() => render(h(toolkit.CommandScope, { commands: registry }, h(toolkit.CommandButton, { command: "shelf.missing" })), host), /not defined in this scope/);
  render(null, host);
  throws(() => render(h(toolkit.CommandButton, { command: "shelf.add" }), host), /not inside a CommandScope/);
});

test("the workbench's platform Save shortcut executes exactly one registered command", async () => {
  host = document.createElement("div");
  document.body.append(host);
  let saves = 0;
  const registry = createCommandRegistry([{
    id: "file.save",
    category: "File",
    label: "Save active document",
    run: () => { saves++; },
  }]);
  const fs = { list: async () => ({ ok: true as const, value: [] }) };
  await act(() => {
    render(h(WorkbenchCommandBar, {
      layout: createLayoutModel([]),
      fs,
      projectLayout: { projectFolder: "" },
      onOpenPath: () => {},
      commands: registry,
    }), host);
  });
  const event = new KeyboardEvent("keydown", {
    key: "s",
    bubbles: true,
    cancelable: true,
    ...(process.platform === "darwin" ? { metaKey: true } : { ctrlKey: true }),
  });
  await act(() => { window.dispatchEvent(event); });
  equal(event.defaultPrevented, true, "the platform Save chord is consumed by the workbench");
  equal(saves, 1, "one real shortcut dispatches one registered Save");
});

test("the workbench lists a focused scope's declared commands once, follows focus, and refuses a stale command", async () => {
  const workbench = document.createElement("div");
  workbench.innerHTML = '<div class="tkr-editor-slot"><div data-tkr-editor="Board"><button>Paint</button></div></div><button id="palette">Palette</button>';
  document.body.append(workbench);
  const shelf = await mountShelf();
  workbench.append(host);
  const registry = createCommandRegistry();
  dispose = connectEditorCommands(workbench, registry);
  ok(registry.filter("Board: Paint").length === 1, "the board tab is the active editor at first");
  equal(registry.filter("Add item").length, 0);

  await act(() => { buttons(shelf, "shelf.add")[0]!.focus(); });
  const listed = registry.getCommands().filter((command) => command.id === "shelf.add");
  equal(listed.length, 1, "a declared command is listed once, not again for its button");
  equal(listed[0]!.description, "Puts one more item on the shelf. The count goes up by one at once.");
  equal(registry.filter("Board: Paint").length, 0, "focus moved to the shelf panel");
  equal(registry.getCommands().find((command) => command.id === "shelf.clear")!.disabledReason, "The shelf is already empty");

  await act(() => { registry.execute("shelf.add"); });
  equal(count(shelf), "1");
  equal(registry.getCommands().find((command) => command.id === "shelf.clear")!.disabled, undefined, "the palette follows the scope's state");

  const captured = registry.getCommands().find((command) => command.id === "shelf.add")!;
  await act(() => { workbench.querySelector<HTMLButtonElement>("[data-tkr-editor] button")!.focus(); });
  equal(registry.getCommands().some((command) => command.id === "shelf.add"), false, "leaving the scope removes its commands");
  await act(() => { void captured.run(); });
  equal(count(shelf), "1", "a command captured before the focus change does not act");
});

test("a focused child command scope keeps parent commands discoverable and targets that child", async () => {
  host = document.createElement("div");
  document.body.append(host);
  const opened: string[] = [];
  const command = (location: string) => createCommandRegistry([{
    id: "problems.openLocation", label: "Open problem or bookmark", category: "Go",
    run: () => { opened.push(location); },
  }]);
  let refreshed = 0;
  const parent = createCommandRegistry([{
    id: "problems.refresh", label: "Check All Programs Again", category: "View", run: () => { refreshed += 1; },
  }]);
  const row = (id: string, location: string) => h(toolkit.CommandScope, { commands: command(location), as: "span" },
    h(toolkit.CommandButton, { command: "problems.openLocation", id }, location));
  render(h(toolkit.CommandScope, { commands: parent, as: "div" }, [
    row("first-row", "first.prg:2"), row("second-row", "second.prg:9"),
  ]), host);
  const registry = createCommandRegistry();
  dispose = connectEditorCommands(host, registry);

  await act(() => { host.querySelector<HTMLButtonElement>("#second-row")!.focus(); });

  equal(registry.getCommands().filter(({ id }) => id === "problems.openLocation").length, 1);
  ok(registry.getCommands().some(({ id }) => id === "problems.refresh"), "the parent panel action stays discoverable");
  await act(() => { registry.execute("problems.refresh"); });
  equal(refreshed, 1, "the palette executes the parent action through its original scope");
  await act(() => { registry.execute("problems.openLocation"); });
  equal(opened.join(","), "second.prg:9", "the palette command acts on the focused row, not its first sibling");
});


test("nested editor panels and History previews do not take Save from the active document", async () => {
  host = document.createElement("div");
  host.innerHTML = `
    <button role="tab">Second board</button>
    <div class="tkr-editor-slot">
      <div data-tkr-editor="First board">
        <button data-editor-save>Save</button>
        <section data-tkr-editor="Related editor"><input aria-label="Related field"></section>
      </div>
      <div data-tkr-editor="Second board" hidden><button data-editor-save>Save</button></div>
    </div>
    <aside>
      <div data-tkr-editor="Saved preview"><button disabled data-editor-save>Save</button><button>Inspect preview</button></div>
    </aside>`;
  document.body.append(host);
  const first = host.querySelector<HTMLElement>('[data-tkr-editor="First board"]')!;
  const second = host.querySelector<HTMLElement>('[data-tkr-editor="Second board"]')!;
  const saved: string[] = [];
  first.querySelector("button")!.addEventListener("click", () => { saved.push("first"); });
  second.querySelector("button")!.addEventListener("click", () => { saved.push("second"); });
  const registry = createCommandRegistry();
  dispose = connectEditorCommands(host, registry);
  first.querySelector("input")!.focus();
  registry.execute("file.save");
  equal(saved.join(","), "first", "Save still belongs to the outer editor when working in its nested panel");
  host.querySelector<HTMLButtonElement>("aside button:not(:disabled)")!.focus();
  const firstSave = registry.getCommands().find((command) => command.id === "file.save")!;
  registry.execute("file.save");
  equal(saved.join(","), "first,first", "an external preview also leaves the active document's Save available");

  await act(() => {
    first.hidden = true;
    second.hidden = false;
    host.querySelector<HTMLButtonElement>('[role="tab"]')!.focus();
  });
  await firstSave.run();
  registry.execute("file.save");
  equal(saved.join(","), "first,first,second", "Save follows the active tab, never the visible preview or an old command");
});

test("Ctrl/Cmd+T opens the palette in symbol mode; # lists the project's symbols and choosing one opens it (TOOL-14, #5219)", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  host = document.createElement("div");
  document.body.append(host);
  const searched: string[] = [];
  const opened: string[] = [];
  const symbols = {
    search: async (query: string) => {
      searched.push(query);
      return { ok: true as const, symbols: [{ name: "helper", kind: "function" as const, path: "Prg/lib.prg", line: 1, character: 9 }] };
    },
    open: (symbol: { readonly path: string; readonly line: number }) => { opened.push(`${symbol.path}:${symbol.line}`); },
  };
  const registry = createCommandRegistry([]);
  const fs = { list: async () => ({ ok: true as const, value: [] }) };
  await act(() => {
    render(h(WorkbenchCommandBar, { layout: createLayoutModel([]), fs, projectLayout: { projectFolder: "" }, onOpenPath: () => {}, commands: registry, symbols }), host);
  });
  await act(() => {
    window.dispatchEvent(new KeyboardEvent("keydown", { key: "t", bubbles: true, cancelable: true, ...(process.platform === "darwin" ? { metaKey: true } : { ctrlKey: true }) }));
  });
  const input = host.querySelector<HTMLInputElement>(".tkr-command-palette-input");
  ok(input !== null, "the palette opened");
  equal(input.value, "#");
  equal(host.querySelector(".tkr-command-palette-empty")?.textContent, "Searching the project's programs…");
  await act(() => {
    input.value = "#help";
    input.dispatchEvent(new Event("input", { bubbles: true }));
  });
  await act(async () => {
    t.mock.timers.tick(120);
    await Promise.resolve();
  });
  equal(searched.at(-1), "help");
  const option = host.querySelector<HTMLButtonElement>(".tkr-command-palette-option");
  equal(option?.querySelector(".tkr-command-palette-label")?.textContent, "helper — Prg/lib.prg:2");
  await act(() => { option?.click(); });
  equal(opened.join(), "Prg/lib.prg:1");
  ok(registry.getCommand("go.symbolInProject") === undefined, "the palette's own registry holds the command, not the host's");
});
