import { after, afterEach, before, test } from "node:test";
import { deepEqual, equal, ok } from "node:assert/strict";
import { GlobalRegistrator } from "@happy-dom/global-registrator";
import { type BoardGuideGroup, buildNewBoard, createBoardDocument, createDocumentIdentity, createPendingEdits, type BoardCoordSystem, type BoardDocument, type ReferenceCreation, type SetBoardFieldsCommand } from "@tk-reawakened/editor-model";
import { createMemoryPlatformServices } from "@tk-reawakened/platform-services/testing";
import type { BoardImage, BoardVector } from "@tk-reawakened/core";
import type { BoardViewDocument } from "../src/mount.ts";

const PATH = "Boards/objects.brd";
let BoardObjectsView: typeof import("../dist/board-objects-view.js").BoardObjectsView;
let act: (callback: () => void | Promise<void>) => Promise<void> | void;
let createElement: typeof import("preact").createElement;
let render: typeof import("preact").render;

const cleanups: Array<() => void> = [];

afterEach(async () => {
  await act(() => { for (const cleanup of cleanups.splice(0)) cleanup(); });
});
before(async () => {
  GlobalRegistrator.register();
  ({ act } = await import("preact/test-utils"));
  ({ createElement, render } = await import("preact"));
  ({ BoardObjectsView } = await import("../dist/board-objects-view.js"));
});

after(() => GlobalRegistrator.unregister());

type Navigation = {
  open(path: string): Promise<string | null>;
  pickAsset(kind: "program" | "sprite" | "image", current: string): Promise<string | null>;
  referenceCreation?: ReferenceCreation;
  describeBoard?(path: string): Promise<import("@tk-reawakened/editor-model").BoardExitDescription>;
  pickArrival?(request: import("@tk-reawakened/editor-model").BoardArrivalPickRequest): Promise<import("@tk-reawakened/editor-model").BoardArrivalPickOutcome>;
  reportNotice?(message: string): void;
};

interface Setup {
  readonly doc: BoardDocument;
  readonly root: HTMLElement;
  readonly view: BoardViewDocument;
  readonly pendingEdits: ReturnType<typeof createPendingEdits>;
  readonly edited: Array<{ readonly label: string | undefined }>;
  savedBytes(): Uint8Array | undefined;
  renderView(mode: "vectors" | "programs" | "sprites" | "images", selected: number | null, navigation?: Navigation, waiting?: boolean): void;
  lock(groups: readonly BoardGuideGroup[]): void;
}

async function setup(mode: "vectors" | "programs" | "sprites" | "images" = "vectors", selected: number | null = 0, coordSystem: BoardCoordSystem = "2d"): Promise<Setup> {
  const built = buildNewBoard({ name: "objects", coordSystem, pixelCoordinates: false, width: 4, height: 3, layers: 2, backgroundImage: "", template: null });
  if (!built.ok) throw new Error(built.message);
  const host = createMemoryPlatformServices({ files: { [PATH]: built.bytes } });
  const opened = createBoardDocument(host.fs, createDocumentIdentity("memory-project", PATH), built.bytes);
  if (!opened.ok) throw new Error(JSON.stringify(opened.error));
  const doc = opened.document;
  const points = [{ x: 1, y: 2 }, { x: 3, y: 4 }];
  const position = coordSystem === "iso-stacked" ? { x: 96, y: 32 } : coordSystem === "iso-rotated" ? { x: 96, y: 0 } : { x: 16, y: 31 };
  const initial = await doc.apply({ type: "set-board-fields", fields: {
    vectors: [{ points, attributes: 8, closed: -1, layer: 1, type: 2, handle: "reserved-handle" }],
    programs: [{ program: "sample.prg", graphic: "reserved-graphic", initialVar: "", initialValue: "", finalVar: "", finalValue: "", activate: 0, activationType: 0, repeatDistance: 0, layer: 1, points, closed: -1, handle: "reserved-handle" }],
    sprites: [{ itemFile: "sample.itm", activationPrg: "", multitaskPrg: "", initialVar: "", initialValue: "", finalVar: "", finalValue: "", loadingVar: "", loadingValue: "", activate: 0, activationType: 0, ...position, layer: 1, reserved: -1 }],
    images: [{ file: "sample.png", left: 4, top: 5, layer: 1, drawType: 1, transparent: { r: 2, g: 3, b: 4 }, reserved: 75 }],
  } });
  if (!initial.ok) throw new Error(initial.rejection.message);
  ok((await doc.save()).ok);
  const pendingEdits = createPendingEdits();
  const edited: Array<{ readonly label: string | undefined }> = [];
  const view: BoardViewDocument = {
    kind: doc.kind, identity: doc.identity, getSnapshot: () => doc.getSnapshot(), subscribe: (listener) => doc.subscribe(listener),
    apply: (command) => doc.apply(command), save: () => doc.save(), resolveConflict: (choice) => doc.resolveConflict(choice),
    preview: async () => ({ ok: false, code: "not-supported", message: "not used" }), undo: () => doc.undo(), redo: () => doc.redo(),
  };
  const root = document.createElement("div");
  document.body.append(root);
  let activeMode = mode;
  let activeSelected = selected;
  let activeNavigation: Parameters<Setup["renderView"]>[2];
  let lockedGuides: readonly BoardGuideGroup[] = [];
  const renderView = (nextMode: typeof mode, index: number | null, navigation?: Navigation, waiting = false): void => {
    activeMode = nextMode;
    activeSelected = index;
    activeNavigation = navigation;
    const snapshot = doc.getSnapshot();
    render(createElement(BoardObjectsView, {
      doc: view, snapshot, mode: nextMode, selection: index === null ? null : { kind: nextMode, index }, pointSelection: [], disabled: false, waiting, lockedGuides, pendingEdits,
      onEdited: (event) => { const record = doc.getSnapshot().edits.find((entry) => entry.editId === event.editId); edited.push({ label: record?.label }); }, onSelect: (selected) => renderView(activeMode, selected, activeNavigation), onSelectPoints: () => undefined, onCreate: async () => true,
      onReturnToDraft: (selection) => renderView(selection.kind, selection.index, activeNavigation),
      onDelete: async () => {
        if (activeSelected === null) return false;
        const fields = { [activeMode]: doc.getSnapshot()[activeMode].filter((_, index) => index !== activeSelected) } as SetBoardFieldsCommand["fields"];
        const result = doc.apply({ type: "set-board-fields", fields });
        if (result.ok) renderView(activeMode, null, activeNavigation);
        return result.ok;
      },
      onReorder: async () => true, onPickTransparent: () => undefined, ...(navigation === undefined ? {} : { navigation }),
    }), root);
  };
  const unsubscribe = doc.subscribe(() => renderView(activeMode, activeSelected, activeNavigation));
  cleanups.push(() => { unsubscribe(); render(null, root); root.remove(); });
  await act(() => renderView(mode, selected));
  const lock = (groups: readonly BoardGuideGroup[]): void => { lockedGuides = groups; renderView(activeMode, activeSelected, activeNavigation); };
  return { doc, root, renderView, lock, view, pendingEdits, edited, savedBytes: () => host.bytesOf(PATH) };
}

