// Story 11.4 in the browser host: one project navigated from Game and Files into one document, a linked visit with its
// return, and an outside asset copied into its reserved folder. The real `host-web` workbench, workspace and views run
// over an in-memory folder in place of File System Access; only the browser's own picker and dialogs are scripted.
import { deepEqual, equal, match, notEqual, ok } from "node:assert/strict";
import { readFileSync } from "node:fs";
import { after, before, test } from "node:test";
import { GlobalRegistrator } from "@happy-dom/global-registrator";
import { newProjectMainFile, writeMainFile } from "@tk-reawakened/core";
import type { DialogQuestion, DialogService, OutsideFile } from "@tk-reawakened/platform-services";
import { MemoryDirectory, type WriteControl } from "../conformance/memory-directory.ts";
import { settle, type Act } from "../conformance/view.ts";

const gam = new Uint8Array(readFileSync(new URL("../../../docs/spec/examples/game/Main/example.gam", import.meta.url)));
const board = new Uint8Array(readFileSync(new URL("../../../docs/spec/examples/versions/board/board_minor4.brd", import.meta.url)));

/** The browser's own dialogs, answered here as the user would: a queue of answers, and a queue of outside files. */
class ScriptedDialogs implements DialogService {
  readonly answers: string[] = [];
  readonly files: (OutsideFile | null)[] = [];
  readonly asked: string[] = [];
  async ask<Id extends string>(question: DialogQuestion<Id>): Promise<Id> {
    this.asked.push(question.message);
    const answer = this.answers.shift();
    return question.choices.find((choice) => choice.id === answer)?.id ?? question.cancel;
  }
  async pickSavePath(): Promise<string | null> { return null; }
  async pickFile(): Promise<OutsideFile | null> { return this.files.shift() ?? null; }
}

let act: Act;
let createFolderProject: typeof import("@tk-reawakened/host-web/testing").createFolderProject;
let createWorkbench: typeof import("@tk-reawakened/host-web/testing").createWorkbench;

before(async () => {
  GlobalRegistrator.register();
  const { act: preactAct } = await import("preact/test-utils");
  let queue: Promise<void> = Promise.resolve();
  act = (callback) => {
    const run = queue.then(() => preactAct(callback));
    queue = run.catch(() => undefined);
    return run;
  };
  ({ createFolderProject, createWorkbench } = await import("@tk-reawakened/host-web/testing"));
});

after(() => GlobalRegistrator.unregister());

/**
 * The user layer of the settings for one test: its own storage. The page's `localStorage` is shared by every test in the
 * process, so a layout one test saved would be restored into the next test's first workbench.
 */
function userStorage(): { getItem(key: string): string | null; setItem(key: string, value: string): void; removeItem(key: string): void } {
  const items = new Map<string, string>();
  return {
    getItem: (key) => items.get(key) ?? null,
    setItem: (key, value) => void items.set(key, value),
    removeItem: (key) => void items.delete(key),
  };
}

function project() {
  const control: WriteControl = { refuse: false, refuseNames: undefined, hold: null, tick: 0 };
  const root = new MemoryDirectory("project", control);
  root.put("Main/example.gam", gam);
  root.put("Boards/village.brd", board);
  root.put("Boards/caves/mine.brd", board);
  root.put("Misc/readme.txt", new Uint8Array([2]));
  const dialogs = new ScriptedDialogs();
  const web = createFolderProject(root as unknown as FileSystemDirectoryHandle, { id: "web:navigation", name: "Navigation" }, { dialogs, userSettings: userStorage() });
  document.body.replaceChildren();
  const element = document.createElement("div");
  document.body.append(element);
  return { root, dialogs, web, element, control };
}

/**
 * Mount a workbench inside `act`, so the views' effects (the file list, the saved layout arriving) are flushed by it and
 * not by a browser frame timer whose timing depends on how busy the machine is.
 */
async function benchFor(web: ReturnType<typeof project>["web"], element: HTMLElement): Promise<ReturnType<typeof createWorkbench>> {
  let made!: ReturnType<typeof createWorkbench>;
  await act(() => { made = createWorkbench(web, element); });
  await settle(act);
  return made;
}

/** Wait, by letting the page run, until `condition` holds; a condition that never holds fails with its own message. */
async function until(condition: () => boolean, message: string): Promise<void> {
  for (let round = 0; round < 300 && !condition(); round += 1) await settle(act, 1);
  ok(condition(), message);
}

/** Bound picker completion too, while preserving rejection and the test's finally cleanup. */
async function completed<T>(pending: Promise<T>, message: string): Promise<T> {
  let done = false;
  void pending.then(() => { done = true; }, () => { done = true; });
  await until(() => done, message);
  return pending;
}

