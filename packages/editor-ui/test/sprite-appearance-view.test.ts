import { after, before, test } from "node:test";
import { deepEqual, equal, ok } from "node:assert/strict";
import { readFileSync } from "node:fs";
import { GlobalRegistrator } from "@happy-dom/global-registrator";
import { BinaryReader, readCharacter, readItem, writeCharacter, writeItem, type Character, type Item } from "@tk-reawakened/core";
import { createDocumentIdentity, openSpriteDocument } from "@tk-reawakened/editor-model";
import { createMemoryPlatformServices } from "@tk-reawakened/platform-services/testing";
import type { SpriteViewDocument, SpriteViewProps } from "../src/sprite-view.tsx";
import { exampleCharacter, exampleItem } from "./fixtures.ts";

// Story 29.3 (#2964; docs/design/definition-authoring-workspace.md#character-appearance-in-detail-story-293-2964):
// the stance list and selected detail, view-only selection/playback, the assignment wizard's preview and cancel,
// custom-stance edits, the shared collision/activation pair, and an item without character battle stances.

let renderView: (el: HTMLElement, props: SpriteViewProps) => () => void;
let act: (callback: () => void | Promise<void>) => Promise<void> | void;

before(async () => {
  GlobalRegistrator.register();
  ({ act } = await import("preact/test-utils"));
  const [{ createElement, render }, { SpriteView }] = await Promise.all([
    import("preact"), import("../dist/sprite-view.js"),
  ]);
  renderView = (el, props) => {
    render(createElement(SpriteView, props), el);
    return () => render(null, el);
  };
});

after(() => GlobalRegistrator.unregister());

const PATH = "Chrs/hero.tem";
const ITEM_PATH = "Item/chest.itm";
const ANIMATION = new Uint8Array(readFileSync(new URL("../../../docs/spec/examples/versions/animation/animation_minor3.anm", import.meta.url)));
const TILESET = new Uint8Array(readFileSync(new URL("../../../docs/spec/examples/game/Game/Example/Tiles/village.tst", import.meta.url)));

function characterBytes(): Uint8Array {
  const read = readCharacter(new BinaryReader(exampleCharacter(), PATH));
  if (!read.ok) throw new Error(read.error.message);
  const model: Character = {
    ...read.value,
    movementAnimations: ["anim.anm", ...Array(7).fill("")],
    idleAnimations: Array(8).fill(""),
    battleStances: Array(6).fill(""),
    customStances: [{ handle: "Cast", animation: "" }],
  };
  const written = writeCharacter(model);
  if (!written.ok) throw new Error(written.error.message);
  return written.value;
}

function itemBytes(): Uint8Array {
  const read = readItem(new BinaryReader(exampleItem(), ITEM_PATH));
  if (!read.ok) throw new Error(read.error.message);
  const model: Item = { ...read.value, movementAnimations: ["anim.anm", ...Array(7).fill("")] };
  const written = writeItem(model);
  if (!written.ok) throw new Error(written.error.message);
  return written.value;
}

interface Open {
  readonly doc: SpriteViewDocument;
  readonly el: HTMLElement;
  readonly close: () => void;
}

async function open(kind: "character" | "item", bytes: Uint8Array, extra: Record<string, Uint8Array> = {}): Promise<Open> {
  const path = kind === "character" ? PATH : ITEM_PATH;
  const host = createMemoryPlatformServices({ files: { [path]: bytes, ...extra } });
  const opened = await openSpriteDocument(kind, host.fs, createDocumentIdentity("memory-project", path));
  if (!opened.ok) throw new Error(`could not open ${path}`);
  const el = document.createElement("div");
  document.body.append(el);
  let unmount = (): void => {};
  await act(() => { unmount = renderView(el, { doc: opened.document, fs: host.fs, capabilities: host.capabilities, onEdited: () => {} }); });
  await settle();
  return { doc: opened.document, el, close: () => { unmount(); el.remove(); } };
}

