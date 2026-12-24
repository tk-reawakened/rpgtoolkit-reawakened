import { after, before, mock, test } from "node:test";
import { deepEqual, equal, ok } from "node:assert/strict";
import { GlobalRegistrator } from "@happy-dom/global-registrator";
import type { commandScopeRegistry as CommandScopeRegistry } from "@tk-reawakened/editor-ui";
import { platformError, type PlatformResult } from "@tk-reawakened/platform-services";
import { createMemoryPlatformServices } from "@tk-reawakened/platform-services/testing";
import { createDocumentWorkspace, createTilesetCurationSession, type CurationRequest, type CurationSnapshot } from "@tk-reawakened/editor-model";
import { readTileset, tilesetDetail, utf8Decode, utf8Encode, writeTileset } from "@tk-reawakened/core";
import { exampleMain } from "./fixtures.ts";
import type { ViewHandle } from "../src/mount.ts";
import { createElement, render } from "preact";
import { createBrowserSession } from "../dist/brush.js";
import { TilesetBrowser } from "../dist/tileset-browser.js";
import type { TilesetCurationPanelProps } from "../src/tileset-curation-panel.tsx";
import { TilesetCurationPanel } from "../dist/tileset-curation-panel.js";

const painted = new WeakMap<HTMLCanvasElement, ImageData>();
let commandScopeRegistry: typeof CommandScopeRegistry;
let mountTilesetCuration: (el: HTMLElement, props: TilesetCurationPanelProps) => ViewHandle;
let act: (callback: () => void | Promise<void>) => Promise<void> | void;
before(async () => {
  GlobalRegistrator.register();
  mock.method(HTMLCanvasElement.prototype, "getContext", function (this: HTMLCanvasElement, kind: string) {
    if (kind !== "2d") return null;
    return {
      createImageData: (width: number, height: number) => new ImageData(width, height),
      putImageData: (image: ImageData, x: number, y: number) => {
        equal(x, 0);
        equal(y, 0);
        painted.set(this, image);
      },
    };
  });
  ({ act } = await import("preact/test-utils"));
  ({ mountTilesetCuration, commandScopeRegistry } = await import("@tk-reawakened/editor-ui"));
});
after(() => { mock.restoreAll(); GlobalRegistrator.unregister(); });

const MAIN = "Main/example.gam";
const A = "Tiles/a.tst";
const B = "Tiles/b.tst";
const C = "Tiles/c.tst";
const PROJECT = "memory-project";
function sheet(colors: readonly number[]): Uint8Array {
  const detail = tilesetDetail(1)!;
  const result = writeTileset({ version: 20, detail, residue: Uint8Array.of(3, 9), tiles: colors.map((color) => {
    const pixels = new Uint8Array(32 * 32 * 3);
    for (let offset = 0; offset < pixels.length; offset += 3) pixels.set([color, 20, 30], offset);
    return { pixels };
  }) });
  ok(result.ok);
  return result.value;
}
function legacySheet(version: 20 | 30, detailCode: number, pixels: readonly (readonly number[])[]): Uint8Array {
  const detail = tilesetDetail(detailCode)!;
  const encoded = writeTileset({ version, detail, residue: Uint8Array.of(1, 7), tiles: pixels.map((sample) => {
    const tilePixels = new Uint8Array(detail.size * detail.size * detail.bytesPerPixel);
    if (detail.bytesPerPixel === 3) {
      if (sample.length === tilePixels.length) tilePixels.set(sample);
      else for (let offset = 0; offset < tilePixels.length; offset += 3) tilePixels.set(sample, offset);
    }
    return { pixels: tilePixels };
  }) });
  ok(encoded.ok);
  return encoded.value;
}
function gph(r: number, g: number, b: number): Uint8Array {
  const sample = r + 256 * g + 65_536 * b;
  return utf8Encode(`RPGTLKIT TILE\r\n2\r\n0\r\n1\r\n1\r\n1024\r\n${sample}\r\n`);
}
function fixture(files: Record<string, Uint8Array> = {}, failWritePath: string | null = null) {
  const services = createMemoryPlatformServices({ files: { [MAIN]: exampleMain(9), [A]: sheet([10, 20, 30]), [B]: sheet([70, 80]), ...files } });
  const fs = failWritePath === null ? services.fs : {
    ...services.fs,
    writeProject: async (project: string, path: string, bytes: Uint8Array) => path === failWritePath
      ? platformError("io-error", "Authored target write refused")
      : services.fs.writeProject(project, path, bytes),
  };
  const workspace = createDocumentWorkspace({
    projectId: PROJECT, services: { ...services, fs },
    historyStorage: { fs: { ...fs, write: (path, bytes) => fs.writeProject(PROJECT, path, bytes) }, description: "Project-backed test curation history" },
  });
  const port = createTilesetCurationSession({
    fs, projectId: PROJECT, workspace, owner: { mainPath: MAIN, projectFolder: "" },
    resolveOwner: async () => ({ mainPath: MAIN, layout: { projectFolder: "" } }), isCurrent: () => true, externalDocuments: () => [],
  });
  return { services, workspace, port };
}
function nativeFixture() {
  const donor = "Tiles/donor.tkrtst", destination = "Tiles/destination.tkrtst", animated = "Tiles/animated.tkrtle", base = "Tiles/base.tkrtle";
  const palette = (path: string, members: string[], rows: string[]) => utf8Encode(`contract: tileset\nversion: 1.0.0-pre.2\nname: Palette\nexpects: {projection: 2d, cellSize: [32, 32]}\ntiles:\n${members.map((member) => `  - {tile: ${member}}`).join("\n")}\noutputBinding:\n  target: ${path}\n  detail: 1\n  slots:\n${rows.map((row) => `    - ${row}`).join("\n")}\n`);
  const header = "contract: tile\nversion: 1.0.0-pre.1\nname: Authored\nprojection: 2d\nrole: floor\nvisual:\n  transparent: {mode: alpha}\n";
  const animatedBytes = utf8Encode(`${header}  cels:\n    - id: one\n      sample: {file: Art/source.bmp, rect: [0, 0, 32, 32]}\n    - id: unused\n      sample: {file: Art/source.bmp, rect: [0, 0, 32, 32]}\n  timeline:\n    frames: [{cel: one, ms: 200}, {cel: one, ms: 200}]\npluginData:\n  com.example.author:\n    version: 1.0.0\n    data: {opaque: 1.10} # keep lexical spelling\n`);
  const bitmap = new Uint8Array(54 + 32 * 32 * 3);
  bitmap.set([0x42, 0x4d]);
  const view = new DataView(bitmap.buffer);
  view.setUint32(2, bitmap.length, true); view.setUint32(10, 54, true); view.setUint32(14, 40, true);
  view.setInt32(18, 32, true); view.setInt32(22, 32, true); view.setUint16(26, 1, true); view.setUint16(28, 24, true);
  for (let offset = 54; offset < bitmap.length; offset += 3) bitmap.set([60, 40, 20], offset);
  const files = {
    [donor]: palette("Tiles/generated-donor.tst", [animated], [`{slot: 1, tile: ${animated}, cel: one}`, `{slot: 2, tile: ${animated}, cel: unused}`]),
    [destination]: palette("Tiles/generated-destination.tst", [base], [`{slot: 1, tile: ${base}}`, "{slot: 2, reserved: true}"]),
    [animated]: animatedBytes,
    [base]: utf8Encode(`${header}  sample: {file: Art/source.bmp, rect: [0, 0, 32, 32]}\n`),
    "Art/source.bmp": bitmap,
  };
  const expectedDestination = utf8Encode(`contract: tileset\nversion: 1.0.0-pre.2\nname: Palette\nexpects: {projection: 2d, cellSize: [32, 32]}\ntiles:\n  - {"tile":"Tiles/copy.tkrtle"}\n  - {tile: Tiles/base.tkrtle}\noutputBinding:\n  target: Tiles/generated-destination.tst\n  detail: 1\n  slots:\n    - {slot: 1, tile: Tiles/base.tkrtle}\n    - {slot: 2, reserved: true}\n    - {"slot":3,"tile":"Tiles/copy.tkrtle","cel":"one"}\n    - {"slot":4,"tile":"Tiles/copy.tkrtle","cel":"unused"}\n`);
  const f = fixture(files);
  return { ...f, donor, destination, animated, animatedBytes, expectedDestination };
}
function colors(bytes: Uint8Array): number[] {
  const parsed = readTileset(bytes); ok(parsed.ok);
  return parsed.value.tiles.map((tile) => tile.pixels[0]!);
}
function button(root: HTMLElement, label: string): HTMLButtonElement {
  const found = [...root.querySelectorAll("button")].find((entry) => entry.textContent?.trim() === label);
  ok(found, `missing button ${label}`);
  return found;
}
async function flush(view: { settled: () => Promise<void> }): Promise<void> {
  await view.settled();
  for (let step = 0; step < 8; step += 1) await act(() => new Promise<void>((resolve) => setImmediate(resolve)));
}
async function click(view: { root: HTMLElement; settled: () => Promise<void> }, label: string): Promise<void> {
  await act(() => { button(view.root, label).click(); });
  await flush(view);
}
async function enter(control: HTMLInputElement | HTMLSelectElement, value: string): Promise<void> {
  await act(() => { control.value = value; control.dispatchEvent(new Event(control.tagName === "SELECT" ? "change" : "input", { bubbles: true })); });
}
async function acknowledge(view: { root: HTMLElement }): Promise<void> {
  for (const box of view.root.querySelectorAll<HTMLInputElement>(".tkr-curation-review input[type=checkbox]")) {
    await act(() => { box.checked = true; box.dispatchEvent(new Event("change", { bubbles: true })); });
  }
}
function canvasPixel(canvas: HTMLCanvasElement | null, x: number, y: number): number[] {
  ok(canvas, "preview is painted directly onto a canvas");
  const image = painted.get(canvas);
  ok(image, "the visible canvas received RGBA pixels");
  equal(image.width, canvas.width);
  equal(image.height, canvas.height);
  const offset = (y * image.width + x) * 4;
  return [...image.data.slice(offset, offset + 4)];
}
async function mountPanel(sessionPort: TilesetCurationPanelProps["port"], entry: string | CurationRequest = A) {
  let pending = Promise.resolve();
  const snapshots: CurationSnapshot[] = [];
  const requests: CurationRequest[] = [];
  const port: TilesetCurationPanelProps["port"] = {
    dispatch: (request, receivesCurrent) => {
      requests.push(request);
      const result = sessionPort.dispatch(request, receivesCurrent);
      pending = result.then((response) => { if (response.ok) snapshots.push(response.value); });
      return result;
    },
  };
  const root = document.createElement("div"); document.body.append(root);
  let closeCount = 0;
  const publications: string[] = [];
  let handle!: ViewHandle;
  const initialRequest = typeof entry === "string" ? { action: "open", path: entry } as const : entry;
  await act(() => { handle = mountTilesetCuration(root, { port, initialRequest, onClose: () => { closeCount += 1; }, onPublished: (path) => publications.push(path) }); });
  const view = { root, snapshots, requests, publications, settled: () => pending, get closeCount() { return closeCount; }, dispose: () => { handle.dispose(); root.remove(); } };
  await flush(view);
  return view;
}