const key = async (target: Element | null, name: string, init: KeyboardEventInit = {}): Promise<void> => {
  if (target === null) throw new Error("no element to press a key on");
  await act(() => { target.dispatchEvent(new KeyboardEvent("keydown", { key: name, bubbles: true, cancelable: true, ...init })); });
  await settle(act);
};
const click = async (target: Element | null): Promise<void> => {
  if (target === null) throw new Error("no element to click");
  await act(() => { (target as HTMLElement).click(); });
  await settle(act);
};
const row = (element: HTMLElement, name: string): HTMLElement => {
  const found = [...element.querySelectorAll<HTMLElement>('[role="treeitem"]')].find((node) => node.textContent?.replace(/^[▸▾] /, "").trim() === name);
  if (found === undefined) throw new Error(`no row ${name}`);
  return found;
};
/** Open an element's right-click menu and run one of its items (story 11.30). */
const contextMenuItem = async (element: HTMLElement, target: Element, item: string): Promise<void> => {
  await act(() => { target.dispatchEvent(new MouseEvent("contextmenu", { bubbles: true, cancelable: true })); });
  await settle(act);
  const found = [...element.querySelectorAll<HTMLButtonElement>('[role="menuitem"]')].find((node) => node.querySelector("span")?.textContent === item);
  if (found === undefined) throw new Error(`no menu item ${item}`);
  await click(found);
};
const button = (element: HTMLElement, label: string): HTMLButtonElement => {
  const matches = (node: HTMLButtonElement): boolean => node.textContent?.trim() === label || node.getAttribute("aria-label") === label;
  const found = [...element.querySelectorAll<HTMLButtonElement>("button")].find(matches)
    ?? [...document.querySelectorAll<HTMLButtonElement>("button")].find(matches);
  if (found === undefined) throw new Error(`no button ${label}`);
  return found;
};

test("one project is navigated from Files and from Game into one board document, in one tab and one editor", async () => {
  const { web, element } = project();
  const bench = await benchFor(web, element);
  await key(row(element, "Boards"), "ArrowRight");
  await key(row(element, "Boards"), "ArrowDown");
  await key(row(element, "caves"), "ArrowDown");
  await key(row(element, "village.brd"), "Enter");
  equal(web.workspace.documents().length, 1);
  deepEqual(bench.tabs.getSnapshot().tabs.map((tab) => tab.path), ["Boards/village.brd"]);
  equal(element.querySelector(".tkr-editor-slot h2")?.textContent, "Board", "the board editor is in the editor slot");

  await click(button(element, "Game"));
  const game = element.querySelector('[role="group"][aria-label="Boards"]');
  ok(game !== null);
  await click(button(element, "Boards/village.brd"));
  equal(web.workspace.documents().length, 1, "Game and Files reach one model");
  equal(bench.tabs.getSnapshot().tabs.length, 1, "in one tab");
  equal(element.querySelectorAll(".tkr-editor-slot .tkr-board").length, 1, "and one mounted editor");
  bench.dispose();
});

test("a board's tab shows an unsaved edit, and closing it asks; a refused close keeps the editor and its edit", async () => {
  const { web, element, dialogs } = project();
  const bench = await benchFor(web, element);
  await bench.openPath("Boards/village.brd");
  await settle(act);
  const doc = web.workspace.documents()[0]!;
  ok(doc.apply({ type: "set-tile", layer: 0, x: 0, y: 0, tile: "village.tst2" }).ok);
  await settle(act);
  match(element.querySelector('[role="tab"]')?.getAttribute("aria-label") ?? "", /unsaved changes$/);
  await key(element.querySelector('[role="tab"]'), "Delete");
  equal(bench.tabs.getSnapshot().tabs.length, 1, "no answer is given, so the question is dismissed and the tab stays");
  match(dialogs.asked.at(-1) ?? "", /Save the changes to Boards\/village\.brd/);
  match(element.querySelector(".tkr-tabs-notice")?.textContent ?? "", /was not closed/);
  equal(element.querySelectorAll(".tkr-editor-slot .tkr-board").length, 1);
  bench.dispose();
});

test("a captured focused split view closes itself after focus moves, and remains the active document after its tab closes", async () => {
  const { web, element } = project();
  const bench = await benchFor(web, element);
  await bench.openPath("Boards/village.brd");
  await settle(act);
  const document = web.workspace.documents()[0]!;
  await click(button(element, "Split editor"));
  const primaryBoard = element.querySelector(".tkr-editor-slot-primary .tkr-board");
  const splitBoard = element.querySelector(".tkr-editor-slot-split .tkr-board");
  ok(primaryBoard !== null && splitBoard !== null, "both live views mount");
  // Board modes are a menu since #2978: focus and use its button, then the item, as a person does.
  const splitSprites = splitBoard.querySelector<HTMLElement>('.tkr-board-mode-menu > button');
  ok(splitSprites !== null);
  await act(() => { splitSprites.focus(); });
  await click(splitSprites);
  const splitSpritesItem = splitBoard.querySelector<HTMLElement>('[role="menuitemradio"][data-board-mode="sprites"]');
  ok(splitSpritesItem !== null);
  await click(splitSpritesItem);
  const capturedSplit = bench.activeView();
  ok(capturedSplit !== null);
  equal(capturedSplit.document, document);
  // Board modes are a menu since #2978: focus and use its button, then the item, as a person does.
  const primaryTiles = primaryBoard.querySelector<HTMLElement>('.tkr-board-mode-menu > button');
  ok(primaryTiles !== null);
  await act(() => { primaryTiles.focus(); });
  await click(primaryTiles);
  const primaryTilesItem = primaryBoard.querySelector<HTMLElement>('[role="menuitemradio"][data-board-mode="tiles"]');
  ok(primaryTilesItem !== null);
  await click(primaryTilesItem);
  const closedSplit = await capturedSplit.close();
  ok(closedSplit.closed, "the captured view closes even after focus moves to the primary view");
  await until(() => element.querySelector(".tkr-editor-slot-split .tkr-board") === null, "the captured split closes");
  ok(bench.activeDocument() === document, "the primary view stays active");

  await click(button(element, "Split editor"));
  const primaryClosed = await bench.tabs.close(document.identity.key);
  ok(primaryClosed.closed);
  ok(bench.activeDocument() === document, "the split view takes focus when its last primary tab closes");
  const focusedSplitOnly = bench.activeView();
  ok(focusedSplitOnly !== null);
  equal(focusedSplitOnly.document, document);
  const closedLastView = await focusedSplitOnly.close();
  ok(closedLastView.closed);
  equal(bench.activeDocument(), null);
  bench.dispose();
});

