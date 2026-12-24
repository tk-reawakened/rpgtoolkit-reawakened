import { after, afterEach, before, test } from "node:test";
import { deepEqual, equal, ok } from "node:assert/strict";
import { GlobalRegistrator } from "@happy-dom/global-registrator";
import {
  buildNewBoard,
  cellCentre,
  createBoardDocument,
  createCommandRegistry,
  createDocumentIdentity,
  createPendingEdits,
  previewBoard,
  tileBasePoint,
  type BoardDocument,
  type BoardDocumentSnapshot,
  type BoardSettingsAppearance,
} from "@tk-reawakened/editor-model";
import { createMemoryPlatformServices } from "@tk-reawakened/platform-services/testing";
import type { AuditionControls, AuditionPanel } from "../src/board-audition.ts";
import type { BoardPropertiesNavigation } from "../src/board-properties-view.tsx";
import type { BoardViewDocument } from "../src/mount.ts";

const PATH = "Boards/properties.brd";
// A static component import would initialize Preact before happy-dom supplies its browser environment.
let BoardPropertiesView: typeof import("../src/board-properties-view.tsx").BoardPropertiesView;
let act: (callback: () => void | Promise<void>) => Promise<void> | void;
let createElement: typeof import("preact").createElement;
let render: typeof import("preact").render;

before(async () => {
  GlobalRegistrator.register();
  ({ act } = await import("preact/test-utils"));
  ({ createElement, render } = await import("preact"));
  ({ BoardPropertiesView } = await import("../dist/board-properties-view.js"));
});

after(() => GlobalRegistrator.unregister());
const cleanups: (() => void)[] = [];
afterEach(() => { for (const clean of cleanups.splice(0)) clean(); });

const VISITING = { canReturn: true, stack: [{ originPath: "Main/example.gam", targetPath: PATH, originViewKey: null }] };

interface Setup {
  readonly doc: BoardDocument;
  readonly root: HTMLElement;
  readonly pendingEdits: ReturnType<typeof createPendingEdits>;
  renderView(): void;
}

async function setup(audition?: AuditionPanel, navigation?: BoardPropertiesNavigation, onPreview?: (appearance: BoardSettingsAppearance | null) => void, minor?: number): Promise<Setup> {
  const built = buildNewBoard({ name: "properties", coordSystem: "2d", pixelCoordinates: false, width: 4, height: 3, layers: 2, backgroundImage: "", template: null });
  if (!built.ok) throw new Error(built.message);
  const host = createMemoryPlatformServices({ files: { [PATH]: built.bytes } });
  const opened = createBoardDocument(host.fs, createDocumentIdentity("memory-project", PATH), built.bytes);
  if (!opened.ok) throw new Error(JSON.stringify(opened.error));
  const doc = opened.document;
  const pendingEdits = createPendingEdits();
  let cachedSnapshot: BoardDocumentSnapshot | null = null;
  let cachedSource: BoardDocumentSnapshot | null = null;
  const snapshotOf = (): BoardDocumentSnapshot => {
    const latest = doc.getSnapshot();
    if (minor === undefined || latest.minor === minor) return latest;
    if (latest !== cachedSource) {
      cachedSource = latest;
      cachedSnapshot = { ...latest, minor };
    }
    return cachedSnapshot!;
  };
  const view: BoardViewDocument = {
    kind: doc.kind,
    identity: doc.identity,
    getSnapshot: snapshotOf,
    subscribe: (listener) => doc.subscribe(listener),
    apply: (command) => doc.apply(command),
    save: () => doc.save(),
    resolveConflict: (choice) => doc.resolveConflict(choice),
    preview: async (request) => {
      const picture = await previewBoard(host.fs, "memory-project", doc.serialize(), request);
      return picture.ok ? { ok: true, width: picture.width, height: picture.height, rgba: picture.rgba, warnings: picture.warnings, objectBounds: picture.objectBounds } : picture;
    },
    undo: () => doc.undo(),
    redo: () => doc.redo(),
  };
  const root = document.createElement("div");
  document.body.append(root);
  const renderView = (): void => {
    render(createElement(BoardPropertiesView, {
      doc: view,
      disabled: false,
      ...(audition === undefined ? {} : { audition }),
      ...(navigation === undefined ? {} : { navigation }),
      onEdited: () => undefined,
      onChooseStart: () => undefined,
      pendingEdits,
      ...(onPreview === undefined ? {} : { onPreview }),
    }), root);
  };
  // Every host redraws the inspector when the board changes.
  const unsubscribe = doc.subscribe(renderView);
  cleanups.push(() => { unsubscribe(); render(null, root); root.remove(); });
  await act(() => renderView());
  return { doc, root, pendingEdits, renderView };
}