async function input(root: HTMLElement, label: string, value: string): Promise<void> {
  await act(() => {
    const field = root.querySelector<HTMLInputElement | HTMLTextAreaElement>(`[aria-label="${label}"]`);
    if (!field) throw new Error(`missing input: ${label}`);
    field.focus();
    field.value = value;
    field.dispatchEvent(new Event("input", { bubbles: true }));
  });
}

/** Types into a field and leaves it, which puts the text on the board. */
async function enter(root: HTMLElement, label: string, value: string): Promise<void> {
  await input(root, label, value);
  await act(async () => {
    const field = root.querySelector<HTMLInputElement>(`[aria-label="${label}"]`)!;
    field.dispatchEvent(new Event("change", { bubbles: true }));
    field.blur();
    // One macrotask turn lets the commit's promise chain finish; no clock is read.
    await new Promise<void>((resolve) => setTimeout(resolve, 0));
  });
}
const refusals = (root: HTMLElement): string[] => [...root.querySelectorAll('[role="status"]')].map((status) => status.textContent ?? "").filter((text) => text.startsWith("Fix point"));
const discards = (root: HTMLElement): HTMLButtonElement[] => [...root.querySelectorAll("button")].filter((button) => button.textContent === "Discard unapplied text");

async function click(root: HTMLElement, label: string): Promise<void> {
  await act(() => undefined);
  await act(async () => {
    const button = [...root.querySelectorAll("button")].find((candidate) => candidate.textContent?.trim() === label);
    if (!button) throw new Error(`missing button: ${label}`);
    button.click();
    await new Promise<void>((resolve) => setTimeout(resolve, 0));
  });
  // `act` draws when it ends, and a chosen value is sent by that drawing: let the answer arrive and be drawn as well.
  await act(async () => { await new Promise<void>((resolve) => setTimeout(resolve, 0)); });
}

test("a field goes on the board when it is left, each as one undo step, with no Apply (#5015)", async () => {
  const s = await setup();
  const original = s.doc.getSnapshot().vectors[0] as BoardVector;
  const steps = s.doc.getSnapshot().edits.length;
  await input(s.root, "Point 1 X", "37");
  equal(s.doc.getSnapshot().vectors[0]?.points[0]?.x, 1, "text being typed waits for its field to be left");
  ok(s.pendingEdits.holdsDraft(), "and the host is told of it");
  await enter(s.root, "Point 1 X", "37");
  await enter(s.root, "Handle", "entry");
  const saved = s.doc.getSnapshot().vectors[0] as BoardVector;
  equal(saved.points[0]?.x, 37);
  equal(saved.handle, "entry");
  equal(saved.closed, original.closed);
  equal(saved.attributes, original.attributes);
  equal(s.doc.getSnapshot().edits.length, steps + 2);
  equal(s.edited.length, 2, "the host hears of each");
  equal([...s.root.querySelectorAll("button")].some((button) => /^(Apply|Discard)/.test(button.textContent ?? "")), false);
  await act(() => { s.doc.undo(); });
  equal(s.root.querySelector<HTMLInputElement>('[aria-label="Handle"]')?.value, original.handle);
  equal(s.root.querySelector<HTMLInputElement>('[aria-label="Point 1 X"]')?.value, "37");
});

test("a value the board cannot store stays in its field, refuses the save and can be discarded (#5015)", async () => {
  const s = await setup();
  await enter(s.root, "Point 1 X", "2147483648");
  equal(s.root.querySelector<HTMLInputElement>('[aria-label="Point 1 X"]')?.value, "2147483648");
  equal(s.doc.getSnapshot().vectors[0]?.points[0]?.x, 1);
  const settled = await s.pendingEdits.settle("explicit");
  ok(!settled.ok && settled.message.includes("cannot store"));
  await enter(s.root, "Handle", "entry");
  equal(s.doc.getSnapshot().vectors[0]?.handle, "entry", "the other fields still go in");
  equal(discards(s.root).length, 1);
  await click(s.root, "Discard unapplied text");
  const field = s.root.querySelector<HTMLInputElement>('[aria-label="Point 1 X"]')!;
  equal(field.value, "1");
  equal(document.activeElement?.getAttribute("aria-label"), "Point 1 X", "the keyboard goes back to the field");
  equal(discards(s.root).length, 0);
  deepEqual(await s.pendingEdits.settle("explicit"), { ok: true });
});

test("a program region's bad point is refused the same way (#5292)", async () => {
  const s = await setup("programs");
  await enter(s.root, "Point 2 X", "");
  deepEqual(refusals(s.root), ["Fix point 2 · Number missing"]);
  equal(s.doc.getSnapshot().programs[0]?.points[1]?.x, 3, "nothing is stored");
});