test("the standalone Tileset brush still belongs to the primary game when a different game's board takes focus", async () => {
  const { root, web, element } = project();
  for (const name of ["Alpha", "Beta"]) {
    const main = writeMainFile({ ...newProjectMainFile(), projectPath: name });
    ok(main.ok);
    root.put(`Main/${name}.gam`, main.value);
  }
  const tiles = new Uint8Array(readFileSync(new URL("../../../docs/spec/examples/versions/tileset/tileset_detail1.tst", import.meta.url)));
  root.put("Game/Alpha/Tiles/alpha.tst", tiles);
  root.put("Game/Beta/Boards/room.brd", board);
  const bench = await benchFor(web, element);
  try {
    await bench.openPath("Game/Beta/Boards/room.brd");
    await settle(act);
    await click(button(element, "Split editor"));
    await bench.openPath("Main/Alpha.gam");
    await settle(act);
    const sprites = element.querySelector<HTMLElement>('.tkr-editor-slot-split .tkr-board-mode-menu > button');
    ok(sprites !== null);
    await act(() => { sprites.focus(); });
    await click(sprites);
    const spritesItem = element.querySelector<HTMLElement>('.tkr-editor-slot-split [role="menuitemradio"][data-board-mode="sprites"]');
    ok(spritesItem !== null);
    await click(spritesItem);
    equal(bench.activeDocument()?.identity.path, "Game/Beta/Boards/room.brd");
    const game = element.querySelector<HTMLElement>(".tkr-game");
    ok(game !== null);
    await until(() => game.querySelector('[aria-label="Game/Beta/Boards/room.brd"]') !== null, "the standalone Game view follows the focused split board");
    ok(game.querySelector('[aria-label="Game/Alpha/Tiles/alpha.tst"]') === null, "the standalone Game view stays with Beta while its Tileset shelf stays with Alpha");
    const alphaBrush = '[data-browser-reference="alpha.tst1"] .tkr-tileset-browser-source';
    await until(() => element.querySelector(alphaBrush) !== null, "the standalone dock lists Alpha tiles");
    await click(element.querySelector(alphaBrush));
    equal(web.browserSessionForGame("Main/Alpha.gam").getSnapshot().selection?.reference, "alpha.tst1");
    equal(web.browserSessionForGame("Main/Beta.gam").getSnapshot().selection, null);
  } finally {
    bench.dispose();
  }
});

test("a linked visit opens the target in a tab and returns to its origin, reopening it from the file if it was closed", async () => {
  const { web, element, dialogs } = project();
  const bench = await benchFor(web, element);
  await bench.openPath("Boards/village.brd");
  const origin = web.workspace.documents()[0]!;
  const visited = await bench.visit(origin, "Boards/caves/mine.brd");
  ok(visited.ok);
  await settle(act);
  deepEqual(bench.tabs.getSnapshot().tabs.map((tab) => tab.path), ["Boards/village.brd", "Boards/caves/mine.brd"]);
  equal(bench.tabs.getSnapshot().active, visited.document.identity.key);

  const back = await bench.returnFromVisit();
  ok(back.ok && !back.reopened);
  await settle(act);
  equal(bench.tabs.getSnapshot().active, origin.identity.key);

  await bench.visit(origin, "Boards/caves/mine.brd");
  dialogs.answers.push("discard");
  await bench.tabs.close(origin.identity.key);
  await settle(act);
  equal(web.workspace.documents().length, 1, "the origin was closed during the visit");
  const reopened = await bench.returnFromVisit();
  ok(reopened.ok && reopened.reopened);
  match(reopened.message ?? "", /opened again from its file/);
  await settle(act);
  equal(bench.tabs.getSnapshot().active, reopened.document.identity.key);
  bench.dispose();
});

