// Story 13.10 (T-57, T-58): the two forms against real documents and the memory host. Expected bytes are patched by hand
// at the offsets of the committed annotated listings, never taken from the writer.
import { after, before, test } from "node:test";
import { deepEqual, equal, ok } from "node:assert/strict";
import { EventEmitter, once } from "node:events";
import { readFileSync } from "node:fs";
import { GlobalRegistrator } from "@happy-dom/global-registrator";
import { createCommandRegistry, createDocumentIdentity, createPendingEdits, openBattleBackgroundDocument, openSpecialMoveDocument, openStatusEffectDocument, type SpecialMoveDocument } from "@tk-reawakened/editor-model";
import { platformError } from "@tk-reawakened/platform-services";
import { createMemoryPlatformServices } from "@tk-reawakened/platform-services/testing";
import type { mount as mountEditor } from "../src/index.ts";
import type { AuditionPanel } from "../src/board-audition.ts";
import type { createAuditionControls as AuditionControlsFactory, createBattleBackgroundAuditionCommands as BattleBackgroundCommandsFactory } from "../src/board-audition.ts";
let mount: typeof mountEditor;
let createBattleBackgroundAuditionCommands: typeof BattleBackgroundCommandsFactory;
let createAuditionControls: typeof AuditionControlsFactory;
let act: (callback: () => void | Promise<void>) => void | Promise<void>;
before(async () => {
  // The UI reads browser globals at module initialization, so register the DOM before loading it.
  GlobalRegistrator.register();
  ({ mount, createBattleBackgroundAuditionCommands, createAuditionControls } = await import("@tk-reawakened/editor-ui"));
  ({ act } = await import("preact/test-utils"));
});
after(() => GlobalRegistrator.unregister());
function caseSensitiveFs(host: ReturnType<typeof createMemoryPlatformServices>, files: Record<string, Uint8Array>) {
  return {
    ...host.fs,
    readProject: (projectId: string, path: string) => Object.hasOwn(files, path)
      ? host.fs.readProject(projectId, path)
      : Promise.resolve({ ok: false as const, error: { code: "not-found" as const, message: `${path} is not in the case-sensitive fixture` } }),
    list: async (path: string) => {
      const entries = new Map<string, { readonly name: string; readonly kind: "directory" | "file" }>();
      for (const filePath of Object.keys(files)) {
        const prefix = path === "" ? "" : `${path}/`;
        if (prefix !== "" && !filePath.startsWith(prefix)) continue;
        const tail = prefix === "" ? filePath : filePath.slice(prefix.length);
        const [name, ...rest] = tail.split("/");
        if (name !== undefined) entries.set(name, { name, kind: rest.length === 0 ? "file" : "directory" });
      }
      return { ok: true as const, value: [...entries.values()] };
    },
  };
}

const SPC = "SpcMove/fireball.spc";
const STE = "StatusE/burn.ste";
const example = (path: string): Uint8Array => new Uint8Array(readFileSync(new URL(`../../../docs/spec/examples/game/Game/Example/${path}`, import.meta.url)));
const fireball = example(SPC);
const burn = example(STE);
const textSte = new Uint8Array(readFileSync(new URL("../../../docs/spec/examples/versions/status-effect/status_text.ste", import.meta.url)));
const BATTLE = 0x37;
const MENU = 0x38;
const FP = 0x1e;
const HP_AMOUNT = 0x24;
const SPEED = 0x1c;

const patched = (original: Uint8Array, edits: Readonly<Record<number, readonly number[]>>): Uint8Array => {
  const copy = original.slice();
  for (const [at, bytes] of Object.entries(edits)) copy.set(bytes, Number(at));
  return copy;
};

const settle = async (): Promise<void> => { await act(async () => { for (let turn = 0; turn < 4; turn += 1) await new Promise<void>((resolve) => { setImmediate(resolve); }); }); };
/** Wait until `done` holds, letting the page run; a condition that never holds fails with its own message. */
const until = async (done: () => boolean, message: string): Promise<void> => {
  for (let round = 0; round < 200 && !done(); round += 1) await settle();
  ok(done(), message);
};
const field = (root: HTMLElement, label: string): HTMLInputElement => {
  const found = root.querySelector<HTMLInputElement>(`input[aria-label="${label}"]`);
  ok(found, `no field named ${label}: ${root.textContent}`);
  return found;
};
const button = (root: HTMLElement, label: string): HTMLButtonElement => {
  const found = [...root.querySelectorAll("button")].find((candidate) => candidate.getAttribute("aria-label") === label || candidate.textContent === label);
  ok(found, `no button named ${label}`);
  return found;
};
/** Type into a field and leave it: the form submits when the field is left. */
async function type(input: HTMLInputElement, value: string): Promise<void> {
  await act(() => { input.value = value; input.dispatchEvent(new Event("input", { bubbles: true })); });
  await act(() => { input.dispatchEvent(new Event("change", { bubbles: true })); });
  await settle();
}
async function editDescription(area: HTMLTextAreaElement, text: string, caret: number, inputType: string): Promise<void> {
  await act(() => {
    area.value = text;
    area.setSelectionRange(caret, caret);
    area.dispatchEvent(new InputEvent("input", { bubbles: true, inputType }));
  });
}
async function toggle(input: HTMLInputElement): Promise<void> {
  await act(() => { input.checked = !input.checked; input.dispatchEvent(new Event("change", { bubbles: true })); });
  await settle();
}

interface Mounted {
  readonly root: HTMLElement;
  readonly host: ReturnType<typeof createMemoryPlatformServices>;
  readonly opened: string[];
  readonly doc: SpecialMoveDocument;
  dispose(): void;
}

async function mountMove(files: Record<string, Uint8Array> = { [SPC]: fireball, [STE]: burn }): Promise<Mounted> {
  const host = createMemoryPlatformServices({ files });
  const doc = await openSpecialMoveDocument(host.fs, createDocumentIdentity("memory-project", SPC));
  ok(doc.ok);
  const root = document.createElement("div");
  document.body.append(root);
  const opened: string[] = [];
  const handle = mount(root, { nativeRegionBrushAuthoring: null, document: doc.document, services: host, navigation: { open: async (path) => { opened.push(path); return null; } } });
  await settle();
  return { root, host, opened, doc: doc.document, dispose: () => { handle.dispose(); root.remove(); } };
}
test("fight-background view keeps picker cancellation inert and exposes all six references", async () => {
  const path = "Bkrounds/forest.bkg";
  const source = example(path);
  const host = createMemoryPlatformServices({ files: { [path]: source } });
  const opened = await openBattleBackgroundDocument(host.fs, createDocumentIdentity("memory-project", path));
  ok(opened.ok);
  const root = document.createElement("div");
  document.body.append(root);
  let choose = false;
  const view = mount(root, { nativeRegionBrushAuthoring: null,
    document: opened.document,
    services: host,
    navigation: {
      pickAsset: async () => choose ? { chosen: true as const, reference: "new-battle.mid" } : { chosen: false as const },
    },
  });
  try {
    await settle();
    for (const label of ["Background picture file", "Battle music file", "Menu cursor sound file", "Menu choice sound file", "Fighter ready sound file", "Action unavailable sound file"]) {
      ok(root.querySelector(`input[aria-label="${label}"]`), `missing ${label}`);
    }
    ok(root.textContent?.includes("Audio preview unavailable"));
    await act(() => button(root, "Choose battle music").click());
    await settle();
    equal(opened.document.getSnapshot().music, "battle.mid", "cancelling the picker does not change the stored value");
    choose = true;
    await act(() => button(root, "Choose battle music").click());
    await settle();
    equal(opened.document.getSnapshot().music, "new-battle.mid", "the chosen reference reaches the document command");
  } finally {
    view.dispose();
    root.remove();
  }
});