function input(root: HTMLElement, label: string): HTMLInputElement {
  const found = root.querySelector<HTMLInputElement>(`input[aria-label="${label}"]`);
  if (found === null) throw new Error(`missing input ${label}`);
  return found;
}

async function editInput(root: HTMLElement, label: string, value: string): Promise<void> {
  await act(() => {
    const field = input(root, label);
    field.focus();
    field.value = value;
    field.dispatchEvent(new Event("input", { bubbles: true }));
  });
}

/** Types into a field and leaves it, which puts the text on the board. */
async function enter(root: HTMLElement, label: string, value: string): Promise<void> {
  await act(async () => {
    const field = root.querySelector<HTMLInputElement | HTMLTextAreaElement>(`[aria-label="${label}"]`)!;
    field.focus();
    field.value = value;
    field.dispatchEvent(new Event("input", { bubbles: true }));
    field.dispatchEvent(new Event("change", { bubbles: true }));
    field.blur();
    await settled();
  });
}
/** One macrotask turn lets a commit's promise chain finish; no clock is read. */
const settled = (): Promise<void> => new Promise((resolve) => setTimeout(resolve, 0));

async function click(root: HTMLElement, label: string): Promise<void> {
  await act(async () => {
    const button = [...root.querySelectorAll("button")].find((candidate) => candidate.textContent?.trim() === label);
    if (button === undefined) throw new Error(`missing button ${label}`);
    button.click();
    await settled();
  });
  // `act` draws when it ends, and a chosen value is sent by that drawing: let the answer arrive and be drawn as well.
  await act(async () => { await settled(); });
}

test("an inspector close cancels the initial-board confirmation and lets the user open it again", async () => {
  const targets: string[] = [];
  const { root } = await setup(undefined, { setInitialBoard: async (path) => { targets.push(path); return null; } });
  await click(root, "Set as initial board");
  const first = root.querySelector<HTMLDialogElement>("dialog[open]");
  ok(first);
  await act(() => { first.close(); });
  equal(root.querySelector("dialog"), null);
  deepEqual(targets, []);
  await click(root, "Set as initial board");
  ok(root.querySelector("dialog[open]"));
  await click(root, "Set initial board");
  deepEqual(targets, [PATH]);
});

async function toggle(root: HTMLElement, label: string): Promise<void> {
  await act(() => {
    const box = [...root.querySelectorAll("label")].find((candidate) => candidate.textContent?.trim() === label)?.querySelector<HTMLInputElement>("input") ?? null;
    if (box === null) throw new Error(`missing checkbox ${label}`);
    box.checked = !box.checked;
    box.dispatchEvent(new Event("change", { bubbles: true }));
  });
}

test("a board setting goes on the board when its field is left, each as one undo step, with no Apply (#5016)", async () => {
  const s = await setup();
  const start = s.doc.getSnapshot();
  await editInput(s.root, "Background music", "theme.mid");
  equal(s.doc.getSnapshot().revision, start.revision, "text being typed waits for its field to be left");
  await enter(s.root, "Background music", "theme.mid");
  await enter(s.root, "North link", "north.prg");
  await enter(s.root, "Board threads", "idle.prg\n\nlast.prg");
  await toggle(s.root, "Disable saving");
  await act(async () => { await settled(); });
  const board = s.doc.getSnapshot();
  equal(board.edits.length, start.edits.length + 4);
  equal(board.properties.backgroundMusic, "theme.mid");
  equal(board.properties.disableSaving, 1);
  equal(board.links.north, "north.prg");
  deepEqual(board.threads, ["idle.prg", "", "last.prg"]);
  deepEqual([board.constants, board.layerTitles, board.properties.start], [start.constants, start.layerTitles, start.properties.start], "nothing else changes");
  equal([...s.root.querySelectorAll("button")].some((button) => /^(Apply|Discard)/.test(button.textContent ?? "")), false);
  await act(() => { s.doc.undo(); s.doc.undo(); s.doc.undo(); s.renderView(); });
  equal(input(s.root, "North link").value, start.links.north);
  equal(input(s.root, "Background music").value, "theme.mid");
});

