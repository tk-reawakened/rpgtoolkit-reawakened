import { after, before, test } from "node:test";
import { deepEqual, equal, ok } from "node:assert/strict";
import { GlobalRegistrator } from "@happy-dom/global-registrator";
import { createDocumentIdentity, createPendingEdits, openSpriteDocument, type ApplyResult, type ExternalCheck, type PickOutcome, type SpriteCommand } from "@tk-reawakened/editor-model";
import { BinaryReader, readCharacter, writeCharacter } from "@tk-reawakened/core";
import { createMemoryPlatformServices } from "@tk-reawakened/platform-services/testing";
import type { SpriteViewDocument } from "../src/sprite-view.tsx";
import type { CharacterAuthoringViewProps } from "../src/character-authoring-view.tsx";
import { exampleCharacter, exampleItem } from "./fixtures.ts";

let renderView: (el: HTMLElement, props: CharacterAuthoringViewProps) => () => void;
let act: (callback: () => void | Promise<void>) => Promise<void> | void;

before(async () => {
  GlobalRegistrator.register();
  // Preact binds its event system to the host DOM, so import it only after happy-dom is installed.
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

interface Setup {
  readonly doc: SpriteViewDocument;
  readonly el: HTMLElement;
  readonly unmount: () => void;
  readonly writeExternalAndCheck: (bytes: Uint8Array) => Promise<ExternalCheck>;
}

async function setup(
  bytes: Uint8Array = exampleCharacter(),
  services: Pick<CharacterAuthoringViewProps, "pickAsset" | "pendingEdits" | "open" | "canOpen"> = {},
  files: Readonly<Record<string, Uint8Array>> = {},
): Promise<Setup> {
  const host = createMemoryPlatformServices({ files: { "Chrs/hero.tem": bytes, ...files } });
  const opened = await openSpriteDocument("character", host.fs, createDocumentIdentity("memory-project", "Chrs/hero.tem"));
  if (!opened.ok) throw new Error(`could not open character: ${JSON.stringify(opened.error)}`);
  const el = document.createElement("div");
  document.body.append(el);
  let unmount = (): void => {};
  await act(() => { unmount = renderView(el, { doc: opened.document, fs: host.fs, capabilities: host.capabilities, onEdited: () => {}, ...services }); });
  const writeExternalAndCheck = async (bytes: Uint8Array): Promise<ExternalCheck> => {
    const written = await host.fs.writeProject("memory-project", "Chrs/hero.tem", bytes);
    if (!written.ok) throw new Error(`could not replace the fixture: ${written.error.message}`);
    return opened.document.checkExternal();
  };
  return { doc: opened.document, el, unmount, writeExternalAndCheck };
}

async function editInput(el: HTMLElement, label: string, value: string): Promise<void> {
  const input = el.querySelector<HTMLInputElement>(`input[aria-label="${label}"]`);
  if (input === null) throw new Error(`No input named ${label}`);
  await act(() => {
    input.value = value;
    input.dispatchEvent(new Event("input", { bubbles: true }));
  });
  await act(() => { input.dispatchEvent(new Event("blur", { bubbles: true })); });
}

async function clickButton(el: HTMLElement, label: string): Promise<void> {
  const button = el.querySelector<HTMLButtonElement>(`button[aria-label="${label}"]`);
  if (button === null) throw new Error(`No button named ${label}`);
  await act(() => button.click());
}

async function settle(): Promise<void> {
  await act(async () => {
    for (let turn = 0; turn < 40; turn += 1) await Promise.resolve();
  });
}

interface Deferred<T> {
  readonly promise: Promise<T>;
  resolve(value: T): void;
}

function deferred<T>(): Deferred<T> {
  let complete: ((value: T) => void) | null = null;
  const promise = new Promise<T>((resolve) => { complete = resolve; });
  return {
    promise,
    resolve(value) {
      if (complete === null) throw new Error("deferred promise resolver is not ready");
      complete(value);
    },
  };
}

test("character authoring edits bindings, starting stats, picture, move conditions, equipment and progression", async () => {
  const setupView = await setup();
  try {
    const unavailablePicker = setupView.el.querySelector<HTMLButtonElement>('button[aria-label="Choose profile bitmap…"]');
    ok(unavailablePicker);
    equal(unavailablePicker.disabled, true);
    ok(setupView.el.textContent?.includes("Type a reference"));
    await editInput(setupView.el, "Character name", "Ariadne");
    await editInput(setupView.el, "Experience variable", "Hero[experience]!");
    await editInput(setupView.el, "Health (HP)", "125");
    await editInput(setupView.el, "Profile picture reference", "hero.bmp");
    await editInput(setupView.el, "Special-move category", "Arts");
    await editInput(setupView.el, "Experience for first level-up", "300");
    await editInput(setupView.el, "Level-up program", "level-up.rnc");
    const specialMoves = setupView.el.querySelector<HTMLSelectElement>('select[aria-label="Character has special moves"]');
    ok(specialMoves);
    const specialMovesValue = setupView.doc.getSnapshot().character?.hasSpecialMoves === 0 ? "1" : "0";
    await act(() => {
      specialMoves.value = specialMovesValue;
      specialMoves.dispatchEvent(new Event("change", { bubbles: true }));
    });
    const levelUpType = setupView.el.querySelector<HTMLSelectElement>('select[aria-label="Level-up type"]');
    ok(levelUpType);
    const levelUpTypeValue = setupView.doc.getSnapshot().character?.levelUpType === 0 ? "1" : "0";
    await act(() => {
      levelUpType.value = levelUpTypeValue;
      levelUpType.dispatchEvent(new Event("change", { bubbles: true }));
    });
    await editInput(setupView.el, "Accessory 1 slot name", "Ring");
    await editInput(setupView.el, "Maximum level (0 disables progression)", "80");
    await editInput(setupView.el, "HP increase per level", "7");

    const moveSlot = setupView.el.querySelector<HTMLSelectElement>('select[aria-label="Special-move slot"]');
    ok(moveSlot);
    // The editor's own slot range: a move bound at stored slot 0 would never be reachable here.
    const moveSlotValues = [...moveSlot.options].map((option) => option.value);
    equal(moveSlotValues[0], "1", "the first editable special-move slot is 1");
    equal(moveSlotValues.at(-1), "200", "the last editable special-move slot is 200");
    equal(moveSlotValues.includes("0"), false, "stored slot 0 is not offered");
    await act(() => {
      moveSlot.value = "12";
      moveSlot.dispatchEvent(new Event("change", { bubbles: true }));
    });
    await editInput(setupView.el, "Special-move file", "meteor.spc");
    await editInput(setupView.el, "Minimum experience", "900");
    await editInput(setupView.el, "Minimum level", "9");
    await editInput(setupView.el, "Condition variable", "Quest[meteor]!");
    await editInput(setupView.el, "Required variable value", "ready");
    const saveMove = [...setupView.el.querySelectorAll<HTMLButtonElement>("button")].find((button) => button.textContent === "Apply special-move slot 12");
    ok(saveMove);
    await act(() => saveMove.click());
    await settle();

    const bodySlot = setupView.el.querySelector<HTMLInputElement>('input[aria-label="Head body slot used"]');
    ok(bodySlot);
    await act(() => {
      bodySlot.checked = true;
      bodySlot.dispatchEvent(new Event("change", { bubbles: true }));
    });
    await settle();

    const edited = setupView.doc.getSnapshot().character;
    ok(edited);
    equal(edited.specialMoveCategory, "Arts");
    equal(edited.hasSpecialMoves, Number(specialMovesValue));
    equal(edited.firstLevelExp, 300);
    equal(edited.levelUpProgram, "level-up.rnc");
    equal(edited.levelUpType, Number(levelUpTypeValue));
    equal(edited.name, "Ariadne");
    equal(edited.variableNames[0], "Hero[experience]!");
    equal(edited.stats.hp, 125);
    equal(edited.profilePicture, "hero.bmp");
    deepEqual(edited.specialMoves[12], { file: "meteor.spc", minExp: 900, minLevel: 9, condVar: "Quest[meteor]!", condValue: "ready" });
    equal(edited.accessorySlots[1], "Ring");
    equal(edited.bodySlots[1], 1);
    equal(edited.maxLevel, 80);
    equal(edited.levelIncreases[0], 7);
    ok(setupView.doc.getSnapshot().edits.some((edit) => edit.command.type === "set-character-move-fields"));
  } finally {
    setupView.unmount();
    setupView.el.remove();
  }
});
test("project asset pickers leave cancelled references unchanged; a host without an opener disables the linked visits (#2609)", async () => {
  const requests: Array<Parameters<NonNullable<CharacterAuthoringViewProps["pickAsset"]>>[0]> = [];
  const outcomes: PickOutcome[] = [
    { chosen: false },
    { chosen: true, reference: "hero.bmp" },
    { chosen: true, reference: "portrait.tan" },
    { chosen: true, reference: "levelup.prg" },
    { chosen: true, reference: "meteor.spc" },
  ];
  const setupView = await setup(exampleCharacter(), {
    pickAsset: async (request) => {
      requests.push(request);
      const outcome = outcomes.shift();
      if (outcome === undefined) throw new Error("unexpected asset picker request");
      return outcome;
    },
  });
  try {
    const initialPicture = setupView.doc.getSnapshot().character?.profilePicture;
    await clickButton(setupView.el, "Choose profile bitmap…");
    await settle();
    equal(setupView.doc.getSnapshot().character?.profilePicture, initialPicture);

    await clickButton(setupView.el, "Choose profile bitmap…");
    await settle();
    equal(setupView.doc.getSnapshot().character?.profilePicture, "hero.bmp");
    await clickButton(setupView.el, "Choose profile tile…");
    await settle();
    equal(setupView.doc.getSnapshot().character?.profilePicture, "portrait.tan");
    await clickButton(setupView.el, "Choose level-up program");
    await settle();
    equal(setupView.doc.getSnapshot().character?.levelUpProgram, "levelup.prg");
    const slot = setupView.el.querySelector<HTMLSelectElement>('select[aria-label="Special-move slot"]');
    ok(slot);
    await act(() => {
      slot.value = "12";
      slot.dispatchEvent(new Event("change", { bubbles: true }));
    });
    await clickButton(setupView.el, "Choose special-move file…");
    await settle();
    equal(setupView.el.querySelector<HTMLInputElement>('input[aria-label="Special-move file"]')?.value, "meteor.spc");
    await clickButton(setupView.el, "Apply special-move slot 12");
    await settle();
    equal(setupView.doc.getSnapshot().character?.specialMoves[12]?.file, "meteor.spc");

    // Both linked references are real commands (#2609). A host without an opener disables them and says why in the
    // palette; the working visit is proved by the next test and by the browser acceptance.
    const levelUpOpen = setupView.el.querySelector<HTMLButtonElement>('button[aria-label="Open level-up program"]');
    const moveOpen = setupView.el.querySelector<HTMLButtonElement>('button[aria-label="Open special-move file"]');
    ok(levelUpOpen, "the level-up program has an Open action");
    ok(moveOpen, "the special-move slot has an Open action");
    equal(levelUpOpen.disabled, true, "a host with no opener cannot open the level-up program");
    equal(moveOpen.disabled, true, "a host with no opener cannot open the special-move file");
    equal(setupView.el.querySelector('[aria-label="Linked authoring availability"]'), null);

    deepEqual(requests.map(({ kind, extensions }) => ({ kind, extensions })), [
      { kind: "bitmaps", extensions: [".bmp", ".png", ".jpg", ".gif", ".tbm"] },
      { kind: "bitmaps", extensions: [".bmp", ".png", ".jpg", ".gif", ".tbm"] },
      { kind: "tiles", extensions: [".tan", ".gph"] },
      { kind: "programs", extensions: [".prg"] },
      { kind: "specialMoves", extensions: [".spc"] },
    ]);
  } finally {
    setupView.unmount();
    setupView.el.remove();
  }
});

test("the character's linked level-up program and special-move file open through the host (#2609)", async () => {
  const opened: string[] = [];
  let refusal: string | null = null;
  const setupView = await setup(exampleCharacter(), {
    open: async (path) => {
      opened.push(path);
      return refusal;
    },
  });
  try {
    await editInput(setupView.el, "Level-up program", "levelup.prg");
    await settle();
    await clickButton(setupView.el, "Open level-up program");
    await settle();
    deepEqual(opened, ["Prg/levelup.prg"], "the level-up program opens at the project path its reference names");

    // A reference that is not a program is refused in the view instead of opening the wrong document.
    await editInput(setupView.el, "Level-up program", "not-a-program.spc");
    await settle();
    const wrongKind = setupView.el.querySelector<HTMLButtonElement>('button[aria-label="Open level-up program"]');
    ok(wrongKind);
    equal(wrongKind.disabled, true, "a .spc reference is not a level-up program");
    await act(() => wrongKind.click());
    await settle();
    deepEqual(opened, ["Prg/levelup.prg"], "a refused reference never reaches the host");

    await editInput(setupView.el, "Level-up program", "levelup.prg");
    await settle();

    // The Moves section opens the selected slot's stored file, not an unapplied draft.
    const slot = setupView.el.querySelector<HTMLSelectElement>('select[aria-label="Special-move slot"]');
    ok(slot);
    await act(() => {
      slot.value = "12";
      slot.dispatchEvent(new Event("change", { bubbles: true }));
    });
    await editInput(setupView.el, "Special-move file", "meteor.spc");
    await clickButton(setupView.el, "Apply special-move slot 12");
    await settle();
    await clickButton(setupView.el, "Open special-move file");
    await settle();
    deepEqual(opened, ["Prg/levelup.prg", "SpcMove/meteor.spc"], "the selected slot's special-move file opens");

    // A missing target (or any host refusal) is reported and leaves the stored reference alone.
    refusal = "Game/Example/Prg/levelup.prg is not in the project, so there is nothing to visit.";
    await clickButton(setupView.el, "Open level-up program");
    await settle();
    equal(setupView.el.querySelector('[aria-label="Character edit status"]')?.textContent, refusal);
    equal(setupView.doc.getSnapshot().character?.levelUpProgram, "levelup.prg");
  } finally {
    setupView.unmount();
    setupView.el.remove();
  }
});

test("an asset picker result cannot replace a reference typed while the picker is open", async () => {
  const gate = deferred<PickOutcome>();
  const setupView = await setup(exampleCharacter(), { pickAsset: () => gate.promise });
  try {
    await clickButton(setupView.el, "Choose profile bitmap…");
    await editInput(setupView.el, "Profile picture reference", "typed-while-open.bmp");
    await act(() => gate.resolve({ chosen: true, reference: "picked.bmp" }));
    await settle();
    equal(setupView.doc.getSnapshot().character?.profilePicture, "typed-while-open.bmp");
    equal(setupView.el.querySelector<HTMLInputElement>('input[aria-label="Profile picture reference"]')?.value, "typed-while-open.bmp");
  } finally {
    setupView.unmount();
    setupView.el.remove();
  }
});


test("a delayed acknowledgement preserves a newer character draft and distinct field edits", async () => {
  const setupView = await setup();
  try {
    const originalApply = setupView.doc.apply.bind(setupView.doc);
    const acknowledgements: Array<() => void> = [];
    setupView.doc.apply = (command: SpriteCommand): ApplyResult | Promise<ApplyResult> => {
      const gate = deferred<ApplyResult>();
      acknowledgements.push(() => { void Promise.resolve(originalApply(command)).then(gate.resolve); });
      return gate.promise;
    };
    await editInput(setupView.el, "Character name", "First name");
    await settle();
    if (acknowledgements.length === 0) throw new Error("the character edit was not submitted");
    await act(() => {
      const name = setupView.el.querySelector<HTMLInputElement>('input[aria-label="Character name"]');
      ok(name);
      name.value = "Newer draft";
      name.dispatchEvent(new Event("input", { bubbles: true }));
    });
    const finish = acknowledgements.shift();
    if (finish === undefined) throw new Error("the character edit was not waiting for acknowledgement");
    await act(() => finish());
    await settle();
    equal(setupView.doc.getSnapshot().character?.name, "First name");
    equal(setupView.el.querySelector<HTMLInputElement>('input[aria-label="Character name"]')?.value, "Newer draft");

    setupView.doc.apply = (command: SpriteCommand): ApplyResult | Promise<ApplyResult> => Promise.resolve(originalApply(command));
    await editInput(setupView.el, "Health (HP)", "123");
    await settle();
    equal(setupView.doc.getSnapshot().character?.name, "First name");
    equal(setupView.doc.getSnapshot().character?.stats.hp, 123);
  } finally {
    setupView.unmount();
    setupView.el.remove();
  }
});

test("special-move edits submitted before acknowledgements compose independently edited fields", async () => {
  const setupView = await setup();
  try {
    const initialMove = setupView.doc.getSnapshot().character?.specialMoves[12];
    if (initialMove === undefined) throw new Error("character move slot 12 is missing");
    const applyOriginal = setupView.doc.apply.bind(setupView.doc);
    const acknowledgements: Array<() => void> = [];
    setupView.doc.apply = (command: SpriteCommand): ApplyResult | Promise<ApplyResult> => {
      const gate = deferred<ApplyResult>();
      acknowledgements.push(() => { void Promise.resolve(applyOriginal(command)).then(gate.resolve); });
      return gate.promise;
    };
    const slot = setupView.el.querySelector<HTMLSelectElement>('select[aria-label="Special-move slot"]');
    ok(slot);
    await act(() => {
      slot.value = "12";
      slot.dispatchEvent(new Event("change", { bubbles: true }));
    });
    await editInput(setupView.el, "Special-move file", "meteor.spc");
    const save = (): void => {
      const button = [...setupView.el.querySelectorAll<HTMLButtonElement>("button")].find((candidate) => candidate.textContent === "Apply special-move slot 12");
      if (button === undefined) throw new Error("special-move save button was not rendered");
      button.click();
    };
    await act(save);
    await settle();
    equal(acknowledgements.length, 1);

    await editInput(setupView.el, "Condition variable", "Quest[meteor]!");
    await act(save);
    equal(acknowledgements.length, 2, "the second accepted move command is submitted without waiting for the first acknowledgement");
    const first = acknowledgements.shift();
    if (first === undefined) throw new Error("the first move command is not waiting for acknowledgement");
    await act(() => first());
    await settle();
    equal(setupView.doc.getSnapshot().character?.specialMoves[12]?.file, "meteor.spc");
    equal(acknowledgements.length, 1);

    const second = acknowledgements.shift();
    if (second === undefined) throw new Error("the second move command was not submitted");
    await act(() => second());
    await settle();
    deepEqual(setupView.doc.getSnapshot().character?.specialMoves[12], {
      ...initialMove, file: "meteor.spc", condVar: "Quest[meteor]!",
    });
  } finally {
    setupView.unmount();
    setupView.el.remove();
  }
});

test("discrete controls submit every latest choice while earlier acknowledgements are held", async () => {
  const setupView = await setup();
  try {
    const initial = setupView.doc.getSnapshot().character;
    if (initial === null) throw new Error("character fields are missing");
    const initialMovesEnabled = initial.hasSpecialMoves;
    const initialBodySlot = initial.bodySlots[1] ?? 0;
    const initialLevelUpType = initial.levelUpType;
    const applyOriginal = setupView.doc.apply.bind(setupView.doc);
    const acknowledgements: Array<() => void> = [];
    setupView.doc.apply = (command: SpriteCommand): ApplyResult | Promise<ApplyResult> => {
      const result = Promise.resolve(applyOriginal(command));
      const gate = deferred<ApplyResult>();
      acknowledgements.push(() => { void result.then(gate.resolve); });
      return gate.promise;
    };

    const changeSelect = async (label: string, value: number): Promise<void> => {
      const select = setupView.el.querySelector<HTMLSelectElement>(`select[aria-label="${label}"]`);
      if (select === null) throw new Error(`No select named ${label}`);
      await act(() => {
        select.value = String(value);
        select.dispatchEvent(new Event("change", { bubbles: true }));
      });
    };
    const movesFirst = initialMovesEnabled === 0 ? 1 : 0;
    await changeSelect("Character has special moves", movesFirst);
    await changeSelect("Character has special moves", initialMovesEnabled);
    const bodyInput = setupView.el.querySelector<HTMLInputElement>('input[aria-label="Head body slot used"]');
    ok(bodyInput);
    const bodyFirst = initialBodySlot === 0 ? 1 : 0;
    await act(() => {
      bodyInput.checked = bodyFirst !== 0;
      bodyInput.dispatchEvent(new Event("change", { bubbles: true }));
    });
    await act(() => {
      bodyInput.checked = initialBodySlot !== 0;
      bodyInput.dispatchEvent(new Event("change", { bubbles: true }));
    });
    const levelTypeFirst = initialLevelUpType === 0 ? 1 : 0;
    await changeSelect("Level-up type", levelTypeFirst);
    await changeSelect("Level-up type", initialLevelUpType);
    await settle();
    equal(acknowledgements.length, 6, "all accepted discrete commands reached the document while acknowledgements were held");

    for (let index = 0; index < 6; index += 1) {
      const acknowledge = acknowledgements.shift();
      if (acknowledge === undefined) throw new Error(`discrete command ${index + 1} was not waiting for acknowledgement`);
      await act(() => acknowledge());
      await settle();
    }
    equal(setupView.doc.getSnapshot().character?.hasSpecialMoves, initialMovesEnabled);
    equal(setupView.doc.getSnapshot().character?.bodySlots[1], initialBodySlot);
    equal(setupView.doc.getSnapshot().character?.levelUpType, initialLevelUpType);
  } finally {
    setupView.unmount();
    setupView.el.remove();
  }
});


test("conflict reload clears character drafts and invalidates in-flight character commands", async () => {
  const setupView = await setup();
  try {
    const initialMove = setupView.doc.getSnapshot().character?.specialMoves[12];
    if (initialMove === undefined) throw new Error("character move slot 12 is missing");
    const local = await setupView.doc.apply({ type: "set-character-text", field: "name", value: "Local edit" });
    ok(local.ok);

    const externalHost = createMemoryPlatformServices({ files: { "Chrs/remote.tem": exampleCharacter() } });
    const external = await openSpriteDocument("character", externalHost.fs, createDocumentIdentity("memory-project", "Chrs/remote.tem"));
    if (!external.ok) throw new Error("could not open the external character fixture");
    const externalRename = external.document.apply({ type: "set-character-text", field: "name", value: "Disk version" });
    ok(externalRename.ok);
    const externalBytes = external.document.serialize();

    const applyOriginal = setupView.doc.apply.bind(setupView.doc);
    const acknowledgements: Array<() => void> = [];
    setupView.doc.apply = (command: SpriteCommand): ApplyResult | Promise<ApplyResult> => {
      const result = Promise.resolve(applyOriginal(command));
      const gate = deferred<ApplyResult>();
      acknowledgements.push(() => { void result.then(gate.resolve); });
      return gate.promise;
    };
    const slot = setupView.el.querySelector<HTMLSelectElement>('select[aria-label="Special-move slot"]');
    ok(slot);
    await act(() => {
      slot.value = "12";
      slot.dispatchEvent(new Event("change", { bubbles: true }));
    });
    await editInput(setupView.el, "Special-move file", "stale.spc");
    const saveMove = (): void => {
      const button = [...setupView.el.querySelectorAll<HTMLButtonElement>("button")].find((candidate) => candidate.textContent === "Apply special-move slot 12");
      if (button === undefined) throw new Error("special-move save button was not rendered");
      button.click();
    };
    await act(saveMove);
    await settle();
    await editInput(setupView.el, "Condition variable", "stale-condition");
    await act(saveMove);

    equal(setupView.doc.getSnapshot().character?.specialMoves[12]?.file, "stale.spc");
    equal(setupView.doc.getSnapshot().character?.specialMoves[12]?.condVar, "stale-condition");
    equal(await setupView.writeExternalAndCheck(externalBytes), "conflict");
    await act(async () => {
      const result = await setupView.doc.resolveConflict("reload");
      ok(result.ok);
    });
    await settle();
    const pendingAcknowledgements = acknowledgements.splice(0);
    for (const acknowledge of pendingAcknowledgements) await act(() => acknowledge());
    await settle();
    equal(setupView.doc.getSnapshot().character?.name, "Disk version");
    deepEqual(setupView.doc.getSnapshot().character?.specialMoves[12], initialMove);
    equal(setupView.el.querySelector<HTMLInputElement>('input[aria-label="Special-move file"]')?.value, initialMove.file);
    equal(setupView.el.querySelector<HTMLInputElement>('input[aria-label="Condition variable"]')?.value, initialMove.condVar);
  } finally {
    setupView.unmount();
    setupView.el.remove();
  }
});

test("numeric fields reject values outside their on-disk integer widths before applying", async () => {
  const standard = await setup();
  try {
    const initialHp = standard.doc.getSnapshot().character?.stats.hp;
    if (initialHp === undefined) throw new Error("character HP stat is missing");
    await editInput(standard.el, "Health (HP)", "2147483648");
    await settle();
    equal(standard.doc.getSnapshot().character?.stats.hp, initialHp);
    equal(standard.doc.getSnapshot().edits.length, 0);
    ok(standard.el.querySelector('[aria-label="Character edit status"]')?.textContent?.includes("whole number"));
  } finally {
    standard.unmount();
    standard.el.remove();
  }

  const minorThree = await setup(exampleCharacter(3));
  try {
    const firstLevelExp = minorThree.doc.getSnapshot().character?.firstLevelExp;
    if (firstLevelExp === undefined) throw new Error("first-level experience is missing");
    await editInput(minorThree.el, "Experience for first level-up", "128");
    await settle();
    equal(minorThree.doc.getSnapshot().character?.firstLevelExp, firstLevelExp);
    equal(minorThree.doc.getSnapshot().edits.length, 0);
    ok(minorThree.el.querySelector('[aria-label="Character edit status"]')?.textContent?.includes("0 to 127"));
  } finally {
    minorThree.unmount();
    minorThree.el.remove();
  }
});

test("runtime progression ranges reject negative stat and growth edits", async () => {
  const setupView = await setup();
  try {
    const labels = [
      "Experience",
      "Level",
      "Experience for first level-up",
      "Experience increase per level",
      "Maximum level (0 disables progression)",
      "HP increase per level",
      "DP increase per level",
      "FP increase per level",
      "SMP increase per level",
    ];
    for (const label of labels) {
      const input = setupView.el.querySelector<HTMLInputElement>(`input[aria-label="${label}"]`);
      ok(input);
      equal(input.min, "0");
      await editInput(setupView.el, label, "-1");
      await settle();
      ok(setupView.el.querySelector('[aria-label="Character edit status"]')?.textContent?.includes("0 to"));
      equal(setupView.doc.getSnapshot().edits.length, 0);
    }
  } finally {
    setupView.unmount();
    setupView.el.remove();
  }
});

test("items expose no character-only authoring fields", async () => {
  const host = createMemoryPlatformServices({ files: { "Item/chest.itm": exampleItem() } });
  const opened = await openSpriteDocument("item", host.fs, createDocumentIdentity("memory-project", "Item/chest.itm"));
  if (!opened.ok) throw new Error(`could not open item: ${JSON.stringify(opened.error)}`);
  const el = document.createElement("div");
  document.body.append(el);
  let unmount = (): void => {};
  try {
    await act(() => { unmount = renderView(el, { doc: opened.document, fs: host.fs, capabilities: host.capabilities, onEdited: () => {} }); });
    equal(el.querySelector("fieldset"), null);
    equal(el.textContent?.includes("no character-only fields"), true);
  } finally {
    unmount();
    el.remove();
  }
});

test("explicit settlement applies a still-focused character field draft", async () => {
  const pendingEdits = createPendingEdits();
  const setupView = await setup(exampleCharacter(), { pendingEdits });
  try {
    const input = setupView.el.querySelector<HTMLInputElement>('input[aria-label="Character name"]');
    ok(input);
    await act(() => {
      input.focus();
      input.value = "Grace Hopper";
      input.dispatchEvent(new Event("input", { bubbles: true }));
    });
    await settle();
    equal(setupView.doc.getSnapshot().character?.name === "Ada Lovelace", false, "typing alone leaves a draft");
    ok(pendingEdits.holdsDraft(), "the focused value is not yet part of the document");
    const outcome = await pendingEdits.settle("explicit");
    ok(outcome.ok);
    await settle();
    equal(setupView.doc.getSnapshot().character?.name, "Grace Hopper");
    equal(pendingEdits.holdsDraft(), false);
  } finally {
    setupView.unmount();
    setupView.el.remove();
  }
});


test("explicit settlement applies a still-focused accessory draft", async () => {
  const pendingEdits = createPendingEdits();
  const setupView = await setup(exampleCharacter(), { pendingEdits });
  try {
    const input = setupView.el.querySelector<HTMLInputElement>('input[aria-label="Accessory 1 slot name"]');
    ok(input);
    const previous = setupView.doc.getSnapshot().character?.accessorySlots[1];
    ok(previous !== "Crown");
    await act(() => {
      input.focus();
      input.value = "Crown";
      input.dispatchEvent(new Event("input", { bubbles: true }));
    });
    const outcome = await pendingEdits.settle("explicit");
    ok(outcome.ok);
    equal(setupView.doc.getSnapshot().character?.accessorySlots[1], "Crown");
    equal(pendingEdits.holdsDraft(), false);
  } finally {
    setupView.unmount();
    setupView.el.remove();
  }
});

test("explicit settlement applies valid special-move slot drafts", async () => {
  const pendingEdits = createPendingEdits();
  const setupView = await setup(exampleCharacter(), { pendingEdits });
  try {
    const slot = setupView.el.querySelector<HTMLSelectElement>('select[aria-label="Special-move slot"]');
    const file = setupView.el.querySelector<HTMLInputElement>('input[aria-label="Special-move file"]');
    const minimum = setupView.el.querySelector<HTMLInputElement>('input[aria-label="Minimum level"]');
    ok(slot); ok(file); ok(minimum);
    await act(() => {
      slot.value = "12";
      slot.dispatchEvent(new Event("change", { bubbles: true }));
    });
    await act(() => {
      file.focus();
      file.value = "meteor.spc";
      file.dispatchEvent(new Event("input", { bubbles: true }));
    });
    await act(() => {
      minimum.value = "9";
      minimum.dispatchEvent(new Event("input", { bubbles: true }));
    });
    const outcome = await pendingEdits.settle("explicit");
    ok(outcome.ok);
    deepEqual(setupView.doc.getSnapshot().character?.specialMoves[12], {
      file: "meteor.spc", minExp: 0, minLevel: 9, condVar: "", condValue: "",
    });
  } finally {
    setupView.unmount();
    setupView.el.remove();
  }
});

test("explicit settlement refuses an invalid focused character field", async () => {
  const pendingEdits = createPendingEdits();
  const setupView = await setup(exampleCharacter(), { pendingEdits });
  try {
    const input = setupView.el.querySelector<HTMLInputElement>('input[aria-label="Health (HP)"]');
    ok(input);
    const previous = setupView.doc.getSnapshot().character?.stats.hp;
    await act(() => {
      input.focus();
      input.value = "0.5";
      input.dispatchEvent(new Event("input", { bubbles: true }));
    });
    const outcome = await pendingEdits.settle("explicit");
    ok(!outcome.ok);
    equal(outcome.kind, "held");
    equal(setupView.doc.getSnapshot().character?.stats.hp, previous);
    equal(input.getAttribute("aria-invalid"), "true");
    equal(pendingEdits.holdsDraft(), true);
  } finally {
    setupView.unmount();
    setupView.el.remove();
  }
});

test("a save waits for every submitted character edit while acknowledgements are held (#2613)", async () => {
  const pendingEdits = createPendingEdits();
  const setupView = await setup(exampleCharacter(), { pendingEdits });
  try {
    const originalApply = setupView.doc.apply.bind(setupView.doc);
    const held: Array<() => void> = [];
    setupView.doc.apply = (command: SpriteCommand): ApplyResult | Promise<ApplyResult> => {
      const gate = deferred<ApplyResult>();
      held.push(() => { void Promise.resolve(originalApply(command)).then(gate.resolve); });
      return gate.promise;
    };
    equal(setupView.doc.getSnapshot().character?.name === "Ada Lovelace", false, "the fixture is named Ada, so this name is a real edit");
    equal(pendingEdits.busy(), false, "nothing is pending before an edit");
    await editInput(setupView.el, "Character name", "Ada Lovelace");
    await editInput(setupView.el, "Health (HP)", "123");
    await settle();
    // Both commands were handed to the document at acceptance; the page is still waiting for their acknowledgements.
    equal(held.length, 2);
    equal(pendingEdits.busy(), true);
    equal(setupView.doc.getSnapshot().character?.stats.hp === 123, false, "the held mock has not completed the second command");

    let settled = false;
    const waiting = pendingEdits.settle().then(() => { settled = true; });
    await settle();
    equal(settled, false, "a save that ran now would not have completed both edit requests");

    const first = held.shift();
    if (first === undefined) throw new Error("the first edit is not waiting");
    await act(() => first());
    await settle();
    equal(settled, false, "the second acknowledgement is still held");
    equal(held.length, 1);
    const second = held.shift();
    if (second === undefined) throw new Error("the second edit was not submitted");
    await act(() => second());
    await waiting;
    equal(settled, true);
    equal(pendingEdits.busy(), false);
    equal(setupView.doc.getSnapshot().character?.name, "Ada Lovelace");
    equal(setupView.doc.getSnapshot().character?.stats.hp, 123);
  } finally {
    setupView.unmount();
    setupView.el.remove();
  }
});

test("a rejected character edit is no longer pending and does not hold a save", async () => {
  const pendingEdits = createPendingEdits();
  const setupView = await setup(exampleCharacter(), { pendingEdits });
  try {
    setupView.doc.apply = (): ApplyResult => ({ ok: false, rejection: { reason: "invalid", message: "No." } });
    await editInput(setupView.el, "Character name", "Ada Lovelace");
    await settle();
    await pendingEdits.settle();
    equal(pendingEdits.busy(), false);
    ok(setupView.el.textContent?.includes("No."));
  } finally {
    setupView.unmount();
    setupView.el.remove();
  }
});

test("the progression section previews the configured growth as a chart and an equivalent table", async () => {
  const view = await setup();
  try {
    const table = view.el.querySelector<HTMLTableElement>('table[aria-label="Level progression preview table"]');
    ok(table);
    deepEqual([...table.querySelectorAll("thead th")].map((cell) => cell.textContent), [
      "Level", "Total experience to reach", "Experience for the next level", "Max HP", "DP", "FP", "Max SMP",
    ]);
    const rows = [...table.querySelectorAll("tbody tr")];
    equal(rows.length, 10);
    deepEqual([...rows[0]!.querySelectorAll("th, td")].map((cell) => cell.textContent), ["1", "0", "50", "30", "4", "6", "10"]);
    deepEqual([...rows[4]!.querySelectorAll("th, td")].map((cell) => cell.textContent), ["5", "268", "103", "42", "4", "6", "14"]);
    equal(table.querySelector("caption")?.textContent, "Showing the next 10 levels (levels 1 to 10). Higher levels are not previewed.");
    const chart = view.el.querySelector('svg[role="img"]');
    ok(chart);
    equal(chart.querySelectorAll("circle").length, 10);
    equal(view.doc.getSnapshot().edits.length, 0, "showing the preview does not change the document");
  } finally {
    view.unmount();
    view.el.remove();
  }
});

test("maximum level 0 replaces the preview with the documented disabled state", async () => {
  const view = await setup();
  try {
    await editInput(view.el, "Maximum level (0 disables progression)", "0");
    await settle();
    equal(view.el.querySelector('table[aria-label="Level progression preview table"]'), null);
    ok(view.el.textContent?.includes("Level advancement is disabled"));
    ok(view.el.textContent?.includes("Awarded experience is still recorded"));

    await editInput(view.el, "Maximum level (0 disables progression)", "4");
    await settle();
    const rows = [...view.el.querySelectorAll('table[aria-label="Level progression preview table"] tbody tr')];
    equal(rows.length, 4);
    equal(rows[3]!.querySelectorAll("td")[1]?.textContent, "—", "the last previewed level needs no further threshold");
    ok(view.el.textContent?.includes("ending at the configured maximum level"));
  } finally {
    view.unmount();
    view.el.remove();
  }
});

test("a level-up program is disclosed as outside the preview", async () => {
  const view = await setup();
  try {
    await editInput(view.el, "Level-up program", "levelup.prg");
    await settle();
    ok(view.el.textContent?.includes("may change these results"));
    ok(view.el.textContent?.includes("the editor does not run it"));
  } finally {
    view.unmount();
    view.el.remove();
  }
});

test("a loaded invalid policy shows a located message instead of a chart", async () => {
  const parsed = readCharacter(new BinaryReader(exampleCharacter()));
  ok(parsed.ok);
  const written = writeCharacter({ ...parsed.value, levelUpType: 2 });
  ok(written.ok);
  const view = await setup(written.value);
  try {
    const alert = view.el.querySelector('[role="alert"]');
    ok(alert);
    ok(alert.textContent?.includes("Level-up type"));
    equal(view.el.querySelector('table[aria-label="Level progression preview table"]'), null);
    equal(view.el.querySelector('svg[role="img"]'), null);
  } finally {
    view.unmount();
    view.el.remove();
  }
});

// Story 29.4 (#2965; docs/design/definition-authoring-workspace.md#character-moves-in-detail-story-294-2965): the
// Moves section lists only configured slots, keeps their stored numbers, and states the documented OR rule.

test("configured moves keep their stored slot numbers, and adding or removing a move never renumbers the others", async () => {
  const view = await setup();
  try {
    await settle();
    const list = view.el.querySelector('[aria-label="Configured special moves"]');
    ok(list);
    ok(list.textContent?.includes("Slot 1: fireball.spc"), list.textContent ?? "");
    equal(list.textContent?.includes("Slot 2"), false, "empty slots are not rows");
    const summary = view.el.querySelector('[aria-label="Special-move unlock summary"]')?.textContent ?? "";
    ok(summary.includes("Any one unlocks"), summary);
    ok(summary.includes("experience at least 0 (always met)"), summary);
    ok(summary.includes("level at least 1"), summary);
    ok(summary.includes("no variable rule"), summary);

    await clickButton(view.el, "Add a special move");
    const slot = view.el.querySelector<HTMLSelectElement>('select[aria-label="Special-move slot"]');
    ok(slot);
    equal(slot.value, "2", "the first empty slot is selected for adding");
    ok((view.el.querySelector('[aria-label="Special-move unlock summary"]')?.textContent ?? "").includes("Any one unlocks"));

    await act(() => {
      slot.value = "1";
      slot.dispatchEvent(new Event("change", { bubbles: true }));
    });
    await clickButton(view.el, "Remove special-move slot 1");
    await settle();
    const stored = view.doc.getSnapshot().character;
    ok(stored);
    equal(stored.specialMoves[1]?.file, "");
    equal(stored.specialMoves[1]?.minLevel, 1, "removal keeps the stored unlock fields");
    ok(list.textContent?.includes("No configured moves"), list.textContent ?? "");
  } finally {
    view.unmount();
    view.el.remove();
  }
});

test("an invalid move number is identified beside its field and nothing in that slot is written", async () => {
  const view = await setup();
  try {
    const slot = view.el.querySelector<HTMLSelectElement>('select[aria-label="Special-move slot"]');
    ok(slot);
    await act(() => {
      slot.value = "12";
      slot.dispatchEvent(new Event("change", { bubbles: true }));
    });
    await editInput(view.el, "Special-move file", "meteor.spc");
    await editInput(view.el, "Minimum experience", "1.5");
    const experience = view.el.querySelector<HTMLInputElement>('input[aria-label="Minimum experience"]');
    ok(experience);
    equal(experience.getAttribute("aria-invalid"), "true");
    ok(experience.getAttribute("aria-describedby"));
    ok([...view.el.querySelectorAll(".tkr-field-error")].some((error) => error.textContent?.includes("whole number")));
    await clickButton(view.el, "Apply special-move slot 12");
    await settle();
    equal(view.doc.getSnapshot().character?.specialMoves[12]?.file, "", "the invalid slot is not partially written");

    await editInput(view.el, "Minimum experience", "900");
    equal(experience.getAttribute("aria-invalid"), null, "the message clears when the field is valid again");
    await clickButton(view.el, "Apply special-move slot 12");
    await settle();
    deepEqual(view.doc.getSnapshot().character?.specialMoves[12], {
      file: "meteor.spc", minExp: 900, minLevel: 0, condVar: "", condValue: "",
    });
    const summary = view.el.querySelector('[aria-label="Special-move unlock summary"]')?.textContent ?? "";
    ok(summary.includes("experience at least 900"), summary);
    ok(summary.includes("level at least 0 (always met)"), summary);
    await act(() => {
      slot.value = "1";
      slot.dispatchEvent(new Event("change", { bubbles: true }));
    });
    const conditions = view.el.querySelector<HTMLElement>('summary[aria-label="Unlock conditions, slot 12"]');
    ok(conditions, "an unselected move exposes its own conditions");
    await act(() => conditions.click());
    ok(conditions.closest("details")?.open, "the condition details can be opened");
    ok(conditions.closest("details")?.textContent?.includes("experience at least 900"));
    equal(slot.value, "1", "inspecting another move does not change the selected slot");
  } finally {
    view.unmount();
    view.el.remove();
  }
});

test("a typed move file is told apart from the applied one that Open follows (#5264)", async () => {
  const opened: string[] = [];
  const view = await setup(exampleCharacter(), { open: async (path) => { opened.push(path); return null; } });
  try {
    const note = (): string | null | undefined => view.el.querySelector(".tkr-character-move-applied")?.textContent;
    equal(note(), undefined, "nothing to tell apart while the field shows the applied file");
    await editInput(view.el, "Special-move file", "draft.spc");
    equal(note(), "Opens applied file: fireball.spc");
    await clickButton(view.el, "Open special-move file");
    await settle();
    deepEqual(opened, ["SpcMove/fireball.spc"]);
    equal(view.el.querySelector<HTMLInputElement>('input[aria-label="Special-move file"]')?.value, "draft.spc", "the draft is kept");
    equal(view.doc.getSnapshot().character?.specialMoves[1]?.file, "fireball.spc", "and not applied");
  } finally {
    view.unmount();
    view.el.remove();
  }
});

test("an invalid value in a move slot that is not shown can be reached with one command (#5264)", async () => {
  const view = await setup();
  try {
    const slot = view.el.querySelector<HTMLSelectElement>('select[aria-label="Special-move slot"]')!;
    const show = (value: string): Promise<void> => act(() => { slot.value = value; slot.dispatchEvent(new Event("change", { bubbles: true })); }) as Promise<void>;
    const fix = (): HTMLButtonElement | null => view.el.querySelector(".tkr-character-move-problem button");
    await show("12");
    await editInput(view.el, "Minimum level", "1.5");
    equal(fix(), null, "the invalid field itself is on screen");
    await show("1");
    equal(fix()?.textContent, "Fix move slot 12");
    await act(() => fix()!.click());
    equal(slot.value, "12");
    const level = view.el.querySelector<HTMLInputElement>('input[aria-label="Minimum level"]')!;
    ok(document.activeElement === level, "the keyboard is in the field to correct");
    equal(level.value, "1.5", "the text is kept");
    equal(fix(), null);
    await editInput(view.el, "Minimum level", "2");
    await show("1");
    equal(fix(), null, "a corrected slot needs no way back");
  } finally {
    view.unmount();
    view.el.remove();
  }
});

test("a move reference is checked against the project and a missing one is reported without being cleared", async () => {
  const missing = await setup();
  try {
    await settle();
    const status = missing.el.querySelector('[aria-label="Special-move reference status"]')?.textContent ?? "";
    ok(status.includes("Missing file: SpcMove/fireball.spc"), status);
    equal(missing.doc.getSnapshot().character?.specialMoves[1]?.file, "fireball.spc");
  } finally {
    missing.unmount();
    missing.el.remove();
  }
  const found = await setup(exampleCharacter(), {}, { "SpcMove/fireball.spc": new Uint8Array([0]) });
  try {
    await settle();
    const status = found.el.querySelector('[aria-label="Special-move reference status"]')?.textContent ?? "";
    ok(status.includes("Found: SpcMove/fireball.spc"), status);
  } finally {
    found.unmount();
    found.el.remove();
  }
});

test("equipment groups position eligibility and accessory names, and every edit is a command", async () => {
  const view = await setup();
  try {
    await settle();
    const summary = view.el.querySelector('[aria-label="Equipment summary"]')?.textContent ?? "";
    equal(summary, "Wearable body slots: Head, Neck, Left hand, Right hand, Body, Legs. Named accessory positions: Accessory 1 (Ring).");
    ok(view.el.textContent?.includes("Which positions this character can equip"));
    const legs = view.el.querySelector<HTMLInputElement>('input[aria-label="Legs body slot used"]');
    ok(legs);
    equal(legs.checked, true);
    await act(() => {
      legs.checked = false;
      legs.dispatchEvent(new Event("change", { bubbles: true }));
    });
    await settle();
    equal(legs.checked, false);
    ok(!(view.el.querySelector('[aria-label="Equipment summary"]')?.textContent ?? "").includes("Legs"));
    await act(() => {
      legs.checked = true;
      legs.dispatchEvent(new Event("change", { bubbles: true }));
    });
    await settle();
    ok((view.el.querySelector('[aria-label="Equipment summary"]')?.textContent ?? "").includes("Head, Neck, Left hand, Right hand, Body, Legs"));
    await editInput(view.el, "Accessory 1 slot name", "");
    await settle();
    equal(view.doc.getSnapshot().character?.accessorySlots[1], "");
    equal(view.el.querySelector('[aria-label="Equipment summary"]')?.textContent, "Wearable body slots: Head, Neck, Left hand, Right hand, Body, Legs. Named accessory positions: none.");

    const { commandScopeRegistry } = await import("../dist/command-scope.js");
    const root = commandScopeRegistry(view.el.querySelector(".tkr-character-authoring")!);
    deepEqual(root?.getCommands().map((command) => command.id).sort(), [
      "character.chooseLevelUpProgram", "character.chooseProfileBitmap", "character.chooseProfileTile",
      "character.openLevelUpProgram", "character.showMoveProblem",
    ]);
    const moves = commandScopeRegistry(view.el.querySelector(".tkr-character-moves")!);
    deepEqual(moves?.getCommands().map((command) => command.id).sort(), [
      "character.applyMove", "character.chooseMoveFile", "character.openMoveFile", "character.removeMove",
    ]);
  } finally {
    view.unmount();
    view.el.remove();
  }
});
