import { after, before, test } from "node:test";
import { deepEqual, equal, ok } from "node:assert/strict";
import { GlobalRegistrator } from "@happy-dom/global-registrator";
import { CHARACTER_SECTIONS, ITEM_SECTIONS, createDocumentIdentity, createPendingEdits, openSpriteDocument, type PendingEdits } from "@tk-reawakened/editor-model";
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

async function open(kind: "character" | "item", pendingEdits?: PendingEdits) {
  const path = kind === "character" ? "Chrs/hero.tem" : "Item/chest.itm";
  const host = createMemoryPlatformServices({ files: { [path]: kind === "character" ? exampleCharacter() : exampleItem() } });
  const opened = await openSpriteDocument(kind, host.fs, createDocumentIdentity("memory-project", path));
  if (!opened.ok) throw new Error(`could not open ${path}`);
  const el = document.createElement("div");
  document.body.append(el);
  const characterInspector = kind === "character" ? document.createElement("div") : undefined;
  if (characterInspector !== undefined) el.append(characterInspector);
  let unmount = (): void => {};
  await act(() => { unmount = renderWorkspace(el, kind, { doc: opened.document, fs: host.fs, capabilities: host.capabilities, onEdited: () => {}, ...(pendingEdits === undefined ? {} : { pendingEdits }), ...(characterInspector === undefined ? {} : { characterInspector }) }); });
  return { el, doc: opened.document, host, unmount: () => { unmount(); el.remove(); } };
}