test("a linked return restores its exact live split origin view", async () => {
  const { web, element } = project();
  const bench = await benchFor(web, element);
  await bench.openPath("Boards/village.brd");
  await settle(act);
  await click(button(element, "Split editor"));
  const splitBoard = element.querySelector(".tkr-editor-slot-split .tkr-board");
  ok(splitBoard !== null);
  // Board modes are a menu since #2978: focus and use its button, then the item, as a person does.
  const splitSprites = splitBoard.querySelector<HTMLElement>('.tkr-board-mode-menu > button');
  ok(splitSprites !== null);
  await act(() => { splitSprites.focus(); });
  await click(splitSprites);
  const splitSpritesItem = splitBoard.querySelector<HTMLElement>('[role="menuitemradio"][data-board-mode="sprites"]');
  ok(splitSpritesItem !== null);
  await click(splitSpritesItem);
  const origin = web.workspace.documents()[0]!;

  const visited = await bench.visit(origin, "Boards/caves/mine.brd");
  ok(visited.ok);
  await settle(act);
  equal(element.querySelector(".tkr-editor-slot-split")?.getAttribute("data-active-editor-pane"), null);
  const returned = await bench.returnFromVisit();
  ok(returned.ok && !returned.reopened);
  await settle(act);
  equal(element.querySelector(".tkr-editor-slot-split")?.getAttribute("data-active-editor-pane"), "true");
  equal(element.querySelector(".tkr-editor-slot-primary")?.getAttribute("data-active-editor-pane"), null);
  const activeView = bench.activeView();
  ok(activeView !== null);
  equal(activeView.document, origin);
  const closed = await activeView.close();
  ok(closed.closed);
  await until(() => element.querySelector(".tkr-editor-slot-split .tkr-board") === null, "the returned split closes");
  ok(bench.tabs.getSnapshot().tabs.some((tab) => tab.key === origin.identity.key), "the primary origin remains open");
  equal(bench.activeDocument()?.identity.path, "Boards/caves/mine.brd", "closing the split returns focus to the current primary tab");
  bench.dispose();
});

test("a return prefers the surviving split when its captured primary view has closed", async () => {
  const { web, element } = project();
  const bench = await benchFor(web, element);
  await bench.openPath("Boards/village.brd");
  await settle(act);
  await click(button(element, "Split editor"));
  const primaryBoard = element.querySelector(".tkr-editor-slot-primary .tkr-board");
  ok(primaryBoard !== null);
  const primaryMode = primaryBoard.querySelector<HTMLElement>(".tkr-board-mode-menu > button");
  ok(primaryMode !== null);
  await act(() => { primaryMode.focus(); });
  await click(primaryMode);
  const tilesItem = primaryBoard.querySelector<HTMLElement>('[role="menuitemradio"][data-board-mode="tiles"]');
  ok(tilesItem !== null);
  await click(tilesItem);
  equal(element.querySelector(".tkr-editor-slot-primary")?.getAttribute("data-active-editor-pane"), "true");

  const origin = web.workspace.documents()[0]!;
  const visited = await bench.visit(origin, "Boards/caves/mine.brd");
  ok(visited.ok);
  await settle(act);
  const closed = await bench.tabs.close(origin.identity.key);
  ok(closed.closed);
  await settle(act);
  ok(element.querySelector(".tkr-editor-slot-split .tkr-board") !== null, "the split still holds the origin document");
  await act(() => { bench.tabs.open(origin); });
  await settle(act);
  await act(() => { bench.tabs.open(visited.document); });
  await settle(act);

  const returned = await bench.returnFromVisit();
  ok(returned.ok);
  await settle(act);
  equal(element.querySelector(".tkr-editor-slot-split")?.getAttribute("data-active-editor-pane"), "true");
  equal(element.querySelector(".tkr-editor-slot-primary")?.getAttribute("data-active-editor-pane"), null);
  equal(bench.activeView()?.document, origin);
  equal(bench.tabs.getSnapshot().active, visited.document.identity.key);
  bench.dispose();
});

test("a return without a captured origin view keeps the split-only origin focused", async () => {
  const { web, element } = project();
  const bench = await benchFor(web, element);
  await bench.openPath("Boards/village.brd");
  await settle(act);
  await click(button(element, "Split editor"));
  const origin = web.workspace.documents()[0]!;
  const closed = await bench.tabs.close(origin.identity.key);
  ok(closed.closed);
  await settle(act);
  ok(element.querySelector(".tkr-editor-slot-split .tkr-board") !== null);

  const visited = await bench.visits.visit(origin, "Boards/caves/mine.brd");
  ok(visited.ok);
  equal(bench.visits.getSnapshot().stack.at(-1)?.originViewKey, null);
  equal(await bench.openDocument(visited.document), null);
  await settle(act);
  equal(bench.tabs.getSnapshot().active, visited.document.identity.key, "the target occupies the primary pane before return");
  ok(!bench.tabs.getSnapshot().tabs.some((tab) => tab.key === origin.identity.key), "the origin has no primary tab before the return");
  equal(bench.splitDocument(), origin, "the split retains the origin document instance");
  const returned = await bench.returnFromVisit();
  ok(returned.ok && !returned.reopened);
  equal(returned.originViewKey, null);
  equal(returned.document, origin);
  await settle(act);
  const splitSlot = element.querySelector(".tkr-editor-slot-split");
  ok(splitSlot !== null);
  equal(element.ownerDocument.activeElement, splitSlot, "DOM focus returns to the surviving split editor");
  equal(bench.activeDocument(), origin, "return focuses the surviving split origin");
  equal(element.querySelector(".tkr-editor-slot-split")?.getAttribute("data-active-editor-pane"), "true");
  equal(element.querySelector(".tkr-editor-slot-primary")?.getAttribute("data-active-editor-pane"), null);
  equal(bench.activeView()?.document, origin);
  equal(bench.tabs.getSnapshot().active, visited.document.identity.key);
  ok(!bench.tabs.getSnapshot().tabs.some((tab) => tab.key === origin.identity.key), "the return must not create a new primary tab when only the split origin survives");
  bench.dispose();
});

