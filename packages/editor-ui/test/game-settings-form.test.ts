// Story 11.6 (#1704): the form over every game setting, rendered over the real model and the in-memory host.
// It edits like the character editor (UX review 2026-12): typed text goes in when its field is left, a choice at once,
// each as one undo step; a value with an error stays in its field and never reaches the document. No Apply, no Cancel.
import { createPendingEdits } from "@tk-reawakened/editor-model";
import { after, before, test } from "node:test";
import { deepEqual, doesNotMatch, equal, match, ok } from "node:assert/strict";
import { GlobalRegistrator } from "@happy-dom/global-registrator";
import { createDocumentIdentity, openMainDocument, type MainDocument } from "@tk-reawakened/editor-model";
import { newProjectMainFile, writeMainFile } from "@tk-reawakened/editor-model/testing";
import { createMemoryPlatformServices, type MemoryPlatformServices } from "@tk-reawakened/platform-services/testing";
import type * as EditorUi from "../src/index.ts";
import type * as Scopes from "../dist/command-scope.js";
import { exampleMain, exampleTextMain } from "./fixtures.ts";

const PATH = "Main/example.gam";
const identity = createDocumentIdentity("memory-project", PATH);

let mount: typeof EditorUi.mount;
let commandScopeRegistry: typeof Scopes.commandScopeRegistry;
let act: (callback: () => void | Promise<void>) => Promise<void> | void;

before(async () => {
  GlobalRegistrator.register();
  // Preact reads the DOM when it is first evaluated, so it can only be imported once the shim is registered.
  ({ act } = await import("preact/test-utils"));
  ({ mount } = await import("@tk-reawakened/editor-ui"));
  ({ commandScopeRegistry } = await import("../dist/command-scope.js"));
});
after(() => GlobalRegistrator.unregister());

interface Setup {
  readonly host: MemoryPlatformServices;
  readonly doc: MainDocument;
  readonly el: HTMLElement;
}

async function shown(bytes: Uint8Array = exampleMain(9)): Promise<Setup> {
  const host = createMemoryPlatformServices({ files: { [PATH]: bytes } });
  const opened = await openMainDocument(host.fs, identity);
  if (!opened.ok) throw new Error(JSON.stringify(opened.error));
  const el = document.createElement("div");
  document.body.append(el);
  await act(() => { mount(el, { nativeRegionBrushAuthoring: null, document: opened.document, services: host }); });
  return { host, doc: opened.document, el };
}

/** The control a label names, found by the label's words as a person reads them. */
function field<Element extends HTMLElement = HTMLInputElement>(el: HTMLElement, label: string): Element {
  const found = [...el.querySelectorAll("label")].find((node) => node.textContent === label);
  const control = found === undefined ? null : el.ownerDocument.getElementById(found.getAttribute("for") ?? "");
  if (control === null) throw new Error(`no field labelled "${label}"`);
  return control as Element;
}

function button(el: HTMLElement, label: string): HTMLButtonElement {
  const found = [...el.querySelectorAll("button")].find((node) => node.textContent?.trim() === label);
  if (found === undefined) throw new Error(`no "${label}" button`);
  return found;
}

/** Types into a field that has focus, as a person does: nothing reaches the document until the field is left. */
async function type(control: HTMLInputElement, text: string): Promise<void> {
  await act(() => {
    control.focus();
    control.value = text;
    control.dispatchEvent(new Event("input", { bubbles: true }));
  });
}

/** Leaves a field: its change event commits what was typed. */
async function leave(control: HTMLInputElement): Promise<void> {
  await act(async () => {
    control.dispatchEvent(new Event("change", { bubbles: true }));
    control.blur();
    // One macrotask turn lets the commit's promise chain (the document may answer asynchronously) finish; no clock is read.
    await new Promise<void>((resolve) => setTimeout(resolve, 0));
  });
}

async function enter(control: HTMLInputElement, text: string): Promise<void> {
  await type(control, text);
  await leave(control);
}