test("an object in a locked group says to unlock the group (#5292)", async () => {
  const s = await setup();
  const reason = (label: string): string => [...s.root.querySelectorAll("button")].find((button) => button.textContent?.trim() === label)!.title;
  await act(() => { s.lock(["walk-behind"]); });
  for (const label of ["Remove slot", "Move up", "Move down"]) equal(reason(label), "Unlock group first", label);
  await act(() => { s.lock([]); });
  equal(reason("Move up"), "Cannot move earlier");
  await enter(s.root, "Layer", "9");
  for (const label of ["Remove slot", "Move up", "Move down"]) equal(reason(label), "Fix text first", label);
});



test("Discard and Undo show the stored number while the field still has focus (#5292)", async () => {
  const s = await setup();
  const field = (): string => s.root.querySelector<HTMLInputElement>('[aria-label="Point 1 X"]')!.value;
  await enter(s.root, "Point 1 X", "1.5");
  await click(s.root, "Discard unapplied text");
  equal(field(), "1");
  await input(s.root, "Point 1 X", "37");
  await act(async () => { await s.pendingEdits.settle("explicit"); });
  equal(s.doc.getSnapshot().vectors[0]?.points[0]?.x, 37, "a save takes text still being typed");
  await act(() => { s.doc.undo(); });
  equal(field(), "1");
});

test("an error in the folded Vertices section shows on its heading and beneath it (#5275)", async () => {
  const s = await setup();
  const section = s.root.querySelector<HTMLDetailsElement>("details:has([aria-label='Point 1 X'])")!;
  const heading = section.querySelector("summary")!;
  equal(section.open, false);
  equal(heading.textContent, "Vertices (board pixels)");
  for (const [label, value, point, problem] of [["Point 2 Y", "2147483648", 2, "Outside allowed range"], ["Point 1 X", "", 1, "Number missing"], ["Point 1 X", "1.5", 1, "Whole numbers only"]] as const) {
    const before = s.doc.getSnapshot().vectors[0]?.points;
    await enter(s.root, label, value);
    ok(heading.textContent!.includes(`Fix point ${point} · ${problem}`), "the folded heading names the point and what is wrong");
    equal(s.root.querySelector(`[aria-label="${label}"]`)!.getAttribute("aria-invalid"), "true");
    equal(refusals(s.root).join(), `Fix point ${point} · ${problem}`);
    equal(section.contains(discards(s.root)[0]!), false, "Discard is in reach while the section is folded");
    deepEqual(s.doc.getSnapshot().vectors[0]?.points, before, "nothing is stored");
    await enter(s.root, label, "9");
    equal(heading.textContent, "Vertices (board pixels)", "a corrected point clears the heading");
    deepEqual(refusals(s.root), []);
  }
  deepEqual(s.doc.getSnapshot().vectors[0]?.points, [{ x: 9, y: 2 }, { x: 3, y: 9 }]);
});

test("the slot removal dialog and its disabled reason are short and say what happens (#5275)", async () => {
  const s = await setup();
  const remove = [...s.root.querySelectorAll("button")].find((button) => button.textContent?.trim() === "Remove slot")!;
  await enter(s.root, "Layer", "9");
  equal(remove.title, "Fix text first");
  await click(s.root, "Discard unapplied text");
  await click(s.root, "Remove slot");
  deepEqual([...s.root.querySelectorAll("dialog p")].map((line) => line.textContent), ["Later slots renumber.", "Undo reverses this."]);
});

test("cancelled asset choice leaves the image draft and document unchanged", async () => {
  const s = await setup("images");
  const before = s.doc.getSnapshot().images[0] as BoardImage;
  const bytes = s.doc.serialize();
  let picks = 0;
  const navigation = { open: async () => null, pickAsset: async () => { picks += 1; return null; } };
  s.renderView("images", 0, navigation);
  await click(s.root, "Choose image");
  equal(picks, 1);
  equal(s.root.querySelector<HTMLInputElement>('[aria-label="Image file"]')?.value, before.file);
  deepEqual(s.doc.getSnapshot().images[0], before);
  deepEqual(s.doc.serialize(), bytes);
  equal(s.doc.getSnapshot().dirty, false);
});
test("cancelled slot-removal confirmation preserves the saved board", async () => {
  const s = await setup();
  const bytes = s.doc.serialize();
  const storage = s.root.querySelector<HTMLDetailsElement>("details:has(select[aria-label='Stored slot'])");
  ok(storage);
  equal(storage.querySelector("summary")?.textContent, "Object storage");
  equal(storage.open, false, "storage does not lead the inspector");
  equal(s.root.querySelector("h2")?.textContent, "Walk-behind 1");
  storage.open = true;
  await click(s.root, "Remove slot");
  ok(s.root.querySelector<HTMLDialogElement>("dialog")?.open, "renumbering requires confirmation");
  const cancel = s.root.querySelector<HTMLButtonElement>('dialog button[value="cancel"]');
  ok(cancel);
  await act(() => cancel.click());
  deepEqual(s.doc.serialize(), bytes);
  equal(s.doc.getSnapshot().dirty, false);
});
test("run-once condition uses the native UUID source and persists both condition variables", async () => {
  const s = await setup("programs");
  const original = globalThis.crypto.randomUUID;
  const uuid = "12345678-1234-4234-8234-123456789abc";
  Object.defineProperty(globalThis.crypto, "randomUUID", { configurable: true, value: () => uuid });
  try {
    await click(s.root, "Run once");
      const saved = s.doc.getSnapshot().programs[0]!;
    equal(saved.initialVar, uuid.replaceAll("-", ""));
    equal(saved.initialValue, "");
    equal(saved.finalVar, uuid.replaceAll("-", ""));
    equal(saved.finalValue, "_guid");
    equal(saved.activate, 1);
  } finally {
    Object.defineProperty(globalThis.crypto, "randomUUID", { configurable: true, value: original });
  }
});
test("toggling one under-vector flag keeps unrelated attribute bits", async () => {
  const s = await setup();
  await act(() => {
    const field = s.root.querySelector<HTMLInputElement>('input[aria-label="All lower layers"]');
    if (!field) throw new Error("missing under-vector flag");
    field.checked = true;
    field.dispatchEvent(new Event("change", { bubbles: true }));
  });
  equal(s.doc.getSnapshot().vectors[0]?.attributes, 10);
});
test("sprite tile coordinates use the stored bottom-centre base point", async () => {
  const s = await setup("sprites");
  await act(() => {
    const field = s.root.querySelector<HTMLSelectElement>('select[aria-label="Position units"]');
    if (!field) throw new Error("missing sprite position units");
    field.value = "tiles";
    field.dispatchEvent(new Event("change", { bubbles: true }));
  });
  await enter(s.root, "X tile", "2");
  equal(s.doc.getSnapshot().sprites[0]?.x, 48);
  equal(s.doc.getSnapshot().sprites[0]?.y, 31);
});

