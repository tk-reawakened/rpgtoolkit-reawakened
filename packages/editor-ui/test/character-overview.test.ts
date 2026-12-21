import { after, before, test } from "node:test";
import { deepEqual, equal, ok } from "node:assert/strict";
import { GlobalRegistrator } from "@happy-dom/global-registrator";
import { BinaryReader, readCharacter, writeCharacter, type Character } from "@tk-reawakened/core";
import { createDocumentIdentity, openSpriteDocument } from "@tk-reawakened/editor-model";
import { createMemoryPlatformServices } from "@tk-reawakened/platform-services/testing";
import type { CharacterAuthoringViewProps } from "../src/character-authoring-view.tsx";
import type { SpriteViewDocument } from "../src/sprite-view.tsx";
import { exampleCharacter } from "./fixtures.ts";

// Story 29.2 (#2963; docs/design/definition-authoring-workspace.md#character-overview-in-detail-story-292-2963):
// the Overview's stat pairs, field-level number errors, profile preview states and a full round trip that changes
// only what the author edited.

let renderView: (el: HTMLElement, props: CharacterAuthoringViewProps) => () => void;
let act: (callback: () => void | Promise<void>) => Promise<void> | void;

before(async () => {
  GlobalRegistrator.register();
  ({ act } = await import("preact/test-utils"));
  const [{ createElement, render }, { CharacterAuthoringView }] = await Promise.all([
    import("preact"), import("../dist/character-authoring-view.js"),
  ]);
  renderView = (el, props) => {
    render(createElement(CharacterAuthoringView, props), el);
    return () => render(null, el);
  };
});

after(() => GlobalRegistrator.unregister());

const PATH = "Chrs/hero.tem";
const BINDINGS = ["HeroXp!", "HeroDef!", "HeroFight!", "HeroHp!", "HeroMaxHp!", "HeroName$", "HeroSm!", "HeroSmMax!", "HeroLvl!"];
const RESIDUE = Uint8Array.from([0xde, 0xad, 0xbe, 0xef]);

/** The committed minor-8 character, with nondefault bindings and trailing bytes the editor must keep. */
function customisedCharacter(): { readonly bytes: Uint8Array; readonly model: Character } {
  const read = readCharacter(new BinaryReader(exampleCharacter(), PATH));
  if (!read.ok) throw new Error(read.error.message);
  const model: Character = { ...read.value, variableNames: [...BINDINGS], residue: RESIDUE } as Character;
  const written = writeCharacter(model);
  if (!written.ok) throw new Error(written.error.message);
  return { bytes: written.value, model };
}

function solidBmp(): Uint8Array {
  const pixels = new Uint8Array(4 * 2 * 3).fill(0x80);
  const header = new Uint8Array(54);
  const view = new DataView(header.buffer);
  header.set([0x42, 0x4d]);
  view.setUint32(2, 54 + pixels.length, true);
  view.setUint32(10, 54, true);
  view.setUint32(14, 40, true);
  view.setInt32(18, 4, true);
  view.setInt32(22, 2, true);
  view.setUint16(26, 1, true);
  view.setUint16(28, 24, true);
  view.setUint32(34, pixels.length, true);
  return Uint8Array.from([...header, ...pixels]);
}

async function open(bytes: Uint8Array, extra: Record<string, Uint8Array> = {}, pickAsset?: CharacterAuthoringViewProps["pickAsset"]) {
  const host = createMemoryPlatformServices({ files: { [PATH]: bytes, ...extra } });
  const opened = await openSpriteDocument("character", host.fs, createDocumentIdentity("memory-project", PATH));
  if (!opened.ok) throw new Error("could not open the character");
  const doc: SpriteViewDocument & typeof opened.document = opened.document;
  const el = document.createElement("div");
  document.body.append(el);
  let unmount = (): void => {};
  await act(() => { unmount = renderView(el, { doc, fs: host.fs, capabilities: host.capabilities, onEdited: () => {}, ...(pickAsset === undefined ? {} : { pickAsset }) }); });
  return { host, doc, el, close: () => { unmount(); el.remove(); } };
}

async function settle(): Promise<void> {
  await act(async () => { for (let turn = 0; turn < 40; turn += 1) await Promise.resolve(); });
}

async function type(el: HTMLElement, label: string, value: string, blur = true): Promise<HTMLInputElement> {
  const input = el.querySelector<HTMLInputElement>(`input[aria-label="${label}"]`);
  if (input === null) throw new Error(`No input named ${label}`);
  await act(() => { input.value = value; input.dispatchEvent(new Event("input", { bubbles: true })); });
  if (blur) await act(() => { input.dispatchEvent(new Event("blur", { bubbles: true })); });
  await settle();
  return input;
}

const previewText = (el: HTMLElement): string => el.querySelector(".tkr-character-picture-preview")?.textContent ?? "";

test("starting stats are two tables: vitality with current before maximum, then single starting values", async () => {
  const { el, close } = await open(exampleCharacter());
  const tables = [...el.querySelectorAll<HTMLElement>('.tkr-character-stats [role="group"]')].map((group) => [
    group.getAttribute("aria-label"),
    [...group.querySelectorAll("input")].map((input) => input.getAttribute("aria-label")),
  ]);
  deepEqual(tables, [
    ["Vitality", ["Health (HP)", "Maximum health (max HP)", "Special-move power (SMP)", "Maximum special-move power (max SMP)"]],
    ["Combat & level", ["Fighting power (FP)", "Defence (DP)", "Level", "Experience"]],
  ]);
  close();
});