test("a link followed while a closed origin is read again does not lend its control to that return (#5367)", async () => {
  const { root, web, element } = project();
  root.put("Prg/door.prg", new TextEncoder().encode("end()\r\n"));
  const bench = await benchFor(web, element);
  await bench.openPath("Main/example.gam");
  await settle(act);
  const origin = web.workspace.documents()[0]!;
  const visited = await bench.visit(origin, "Boards/village.brd");
  ok(visited.ok);
  await settle(act);
  await click(button(element, "Split editor"));
  ok((await bench.tabs.close(origin.identity.key)).closed);
  await settle(act);

  const open = web.workspace.open.bind(web.workspace);
  let release!: () => void;
  const held = new Promise<void>((resolve) => { release = resolve; });
  web.workspace.open = async (path) => { if (path === origin.identity.path) await held; return open(path); };
  const returning = bench.returnFromVisit();
  const link = element.querySelector<HTMLElement>(".tkr-editor-slot-split .tkr-board-mode-menu > button")!;
  await act(() => { link.focus(); });
  ok((await bench.visit(visited.document, "Prg/door.prg")).ok);
  await settle(act);
  release();
  const returned = await returning;
  ok(returned.ok && returned.reopened);
  await settle(act);
  equal(bench.activeDocument()?.identity.path, "Main/example.gam");
  ok(link.isConnected, "the other link's control could have taken the keyboard");
  ok(element.ownerDocument.activeElement === element.querySelector(".tkr-editor-slot-primary"), "the pane of the returned file has it");
  equal(bench.visits.getSnapshot().stack.length, 1, "the newer visit can still be returned from");
  bench.dispose();
});

test("nested linked returns do not race view activation", async () => {
  const { web, element } = project();
  const bench = await benchFor(web, element);
  await bench.openPath("Boards/village.brd");
  await settle(act);
  await click(button(element, "Split editor"));
  const splitBoard = element.querySelector(".tkr-editor-slot-split .tkr-board");
  ok(splitBoard !== null);
  const splitMode = splitBoard.querySelector<HTMLElement>(".tkr-board-mode-menu > button");
  ok(splitMode !== null);
  await act(() => { splitMode.focus(); });
  await click(splitMode);
  const spritesItem = splitBoard.querySelector<HTMLElement>('[role="menuitemradio"][data-board-mode="sprites"]');
  ok(spritesItem !== null);
  await click(spritesItem);
  const origin = web.workspace.documents()[0]!;
  const firstVisit = await bench.visit(origin, "Boards/caves/mine.brd");
  ok(firstVisit.ok);
  await settle(act);
  const secondVisit = await bench.visit(firstVisit.document, "Boards/village.brd");
  ok(secondVisit.ok);
  await settle(act);

  const [returnedToIntermediate, competingReturn] = await Promise.all([
    bench.returnFromVisit(),
    bench.returnFromVisit(),
  ]);
  ok(returnedToIntermediate.ok);
  ok(!competingReturn.ok);
  match(competingReturn.message, /already in progress/);
  equal(bench.activeDocument()?.identity.path, "Boards/caves/mine.brd");
  const returnedToOrigin = await bench.returnFromVisit();
  ok(returnedToOrigin.ok);
  await settle(act);
  equal(element.querySelector(".tkr-editor-slot-split")?.getAttribute("data-active-editor-pane"), "true");
  equal(bench.activeView()?.document, origin);
  bench.dispose();
});

test("a dirty split-only document keeps its lease when closing is refused", async () => {
  const { web, element, dialogs } = project();
  const bench = await benchFor(web, element);
  await bench.openPath("Boards/village.brd");
  await settle(act);
  const document = web.workspace.documents()[0]!;
  await click(button(element, "Split editor"));
  ok(document.apply({ type: "set-tile", layer: 0, x: 0, y: 0, tile: "village.tst2" }).ok);
  const primaryClosed = await bench.tabs.close(document.identity.key);
  ok(primaryClosed.closed, "the primary view can close while the split still leases the dirty document");
  ok(bench.activeDocument() === document);
  const refused = await bench.closeSplitView();
  ok(!refused.closed && refused.reason === "cancelled");
  equal(element.querySelector(".tkr-editor-slot-split .tkr-board") !== null, true);
  equal(web.workspace.documents().length, 1);
  equal(document.getSnapshot().dirty, true);
  dialogs.answers.push("discard");
  const discarded = await bench.closeSplitView();
  ok(discarded.closed);
  equal(web.workspace.documents().length, 0);
  bench.dispose();
});

