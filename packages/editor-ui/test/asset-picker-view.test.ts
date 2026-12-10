import { after, before, test } from "node:test";
import { equal, ok } from "node:assert/strict";
import { GlobalRegistrator } from "@happy-dom/global-registrator";
import { platformError, platformOk, type PlatformResult } from "@tk-reawakened/platform-services";
import type { AssetPicker, AssetPickerSnapshot, PickOutcome } from "@tk-reawakened/editor-model";
import type { act as Act } from "preact/test-utils";
import type { mountAssetPicker as MountAssetPicker } from "../src/mount.ts";
import type { ViewHandle } from "../src/mount.ts";

let act: typeof Act;
let mount: typeof MountAssetPicker;

before(async () => {
  // The DOM must exist before the modules that render into it load, so these imports cannot be static (test boundary).
  GlobalRegistrator.register();
  ({ act } = await import("preact/test-utils"));
  ({ mountAssetPicker: mount } = await import("../dist/mount.js"));
});
after(() => GlobalRegistrator.unregister());

const PNG = Uint8Array.from(atob("iVBORw0KGgoAAAANSUhEUgAAAAIAAAACCAYAAABytg0kAAAAE0lEQVR42mP4z8DwHwyBNIhgAAA/0gX7f+ZqKwAAAABJRU5ErkJggg=="), (char) => char.charCodeAt(0));

function pickerOf(readFile: ((path: string) => Promise<PlatformResult<Uint8Array>>) | null): AssetPicker & { select(reference: string | null): void } {
  const listeners = new Set<() => void>();
  let snapshot: AssetPickerSnapshot = {
    folder: "Bitmap",
    candidates: [
      { reference: "sample.png", path: "Bitmap/sample.png", name: "sample.png" },
      { reference: "readme.txt", path: "Bitmap/readme.txt", name: "readme.txt" },
    ],
    failures: [],
    selected: null,
    phase: "browsing",
    message: null,
    outsideUnavailable: null,
  };
  const publish = (next: Partial<AssetPickerSnapshot>): void => {
    snapshot = { ...snapshot, ...next };
    for (const listener of [...listeners]) listener();
  };
  return {
    getSnapshot: () => snapshot,
    subscribe(listener) {
      listeners.add(listener);
      return () => void listeners.delete(listener);
    },
    refresh: async () => {},
    select(reference) { publish({ selected: reference }); },
    confirm: async (): Promise<PickOutcome> => ({ chosen: false }),
    pickOutside: async (): Promise<PickOutcome> => ({ chosen: false }),
    cancel: (): PickOutcome => ({ chosen: false }),
    readFile: (path) => readFile === null
      ? Promise.resolve(platformError("unavailable", "This host cannot read project files for a thumbnail."))
      : readFile(path),
  };
}

async function setup(readFile: ((path: string) => Promise<PlatformResult<Uint8Array>>) | null) {
  const root = document.createElement("div");
  document.body.append(root);
  const picker = pickerOf(readFile);
  const holder: { view: ViewHandle | null } = { view: null };
  await act(async () => { holder.view = mount(root, { picker, title: "Picture", onDone: () => {} }); });
  const view = holder.view;
  ok(view !== null);
  return { root, picker, view };
}

/** Selecting publishes a snapshot; the preview then waits for the host's read, which is a promise after that render. */
async function choose(picker: AssetPicker & { select(reference: string | null): void }, reference: string): Promise<void> {
  await act(async () => {
    picker.select(reference);
    await new Promise((resolve) => setTimeout(resolve, 0));
  });
}

test("selecting an image shows a thumbnail drawn from its own bytes", async () => {
  const { root, picker, view } = await setup(async (path) => path.endsWith(".png") ? platformOk(PNG) : platformError("not-found", "no image"));
  try {
    await choose(picker, "sample.png");
    const thumbnail = root.querySelector<HTMLCanvasElement>(".tkr-picker-thumbnail");
    ok(thumbnail !== null, "thumbnail canvas");
    equal(thumbnail.width, 2);
    equal(thumbnail.height, 2);
    equal(thumbnail.getAttribute("aria-label"), "Thumbnail of sample.png");
  } finally { await act(async () => view.dispose()); root.remove(); }
});

test("a non-image candidate shows no thumbnail", async () => {
  const { root, picker, view } = await setup(async () => platformOk(PNG));
  try {
    await choose(picker, "readme.txt");
    equal(root.querySelector(".tkr-picker-thumbnail"), null);
  } finally { await act(async () => view.dispose()); root.remove(); }
});

test("a refused read says why the preview is unavailable", async () => {
  const { root, picker, view } = await setup(async () => platformError("io-error", "the file handle was revoked"));
  try {
    await choose(picker, "sample.png");
    equal(root.querySelector(".tkr-picker-thumbnail"), null);
    equal(root.querySelector('[role="note"]')?.textContent?.includes("the file handle was revoked"), true);
  } finally { await act(async () => view.dispose()); root.remove(); }
});

test("a host with no reader reports the preview unavailable instead of inventing one", async () => {
  const { root, picker, view } = await setup(null);
  try {
    await choose(picker, "sample.png");
    equal(root.querySelector(".tkr-picker-thumbnail"), null);
    equal(root.querySelector('[role="note"]')?.textContent?.includes("cannot read project files"), true);
  } finally { await act(async () => view.dispose()); root.remove(); }
});
