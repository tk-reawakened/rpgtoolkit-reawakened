import { after, afterEach, before, test } from "node:test";
import { deepEqual, equal, ok } from "node:assert/strict";
import { GlobalRegistrator } from "@happy-dom/global-registrator";
import { platformError, platformOk } from "@tk-reawakened/platform-services";
import type { TileDestinationBatchItem, TileDestinationRequest, TileDestinationReview, TileDestinationService } from "@tk-reawakened/editor-model";
import type * as PreactModule from "preact";
import type * as PreactTestUtilsModule from "preact/test-utils";
import type * as BatchInspectorModule from "../dist/tileset-art-batch-destination-inspector.js";

let TilesetArtBatchDestinationInspector: typeof BatchInspectorModule.TilesetArtBatchDestinationInspector;
let act: typeof PreactTestUtilsModule.act;
let createElement: typeof PreactModule.createElement;
let render: typeof PreactModule.render;

before(async () => {
  GlobalRegistrator.register();
  ({ act } = await import("preact/test-utils"));
  ({ createElement, render } = await import("preact"));
  ({ TilesetArtBatchDestinationInspector } = await import("../dist/tileset-art-batch-destination-inspector.js"));
});

const mounted: HTMLElement[] = [];
afterEach(async () => {
  for (const root of mounted.splice(0)) {
    await act(() => { render(null, root); });
    root.remove();
  }
});
after(() => GlobalRegistrator.unregister());

const square = (slot: number): TileDestinationBatchItem => ({ width: 16, height: 16, slot, rgba: new Array<number>(16 * 16 * 4).fill(slot) });
const ITEMS: readonly TileDestinationBatchItem[] = [square(1), square(2), square(3)];
const REVIEW: TileDestinationReview = { reviewId: "r1", path: "Tiles/a.tst", revision: "rev-9", tileCount: 5 };

interface Harness {
  readonly root: HTMLElement;
  readonly requests: TileDestinationRequest[];
  readonly saved: [string, number, number][];
  readonly cancels: number[];
  readonly backs: number[];
}

async function mount(options: { items?: readonly TileDestinationBatchItem[]; save?: "ok" | "refuse" | "no-change" } = {}): Promise<Harness> {
  const requests: TileDestinationRequest[] = [];
  const saved: [string, number, number][] = [];
  const cancels: number[] = [];
  const backs: number[] = [];
  const service: TileDestinationService = (request) => {
    requests.push(request);
    if (request.action === "save-batch" && options.save === "refuse") return Promise.resolve(platformError("io-error", "Tileset changed on disk."));
    if (request.action === "save-batch" && options.save === "no-change") return Promise.resolve(platformError("invalid-request", "No changes needed; the destination already contains these tiles."));
    return Promise.resolve(platformOk(REVIEW));
  };
  const root = document.createElement("div");
  document.body.append(root);
  mounted.push(root);
  const items = options.items ?? ITEMS;
  await act(() => {
    render(createElement(TilesetArtBatchDestinationInspector, {
      id: "t", service, items, sourceRevision: 4, stale: false, busy: false,
      onPendingChange: () => {}, onSaved: (path: string, slot: number, count: number) => { saved.push([path, slot, count]); },
      onBack: () => { backs.push(1); }, onCancel: () => { cancels.push(1); },
    }), root);
  });
  return { root, requests, saved, cancels, backs };
}

async function type(input: HTMLInputElement, value: string): Promise<void> {
  await act(() => {
    input.value = value;
    input.dispatchEvent(new Event("input", { bubbles: true }));
  });
}
const button = (root: HTMLElement, text: string): HTMLButtonElement => {
  const found = [...root.querySelectorAll("button")].find((candidate) => candidate.textContent?.includes(text));
  if (found === undefined) throw new Error(`No button ${text}`);
  return found as HTMLButtonElement;
};
const click = async (target: HTMLElement): Promise<void> => {
  await act(async () => { target.click(); await new Promise<void>((resolve) => setImmediate(resolve)); });
};

test("review requires a valid .tst filename and explicitly selected start slot", async () => {
  const { root, requests } = await mount();
  const name = root.querySelector<HTMLInputElement>("#t-file")!;
  const slot = root.querySelector<HTMLInputElement>("#t-slot")!;
  equal(button(root, "Review destination").disabled, true);
  await type(name, "a.iso");
  await type(slot, "1");
  equal(button(root, "Review destination").disabled, true);
  await type(name, "folder/a.tst");
  equal(button(root, "Review destination").disabled, true);
  await type(name, "a.tst");
  await type(slot, "");
  equal(button(root, "Review destination").disabled, true);
  await type(slot, "1");
  equal(button(root, "Review destination").disabled, false);
  equal(requests.length, 0);
});