test("text the board cannot store waits with its own object while another is selected (#5015)", async () => {
  const s = await setup();
  const bytes = s.doc.serialize();
  await enter(s.root, "Layer", "9");
  await act(() => s.renderView("images", 0));
  equal(s.root.querySelector('[aria-label="Image file"]'), null);
  ok(s.root.textContent?.includes("Vector slot 0 has text that is not on the board yet."));
  await click(s.root, "Return to it");
  equal(s.root.querySelector<HTMLInputElement>('[aria-label="Layer"]')?.value, "9");
  await act(() => s.renderView("images", 0));
  await click(s.root, "Discard unapplied text");
  equal(s.root.querySelector<HTMLInputElement>('[aria-label="Image file"]')?.value, "sample.png");
  deepEqual(s.doc.serialize(), bytes);
  equal(s.doc.getSnapshot().dirty, false);
});

test("text typed just before another object is selected goes to the object it was typed for (#5015)", async () => {
  const s = await setup();
  const first = s.doc.getSnapshot().vectors[0] as BoardVector;
  const added = await s.doc.apply({ type: "set-board-fields", fields: { vectors: [first, { ...first, handle: "second" }] } });
  ok(added.ok);
  await act(() => s.renderView("vectors", 1));
  await input(s.root, "Handle", "typed");
  await act(async () => {
    const field = s.root.querySelector<HTMLInputElement>('[aria-label="Handle"]')!;
    field.dispatchEvent(new Event("change", { bubbles: true }));
    field.blur();
    s.renderView("vectors", 0);
    await new Promise<void>((resolve) => setTimeout(resolve, 0));
  });
  deepEqual(s.doc.getSnapshot().vectors.map((vector) => vector.handle), ["reserved-handle", "typed"]);
  equal(s.root.querySelector<HTMLInputElement>('[aria-label="Handle"]')?.value, "reserved-handle");
});

test("text typed while the object changed underneath is refused, and can be tried again after discard", async () => {
  const s = await setup();
  await input(s.root, "Handle", "staged");
  const latest = s.doc.getSnapshot().vectors[0] as BoardVector;
  const result = await s.doc.apply({ type: "set-board-fields", fields: { vectors: [{ ...latest, points: [{ x: 27, y: 2 }, ...latest.points.slice(1)] }] } });
  ok(result.ok);
  await enter(s.root, "Handle", "staged");
  ok(s.root.textContent?.includes("This object changed while the text was being typed."));
  equal([...s.root.querySelectorAll("button")].find((button) => button.textContent?.trim() === "Remove slot")!.title, "Fix text first");
  equal((s.doc.getSnapshot().vectors[0] as BoardVector).handle, latest.handle);
  await click(s.root, "Discard unapplied text");
  await enter(s.root, "Handle", "retry");
  equal((s.doc.getSnapshot().vectors[0] as BoardVector).handle, "retry");
  equal((s.doc.getSnapshot().vectors[0] as BoardVector).points[0]?.x, 27);
});

test("inline RPGCode textarea preserves comments and newlines through Save and reopen", async () => {
  const s = await setup("programs");
  const initial = s.doc.getSnapshot().programs[0]!;
  const inline = { ...initial, program: "say \"hello\"\n// keep this comment\nwait 1" };
  const seeded = await s.doc.apply({ type: "set-board-fields", fields: { programs: [inline] } });
  ok(seeded.ok);
  await s.doc.save();
  await act(() => s.renderView("programs", 0));
  const value = "say \"updated\"\n// keep this comment\nwait 2";
  await enter(s.root, "Inline RPGCode", value);
  await s.doc.save();
  const bytes = s.savedBytes();
  ok(bytes);
  const reopened = createBoardDocument(createMemoryPlatformServices({ files: { [PATH]: bytes } }).fs, s.doc.identity, bytes);
  ok(reopened.ok);
  equal(reopened.document.getSnapshot().programs[0]?.program, value);
});

test("changed invalid layer is refused while an untouched unusual loaded layer remains editable", async () => {
  const s = await setup();
  const original = s.doc.getSnapshot().vectors[0] as BoardVector;
  const seeded = await s.doc.apply({ type: "set-board-fields", fields: { vectors: [{ ...original, layer: 9 }] } });
  ok(seeded.ok);
  await act(() => s.renderView("vectors", 0));
  await enter(s.root, "Handle", "allowed");
  equal((s.doc.getSnapshot().vectors[0] as BoardVector).layer, 9);
  await enter(s.root, "Layer", "3");
  ok(s.root.querySelector('[role="status"]')?.textContent);
  equal((s.doc.getSnapshot().vectors[0] as BoardVector).layer, 9);
});
test("changed invalid stairs target layer is refused", async () => {
  const s = await setup();
  const vector = s.doc.getSnapshot().vectors[0] as BoardVector;
  const seeded = await s.doc.apply({ type: "set-board-fields", fields: { vectors: [{ ...vector, type: 8, attributes: 1 }] } });
  ok(seeded.ok);
  await act(() => s.renderView("vectors", 0));
  await enter(s.root, "Stairs target layer", "3");
  ok(s.root.querySelector('[role="status"]')?.textContent);
  equal((s.doc.getSnapshot().vectors[0] as BoardVector).attributes, 1);
});