test("unmount invalidates an in-flight confirmation receiver before it can publish", async () => {
  const f = fixture();
  const original = f.services.bytesOf(A)!;
  let beginConfirm!: () => void;
  const confirming = new Promise<void>((resolve) => { beginConfirm = resolve; });
  let resumeConfirm!: () => void;
  const receiverState: { current: (() => boolean) | null } = { current: null };
  const delayedPort: TilesetCurationPanelProps["port"] = {
    dispatch: (request, receivesCurrent) => {
      if (request.action !== "confirm") return f.port.dispatch(request, receivesCurrent);
      receiverState.current = receivesCurrent ?? null;
      let resolveConfirm!: (result: PlatformResult<CurationSnapshot>) => void;
      const resultPromise = new Promise<PlatformResult<CurationSnapshot>>((resolve) => { resolveConfirm = resolve; });
      resumeConfirm = () => { void f.port.dispatch(request, receivesCurrent).then(resolveConfirm); };
      beginConfirm();
      return resultPromise;
    },
  };
  const view = await mountPanel(delayedPort);
  try {
    await click(view, "Blank");
    await click(view, "Review");
    await acknowledge(view);
    await act(() => { button(view.root, "Confirm this review").click(); });
    await confirming;
    const receiverIsCurrent = receiverState.current;
    ok(receiverIsCurrent, "confirmation receives the mounted panel's current-receiver predicate");
    equal(receiverIsCurrent(), true);
    view.dispose();
    equal(receiverState.current?.(), false, "disposing the panel synchronously revokes its receiver");
    resumeConfirm();
    await flush(view);
    deepEqual(f.services.bytesOf(A), original, "a stale confirmation must not write the reviewed target");
    deepEqual(view.publications, [], "stale snapshots must not publish UI refresh notifications");
  } finally { view.dispose(); }
});
test("replaced receiving ports ignore already-produced obsolete replies", async () => {
  for (const reply of ["success", "error", "closed"] as const) {
    const original = fixture();
    const replacement = fixture({ [A]: sheet([90, 100]) });
    const targetAction = reply === "success" ? "operate" : reply === "error" ? "review" : "cancel";
    let notifyProduced!: () => void;
    const produced = new Promise<void>((resolve) => { notifyProduced = resolve; });
    let releaseReply!: () => void;
    const release = new Promise<void>((resolve) => { releaseReply = resolve; });
    let initialDone: Promise<void> = Promise.resolve();
    let oldReplyDone: Promise<void> = Promise.resolve();
    let replacementDone: Promise<void> = Promise.resolve();
    let closeCount = 0;
    const originalPort: TilesetCurationPanelProps["port"] = {
      dispatch: (request, receivesCurrent) => {
        if (request.action === targetAction) {
          const delayedReply = (async (): Promise<PlatformResult<CurationSnapshot>> => {
            const result = reply === "error"
              ? platformError("io-error", "Obsolete port error")
              : await original.port.dispatch(request, receivesCurrent);
            notifyProduced();
            await release;
            return result;
          })();
          oldReplyDone = delayedReply.then(() => undefined);
          return delayedReply;
        }
        const result = original.port.dispatch(request, receivesCurrent);
        if (request.action === "open") initialDone = result.then(() => undefined);
        return result;
      },
    };
    const replacementPort: TilesetCurationPanelProps["port"] = {
      dispatch: (request, receivesCurrent) => {
        const result = replacement.port.dispatch(request, receivesCurrent);
        replacementDone = result.then(() => undefined);
        return result;
      },
    };
    const root = document.createElement("div");
    document.body.append(root);
    const props: TilesetCurationPanelProps = {
      port: originalPort,
      initialRequest: { action: "open", path: A },
      onClose: () => { closeCount += 1; },
    };
    await act(() => { render(createElement(TilesetCurationPanel, props), root); });
    await flush({ settled: () => initialDone });
    const actionButton = reply === "success" ? "Blank" : reply === "error" ? "Review" : "Cancel";
    await act(() => { button(root, actionButton).click(); });
    await produced;

    await act(() => { render(createElement(TilesetCurationPanel, { ...props, port: replacementPort }), root); });
    await flush({ settled: () => replacementDone });
    const left = root.querySelector<HTMLElement>('[aria-label="Left tileset"]')!;
    equal(left.querySelector(".tkr-curation-pages span")?.textContent, "1–2 of 2", `${reply}: replacement snapshot is visible before old reply`);
    equal(canvasPixel(left.querySelector<HTMLCanvasElement>(".tkr-curation-tile canvas"), 0, 0)[0], 90);

    releaseReply();
    await flush({ settled: () => oldReplyDone });
    equal(left.querySelector(".tkr-curation-pages span")?.textContent, "1–2 of 2", `${reply}: obsolete reply cannot replace current snapshot`);
    equal(canvasPixel(left.querySelector<HTMLCanvasElement>(".tkr-curation-tile canvas"), 0, 0)[0], 90);
    ok(!root.querySelector('[role="status"]'), `${reply}: obsolete error cannot change current status`);
    equal(closeCount, 0, `${reply}: obsolete closed result cannot close replacement`);
    await act(() => { render(null, root); });
    root.remove();
  }
});


