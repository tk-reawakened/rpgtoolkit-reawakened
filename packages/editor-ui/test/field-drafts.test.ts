// Story 35.1 (#5013): the shared rule for typed text. It is a draft until its field is left, a choice goes in at once,
// a save takes what is still being typed, and a value the document cannot store stays in its field and refuses the save.
import { after, afterEach, before, beforeEach, test } from "node:test";
import { deepEqual, equal, ok } from "node:assert/strict";
import { GlobalRegistrator } from "@happy-dom/global-registrator";
import { createEditTracker, createPendingEdits, type PendingEdits } from "@tk-reawakened/editor-model";
import type * as Preact from "preact";
import type * as Fields from "../dist/field-drafts.js";

let preact: typeof Preact;
let fields: typeof Fields;
let watchTypedText: (page: Document) => void;
let rendering: typeof Preact.options.debounceRendering;

before(async () => {
  GlobalRegistrator.register();
  preact = await import("preact");
  fields = await import("../dist/field-drafts.js");
  ({ watchTypedText } = await import("../dist/field-undo.js"));
});
after(() => GlobalRegistrator.unregister());
beforeEach(() => {
  // A browser runs microtasks, and so a re-render, between two listeners of one event. An event sent by a script does
  // not, so this draws at once inside the listener that asked for it: the same order, without a browser.
  rendering = preact.options.debounceRendering;
  preact.options.debounceRendering = (draw) => draw();
});
afterEach(() => {
  if (rendering === undefined) delete preact.options.debounceRendering;
  else preact.options.debounceRendering = rendering;
  document.body.replaceChildren();
});

interface Values { readonly name: string; readonly size: number; readonly round: boolean }

interface Form {
  readonly stored: Values;
  readonly sent: Partial<Values>[];
  readonly edits: PendingEdits;
  readonly name: HTMLInputElement;
  readonly size: HTMLInputElement;
  readonly round: HTMLInputElement;
  discard(): HTMLButtonElement | null;
  refusal(): string;
  /** The next send waits until this is called. */
  hold(): () => void;
  /** The document refuses the next send with this reason. */
  refuse(reason: string): void;
  /** The document refuses every send that holds this name. */
  refuseName(name: string, reason: string): void;
  /** How many times the document was asked. */
  asked(): number;
  /** The document changes by itself, as an undo does. */
  undoTo(values: Partial<Values>): void;
}

/** A form over a plain record that stores a whole size from 1 to 9. */
function form(readOnly: boolean | (() => boolean) = false): Form {
  const { h, render } = preact;
  let stored: Values = { name: "Rowan", size: 3, round: false };
  const sent: Partial<Values>[] = [];
  const edits = createPendingEdits();
  let gate: Promise<void> | null = null;
  let reason: string | null = null;
  let banned: { readonly name: string; readonly why: string } | null = null;
  let asked = 0;
  const wrong = (size: number): boolean => !Number.isInteger(size) || size < 1 || size > 9;
  function View() {
    const model = fields.useFieldDrafts<Values>({
      pendingEdits: edits,
      readOnly: typeof readOnly === "function" ? readOnly() : readOnly,
      changed: (drafts) => Object.fromEntries(Object.entries(drafts).filter(([key, value]) => !Object.is(stored[key as keyof Values], value))),
      storable: ({ size, ...rest }) => size === undefined || wrong(size) ? rest : { ...rest, size },
      send: async (values) => {
        asked += 1;
        const waiting = gate;
        gate = null;
        await waiting;
        if (reason !== null) { const why = reason; reason = null; return why; }
        if (banned !== null && values.name === banned.name) return banned.why;
        sent.push(values);
        stored = { ...stored, ...values };
        return null;
      },
      refusals: { explicit: "explicit", guard: "guard", "package-preflight": "package" },
    });
    const shown = { ...stored, ...model.drafts };
    return h("div", { ...model.events },
      h("input", { id: "name", value: shown.name, onInput: (event) => model.stage("name", event.currentTarget.value) }),
      h("input", { id: "size", value: Number.isNaN(shown.size) ? "" : String(shown.size), onInput: (event) => model.stage("size", Number(event.currentTarget.value)) }),
      h("input", { id: "round", type: "checkbox", checked: shown.round, onChange: (event) => model.stage("round", event.currentTarget.checked) }),
      wrong(shown.size) ? h(fields.DiscardText, { discard: () => model.discard(["size"], () => document.getElementById("size")?.focus()) }) : null,
      h("p", { id: "refusal" }, model.refusal === null ? "" : `${model.refusal.message}: ${model.refusal.fields.join()}`));
  }
  const root = document.createElement("div");
  document.body.append(root);
  render(h(View, null), root);
  const box = (id: string): HTMLInputElement => root.querySelector<HTMLInputElement>(`#${id}`)!;
  return {
    get stored() { return stored; }, sent, edits, name: box("name"), size: box("size"), round: box("round"),
    discard: () => root.querySelector("button"),
    refusal: () => root.querySelector("#refusal")!.textContent ?? "",
    hold: () => { let open = (): void => {}; gate = new Promise((resolve) => { open = resolve; }); return () => open(); },
    refuse: (why) => { reason = why; },
    refuseName: (name, why) => { banned = { name, why }; },
    asked: () => asked,
    undoTo: (values) => { stored = { ...stored, ...values }; render(h(View, null), root); },
  };
}