test("a start outside the board stays in its field, refuses the save and can be discarded (#5016)", async () => {
  const s = await setup();
  const before = s.doc.getSnapshot();
  await enter(s.root, "Start column", "5");
  equal(s.doc.getSnapshot().revision, before.revision, "a refused start does not create an edit");
  equal(s.root.querySelector('[role="alert"]')?.textContent, "Start column, row and layer must name a cell and layer on this board.");
  const settledSave = await s.pendingEdits.settle("explicit");
  ok(!settledSave.ok && settledSave.message.includes("cannot store"));
  await enter(s.root, "Background music", "theme.mid");
  equal(s.doc.getSnapshot().properties.backgroundMusic, "theme.mid", "the other settings still go in");
  await click(s.root, "Discard unapplied text");
  equal(input(s.root, "Start column").value, "3");
  equal(document.activeElement?.getAttribute("aria-label"), "Start column", "the keyboard goes back to the field");
  deepEqual(await s.pendingEdits.settle("explicit"), { ok: true });
});

test("a typed start goes in as the cell's own point, and stays undone when another setting changes (#5016)", async () => {
  const s = await setup();
  const original = s.doc.getSnapshot().properties.start;
  await enter(s.root, "Start column", "2");
  await enter(s.root, "Start row", "2");
  deepEqual(s.doc.getSnapshot().properties.start, { ...tileBasePoint(s.doc.getSnapshot(), { x: 1, y: 1 }), layer: 1 });
  ok(s.doc.undo().ok);
  ok(s.doc.undo().ok);
  await act(() => s.renderView());
  await enter(s.root, "Background music", "theme.mid");
  deepEqual(s.doc.getSnapshot().properties.start, original);
  equal(s.doc.getSnapshot().properties.backgroundMusic, "theme.mid");
});

test("typing a board link immediately after a start update keeps both", async () => {
  const s = await setup();
  const snapshot = s.doc.getSnapshot();
  const start = { ...cellCentre(snapshot, 1, 1), layer: 1 };
  await act(async () => {
    ok((await s.doc.apply({ type: "set-board-fields", fields: { properties: { ...snapshot.properties, start } } })).ok);
    s.renderView();
    // Type before the passive effects from the newly rendered document snapshot flush.
    const north = input(s.root, "North link");
    north.value = "north.prg";
    north.dispatchEvent(new Event("input", { bubbles: true }));
  });
  equal(input(s.root, "North link").value, "north.prg");
  await enter(s.root, "North link", "north.prg");
  equal(s.doc.getSnapshot().links.north, "north.prg");
  deepEqual(s.doc.getSnapshot().properties.start, start);
});

test("the audition buttons run their registry commands and do not drive the controls directly", async () => {
  const ran: string[] = [];
  const direct: string[] = [];
  const commands = createCommandRegistry(["board.audition.play", "board.audition.stop", "board.audition.loop"].map((id) => ({
    id,
    category: "Run" as const,
    label: id,
    run: () => {
      ran.push(id);
    },
  })));
  const controls: AuditionControls = {
    subscribe: () => () => undefined,
    getSnapshot: () => ({ loop: false, note: null }),
    beginPlay: () => 1,
    isPlayCurrent: () => true,
    setNote: () => undefined,
    setReference: () => undefined,
    setLoop: () => {
      direct.push("setLoop");
    },
    play: async () => {
      direct.push("play");
    },
    stop: () => {
      direct.push("stop");
    },
    dispose: () => undefined,
  };
  const s = await setup({ controls, commands });
  await click(s.root, "Play background music");
  await click(s.root, "Stop");
  await toggle(s.root, "Loop playback");
  deepEqual(ran, ["board.audition.play", "board.audition.stop", "board.audition.loop"]);
  deepEqual(direct, []);
});