test("draft commands use the real session and cancellation preserves source bytes and history", async () => {
  const f = fixture(); const original = f.services.bytesOf(A)!;
  const view = await mountPanel(f.port);
    equal(view.snapshots[0]?.left?.kind, "legacy", JSON.stringify(view.snapshots[0]));
  try {
    ok(!button(view.root, "Blank").disabled, button(view.root, "Blank").title);
    await click(view, "Blank");
    ok(!button(view.root, "Undo curation").disabled, "Blank should create a real model-backed draft operation.");
    await click(view, "Cancel");
    equal(view.closeCount, 1);
    deepEqual(f.services.bytesOf(A), original);
    const groups = await f.workspace.checkpoints.list(); ok(groups.ok);
    equal(groups.value.filter((entry) => "schema" in entry).length, 0);
  } finally { view.dispose(); }
});

test("draft commands review and publish the actual model-backed tile bytes", async () => {
  const f = fixture();
  const view = await mountPanel(f.port);
  try {
    await click(view, "Blank");
    ok(!button(view.root, "Undo curation").disabled);
    await click(view, "Review");
    ok(view.root.querySelector(".tkr-curation-review"), view.root.querySelector('[role="status"]')?.textContent ?? view.root.textContent);
    for (const checkbox of [...view.root.querySelectorAll<HTMLInputElement>('.tkr-curation-review input[type="checkbox"]')]) {
      await act(() => { checkbox.checked = true; checkbox.dispatchEvent(new Event("change", { bubbles: true })); });
    }
    await click(view, "Confirm this review");
    deepEqual(colors(f.services.bytesOf(A)!), [0, 10, 20, 30]);
    deepEqual(view.publications, [A]);
  } finally { view.dispose(); }
});

test("pane selection transfers the selected donor tile and publishes exact destination bytes", async () => {
  const f = fixture();
  const donorBefore = f.services.bytesOf(B)!;
  const view = await mountPanel(f.port);
  try {
    const right = view.root.querySelector<HTMLSelectElement>('[aria-label="Choose right tileset"]')!;
    right.value = B;
    await act(() => { right.dispatchEvent(new Event("change", { bubbles: true })); });
    await flush(view);
    const donorRows = [...view.root.querySelectorAll<HTMLButtonElement>(".tkr-curation-pane[aria-label='Right tileset'] .tkr-curation-tile")];
    equal(donorRows.length, 2);
    await act(() => { donorRows[1]!.click(); });
    await flush(view);
    equal(view.snapshots.at(-1)?.activePane, "right");
    await click(view, "Edit Set A");
    const position = view.root.querySelector<HTMLInputElement>(".tkr-curation-inspector input[type=number]")!;
    position.value = "2";
    await act(() => { position.dispatchEvent(new Event("input", { bubbles: true })); });
    ok(!button(view.root, "Insert from other set").disabled);
    await click(view, "Insert from other set");
    await click(view, "Review");
    ok(view.root.querySelector(".tkr-curation-review"), view.root.querySelector('[role="status"]')?.textContent ?? view.root.textContent);
    for (const checkbox of [...view.root.querySelectorAll<HTMLInputElement>('.tkr-curation-review input[type="checkbox"]')]) {
      await act(() => { checkbox.checked = true; checkbox.dispatchEvent(new Event("change", { bubbles: true })); });
    }
    await click(view, "Confirm this review");
    deepEqual(f.services.bytesOf(A), sheet([10, 80, 20, 30]));
    deepEqual(f.services.bytesOf(B), donorBefore);
    deepEqual(view.publications, [A]);
  } finally { view.dispose(); }
});

test("selecting tiles edits either set even with staged changes", async () => {
  const f = fixture();
  const view = await mountPanel(f.port);
  try {
    await enter(view.root.querySelector<HTMLSelectElement>('[aria-label="Choose right tileset"]')!, B);
    await flush(view);
    const left = view.root.querySelector<HTMLElement>('[aria-label="Left tileset"]')!;
    const right = view.root.querySelector<HTMLElement>('[aria-label="Right tileset"]')!;
    await act(() => { left.querySelectorAll<HTMLButtonElement>("button.tkr-curation-tile")[1]!.click(); });
    await flush(view);
    await click(view, "Delete");
    equal(view.snapshots.at(-1)?.left?.tileCount, 2);
    equal(view.snapshots.at(-1)?.right?.tileCount, 2);
    await act(() => { right.querySelectorAll<HTMLButtonElement>("button.tkr-curation-tile")[0]!.click(); });
    await flush(view);
    await click(view, "Delete");
    await click(view, "Review");
    await acknowledge(view);
    await click(view, "Confirm this review");
    deepEqual(f.services.bytesOf(A), sheet([10, 30]));
    deepEqual(f.services.bytesOf(B), sheet([80]));
  } finally { view.dispose(); }
});

test("a registered active-set button can target an empty tileset for inserting a donor", async () => {
  const f = fixture({ [B]: sheet([]) });
  const view = await mountPanel(f.port);
  try {
    await enter(view.root.querySelector<HTMLSelectElement>('[aria-label="Choose right tileset"]')!, B);
    await flush(view);
    await act(() => { view.root.querySelectorAll<HTMLButtonElement>('[aria-label="Left tileset"] .tkr-curation-tile')[1]!.click(); });
    await flush(view);
    const edit = button(view.root, "Edit Set B");
    ok(!edit.disabled);
    ok(commandScopeRegistry(view.root.querySelector(".tkr-curation")!)?.getCommand(edit.dataset.command!));
    await click(view, "Edit Set B");
    deepEqual(view.requests.at(-1), { action: "select", pane: "right", index: null });
    equal(edit.getAttribute("aria-pressed"), "true");
    ok(button(view.root, "Delete").disabled);
    await click(view, "Insert from other set");
    equal(view.snapshots.at(-1)?.insertionPreview, null, "TST-to-TST inserts directly");
    await click(view, "Review");
    await acknowledge(view);
    await click(view, "Confirm this review");
    deepEqual(f.services.bytesOf(A), sheet([10, 20, 30]));
    deepEqual(f.services.bytesOf(B), sheet([20]));
  } finally { view.dispose(); }
});