async function settle(turns = 80): Promise<void> {
  await act(async () => { for (let turn = 0; turn < turns; turn += 1) await Promise.resolve(); });
}

function commandButton(el: HTMLElement, id: string): HTMLButtonElement {
  const button = el.querySelector<HTMLButtonElement>(`[data-command="${id}"]`);
  if (button === null) throw new Error(`No command button ${id}`);
  return button;
}

async function clickCommand(el: HTMLElement, id: string): Promise<void> {
  const button = commandButton(el, id);
  await act(() => { button.click(); });
  await settle();
}

function option(el: HTMLElement, stance: string): HTMLButtonElement {
  const found = el.querySelector<HTMLButtonElement>(`[data-stance="${stance}"]`);
  if (found === null) throw new Error(`No stance option ${stance}`);
  return found;
}

async function typeInto(input: HTMLInputElement, value: string): Promise<void> {
  await act(() => {
    input.value = value;
    input.dispatchEvent(new Event("input", { bubbles: true }));
  });
}

test("a character lists its stances and opens walk South without dirtying the document", async () => {
  const view = await open("character", characterBytes(), { "Misc/anim.anm": ANIMATION, "Tiles/village.tst": TILESET });
  try {
    deepEqual([...view.el.querySelectorAll<HTMLElement>(".tkr-sprite-stance-group h3")].map((heading) => heading.textContent), ["Walk", "Idle", "Battle stances", "Custom stances"]);
    equal(view.el.querySelectorAll('[aria-label="Walk stances"] [role="option"]').length, 8);
    equal(view.el.querySelectorAll('[aria-label="Idle stances"] [role="option"]').length, 8);
    equal(view.el.querySelectorAll('[aria-label="Battle stances stances"] [role="option"]').length, 5);
    equal(view.el.querySelectorAll('[aria-label="Custom stances stances"] [role="option"]').length, 1);
    const south = view.el.querySelector<HTMLInputElement>('input[aria-label="South animation file"]');
    ok(south !== null);
    equal(south.value, "anim.anm");
    equal(option(view.el, "walk:0").getAttribute("aria-selected"), "true");
    equal(view.doc.getSnapshot().dirty, false);
    ok(view.el.textContent?.includes("Source: Animation file (.anm)"));
    ok(view.el.textContent?.includes("Frame 1 of"));
  } finally {
    view.close();
  }
});

test("selecting another stance and stepping the preview is view state only", async () => {
  const view = await open("character", characterBytes(), { "Misc/anim.anm": ANIMATION, "Tiles/village.tst": TILESET });
  try {
    const eastField = view.el.querySelector<HTMLInputElement>('input[aria-label="East animation file"]');
    ok(eastField !== null);
    equal(eastField.closest("fieldset")?.hidden, false, "the selected stance's group assignments are visible together");
    const idleGroup = [...view.el.querySelectorAll<HTMLFieldSetElement>("fieldset")].find((fieldset) => fieldset.querySelector("legend")?.textContent === "Directional idle animations");
    ok(idleGroup !== undefined);
    equal(idleGroup.hidden, true, "an unselected group stays hidden");
    await act(() => { option(view.el, "walk:2").click(); });
    await settle();
    equal(eastField.value, "");
    equal(eastField.closest("fieldset")?.hidden, false);
    equal(view.el.querySelector<HTMLInputElement>('input[aria-label="South animation file"]')?.closest("fieldset")?.hidden, false, "directions in the selected group stay editable together");
    equal(option(view.el, "walk:2").getAttribute("aria-selected"), "true");
    // Walk East is unassigned, so its preview is empty and the playback commands stay disabled.
    ok(view.el.textContent?.includes("No animation assigned yet."));
    equal(commandButton(view.el, "sprite.playPreview").disabled, true);
    // A reference to a file that is not in the project is reported as missing; typing alone never writes.
    await typeInto(eastField, "missing.anm");
    await settle();
    ok(view.el.textContent?.includes("Not found in the project: Misc/missing.anm."));
    equal(view.doc.getSnapshot().dirty, false);
    // Selecting South again shows the decoded frames; stepping changes only the preview.
    await act(() => { option(view.el, "walk:0").click(); });
    await settle();
    const next = commandButton(view.el, "sprite.nextFrame");
    equal(next.disabled, false);
    await act(() => { next.click(); });
    await settle();
    ok(view.el.textContent?.includes("Frame 2 of 2"));
    equal(commandButton(view.el, "sprite.playPreview").disabled, false);
    await act(() => { commandButton(view.el, "sprite.playPreview").click(); });
    await settle();
    ok(commandButton(view.el, "sprite.pausePreview") !== null);
    await act(() => { commandButton(view.el, "sprite.pausePreview").click(); });
    equal(view.doc.getSnapshot().dirty, false);
  } finally {
    view.close();
  }
});

