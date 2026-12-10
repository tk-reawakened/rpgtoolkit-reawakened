import { after, before, test } from "node:test";
import { deepEqual, equal, ok } from "node:assert/strict";
import { GlobalRegistrator } from "@happy-dom/global-registrator";
import { CHARACTER_SECTIONS, ITEM_SECTIONS, createDocumentIdentity, openSpriteDocument } from "@tk-reawakened/editor-model";
import { createMemoryPlatformServices } from "@tk-reawakened/platform-services/testing";
import type { DefinitionWorkspaceProps } from "../src/definition-workspace.tsx";
import { exampleCharacter, exampleItem } from "./fixtures.ts";

// Story 29.1 (#2962; docs/design/definition-authoring-workspace.md): the character opens on its everyday fields,
// sections are registered commands, and hidden sections keep what was typed in them.

let renderWorkspace: (el: HTMLElement, kind: "character" | "item", props: DefinitionWorkspaceProps) => () => void;
let act: (callback: () => void | Promise<void>) => Promise<void> | void;
let commandScopeRegistry: (element: Element) => { getCommands(): readonly { id: string }[]; execute(id: string): boolean } | undefined;

before(async () => {
  GlobalRegistrator.register();
  ({ act } = await import("preact/test-utils"));
  const [{ createElement, render }, workspace, scope] = await Promise.all([
    import("preact"), import("../dist/definition-workspace.js"), import("../dist/command-scope.js"),
  ]);
  commandScopeRegistry = scope.commandScopeRegistry as typeof commandScopeRegistry;
  renderWorkspace = (el, kind, props) => {
    render(createElement(kind === "character" ? workspace.CharacterWorkspace : workspace.ItemWorkspace, props), el);
    return () => render(null, el);
  };
});

after(() => GlobalRegistrator.unregister());

async function open(kind: "character" | "item"): Promise<{ el: HTMLElement; unmount: () => void }> {
  const path = kind === "character" ? "Chrs/hero.tem" : "Item/chest.itm";
  const host = createMemoryPlatformServices({ files: { [path]: kind === "character" ? exampleCharacter() : exampleItem() } });
  const opened = await openSpriteDocument(kind, host.fs, createDocumentIdentity("memory-project", path));
  if (!opened.ok) throw new Error(`could not open ${path}`);
  const el = document.createElement("div");
  document.body.append(el);
  let unmount = (): void => {};
  await act(() => { unmount = renderWorkspace(el, kind, { doc: opened.document, fs: host.fs, capabilities: host.capabilities, onEdited: () => {} }); });
  return { el, unmount: () => { unmount(); el.remove(); } };
}

const tabs = (el: HTMLElement): HTMLButtonElement[] => [...el.querySelectorAll<HTMLButtonElement>('[role="tab"]')];
const selected = (el: HTMLElement): string | undefined => tabs(el).find((tab) => tab.getAttribute("aria-selected") === "true")?.textContent ?? undefined;
const visible = (el: HTMLElement, label: string): boolean => {
  const control = el.querySelector(`[aria-label="${label}"]`);
  if (control === null) throw new Error(`No control named ${label}`);
  return control.closest("[hidden]") === null;
};

test("a character opens on its name and starting stats, with stances out of the first view", async () => {
  const { el, unmount } = await open("character");
  deepEqual(tabs(el).map((tab) => tab.textContent), CHARACTER_SECTIONS.map((section) => section.label));
  equal(selected(el), "Overview");
  ok(el.querySelector(".tkr-definition-header h2")?.textContent?.trim() !== "");
  ok(visible(el, "Character name"));
  ok(visible(el, "Health (HP)"));
  ok(!visible(el, "South animation file"), "sprite stances wait in Appearance");
  ok(!visible(el, "Experience variable"), "script-variable bindings wait in Advanced");
  // Each tab names the panel it controls, and that panel is labelled by the tab.
  for (const tab of tabs(el)) {
    const panel = el.querySelector(`#${tab.getAttribute("aria-controls")}`);
    equal(panel?.getAttribute("role"), "tabpanel");
    equal(panel?.getAttribute("aria-labelledby"), tab.id);
  }
  unmount();
});

test("each section is a registered command and showing one keeps unsaved typing in the others", async () => {
  const { el, unmount } = await open("character");
  const registry = commandScopeRegistry(el.querySelector(".tkr-definition-workspace")!);
  deepEqual(registry?.getCommands().map((command) => command.id), CHARACTER_SECTIONS.map((section) => section.command));
  const name = el.querySelector<HTMLInputElement>('input[aria-label="Character name"]')!;
  await act(() => { name.value = "Typed, not yet committed"; name.dispatchEvent(new Event("input", { bubbles: true })); });
  await act(() => { registry!.execute("character.showAppearance"); });
  equal(selected(el), "Appearance");
  ok(visible(el, "South animation file"));
  ok(!visible(el, "Character name"));
  await act(() => { tabs(el)[0]!.click(); });
  equal(selected(el), "Overview");
  equal(el.querySelector<HTMLInputElement>('input[aria-label="Character name"]'), name, "the field was never unmounted");
  equal(name.value, "Typed, not yet committed");
  unmount();
});

test("arrow keys, Home and End move between sections with one tab stop", async () => {
  const { el, unmount } = await open("character");
  const list = el.querySelector<HTMLElement>('[role="tablist"]')!;
  const press = async (key: string): Promise<void> => { await act(() => { list.dispatchEvent(new KeyboardEvent("keydown", { key, bubbles: true })); }); };
  await press("ArrowDown");
  equal(selected(el), "Appearance");
  await press("End");
  equal(selected(el), "Advanced");
  ok(visible(el, "Experience variable"));
  await press("ArrowRight");
  equal(selected(el), "Overview", "wraps past the last section");
  await press("ArrowUp");
  equal(selected(el), "Advanced", "wraps before the first section");
  await press("Home");
  equal(selected(el), "Overview");
  equal(document.activeElement, tabs(el)[0]);
  deepEqual(tabs(el).map((tab) => tab.tabIndex), [0, -1, -1, -1, -1, -1]);
  // Arrows move from the focused tab, even when a click or script focused one other than the shown section.
  await press("End");
  equal(selected(el), "Advanced");
  await act(() => { tabs(el)[0]!.focus(); tabs(el)[0]!.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowDown", bubbles: true })); });
  equal(selected(el), "Appearance");
  equal(document.activeElement, tabs(el)[1]);
  unmount();
});

test("an item has the identity header, five sections and its sprite graphics in Appearance", async () => {
  const { el, unmount } = await open("item");
  equal(el.querySelector(".tkr-definition-kind")?.textContent, "Item");
  deepEqual(tabs(el).map((tab) => tab.textContent), ITEM_SECTIONS.map((section) => section.label));
  equal(selected(el), "Appearance", "the board-NPC example opens on its look and interaction");
  ok(el.querySelector(".tkr-sprite-graphics") !== null, "the sprite editor is the Appearance panel");
  ok(visible(el, "South animation file"));
  ok(!visible(el, "Item name"), "identity waits in Overview");
  await act(() => { tabs(el)[0]!.click(); });
  equal(selected(el), "Overview");
  ok(visible(el, "Item name"));
  for (const tab of tabs(el)) {
    const panel = el.querySelector(`#${tab.getAttribute("aria-controls")}`);
    equal(panel?.getAttribute("role"), "tabpanel");
    equal(panel?.getAttribute("aria-labelledby"), tab.id);
  }
  unmount();
});
