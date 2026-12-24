import { after, before, test } from "node:test";
import { deepEqual, equal, ok } from "node:assert/strict";
import { GlobalRegistrator } from "@happy-dom/global-registrator";
import { BinaryReader, readItem, writeItem, type Item } from "@tk-reawakened/core";
import { ITEM_SECTIONS, createDocumentIdentity, openSpriteDocument, type SpriteDocumentSnapshot } from "@tk-reawakened/editor-model";
import { createMemoryPlatformServices } from "@tk-reawakened/platform-services/testing";
import type { DefinitionWorkspaceProps } from "../src/definition-workspace.tsx";
import { exampleItem } from "./fixtures.ts";

// Story 29.7 (#1722; docs/design/definition-authoring-workspace.md#item-sections-story-297-1722): item capability
// sections, combinable switches that keep inactive values, reference routes and version refusals.

const PATH = "Item/chest.itm";

let renderWorkspace: (el: HTMLElement, props: DefinitionWorkspaceProps) => () => void;
let act: (callback: () => void | Promise<void>) => Promise<void> | void;
let commandScopeRegistry: (element: Element) => { getCommands(): readonly { id: string; disabledReason?: string }[]; execute(id: string): boolean } | undefined;

before(async () => {
  GlobalRegistrator.register();
  ({ act } = await import("preact/test-utils"));
  const [{ createElement, render }, workspace, scope] = await Promise.all([
    import("preact"), import("../dist/definition-workspace.js"), import("../dist/command-scope.js"),
  ]);
  commandScopeRegistry = scope.commandScopeRegistry as typeof commandScopeRegistry;
  renderWorkspace = (el, props) => {
    render(createElement(workspace.ItemWorkspace, props), el);
    return () => render(null, el);
  };
});

after(() => GlobalRegistrator.unregister());

function itemWithFlags(flags: Partial<Pick<Item, "equipable" | "menuUsable" | "boardUsable" | "battleUsable" | "usedBy">>): Uint8Array {
  const read = readItem(new BinaryReader(exampleItem()));
  if (!read.ok) throw new Error(read.error.message);
  const written = writeItem({ ...read.value, ...flags });
  if (!written.ok) throw new Error(written.error.message);
  return written.value;
}

async function open(bytes: Uint8Array, extra: Partial<DefinitionWorkspaceProps> = {}) {
  const host = createMemoryPlatformServices({ files: { [PATH]: bytes } });
  const opened = await openSpriteDocument("item", host.fs, createDocumentIdentity("memory-project", PATH));
  if (!opened.ok) throw new Error(`could not open ${PATH}`);
  const el = document.createElement("div");
  document.body.append(el);
  let unmount = (): void => {};
  await act(() => {
    unmount = renderWorkspace(el, { doc: opened.document, fs: host.fs, capabilities: host.capabilities, onEdited: () => {}, ...extra });
  });
  return { host, doc: opened.document, el, close: () => { unmount(); el.remove(); } };
}

async function settle(): Promise<void> {
  await act(async () => { for (let turn = 0; turn < 40; turn += 1) await Promise.resolve(); });
}

const tabs = (el: HTMLElement): HTMLButtonElement[] => [...el.querySelectorAll<HTMLButtonElement>('[role="tab"]')];
const selected = (el: HTMLElement): string | undefined => tabs(el).find((tab) => tab.getAttribute("aria-selected") === "true")?.textContent ?? undefined;
const button = (el: HTMLElement, command: string): HTMLButtonElement | null => el.querySelector<HTMLButtonElement>(`[data-command="${command}"]`);
const input = (el: HTMLElement, label: string): HTMLInputElement | null => el.querySelector<HTMLInputElement>(`input[aria-label="${label}"]`);

async function runCommand(el: HTMLElement, command: string): Promise<void> {
  const registry = commandScopeRegistry(el.querySelector(".tkr-definition-workspace")!);
  ok(registry?.getCommands().some((candidate) => candidate.id === command), `${command} is registered`);
  await act(() => { registry!.execute(command); });
  await settle();
}

async function type(el: HTMLElement, label: string, value: string): Promise<HTMLInputElement> {
  const field = input(el, label);
  if (field === null) throw new Error(`No input named ${label}`);
  await act(() => { field.value = value; field.dispatchEvent(new Event("input", { bubbles: true })); });
  await act(() => { field.dispatchEvent(new Event("change", { bubbles: true })); });
  await settle();
  return field;
}

async function check(el: HTMLElement, label: string, checked: boolean): Promise<void> {
  const field = input(el, label);
  if (field === null) throw new Error(`No checkbox named ${label}`);
  await act(() => { field.checked = checked; field.dispatchEvent(new Event("change", { bubbles: true })); });
  await settle();
}