test("fight-background audition uses case-resolved linked paths and releases controls on view disposal", async () => {
  const path = "Bkrounds/forest.bkg";
  const values = { music: "battle.wav", selectSound: "cursor.wav", chooseSound: "choose.wav", readySound: "ready.mid", cantDoSound: "nope.wav" } as const;
  const diskNames = { "battle.wav": "Battle.WAV", "cursor.wav": "Cursor.WAV", "choose.wav": "Choose.WAV", "ready.mid": "Ready.MID", "nope.wav": "Nope.WAV" } as const;
  const files = Object.fromEntries([
    [path, example(path)],
    ...Object.values(diskNames).map((name) => [`Media/${name}`, new Uint8Array([1])]),
  ]);
  const host = createMemoryPlatformServices({ files });
  const opened = await openBattleBackgroundDocument(host.fs, createDocumentIdentity("memory-project", path));
  ok(opened.ok);
  for (const [field, value] of Object.entries(values) as [keyof typeof values, string][]) {
    ok(opened.document.apply({ type: "set-battle-background-text", field, value }).ok);
  }
  const references: { readonly reference: string; readonly resolvedPath: string | undefined }[] = [];
  let disposed = 0;
  let stops = 0;
  let generation = 0;
  let note: string | null = null;
  const controls = {
    subscribe: () => () => {},
    getSnapshot: () => ({ loop: false, note }),
    beginPlay: () => { generation += 1; return generation; },
    isPlayCurrent: (token: number) => token === generation,
    setNote: (value: string | null, token?: number) => { if (token === undefined || token === generation) note = value; },
    setReference: (reference: string, resolvedPath?: string) => { references.push({ reference, resolvedPath }); },
    setLoop: () => {},
    play: async () => {},
    stop: () => { generation += 1; stops++; },
    dispose: () => { disposed++; },
  };
  const commands = createCommandRegistry(createBattleBackgroundAuditionCommands(() => ({
    controls,
    reference: (field) => opened.document.getSnapshot()[field],
    resolvePath: async (reference) => ({ ok: true, path: `Media/${diskNames[reference as keyof typeof diskNames]}` }),
  })));
  const audition = { controls, commands } as unknown as AuditionPanel;
  const root = document.createElement("div");
  document.body.append(root);
  const view = mount(root, { nativeRegionBrushAuthoring: null, document: opened.document, services: host, audition });
  await settle();
  try {
    await until(() => ["battle music", "menu cursor sound", "menu choice sound", "fighter ready sound", "action unavailable sound"].every((label) => !button(root, `Play ${label}`).disabled), "all case-different BKG references resolve before audition");
    for (const label of ["battle music", "menu cursor sound", "menu choice sound", "fighter ready sound", "action unavailable sound"]) {
      const play = button(root, `Play ${label}`);
      equal(play.disabled, false, `${label} resolves a case-different filename`);
      await act(() => play.click());
    }
    await until(() => references.length === 5, "each registered cue resolves its media path before play");
    deepEqual(references, Object.values(values).map((reference) => ({
      reference,
      resolvedPath: `Media/${diskNames[reference as keyof typeof diskNames]}`,
    })), "each audition reads the exact file spelling found in the owner's Media folder");
    const cleared = await opened.document.apply({ type: "set-battle-background-text", field: "music", value: "" });
    ok(cleared.ok);
    await settle();
    ok(button(root, "Stop battle-background audition"), "Stop remains reachable after clearing the last playable link");
    await act(() => button(root, "Stop battle-background audition").click());
    equal(stops, 1, "the visible stop action uses this background document's own registered command");
  } finally {
    view.dispose();
    root.remove();
  }
  equal(disposed, 1, "disposing the mounted view releases its audition controls");
});
test("an ambiguous BKG audio reference is reported and cannot be auditioned", async () => {
  const path = "Bkrounds/forest.bkg";
  const files = {
    [path]: example(path),
    "Media/battle.wav": new Uint8Array([1]),
    "Media/Battle.wav": new Uint8Array([2]),
  };
  const host = createMemoryPlatformServices({ files });
  const fs = caseSensitiveFs(host, files);
  const services = { ...host, fs };
  const opened = await openBattleBackgroundDocument(fs, createDocumentIdentity("memory-project", path));
  ok(opened.ok);
  ok(opened.document.apply({ type: "set-battle-background-text", field: "music", value: "battle.wav" }).ok);
  const audition = {
    controls: { subscribe: () => () => {}, getSnapshot: () => ({ loop: false, note: null }), setReference: () => {}, setLoop: () => {}, play: async () => {}, stop: () => {}, dispose: () => {} },
    commands: { execute: async () => ({ ok: true as const, value: undefined }) },
  } as unknown as AuditionPanel;
  const root = document.createElement("div");
  document.body.append(root);
  const view = mount(root, { nativeRegionBrushAuthoring: null, document: opened.document, services, audition });
  await settle();
  try {
    await until(() => root.textContent?.includes("differ only in case") === true, "the colliding Media names are detected");
    equal(button(root, "Play battle music").disabled, true, "an ambiguous reference cannot play an arbitrary file");
    equal(button(root, "Play battle music").title, "No matching file");
  } finally {
    view.dispose();
    root.remove();
  }
});

test("same-field gestures in separate views remain separate Undo steps", async () => {
  const host = createMemoryPlatformServices({ files: { [SPC]: fireball, [STE]: burn } });
  const opened = await openSpecialMoveDocument(host.fs, createDocumentIdentity("memory-project", SPC));
  ok(opened.ok);
  const firstRoot = document.createElement("div");
  const secondRoot = document.createElement("div");
  document.body.append(firstRoot, secondRoot);
  const first = mount(firstRoot, { nativeRegionBrushAuthoring: null, document: opened.document, services: host });
  const second = mount(secondRoot, { nativeRegionBrushAuthoring: null, document: opened.document, services: host });
  try {
    await type(field(firstRoot, "Name"), "First view");
    await type(field(secondRoot, "Name"), "Second view");
    equal(opened.document.getSnapshot().name, "Second view");
    ok(opened.document.undo().ok);
    equal(opened.document.getSnapshot().name, "First view", "Undo reverses the latest view's edit without skipping the other view");
  } finally {
    first.dispose();
    second.dispose();
    firstRoot.remove();
    secondRoot.remove();
  }
});

test("the special move form shows each stored field, with the usable boxes inverted from the stored bytes", async () => {
  const view = await mountMove();
  try {
    equal(field(view.root, "Name").value, "Fireball");
    equal(field(view.root, "Damage (FP)").value, "12");
    equal(field(view.root, "User SMP cost").value, "5");
    equal(field(view.root, "Status effect file").value, "burn.ste");
    equal(field(view.root, "Program file").value, "fireball.prg");
    // The committed fireball stores battle = 1 (not usable) and menu = 0 (usable).
    equal(field(view.root, "Usable in battle").checked, false);
    equal(field(view.root, "Usable from menu").checked, true);
    const flags = view.root.querySelector<HTMLDetailsElement>("details");
    ok(flags?.textContent?.includes("Battle: 1"));
    equal(flags?.open, false, "raw flags are not part of ordinary editing");
    equal(view.root.querySelector("[data-tkr-editor]")?.getAttribute("data-tkr-editor"), "Special move");
  } finally { view.dispose(); }
});

test("ticking the usable boxes writes 0 and 1, and Save puts exactly those bytes in the file", async () => {
  const view = await mountMove();
  try {
    await toggle(field(view.root, "Usable in battle"));
    await toggle(field(view.root, "Usable from menu"));
    deepEqual(view.doc.serialize(), patched(fireball, { [BATTLE]: [0], [MENU]: [1] }));
    await act(() => button(view.root, "Save").click());
    await settle();
    deepEqual(view.host.bytesOf(SPC), patched(fireball, { [BATTLE]: [0], [MENU]: [1] }));
    ok(view.root.textContent?.includes("Special move saved."));
  } finally { view.dispose(); }
});

test("a negative damage is stored as a signed value and described as healing; a value that does not fit is refused and kept visible", async () => {
  const view = await mountMove();
  try {
    await type(field(view.root, "Damage (FP)"), "-30");
    deepEqual(view.doc.serialize(), patched(fireball, { [FP]: [0xe2, 0xff, 0xff, 0xff] }));
    ok(view.root.textContent?.includes("Heals 30 HP"));
    await type(field(view.root, "Damage (FP)"), "3000000000");
    equal(view.root.querySelector("[role=alert]")?.textContent?.includes("whole number from -2147483648 to 2147483647"), true);
    equal(field(view.root, "Damage (FP)").value, "3000000000", "the typed value stays so it can be corrected");
    equal(view.doc.getSnapshot().damage, -30);
    equal(button(view.root, "Save").disabled, false, "a refused value keeps its text but does not block saving the rest");
  } finally { view.dispose(); }
});