test("choosing Stairs requires a valid newly interpreted target layer", async () => {
  const s = await setup();
  await act(() => {
    const type = s.root.querySelector<HTMLSelectElement>('[aria-label="Type"]');
    ok(type);
    type.value = "8";
    type.dispatchEvent(new Event("change", { bubbles: true }));
  });
  ok(s.root.textContent?.includes("Use a layer from 1 to 2"), "the target layer it still needs is asked for");
  equal(s.doc.getSnapshot().vectors[0]!.type, 2);
  equal(s.doc.getSnapshot().vectors[0]!.attributes, 8);
  await enter(s.root, "Stairs target layer", "1");
  equal(s.doc.getSnapshot().vectors[0]!.type, 8);
  equal(s.doc.getSnapshot().vectors[0]!.attributes, 1);
});

test("raster image Open is unavailable while tile-bitmap Open remains available", async () => {
  const s = await setup("images");
  let opened = "";
  const navigation = { open: async (path: string) => { opened = path; return null; }, pickAsset: async () => null };
  s.renderView("images", 0, navigation);
  const open = [...s.root.querySelectorAll("button")].find((button) => button.textContent === "Open image");
  ok(open?.disabled);
  await enter(s.root, "Image file", "Boards/picture.tbm");
  const currentOpen = [...s.root.querySelectorAll("button")].find((button) => button.textContent === "Open image");
  ok(currentOpen && !currentOpen.disabled);
  await click(s.root, "Open image");
  equal(opened, "Boards/picture.tbm");
});
test("Undoing slot renumbering prevents a draft from overwriting the restored record", async () => {
  const s = await setup();
  const first = s.doc.getSnapshot().vectors[0] as BoardVector;
  const second = { ...first, handle: "second", points: [{ x: 30, y: 31 }] };
  const seeded = await s.doc.apply({ type: "set-board-fields", fields: { vectors: [first, second] } });
  ok(seeded.ok);
  const removed = await s.doc.apply({ type: "set-board-fields", fields: { vectors: [second] } });
  ok(removed.ok);
  await act(() => s.renderView("vectors", 0));
  await input(s.root, "Handle", "staged survivor");
  ok((await s.doc.undo()).ok);
  await enter(s.root, "Handle", "staged survivor");
  ok(s.root.querySelector('[role="status"]')?.textContent);
  equal((s.doc.getSnapshot().vectors[0] as BoardVector).handle, first.handle);
  equal((s.doc.getSnapshot().vectors[1] as BoardVector).handle, "second");
});

for (const [layout, field, value, expected] of [
  ["iso-stacked", "Y tile", "4", { x: 64, y: 48 }],
  ["iso-rotated", "X tile", "3", { x: 128, y: 16 }],
] as const) {
  test(`${layout} tile position edits update both stored pixel axes`, async () => {
    const s = await setup("sprites", 0, layout);
    await act(() => {
      const units = s.root.querySelector<HTMLSelectElement>('[aria-label="Position units"]');
      ok(units);
      units.value = "tiles";
      units.dispatchEvent(new Event("change", { bubbles: true }));
    });
    await enter(s.root, field, value);
      const sprite = s.doc.getSnapshot().sprites[0]!;
    deepEqual({ x: sprite.x, y: sprite.y }, expected);
  });
}

test("immediate Save waits for the inspector acknowledgement and writes the accepted record", async () => {
  const s = await setup();
  let acknowledge: (() => void) | null = null;
  s.view.apply = (command) => new Promise((resolve) => {
    acknowledge = () => resolve(s.doc.apply(command));
  });
  await enter(s.root, "Handle", "saved after acknowledgement");
  let saved = false;
  const save = s.pendingEdits.settle().then(() => s.doc.save()).then((result) => { ok(result.ok); saved = true; });
  // Let the in-memory save drain its microtasks without acknowledging the edit.
  await new Promise<void>((resolve) => setImmediate(resolve));
  equal(saved, false);
  ok(acknowledge !== null);
  await act(async () => { acknowledge!(); await save; });
  const bytes = s.savedBytes();
  ok(bytes !== undefined);
  const reopenedHost = createMemoryPlatformServices({ files: { [PATH]: bytes } });
  const reopened = createBoardDocument(reopenedHost.fs, s.doc.identity, bytes);
  ok(reopened.ok);
  equal(reopened.document.getSnapshot().vectors[0]!.handle, "saved after acknowledgement");
});

test("invalidated asset picker reports a workbench-visible refusal without dirtying the board", async () => {
  const s = await setup("images");
  const original = s.doc.getSnapshot().images[0]!.file;
  let complete: ((value: string | null) => void) | null = null;
  let notice: string | null = null;
  const navigation: Navigation = {
    open: async () => null,
    pickAsset: () => new Promise<string | null>((resolve) => { complete = resolve; }),
    reportNotice: (message) => { notice = message; },
  };
  await act(() => s.renderView("images", 0, navigation));
  await click(s.root, "Choose image");
  ok(complete);
  await act(() => s.renderView("images", null, navigation));
  await act(async () => { complete!("replacement.png"); await Promise.resolve(); });
  equal(s.doc.getSnapshot().images[0]!.file, original);
  equal(s.doc.getSnapshot().dirty, false);
  equal(notice, "The original board selection changed before the asset was chosen. Nothing was changed.");
});

test("reference rows name the shared definition and keep placement overrides separate", async () => {
  const s = await setup("sprites");
  const navigation: Navigation = { open: async () => null, pickAsset: async () => null };
  s.renderView("sprites", 0, navigation);
  await act(() => undefined);
  const row = s.root.querySelector('[data-reference-kind="item"]');
  equal(row?.getAttribute("data-reference-name"), "sample");
  ok(row?.textContent?.includes("Item definition · sample"));
  ok([...s.root.querySelectorAll("h3")].some((heading) => heading.textContent === "Shared definition"));
  ok([...s.root.querySelectorAll("h3")].some((heading) => heading.textContent === "Placement on this board"));
  equal(s.root.querySelector('[data-command="board.object.openItem"]')?.getAttribute("aria-label"), "Open item");
});