test("board links and thread programs open through commands with their current value", async () => {
  const opened: string[] = [];
  const s = await setup(undefined, { open: async (path) => { opened.push(path); return null; } });
  const snapshot = s.doc.getSnapshot();
  await s.doc.apply({ type: "set-board-fields", fields: { links: { ...snapshot.links, north: "second.brd" }, threads: ["idle.prg"] } });
  await act(() => s.renderView());
  await act(() => undefined);
  const north = s.root.querySelector<HTMLButtonElement>('[aria-label="Open North link"]');
  ok(north);
  north.dispatchEvent(new Event("pointerdown", { bubbles: true }));
  north.click();
  await act(async () => { await Promise.resolve(); });
  deepEqual(opened, ["second.brd"]);

  const latest = s.doc.getSnapshot();
  await s.doc.apply({ type: "set-board-fields", fields: { links: { ...latest.links, west: "second.prg" } } });
  await act(() => s.renderView());
  await act(() => undefined);
  const west = s.root.querySelector<HTMLButtonElement>('[aria-label="Open West link"]');
  ok(west);
  west.dispatchEvent(new Event("pointerdown", { bubbles: true }));
  west.click();
  await act(async () => { await Promise.resolve(); });
  deepEqual(opened, ["second.brd", "second.prg"]);

  const thread = s.root.querySelector<HTMLButtonElement>('[aria-label="Open thread 1"]');
  ok(thread);
  thread.dispatchEvent(new Event("pointerdown", { bubbles: true }));
  thread.click();
  await act(async () => { await Promise.resolve(); });
  deepEqual(opened, ["second.brd", "second.prg", "idle.prg"]);
});

test("Return says why it was refused and can be pressed again (#5354)", async () => {
  const answers = ["Main/example.gam could not be returned to (busy).", null];
  let asked = 0;
  const visits = { getSnapshot: () => VISITING, subscribe: () => () => {} };
  const s = await setup(undefined, { visits, returnFromVisit: async () => answers[asked++]! });
  const back = (): HTMLButtonElement => [...s.root.querySelectorAll("button")].find((button) => button.textContent === "Return to board")!;
  await act(async () => { back().click(); });
  ok(s.root.textContent?.includes(answers[0]!), "the refusal is shown");
  equal(back().disabled, false);
  await act(async () => { back().click(); });
  equal(asked, 2);
  ok(!s.root.textContent?.includes("could not be returned to"), "the old refusal is gone");
});

test("board settings are grouped by task, the canvas stays beside the shelf, and typed values preview before they go in", async () => {
  const previews: (BoardSettingsAppearance | null)[] = [];
  const canvas = document.createElement("canvas");
  canvas.className = "tkr-board-canvas";
  document.body.append(canvas);
  const s = await setup(undefined, undefined, (appearance) => previews.push(appearance));
  deepEqual([...s.root.querySelectorAll(".tkr-board-properties > fieldset > legend")].map((legend) => legend.textContent),
    ["Board", "Appearance", "Start and connections", "Programs and data", "Encounters and rules"]);
  ok(canvas.isConnected, "the board canvas stays in the page while its settings are shown");
  equal(s.root.querySelector("dialog"), null, "settings are a shelf section, not a modal");
  equal(previews.at(-1), null, "the stored appearance shows until there is a draft");

  await editInput(s.root, "Ambient RGB Red", "40");
  const preview = previews.at(-1);
  ok(preview !== null && preview !== undefined);
  equal(preview.ambient.r, 40, "the edited ambient previews on the canvas");
  ok(canvas.isConnected, "editing a setting does not remove the canvas");

  await enter(s.root, "Ambient RGB Red", "999");
  equal(previews.at(-1), null, "a value the board cannot store is not previewed");
  await enter(s.root, "Ambient RGB Blue", "12");
  await click(s.root, "Discard unapplied text");
  deepEqual(s.doc.getSnapshot().properties.ambient, { r: 0, g: 0, b: 12 }, "only the wrong channel goes back");
  equal(previews.at(-1), null);
  equal(input(s.root, "Ambient RGB Red").value, "0");
});