test("paging away from a selection disables edits that require the hidden tile", async () => {
  const f = fixture({ [A]: sheet(Array.from({ length: 65 }, (_, index) => index + 10)) });
  const view = await mountPanel(f.port);
  try {
    const left = view.root.querySelector<HTMLElement>('[aria-label="Left tileset"]')!;
    const start = left.querySelector<HTMLInputElement>(".tkr-curation-pages input")!;
    await enter(view.root.querySelector<HTMLInputElement>('[aria-label="Export path"]')!, "Tiles/export.gph");
    ok(!button(view.root, "Delete").disabled);
    ok(!button(view.root, "Export GPH").disabled);
    await enter(start, "65");
    await act(() => button(left, "Show page").click());
    await flush(view);
    equal(view.snapshots.at(-1)?.left?.selected, null);
    equal(view.root.querySelector(".tkr-curation-inspector canvas"), null);
    for (const action of ["Delete", "Move", "Export GPH"]) ok(button(view.root, action).disabled, action);
    const visible = left.querySelector<HTMLButtonElement>(".tkr-curation-tile")!;
    await act(() => { visible.click(); });
    await flush(view);
    equal(view.snapshots.at(-1)?.left?.selected, 65);
    ok(!button(view.root, "Delete").disabled);
  } finally { view.dispose(); }
});
test("each pane keeps its own pending page start and registered page action", async () => {
  const tiles = Array.from({ length: 70 }, (_, index) => index + 10);
  const f = fixture({ [A]: sheet(tiles), [B]: sheet(tiles) });
  const view = await mountPanel(f.port);
  try {
    const right = view.root.querySelector<HTMLElement>('[aria-label="Right tileset"]')!;
    await enter(right.querySelector<HTMLSelectElement>("select")!, B);
    await flush(view);
    await enter(view.root.querySelector<HTMLElement>('[aria-label="Left tileset"]')!.querySelector<HTMLInputElement>(".tkr-curation-pages input")!, "65");
    await enter(view.root.querySelector<HTMLElement>('[aria-label="Right tileset"]')!.querySelector<HTMLInputElement>(".tkr-curation-pages input")!, "33");
    const rightAfterInput = view.root.querySelector<HTMLElement>('[aria-label="Right tileset"]')!;
    await act(() => button(rightAfterInput, "Show page").click());
    await flush(view);
    deepEqual(view.requests.at(-1), { action: "page", pane: "right", start: 33 });
    const leftAfterRightPage = view.root.querySelector<HTMLElement>('[aria-label="Left tileset"]')!;
    await act(() => button(leftAfterRightPage, "Show page").click());
    await flush(view);
    deepEqual(view.requests.at(-1), { action: "page", pane: "left", start: 65 });
    equal(view.snapshots.at(-1)?.left?.pageStart, 65);
    equal(view.snapshots.at(-1)?.right?.pageStart, 33);
    const registry = commandScopeRegistry(view.root.querySelector(".tkr-curation")!)!;
    ok(registry.getCommand("tilesetCuration.pageLeft"), "Set A has its own paging command");
    ok(registry.getCommand("tilesetCuration.pageRight"), "Set B has its own paging command");
    await act(() => { ok(registry.execute("tilesetCuration.pageLeft")); });
    await flush(view);
    deepEqual(view.requests.at(-1), { action: "page", pane: "left", start: 65 }, "Set A's command pages only Set A");
    await act(() => { ok(registry.execute("tilesetCuration.pageRight")); });
    await flush(view);
    deepEqual(view.requests.at(-1), { action: "page", pane: "right", start: 33 }, "Set B's command keeps its own pending page after Set A pages");
  } finally { view.dispose(); }
});
test("choosing a smaller tileset resets only that pane's pending page input", async () => {
  const f = fixture({ [A]: sheet(Array.from({ length: 70 }, (_, index) => index + 10)), [C]: sheet(Array.from({ length: 70 }, (_, index) => index + 20)) });
  const view = await mountPanel(f.port);
  try {
    const right = view.root.querySelector<HTMLElement>('[aria-label="Right tileset"]')!;
    await enter(right.querySelector<HTMLSelectElement>("select")!, C);
    await flush(view);
    const left = view.root.querySelector<HTMLElement>('[aria-label="Left tileset"]')!;
    await enter(left.querySelector<HTMLInputElement>(".tkr-curation-pages input")!, "65");
    await enter(right.querySelector<HTMLInputElement>(".tkr-curation-pages input")!, "33");

    await enter(left.querySelector<HTMLSelectElement>("select")!, B);
    await flush(view);
    equal(left.querySelector<HTMLInputElement>(".tkr-curation-pages input")?.value, "1", "switching from the long set to the two-tile set clears its pending page");
    equal(right.querySelector<HTMLInputElement>(".tkr-curation-pages input")?.value, "33", "the other pane keeps its unsubmitted page");
    await act(() => button(left, "Show page").click());
    await flush(view);
    deepEqual(view.requests.at(-1), { action: "page", pane: "left", start: 1 });
    await act(() => button(right, "Show page").click());
    await flush(view);
    deepEqual(view.requests.at(-1), { action: "page", pane: "right", start: 33 });
  } finally { view.dispose(); }
});

test("model-driven undo and final-page deletion synchronize the pane page input", async () => {
  const tiles = Array.from({ length: 65 }, (_, index) => index + 10);
  const f = fixture({ [A]: sheet(tiles), [B]: sheet(tiles) });
  const view = await mountPanel(f.port);
  try {
    const right = view.root.querySelector<HTMLElement>('[aria-label="Right tileset"]')!;
    await enter(right.querySelector<HTMLSelectElement>("select")!, B);
    await flush(view);
    await enter(right.querySelector<HTMLInputElement>(".tkr-curation-pages input")!, "33");
    const left = view.root.querySelector<HTMLElement>('[aria-label="Left tileset"]')!;
    await enter(left.querySelector<HTMLInputElement>(".tkr-curation-pages input")!, "65");
    await act(() => button(left, "Show page").click());
    await flush(view);
    await act(() => left.querySelector<HTMLButtonElement>(".tkr-curation-tile")!.click());
    await flush(view);
    await click(view, "Delete");
    equal(left.querySelector(".tkr-curation-pages span")?.textContent, "64–64 of 64");
    await click(view, "Undo curation");
    equal(left.querySelector(".tkr-curation-pages span")?.textContent, "65–65 of 65");
    await act(() => button(left, "Show page").click());
    await flush(view);
    deepEqual(view.requests.at(-1), { action: "page", pane: "left", start: 65 });
    equal(right.querySelector<HTMLInputElement>(".tkr-curation-pages input")?.value, "33", "the other pane's unsubmitted page edit remains intact");
    await act(() => button(right, "Show page").click());
    await flush(view);
    deepEqual(view.requests.at(-1), { action: "page", pane: "right", start: 33 });
    await act(() => left.querySelector<HTMLButtonElement>(".tkr-curation-tile")!.click());
    await flush(view);
    await click(view, "Delete");
    equal(left.querySelector(".tkr-curation-pages span")?.textContent, "64–64 of 64");
    await act(() => button(left, "Show page").click());
    await flush(view);
    deepEqual(view.requests.at(-1), { action: "page", pane: "left", start: 64 });
  } finally { view.dispose(); }
});

test("a curator denied by another editor can be locally cancelled without affecting that draft", async () => {
  const f = fixture();
  const first = await mountPanel(f.port);
  const deniedPort: TilesetCurationPanelProps["port"] = {
    dispatch: async () => platformError("permission-denied", "Another editor holds the active curation lease."),
  };
  const denied = await mountPanel(deniedPort);
  try {
    ok(denied.root.querySelector('[role="status"]')?.textContent?.length);
    deepEqual(denied.requests, [{ action: "open", path: A }]);
    await click(denied, "Cancel");
    equal(denied.closeCount, 1);
    deepEqual(denied.requests, [{ action: "open", path: A }], "local Cancel must not dispatch a lease-protected cancel");

    const left = first.root.querySelector<HTMLElement>('[aria-label="Left tileset"]')!;
    await act(() => left.querySelectorAll<HTMLButtonElement>(".tkr-curation-tile")[1]!.click());
    await flush(first);
    await click(first, "Delete");
    equal(first.snapshots.at(-1)?.left?.tileCount, 2, "the owning editor's draft remains usable");
  } finally { denied.dispose(); first.dispose(); }
});