test("the linked status effect is described from its saved file, opens through the shared visit, and a missing file keeps the reference", async () => {
  const view = await mountMove();
  try {
    await until(() => view.root.textContent?.includes("Burn: 3 rounds; removes 2 HP each round.") === true, "the linked status effect is described from its saved file");
    await act(() => button(view.root, "Open status effect").click());
    await settle();
    deepEqual(view.opened, [STE]);
    await type(field(view.root, "Status effect file"), "gone.ste");
    await until(() => view.root.textContent?.includes("Missing file: StatusE/gone.ste") === true, "a missing linked file is reported");
    equal(view.doc.getSnapshot().statusEffect, "gone.ste", "the reference is kept as typed");
    ok(button(view.root, "Open status effect").disabled);
  } finally { view.dispose(); }
});

test("the status effect form lists signed amounts and keeps an authored non-zero flag until it is turned off", async () => {
  const authored = patched(burn, { [SPEED]: [0xff, 0xff], [HP_AMOUNT]: [0xfe, 0xff] });
  const host = createMemoryPlatformServices({ files: { [STE]: authored } });
  const opened = await openStatusEffectDocument(host.fs, createDocumentIdentity("memory-project", STE));
  ok(opened.ok);
  const root = document.createElement("div");
  document.body.append(root);
  const handle = mount(root, { nativeRegionBrushAuthoring: null, document: opened.document, services: host });
  await settle();
  try {
    equal(field(root, "HP per round").value, "-2");
    ok(root.textContent?.includes("Restores 2 HP"));
    equal(field(root, "Speed up").checked, true);
    await until(() => [...root.querySelectorAll("details dd")].some((value) => value.textContent === "-1"), "the authored flag value is available under Stored flags");
    await toggle(field(root, "Slow down"));
    deepEqual(opened.document.serialize(), patched(authored, { 0x1e: [1, 0] }), "turning a flag on writes 1 and leaves the authored -1 alone");
    await toggle(field(root, "Speed up"));
    deepEqual(opened.document.serialize(), patched(authored, { 0x1e: [1, 0], [SPEED]: [0, 0] }));
    await type(field(root, "Rounds"), "0");
    equal(opened.document.getSnapshot().rounds, 0);
    await act(() => button(root, "Save").click());
    await settle();
    deepEqual(host.bytesOf(STE), patched(authored, { 0x1e: [1, 0], [SPEED]: [0, 0], 0x1a: [0, 0] }));
  } finally { handle.dispose(); root.remove(); }
});

test("a Toolkit 2 text status effect shows its reason and every field is disabled", async () => {
  const host = createMemoryPlatformServices({ files: { [STE]: textSte } });
  const opened = await openStatusEffectDocument(host.fs, createDocumentIdentity("memory-project", STE));
  ok(opened.ok);
  const root = document.createElement("div");
  document.body.append(root);
  const handle = mount(root, { nativeRegionBrushAuthoring: null, document: opened.document, services: host });
  await settle();
  try {
    ok(root.textContent?.includes("Read only: This Toolkit 2 text status effect has no same-version writer"));
    ok(field(root, "Rounds").disabled);
    ok(field(root, "Disable").disabled);
    ok(button(root, "Save").disabled);
  } finally { handle.dispose(); root.remove(); }
});

// Story 13.10 follow-ups from independent review: a save must apply a focused draft, a link resolves the way the game
// does, a reference that leaves its folder says so instead of waiting, a Choose replaces a stale draft, and an undo or a
// revert drops drafts typed against the newer model.

type ApplyMove = () => ReturnType<SpecialMoveDocument["apply"]>;

async function mountWithPending(files: Record<string, Uint8Array>, pick?: string, gate?: (apply: ApplyMove) => Promise<ReturnType<ApplyMove>>) {
  const pendingEdits = createPendingEdits();
  const host = createMemoryPlatformServices({ files });
  const opened = await openSpecialMoveDocument(host.fs, createDocumentIdentity("memory-project", SPC));
  ok(opened.ok);
  const doc = opened.document;
  const root = document.createElement("div");
  document.body.append(root);
  const handle = mount(root, { nativeRegionBrushAuthoring: null,
    document: gate === undefined ? doc : {
      kind: doc.kind, identity: doc.identity, getSnapshot: () => doc.getSnapshot(), subscribe: (listener) => doc.subscribe(listener),
      save: () => doc.save(), resolveConflict: (choice) => doc.resolveConflict(choice),
      apply: (command: Parameters<SpecialMoveDocument["apply"]>[0], options?: Parameters<SpecialMoveDocument["apply"]>[1]) => gate(() => doc.apply(command, options)),
    },
    services: host,
    pendingEdits,
    navigation: {
      open: async () => null,
      ...(pick === undefined ? {} : { pickAsset: async () => ({ chosen: true as const, reference: pick }) }),
    },
  });
  await settle();
  return { root, host, doc: opened.document, pendingEdits, dispose: () => { handle.dispose(); root.remove(); } };
}

test("typing reaches the document at once, so it is unsaved before the field is left and any save writes it (#3385)", async () => {
  const view = await mountWithPending({ [SPC]: fireball, [STE]: burn });
  try {
    // Typed but not left: no change event. The keystroke is already an edit, so a host's Save All and close prompt see it.
    await act(() => { const input = field(view.root, "Damage (FP)"); input.value = "-30"; input.dispatchEvent(new Event("input", { bubbles: true })); });
    await settle();
    deepEqual(view.doc.serialize(), patched(fireball, { [FP]: [0xe2, 0xff, 0xff, 0xff] }), "the document holds the typed value");
    equal(view.doc.getSnapshot().dirty, true, "and is unsaved");
    await act(() => button(view.root, "Save").click());
    await settle();
    deepEqual(view.host.bytesOf(SPC), patched(fireball, { [FP]: [0xe2, 0xff, 0xff, 0xff] }), "the typed damage reached the file");
  } finally { view.dispose(); }
});

test("a refused field refuses the view's save with its reason and offers to discard the text", async () => {
  const view = await mountWithPending({ [SPC]: fireball, [STE]: burn });
  try {
    await act(() => { const input = field(view.root, "Damage (FP)"); input.value = "9999999999"; input.dispatchEvent(new Event("input", { bubbles: true })); });
    await act(() => button(view.root, "Save").click());
    await settle();
    ok(view.root.textContent?.includes("Nothing was saved"), "the save says it did not happen");
    deepEqual(view.host.bytesOf(SPC), fireball, "the file kept its bytes");
    const discard = [...view.root.querySelectorAll("button")].find((candidate) => candidate.textContent === "Discard unapplied text");
    ok(discard, "the author can discard the refused text");
    await act(() => discard.click());
    await settle();
    equal(field(view.root, "Damage (FP)").value, "12");
    await act(() => button(view.root, "Save").click());
    await settle();
    ok(view.root.textContent?.includes("Special move saved."));
  } finally { view.dispose(); }
});

test("a linked file is found the way the game resolves it: a different case, or the extension left off", async () => {
  const view = await mountWithPending({ [SPC]: fireball, [STE]: burn });
  try {
    await until(() => view.root.textContent?.includes("Burn: 3 rounds") === true, "the stored spelling resolves");
    await type(field(view.root, "Status effect file"), "BURN.STE");
    await until(() => view.root.textContent?.includes("Burn: 3 rounds") === true, "an upper-case reference resolves");
    await type(field(view.root, "Status effect file"), "burn");
    await until(() => view.root.textContent?.includes("Burn: 3 rounds") === true, "a reference without its extension resolves");
    const statusRow = field(view.root, "Status effect file").closest("fieldset");
    ok(statusRow !== null && !statusRow.textContent?.includes("Missing file: "), "the status effect row reports nothing missing");
  } finally { view.dispose(); }
});

test("a reference that steps out of its folder is named as such at once, never left on Checking", async () => {
  const view = await mountWithPending({ [SPC]: fireball, [STE]: burn });
  try {
    await type(field(view.root, "Status effect file"), "../burn.ste");
    await until(() => view.root.textContent?.includes("Stay inside folder.") === true, "the form explains the reference");
    ok(!view.root.textContent?.includes("Checking"), "no read was sent, so nothing waits on one");
    equal(button(view.root, "Open status effect").disabled, true);
  } finally { view.dispose(); }
});

