// The animated tile editor of story 13.6 over the real model and the in-memory platform-services double, under a DOM shim.
// Assertions are on the DOM and on the bytes a save would write.
import { after, before, test } from "node:test";
import { deepEqual, equal, ok } from "node:assert/strict";
import { GlobalRegistrator } from "@happy-dom/global-registrator";
import { createDocumentIdentity, openTileAnimationDocument, previewTileAnimation, type TileAnimationDocument } from "@tk-reawakened/editor-model";
import { createMemoryPlatformServices } from "@tk-reawakened/platform-services/testing";
import { createBrowserSession, type BrowserSession } from "../dist/brush.js";
import type { TileAnimationViewDocument, ViewHandle } from "../src/mount.ts";
import { exampleTileset } from "./fixtures.ts";

const PATH = "Tiles/flow.tan";

let mount: typeof import("../src/index.ts").mount;
let act: (callback: () => void | Promise<void>) => Promise<void> | void;

before(async () => {
  GlobalRegistrator.register();
  ({ act } = await import("preact/test-utils"));
  ({ mount } = await import("@tk-reawakened/editor-ui"));
});

after(() => GlobalRegistrator.unregister());

async function settle(): Promise<void> {
  await act(async () => { await new Promise<void>((resolve) => setTimeout(resolve, 5)); });
}

interface Setup { readonly host: ReturnType<typeof createMemoryPlatformServices>; readonly doc: TileAnimationDocument; readonly session: BrowserSession; readonly el: HTMLElement; handle: ViewHandle }

async function setup(): Promise<Setup> {
  // A new, empty animated tile: header, version 2.0, speed 5, no frames.
  const empty = Uint8Array.from([...new TextEncoder().encode("RPGTLKIT TILEANIM"), 0, 2, 0, 0, 0, 5, 0, 0, 0, 0, 0, 0, 0]);
  const host = createMemoryPlatformServices({ files: { [PATH]: empty, "Tiles/village.tst": exampleTileset() } });
  const opened = await openTileAnimationDocument(host.fs, createDocumentIdentity("memory-project", PATH));
  if (!opened.ok) throw new Error(JSON.stringify(opened.error));
  const doc = opened.document;
  const view: TileAnimationViewDocument = {
    kind: doc.kind,
    identity: doc.identity,
    getSnapshot: () => doc.getSnapshot(),
    subscribe: (listener) => doc.subscribe(listener),
    apply: (command) => doc.apply(command),
    save: () => doc.save(),
    resolveConflict: (choice) => doc.resolveConflict(choice),
    preview: () => previewTileAnimation(host.fs, "memory-project", doc.getSnapshot().frames, PATH),
  };
  const session = createBrowserSession();
  const el = document.createElement("div");
  document.body.append(el);
  let handle: ViewHandle | undefined;
  await act(() => {
    handle = mount(el, { nativeRegionBrushAuthoring: null, document: view, services: host, browser: { session, fs: host.fs, layout: { projectFolder: "" }, curationPort: null } });
  });
  await settle();
  return { host, doc, session, el, handle: handle! };
}

const button = (el: HTMLElement, command: string): HTMLButtonElement => el.querySelector<HTMLButtonElement>(`[data-command="tileAnimation.${command}"]`)!;
const frameNames = (el: HTMLElement): string[] => [...el.querySelectorAll(".tkr-tan-frame")].map((node) => node.getAttribute("aria-label") ?? "");

async function press(el: HTMLElement, command: string): Promise<void> {
  await act(() => { button(el, command).click(); });
  await settle();
}

async function choose(session: BrowserSession, boardTile: string): Promise<void> {
  await act(() => { session.update({ selection: { kind: "tiles", path: "Tiles/village.tst", reference: boardTile, label: boardTile, boardTile, stamp: null } }); });
}