function type(input: HTMLInputElement, text: string): void {
  input.focus();
  input.value = text;
  input.dispatchEvent(new Event("input", { bubbles: true }));
}
function leave(input: HTMLInputElement): void {
  input.dispatchEvent(new Event("change", { bubbles: true }));
  input.blur();
}
/** Lets a send's promise chain finish; no clock is read. */
const settled = (): Promise<void> => new Promise((resolve) => setTimeout(resolve, 0));

test("typed text goes in once, when its field is left, though the form redraws at every key", async () => {
  const f = form();
  for (const text of ["B", "Br", "Bry"]) { type(f.name, text); await settled(); }
  deepEqual(f.sent, [], "nothing goes in while the box is being typed in");
  equal(f.name.value, "Bry");
  ok(f.edits.holdsDraft(), "the host is told, so it asks before closing");
  leave(f.name);
  await settled();
  deepEqual(f.sent, [{ name: "Bry" }]);
  equal(f.edits.holdsDraft(), false);
});

test("a choice goes in at once", async () => {
  const f = form();
  f.round.focus();
  f.round.checked = true;
  f.round.dispatchEvent(new Event("change", { bubbles: true }));
  await settled();
  deepEqual(f.sent, [{ round: true }]);
});

test("a save, autosave, save guard and package check put in text still being typed; a query does not", async () => {
  for (const reason of ["explicit", "autosave", "guard", "package-preflight"] as const) {
    const f = form();
    type(f.name, "Bryn");
    deepEqual(await f.edits.settle(reason), { ok: true });
    deepEqual(f.sent, [{ name: "Bryn" }], reason);
  }
  const f = form();
  type(f.name, "Bryn");
  await f.edits.settle("query");
  deepEqual(f.sent, []);
  ok(f.edits.holdsDraft());
  await f.edits.settle("revert");
  equal(f.name.value, "Rowan", "a revert drops it");
  equal(f.edits.holdsDraft(), false);
});