test("a Choose replaces the text that was typed, so the field and Save agree with the document", async () => {
  const view = await mountWithPending({ [SPC]: fireball, [STE]: burn }, "burn.ste");
  try {
    await type(field(view.root, "Status effect file"), "not-a-file");
    ok(view.root.textContent?.includes("Missing file: "), "the typed reference is reported as missing");
    await act(() => button(view.root, "Choose status effect").click());
    await settle();
    equal(field(view.root, "Status effect file").value, "burn.ste");
    equal(view.doc.getSnapshot().statusEffect, "burn.ste");
    equal(button(view.root, "Save").disabled, false, "no stale draft keeps Save disabled");
  } finally { view.dispose(); }
});

test("a decimal that would round into a whole number is refused, not silently rounded", async () => {
  const view = await mountWithPending({ [SPC]: fireball, [STE]: burn });
  try {
    await type(field(view.root, "Damage (FP)"), "2147483646.99999999");
    ok(view.root.textContent?.includes("whole numbers only"));
    equal(view.doc.getSnapshot().damage, 12, "the document kept its value");
    deepEqual(view.doc.serialize(), fireball);
  } finally { view.dispose(); }
});

test("a description's Windows line endings survive an edit made in the multi-line field", async () => {
  const twoLines = patched(fireball, {});
  // The stored description starts at 0x44 and ends at the closing NUL before EOF; put "One\r\nTwo" there.
  const description = [...twoLines].slice(0x43, twoLines.length - 1);
  const withCrlf = new Uint8Array([...twoLines.slice(0, 0x43), ...Uint8Array.from("One\r\nTwo\0", (char) => char.charCodeAt(0))]);
  void description;
  const view = await mountWithPending({ [SPC]: withCrlf, [STE]: burn });
  try {
    const area = view.root.querySelector<HTMLTextAreaElement>('textarea[aria-label="Description"]');
    ok(area, "the description is a multi-line field");
    await act(() => { area.value = "One\nTwo!"; area.dispatchEvent(new Event("change", { bubbles: true })); });
    await settle();
    const saved = view.doc.serialize();
    equal(new TextDecoder("windows-1252").decode(saved.slice(0x43, saved.length - 1)), "One\r\nTwo!", "the file's own line endings are kept");
  } finally { view.dispose(); }
});

test("one field's typing is one undoable edit, and leaving the field starts the next (#3385)", async () => {
  const view = await mountWithPending({ [SPC]: fireball, [STE]: burn });
  try {
    const typeDamage = async (value: string): Promise<void> => {
      await act(() => { const input = field(view.root, "Damage (FP)"); input.value = value; input.dispatchEvent(new Event("input", { bubbles: true })); });
      await settle();
    };
    await typeDamage("-");
    await typeDamage("-3");
    await typeDamage("-30");
    equal(view.doc.getSnapshot().damage, -30);
    equal(view.doc.getSnapshot().edits.length, 1, "the keystrokes are one gesture");
    ok((await view.pendingEdits.settle("autosave")).ok, "a settle finds nothing left to apply");
    await act(() => { field(view.root, "Damage (FP)").dispatchEvent(new Event("change", { bubbles: true })); });
    await settle();
    await typeDamage("-7");
    equal(view.doc.getSnapshot().edits.length, 2, "a new focus is a new gesture");
    await act(() => { ok(view.doc.undo().ok); });
    await settle();
    equal(field(view.root, "Damage (FP)").value, "-30", "Undo takes back the second gesture whole");
    await act(() => { ok(view.doc.undo().ok); });
    await settle();
    equal(field(view.root, "Damage (FP)").value, "12", "and then the first, including the held '-'");
    equal(view.doc.getSnapshot().heldText.damage, undefined);
  } finally { view.dispose(); }
});

test("a mixed-case file name in the project is found from a lower-case reference", async () => {
  const { host, pendingEdits } = { host: createMemoryPlatformServices({ files: { [SPC]: fireball, "StatusE/Burn.STE": burn } }), pendingEdits: createPendingEdits() };
  const opened = await openSpecialMoveDocument(host.fs, createDocumentIdentity("memory-project", SPC));
  ok(opened.ok);
  const root = document.createElement("div");
  document.body.append(root);
  const handle = mount(root, { nativeRegionBrushAuthoring: null, document: opened.document, services: host, pendingEdits });
  await settle();
  try {
    await until(() => root.textContent?.includes("Burn: 3 rounds") === true, "the stored spelling Burn.STE is found from burn.ste");
  } finally { handle.dispose(); root.remove(); }
});

test("a saved gesture is not continued: typing after a save is a new edit, so the save point stays true (#3385)", async () => {
  const view = await mountWithPending({ [SPC]: fireball, [STE]: burn });
  try {
    const typeDamage = async (value: string): Promise<void> => {
      await act(() => { const input = field(view.root, "Damage (FP)"); input.value = value; input.dispatchEvent(new Event("input", { bubbles: true })); });
      await settle();
    };
    await typeDamage("-3");
    ok((await view.doc.save()).ok, "an autosave mid-gesture writes the value typed so far");
    equal(view.doc.getSnapshot().dirty, false);
    await typeDamage("-30");
    equal(view.doc.getSnapshot().dirty, true, "the next keystroke is unsaved again");
    equal(view.doc.getSnapshot().edits.length, 2, "and a new edit, not a change to the saved one");
    await act(() => { ok(view.doc.undo().ok); });
    await settle();
    equal(view.doc.getSnapshot().dirty, false, "Undo returns exactly to the saved state");
  } finally { view.dispose(); }
});

test("a description edit leaves no phantom draft behind, so Save stays available", async () => {
  const twoLines = new Uint8Array([...patched(fireball, {}).slice(0, 0x43), ...Uint8Array.from("One\r\nTwo\0", (c) => c.charCodeAt(0))]);
  const view = await mountWithPending({ [SPC]: twoLines, [STE]: burn });
  try {
    const area = view.root.querySelector<HTMLTextAreaElement>('textarea[aria-label="Description"]');
    ok(area, "the description is a multi-line field");
    await act(() => { area.value = "One\nTwo!"; area.dispatchEvent(new Event("change", { bubbles: true })); });
    await settle();
    equal(button(view.root, "Save").disabled, false, "no invisible draft keeps Save disabled");
    equal(view.doc.getSnapshot().description, "One\r\nTwo!", "the file's own line endings are kept");
  } finally { view.dispose(); }
});

test("text a field cannot store is held in the document: unsaved, every save refuses it, and the bytes stay (#3385)", async () => {
  const view = await mountWithPending({ [SPC]: fireball, [STE]: burn });
  try {
    await act(() => { const input = field(view.root, "Damage (FP)"); input.value = "9999999999"; input.dispatchEvent(new Event("input", { bubbles: true })); });
    await settle();
    equal(view.doc.getSnapshot().heldText.damage?.text, "9999999999");
    equal(view.doc.getSnapshot().dirty, true, "a host's Save All and close prompt see it");
    deepEqual(view.doc.serialize(), fireball, "a backup keeps the stored values");
    const saved = await view.doc.save("auto");
    ok(!saved.ok && saved.failure.message.includes("not a value yet"), "any save, autosave included, refuses with the reason");
    deepEqual(view.host.bytesOf(SPC), fireball, "and writes nothing");
    equal(field(view.root, "Damage (FP)").value, "9999999999", "the text stays for the author");
    ok(view.root.textContent?.includes("Not saved: "), "the field says why");
  } finally { view.dispose(); }
});