test("Open sends the described item path and refuses a character file before asking the host", async () => {
  const s = await setup("sprites");
  const opened: string[] = [];
  const navigation: Navigation = { open: async (path) => { opened.push(path); return null; }, pickAsset: async () => null };
  s.renderView("sprites", 0, navigation);
  await click(s.root, "Open item");
  deepEqual(opened, ["sample.itm"]);

  const latest = s.doc.getSnapshot().sprites[0]!;
  await s.doc.apply({ type: "set-board-fields", fields: { sprites: [{ ...latest, itemFile: "hero.tem" }] } });
  await act(() => s.renderView("sprites", 0, navigation));
  opened.length = 0;
  const open = s.root.querySelector<HTMLButtonElement>('[data-command="board.object.openItem"]');
  ok(open?.disabled);
  equal(open?.title, "Cannot open here", "the row itself says why");
  ok(s.root.querySelector('[data-reference-kind="item"]')?.textContent?.includes("Characters editor"));
  await click(s.root, "Open item");
  deepEqual(opened, []);
});

test("creating a program attaches only the new file through one named edit", async () => {
  const s = await setup("programs");
  const navigation: Navigation = {
    open: async () => null, pickAsset: async () => null,
    referenceCreation: { kinds: ["programs"], create: async () => ({ created: true, reference: "created-link.prg" }) },
  };
  s.renderView("programs", 0, navigation);
  await click(s.root, "New program");
  await act(async () => { await new Promise((resolve) => setTimeout(resolve, 0)); });
  equal(s.doc.getSnapshot().programs[0]?.program, "created-link.prg");
  ok(s.doc.getSnapshot().edits.at(-1)?.label?.startsWith("Attach program “created-link” to the placement"));
  deepEqual(s.edited.map((entry) => entry.label), [s.doc.getSnapshot().edits.at(-1)?.label]);
});

test("a created file is named and kept when the placement changed before the host returned", async () => {
  const s = await setup("programs");
  const navigation: Navigation = {
    open: async () => null, pickAsset: async () => null,
    referenceCreation: {
      kinds: ["programs"],
      create: async () => {
        const latest = s.doc.getSnapshot().programs[0]!;
        await s.doc.apply({ type: "set-board-fields", fields: { programs: [{ ...latest, layer: 2 }] } });
        return { created: true, reference: "late-link.prg" };
      },
    },
  };
  s.renderView("programs", 0, navigation);
  await click(s.root, "New program");
  await act(async () => { await new Promise((resolve) => setTimeout(resolve, 0)); });
  equal(s.doc.getSnapshot().programs[0]?.program, "sample.prg");
  const status = s.root.querySelector('[role="status"]')?.textContent ?? "";
  equal(status, "late-link.prg created · Not attached · Placement changed · Choose that file");
});

test("a created file the board refuses is to be chosen, not made again (#5322)", async () => {
  const s = await setup("programs");
  const notices: string[] = [];
  const apply = s.doc.apply.bind(s.doc);
  const navigation: Navigation = {
    open: async () => null, pickAsset: async () => null, reportNotice: (text) => notices.push(text),
    referenceCreation: {
      kinds: ["programs"],
      create: async () => {
        s.doc.apply = () => ({ ok: false, rejection: { reason: "invalid", message: "Edit out of date · Try again" } });
        return { created: true, reference: "late-link.prg" };
      },
    },
  };
  s.renderView("programs", 0, navigation);
  await click(s.root, "New program");
  await act(async () => { await new Promise((resolve) => setTimeout(resolve, 0)); });
  s.doc.apply = apply;
  deepEqual(notices, ["late-link.prg created · Not attached · Edit out of date · Choose that file"]);
  equal(s.root.querySelector('[role="status"]')?.textContent, notices[0]);
});

test("a cancelled creation attaches nothing and reports the host's reason", async () => {
  const s = await setup("programs");
  const bytes = s.doc.serialize();
  const navigation: Navigation = {
    open: async () => null, pickAsset: async () => null,
    referenceCreation: { kinds: ["programs"], create: async () => ({ created: false, message: "The new file was not written." }) },
  };
  s.renderView("programs", 0, navigation);
  await click(s.root, "New program");
  await act(async () => { await new Promise((resolve) => setTimeout(resolve, 0)); });
  deepEqual(s.doc.serialize(), bytes);
  equal(s.doc.getSnapshot().dirty, false);
  equal(s.root.querySelector('[role="status"]')?.textContent, "The new file was not written.");
});

test("New is absent for a reference kind the host cannot create", async () => {
  const s = await setup("sprites");
  const navigation: Navigation = {
    open: async () => null, pickAsset: async () => null,
    referenceCreation: { kinds: ["programs"], create: async () => ({ created: false }) },
  };
  s.renderView("sprites", 0, navigation);
  await act(() => undefined);
  equal([...s.root.querySelectorAll("button")].filter((button) => button.textContent?.trim() === "New item").length, 0);
});

test("the interaction inspector groups Name, When, Then, Only if and Placement and rewrites only the exit argument", async () => {
  const s = await setup("programs", 0);
  const base = s.doc.getSnapshot().programs[0]!;
  const seeded = await s.doc.apply({ type: "set-board-fields", fields: { programs: [{ ...base, program: '#  send( "second.brd" ,1, 1 ) ;' }] } });
  ok(seeded.ok);
  const navigation: Navigation = {
    open: async () => null,
    pickAsset: async () => null,
    describeBoard: async () => ({ ok: true, target: { path: "second.brd", coordType: 0, sizeX: 8, sizeY: 6, layers: 2 } }),
  };
  await act(() => s.renderView("programs", 0, navigation));
  const order = [...s.root.querySelectorAll("[data-inspector-section]")].map((element) => element.getAttribute("data-inspector-section"));
  deepEqual(order, ["name", "when", "then", "only-if", "placement"]);
  equal(s.root.querySelector('[data-board-exit="recognised"]') !== null, true);
  await enter(s.root, "Exit X", "4");
  equal(s.doc.getSnapshot().programs[0]!.program, '#  send( "second.brd" ,4, 1 ) ;');
  equal(s.edited.length, 1);
  const open = (): HTMLButtonElement => s.root.querySelector<HTMLButtonElement>('[data-command="board.object.openDestination"]')!;
  equal(open().disabled, false);
  await input(s.root, "Exit destination", "village.prg");
  equal(open().disabled, true, "Open destination follows the destination as it is typed");
});