test("the walk wizard shows every affected assignment and cancel keeps the originals", async () => {
  const view = await open("character", characterBytes());
  try {
    const before = [...view.doc.getSnapshot().movementAnimations];
    await clickCommand(view.el, "sprite.openAssignmentWizard");
    ok(view.el.textContent?.includes("exactly one *"));
    equal(view.doc.getSnapshot().dirty, false);
    const template = view.el.querySelector<HTMLInputElement>('input[aria-label="Walk filename template"]');
    ok(template !== null);
    await typeInto(template, "hero_*.anm");
    await settle();
    equal(view.el.querySelectorAll(".tkr-sprite-wizard tbody tr").length, 8);
    ok(view.el.textContent?.includes("hero_S.anm"));
    ok(view.el.textContent?.includes("hero_SE.anm"));
    await clickCommand(view.el, "sprite.cancelAssignmentWizard");
    equal(view.el.querySelector(".tkr-sprite-wizard"), null);
    deepEqual([...view.doc.getSnapshot().movementAnimations], before);
    equal(view.doc.getSnapshot().dirty, false);
  } finally {
    view.close();
  }
});

test("applying the walk wizard assigns all eight directions", async () => {
  const view = await open("character", characterBytes());
  try {
    await clickCommand(view.el, "sprite.openAssignmentWizard");
    const template = view.el.querySelector<HTMLInputElement>('input[aria-label="Walk filename template"]');
    ok(template !== null);
    await typeInto(template, "hero_*.anm");
    await clickCommand(view.el, "sprite.applyAssignmentWizard");
    deepEqual([...view.doc.getSnapshot().movementAnimations], ["hero_S.anm", "hero_N.anm", "hero_E.anm", "hero_W.anm", "hero_NW.anm", "hero_NE.anm", "hero_SW.anm", "hero_SE.anm"]);
    equal(view.el.querySelector(".tkr-sprite-wizard"), null);
    equal(view.doc.getSnapshot().dirty, true);
  } finally {
    view.close();
  }
});

test("custom stances are created, renamed and deleted through commands", async () => {
  const view = await open("character", characterBytes());
  try {
    equal(view.doc.getSnapshot().customStances.length, 1);
    const newName = view.el.querySelector<HTMLInputElement>('input[id$="-new-stance"]');
    ok(newName !== null);
    await typeInto(newName, "Hex");
    await clickCommand(view.el, "sprite.createCustomStance");
    equal(view.doc.getSnapshot().customStances.length, 2);
    equal(view.doc.getSnapshot().customStances[1]?.handle, "Hex");
    await act(() => { option(view.el, "custom:1").click(); });
    await settle();
    const rename = view.el.querySelector<HTMLInputElement>('[data-stance="custom:1"] input[id*="-stance-name"]');
    ok(rename !== null);
    equal(rename.value, "Hex");
    await typeInto(rename, "Curse");
    await act(() => { rename.dispatchEvent(new Event("blur", { bubbles: true })); });
    await settle();
    equal(view.doc.getSnapshot().customStances[1]?.handle, "Curse");
    const deleteStance = view.el.querySelector<HTMLButtonElement>('[data-stance="custom:1"] [data-command="sprite.deleteCustomStance"]');
    ok(deleteStance !== null);
    await act(() => { deleteStance.click(); });
    await settle();
    equal(view.doc.getSnapshot().customStances.length, 1);
    equal(view.doc.getSnapshot().customStances[0]?.handle, "Cast");
  } finally {
    view.close();
  }
});