async function choose(control: HTMLSelectElement | HTMLInputElement, value: string | boolean): Promise<void> {
  await act(async () => {
    if (typeof value === "boolean") (control as HTMLInputElement).checked = value;
    else control.value = value;
    control.dispatchEvent(new Event("change", { bubbles: true }));
    await new Promise<void>((resolve) => setTimeout(resolve, 0));
  });
}

async function click(target: HTMLButtonElement): Promise<void> {
  await act(async () => {
    target.click();
    // One macrotask turn lets the commit's promise chain (the document may answer asynchronously) finish; no clock is read.
    await new Promise<void>((resolve) => setTimeout(resolve, 0));
  });
}

test("typed text goes in when its field is left and a choice goes in at once, each as one undo step reported to the host", async () => {
  const s = await shown();
  const before = s.doc.getSnapshot().settings;
  equal(s.el.querySelector(".tkr-settings-apply"), null, "there is no Apply button");
  equal(s.el.querySelector(".tkr-settings-discard"), null, "there is no Cancel button");
  const board = field(s.el, "Initial board");
  await type(board, "forest.brd");
  equal(s.doc.getSnapshot().edits.length, 0, "text being typed waits for the field to be left");
  await leave(board);
  equal(s.doc.getSnapshot().settings.initBoard, "forest.brd");
  await choose(field<HTMLSelectElement>(s.el, "Resolution"), "2");
  await choose(field(s.el, "Full screen"), true);
  const edits = s.doc.getSnapshot().edits;
  equal(edits.length, 3, "one edit per field");
  deepEqual(s.host.editedEvents.length, 3);
  equal(s.doc.getSnapshot().settings.resolution, 2);
  equal(s.doc.getSnapshot().settings.extendToFullScreen, true);
  equal(s.doc.getSnapshot().dirty, true);
  equal(field(s.el, "Initial board").value, "forest.brd", "the field shows the document's value");

  await act(() => { ok(s.doc.undo().ok); });
  equal(s.doc.getSnapshot().settings.extendToFullScreen, before.extendToFullScreen, "Undo takes back the last field only");
  equal(s.doc.getSnapshot().settings.resolution, 2);
  equal(field<HTMLInputElement>(s.el, "Full screen").checked, before.extendToFullScreen);
  await act(() => { ok(s.doc.undo().ok); ok(s.doc.undo().ok); });
  equal(s.doc.getSnapshot().settings.initBoard, before.initBoard);
  equal(field(s.el, "Initial board").value, before.initBoard);
  equal(field<HTMLSelectElement>(s.el, "Resolution").value, String(before.resolution));

  await act(() => { ok(s.doc.redo().ok); });
  equal(s.doc.getSnapshot().settings.initBoard, "forest.brd");
  equal(field(s.el, "Initial board").value, "forest.brd");
  deepEqual(s.host.bytesOf(PATH), exampleMain(9), "nothing is written until Save");
});

test("a value with an error stays in its field, marked and explained, and never reaches the document", async () => {
  const s = await shown();
  const speedBefore = s.doc.getSnapshot().settings.gameSpeed;
  const speed = field(s.el, "Game speed (−4 to +4)");
  await enter(speed, "9");
  equal(speed.getAttribute("aria-invalid"), "true");
  const describedBy = (speed.getAttribute("aria-describedby") ?? "").split(" ");
  const words = describedBy.map((id) => document.getElementById(id)?.textContent ?? "").join(" ");
  doesNotMatch(words, /Stored in|row \d/, "where the setting is stored is not read out (UX review 2026-12, F30)");
  match(words, /Error: Game speed \(−4 to \+4\): enter a whole number from -4 to 4\./);
  equal(speed.value, "9", "the wrong value is kept so it can be corrected");
  equal(s.doc.getSnapshot().edits.length, 0);
  await choose(field(s.el, "Full screen"), true);
  equal(s.doc.getSnapshot().settings.extendToFullScreen, true, "other fields still go in");
  equal(s.doc.getSnapshot().settings.gameSpeed, speedBefore, "the wrong value does not");
  await enter(speed, "-3");
  equal(speed.getAttribute("aria-invalid"), null);
  equal(s.doc.getSnapshot().settings.gameSpeed, -3);
});

