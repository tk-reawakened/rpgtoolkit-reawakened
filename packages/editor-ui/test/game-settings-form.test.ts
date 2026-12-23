// Story 11.6 (#1704): the form over every game setting, rendered over the real model and the in-memory host.
// It edits like the character editor (UX review 2026-12): typed text goes in when its field is left, a choice at once,
// each as one undo step; a value with an error stays in its field and never reaches the document. No Apply, no Cancel.
import { after, before, test } from "node:test";
import { deepEqual, doesNotMatch, equal, match, ok } from "node:assert/strict";
import { GlobalRegistrator } from "@happy-dom/global-registrator";
import { createDocumentIdentity, openMainDocument, type MainDocument } from "@tk-reawakened/editor-model";
import { newProjectMainFile, writeMainFile } from "@tk-reawakened/editor-model/testing";
import { createMemoryPlatformServices, type MemoryPlatformServices } from "@tk-reawakened/platform-services/testing";
import type * as EditorUi from "../src/index.ts";
import { exampleMain, exampleTextMain } from "./fixtures.ts";

const PATH = "Main/example.gam";
const identity = createDocumentIdentity("memory-project", PATH);

let mount: typeof EditorUi.mount;
let act: (callback: () => void | Promise<void>) => Promise<void> | void;

before(async () => {
  GlobalRegistrator.register();
  // Preact reads the DOM when it is first evaluated, so it can only be imported once the shim is registered.
  ({ act } = await import("preact/test-utils"));
  ({ mount } = await import("@tk-reawakened/editor-ui"));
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
