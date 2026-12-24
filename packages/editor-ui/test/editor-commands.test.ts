import { h, render } from "preact";
import * as toolkit from "../dist/command-scope.js";
import { after, afterEach, before, test } from "node:test";
import { readdirSync, readFileSync } from "node:fs";
import { deepEqual, equal, ok } from "node:assert/strict";
import { GlobalRegistrator } from "@happy-dom/global-registrator";
import { createCommandRegistry } from "@tk-reawakened/editor-model";
import { connectEditorCommands } from "../dist/editor-commands.js";

before(() => GlobalRegistrator.register());
after(() => GlobalRegistrator.unregister());
let dispose = (): void => {};
let renderRoot: HTMLElement | null = null;
afterEach(() => { dispose(); if (renderRoot !== null) render(null, renderRoot); renderRoot = null; document.body.replaceChildren(); });
const settle = async () => { await new Promise<void>((resolve) => setImmediate(resolve)); };
function setup() {
  const scope = document.createElement("div");
  scope.innerHTML = '<div class="tkr-editor-slot"></div><button id="palette">Palette</button>';
  document.body.append(scope);
  const registry = createCommandRegistry();
  return { scope, slot: scope.firstElementChild as HTMLElement, registry };
}
function surface(title: string) {
  const el = document.createElement("div");
  el.setAttribute("data-tkr-editor", title);
  el.innerHTML = '<button aria-label="Draw" aria-keyshortcuts="D">icon</button><button data-editor-save>Save</button><button disabled>Undo</button>';
  return el;
}

test("editor commands execute the focused view and disappear on tab switch/close", async () => {
  const { scope, slot, registry } = setup();
  const board = surface("Board"); slot.append(board);
  dispose = connectEditorCommands(scope, registry);
  let draws = 0; board.querySelector('button')!.onclick = () => { draws++; };
  const draw = registry.filter('Board: Draw')[0]!;
  equal(draw.shortcut, "D"); equal(registry.execute(draw.id), true); equal(draws, 1);
  scope.querySelector<HTMLElement>('#palette')!.focus();
  equal(registry.filter('Board: Draw').length, 1, "palette focus retains editor context");
  slot.replaceChildren(surface("Program")); await settle();
  equal(registry.filter('Board:').length, 0); equal(registry.filter('Program: Draw').length, 1);
  draw.run(); equal(draws, 1, "a captured command cannot edit a detached view");
  slot.replaceChildren(); await settle();
  equal(registry.filter('Program:').length, 0);
  equal(registry.getCommands().find((entry) => entry.id === 'file.save')!.disabled, true);
  dispose(); equal(registry.getCommands().length, 0);
});

test("focused visual actions can register an explicit command identity", async () => {
  const { scope, slot, registry } = setup();
  const program = surface("Program");
  const open = document.createElement("button");
  open.textContent = "Open in editor";
  open.setAttribute("data-editor-command-id", "program.visual.openSource.4");
  let calls = 0;
  open.onclick = () => { calls += 1; };
  program.append(open);
  slot.append(program);
  dispose = connectEditorCommands(scope, registry);
  equal(registry.execute("program.visual.openSource.4"), true);
  equal(calls, 1);
  open.setAttribute("data-editor-command-id", "program.visual.openSource.7");
  await settle();
  equal(registry.execute("program.visual.openSource.4"), false);
  equal(registry.execute("program.visual.openSource.7"), true);
  equal(calls, 2);
});

test("split views follow focus and reject commands captured from the background view", async () => {
  const { scope, slot, registry } = setup();
  const board = surface("Board"), art = surface("Tileset");
  slot.append(board, art); dispose = connectEditorCommands(scope, registry);
  const stale = registry.filter('Board: Draw')[0]!;
  let draws = 0; board.querySelector('button')!.onclick = () => { draws++; };
  art.querySelector('button')!.focus();
  equal(registry.filter('Board:').length, 0); equal(registry.filter('Tileset: Draw').length, 1);
  stale.run(); equal(draws, 0);
  art.hidden = true; await settle(); equal(registry.filter('Tileset:').length, 0);
  equal(registry.filter('Board: Draw').length, 1);
});

test("disabled actions and Save reflect current state and cannot bypass it", async () => {
  const { scope, slot, registry } = setup(); const board = surface("Board"); slot.append(board);
  dispose = connectEditorCommands(scope, registry);
  let saves = 0; const save = board.querySelector<HTMLButtonElement>('[data-editor-save]')!;
  save.onclick = () => { saves++; };
  equal(registry.execute('file.save'), true); equal(saves, 1);
  const captured = registry.getCommands().find((entry) => entry.id === 'file.save')!;
  save.setAttribute("aria-disabled", "true"); captured.run(); equal(saves, 1, "live disabled check before observer delivery");
  await settle(); equal(registry.execute('file.save'), false);
  const undo = registry.filter('Board: Undo')[0]!; equal(undo.disabled, true); equal(registry.execute(undo.id), false);
  save.removeAttribute("aria-disabled"); await settle(); equal(registry.execute('file.save'), true); equal(saves, 2);
});