test("text the file cannot store can be discarded, in a field and in a list (#5013)", async () => {
  const s = await shown();
  const discards = (): readonly HTMLButtonElement[] => [...s.el.querySelectorAll("button")].filter((node) => node.textContent === "Discard unapplied text");
  const speed = field(s.el, "Game speed (−4 to +4)");
  const stored = speed.value;
  equal(discards().length, 0);
  await enter(speed, "9");
  equal(discards().length, 1);
  equal(document.getElementById(discards()[0]!.getAttribute("aria-describedby") ?? "")?.classList.contains("tkr-settings-issues"), true, "the button is described by its field's reason");
  await click(discards()[0]!);
  equal(speed.value, stored);
  equal(speed.getAttribute("aria-invalid"), null);
  equal(document.activeElement?.id, speed.id);
  equal(discards().length, 0);

  const skill = field(s.el, "Skill level 1");
  const level = skill.value;
  await enter(skill, "1.5");
  equal(discards().length, 1);
  await click(discards()[0]!);
  equal(field(s.el, "Skill level 1").value, level);
  equal(document.activeElement?.closest("fieldset")?.querySelector("legend")?.textContent, "Enemy pool", "the keyboard stays in the list");
  equal(s.doc.getSnapshot().edits.length, 0, "discarding is not an edit");
});

test("a checkbox switched back while its first change is still going in ends as last chosen (#5013)", async () => {
  const host = createMemoryPlatformServices({ files: { [PATH]: exampleMain(9) } });
  const opened = await openMainDocument(host.fs, identity);
  if (!opened.ok) throw new Error(JSON.stringify(opened.error));
  const doc = opened.document;
  let release = (): void => {};
  const gate = new Promise<void>((resolve) => { release = resolve; });
  const el = document.createElement("div");
  document.body.append(el);
  const apply = async (...args: Parameters<MainDocument["apply"]>) => { await gate; return doc.apply(...args); };
  const slow = new Proxy(doc, {
    get: (target, name) => {
      if (name === "apply") return apply;
      const member: unknown = Reflect.get(target, name, target);
      return typeof member === "function" ? member.bind(target) : member;
    },
  });
  await act(() => { mount(el, { nativeRegionBrushAuthoring: null, document: slow, services: host }); });
  const before = doc.getSnapshot().settings.extendToFullScreen;
  await choose(field(el, "Full screen"), !before);
  await choose(field(el, "Full screen"), before);
  // The document answers before the form is drawn again, so the form must compare with the document, not with its last drawing.
  await act(async () => { release(); await new Promise((resolve) => setTimeout(resolve, 0)); });
  equal(doc.getSnapshot().edits.length, 2);
  equal(doc.getSnapshot().settings.extendToFullScreen, before);
  equal(field(el, "Full screen").checked, before);
});

test("discarding a bad value in a list keeps the list's other changes, and the palette can do it (#5013)", async () => {
  const s = await shown();
  const skill = field(s.el, "Skill level 1");
  const level = skill.value;
  await enter(skill, "1.5");
  await click(button(s.el, "Add enemy"));
  const added = [...s.el.querySelectorAll<HTMLInputElement>('input[id*="-enemy-"][id$="-file"]')].at(-1)!;
  await enter(added, "wolf.ene");
  equal(s.doc.getSnapshot().edits.length, 0, "the list waits while one of its values cannot be stored");

  const registry = commandScopeRegistry(s.el.querySelector(".tkr-settings-form")!)!;
  ok(registry.getCommand("form.discardText")?.disabled !== true, "the palette offers it");
  await act(() => { registry.execute("form.discardText"); });
  await act(async () => { await new Promise((resolve) => setImmediate(resolve)); });
  equal(field(s.el, "Skill level 1").value, level);
  equal(document.activeElement?.id, skill.id, "the keyboard goes to the value put back");
  ok(s.doc.getSnapshot().settings.enemies.some((row) => row.enemyFile === "wolf.ene"), "the new enemy goes in");
  equal(s.doc.getSnapshot().edits.length, 1);
  equal(registry.getCommand("form.discardText")?.disabled, true);
});