test("Escape closes a denied modal through the registered Cancel command", async () => {
  const f = fixture();
  const requests: CurationRequest[] = [];
  const port: TilesetCurationPanelProps["port"] = {
    dispatch: async (request) => {
      requests.push(request);
      return platformError("permission-denied", "Another editor holds the active curation lease.");
    },
  };
  const root = document.createElement("div");
  document.body.append(root);
  const session = createBrowserSession({ selection: null, path: A, scrollTop: 0, autotileMarks: [] });
  await act(() => render(createElement(TilesetBrowser, {
    context: { session, fs: f.services.fs, layout: { projectFolder: "" }, curationPort: port },
  }), root));
  try {
    await flush({ settled: async () => {} });
    await click({ root, settled: async () => {} }, "Curate tilesets");
    const dialog = root.querySelector<HTMLDialogElement>("dialog");
    ok(dialog?.open, "curator uses an open native modal");
    await act(() => { dialog.dispatchEvent(new Event("cancel", { cancelable: true })); });
    await flush({ settled: async () => {} });
    equal(dialog.open, false);
    deepEqual(requests, [{ action: "open", path: A }], "Escape dismisses locally without dispatching Cancel to the leased host");
  } finally {
    render(null, root);
    root.remove();
  }
});

test("empty and whitespace-only GPH input never dispatches import or export", async () => {
  const f = fixture();
  const view = await mountPanel(f.port);
  try {
    for (const [label, input] of [["Import GPH", "GPH wildcard"], ["Export GPH", "Export path"]] as const) {
      for (const value of ["", "   "]) {
        await enter(view.root.querySelector<HTMLInputElement>(`[aria-label="${input}"]`)!, value);
        const count = view.requests.length;
        ok(button(view.root, label).disabled, label);
        await click(view, label);
        equal(view.requests.length, count);
      }
    }
  } finally { view.dispose(); }
});

test("empty and whitespace-only native duplicate paths never dispatch", async () => {
  const f = nativeFixture();
  const view = await mountPanel(f.port, f.donor);
  try {
    const path = view.root.querySelector<HTMLInputElement>('[aria-label="New native path"]')!;
    for (const value of ["", "   "]) {
      await enter(path, value);
      const count = view.requests.length;
      ok(button(view.root, "Duplicate native tile").disabled);
      await click(view, "Duplicate native tile");
      equal(view.requests.length, count);
    }
    await enter(path, "Tiles/new-copy.tkrtle");
    ok(!button(view.root, "Duplicate native tile").disabled);
  } finally { view.dispose(); }
});

test("a rejected request surfaces the host error and keeps the curator usable", async () => {
  const f = nativeFixture();
  const message = 'The tileset curation "operate.duplicate" request has a missing or invalid "newTilePath" field.';
  let reject = true;
  const port: TilesetCurationPanelProps["port"] = {
    dispatch: (request, receivesCurrent) => reject && request.action === "operate" && request.operation.kind === "duplicate"
      ? Promise.resolve(platformError("invalid-request", message))
      : f.port.dispatch(request, receivesCurrent),
  };
  const view = await mountPanel(port, f.donor);
  try {
    const donor = view.root.querySelector<HTMLButtonElement>(".tkr-curation-pane[aria-label='Left tileset'] .tkr-curation-tile")!;
    await act(() => { donor.click(); });
    await flush(view);
    await enter(view.root.querySelector<HTMLInputElement>('[aria-label="New native path"]')!, "Tiles/copy.tst");
    ok(!button(view.root, "Duplicate native tile").disabled);
    const snapshots = view.snapshots.length;
    await click(view, "Duplicate native tile");
    equal(view.root.querySelector('[role="status"]')?.textContent, message);
    equal(view.snapshots.length, snapshots, "a rejected request must not publish a snapshot");
    reject = false;
    ok(!button(view.root, "Review").disabled, "the curator leaves its busy state after a rejection");
    await click(view, "Review");
    equal(view.requests.at(-1)?.action, "review", "a later request dispatches after the rejection");
  } finally { view.dispose(); }
});

test("the named curator region paints gallery and inspector artwork without encoding an image URL", async (t) => {
  const encode = t.mock.method(HTMLCanvasElement.prototype, "toDataURL", () => { throw new Error("Image data URLs are blocked by the packaged editor"); });
  const view = await mountPanel(fixture().port);
  try {
    const panel = view.root.querySelector('section[aria-label="Curate tilesets"]');
    ok(panel, "the named curator is an accessible region");
    const gallery = panel.querySelector<HTMLCanvasElement>(".tkr-curation-tile canvas[role=img]");
    const inspector = panel.querySelector<HTMLCanvasElement>(".tkr-curation-inspector canvas[role=img]");
    ok(gallery?.getAttribute("aria-label")?.includes("thumbnail"));
    ok(inspector?.getAttribute("aria-label")?.includes("preview"));
    deepEqual(canvasPixel(gallery, 9, 2), [10, 20, 30, 255]);
    deepEqual(canvasPixel(inspector, 9, 2), [10, 20, 30, 255]);
    equal(encode.mock.callCount(), 0);
  } finally { view.dispose(); }
});

test("animated-only native inventory transfers its selected tile through review and publication", async () => {
  const f = nativeFixture();
  const donorBefore = f.services.bytesOf(f.donor)!;
  const view = await mountPanel(f.port, f.donor);
  try {
    const destinationChoice = view.root.querySelector<HTMLSelectElement>('[aria-label="Choose right tileset"]')!;
    destinationChoice.value = f.destination;
    await act(() => { destinationChoice.dispatchEvent(new Event("change", { bubbles: true })); });
    await flush(view);
    const donorRows = [...view.root.querySelectorAll<HTMLButtonElement>(".tkr-curation-pane[aria-label='Left tileset'] .tkr-curation-tile")];
    deepEqual(canvasPixel(donorRows[0]?.querySelector("canvas") ?? null, 8, 16), [20, 40, 60, 255]);
    equal(donorRows.length, 1, "the animated-only tile must be an inventory candidate");
    await act(() => { donorRows[0]!.click(); });
    await flush(view);
    await click(view, "Edit Set B");
    const newPath = view.root.querySelector<HTMLInputElement>('[aria-label="Native transfer destination path"]')!;
    newPath.value = "Tiles/copy.tkrtle";
    await act(() => { newPath.dispatchEvent(new Event("input", { bubbles: true })); });
    const insert = button(view.root, "Insert from other set");
    ok(!insert.disabled, insert.title);
    await click(view, "Insert from other set");
    const inserted = view.snapshots.at(-1)!;
    ok(inserted.staged, "the selected native donor tile should produce a real draft");
    deepEqual(view.requests.slice(-4), [
      { action: "choose", pane: "right", path: f.destination, discardDraft: false },
      { action: "select", pane: "left", index: 1 },
      { action: "select", pane: "right", index: 1 },
      { action: "operate", operation: { kind: "insert", position: 1, newTilePath: "Tiles/copy.tkrtle" } },
    ]);
    await click(view, "Review");
    ok(view.root.querySelector(".tkr-curation-review"), view.root.querySelector('[role="status"]')?.textContent ?? view.root.textContent);
    for (const checkbox of [...view.root.querySelectorAll<HTMLInputElement>('.tkr-curation-review input[type="checkbox"]')]) {
      await act(() => { checkbox.checked = true; checkbox.dispatchEvent(new Event("change", { bubbles: true })); });
    }
    await click(view, "Confirm this review");
    deepEqual(f.services.bytesOf(f.donor), donorBefore);
    deepEqual(f.services.bytesOf(f.animated), f.animatedBytes);
    deepEqual(f.services.bytesOf("Tiles/copy.tkrtle"), f.animatedBytes);
    deepEqual(f.services.bytesOf(f.destination), f.expectedDestination);
    deepEqual(view.publications, [f.destination, "Tiles/copy.tkrtle"]);
  } finally { view.dispose(); }
});