const tabs = (el: HTMLElement): HTMLButtonElement[] => [...el.querySelectorAll<HTMLButtonElement>('[role="tab"]')];
const selected = (el: HTMLElement): string | undefined => tabs(el).find((tab) => tab.getAttribute("aria-selected") === "true")?.textContent ?? undefined;
const visible = (el: HTMLElement, label: string): boolean => {
  const control = el.querySelector(`[aria-label="${label}"]`);
  if (control === null) throw new Error(`No control named ${label}`);
  return control.closest("[hidden]") === null;
};
async function settle(): Promise<void> {
  await act(async () => { for (let turn = 0; turn < 40; turn += 1) await Promise.resolve(); });
}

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
  const trail = [...el.querySelectorAll('nav[aria-label="Location"] li')].map((step) => step.textContent);
  equal(trail.length, 3, "the header names the kind, the file and the open section");
  equal(trail[0], "Items");
  ok(trail[1]?.endsWith(".itm"), String(trail[1]));
  deepEqual(tabs(el).map((tab) => tab.textContent), ITEM_SECTIONS.map((section) => section.label));
  equal(selected(el), "Appearance", "the board-NPC example opens on its look and interaction");
  equal(el.querySelector('nav[aria-label="Location"] [aria-current="location"]')?.textContent, "Appearance");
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
test("explicit character save settles focused sprite drafts and locks appearance during save", async () => {
  const pendingEdits = createPendingEdits();
  const { el, doc, host, unmount } = await open("character", pendingEdits);
  try {
    await act(() => { tabs(el).find((tab) => tab.textContent === "Appearance")!.click(); });
    await settle();
    const sprite = el.querySelector<HTMLElement>(".tkr-sprite-graphics");
    ok(sprite);
    const registry = commandScopeRegistry(sprite);
    ok(registry);
    const animation = el.querySelector<HTMLInputElement>('input[aria-label="South animation file"]');
    ok(animation);
    await act(() => {
      animation.focus();
      animation.value = "Animations/new-south.anm";
      animation.dispatchEvent(new Event("input", { bubbles: true }));
    });
    ok(pendingEdits.holdsDraft(), "a focused sprite field is held outside the document until save");
    let startSave!: () => void;
    const saveStarted = new Promise<void>((resolve) => { startSave = resolve; });
    let releaseSave!: () => void;
    const saveGate = new Promise<void>((resolve) => { releaseSave = resolve; });
    const originalSave = doc.save.bind(doc);
    doc.save = async () => { startSave(); await saveGate; return originalSave(); };
    ok(registry.execute("sprite.saveGraphics"), "the registered appearance save command is available");
    await saveStarted;
    await settle();
    equal(doc.getSnapshot().movementAnimations[0], "Animations/new-south.anm", "save applies the still-focused animation draft");
    equal(animation.disabled, true, "appearance controls are locked until the write finishes");
    releaseSave();
    await settle();
    deepEqual(host.bytesOf("Chrs/hero.tem"), doc.serialize());
    equal(animation.disabled, false, "appearance controls unlock after saving");
    doc.save = originalSave;

    // The new-stance form belongs to the Custom family in the character's Appearance.
    await act(() => { [...el.querySelectorAll<HTMLButtonElement>('button[aria-pressed]')].find((button) => button.textContent === "Custom")?.click(); });
    await settle();
    const addName = el.querySelector<HTMLInputElement>(".tkr-sprite-new-stance input");
    ok(addName);
    await act(() => { addName.value = "Custom stance"; addName.dispatchEvent(new Event("input", { bubbles: true })); });
    const add = [...el.querySelectorAll<HTMLButtonElement>("button")].find((button) => button.textContent === "Add custom stance");
    ok(add);
    await act(() => add.click());
    await settle();
    await act(() => { [...el.querySelectorAll<HTMLButtonElement>('button[aria-pressed]')].find((button) => button.textContent === "Custom")?.click(); });
    await settle();
    const row = el.querySelector<HTMLElement>(".tkr-sprite-custom");
    ok(row);
    const name = row.querySelector<HTMLInputElement>("input");
    ok(name);
    await act(() => {
      name.focus();
      name.value = "Renamed custom stance";
      name.dispatchEvent(new Event("input", { bubbles: true }));
    });
    ok(registry.execute("sprite.saveGraphics"));
    await settle();
    equal(doc.getSnapshot().customStances[0]?.handle, "Renamed custom stance", "save settles a focused custom stance name");
    deepEqual(host.bytesOf("Chrs/hero.tem"), doc.serialize());
    const customAnimation = row.querySelectorAll<HTMLInputElement>("input")[1];
    ok(customAnimation);
    await act(() => {
      customAnimation.focus();
      customAnimation.value = "Animations/custom.anm";
      customAnimation.dispatchEvent(new Event("input", { bubbles: true }));
    });
    ok(registry.execute("sprite.saveGraphics"));
    await settle();
    equal(doc.getSnapshot().customStances[0]?.animation, "Animations/custom.anm", "save settles a focused custom animation draft");
    deepEqual(host.bytesOf("Chrs/hero.tem"), doc.serialize());
  } finally {
    unmount();
    el.remove();
  }
});
test("sprite save surfaces the specific rejection for a focused appearance draft", async () => {
  const pendingEdits = createPendingEdits();
  const { el, doc, host, unmount } = await open("character", pendingEdits);
  try {
    await act(() => { tabs(el).find((tab) => tab.textContent === "Appearance")!.click(); });
    await settle();
    const animation = el.querySelector<HTMLInputElement>('input[aria-label="South animation file"]');
    ok(animation);
    await act(() => {
      animation.focus();
      animation.value = "Animations/rejected.anm";
      animation.dispatchEvent(new Event("input", { bubbles: true }));
    });
    const rejection = doc.apply({ type: "set-sprite-bases", bases: [] });
    ok(!rejection.ok);
    const apply = doc.apply.bind(doc);
    doc.apply = (command) => command.type === "set-sprite-animation" ? rejection : apply(command);
    let saveCalls = 0;
    const originalSave = doc.save.bind(doc);
    doc.save = async () => { saveCalls += 1; return originalSave(); };
    const sprite = el.querySelector<HTMLElement>(".tkr-sprite-graphics");
    ok(sprite);
    const registry = commandScopeRegistry(sprite);
    ok(registry);
    ok(registry.execute("sprite.saveGraphics"));
    await settle();
    equal(saveCalls, 0, "an incomplete appearance draft never reaches document save");
    ok(el.textContent?.includes(rejection.rejection.message), "the document's specific rejection stays visible");
    ok(!el.textContent?.includes("A sprite appearance field is still uncommitted"), "the generic remaining-draft refusal must not overwrite the cause");
    deepEqual(host.bytesOf("Chrs/hero.tem"), doc.serialize());
  } finally {
    unmount();
    el.remove();
  }
});