test("Save takes text still being typed, and refuses text the file cannot store until it is discarded (#5013)", async () => {
  const s = await shown();
  const save = button(s.el, "Save");
  equal(save.disabled, true, "there is nothing to save");
  await type(field(s.el, "Initial board"), "forest.brd");
  equal(save.disabled, false, "typed text can be saved without leaving its field");
  await click(save);
  equal(s.doc.getSnapshot().settings.initBoard, "forest.brd");
  equal(s.doc.getSnapshot().dirty, false);
  const written = s.host.bytesOf(PATH);
  ok(Buffer.from(written!).includes("forest.brd"));

  await choose(field(s.el, "Full screen"), true);
  await enter(field(s.el, "Game speed (−4 to +4)"), "9");
  await click(save);
  const alerts = (): readonly (string | null)[] => [...s.el.querySelectorAll('[role="alert"]')].map((node) => node.textContent);
  deepEqual(alerts(), ["Not saved: a game setting holds a value this file cannot store; correct it or discard it"]);
  ok(!(s.el.querySelector('[role="status"]')?.textContent ?? "").includes("All changes saved"));
  deepEqual(s.host.bytesOf(PATH), written, "nothing is written");
  equal(s.doc.getSnapshot().dirty, true);
  await click(button(s.el, "Discard unapplied text"));
  deepEqual(alerts(), [], "the reason goes with the text");
  await click(save);
  equal(s.doc.getSnapshot().dirty, false);
});

test("discarding text in one view clears the refused save it caused in the other view (#5375)", async () => {
  const s = await shown();
  const other = document.createElement("div");
  document.body.append(other);
  const pendingEdits = createPendingEdits();
  const first = document.createElement("div");
  document.body.append(first);
  await act(() => {
    for (const el of [first, other]) mount(el, { nativeRegionBrushAuthoring: null, document: s.doc, services: s.host, pendingEdits });
  });
  const refused = (el: HTMLElement): boolean => (el.textContent ?? "").includes("Not saved:");
  await enter(field(first, "Game speed (−4 to +4)"), "9");
  await choose(field(other, "Full screen"), true);
  await click(button(other, "Save"));
  equal(refused(other), true);
  await click(button(first, "Discard unapplied text"));
  equal(refused(other), false);
});

test("movement keys are captured as physical keys, conflicts are warned about, and Unbind clears a direction", async () => {
  const s = await shown();
  const east = field(s.el, "East");
  equal(east.value, "ArrowRight");
  await act(() => { east.dispatchEvent(new KeyboardEvent("keydown", { code: "KeyD", key: "d", bubbles: true })); });
  equal(east.value, "KeyD");
  const south = field(s.el, "South");
  await act(() => { south.dispatchEvent(new KeyboardEvent("keydown", { code: "KeyD", key: "d", bubbles: true })); });
  match(s.el.textContent ?? "", /Warning: KeyD moves the player East and South\./);
  await click(button(s.el, "Unbind South"));
  equal(south.value, "Unbound");
  deepEqual(s.doc.getSnapshot().settings.movementScanCodes, [0x20, 0, 0, 0, 0xcb, 0, 0xc8, 0]);
});