test("editing a description keeps every separator the file wrote: insert, replace and delete lines in mixed endings", async () => {
  const through = async (stored: string, typed: string): Promise<string> => {
    const bytes = new Uint8Array([...fireball.slice(0, 0x43), ...Uint8Array.from(`${stored}\0`, (c) => c.charCodeAt(0))]);
    const view = await mountWithPending({ [SPC]: bytes, [STE]: burn });
    try {
      const area = view.root.querySelector<HTMLTextAreaElement>('textarea[aria-label="Description"]');
      ok(area);
      await act(() => { area.value = typed; area.dispatchEvent(new Event("change", { bubbles: true })); });
      await settle();
      const saved = view.doc.serialize();
      return new TextDecoder("windows-1252").decode(saved.slice(0x43, saved.length - 1));
    } finally { view.dispose(); }
  };
  equal(await through("One\r\nTwo", "One\nInserted\nTwo"), "One\r\nInserted\r\nTwo", "an inserted line copies its neighbour's ending");
  equal(await through("A\r\nB\nC", "X\nB\nC"), "X\r\nB\nC", "a replaced line keeps the separator it had");
  equal(await through("A\r\nB\nC", "A\nC"), "A\r\nC", "deleting a line leaves the others' separators");
  equal(await through("A\r\nB\nC", "A\nB\nZ"), "A\r\nB\nZ", "the last line keeps its absence of a separator");
});

test("a status reference without its extension resolves as the runtime does, and a program reference does not", async () => {
  // `statusdata` appends `.ste`; `executeProgram` loads the exact reference. The form must follow each one, or Open would
  // lead to a file the game never runs.
  const host = createMemoryPlatformServices({ files: { [SPC]: fireball, [STE]: burn, "Prg/fireball.prg": new Uint8Array([0x2f, 0x2f, 0x20, 0x78]) } });
  const opened = await openSpecialMoveDocument(host.fs, createDocumentIdentity("memory-project", SPC));
  ok(opened.ok);
  const root = document.createElement("div");
  document.body.append(root);
  const handle = mount(root, { nativeRegionBrushAuthoring: null, document: opened.document, services: host, pendingEdits: createPendingEdits(), navigation: { open: async () => null } });
  await settle();
  try {
    await act(() => { const input = field(root, "Status effect file"); input.value = "burn"; input.dispatchEvent(new Event("input", { bubbles: true })); input.dispatchEvent(new Event("change", { bubbles: true })); });
    await until(() => root.textContent?.includes("Burn: 3 rounds") === true, "an extensionless status resolves, as the runtime appends .ste");
    await act(() => { const input = field(root, "Program file"); input.value = "fireball"; input.dispatchEvent(new Event("input", { bubbles: true })); input.dispatchEvent(new Event("change", { bubbles: true })); });
    await until(() => root.textContent?.includes("Missing file: Prg/fireball") === true, "an extensionless program is not completed");
    const programs = field(root, "Program file").closest("fieldset");
    ok(programs !== null);
    equal(button(programs as HTMLElement, "Open program").disabled, true, "Open is never offered for a file the game will not load");
    // `statusdata` trims a status reference, so a space around the name is the same file; the stored text stays as typed.
    await act(() => { const input = field(root, "Status effect file"); input.value = " burn "; input.dispatchEvent(new Event("input", { bubbles: true })); input.dispatchEvent(new Event("change", { bubbles: true })); });
    await until(() => root.textContent?.includes("Burn: 3 rounds") === true, "a padded status reference resolves as the game trims it");
    equal(field(root, "Status effect file").value, " burn ", "and the stored text is not rewritten");
    // A program is loaded by its exact text: a space around the name is another file, not the one that exists.
    await act(() => { const input = field(root, "Program file"); input.value = " fireball.prg"; input.dispatchEvent(new Event("input", { bubbles: true })); input.dispatchEvent(new Event("change", { bubbles: true })); });
    await until(() => root.textContent?.includes("Missing file: Prg/ fireball.prg") === true, "a padded program reference is looked up exactly and is not found");
    equal(button(programs as HTMLElement, "Open program").disabled, true, "and Open is not offered for it");
  } finally { handle.dispose(); root.remove(); }
});

test("Save my version goes through the same guard: text a field refuses is not saved around, and the other version stays on disk (#3385)", async () => {
  const view = await mountWithPending({ [SPC]: fireball, [STE]: burn });
  try {
    await act(() => { const input = field(view.root, "Damage (FP)"); input.value = "-30"; input.dispatchEvent(new Event("input", { bubbles: true })); input.dispatchEvent(new Event("change", { bubbles: true })); });
    await settle();
    // Another program changes the file: the document keeps both versions until the author chooses.
    const theirs = new Uint8Array(fireball);
    new DataView(theirs.buffer).setInt32(0x1e, 99, true);
    view.host.seed(SPC, theirs);
    const checked = await view.doc.checkExternal();
    equal(checked, "conflict", "the change on disk is noticed and waits for a choice");
    await settle();
    await act(() => { const input = field(view.root, "User SMP cost"); input.value = "9999999999"; input.dispatchEvent(new Event("input", { bubbles: true })); input.dispatchEvent(new Event("change", { bubbles: true })); });
    await settle();
    await act(() => { button(view.root, "Save my version").click(); });
    await settle();
    deepEqual(view.host.bytesOf(SPC), theirs, "the other version was not replaced around the refused text");
    ok(view.root.textContent?.includes("Not saved: unapplied text in smpCost"), "and the form says so");
    ok(view.doc.getSnapshot().conflict !== null, "the conflict is kept: nothing was adopted or written, so both versions are still the author's to choose between");
    ok([...view.root.querySelectorAll("button")].some((candidate) => candidate.textContent === "Use the version on disk"), "and the other choice is still offered");
    // The fields are locked while the conflict waits, so the text can only be discarded (#5301).
    ok(view.root.textContent?.includes("Discard before saving."));
    await act(() => { button(view.root, "Discard unapplied text").click(); });
    await settle();
    deepEqual(view.doc.getSnapshot().heldText, {});
    await act(() => { button(view.root, "Save my version").click(); });
    await settle();
    equal(new DataView(view.host.bytesOf(SPC)!.buffer).getInt32(FP, true), -30, "then the author's version is saved");
    equal(view.doc.getSnapshot().conflict, null);
  } finally { view.dispose(); }
});

test("the form's Save takes every view of the document into account, not only its own fields (#3385)", async () => {
  const view = await mountWithPending({ [SPC]: fireball, [STE]: burn });
  try {
    // A second view of the same document, in the same registry, holds text the file cannot store.
    const second = view.pendingEdits.register({
      busy: () => false,
      idle: async () => undefined,
      holdsDraft: () => true,
      refusal: (reason) => reason === "explicit" ? "a field in another view still holds text this file cannot store; correct it or discard it" : null,
    });
    await act(() => { const input = field(view.root, "Damage (FP)"); input.value = "-30"; input.dispatchEvent(new Event("input", { bubbles: true })); input.dispatchEvent(new Event("change", { bubbles: true })); });
    await settle();
    await act(() => button(view.root, "Save").click());
    await settle();
    deepEqual(view.host.bytesOf(SPC), fireball, "nothing was written around the other view's text");
    ok(view.root.textContent?.includes("Not saved: a field in another view"), "and the form says why");
    second();
    await act(() => button(view.root, "Save").click());
    await settle();
    deepEqual(view.host.bytesOf(SPC), patched(fireball, { [FP]: [0xe2, 0xff, 0xff, 0xff] }), "once that view has nothing held, the save goes through");
  } finally { view.dispose(); }
});

test("a save locks text entry until it is over, so nothing is typed between what it settled and what it wrote (#3385)", async () => {
  const view = await mountWithPending({ [SPC]: fireball, [STE]: burn });
  try {
    const inputs = (): HTMLInputElement[] => ["Damage (FP)", "User SMP cost", "Status effect file"].map((label) => field(view.root, label));
    ok(inputs().every((input) => !input.disabled), "open for typing");
    await act(() => { view.pendingEdits.lock(true); });
    ok(inputs().every((input) => input.readOnly), "locked while the host settles and writes");
    ok(view.root.querySelector<HTMLTextAreaElement>('textarea[aria-label="Description"]')?.readOnly === true);
    await act(() => { view.pendingEdits.lock(false); });
    ok(inputs().every((input) => !input.readOnly), "open again once the save is over");
  } finally { view.dispose(); }
});