test("an outside asset is copied into its reserved folder only after the user agrees, and a refusal changes nothing", async () => {
  const { web, element, dialogs, root, control } = project();
  const bench = await benchFor(web, element);
  const pickedBytes = new Uint8Array([7, 7]);
  const expectedBytes = new Uint8Array([7, 7]);
  try {
    ok(web.services.capabilities.has("pickFile"), "this host declares that it can choose a file from outside");

    const cancelled = bench.pickAsset({ kind: "bitmaps", extensions: [".png"], field: "the hero's picture" });
    await settle(act);
    equal(document.querySelector('[role="dialog"]')?.getAttribute("aria-label"), "Choose the hero's picture");
    dialogs.files.push({ name: "hero.png", bytes: pickedBytes });
    dialogs.answers.push("cancel");
    await click(button(element, "Choose a file from outside the project…"));
    equal(root.read("Bitmap/hero.png"), null, "cancelling the copy writes nothing");
    await click(button(element, "Cancel"));
    deepEqual(await completed(cancelled, "cancelling finishes the asset picker"), { chosen: false }, "the field keeps what it had");
    equal(document.querySelector('[role="dialog"]'), null);

    const chosen = bench.pickAsset({ kind: "bitmaps", extensions: [".png"], field: "the hero's picture" });
    await settle(act);
    dialogs.files.push({ name: "hero.png", bytes: pickedBytes });
    dialogs.answers.push("copy");
    await click(button(element, "Choose a file from outside the project…"));
    deepEqual(await completed(chosen, "copying finishes the asset picker"), { chosen: true, reference: "hero.png", layout: { projectFolder: "" } });
    deepEqual(root.read("Bitmap/hero.png"), expectedBytes);

    const writesBeforeSelection = control.tick;
    const existing = bench.pickAsset({ kind: "bitmaps", extensions: [".png"], field: "the hero's picture" });
    await until(() => document.querySelector('[role="option"]')?.textContent === "hero.png", "the copied asset is available as an existing reference");
    dialogs.answers.push("use");
    await click(document.querySelector('[role="option"]'));
    await click(button(element, "Use hero.png…"));
    deepEqual(await completed(existing, "choosing an existing reference finishes the picker"), { chosen: true, reference: "hero.png", layout: { projectFolder: "" } });
    deepEqual(root.read("Bitmap/hero.png"), expectedBytes);
    equal(control.tick, writesBeforeSelection, "choosing an existing reference creates and writes no file");

    control.refuse = true;
    const readOnlyChoice = bench.pickAsset({ kind: "bitmaps", extensions: [".png"], field: "the hero's picture" });
    await until(() => document.querySelector('[role="option"]')?.textContent === "hero.png", "existing assets remain selectable when writes are refused");
    dialogs.answers.push("use");
    const option = document.querySelector<HTMLElement>('[role="option"][tabindex="0"]');
    ok(option, "an existing asset is reachable by keyboard");
    option.focus();
    equal(document.activeElement, option, "the loaded option has keyboard focus");
    await key(document.activeElement, "Enter");
    deepEqual(await completed(readOnlyChoice, "keyboard selection finishes the picker"), { chosen: true, reference: "hero.png", layout: { projectFolder: "" } }, "keyboard selection needs no project write");
    deepEqual(root.read("Bitmap/hero.png"), expectedBytes);
    equal(control.tick, writesBeforeSelection, "read-only selection changes no file revision");
  } finally {
    control.refuse = false;
    try {
      const picker = document.querySelector(".tkr-picker");
      if (picker !== null) await key(picker, "Escape");
    } finally {
      bench.dispose();
    }
  }
});

test("disposing the workbench cancels an open asset picker and removes its page dialog", async () => {
  const { web, element } = project();
  const bench = await benchFor(web, element);
  const pending = bench.pickAsset({ kind: "bitmaps", extensions: [".png"], field: "the hero's picture" });
  await settle(act);
  ok(document.querySelector('[role="dialog"][aria-modal="true"]') !== null, "the picker opened");
  bench.dispose();
  deepEqual(await completed(pending, "disposing the workbench finishes the asset picker"), { chosen: false });
  equal(document.querySelector('[role="dialog"]'), null, "the picker overlay is removed with the workbench");
});

test("the browser says what it cannot do: no rename, no handing a file to the OS", async () => {
  const { web, element } = project();
  const bench = await benchFor(web, element);
  await click(row(element, "Misc"));
  await key(row(element, "Misc"), "ArrowRight");
  match(row(element, "readme.txt").getAttribute("aria-label") ?? "", /cannot be opened here/);
  await key(row(element, "readme.txt"), "Enter");
  match(element.querySelector(".tkr-files-message")?.textContent ?? "", /this host cannot open it in another application/);
  await click(row(element, "readme.txt"));
  await contextMenuItem(element, row(element, "readme.txt"), "Rename Selected File…");
  const field = element.querySelector<HTMLInputElement>('.tkr-files-rename-row input')!;
  await act(() => { field.value = "notes.txt"; field.dispatchEvent(new Event("input", { bubbles: true })); });
  await click(button(element, "Rename"));
  match(element.querySelector(".tkr-files-message")?.textContent ?? "", /does not provide a portable atomic rename/);
  bench.dispose();
});