test("a value the document cannot store stays in its field, refuses the save, and is discarded without an edit", async () => {
  const f = form();
  equal(f.discard(), null);
  type(f.size, "12");
  leave(f.size);
  type(f.name, "Bryn");
  leave(f.name);
  await settled();
  deepEqual(f.sent, [{ name: "Bryn" }], "the other field still goes in");
  equal(f.size.value, "12");
  deepEqual(await f.edits.settle("explicit"), { ok: false, kind: "held", message: "explicit" });
  deepEqual(await f.edits.settle("guard"), { ok: false, kind: "held", message: "guard" });
  deepEqual(await f.edits.settle("package-preflight"), { ok: false, kind: "held", message: "package" });
  deepEqual(await f.edits.settle("query"), { ok: true });
  equal(f.discard()?.textContent, "Discard unapplied text");
  f.discard()!.click();
  await settled();
  equal(f.size.value, "3", "the field shows the document's value");
  equal(document.activeElement?.id, "size", "the keyboard goes back to the field, because its button is gone");
  equal(f.discard(), null);
  equal(f.sent.length, 1, "discarding is not an edit");
  deepEqual(await f.edits.settle("explicit"), { ok: true });
});

test("text typed while a send runs is kept, and goes in when its field is left", async () => {
  const f = form();
  const open = f.hold();
  type(f.name, "Bryn");
  leave(f.name);
  type(f.name, "Brynn");
  open();
  await settled();
  deepEqual(f.sent, [{ name: "Bryn" }]);
  equal(f.name.value, "Brynn", "the answer to the first text does not replace the second");
  leave(f.name);
  await settled();
  deepEqual(f.sent, [{ name: "Bryn" }, { name: "Brynn" }]);
});

test("a field left while a send runs goes in after it, and a save waits for both", async () => {
  const f = form();
  const open = f.hold();
  type(f.name, "Bryn");
  leave(f.name);
  await settled();
  type(f.size, "5");
  leave(f.size);
  const saving = f.edits.settle("explicit");
  open();
  deepEqual(await saving, { ok: true });
  deepEqual(f.sent, [{ name: "Bryn" }, { size: 5 }]);
});

test("the document's own refusal names the fields it was about, and they stay drafts", async () => {
  const f = form();
  f.refuse("No such letter");
  type(f.name, "Bryn");
  leave(f.name);
  await settled();
  equal(f.refusal(), "No such letter: name");
  equal(f.name.value, "Bryn");
  ok(f.edits.holdsDraft());
  type(f.name, "Bryn"); leave(f.name);
  await settled();
  equal(f.refusal(), "", "taking the text clears the reason");
  deepEqual(f.sent, [{ name: "Bryn" }]);
});

test("a read-only form sends nothing", async () => {
  const f = form(true);
  type(f.name, "Bryn");
  leave(f.name);
  await settled();
  deepEqual(f.sent, []);
});

test("text put back to the document's value is no longer a draft, so an undo shows (#5013)", async () => {
  const f = form();
  type(f.name, "Rowanx");
  type(f.name, "Rowan");
  leave(f.name);
  await settled();
  deepEqual(f.sent, []);
  f.undoTo({ name: "Ash" });
  await settled();
  equal(f.name.value, "Ash", "no hidden draft covers the document's value");
  equal(f.edits.holdsDraft(), false);
});

test("a choice taken back while it is still being sent is sent too (#5013)", async () => {
  const f = form();
  const open = f.hold();
  const pick = (on: boolean): void => { f.round.checked = on; f.round.dispatchEvent(new Event("change", { bubbles: true })); };
  pick(true);
  await settled();
  pick(false);
  open();
  await settled();
  await settled();
  deepEqual(f.sent, [{ round: true }, { round: false }]);
  equal(f.round.checked, false);
});

test("the document's own reason is the one a save gives, and goes once its text is put back (#5013)", async () => {
  const f = form();
  f.refuse("that name is taken");
  type(f.name, "Bryn");
  leave(f.name);
  await settled();
  equal(f.refusal(), "that name is taken: name");
  f.refuse("that name is taken");
  deepEqual(await f.edits.settle("explicit"), { ok: false, kind: "held", message: "that name is taken" });
  type(f.name, "Rowan");
  leave(f.name);
  await settled();
  equal(f.refusal(), "");
  deepEqual(await f.edits.settle("explicit"), { ok: true });
});