test("choosing a picture stores it at once, and another project file is refused without changing the board", async () => {
  const s = await setup(undefined, { pickAsset: async () => ({ chosen: true, reference: "backdrop.png" }), imageExists: async () => true });
  await click(s.root, "Choose image");
  equal(input(s.root, "Background image").value, "backdrop.png");
  equal(s.doc.getSnapshot().properties.backgroundImage, "backdrop.png");

  await enter(s.root, "Background image", "Backdrop.PRG");
  equal(s.doc.getSnapshot().properties.backgroundImage, "backdrop.png", "a refused image kind changes nothing");
  ok(s.root.querySelector('[role="alert"]')?.textContent?.includes(".png"));
  equal(input(s.root, "Background image").getAttribute("aria-invalid"), "true");
});

test("a picture the project does not hold is refused and the board keeps its stored image", async () => {
  const s = await setup(undefined, { pickAsset: async () => ({ chosen: true, reference: "gone.png" }), imageExists: async () => false });
  const before = s.doc.getSnapshot().revision;
  await click(s.root, "Choose image");
  equal(s.doc.getSnapshot().revision, before, "a missing picture does not create an edit");
  equal(s.doc.getSnapshot().properties.backgroundImage, "");
  ok(s.root.querySelector('[role="alert"]')?.textContent?.includes("not in this project's Bitmap folder"));
  await enter(s.root, "Enter program", "intro.prg");
  equal(s.doc.getSnapshot().properties.enterPrg, "intro.prg", "the missing picture does not hold back another setting");
  equal(input(s.root, "Background image").value, "gone.png");
});

test("an ambient channel outside −255..255 is refused before any edit is made", async () => {
  const s = await setup();
  const before = s.doc.getSnapshot().revision;
  await enter(s.root, "Ambient RGB Red", "256");
  equal(s.doc.getSnapshot().revision, before);
  ok(s.root.querySelector('[role="alert"]')?.textContent?.includes("−255 to 255"));
  equal(input(s.root, "Ambient RGB Red").getAttribute("aria-invalid"), "true");
});

test("a pre-vector board explains the upgrade instead of offering settings", async () => {
  const s = await setup(undefined, undefined, undefined, 3);
  ok(s.root.textContent?.includes("Upgrade it to the vector layout"), "the gate says what to do");
  const fieldsets = [...s.root.querySelectorAll(".tkr-board-properties > fieldset")];
  ok(fieldsets.length > 0);
  ok(fieldsets.every((fieldset) => fieldset.hasAttribute("disabled")), "no settings control is editable before the upgrade");
});

test("an unusual stored value nobody changed raises no complaint and holds nothing back (#5016)", async () => {
  const s = await setup();
  const { properties } = s.doc.getSnapshot();
  ok((await s.doc.apply({ type: "set-board-fields", fields: { properties: { ...properties, backgroundDrawType: 7 } } })).ok);
  await act(async () => { await settled(); });
  await enter(s.root, "Background music", "theme.mid");
  equal(s.root.querySelector('[role="alert"]')?.textContent, undefined);
  deepEqual([s.doc.getSnapshot().properties.backgroundMusic, s.doc.getSnapshot().properties.backgroundDrawType], ["theme.mid", 7]);
});

test("correcting a wrong start column keeps a layer the board was given meanwhile (#5016)", async () => {
  const s = await setup();
  await enter(s.root, "Start column", "99");
  const { properties } = s.doc.getSnapshot();
  await act(async () => { await s.doc.apply({ type: "set-board-fields", fields: { properties: { ...properties, start: { ...properties.start, layer: 2 } } } }); await settled(); });
  await enter(s.root, "Start column", "2");
  equal(s.doc.getSnapshot().properties.start.layer, 2);
});

test("a start that is off the board shows no cell, and 1, 1 can be typed for it (#5016)", async () => {
  const s = await setup();
  const { properties } = s.doc.getSnapshot();
  await act(async () => { await s.doc.apply({ type: "set-board-fields", fields: { properties: { ...properties, start: { x: 9999, y: 9999, layer: 0 } } } }); await settled(); });
  deepEqual(["Start column", "Start row", "Start layer"].map((label) => input(s.root, label).value), ["", "", "0"]);
  for (const label of ["Start column", "Start row", "Start layer"]) await enter(s.root, label, "1");
  deepEqual(s.doc.getSnapshot().properties.start, { ...tileBasePoint(s.doc.getSnapshot(), { x: 0, y: 0 }), layer: 1 });
});