test("each global action has one name, and Save means writing the document's file (#5014)", () => {
  // Read from the sources, because most editors keep their command sets to themselves.
  const names = new Map<string, Set<string>>();
  for (const folder of ["../src/", "../../editor-model/src/"]) {
    const base = new URL(folder, import.meta.url);
    for (const file of readdirSync(base).filter((name) => /\.tsx?$/.test(name))) {
      for (const [, id, label] of readFileSync(new URL(file, base), "utf8").matchAll(/id: "([\w.]+)",\s*(?:category: "\w+"(?: as const)?,\s*)?label: "([^"]*)"/g)) {
        names.set(id!, (names.get(id!) ?? new Set()).add(label!));
      }
    }
  }
  const nameOf = (id: string): string[] => [...names.get(id) ?? []];
  deepEqual(nameOf("file.save"), ["Save"]);
  deepEqual(nameOf("file.saveAll"), ["Save All"]);
  deepEqual(nameOf("file.saveAs"), ["Save As…"]);
  deepEqual(nameOf("file.revert"), ["Revert to Saved"]);
  deepEqual(nameOf("file.close"), ["Close Tab"]);
  deepEqual(nameOf("board.savePng"), ["Export PNG…"]);
  deepEqual(nameOf("tilesetSheet.saveBrush"), ["Make Brush from Selection"]);
  deepEqual([...nameOf("tilesetDestination.open"), ...nameOf("tilesetDestination.save")], ["Copy Tile to Tileset…", "Copy Tile to Tileset"]);
  deepEqual(nameOf("tilesetBatchDestination.save"), ["Copy Tiles to Tileset"]);
  const saves = [...names].flatMap(([id, labels]) => [...labels].filter((label) => /^save\b/i.test(label)).map((label) => ({ id, label })));
  deepEqual(saves.filter(({ label }) => label !== "Save").map(({ id }) => id).sort(), ["file.saveAll", "file.saveAs", "runView.save", "runView.saveAndRun", "visualFixtures.saveAndRun"]);
  ok(saves.length > 12, "the editors' own Save commands were read");
});

test("an editor's own Save command is listed once, as the global Save (#5014)", async () => {
  const { scope, slot, registry } = setup();
  const commands = createCommandRegistry();
  let saves = 0;
  commands.registerMany([
    { id: "settings.save", category: "File", label: "Save", run: () => { saves += 1; } },
    { id: "settings.other", category: "File", label: "Other", run: () => {} },
  ]);
  const root = document.createElement("div");
  root.setAttribute("data-tkr-editor", "Game settings");
  slot.append(root);
  renderRoot = root;
  render(h(toolkit.CommandScope, { commands }, h(toolkit.CommandButton, { command: "settings.save", "data-editor-save": "true" })), root);
  dispose = connectEditorCommands(scope, registry);
  await settle();
  equal(registry.filter("Other").length, 1);
  deepEqual(registry.filter("Save").map((entry) => [entry.id, entry.label]), [["file.save", "Save"]]);
  equal(registry.execute("file.save"), true);
  equal(saves, 1);
});