test("text typed while the view is catching up with the board goes in once it has (#5015)", async () => {
  const s = await setup();
  await act(() => s.renderView("vectors", 0, undefined, true));
  equal(s.root.querySelector<HTMLInputElement>('[aria-label="Handle"]')!.disabled, false, "the field being typed in keeps the keyboard");
  await enter(s.root, "Handle", "entry");
  equal(s.doc.getSnapshot().vectors[0]?.handle, "reserved-handle");
  await act(async () => { s.renderView("vectors", 0); await new Promise<void>((resolve) => setTimeout(resolve, 0)); });
  equal(s.doc.getSnapshot().vectors[0]?.handle, "entry");
});

test("an opaque inline program stays source and shows no exit fields", async () => {
  const s = await setup("programs", 0);
  const base = s.doc.getSnapshot().programs[0]!;
  const seeded = await s.doc.apply({ type: "set-board-fields", fields: { programs: [{ ...base, program: 'say("hello")\nend()' }] } });
  ok(seeded.ok);
  await act(() => s.renderView("programs", 0, {
    open: async () => null, pickAsset: async () => null,
    describeBoard: async () => ({ ok: true, target: { path: "second.brd", coordType: 0, sizeX: 8, sizeY: 6, layers: 2 } }),
  }));
  equal(s.root.querySelector('[data-board-exit]'), null);
  equal(s.root.querySelector<HTMLTextAreaElement>('[aria-label="Inline RPGCode"]')?.value, 'say("hello")\nend()');
});

test("a picked arrival waits for its own Apply, which changes the point to the originating interaction only", async () => {
  const s = await setup("programs", 0);
  const base = s.doc.getSnapshot().programs[0]!;
  const seeded = await s.doc.apply({ type: "set-board-fields", fields: { programs: [{ ...base, program: 'send("second.brd", 1, 1)' }] } });
  ok(seeded.ok);
  let asked: string | null = null;
  const navigation: Navigation = {
    open: async () => null,
    pickAsset: async () => null,
    describeBoard: async () => ({ ok: true, target: { path: "second.brd", coordType: 0, sizeX: 8, sizeY: 6, layers: 2 } }),
    pickArrival: async (request) => {
      asked = request.source;
      return { picked: true, target: { path: "second.brd", coordType: 0, sizeX: 8, sizeY: 6, layers: 2 }, x: 2, y: 3, layer: 2 };
    },
  };
  await act(() => s.renderView("programs", 0, navigation));
  await click(s.root, "Pick arrival");
  equal(asked, 'send("second.brd", 1, 1)');
  equal(s.doc.getSnapshot().programs[0]!.program, 'send("second.brd", 1, 1)');
  equal(s.root.querySelector('[data-arrival-picked="true"]') !== null, true);
  await click(s.root, "Apply picked arrival");
  equal(s.doc.getSnapshot().programs[0]!.program, 'send("second.brd", 2, 3, 2)');
  equal(s.root.querySelector('[data-arrival-picked]'), null);
});

test("a picked arrival outside the destination is refused by Apply and changes nothing", async () => {
  const s = await setup("programs", 0);
  const base = s.doc.getSnapshot().programs[0]!;
  const seeded = await s.doc.apply({ type: "set-board-fields", fields: { programs: [{ ...base, program: 'send("second.brd", 1, 1)' }] } });
  ok(seeded.ok);
  await act(() => s.renderView("programs", 0, {
    open: async () => null, pickAsset: async () => null,
    describeBoard: async () => ({ ok: true, target: { path: "second.brd", coordType: 0, sizeX: 2, sizeY: 2, layers: 2 } }),
    pickArrival: async () => ({ picked: true, target: { path: "second.brd", coordType: 0, sizeX: 2, sizeY: 2, layers: 2 }, x: 7, y: 1, layer: 1 }),
  }));
  await click(s.root, "Pick arrival");
  await click(s.root, "Apply picked arrival");
  equal(s.doc.getSnapshot().programs[0]!.program, 'send("second.brd", 1, 1)');
  const status = [...s.root.querySelectorAll('[role="status"]')].map((element) => element.textContent ?? "").join(" ");
  ok(status.includes("between 1 and 2"));
});

test("an arrival that returns after the interaction changed is refused instead of written", async () => {
  const s = await setup("programs", 0);
  const base = s.doc.getSnapshot().programs[0]!;
  const seeded = await s.doc.apply({ type: "set-board-fields", fields: { programs: [{ ...base, program: 'send("second.brd", 1, 1)' }] } });
  ok(seeded.ok);
  let release: ((outcome: import("@tk-reawakened/editor-model").BoardArrivalPickOutcome) => void) | null = null;
  const navigation: Navigation = {
    open: async () => null,
    pickAsset: async () => null,
    describeBoard: async () => ({ ok: true, target: { path: "second.brd", coordType: 0, sizeX: 8, sizeY: 6, layers: 2 } }),
    pickArrival: async () => new Promise((resolve) => { release = resolve; }),
  };
  await act(() => s.renderView("programs", 0, navigation));
  await click(s.root, "Pick arrival");
  const changed = await s.doc.apply({ type: "set-board-fields", fields: { programs: [{ ...base, program: 'send("second.brd", 6, 6)' }] } });
  ok(changed.ok);
  await act(async () => {
    release?.({ picked: true, target: { path: "second.brd", coordType: 0, sizeX: 8, sizeY: 6, layers: 2 }, x: 2, y: 3, layer: 1 });
    await Promise.resolve();
    await Promise.resolve();
  });
  equal(s.doc.getSnapshot().programs[0]!.program, 'send("second.brd", 6, 6)');
  equal(s.root.querySelector('[data-arrival-picked]'), null);
  const status = [...s.root.querySelectorAll('[role="status"]')].map((element) => element.textContent ?? "").join(" ");
  ok(status.includes("changed while the arrival was being picked"));
});