test("adding a package shows its description, an unknown one says it is kept as data, and each goes in when added", async () => {
  const s = await shown();
  const draft = field(s.el, "Package to add");
  await type(draft, "stock_menu");
  await click(button(s.el, "Add package"));
  match(s.el.querySelector(".tkr-settings-added")?.textContent ?? "", /Added "stock_menu": The stock menu screens/);
  await type(field(s.el, "Package to add"), "mystery_pack");
  await click(button(s.el, "Add package"));
  match(s.el.querySelector(".tkr-settings-added")?.textContent ?? "", /does not know that package: it is kept as written, nothing is enabled by the editor/);
  match(s.el.textContent ?? "", /Warning: "mystery_pack" is not a package this editor knows/);
  deepEqual(s.doc.getSnapshot().settings.packages, ["stock_menu", "mystery_pack"]);
  match(s.el.querySelector(".tkr-settings-sources")?.textContent ?? "", /mystery_pack\?From the TKR package list\./);
});

test("a Windows plugin the player cannot load is listed by name as not loaded (#4999)", async () => {
  const s = await shown();
  await click(button(s.el, "Add command plugin"));
  await enter(field(s.el, "Command plugin 1"), "foo.dll");
  const row = [...s.el.querySelectorAll(".tkr-settings-sources li")].find((item) => item.textContent?.includes("foo.dll"));
  const shownText = [...row!.children].filter((child) => child.tagName !== "DETAILS").map((child) => child.textContent);
  deepEqual(shownText, ["Not loaded", 'command plugin slot 1 ("foo.dll")']);
  ok(row!.querySelector('summary[aria-label=\'Help: command plugin slot 1 ("foo.dll")\']') !== null);
});

test("the start order is named only when something starts (#5321)", async () => {
  const written = writeMainFile({ ...newProjectMainFile(), packagePlugins: [], menuPlugin: "", fightPlugin: "", plugins: [{ enabled: 0, pluginFile: "foo.dll" }] });
  ok(written.ok);
  const s = await shown(written.value);
  equal(s.el.querySelector(".tkr-settings-sources strong")?.textContent, "Not loaded");
  const lines = (): readonly (string | null)[] => [...s.el.querySelectorAll(".tkr-settings-sources > p")].map((line) => line.textContent);
  deepEqual(lines(), [], "nothing loads, so no order is claimed");
  await type(field(s.el, "Package to add"), "stock_menu");
  await click(button(s.el, "Add package"));
  deepEqual(lines(), ["Start order"]);
});

test("extended run-time keys and enemies are edited by slot: Add opens the first free slot, Remove empties it", async () => {
  const s = await shown();
  await click(button(s.el, "Add run-time key"));
  await enter(field(s.el, "Key 1 (ASCII code)"), "72");
  await enter(field(s.el, "Program 1"), "help.prg");
  await click(button(s.el, "Remove enemy 1"));
  await click(button(s.el, "Add enemy"));
  await enter(field(s.el, "Enemy 1"), "bat.ene");
  await enter(field(s.el, "Skill level 1"), "4");
  const settings = s.doc.getSnapshot().settings;
  deepEqual(settings.extKeys[0], { asciiKey: 72, program: "help.prg" });
  equal(settings.extKeys.length, 51, "the slot count is kept");
  deepEqual(settings.enemies[0], { enemyFile: "bat.ene", skillLevel: 4 });
  equal(settings.enemies.length, 501);
});

test("a row an older file does not store is disabled and says what the engine uses; the file's notes are shown", async () => {
  const s = await shown(exampleMain(3));
  const pathfinding = field<HTMLSelectElement>(s.el, "Default path-finding");
  equal(pathfinding.disabled, true);
  const owner = document.getElementById((pathfinding.getAttribute("aria-describedby") ?? "").split(" ")[0] ?? "")?.textContent ?? "";
  equal(owner, "This file is too old to keep this setting. The game uses Diagonal (8-way grid).");
  equal(field<HTMLSelectElement>(s.el, "Colour depth").disabled, false);
  match(s.el.querySelector(".tkr-settings-notes")?.textContent ?? "", /This file is minor 3\./);
});

test("a read-only main file offers no editable setting", async () => {
  const s = await shown(exampleTextMain());
  equal(field(s.el, "Initial board").disabled, true);
  equal(field(s.el, "Full screen").disabled, true);
});