test("an ISO batch only accepts .iso filenames and a selected start slot", async () => {
  const cell: TileDestinationBatchItem = { width: 64, height: 32, slot: 1, rgba: new Array<number>(64 * 32 * 4).fill(0) };
  const { root } = await mount({ items: [cell] });
  const name = root.querySelector<HTMLInputElement>("#t-file")!;
  await type(root.querySelector<HTMLInputElement>("#t-slot")!, "1");
  await type(name, "a.tst");
  equal(button(root, "Review destination").disabled, true);
  await type(name, "a.iso");
  equal(button(root, "Review destination").disabled, false);
});

test("review and save bind the chosen consecutive slots", async () => {
  const { root, requests, saved } = await mount();
  await type(root.querySelector<HTMLInputElement>("#t-file")!, "a.tst");
  await type(root.querySelector<HTMLInputElement>("#t-slot")!, "4");
  await click(button(root, "Review destination"));
  const first = requests[0]!;
  equal(first.action, "review-batch");
  ok(first.action === "review-batch" && first.fileName === "a.tst" && first.sourceRevision === 4);
  if (first.action !== "review-batch") return;
  deepEqual(first.items.map((item) => item.slot), [4, 5, 6]);
  deepEqual(first.items.map((item) => item.rgba), ITEMS.map((item) => item.rgba));
  const status = root.textContent ?? "";
  ok(status.includes("Tiles/a.tst") && status.includes("5 tiles") && status.includes("rev-9"));
  equal(root.querySelector<HTMLInputElement>("#t-slot")!.value, "4");
  await click(button(root, "Copy Tiles to Tileset"));
  const second = requests[1]!;
  ok(second.action === "save-batch");
  if (second.action !== "save-batch") return;
  equal(second.review, REVIEW);
  equal(second.sourceRevision, 4);
  deepEqual(second.items.map((item) => item.slot), [4, 5, 6]);
  deepEqual(second.items.map((item) => item.rgba), ITEMS.map((item) => item.rgba));
  deepEqual(saved, [["Tiles/a.tst", 4, 3]]);
  ok((root.textContent ?? "").includes("Saved 3 tiles"));
});

test("over-capacity batches are blocked before any review request", async () => {
  const { root, requests } = await mount();
  await type(root.querySelector<HTMLInputElement>("#t-file")!, "a.tst");
  await type(root.querySelector<HTMLInputElement>("#t-slot")!, "32767");
  equal(button(root, "Review destination").disabled, true);
  equal(requests.length, 0);
});

test("changing a reviewed start slot invalidates the review and requires a fresh review", async () => {
  const { root, requests } = await mount();
  await type(root.querySelector<HTMLInputElement>("#t-file")!, "a.tst");
  await type(root.querySelector<HTMLInputElement>("#t-slot")!, "4");
  await click(button(root, "Review destination"));
  await type(root.querySelector<HTMLInputElement>("#t-slot")!, "5");
  equal(root.querySelector("#t-save"), null);
  await click(button(root, "Review destination"));
  const request = requests[1]!;
  ok(request.action === "review-batch");
  if (request.action === "review-batch") deepEqual(request.items.map((item) => item.slot), [5, 6, 7]);
});

test("a refused save preserves the chosen slot and returns to the extraction draft", async () => {
  const { root, saved, backs } = await mount({ save: "refuse" });
  await type(root.querySelector<HTMLInputElement>("#t-file")!, "a.tst");
  await type(root.querySelector<HTMLInputElement>("#t-slot")!, "4");
  await click(button(root, "Review destination"));
  await click(button(root, "Copy Tiles to Tileset"));
  equal(saved.length, 0);
  ok((root.textContent ?? "").includes("Tileset changed on disk."));
  equal(root.querySelector<HTMLInputElement>("#t-slot")!.value, "4");
  equal(button(root, "Back to extraction").disabled, false);
  await click(button(root, "Back to extraction"));
  equal(backs.length, 1);
});

test("no-change outcome is reported without a successful-save receipt", async () => {
  const { root, saved } = await mount({ save: "no-change" });
  await type(root.querySelector<HTMLInputElement>("#t-file")!, "a.tst");
  await type(root.querySelector<HTMLInputElement>("#t-slot")!, "1");
  await click(button(root, "Review destination"));
  await click(button(root, "Copy Tiles to Tileset"));
  equal(saved.length, 0);
  ok((root.textContent ?? "").includes("No changes needed;"));
  ok(!(root.textContent ?? "").includes("Saved 3 tiles"));
});

test("cancel closes without a service call", async () => {
  const { root, requests, cancels } = await mount();
  await type(root.querySelector<HTMLInputElement>("#t-file")!, "a.tst");
  await click(button(root, "Cancel"));
  equal(cancels.length, 1);
  equal(requests.length, 0);
});

test("editing a filename after review discards the review but preserves the start slot", async () => {
  const { root, requests } = await mount();
  const name = root.querySelector<HTMLInputElement>("#t-file")!;
  await type(name, "a.tst");
  await type(root.querySelector<HTMLInputElement>("#t-slot")!, "2");
  await click(button(root, "Review destination"));
  await type(name, "b.tst");
  equal(root.querySelector("#t-save"), null);
  equal(root.querySelector<HTMLInputElement>("#t-slot")!.value, "2");
  equal(requests.length, 1);
});