test("frames are added from the chosen tile, reordered by key and removed", async () => {
  const s = await setup();
  equal(button(s.el, "addFrame").disabled, true, "no tile is chosen yet");
  await choose(s.session, "village.tst1");
  await press(s.el, "addFrame");
  await press(s.el, "addEmptyFrame");
  await choose(s.session, "village.tst2");
  await press(s.el, "addFrame");
  deepEqual(s.doc.getSnapshot().frames, ["village.tst1", "", "village.tst2"]);
  deepEqual(frameNames(s.el), ["1. village.tst1", "2. empty", "3. village.tst2"]);

  const selected = (): HTMLElement => s.el.querySelector<HTMLElement>('.tkr-tan-frame[aria-pressed="true"]')!;
  await act(() => { selected().dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowLeft", altKey: true, bubbles: true })); });
  await settle();
  deepEqual(s.doc.getSnapshot().frames, ["village.tst1", "village.tst2", ""]);
  equal(selected().getAttribute("aria-label"), "2. village.tst2", "the selection follows the moved frame");

  await act(() => { selected().dispatchEvent(new KeyboardEvent("keydown", { key: "Delete", bubbles: true })); });
  await settle();
  deepEqual(s.doc.getSnapshot().frames, ["village.tst1", ""]);
  ok(s.el.textContent!.includes("Empty frames after the last tile are not saved (1)."));
  s.handle.dispose();
});

test("the speed field applies the speed, says how long a frame lasts, and refuses a value out of range", async () => {
  const s = await setup();
  const speed = s.el.querySelector<HTMLInputElement>(".tkr-tan-speed")!;
  const enter = async (value: string): Promise<void> => {
    await act(() => { speed.value = value; speed.dispatchEvent(new Event("input", { bubbles: true })); });
    await act(() => { speed.dispatchEvent(new Event("change", { bubbles: true })); });
    await settle();
  };
  await enter("20");
  equal(s.doc.getSnapshot().speed, 20);
  ok(s.el.textContent!.includes("Each frame lasts 3 ticks"));
  await enter("500");
  equal(s.doc.getSnapshot().speed, 20);
  ok(s.el.querySelector('[role="alert"]')!.textContent!.includes("from 1 to 200"));
  s.handle.dispose();
});

test("the Save control writes the file, and a change on disk can be dropped for the version there", async () => {
  const s = await setup();
  await choose(s.session, "village.tst1");
  await press(s.el, "addFrame");
  await press(s.el, "save");
  equal(s.doc.getSnapshot().dirty, false);
  const read = await s.host.fs.read(PATH);
  ok(read.ok && new TextDecoder("latin1").decode(read.value).includes("village.tst1"));

  await press(s.el, "addEmptyFrame");
  await press(s.el, "addFrame");
  // Someone else changes the tile on disk.
  ok(read.ok);
  const theirs = read.value.slice();
  theirs[new TextDecoder("latin1").decode(theirs).indexOf("village.tst1") + "village.tst".length] = "2".charCodeAt(0);
  await act(async () => { await s.host.fs.write(PATH, theirs); });
  await press(s.el, "save");
  ok(button(s.el, "useDisk") !== null, "the save found the file changed");
  await press(s.el, "useDisk");
  deepEqual(s.doc.getSnapshot().frames, ["village.tst2"]);
  s.handle.dispose();
});

test("deleting the focused last frame by key leaves focus on the new last frame", async () => {
  const s = await setup();
  await choose(s.session, "village.tst1");
  for (const command of ["addFrame", "addFrame", "addFrame"]) await press(s.el, command);
  const last = (): HTMLElement => [...s.el.querySelectorAll<HTMLElement>(".tkr-tan-frame")].at(-1)!;
  await act(() => { last().focus(); });
  await act(() => { last().dispatchEvent(new KeyboardEvent("keydown", { key: "Delete", bubbles: true })); });
  await settle();
  equal(s.doc.getSnapshot().frames.length, 2);
  ok(document.activeElement === last(), "focus did not fall to the page body");
  s.handle.dispose();
});

// #4943: Ctrl+S clicks the Save control while the field keeps focus, so no change event has applied the value yet.
test("Save applies a speed still being typed, and a refused one is not written", async () => {
  const s = await setup();
  const speed = s.el.querySelector<HTMLInputElement>(".tkr-tan-speed")!;
  const typeOnly = async (value: string): Promise<void> => {
    await act(() => { speed.value = value; speed.dispatchEvent(new Event("input", { bubbles: true })); });
    await settle();
  };
  const savedSpeed = async (): Promise<number> => {
    const reopened = await openTileAnimationDocument(s.host.fs, createDocumentIdentity("memory-project", PATH));
    ok(reopened.ok);
    return reopened.document.getSnapshot().speed;
  };
  await typeOnly("20");
  equal(button(s.el, "save").disabled, false, "a typed value is something to save");
  await press(s.el, "save");
  equal(await savedSpeed(), 20);

  await typeOnly("500");
  await press(s.el, "save");
  equal(await savedSpeed(), 20);
  ok(s.el.querySelector('[role="alert"]')!.textContent!.includes("from 1 to 200"));
  s.handle.dispose();
});