test("an item shows walk, idle and custom stances and never character battle stances", async () => {
  const view = await open("item", itemBytes(), { "Misc/anim.anm": ANIMATION, "Tiles/village.tst": TILESET });
  try {
    deepEqual([...view.el.querySelectorAll<HTMLElement>(".tkr-sprite-stance-group h3")].map((heading) => heading.textContent), ["Walk", "Idle", "Custom stances"]);
    equal(view.el.querySelector('[aria-label="Battle stances stances"]'), null);
    ok(view.el.textContent?.includes("Movement timing"));
    ok(view.el.textContent?.includes("Collision and activation bases"));
  } finally {
    view.close();
  }
});

test("the numeric table edits the chosen polygon and the collision/activation pair stays distinct", async () => {
  const view = await open("character", characterBytes());
  try {
    await clickCommand(view.el, "sprite.selectActivationBase");
    const caption = (): string | null => view.el.querySelector("table caption")?.textContent ?? null;
    equal(caption(), "Activation polygon points");
    const firstX = (): HTMLInputElement => view.el.querySelector<HTMLInputElement>("table tbody tr input[type=number]")!;
    await act(() => {
      firstX().value = "21";
      firstX().dispatchEvent(new Event("change", { bubbles: true }));
    });
    await settle();
    equal(view.doc.getSnapshot().vectorBases?.[1]?.points[0]?.x, 21);
    const collisionX = view.doc.getSnapshot().vectorBases?.[0]?.points[0]?.x;
    await clickCommand(view.el, "sprite.selectCollisionBase");
    equal(caption(), "Collision polygon points");
    await act(() => {
      firstX().value = "7";
      firstX().dispatchEvent(new Event("change", { bubbles: true }));
    });
    await settle();
    equal(view.doc.getSnapshot().vectorBases?.[0]?.points[0]?.x, 7);
    equal(view.doc.getSnapshot().vectorBases?.[1]?.points[0]?.x, 21);
    ok(collisionX !== undefined);
    await clickCommand(view.el, "sprite.useSmallShape");
    deepEqual(view.doc.getSnapshot().vectorBases?.[0]?.points, [{ x: -15, y: -15 }, { x: 15, y: -15 }, { x: 15, y: 0 }, { x: -15, y: 0 }]);
    equal(view.doc.getSnapshot().vectorBases?.[1]?.points[0]?.x, 21, "the other polygon is untouched");
  } finally {
    view.close();
  }
});

test("arrow keys move between stances and show the focused stance's detail", async () => {
  const view = await open("character", characterBytes());
  try {
    const list = view.el.querySelector<HTMLElement>('[aria-label="Walk stances"]');
    ok(list !== null);
    const south = option(view.el, "walk:0");
    await act(() => south.focus());
    await act(() => { list.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowDown", bubbles: true })); });
    await settle();
    equal(option(view.el, "walk:1").getAttribute("aria-selected"), "true");
    equal(view.el.querySelector<HTMLInputElement>('input[aria-label="North animation file"]')?.closest("fieldset")?.hidden, false);
    await act(() => { list.dispatchEvent(new KeyboardEvent("keydown", { key: "End", bubbles: true })); });
    await settle();
    equal(option(view.el, "walk:7").getAttribute("aria-selected"), "true");
    equal(view.el.querySelector<HTMLInputElement>('input[aria-label="South-east animation file"]')?.closest("fieldset")?.hidden, false);
    equal(view.doc.getSnapshot().dirty, false);
  } finally {
    view.close();
  }
});