const INVENTORY = itemWithFlags({ boardUsable: 0, equipable: 0, menuUsable: 0, battleUsable: 0 });

test("every item section and capability switch is a registered command", async () => {
  const { el, close } = await open(INVENTORY);
  const registry = commandScopeRegistry(el.querySelector(".tkr-definition-workspace")!);
  const ids = registry!.getCommands().map((command) => command.id);
  for (const section of ITEM_SECTIONS) ok(ids.includes(section.command), section.command);
  for (const id of ["item.toggleEquipable", "item.toggleMenuUsable", "item.toggleBoardUsable", "item.toggleBattleUsable", "item.setEligibilityListed", "item.createReference", "item.openReference"]) {
    ok(ids.includes(id), id);
  }
  deepEqual(tabs(el).map((tab) => tab.textContent), ITEM_SECTIONS.map((section) => section.label));
  equal(selected(el), "Overview");
  ok(input(el, "Item name"));
  ok(input(el, "Buy price"));
  close();
});

test("a capability switch changes only its flag and an inactive section keeps its values", async () => {
  const { doc, el, close } = await open(INVENTORY);
  await act(() => { tabs(el)[2]!.click(); });
  equal(selected(el), "Equipment");
  ok(el.textContent?.includes("Equipable is off"));
  await type(el, "Health (HP)", "10");
  equal(doc.getSnapshot().item?.equipBonus[0], 10, "the bonus is stored");
  await runCommand(el, "item.toggleEquipable");
  equal(doc.getSnapshot().item?.equipable, 1);
  equal(input(el, "Health (HP)")?.disabled, false);
  await runCommand(el, "item.toggleEquipable");
  equal(doc.getSnapshot().item?.equipable, 0);
  equal(doc.getSnapshot().item?.equipBonus[0], 10, "turning the capability off kept the bonus");
  equal(input(el, "Health (HP)")?.disabled, true);
  ok(el.textContent?.includes("Equipable is off"));
  await runCommand(el, "item.toggleEquipable");
  equal(input(el, "Health (HP)")?.value, "10", "re-enabling shows the same value");
  close();
});

test("equipment composes slots, bonuses, programs, the shared animation and eligibility", async () => {
  const picked: string[] = [];
  const opened: string[] = [];
  const { doc, el, close } = await open(INVENTORY, {
    pickAsset: async (request) => {
      picked.push(request.field);
      return { chosen: true, reference: "Prg/equip.prg" };
    },
    open: async (path) => { opened.push(path); return null; },
    canOpen: () => true,
  });
  await runCommand(el, "item.toggleEquipable");
  await act(() => { tabs(el)[2]!.click(); });

  await check(el, "Head slot", true);
  equal(doc.getSnapshot().item?.equipSlots[1], 1);
  await type(el, "Accessory name", "Belt");
  equal(doc.getSnapshot().item?.accessoryName, "Belt");
  await type(el, "Health (HP)", "12");
  equal(doc.getSnapshot().item?.equipBonus[0], 12);

  const choose = button(el, "item.chooseOnEquipProgram");
  ok(choose);
  await act(() => { choose.click(); });
  await settle();
  equal(doc.getSnapshot().item?.onEquipProgram, "Prg/equip.prg");
  equal(picked.length, 1);

  await type(el, "Battle animation", "Misc/lantern.anm");
  equal(doc.getSnapshot().battleAnimations[0], "Misc/lantern.anm", "the equipment control edits the one shared animation field");
  const battleField = input(el, "Battle animation")!;
  await act(() => { battleField.focus(); });
  const openButton = button(el, "item.openReference");
  ok(openButton);
  await act(() => { openButton.click(); });
  await settle();
  equal(opened.length, 1, "the focused reference is opened through the host");
  ok(opened[0]?.toLowerCase().includes("lantern.anm"));

  const eligibility = button(el, "item.setEligibilityListed");
  ok(eligibility);
  equal(eligibility.disabled, true, "limiting to listed characters needs a name first");
  await type(el, "Character slot 1", "Mira");
  equal(doc.getSnapshot().item?.allowedCharacters[1], "Mira");
  await act(() => { eligibility.click(); });
  await settle();
  equal(doc.getSnapshot().item?.usedBy, 1);
  close();
});

