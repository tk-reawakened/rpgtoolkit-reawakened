import { after, before, test } from "node:test";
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

const VISITING = { canReturn: true, stack: [{ originPath: "Main/example.gam", targetPath: PATH, originViewKey: null }] };

interface Setup {
  readonly doc: BoardDocument;
  readonly root: HTMLElement;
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
      onSetStart: async (column, row, layer) => {
        const snapshot = doc.getSnapshot();
        const point = cellCentre(snapshot, column - 1, row - 1);
        const result = await doc.apply({
          type: "set-board-fields",
          fields: { properties: { ...snapshot.properties, start: { ...point, layer } } },
        });
        return result.ok;
      },
      pendingEdits,
      ...(onPreview === undefined ? {} : { onPreview }),
    }), root);
  };
  await act(() => renderView());
  return { doc, root, renderView };
}

function input(root: HTMLElement, label: string): HTMLInputElement {
  const found = root.querySelector<HTMLInputElement>(`input[aria-label="${label}"]`);
  if (found === null) throw new Error(`missing input ${label}`);
  return found;
}

async function editInput(root: HTMLElement, label: string, value: string): Promise<void> {
  await act(() => {
    const field = input(root, label);
    field.value = value;
    field.dispatchEvent(new Event("input", { bubbles: true }));
  });
}

async function click(root: HTMLElement, label: string): Promise<void> {
  await act(async () => {
    const button = [...root.querySelectorAll("button")].find((candidate) => candidate.textContent?.trim() === label);
    if (button === undefined) throw new Error(`missing button ${label}`);
    button.click();
    for (let tick = 0; tick < 8; tick += 1) await Promise.resolve();
  });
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

test("an off-board numeric start explains its refusal and leaves the board unchanged", async () => {
  const s = await setup();
  const before = s.doc.getSnapshot().properties.start;
  await editInput(s.root, "Start column", "5");
  await click(s.root, "Apply player start");
  equal(s.doc.getSnapshot().dirty, false, "a refused start does not create an edit");
  deepEqual(s.doc.getSnapshot().properties.start, before, "an invalid start leaves the committed marker unchanged");
  equal(s.root.querySelector('[role="alert"]')?.textContent, "Start column, row and layer must name a cell and layer on this board.");
});

test("undoing a numeric start cannot be undone again by applying an unrelated property", async () => {
  const s = await setup();
  const originalStart = s.doc.getSnapshot().properties.start;
  await editInput(s.root, "Start column", "3");
  await editInput(s.root, "Start row", "2");
  await click(s.root, "Apply player start");
  deepEqual(s.doc.getSnapshot().properties.start, { ...cellCentre(s.doc.getSnapshot(), 2, 1), layer: 1 }, "a valid numeric start is committed to the real board model");
  ok(s.doc.undo().ok, "the start edit is available to undo");
  await act(() => s.renderView());
  deepEqual(s.doc.getSnapshot().properties.start, originalStart, "undo restores the previous committed start");
  await editInput(s.root, "Background music", "theme.mid");
  await click(s.root, "Apply");
  deepEqual(s.doc.getSnapshot().properties.start, originalStart, "applying another property does not resurrect the undone start");
  equal(s.doc.getSnapshot().properties.backgroundMusic, "theme.mid", "the unrelated property still applies");
});

test("an acknowledged numeric start preserves an unrelated staged property draft", async () => {
  const s = await setup();
  const originalThreads = s.doc.getSnapshot().threads;
  const originalLayerTitles = s.doc.getSnapshot().layerTitles;
  await editInput(s.root, "Background music", "theme.mid");
  await editInput(s.root, "Start column", "4");
  await editInput(s.root, "Start row", "3");
  await click(s.root, "Apply player start");
  const expectedStart = { ...cellCentre(s.doc.getSnapshot(), 3, 2), layer: 1 };
  deepEqual(s.doc.getSnapshot().properties.start, expectedStart, "the valid numeric start is committed");
  equal(input(s.root, "Background music").value, "theme.mid", "the unrelated staged text remains visible after start acknowledgement");
  await click(s.root, "Apply");
  equal(s.doc.getSnapshot().properties.backgroundMusic, "theme.mid", "the preserved draft can subsequently be applied");
  deepEqual(s.doc.getSnapshot().properties.start, expectedStart, "applying the staged property keeps the acknowledged start");
  deepEqual(s.doc.getSnapshot().threads, originalThreads, "applying unchanged multiline threads preserves the model list");
  deepEqual(s.doc.getSnapshot().layerTitles, originalLayerTitles, "applying unchanged multiline layer titles preserves the model list");
});

test("typing a board link immediately after a start update preserves the new draft", async () => {
  const s = await setup();
  const snapshot = s.doc.getSnapshot();
  const start = { ...cellCentre(snapshot, 1, 1), layer: 1 };
  await act(async () => {
    const applied = await s.doc.apply({
      type: "set-board-fields",
      fields: { properties: { ...snapshot.properties, start } },
    });
    ok(applied.ok);
    s.renderView();
    // Type before the passive effects from the newly rendered document snapshot flush.
    const north = input(s.root, "North link");
    north.value = "north.prg";
    north.dispatchEvent(new Event("input", { bubbles: true }));
  });
  equal(input(s.root, "North link").value, "north.prg");
  await click(s.root, "Apply");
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

test("board settings are grouped by task, the canvas stays beside the shelf, and a draft previews before Apply", async () => {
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

  await click(s.root, "Discard properties draft");
  equal(previews.at(-1), null, "discarding the draft restores the stored appearance");
});

test("choosing a picture stores it on Apply, and another project file is refused without changing the board", async () => {
  const s = await setup(undefined, { pickAsset: async () => ({ chosen: true, reference: "backdrop.png" }), imageExists: async () => true });
  await click(s.root, "Choose image");
  equal(input(s.root, "Background image").value, "backdrop.png");
  await click(s.root, "Apply");
  equal(s.doc.getSnapshot().properties.backgroundImage, "backdrop.png");

  await editInput(s.root, "Background image", "Backdrop.PRG");
  await click(s.root, "Apply");
  equal(s.doc.getSnapshot().properties.backgroundImage, "backdrop.png", "a refused image kind changes nothing");
  ok(s.root.querySelector('[role="alert"]')?.textContent?.includes(".png"));
  equal(input(s.root, "Background image").getAttribute("aria-invalid"), "true");
});

test("a picture the project does not hold is refused and the board keeps its stored image", async () => {
  const s = await setup(undefined, { pickAsset: async () => ({ chosen: true, reference: "gone.png" }), imageExists: async () => false });
  await click(s.root, "Choose image");
  const before = s.doc.getSnapshot().revision;
  await click(s.root, "Apply");
  equal(s.doc.getSnapshot().revision, before, "a missing picture does not create an edit");
  equal(s.doc.getSnapshot().properties.backgroundImage, "");
  ok(s.root.querySelector('[role="alert"]')?.textContent?.includes("not in this project's Bitmap folder"));
});

test("an ambient channel outside −255..255 is refused before any edit is made", async () => {
  const s = await setup();
  await editInput(s.root, "Ambient RGB Red", "256");
  const before = s.doc.getSnapshot().revision;
  await click(s.root, "Apply");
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