test("drag reorder selects the dragged source and publishes its one-based final position", async () => {
  const f = fixture();
  const view = await mountPanel(f.port);
  try {
    const tiles = [...view.root.querySelectorAll<HTMLButtonElement>(".tkr-curation-pane[aria-label='Left tileset'] .tkr-curation-tile")];
    equal(tiles.length, 3);
    await act(() => { tiles[0]!.dispatchEvent(new Event("dragstart", { bubbles: true })); });
    await act(() => { tiles[2]!.dispatchEvent(new Event("drop", { bubbles: true, cancelable: true })); });
    await flush(view);
    deepEqual(view.requests.slice(-2), [
      { action: "select", pane: "left", index: 1 },
      { action: "operate", operation: { kind: "move", position: 3 } },
    ]);
    equal(view.snapshots.at(-1)?.staged, true);
    await click(view, "Review");
    for (const checkbox of [...view.root.querySelectorAll<HTMLInputElement>('.tkr-curation-review input[type="checkbox"]')]) {
      await act(() => { checkbox.checked = true; checkbox.dispatchEvent(new Event("change", { bubbles: true })); });
    }
    await click(view, "Confirm this review");
    deepEqual(colors(f.services.bytesOf(A)!), [20, 30, 10]);
    deepEqual(f.services.bytesOf(A), sheet([20, 30, 10]));
  } finally { view.dispose(); }
});
test("dragging a tile other than the prior selection moves the dragged tile", async () => {
  const f = fixture();
  const view = await mountPanel(f.port);
  try {
    const tiles = [...view.root.querySelectorAll<HTMLButtonElement>(".tkr-curation-pane[aria-label='Left tileset'] .tkr-curation-tile")];
    equal(tiles.length, 3);
    await act(() => { tiles[2]!.click(); });
    await flush(view);
    equal(view.snapshots.at(-1)?.left?.selected, 3, "a different tile is selected before the drag");
    await act(() => { tiles[0]!.dispatchEvent(new Event("dragstart", { bubbles: true })); });
    await act(() => { tiles[2]!.dispatchEvent(new Event("drop", { bubbles: true, cancelable: true })); });
    await flush(view);
    deepEqual(view.requests.slice(-2), [
      { action: "select", pane: "left", index: 1 },
      { action: "operate", operation: { kind: "move", position: 3 } },
    ], "the command must move the dragged tile, not the tile selected before the drag");
    await click(view, "Review");
    await acknowledge(view);
    await click(view, "Confirm this review");
    deepEqual(colors(f.services.bytesOf(A)!), [20, 30, 10]);
    deepEqual(f.services.bytesOf(A), sheet([20, 30, 10]));
  } finally { view.dispose(); }
});
test("curation text fields stay independent and commands read their current values", async () => {
  const f = fixture({ "Tiles/alpha-1.gph": gph(1, 2, 3), "Tiles/gamma-1.gph": gph(4, 5, 6) });
  const view = await mountPanel(f.port);
  try {
    await act(() => { view.root.querySelectorAll<HTMLButtonElement>(".tkr-curation-pane[aria-label='Left tileset'] .tkr-curation-tile")[0]!.click(); });
    await flush(view);
    const insert = view.root.querySelector<HTMLInputElement>('[aria-label="Native transfer destination path"]')!;
    const wildcard = view.root.querySelector<HTMLInputElement>('[aria-label="GPH wildcard"]')!;
    const exportPath = view.root.querySelector<HTMLInputElement>('[aria-label="Export path"]')!;
    await enter(insert, "Tiles/copy.tkrtle");
    await enter(wildcard, "alpha-*.gph");
    await enter(exportPath, "Tiles/beta.gph");
    equal(insert.value, "Tiles/copy.tkrtle");
    equal(wildcard.value, "alpha-*.gph");
    equal(exportPath.value, "Tiles/beta.gph", "typing one field must not replace another");
    await click(view, "Export GPH");
    deepEqual(view.requests.at(-1), { action: "operate", operation: { kind: "export-gph", destination: "Tiles/beta.gph" } });
    await enter(exportPath, "   ");
    ok(button(view.root, "Export GPH").disabled);
    equal(button(view.root, "Export GPH").title.includes("GPH destination"), true, "the disabled reason must name the cleared field");
    await enter(wildcard, "gamma-*.gph");
    await click(view, "Import GPH");
    deepEqual(view.requests.at(-1), { action: "operate", operation: { kind: "import-gph", position: 1, wildcard: "gamma-*.gph" } },
      "the command must use the wildcard typed after mount, not the value at mount");
  } finally { view.dispose(); }
});
test("GPH insertion previews ordered decoded pages and cancel keeps the existing draft", async () => {
  const files = Object.fromEntries(Array.from({ length: 65 }, (_, index) => [`Tiles/gph-${String(index).padStart(3, "0")}.gph`, gph(index + 20, index + 40, index + 60)] as const));
  const f = fixture(files);
  const original = f.services.bytesOf(A)!;
  const view = await mountPanel(f.port);
  try {
    await click(view, "Blank");
    equal(view.snapshots.at(-1)?.staged, true);
    await enter(view.root.querySelector<HTMLInputElement>(".tkr-curation-inspector input[type=number]")!, "2");
    const wildcard = view.root.querySelector<HTMLInputElement>('[aria-label="GPH wildcard"]')!;
    wildcard.value = "*.gph";
    await act(() => { wildcard.dispatchEvent(new Event("input", { bubbles: true })); });
    await click(view, "Import GPH");
    const preview = view.snapshots.at(-1)?.insertionPreview;
    ok(preview, `${JSON.stringify(view.requests.at(-1))}; ${view.root.querySelector('[role="status"]')?.textContent ?? "no status"}`);
    equal(preview.kind, "gph");
    equal(preview.total, 65);
    equal(preview.pageStart, 1);
    equal(preview.rows.length, 64);
    equal(preview.rows[0]?.label.includes("Tiles/gph-000.gph"), true);
    equal(preview.rows[0]?.index, 2);
    deepEqual(canvasPixel(view.root.querySelector<HTMLCanvasElement>('.tkr-curation-preview-grid canvas[role=img]'), 0, 0), [20, 40, 60, 255]);
    deepEqual([...preview.rows[0]!.picture!.rgba.slice(0, 4)], [20, 40, 60, 255]);
    equal(view.snapshots.at(-1)?.staged, true);
    equal(view.snapshots.at(-1)?.canUndo, false);
    equal(view.root.querySelectorAll(".tkr-curation-preview-grid > li").length, 64);
    const pageStart = view.root.querySelector<HTMLInputElement>('[aria-label="Preview page start"]')!;
    pageStart.value = "65";
    await act(() => { pageStart.dispatchEvent(new Event("input", { bubbles: true })); });
    await click(view, "Show preview page");
    const lastPage = view.snapshots.at(-1)?.insertionPreview;
    ok(lastPage);
    equal(lastPage.pageStart, 65);
    equal(lastPage.rows.length, 1);
    equal(lastPage.rows[0]?.index, 66);
    equal(view.requests.at(-1)?.action, "insertion-preview-page");
    await click(view, "Cancel preview");
    equal(view.snapshots.at(-1)?.insertionPreview, null);
    equal(view.snapshots.at(-1)?.staged, true);
    equal(view.snapshots.at(-1)?.canUndo, true);
    deepEqual(f.services.bytesOf(A), original);
    await click(view, "Undo curation");
    equal(view.snapshots.at(-1)?.staged, false);
    deepEqual(f.services.bytesOf(A), original);
  } finally { view.dispose(); }
});