test("board and menu/battle uses are independent sections with their own programs and effects", async () => {
  const { doc, el, close } = await open(INVENTORY);
  await runCommand(el, "item.toggleBoardUsable");
  await runCommand(el, "item.toggleMenuUsable");
  await runCommand(el, "item.toggleBattleUsable");

  await act(() => { tabs(el)[3]!.click(); });
  equal(selected(el), "Board");
  ok(!el.textContent?.includes("Board-usable is off"));
  await type(el, "Board program", "Prg/glow.prg");
  await type(el, "Activation program", "Prg/talk.prg");
  equal(doc.getSnapshot().item?.multitaskProgram, "Prg/glow.prg");
  equal(doc.getSnapshot().item?.activationProgram, "Prg/talk.prg");

  await act(() => { tabs(el)[4]!.click(); });
  equal(selected(el), "Uses");
  await type(el, "Menu HP change", "-5");
  await type(el, "Battle HP change", "20");
  equal(doc.getSnapshot().item?.menuUseHp, -5);
  equal(doc.getSnapshot().item?.battleUseHp, 20);

  await runCommand(el, "item.toggleMenuUsable");
  equal(doc.getSnapshot().item?.menuUsable, 0);
  equal(input(el, "Menu HP change")?.disabled, true);
  equal(doc.getSnapshot().item?.menuUseHp, -5, "an inactive menu use keeps its signed effect");
  ok(el.textContent?.includes("Menu-usable is off"));
  await runCommand(el, "item.toggleMenuUsable");
  equal(input(el, "Menu HP change")?.value, "-5");
  close();
});

test("item edits save and reopen with every capability field intact", async () => {
  const { host, doc, el, close } = await open(INVENTORY);
  await type(el, "Item name", "Quest Lantern");
  await runCommand(el, "item.toggleEquipable");
  await runCommand(el, "item.toggleMenuUsable");
  await act(() => { tabs(el)[2]!.click(); });
  await check(el, "Accessory slot", true);
  await type(el, "Defence (DP)", "-2");
  await act(() => { tabs(el)[4]!.click(); });
  await type(el, "Menu SMP change", "12");
  await settle();
  const saved = await doc.save();
  ok(saved.ok, saved.ok ? "" : saved.failure.message);
  const reopened = await openSpriteDocument("item", host.fs, createDocumentIdentity("memory-project", PATH));
  ok(reopened.ok);
  const item: SpriteDocumentSnapshot["item"] = reopened.document.getSnapshot().item;
  ok(item !== null);
  equal(item.name, "Quest Lantern");
  equal(item.equipable, 1);
  equal(item.menuUsable, 1);
  equal(item.equipSlots[7], 1);
  equal(item.equipBonus[1], -2);
  equal(item.menuUseSmp, 12);
  close();
});

test("a board NPC opens on Appearance while the other item sections stay reachable", async () => {
  const { el, close } = await open(itemWithFlags({ boardUsable: 1, equipable: 0, menuUsable: 0, battleUsable: 0 }));
  equal(selected(el), "Appearance");
  deepEqual(tabs(el).map((tab) => tab.textContent), ITEM_SECTIONS.map((section) => section.label));
  await act(() => { tabs(el)[3]!.click(); });
  equal(selected(el), "Board");
  close();
});

test("a cancelled or failed reference route keeps the stored reference and says why", async () => {
  const pickActions: Array<"cancel" | "fail"> = ["cancel", "fail"];
  const { doc, el, close } = await open(INVENTORY, {
    pickAsset: async () => {
      const action = pickActions.shift();
      if (action === "fail") throw new Error("The asset picker could not read the folder.");
      return { chosen: false as const };
    },
    open: async (path) => `${path} is missing.`,
    canOpen: () => true,
  });
  await runCommand(el, "item.toggleEquipable");
  await runCommand(el, "item.showEquipment");
  await type(el, "Equip program", "Prg/keep.prg");
  equal(doc.getSnapshot().item?.onEquipProgram, "Prg/keep.prg");
  const edits = doc.getSnapshot().edits.length;
  const status = (): string => el.querySelector('.tkr-definition-status')?.textContent ?? "";

  const choose = button(el, "item.chooseOnEquipProgram");
  ok(choose);
  await act(() => { choose.click(); });
  await settle();
  equal(doc.getSnapshot().item?.onEquipProgram, "Prg/keep.prg", "a cancelled picker keeps the reference");
  equal(doc.getSnapshot().edits.length, edits, "a cancelled picker adds no edit");

  await act(() => { choose.click(); });
  await settle();
  equal(doc.getSnapshot().item?.onEquipProgram, "Prg/keep.prg", "a failed picker keeps the reference");
  equal(status(), "The asset picker could not read the folder.");

  const field = input(el, "Equip program");
  ok(field);
  await act(() => { field.focus(); });
  const openButton = button(el, "item.openReference");
  ok(openButton);
  await act(() => { openButton.click(); });
  await settle();
  ok(status().includes("Prg/keep.prg is missing."), `the open failure is shown: ${status()}`);
  equal(doc.getSnapshot().item?.onEquipProgram, "Prg/keep.prg");
  close();
});