test("a refused number is explained at its field, keeps the typed text and submits nothing", async () => {
  const { doc, el, close } = await open(exampleCharacter());
  const before = doc.getSnapshot().character!.stats.maxHp;
  const input = await type(el, "Maximum health (max HP)", "-5");
  equal(input.getAttribute("aria-invalid"), "true");
  const message = document.getElementById(input.getAttribute("aria-describedby") ?? "");
  equal(message?.textContent, "Enter a whole number from 0 to 2147483647.");
  equal(input.value, "-5", "the typed text stays for correction");
  equal(doc.getSnapshot().edits.length, 0);
  equal(doc.getSnapshot().character!.stats.maxHp, before);
  // Empty is incomplete, not zero.
  await type(el, "Maximum health (max HP)", "");
  equal(doc.getSnapshot().edits.length, 0);
  await type(el, "Maximum health (max HP)", "99", false);
  equal(input.getAttribute("aria-invalid"), null, "a valid value clears the error as it is typed");
  equal(input.getAttribute("aria-describedby"), null);
  await act(() => { input.dispatchEvent(new Event("blur", { bubbles: true })); });
  await settle();
  equal(doc.getSnapshot().character!.stats.maxHp, 99);
  close();
});

test("the profile preview names its empty, missing, unreadable and shown states", async () => {
  const { doc, el, close } = await open(exampleCharacter(), { "Bitmap/hero.bmp": solidBmp(), "Bitmap/notes.bmp": new TextEncoder().encode("not a bitmap") });
  await type(el, "Profile picture reference", "");
  equal(previewText(el), "No profile picture");
  ok(el.querySelector('[placeholder="No profile picture"]') === null, "the empty portrait has only one cue");
  await type(el, "Profile picture reference", "nobody.bmp");
  ok(previewText(el).includes("Not found in the project: Bitmap/nobody.bmp."), previewText(el));
  equal(doc.getSnapshot().character!.profilePicture, "nobody.bmp", "a missing picture's reference is kept");
  await type(el, "Profile picture reference", "notes.bmp");
  ok(previewText(el).startsWith("Preview unavailable:"), previewText(el));
  await type(el, "Profile picture reference", "hero.bmp");
  ok(previewText(el).includes("4 × 2 profile picture preview."), previewText(el));
  close();
});

test("rename, stat and binding edits survive undo, redo, save and reopen; nothing else changes", async () => {
  const { bytes, model } = customisedCharacter();
  const { host, doc, el, close } = await open(bytes);
  await type(el, "Character name", "Renamed hero");
  deepEqual(doc.getSnapshot().character!.variableNames, BINDINGS, "renaming never regenerates the bindings");
  await type(el, "Health (HP)", "77");
  await type(el, "Level variable", "HeroLevel!");
  equal(doc.getSnapshot().edits.length, 3);
  ok(doc.undo().ok);
  equal(doc.getSnapshot().character!.variableNames[8], "HeroLvl!");
  ok(doc.redo().ok);
  equal(doc.getSnapshot().character!.variableNames[8], "HeroLevel!");
  const saved = await doc.save();
  ok(saved.ok);
  close();

  const stored = await host.fs.readProject("memory-project", PATH);
  if (!stored.ok) throw new Error(stored.error.message);
  const reread = readCharacter(new BinaryReader(stored.value, PATH));
  if (!reread.ok) throw new Error(reread.error.message);
  const expected: Character = {
    ...model,
    name: "Renamed hero",
    stats: { ...model.stats, hp: 77 },
    variableNames: [...BINDINGS.slice(0, 8), "HeroLevel!"],
  } as Character;
  deepEqual(reread.value, expected);
  deepEqual([...reread.value.residue], [...RESIDUE]);

  const reopened = await open(stored.value);
  equal(reopened.el.querySelector<HTMLInputElement>('input[aria-label="Character name"]')?.value, "Renamed hero");
  equal(reopened.el.querySelector<HTMLInputElement>('input[aria-label="Health (HP)"]')?.value, "77");
  equal(reopened.el.querySelector<HTMLInputElement>('input[aria-label="Level variable"]')?.value, "HeroLevel!");
  reopened.close();
});

test("a failed profile pick changes nothing; a chosen one replaces only the profile reference", async () => {
  let fail = true;
  const { doc, el, close } = await open(exampleCharacter(), { "Bitmap/hero.bmp": solidBmp() }, async () => {
    if (fail) throw new Error("The host picker is unavailable.");
    return { chosen: true, reference: "hero.bmp" } as const;
  });
  const before = doc.getSnapshot().character!;
  const choose = el.querySelector<HTMLButtonElement>('button[aria-label="Choose profile bitmap…"]')!;
  await act(() => choose.click());
  await settle();
  equal(doc.getSnapshot().edits.length, 0);
  equal(el.querySelector('[aria-label="Character edit status"]')?.textContent, "The host picker is unavailable.");
  fail = false;
  await act(() => choose.click());
  await settle();
  const after = doc.getSnapshot().character!;
  equal(after.profilePicture, "hero.bmp");
  deepEqual({ ...after, profilePicture: before.profilePicture }, before);
  close();
});