test("accepting a GPH preview creates one undoable draft operation", async () => {
  const f = fixture({ "Tiles/one.gph": gph(11, 12, 13) });
  const original = f.services.bytesOf(A)!;
  const view = await mountPanel(f.port);
  try {
    const wildcard = view.root.querySelector<HTMLInputElement>('[aria-label="GPH wildcard"]')!;
    wildcard.value = "one.gph";
    await act(() => { wildcard.dispatchEvent(new Event("input", { bubbles: true })); });
    await click(view, "Import GPH");
    equal(view.snapshots.at(-1)?.staged, false);
    equal(view.snapshots.at(-1)?.canUndo, false);
    await click(view, "Insert previewed tiles");
    equal(view.snapshots.at(-1)?.insertionPreview, null);
    equal(view.snapshots.at(-1)?.staged, true);
    equal(view.snapshots.at(-1)?.canUndo, true);
    await click(view, "Undo curation");
    equal(view.snapshots.at(-1)?.staged, false);
    equal(view.snapshots.at(-1)?.canUndo, false);
    deepEqual(f.services.bytesOf(A), original);
  } finally { view.dispose(); }
});

test("TST-to-ISO transfer previews converted diamond pixels before acceptance", async () => {
  const asymmetric = new Uint8Array(32 * 32 * 3);
  for (let offset = 0; offset < asymmetric.length; offset += 3) asymmetric.set([0, 1, 2], offset);
  asymmetric.set([10, 20, 30, 20, 40, 60], 0);
  asymmetric.set([30, 48, 70, 40, 80, 100], 32 * 3);
  const source = "Tiles/asymmetric.tst";
  const destination = "Tiles/destination.iso";
  const f = fixture({ [source]: legacySheet(20, 1, [Array.from(asymmetric)]), [destination]: legacySheet(30, 150, [[1, 2, 3]]) });
  const view = await mountPanel(f.port, source);
  try {
    const right = view.root.querySelector<HTMLSelectElement>('[aria-label="Choose right tileset"]')!;
    right.value = destination;
    await act(() => { right.dispatchEvent(new Event("change", { bubbles: true })); });
    await flush(view);
    const donor = view.root.querySelector<HTMLButtonElement>(".tkr-curation-pane[aria-label='Left tileset'] .tkr-curation-tile")!;
    await act(() => { donor.click(); });
    await flush(view);
    await click(view, "Edit Set B");
    await click(view, "Insert from other set");
    const preview = view.snapshots.at(-1)?.insertionPreview;
    ok(preview, `${view.requests.at(-1)?.action ?? "no request"}: ${view.snapshots.at(-1)?.message ?? "no message"}`);
    equal(preview.kind, "iso");
    equal(preview.targetPath, destination);
    equal(preview.position, 1);
    equal(preview.rows.length, 1);
    const picture = preview.rows[0]!.picture!;
    equal(picture.width, 64);
    equal(picture.height, 32);
    deepEqual([...picture.rgba.slice(31 * 4, 31 * 4 + 4)], [22, 44, 60, 255]);
    deepEqual([...picture.rgba.slice(32 * 4, 32 * 4 + 4)], [26, 42, 62, 255]);
    const image = [...view.root.querySelectorAll<HTMLCanvasElement>(".tkr-curation-insertion-preview canvas[role=img]")].find((candidate) => candidate.getAttribute("aria-label") === `${preview.rows[0]!.label}, insertion position 1`);
    ok(image, "converted preview image has a useful accessible name");
    deepEqual(canvasPixel(image, 31, 0), [22, 44, 60, 255]);
    deepEqual(canvasPixel(image, 32, 0), [26, 42, 62, 255]);
    equal(view.snapshots.at(-1)?.staged, false);
    await click(view, "Insert previewed tiles");
    equal(view.snapshots.at(-1)?.staged, true);
  } finally { view.dispose(); }
});
test("a fresh review clears the previous review's acknowledgements and blocks confirmation", async () => {
  const f = fixture({}, A);
  const view = await mountPanel(f.port);
  try {
    await click(view, "Blank");
    await click(view, "Review");
    const first = view.snapshots.at(-1)!.review!;
    const firstBoxes = [...view.root.querySelectorAll<HTMLInputElement>(".tkr-curation-review input[type=checkbox]")];
    ok(firstBoxes.length > 0, "the first review requires at least one acknowledgement");
    await acknowledge(view);
    ok(firstBoxes.every((box) => box.checked), "the first review's consent is recorded");
    ok(!button(view.root, "Confirm this review").disabled, "the fully acknowledged first review can be confirmed");

    await click(view, "Review");
    const second = view.snapshots.at(-1)!.review!;
    ok(second.id !== first.id, "a fresh review gets its own identity");
    const secondBoxes = [...view.root.querySelectorAll<HTMLInputElement>(".tkr-curation-review input[type=checkbox]")];
    equal(secondBoxes.length, firstBoxes.length);
    ok(secondBoxes.every((box) => !box.checked), "consent from the earlier proposal is not carried into the new review");
    const confirm = button(view.root, "Confirm this review");
    ok(confirm.disabled, "the new review cannot be published before its own acknowledgements");
    await act(() => { confirm.click(); });
    await flush(view);
    equal(view.requests.filter((request) => request.action === "confirm").length, 0, "clicking the blocked action dispatches no confirmation");

    await acknowledge(view);
    ok(secondBoxes.every((box) => box.checked));
    ok(!button(view.root, "Confirm this review").disabled, "fresh consent enables the new review");
  } finally { view.dispose(); }
});
test("failed publication retains the draft and permits a fresh recovery review", async () => {
  const f = fixture({}, A);
  const view = await mountPanel(f.port);
  try {
    await click(view, "Blank");
    await click(view, "Review");
    for (const checkbox of [...view.root.querySelectorAll<HTMLInputElement>('.tkr-curation-review input[type="checkbox"]')]) {
      await act(() => { checkbox.checked = true; checkbox.dispatchEvent(new Event("change", { bubbles: true })); });
    }
    await click(view, "Confirm this review");
    equal(view.snapshots.at(-1)?.needsRecovery, true);
    equal(view.snapshots.at(-1)?.staged, true);
    ok(button(view.root, "Review").disabled, "normal review is disabled until recovery or discard");
    ok(button(view.root, "Blank").disabled, "normal mutation is disabled until recovery or discard");
    ok(view.root.querySelector(".tkr-curation-recovery-warning"), "the retained draft is visibly marked");
    await click(view, "Refresh recovery");
    const recoveryMode = view.root.querySelector<HTMLSelectElement>(".tkr-curation-recovery select")!;
    recoveryMode.value = "remaining";
    await act(() => { recoveryMode.dispatchEvent(new Event("change", { bubbles: true })); });
    await flush(view);
    await click(view, "Review recovery");
    equal(view.root.querySelector(".tkr-curation-review h2")?.textContent, "Review remaining changes");
    const recoveryAcknowledgements = [...view.root.querySelectorAll<HTMLInputElement>(".tkr-curation-review input[type=checkbox]")];
    ok(recoveryAcknowledgements.length > 0);
    ok(recoveryAcknowledgements.every((checkbox) => !checkbox.disabled), "fresh recovery consent remains available while the failed draft is retained");
    for (const checkbox of recoveryAcknowledgements) {
      checkbox.checked = true;
      await act(() => { checkbox.dispatchEvent(new Event("change", { bubbles: true })); });
    }
    ok(!button(view.root, "Confirm this review").disabled, "fresh recovery review can be explicitly confirmed");
    ok(view.requests.some((request) => request.action === "recover"));
    equal(view.snapshots.at(-1)?.review?.purpose, "remaining");
    equal(view.snapshots.at(-1)?.needsRecovery, true);
  } finally { view.dispose(); }
});