test("item edits say why they are off while a save runs or a change on disk waits (#5301)", async () => {
  const { host, doc, el, close } = await open(INVENTORY);
  const reasons = (): (string | undefined)[] => commandScopeRegistry(el.querySelector(".tkr-definition-workspace")!)!.getCommands()
    .map((command) => command.disabledReason);
  ok(!reasons().includes("Resolve conflict first"));
  ok(doc.apply({ type: "set-item-text", field: "onEquipProgram", value: "mine.prg" }).ok);
  let saving: Promise<unknown> = Promise.resolve();
  void act(() => { saving = doc.save(); });
  ok(reasons().includes("Saving item"), String(reasons()));
  await act(async () => { await saving; });
  await settle();
  ok(!reasons().includes("Saving item"));
  ok(doc.undo());
  host.seed(PATH, itemWithFlags({ usedBy: 0 }));
  await act(async () => { equal(await doc.checkExternal(), "conflict"); });
  await settle();
  ok(reasons().includes("Resolve conflict first"), String(reasons()));
  close();
});

test("an older item version explains its 16-bit range and submits nothing", async () => {
  const { doc, el, close } = await open(exampleItem(2));
  const before = doc.getSnapshot().item?.buyPrice;
  const field = await type(el, "Buy price", "40000");
  equal(field.getAttribute("aria-invalid"), "true");
  const message = document.getElementById(field.getAttribute("aria-describedby") ?? "");
  equal(message?.textContent, "Enter a whole number from -32768 to 32767.");
  equal(doc.getSnapshot().item?.buyPrice, before);
  equal(doc.getSnapshot().edits.length, 0);
  close();
});

test("New… is offered only for kinds the host can create, and creating stores what it made", async () => {
  const created: Array<{ readonly kind: string; readonly extensions: readonly string[]; readonly field: string }> = [];
  const { doc, el, close } = await open(INVENTORY, {
    referenceCreation: {
      kinds: ["programs"],
      create: async (request) => {
        created.push(request);
        return { created: true as const, reference: "made.prg" };
      },
    },
  });
  await runCommand(el, "item.toggleEquipable");
  await act(() => { tabs(el)[2]!.click(); });

  const equip = input(el, "Equip program")!;
  equal(el.querySelectorAll('[data-command="item.createReference"]').length, 6, "the six program rows offer New…; the animation row does not");
  equal(input(el, "Battle animation")!.closest(".tkr-item-reference")!.querySelector('[data-command="item.createReference"]'), null,
    "the host cannot create an animation, so that row offers no New…");

  await act(() => { equip.focus(); });
  const newButton = equip.closest(".tkr-item-reference")!.querySelector<HTMLButtonElement>('[data-command="item.createReference"]')!;
  await act(() => { newButton.click(); });
  await settle();
  deepEqual(created, [{ kind: "programs", extensions: [".prg"], field: "New item equip program" }]);
  equal(doc.getSnapshot().item?.onEquipProgram, "made.prg", "the created file's reference is stored");
  equal(equip.value, "made.prg");
  close();
});

test("a cancelled or refused reference creation keeps the stored reference", async () => {
  const answers: Array<{ readonly created: false; readonly message?: string }> = [
    { created: false },
    { created: false, message: "The programs folder is read-only." },
  ];
  const { doc, el, close } = await open(INVENTORY, {
    referenceCreation: { kinds: ["programs"], create: async () => answers.shift()! },
  });
  await runCommand(el, "item.toggleEquipable");
  await runCommand(el, "item.showEquipment");
  await type(el, "Equip program", "Prg/keep.prg");
  const edits = doc.getSnapshot().edits.length;
  const status = (): string => el.querySelector('.tkr-definition-status')?.textContent ?? "";
  const equip = input(el, "Equip program")!;
  await act(() => { equip.focus(); });
  const newButton = equip.closest(".tkr-item-reference")!.querySelector<HTMLButtonElement>('[data-command="item.createReference"]')!;

  await act(() => { newButton.click(); });
  await settle();
  equal(doc.getSnapshot().item?.onEquipProgram, "Prg/keep.prg", "a cancelled creation keeps the reference");
  equal(doc.getSnapshot().edits.length, edits, "a cancelled creation adds no edit");

  await act(() => { newButton.click(); });
  await settle();
  equal(doc.getSnapshot().item?.onEquipProgram, "Prg/keep.prg", "a refused creation keeps the reference");
  equal(status(), "The programs folder is read-only.");
  close();
});