test("the layout is kept as identifiers and restored by a new workbench on the same project, panels resize from the keyboard", async () => {
  const { web, element } = project();
  const first = await benchFor(web, element);
  // The navigator shows Game by default; switching to Files is part of the saved layout (story 11.30).
  await click(button(element, "Files"));
  const separator = element.querySelector<HTMLElement>('[role="separator"][aria-label="Resize Files"]');
  await key(separator, "ArrowRight", { shiftKey: true });
  equal(element.querySelector('[role="separator"][aria-label="Resize Files"]')?.getAttribute("aria-valuenow"), "304");
  const saved = first.saveLayout();
  ok(saved.panels.every((panel) => Object.keys(panel).sort().join() === "id,side,size,visible"), "saved layout contains only the serialisable panel fields");
  deepEqual(JSON.parse(JSON.stringify(saved)), saved, "saved layout round-trips through JSON");
  first.dispose();
  const stored = await web.services.settings.get("user", "workbench.layout");
  ok(stored.ok && typeof stored.value === "string" && stored.value.includes("304"), "the layout is in the user's settings");

  document.body.replaceChildren();
  const again = document.createElement("div");
  document.body.append(again);
  const second = await benchFor(web, again);
  await until(() => again.querySelector('[role="separator"][aria-label="Resize Files"]')?.getAttribute("aria-valuenow") === "304", "the saved size comes back");
  await until(() => again.querySelector<HTMLElement>("#tkr-panel-files")?.hidden === false, `so does the Files choice; stored layout: ${stored.ok ? String(stored.value) : "none"}; panels now: ${JSON.stringify(second.layout.getPanels().map((panel) => [panel.id, panel.visible, panel.size]))}`);
  notEqual(second.layout.getPanels().find((panel) => panel.id === "files")?.visible, false);
  equal(second.layout.getPanels().find((panel) => panel.id === "game")?.visible, false, "Game and Files share one place, so Game is put away");
  second.dispose();
});

// #3536: the browser host read the game files once per session, so a picker or a refresh after a `.gam` was added could
// name the folders as they were before. A nested game that appears while the workbench is open must own its folders at
// once, for the picker and for the mounted skin's own refresh alike.
test("a game added after mounting owns its folders at once for the picker and the skin refresh", async () => {
  const { BinaryReader, readMainFile, writeMainFile } = await import("@tk-reawakened/core");
  // A BMP of the given size, so a preview's own sentence says which folder's picture was drawn.
  const bmp = (width: number, height: number): Uint8Array => {
    const row = Math.ceil(width * 3 / 4) * 4;
    const bytes = new Uint8Array(54 + row * height);
    const view = new DataView(bytes.buffer);
    bytes.set([0x42, 0x4d]);
    view.setUint32(2, bytes.length, true);
    view.setUint32(10, 54, true);
    view.setUint32(14, 40, true);
    view.setInt32(18, width, true);
    view.setInt32(22, height, true);
    view.setUint16(26, 1, true);
    view.setUint16(28, 24, true);
    view.setUint32(34, row * height, true);
    return bytes;
  };
  const control: WriteControl = { refuse: false, refuseNames: undefined, hold: null, tick: 0 };
  const root = new MemoryDirectory("project", control);
  root.put("Main/example.gam", gam);
  // The outer game's picture, and a nested folder that will gain its own game file and a differently sized picture.
  root.put("Game/Example/Bitmap/window.png", bmp(1, 1));
  root.put("Game/Example/Inner/Bitmap/window.png", bmp(2, 1));
  root.put("Game/Example/Inner/Bitmap/nested.png", bmp(1, 1));
  root.put("Game/Example/Inner/Misc/inner.tkrskin", new TextEncoder().encode("contract: skin\nversion: 1.0.0-pre.1\nwindowImage: bitmap/window.png\nbuttonImage: bitmap/window.png\n"));
  const dialogs = new ScriptedDialogs();
  const web = createFolderProject(root as unknown as FileSystemDirectoryHandle, { id: "web:ownership", name: "Ownership" }, { dialogs, userSettings: userStorage() });
  document.body.replaceChildren();
  const element = document.createElement("div");
  document.body.append(element);
  const source = readMainFile(new BinaryReader(gam, "Main/example.gam"));
  ok(source.ok);
  const bench = await benchFor(web, element);
  try {
    const listed = async (pending: Promise<unknown>): Promise<string[]> => {
      await until(() => document.querySelectorAll('[role="option"]').length > 0, "the picker lists the owning game's pictures");
      const options = [...document.querySelectorAll('[role="option"]')].map((node) => node.textContent ?? "");
      dialogs.answers.push("cancel");
      await click(button(element, "Cancel"));
      await completed(pending, "cancelling finishes the picker");
      return options;
    };
    deepEqual(await listed(bench.pickAsset({ kind: "bitmaps", extensions: [".png"], field: "a picture" }, "Game/Example/Inner/Misc/inner.tkrskin")), ["window.png"], "the outer game owns the folder first");

    // The skin is open, drawing the outer game's 1 × 1 picture.
    const openSkin = async (): Promise<void> => {
      for (const folder of ["Game", "Example", "Inner", "Misc"]) await key(row(element, folder), "ArrowRight");
      await key(row(element, "inner.tkrskin"), "Enter");
    };
    const skin = () => element.querySelector('.tkr-editor-slot [aria-label="Native skin authoring"]');
    await openSkin();
    await until(() => (skin()?.textContent ?? "").includes("1 × 1 pixels"), `the preview starts on the outer game's picture: ${skin()?.textContent ?? "no skin"}`);

    // The nested game file appears while that tab is mounted, as New game would write it.
    const nested = writeMainFile({ ...source.value, projectPath: "Game/Example/Inner", gameTitle: "Inner" });
    ok(nested.ok);
    root.put("Main/nested.gam", nested.value);

    deepEqual(await listed(bench.pickAsset({ kind: "bitmaps", extensions: [".png"], field: "a picture" }, "Game/Example/Inner/Misc/inner.tkrskin")), ["nested.png", "window.png"], "the picker names the nested game's folder at once, without reopening the project");

    // Another tab and back: the host refreshes the mounted skin, whose preview must now draw the nested game's 2 × 1 picture.
    await key(row(element, "Main"), "ArrowRight");
    await key(row(element, "example.gam"), "Enter");
    await openSkin();
    await until(() => (skin()?.textContent ?? "").includes("2 × 1 pixels"), `the refresh draws the nested game's picture: ${skin()?.textContent ?? "no skin"}`);
  } finally {
    bench.dispose();
  }
});