test("an arrival's commands and the reference buttons give a true reason (#5306)", async () => {
  const s = await setup("programs", 0);
  const base = s.doc.getSnapshot().programs[0]!;
  ok((await s.doc.apply({ type: "set-board-fields", fields: { programs: [{ ...base, program: 'send("second.brd", 1, 1)' }, base] } })).ok);
  const navigation: Navigation = {
    open: async () => null, pickAsset: async () => null,
    describeBoard: async () => ({ ok: true, target: { path: "second.brd", coordType: 0, sizeX: 8, sizeY: 6, layers: 2 } }),
    pickArrival: async () => ({ picked: true, target: { path: "second.brd", coordType: 0, sizeX: 8, sizeY: 6, layers: 2 }, x: 2, y: 3, layer: 2 }),
  };
  await act(() => s.renderView("programs", 0, navigation));
  const reason = (id: string): string | undefined => s.root.querySelector<HTMLButtonElement>(`[data-command="board.object.${id}"]`)?.title;
  await click(s.root, "Pick arrival");
  await act(() => { s.lock(["interactions"]); });
  equal(reason("applyArrival"), "Unlock group first", "an arrival is picked, so that is not what is missing");
  await act(() => { s.lock([]); });
  await act(() => s.renderView("programs", 1, navigation));
  equal(s.root.querySelector("[data-arrival-picked]"), null, "the arrival is offered only with its own interaction");
  await act(() => s.renderView("programs", 0, navigation));
  await click(s.root, "Cancel picked arrival");
  equal(s.root.querySelector("[data-arrival-picked]"), null);
  await enter(s.root, "Exit X", "1.5");
  equal(reason("pickArrival"), "Correct or discard the unapplied text before picking an arrival.");
});

test("a reference that cannot be chosen or opened says so shortly (#5306)", async () => {
  const s = await setup("sprites", 0);
  const reason = (id: string): string | undefined => s.root.querySelector<HTMLButtonElement>(`[data-command="board.object.${id}"]`)?.title;
  equal(reason("chooseItem"), "Type reference instead");
  equal(reason("openItem"), "Opening unavailable here");
  await enter(s.root, "Item definition", "");
  equal(reason("openItem"), "Choose file first");
});

test("Discard drops only the wrong number, and the other points go in (#5015)", async () => {
  const s = await setup();
  await enter(s.root, "Point 1 X", "1.5");
  await enter(s.root, "Point 2 Y", "44");
  await click(s.root, "Discard unapplied text");
  deepEqual(s.doc.getSnapshot().vectors[0]?.points, [{ x: 1, y: 2 }, { x: 3, y: 44 }]);
});

test("wrong text in a field that is not shown still has its reason and Discard (#5015)", async () => {
  const s = await setup("sprites");
  const units = async (value: string): Promise<void> => {
    await act(() => {
      const select = s.root.querySelector<HTMLSelectElement>('[aria-label="Position units"]')!;
      select.value = value;
      select.dispatchEvent(new Event("change", { bubbles: true }));
    });
  };
  await units("tiles");
  await enter(s.root, "X tile", "");
  equal(discards(s.root).length, 1);
  await units("pixels");
  equal(discards(s.root).length, 1);
  await click(s.root, "Discard unapplied text");
  deepEqual(await s.pendingEdits.settle("explicit"), { ok: true });
});

test("text discarded while its exit is still being checked never goes in, nor onto another object (#5015)", async () => {
  const s = await setup("programs", 0);
  const base = s.doc.getSnapshot().programs[0]!;
  const inline = { ...base, program: 'send("second.brd", 1, 1)' };
  ok((await s.doc.apply({ type: "set-board-fields", fields: { programs: [inline, { ...inline, handle: "second" }] } })).ok);
  let answer = (): void => {};
  const checked = new Promise<void>((resolve) => { answer = resolve; });
  const navigation: Navigation = {
    open: async () => null,
    pickAsset: async () => null,
    describeBoard: async () => { await checked; return { ok: true, target: { path: "second.brd", coordType: 0, sizeX: 8, sizeY: 6, layers: 2 } }; },
  };
  await act(() => s.renderView("programs", 0, navigation));
  await enter(s.root, "Exit X", "4");
  await act(() => s.renderView("programs", 1, navigation));
  await click(s.root, "Discard unapplied text");
  await input(s.root, "Run if variable", "seen");
  await act(async () => { answer(); await new Promise<void>((resolve) => setTimeout(resolve, 0)); });
  equal(s.root.textContent?.includes("The change was not made"), false, "nor is anything said about it");
  await enter(s.root, "Run if variable", "seen");
  deepEqual(s.doc.getSnapshot().programs.map(({ program, initialVar }) => [program, initialVar]), [[inline.program, ""], [inline.program, "seen"]]);
});

test("a wrong stairs layer does not go along to another type (#5015)", async () => {
  const s = await setup();
  const type = async (value: string): Promise<void> => {
    await act(async () => {
      const select = s.root.querySelector<HTMLSelectElement>('[aria-label="Type"]')!;
      select.value = value;
      select.dispatchEvent(new Event("change", { bubbles: true }));
      await new Promise<void>((resolve) => setTimeout(resolve, 0));
    });
  };
  await type("8");
  equal(s.doc.getSnapshot().vectors[0]?.type, 2);
  await enter(s.root, "Stairs target layer", "9");
  await type("1");
  equal(s.doc.getSnapshot().vectors[0]?.type, 1);
  equal(s.doc.getSnapshot().vectors[0]?.attributes, 8);
});