test("recovery cards keep their mode, repair paths and adoption paths independent", async () => {
  const f = fixture({}, B);
  const publish = async (path: string) => {
    for (const request of [{ action: "open", path }, { action: "operate", operation: { kind: "blank" } }] as const) {
      const result = await f.port.dispatch(request);
      ok(result.ok);
    }
    const review = await f.port.dispatch({ action: "review" });
    ok(review.ok && review.value.review);
    const result = await f.port.dispatch({ action: "confirm", reviewId: review.value.review.id, acknowledgeIndices: true, acknowledgeFootprint: true, acknowledgeNonAtomic: true });
    ok(result.ok);
    return result.value;
  };
  const written = await publish(A);
  const failed = await publish(B);
  equal(written.published, true);
  equal(failed.needsRecovery, true);
  const view = await mountPanel(f.port, { action: "recovery-list" });
  try {
    const groups = view.snapshots.at(-1)!.recovery;
    const cards = [...view.root.querySelectorAll<HTMLElement>(".tkr-curation-recovery article")];
    equal(cards.length, 2);
    const writtenIndex = groups.findIndex((group) => group.files.some((file) => file.path === A));
    const failedIndex = groups.findIndex((group) => group.files.some((file) => file.path === B));
    const writtenCard = cards[writtenIndex]!;
    const failedCard = cards[failedIndex]!;
    const writtenButton = button(writtenCard, "Review recovery");
    const failedButton = button(failedCard, "Review recovery");
    await enter(writtenCard.querySelector("select")!, "inverse");
    ok(!writtenButton.disabled && failedButton.disabled, "one card's mode does not enable another card");
    await enter(writtenCard.querySelector('[aria-label="Repair paths"]')!, "Tiles/one.tst");
    await enter(writtenCard.querySelector('[aria-label="Adopt paths"]')!, "Tiles/one.tkrtle");
    await enter(failedCard.querySelector("select")!, "remaining");
    await enter(failedCard.querySelector('[aria-label="Repair paths"]')!, "Tiles/two.tst");
    await enter(failedCard.querySelector('[aria-label="Adopt paths"]')!, "Tiles/two.tkrtle");
    const writtenCommand = writtenButton.dataset.command!;
    const failedCommand = failedButton.dataset.command!;
    ok(writtenCommand !== failedCommand);
    ok(commandScopeRegistry(writtenCard)?.getCommand(writtenCommand));
    ok(commandScopeRegistry(failedCard)?.getCommand(failedCommand));
    await act(() => writtenButton.click());
    await flush(view);
    deepEqual(view.requests.at(-1), { action: "recover", groupId: groups[writtenIndex]!.id, mode: "inverse", repairPaths: ["Tiles/one.tst"], adoptPaths: ["Tiles/one.tkrtle"] });
    equal(view.snapshots.at(-1)?.review?.purpose, "inverse");
    await act(() => failedButton.click());
    await flush(view);
    deepEqual(view.requests.at(-1), { action: "recover", groupId: groups[failedIndex]!.id, mode: "remaining", repairPaths: ["Tiles/two.tst"], adoptPaths: ["Tiles/two.tkrtle"] });
    equal(view.snapshots.at(-1)?.review?.purpose, "remaining");
  } finally { view.dispose(); }
});

test("discarding a failed accepted buffer restores a valid page input only for the shortened pane", async () => {
  const f = fixture({}, B);
  const opened = await f.workspace.open(B);
  ok(opened.ok);
  const view = await mountPanel(f.port);
  try {
    const left = view.root.querySelector<HTMLElement>('[aria-label="Left tileset"]')!;
    const right = view.root.querySelector<HTMLElement>('[aria-label="Right tileset"]')!;
    await enter(left.querySelector<HTMLSelectElement>("select")!, B);
    await flush(view);
    await enter(right.querySelector<HTMLSelectElement>("select")!, A);
    await flush(view);
    await enter(right.querySelector<HTMLInputElement>(".tkr-curation-pages input")!, "3");
    await click(view, "Edit Set A");

    await click(view, "Blank");
    equal(view.snapshots.at(-1)?.left?.tileCount, 3, "Blank stages a third tile in the two-tile set");
    await enter(left.querySelector<HTMLInputElement>(".tkr-curation-pages input")!, "3");
    await click(view, "Review");
    await acknowledge(view);
    await click(view, "Confirm this review");
    const failed = view.snapshots.at(-1)!;
    equal(failed.needsRecovery, true);
    deepEqual(failed.acceptedUnsaved, [B]);
    equal(left.querySelector<HTMLInputElement>(".tkr-curation-pages input")?.value, "3");

    await click(view, "Discard accepted buffer");
    const restored = view.snapshots.at(-1)!;
    equal(restored.needsRecovery, false);
    equal(restored.left?.path, B);
    equal(restored.left?.tileCount, 2);
    equal(restored.left?.pageStart, 1);
    equal(left.querySelector<HTMLInputElement>(".tkr-curation-pages input")?.value, "1", "an out-of-range pending page resets to the restored model page");
    equal(right.querySelector<HTMLInputElement>(".tkr-curation-pages input")?.value, "3", "the other pane keeps its valid unsubmitted page");

    await act(() => button(left, "Show page").click());
    await flush(view);
    deepEqual(view.requests.at(-1), { action: "page", pane: "left", start: 1 });
    await act(() => button(right, "Show page").click());
    await flush(view);
    deepEqual(view.requests.at(-1), { action: "page", pane: "right", start: 3 });
  } finally { view.dispose(); }
});

test("the browser gallery stays mounted and painted across curator entry and return (#4492)", async () => {
  // The curator is an overlay: entering it must not replace the gallery, because a remount would lose the painted
  // canvases (the paint effects key on items/previews that did not change) and the autotile root the effects query.
  const f = fixture({ "Tiles/AUTOTILES_grass.tst": sheet([10, 20, 30]) });
  const denied: TilesetCurationPanelProps["port"] = {
    dispatch: async () => platformError("permission-denied", "Another editor holds the active curation lease."),
  };
  const root = document.createElement("div");
  document.body.append(root);
  const session = createBrowserSession({ selection: null, path: "Tiles/AUTOTILES_grass.tst", scrollTop: 0, autotileMarks: [] });
  await act(() => render(createElement(TilesetBrowser, {
    context: { session, fs: f.services.fs, layout: { projectFolder: "" }, curationPort: denied },
  }), root));
  const idle = { root, settled: async () => {} };
  try {
    await flush(idle);
    const gallery = (): HTMLElement | null => root.querySelector<HTMLElement>(".tkr-tileset-browser-gallery");
    const preview = root.querySelector<HTMLCanvasElement>("canvas[data-preview-reference]");
    const autotile = root.querySelector<HTMLCanvasElement>("canvas[data-autotile-slot]");
    ok(preview !== null && autotile !== null, "the loaded set paints its gallery and autotile previews");
    const previewImage = painted.get(preview!);
    const autotileImage = painted.get(autotile!);
    ok(previewImage !== undefined && autotileImage !== undefined);
    const previewColour = [...previewImage.data.slice(0, 4)];
    const autotileColour = [...autotileImage.data.slice(0, 4)];

    await click(idle, "Curate tilesets");
    ok(gallery() !== null, "the gallery stays mounted while the curator is open");
    const dialog = root.querySelector<HTMLDialogElement>('dialog[aria-label="Curate tilesets"]');
    ok(dialog?.open, "the curator opens as a modal over the browser");
    ok(dialog?.querySelector('section[aria-label="Curate tilesets"]') !== null, "the curator panel rendered");

    await act(() => { dialog!.dispatchEvent(new Event("cancel", { cancelable: true })); });
    await flush(idle);
    equal(dialog!.open, false, "cancel returns to the browser");
    ok(gallery() !== null, "the gallery is still present after returning");
    equal(root.querySelector("canvas[data-preview-reference]") === preview, true, "returning must not rebuild the gallery preview");
    equal(root.querySelector("canvas[data-autotile-slot]") === autotile, true, "returning must keep the autotile root's canvas");
    ok(preview!.isConnected && autotile!.isConnected, "the retained canvases stay connected to the document");
    deepEqual([...painted.get(preview!)!.data.slice(0, 4)], previewColour, "the preview keeps its painted pixels");
    deepEqual([...painted.get(autotile!)!.data.slice(0, 4)], autotileColour, "the autotile canvas is still painted from its root");
  } finally {
    render(null, root);
    root.remove();
  }
});