test("Undo in the textarea restores the file's own separators, byte for byte (#3385)", async () => {
  const stored = "A\r\nB\nC";
  const bytes = new Uint8Array([...fireball.slice(0, 0x43), ...Uint8Array.from(`${stored}\0`, (c) => c.charCodeAt(0))]);
  const view = await mountWithPending({ [SPC]: bytes, [STE]: burn });
  try {
    const area = view.root.querySelector<HTMLTextAreaElement>('textarea[aria-label="Description"]');
    ok(area);
    await editDescription(area, "AB\nC", 1, "deleteContentBackward");
    await editDescription(area, "A\nB\nC", 1, "historyUndo");
    await act(() => { area.dispatchEvent(new Event("change", { bubbles: true })); });
    await settle();
    deepEqual(view.doc.serialize(), bytes, "the original bytes, not a normalised copy");
    equal(view.doc.getSnapshot().edits.length, 1, "the deletion and its Undo are one gesture whose net change is nothing");

    await editDescription(area, "A\nB\nCx", 6, "insertText");
    await editDescription(area, "AB\nCx", 1, "deleteContentBackward");
    await editDescription(area, "A\nB\nCx", 2, "insertLineBreak");
    await editDescription(area, "AB\nCx", 1, "historyUndo");
    await editDescription(area, "A\nB\nCx", 6, "historyUndo");
    await act(() => { area.dispatchEvent(new Event("change", { bubbles: true })); });
    await settle();
    deepEqual(view.doc.serialize(), Uint8Array.from([...bytes.slice(0, -1), 0x78, 0]), "Undo chose the earlier mixed separators despite identical displayed text");
  } finally { view.dispose(); }
});

test("an acknowledgement cannot clear a later description draft with the same displayed text", async () => {
  const bytesWith = (text: string): Uint8Array => Uint8Array.from([...fireball.slice(0, 0x43), ...Buffer.from(text, "latin1"), 0]);
  const ack = new EventEmitter();
  const held = once(ack, "release");
  const release = (): void => { ack.emit("release"); };
  let applied = false;
  const view = await mountWithPending({ [SPC]: bytesWith("A\r\nB\nC"), [STE]: burn }, undefined, async (apply) => {
    const result = apply();
    applied = true;
    await held;
    return result;
  });
  try {
    const area = view.root.querySelector<HTMLTextAreaElement>('textarea[aria-label="Description"]');
    ok(area);
    await editDescription(area, "A\nB\nCx", 6, "insertText");
    await act(() => { area.dispatchEvent(new Event("change", { bubbles: true })); });
    await until(() => applied, "the document applied the first edit but its acknowledgement is held");
    deepEqual(view.doc.serialize(), bytesWith("A\r\nB\nCx"));

    await editDescription(area, "AB\nCx", 1, "deleteContentBackward");
    await editDescription(area, "A\nB\nCx", 2, "insertLineBreak");
    release();
    await settle();
    deepEqual(view.doc.serialize(), bytesWith("A\nB\nCx"), "the newer typing is in the document as it is typed (#3385)");

    await act(() => button(view.root, "Save").click());
    await settle();
    deepEqual(view.host.bytesOf(SPC), bytesWith("A\nB\nCx"), "Save applies the newer draft even though the displayed text repeats");
  } finally { release(); view.dispose(); }
});

test("a queued amount returning to the old displayed value still submits after the first edit", async () => {
  const ack = new EventEmitter();
  const held = once(ack, "release");
  let started = false;
  const view = await mountWithPending({ [SPC]: fireball, [STE]: burn }, undefined, async (apply) => {
    started = true;
    await held;
    return apply();
  });
  try {
    const damage = field(view.root, "Damage (FP)");
    await type(damage, "-30");
    await until(() => started, "the first edit is waiting before applying");
    deepEqual(view.doc.serialize(), fireball);
    await type(damage, "12");
    ack.emit("release");
    await settle();
    equal(view.doc.getSnapshot().edits.length, 2, "both gestures reached the document in order");
    await act(() => button(view.root, "Save").click());
    await settle();
    deepEqual(view.host.bytesOf(SPC), fireball, "the last value the author typed reaches disk");
  } finally { ack.emit("release"); view.dispose(); }
});

test("typing while a description acknowledgement is held inherits the already submitted separators", async () => {
  const bytesWith = (text: string): Uint8Array => Uint8Array.from([...fireball.slice(0, 0x43), ...Buffer.from(text, "latin1"), 0]);
  const ack = new EventEmitter();
  const held = once(ack, "release");
  let applied = false;
  const view = await mountWithPending({ [SPC]: bytesWith("A\rB\nC"), [STE]: burn }, undefined, async (apply) => {
    const result = apply();
    applied = true;
    await held;
    return result;
  });
  try {
    const area = view.root.querySelector<HTMLTextAreaElement>('textarea[aria-label="Description"]');
    ok(area);
    await editDescription(area, "A\n\nC", 2, "deleteContentBackward");
    await act(() => { area.dispatchEvent(new Event("change", { bubbles: true })); });
    await until(() => applied, "the blank line edit was accepted but its acknowledgement is held");
    deepEqual(view.doc.serialize(), bytesWith("A\r\rC"));
    await editDescription(area, "A\nX\nC", 3, "insertText");
    await act(() => { area.dispatchEvent(new Event("change", { bubbles: true })); });
    ack.emit("release");
    await settle();
    deepEqual(view.doc.serialize(), bytesWith("A\rX\rC"), "the already queued edit uses the newly accepted separators");
    await act(() => button(view.root, "Save").click());
    await settle();
    deepEqual(view.host.bytesOf(SPC), bytesWith("A\rX\rC"));
  } finally { ack.emit("release"); view.dispose(); }
});

test("a discarded textarea branch still supplies exact separator bytes to document Undo", async () => {
  const bytesWith = (text: string): Uint8Array => Uint8Array.from([...fireball.slice(0, 0x43), ...Buffer.from(text, "latin1"), 0]);
  const ack = new EventEmitter();
  const held = once(ack, "release");
  let applied = false;
  const view = await mountWithPending({ [SPC]: bytesWith("A\rB\nC"), [STE]: burn }, undefined, async (apply) => {
    const result = apply();
    applied = true;
    await held;
    return result;
  });
  try {
    const area = view.root.querySelector<HTMLTextAreaElement>('textarea[aria-label="Description"]');
    ok(area);
    const blur = async (): Promise<void> => { await act(() => { area.dispatchEvent(new Event("change", { bubbles: true })); }); };
    await editDescription(area, "A\n\nC", 2, "deleteContentBackward");
    await blur();
    await until(() => applied, "the blank line edit applied before acknowledgement");
    deepEqual(view.doc.serialize(), bytesWith("A\r\rC"));

    await editDescription(area, "A\nX\nC", 3, "insertText");
    await blur();
    await editDescription(area, "A\n\nC", 2, "historyUndo");
    await editDescription(area, "A\nY\nC", 3, "insertText");
    await blur();
    ack.emit("release");
    await settle();
    deepEqual(view.doc.serialize(), bytesWith("A\rY\rC"));
    equal(view.doc.getSnapshot().edits.length, 3, "both blurs entered document history, despite the textarea's Undo");

    await act(() => { ok(view.doc.undo().ok); });
    await settle();
    await act(() => button(view.root, "Save").click());
    await settle();
    deepEqual(view.host.bytesOf(SPC), bytesWith("A\rX\rC"), "document Undo restores the queued edit and both accepted CR separators");
  } finally { ack.emit("release"); view.dispose(); }
});

test("a rejected description acknowledgement leaves newer typing intact and holds the refused text in order", async () => {
  const bytesWith = (text: string): Uint8Array => Uint8Array.from([...fireball.slice(0, 0x43), ...Buffer.from(text, "latin1"), 0]);
  const original = bytesWith("A\rB\nC");
  const ack = new EventEmitter();
  const held = once(ack, "release");
  let refused = false;
  const view = await mountWithPending({ [SPC]: original, [STE]: burn }, undefined, async (apply) => {
    const result = apply();
    if (!result.ok) {
      refused = true;
      await held;
    }
    return result;
  });
  try {
    const area = view.root.querySelector<HTMLTextAreaElement>('textarea[aria-label="Description"]');
    ok(area);
    await editDescription(area, "A\n\nC", 2, "deleteContentBackward");
    await editDescription(area, "A\n\nC🙂", 6, "insertText");
    await act(() => { area.dispatchEvent(new Event("change", { bubbles: true })); });
    await until(() => refused, "the document refused the unencodable text but has not responded yet");
    deepEqual(view.doc.serialize(), bytesWith("A\r\rC"), "the deletion typed before it is already in the document (#3385)");

    await editDescription(area, "A\n\nC", 4, "deleteContentBackward");
    await editDescription(area, "A\nX\nC", 3, "insertText");
    await act(() => { area.dispatchEvent(new Event("change", { bubbles: true })); });
    ack.emit("release");
    await settle();
    await act(() => button(view.root, "Save").click());
    await settle();
    // Each keystroke is an edit (#3385): the deletion merged B's line and its LF into one CR break, so the line typed
    // back in takes its neighbour's CR. A whole-blur diff could see the original LF; a keystroke-by-keystroke model cannot.
    deepEqual(view.host.bytesOf(SPC), bytesWith("A\rX\rC"));
  } finally { ack.emit("release"); view.dispose(); }
});