test("text typed back to what its box held on arrival is settled on leaving, though no change event comes (#5013)", async () => {
  const f = form();
  type(f.name, "Bryn");
  await f.edits.settle("explicit");
  type(f.name, "Rowan");
  f.name.blur();
  await settled();
  deepEqual(f.sent, [{ name: "Bryn" }, { name: "Rowan" }]);
  equal(f.edits.holdsDraft(), false);
});

test("a value the document refused does not hold back the next field, and is still there to discard (#5015)", async () => {
  const f = form();
  f.refuse("Name is taken");
  type(f.name, "Fen"); leave(f.name);
  await settled();
  equal(f.refusal(), "Name is taken: name");
  type(f.size, "5"); leave(f.size);
  await settled();
  deepEqual(f.sent, [{ size: 5 }], "the size goes in without the refused name");
  equal(f.name.value, "Fen");
  equal(f.refusal(), "Name is taken: name", "the reason stays while the refused text does");
  f.refuse("Size is locked");
  type(f.size, "6"); leave(f.size);
  await settled();
  equal(f.refusal(), "Size is locked: name,size", "one Discard reaches both");
  type(f.name, "Fen"); leave(f.name);
  await settled();
  deepEqual(f.sent, [{ size: 5 }, { name: "Fen" }], "the same text typed again is tried again");
  f.refuse("Size is locked still");
  equal((await f.edits.settle("explicit")).ok, false, "and a save tries what is left");
  equal(f.refusal(), "Size is locked still: size");
  deepEqual(await f.edits.settle("explicit"), { ok: true });
  deepEqual(f.stored, { name: "Fen", size: 6, round: false });
});

test("a save beside a refused value gives the document's reason, and asks it only a few times (#5015)", async () => {
  const f = form();
  f.refuseName("Fen", "Name is taken");
  type(f.name, "Fen"); leave(f.name);
  deepEqual(await f.edits.settle("explicit"), { ok: false, kind: "held", message: "Name is taken" }, "while the text is being handed over");
  ok(f.asked() <= 2, `asked ${f.asked()} times`);
  type(f.size, "5");
  deepEqual(await f.edits.settle("explicit"), { ok: false, kind: "held", message: "Name is taken" }, "with another field typed beside it");
  deepEqual(f.sent, [{ size: 5 }]);
  ok(f.asked() <= 4, `asked ${f.asked()} times`);
});

test("a save waits for a form shut by another edit, and says so when it stays shut (#5386)", async () => {
  let shut = true;
  const f = form(() => shut);
  type(f.name, "Bryn");
  const other = createEditTracker();
  f.edits.register(other);
  const answered = other.begin();
  const saving = f.edits.settle("explicit");
  await settled();
  deepEqual(f.sent, []);
  shut = false;
  f.undoTo({});
  answered();
  deepEqual(await saving, { ok: true });
  deepEqual(f.sent, [{ name: "Bryn" }]);
  shut = true;
  f.undoTo({});
  type(f.name, "Fen");
  deepEqual(await f.edits.settle("explicit"), { ok: false, kind: "held", message: "the editor is busy with an earlier change or save; try again in a moment" });
});

test("text typed back to its start does not replace a value changed elsewhere meanwhile (#5386)", async () => {
  watchTypedText(document);
  const typed = (text: string): void => {
    f.name.focus();
    f.name.dispatchEvent(new InputEvent("beforeinput", { bubbles: true }));
    type(f.name, text);
  };
  const f = form();
  typed("Rowa");
  f.undoTo({ name: "Changed in another view" });
  typed("Rowan");
  leave(f.name);
  await settled();
  deepEqual(f.sent, []);
  equal(f.stored.name, "Changed in another view");
  equal(f.name.value, "Changed in another view");
  // Text the document refused is still a draft when it is typed back to: nothing else holds it.
  f.refuse("Name is taken");
  typed("Fen"); leave(f.name);
  await settled();
  typed("Fenn");
  typed("Fen");
  leave(f.name);
  await settled();
  equal(f.name.value, "Fen");
});