// #3536: when the fresh scan finds no game declaring a path, the startup layout must not be restored. A skin whose game
// was removed is loose: its folders are the project root, and the picker and the preview must say the same thing.
test("a game leaving ownership makes its skin loose, at the root for the picker and the preview", async () => {
  const bmp = (width: number, height: number): Uint8Array => {
    const row = Math.ceil(width * 3 / 4) * 4;
    const bytes = new Uint8Array(54 + row * height);
    const view = new DataView(bytes.buffer);
    bytes.set([0x42, 0x4d]);
    view.setUint32(2, bytes.length, true);
    view.setUint32(10, 54, true);
    view.setUint32(14, 40, true);
    view.setInt32(18, width, true);
    view.setInt32(22, height, true);
    view.setUint16(26, 1, true);
    view.setUint16(28, 24, true);
    view.setUint32(34, row * height, true);
    return bytes;
  };
  const control: WriteControl = { refuse: false, refuseNames: undefined, hold: null, tick: 0 };
  const root = new MemoryDirectory("project", control);
  root.put("Main/example.gam", gam);
  root.put("Game/Example/Bitmap/game.png", bmp(1, 1));
  root.put("Game/Example/Misc/loose.tkrskin", new TextEncoder().encode("contract: skin\nversion: 1.0.0-pre.1\nwindowImage: bitmap/window.png\nbuttonImage: bitmap/window.png\n"));
  // The root folders the skin must fall back to, and the picture they hold.
  root.put("Bitmap/root.png", bmp(1, 1));
  root.put("Bitmap/window.png", bmp(2, 1));
  const dialogs = new ScriptedDialogs();
  const web = createFolderProject(root as unknown as FileSystemDirectoryHandle, { id: "web:loose", name: "Loose" }, { dialogs, userSettings: userStorage() });
  document.body.replaceChildren();
  const element = document.createElement("div");
  document.body.append(element);
  // The launch the real host makes: the running game names Game/Example as the project's folders.
  let made!: ReturnType<typeof createWorkbench>;
  await act(() => { made = createWorkbench(web, element, { projectLayout: { projectFolder: "Game/Example" }, main: "Main/example.gam" }); });
  await settle(act);
  const bench = made;
  try {
    const listed = async (pending: Promise<unknown>): Promise<string[]> => {
      await until(() => document.querySelectorAll('[role="option"]').length > 0, "the picker lists something");
      const options = [...document.querySelectorAll('[role="option"]')].map((node) => node.textContent ?? "");
      dialogs.answers.push("cancel");
      await click(button(element, "Cancel"));
      await completed(pending, "cancelling finishes the picker");
      return options;
    };
    deepEqual(await listed(bench.pickAsset({ kind: "bitmaps", extensions: [".png"], field: "a picture" }, "Game/Example/Misc/loose.tkrskin")), ["game.png"], "the game owns the folder first");

    // The game file goes away: nothing declares Game/Example any more.
    root.put("Main/example.gam", null);
    deepEqual(await listed(bench.pickAsset({ kind: "bitmaps", extensions: [".png"], field: "a picture" }, "Game/Example/Misc/loose.tkrskin")), ["root.png", "window.png"], "the loose skin's picker reads the root folders, not the startup layout's");

    // The mounted skin previews the same root folders: its 2 × 1 root picture, not the game's 1 × 1 one.
    const openSkin = async (): Promise<void> => {
      for (const folder of ["Game", "Example", "Misc"]) await key(row(element, folder), "ArrowRight");
      await key(row(element, "loose.tkrskin"), "Enter");
    };
    const skin = () => element.querySelector('.tkr-editor-slot [aria-label="Native skin authoring"]');
    await openSkin();
    await until(() => (skin()?.textContent ?? "").includes("2 × 1 pixels"), `the preview reads the root picture: ${skin()?.textContent ?? "no skin"}`);
  } finally {
    bench.dispose();
  }
});