test("using the version on disk clears refused text from both views of a move", async () => {
  const view = await mountWithPending({ [SPC]: fireball, [STE]: burn });
  const sibling = document.createElement("div");
  document.body.append(sibling);
  const handle = mount(sibling, { nativeRegionBrushAuthoring: null, document: view.doc, services: view.host, pendingEdits: view.pendingEdits });
  try {
    await type(field(view.root, "Damage (FP)"), "-30");
    await type(field(sibling, "Damage (FP)"), "9999999999");
    const external = fireball.slice();
    new DataView(external.buffer).setInt32(FP, 99, true);
    view.host.seed(SPC, external);
    equal(await view.doc.checkExternal(), "conflict");
    await settle();
    await act(() => button(view.root, "Use the version on disk").click());
    await settle();
    equal(field(sibling, "Damage (FP)").value, "99");
    ok(!view.pendingEdits.holdsDraft());
    equal(sibling.querySelector("[role=alert]"), null);
    await type(field(view.root, "Damage (FP)"), "-31");
    await act(() => button(view.root, "Save").click());
    await settle();
    equal(new DataView(view.host.bytesOf(SPC)!.buffer).getInt32(FP, true), -31);
  } finally { handle.dispose(); sibling.remove(); view.dispose(); }
});

test("a linked file says whether it is being checked, missing or unreadable (#5301)", async () => {
  const host = createMemoryPlatformServices({ files: { [SPC]: fireball, "StatusE/burn.ste": burn } });
  const opened = await openSpecialMoveDocument(host.fs, createDocumentIdentity("memory-project", SPC));
  ok(opened.ok);
  let release = (): void => {};
  const held = new Promise<void>((resolve) => { release = resolve; });
  // This host cannot list folders, so the form tries the typed spelling and then the lower-case one.
  const { list: _list, ...unlisted } = host.fs;
  const root = document.createElement("div");
  document.body.append(root);
  const handle = mount(root, { nativeRegionBrushAuthoring: null,
    document: opened.document,
    services: { ...host, fs: { ...unlisted, readProject: async (_project, path) => {
      await held;
      return platformError(path === "StatusE/burn.ste" ? "permission-denied" : "not-found", "Access refused.");
    } } },
    navigation: { open: async () => null },
  });
  const reason = (): string => {
    const open = button(root, "Open status effect");
    return `${open.title} ${document.getElementById(open.getAttribute("aria-describedby") ?? "")?.textContent ?? ""}`;
  };
  try {
    await type(field(root, "Status effect file"), "BURN");
    await until(() => reason().includes("Checking file"), "the check is named while it runs");
    release();
    await until(() => root.textContent?.includes("Access refused.: StatusE/burn.ste") === true, "the file that is there is named, not the spelling that is not");
    ok(!root.textContent?.includes("Missing file: StatusE"));
    ok(reason().includes("File unreadable"), reason());
    await type(field(root, "Status effect file"), "gone.ste");
    await until(() => root.textContent?.includes("Missing file: StatusE/gone.ste") === true, "a missing file");
    ok(reason().includes("No matching file"), reason());
  } finally { handle.dispose(); root.remove(); }
});

test("a folder that cannot be listed leaves its files unreadable, not in collision (#5301)", async () => {
  const host = createMemoryPlatformServices({ files: { [BKG_PATH]: example(BKG_PATH) } });
  const opened = await openBattleBackgroundDocument(host.fs, createDocumentIdentity("memory-project", BKG_PATH));
  ok(opened.ok);
  ok(opened.document.apply({ type: "set-battle-background-text", field: "music", value: "battle.wav" }).ok);
  const audition = {
    controls: { subscribe: () => () => {}, getSnapshot: () => ({ loop: false, note: null }), setReference: () => {}, setLoop: () => {}, play: async () => {}, stop: () => {}, dispose: () => {} },
    commands: { execute: async () => ({ ok: true as const, value: undefined }) },
  } as unknown as AuditionPanel;
  const root = document.createElement("div");
  document.body.append(root);
  const handle = mount(root, { nativeRegionBrushAuthoring: null,
    document: opened.document,
    services: { ...host, fs: { ...host.fs, list: async () => platformError("permission-denied", "Access refused.") } },
    audition,
    navigation: { open: async () => null },
  });
  try {
    await until(() => root.textContent?.includes("Access refused.: Media/battle.wav") === true, "the refused file is named");
    ok(!root.textContent?.includes("Rename one file."));
    equal(button(root, "Play battle music").title, "File unreadable", "Play gives the reason its file row gives");
  } finally { handle.dispose(); root.remove(); }
});

test("a listing miss cannot fall back to a host's Unicode-folding read", async () => {
  const lower = "StatusE/café.ste";
  const host = createMemoryPlatformServices({ files: { [SPC]: fireball, [lower]: burn } });
  const opened = await openSpecialMoveDocument(host.fs, createDocumentIdentity("memory-project", SPC));
  ok(opened.ok);
  const reads: string[] = [];
  const root = document.createElement("div");
  document.body.append(root);
  const handle = mount(root, { nativeRegionBrushAuthoring: null,
    document: opened.document,
    services: { ...host, fs: { ...host.fs, readProject: (project, path) => {
      reads.push(path);
      return host.fs.readProject(project, /caf[éÉ]\.ste$/i.test(path) ? lower : path);
    } } },
    navigation: { open: async () => null },
  });
  try {
    await type(field(root, "Status effect file"), "CAFÉ.ste");
    await until(() => root.textContent?.includes("CAFÉ.ste") && root.textContent.includes("Missing file: ") === true, "the ASCII resolver reports the file missing");
    equal(reads.some((path) => /caf[éÉ]\.ste$/i.test(path)), false, "no raw read can reopen the missing reference");
    equal(button(root, "Open status effect").disabled, true);
  } finally { handle.dispose(); root.remove(); }
});


// Fight-background links: Open follows what the host can open (#3517), and audio is judged by its bytes (#3516).
const BKG_PATH = "Bkrounds/forest.bkg";
/** A PCM 16-bit mono WAV at 8000 Hz with one sample frame: admitted by its bytes, unlike a bare RIFF/WAVE header. */
function validWav(): Uint8Array {
  const bytes = new Uint8Array(46);
  const view = new DataView(bytes.buffer);
  for (const [offset, tag] of [[0, "RIFF"], [8, "WAVEfmt "], [36, "data"]] as const) bytes.set(new TextEncoder().encode(tag), offset);
  view.setUint32(4, bytes.length - 8, true);
  view.setUint32(16, 16, true);
  view.setUint32(24, 8000, true);
  view.setUint32(28, 16_000, true);
  view.setUint32(40, 2, true);
  view.setUint16(20, 1, true);
  view.setUint16(22, 1, true);
  view.setUint16(32, 2, true);
  view.setUint16(34, 16, true);
  return bytes;
}
const WAV_HEADER = validWav();
const NOT_AUDIO = new Uint8Array([73, 68, 51, 4, 0, 0, 0, 0, 0, 0, 0, 0]);
const TBM = "Bitmap/arena.tbm";

interface LinkFixture {
  readonly root: HTMLElement;
  readonly document: NonNullable<Awaited<ReturnType<typeof openBattleBackgroundDocument>> extends infer R ? R extends { ok: true; document: infer D } ? D : never : never>;
  readonly opened: string[];
  readonly requests: { readonly kind: string; readonly content?: string; readonly extensions: readonly string[] }[];
  readonly played: { readonly bytes: Uint8Array; readonly format: string }[];
  dispose(): void;
}