test("collapsed actions reveal themselves; fields focus; data choices stay out of the palette", () => {
  const { scope, slot, registry } = setup(); const board = surface("Board");
  board.innerHTML += '<details><summary>Layers</summary><button>Show all</button><label>Background<input type="checkbox"></label></details><label for="layer">Layer</label><select id="layer"><option>1</option><option>2</option></select><div role="grid"><button>Tile 1</button></div><div role="listbox"><button>Asset</button></div><button hidden>Hidden action</button>';
  slot.append(board); dispose = connectEditorCommands(scope, registry);
  equal(registry.filter('Tile 1').length, 0); equal(registry.filter('Asset').length, 0); equal(registry.filter('Hidden action').length, 0);
  const all = registry.filter('Board: Show all')[0]!; ok(all); registry.execute(all.id);
  equal(board.querySelector('details')!.open, true);
  registry.execute(registry.filter('Board: Background')[0]!.id); equal(board.querySelector('input')!.checked, true);
  registry.execute(registry.filter('Board: Change Layer')[0]!.id); equal(document.activeElement, board.querySelector('select'));
});
test("nested crop scopes inherit only their active document's ancestor commands and reject stale actions", async () => {
  const { scope, slot, registry } = setup();
  let mapRuns = 0;
  let cropRuns = 0;
  const documentCommands = createCommandRegistry([
    { id: "artwork.map", category: "View", label: "Focus map", run: () => { mapRuns += 1; } },
    { id: "artwork.shared", category: "Edit", label: "Map version", run: () => { mapRuns += 10; } },
  ]);
  const cropCommands = createCommandRegistry([
    { id: "artwork.crop", category: "Edit", label: "Edit crop", run: () => { cropRuns += 1; } },
    { id: "artwork.shared", category: "Edit", label: "Crop version", run: () => { cropRuns += 10; } },
  ]);
  const other = document.createElement("main");
  other.setAttribute("data-tkr-editor", "Other document");
  other.hidden = true;
  other.innerHTML = '<button aria-label="Other action">Other</button>';
  slot.innerHTML = '<main class="tkr-editor-slot" data-active-editor-pane="true"></main>';
  const pane = slot.firstElementChild as HTMLElement;
  renderRoot = pane;
  const cropScopeProps = { commands: cropCommands, as: "fieldset" as const, "data-tkr-editor": "Artwork crop" };
  render(h("main", { "data-tkr-editor": "Artwork source" },
    h(toolkit.CommandScope, { commands: documentCommands, as: "section", class: "map-scope" },
      h(toolkit.CommandScope, cropScopeProps,
        h("button", { id: "crop-action" }, "Edit crop"))),
    h("button", { "data-editor-save": "" }, "Save")), pane);
  pane.append(other);
  const save = pane.querySelector<HTMLButtonElement>("[data-editor-save]")!;
  let saves = 0;
  save.addEventListener("click", () => { saves += 1; });
  dispose = connectEditorCommands(scope, registry);

  const cropAction = pane.querySelector<HTMLButtonElement>("#crop-action")!;
  cropAction.focus();
  const mapCommand = registry.getCommand("artwork.map");
  ok(mapCommand, "the nested crop inherits the surrounding map scope in its active document");
  equal(registry.getCommand("artwork.crop")?.label, "Edit crop");
  equal(registry.getCommand("artwork.shared")?.label, "Crop version", "the nearest crop scope wins duplicate IDs");
  ok(registry.getCommand("file.save"), "the document Save remains available beside nested crop commands");
  mapCommand.run();
  equal(mapRuns, 1);
  registry.execute("artwork.shared");
  equal(cropRuns, 10);
  registry.execute("file.save");
  equal(saves, 1);

  const stale = registry.getCommand("artwork.map")!;
  const documentSurface = pane.querySelector<HTMLElement>('[data-tkr-editor="Artwork source"]')!;
  documentSurface.hidden = true;
  other.hidden = false;
  other.querySelector("button")!.focus();
  await settle();
  equal(registry.getCommand("artwork.map"), undefined, "ancestor commands disappear when their document loses focus");
  stale.run();
  equal(mapRuns, 1, "a captured ancestor command cannot act after its document changes");
});

test("captured declared actions use the current registry of a reused scope", async () => {
  const { scope, slot, registry } = setup();
  let outcome = "unchanged";
  const initial = createCommandRegistry([
    { id: "artwork.removed", category: "View", label: "Removed crop", run: () => { outcome = "obsolete"; } },
    { id: "artwork.retained", category: "View", label: "Retained crop", run: () => { outcome = "old"; } },
  ]);
  const replacement = createCommandRegistry([
    { id: "artwork.retained", category: "View", label: "Retained crop", run: () => { outcome = "current"; } },
  ]);
  renderRoot = slot;
  const paint = (commands: typeof initial): void => render(
    h("main", { "data-tkr-editor": "Artwork source" },
      h(toolkit.CommandScope, { commands, as: "section" },
        h("input", { "aria-label": "Active crop" }))), slot);
  paint(initial);
  dispose = connectEditorCommands(scope, registry);
  slot.querySelector("input")!.focus();
  const removed = registry.getCommand("artwork.removed");
  const retained = registry.getCommand("artwork.retained");
  ok(removed);
  ok(retained);
  paint(replacement);
  await settle();
  removed.run();
  equal(outcome, "unchanged", "the old registry cannot execute a removed crop command");
  retained.run();
  equal(outcome, "current", "a surviving ID executes its current scope implementation");
});

// #5073: a native menu click names the command object it was published with, so an unrelated change must not replace it.
test("commands keep their identity when an unrelated control changes", async () => {
  const { scope, slot, registry } = setup(); const board = surface("Board");
  board.innerHTML += '<details><summary>Layers</summary></details>';
  slot.append(board); dispose = connectEditorCommands(scope, registry);
  const save = registry.getCommand("file.save")!; const draw = registry.filter("Board: Draw")[0]!;
  board.querySelector("summary")!.setAttribute("aria-label", "Layer list");
  await settle();
  ok(registry.filter("Board: Layer list")[0], "the renamed control is listed again");
  equal(registry.getCommand("file.save"), save); equal(registry.filter("Board: Draw")[0], draw);
  board.querySelector<HTMLButtonElement>("[data-editor-save]")!.disabled = true;
  await settle();
  ok(registry.getCommand("file.save") !== save, "a changed command is a new object"); equal(registry.getCommand("file.save")!.disabled, true);
});