async function mountLinks(values: Partial<Record<"image" | "music" | "selectSound" | "chooseSound", string>>, extra: Record<string, Uint8Array>, options: { readonly canOpen?: (path: string) => boolean; readonly audio?: boolean } = {}): Promise<LinkFixture> {
  const host = createMemoryPlatformServices({ files: { [BKG_PATH]: example(BKG_PATH), ...extra } });
  const opened = await openBattleBackgroundDocument(host.fs, createDocumentIdentity("memory-project", BKG_PATH));
  ok(opened.ok);
  for (const [field, value] of Object.entries(values)) ok(opened.document.apply({ type: "set-battle-background-text", field: field as "image", value }).ok);
  const visited: string[] = [];
  const requests: { kind: string; content?: string; extensions: readonly string[] }[] = [];
  const played: { bytes: Uint8Array; format: string }[] = [];
  let audition: AuditionPanel | undefined;
  if (options.audio === true) {
    const controls = createAuditionControls({
      audioOutput: { play: async (bytes, format) => { played.push({ bytes, format }); return { ok: true, value: undefined }; }, stop: async () => ({ ok: true, value: undefined }) },
      fs: host.fs, projectId: "memory-project", layout: { projectFolder: "" }, main: null,
    });
    const commands = createCommandRegistry(createBattleBackgroundAuditionCommands(() => ({
      controls,
      reference: (cue) => opened.document.getSnapshot()[cue],
      resolvePath: async (reference) => ({ ok: true, path: `Media/${reference}` }),
    })));
    audition = { controls, commands };
  }
  const root = document.createElement("div");
  document.body.append(root);
  const view = mount(root, { nativeRegionBrushAuthoring: null,
    document: opened.document,
    services: host,
    navigation: {
      open: async (path) => { visited.push(path); return null; },
      pickAsset: async (request) => { requests.push({ kind: request.kind, extensions: request.extensions, ...(request.content === undefined ? {} : { content: request.content }) }); return { chosen: false as const }; },
      ...(options.canOpen === undefined ? {} : { canOpen: options.canOpen }),
    },
    ...(audition === undefined ? {} : { audition }),
  });
  await settle();
  return { root, document: opened.document, opened: visited, requests, played, dispose: () => { view.dispose(); root.remove(); } };
}
const hasButton = (root: HTMLElement, label: string): boolean => [...root.querySelectorAll("button")].some((candidate) => candidate.getAttribute("aria-label") === label);

test("a plain picture or sound the host cannot open shows no Open, while its picker and checks stay", async () => {
  const view = await mountLinks({ image: "shot.png", music: "battle.wav", selectSound: "missing.png" }, { "Bitmap/shot.png": new Uint8Array([137, 80, 78, 71]), "Media/battle.wav": WAV_HEADER }, { audio: true });
  try {
    await until(() => view.root.textContent?.includes("Missing file: Media/missing.png") === true, "a missing link is still diagnosed");
    equal(hasButton(view.root, "Open background picture"), false, "a found PNG has no editor to open in");
    equal(hasButton(view.root, "Open battle music"), false, "a found WAV has no editor to open in");
    equal(hasButton(view.root, "Open menu cursor sound"), false, "an unknown name offers nothing to open either");
    for (const label of ["Choose background picture", "Choose battle music", "Choose menu cursor sound"]) ok(hasButton(view.root, label), `${label} stays`);
    equal(button(view.root, "Play battle music").disabled, false, "the audition still reads the found file");
  } finally { view.dispose(); }
});

test("a tile bitmap link keeps Open and navigates; the same row loses Open when it names a PNG", async () => {
  const view = await mountLinks({ image: "arena.tbm" }, { [TBM]: new Uint8Array([1]) });
  try {
    await until(() => !button(view.root, "Open background picture").disabled, "the found tile bitmap enables Open");
    await act(() => button(view.root, "Open background picture").click());
    await settle();
    deepEqual(view.opened, [TBM], "Open hands over the checked project path");
    await type(field(view.root, "Background picture file"), "arena.png");
    await until(() => !hasButton(view.root, "Open background picture"), "naming a PNG removes Open");
    equal(view.document.getSnapshot().image, "arena.png", "removing Open never changes the reference");
  } finally { view.dispose(); }
});

test("an empty or missing picture link offers Open only as far as its file types can be opened", async () => {
  const view = await mountLinks({ image: "", music: "" }, {});
  try {
    equal(button(view.root, "Open background picture").disabled, true, "a picture may be a .tbm, which opens");
    equal(hasButton(view.root, "Open battle music"), false, "no sound type this host opens");
    await type(field(view.root, "Background picture file"), "gone.tbm");
    await until(() => view.root.textContent?.includes("Missing file: Bitmap/gone.tbm") === true, "a missing tile bitmap is reported");
    equal(button(view.root, "Open background picture").disabled, true, "a missing file cannot be opened");
  } finally { view.dispose(); }
});

test("a host that states it can open audio or pictures gets Open for them, and one that refuses a kind loses it", async () => {
  const accepts = (path: string): boolean => /\.(png|wav)$/i.test(path);
  const view = await mountLinks({ image: "shot.png", music: "battle.wav" }, { "Bitmap/shot.png": new Uint8Array([1]), "Media/battle.wav": WAV_HEADER }, { canOpen: accepts });
  try {
    await until(() => !button(view.root, "Open battle music").disabled, "the host's capability enables Open for a WAV");
    await act(() => button(view.root, "Open battle music").click());
    await settle();
    deepEqual(view.opened, ["Media/battle.wav"]);
    equal(button(view.root, "Open background picture").disabled, false);
    await type(field(view.root, "Background picture file"), "arena.tbm");
    await until(() => !hasButton(view.root, "Open background picture"), "the host's own answer wins over the registered kind");
  } finally { view.dispose(); }
});

test("the music and sound pickers offer the sounds the battle path plays and header-valid audio under another name; the picture picker does not", async () => {
  const view = await mountLinks({}, {});
  try {
    for (const label of ["Choose battle music", "Choose menu cursor sound", "Choose menu choice sound", "Choose fighter ready sound", "Choose action unavailable sound", "Choose background picture"]) {
      await act(() => button(view.root, label).click());
    }
    await settle();
    const audio = [".wav", ".mid", ".midi"];
    deepEqual(view.requests, [
      { kind: "media", content: "audio", extensions: audio },
      { kind: "media", content: "audio", extensions: audio },
      { kind: "media", content: "audio", extensions: audio },
      { kind: "media", content: "audio", extensions: audio },
      { kind: "media", content: "audio", extensions: audio },
      { kind: "bitmaps", extensions: [".tbm", ".bmp", ".png", ".jpg", ".jpeg", ".gif"] },
    ], "each fight-background picker keeps its own accepted set; compressed audio is audition/player only (14.16)");
  } finally { view.dispose(); }
});

test("a header-valid WAV at a .mp3 name plays without rewriting the reference; other bytes are refused and the reference stays", async () => {
  const view = await mountLinks({ music: "battle.mp3", chooseSound: "fake.wav" }, { "Media/battle.mp3": WAV_HEADER, "Media/fake.wav": NOT_AUDIO }, { audio: true });
  try {
    const edits = view.document.getSnapshot().edits.length;
    await until(() => !button(view.root, "Play battle music").disabled && !button(view.root, "Play menu choice sound").disabled, "both links resolve");
    await act(() => button(view.root, "Play battle music").click());
    await until(() => view.played.length === 1, "the mislabelled WAV reaches the host");
    deepEqual(view.played, [{ bytes: WAV_HEADER, format: "wav" }]);
    await act(() => button(view.root, "Play menu choice sound").click());
    await until(() => view.root.querySelector("[role=alert]")?.textContent?.includes('"fake.wav" is not one of those') === true, "the refusal is reported");
    equal(view.played.length, 1, "bytes that are not audio never reach the host");
    equal(view.document.getSnapshot().music, "battle.mp3");
    equal(view.document.getSnapshot().chooseSound, "fake.wav");
    equal(view.document.getSnapshot().edits.length, edits, "neither audition changed the document");
  } finally { view.dispose(); }
});
