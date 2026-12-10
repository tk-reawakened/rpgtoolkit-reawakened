import { after, before, test } from "node:test";
import { equal, ok } from "node:assert/strict";
import { readFileSync } from "node:fs";
import { GlobalRegistrator } from "@happy-dom/global-registrator";
import { decodeGif } from "@tk-reawakened/core";
import type { act as Act } from "preact/test-utils";
import type { ViewHandle } from "../src/mount.ts";
import type { mountImageAssetView as MountImageAssetView } from "../src/mount.ts";
import type { commandScopeRegistry as CommandScopeRegistry } from "../src/command-scope.tsx";

let act: typeof Act;
let mount: typeof MountImageAssetView;
let scopeRegistry: typeof CommandScopeRegistry;

before(async () => {
  // The DOM must exist before the modules that render into it load, so these imports cannot be static (test boundary).
  GlobalRegistrator.register();
  ({ act } = await import("preact/test-utils"));
  ({ mountImageAssetView: mount } = await import("../dist/mount.js"));
  ({ commandScopeRegistry: scopeRegistry } = await import("../dist/command-scope.js"));
});
after(() => GlobalRegistrator.unregister());

const fixture = (path: string): Uint8Array => new Uint8Array(readFileSync(new URL(`../../core/test/fixtures/authored/${path}`, import.meta.url)));

/** A 2 × 2 straight-RGBA PNG: red, green / blue, transparent. */
const PNG = Uint8Array.from(atob("iVBORw0KGgoAAAANSUhEUgAAAAIAAAACCAYAAABytg0kAAAAE0lEQVR42mP4z8DwHwyBNIhgAAA/0gX7f+ZqKwAAAABJRU5ErkJggg=="), (char) => char.charCodeAt(0));

function show(bytes: Uint8Array, path = "Bitmap/sample.png"): { readonly root: HTMLElement; readonly view: ViewHandle } {
  const root = document.createElement("div");
  document.body.append(root);
  let view: ViewHandle | null = null;
  act(() => { view = mount(root, { path, bytes }); });
  ok(view !== null);
  return { root, view };
}

const button = (root: HTMLElement, command: string): HTMLButtonElement => {
  const control = root.querySelector<HTMLButtonElement>(`button[data-command="${command}"]`);
  ok(control, `button for ${command}`);
  return control;
};

test("a PNG shows its dimensions, format and bytes, and registers the viewer commands", () => {
  const { root, view } = show(PNG);
  try {
    equal(root.querySelector(".tkr-image-asset-info")?.textContent?.startsWith("2 × 2 px · PNG · 76 bytes"), true);
    equal(root.querySelector<HTMLCanvasElement>(".tkr-image-asset-canvas")?.width, 2);
    equal(root.querySelector<HTMLCanvasElement>(".tkr-image-asset-canvas")?.height, 2);
    const section = root.querySelector<HTMLElement>(".tkr-image-asset");
    ok(section !== null);
    const registry = scopeRegistry(section);
    ok(registry !== undefined);
    equal(registry.getCommand("image.zoomIn")?.category, "View");
    for (const id of ["image.zoomIn", "image.zoomOut", "image.zoomReset", "image.toggleAnimation", "image.toggleColourKey"]) {
      ok(registry.getCommand(id), id);
    }
  } finally { act(() => view.dispose()); root.remove(); }
});

test("Zoom In and Actual Size change the drawn size, not the file", () => {
  const source = PNG.slice();
  const { root, view } = show(PNG);
  try {
    act(() => button(root, "image.zoomIn").click());
    equal(root.querySelector<HTMLCanvasElement>(".tkr-image-asset-canvas")?.width, 4);
    equal(root.querySelector<HTMLCanvasElement>(".tkr-image-asset-canvas")?.height, 4);
    act(() => button(root, "image.zoomReset").click());
    equal(root.querySelector<HTMLCanvasElement>(".tkr-image-asset-canvas")?.width, 2);
    equal(root.querySelector(".tkr-image-asset-info")?.textContent?.includes("76 bytes"), true);
    equal(Buffer.compare(Buffer.from(source), Buffer.from(PNG)), 0);
  } finally { act(() => view.dispose()); root.remove(); }
});

test("the colour key is a view toggle and the colour field is not saved anywhere", () => {
  const source = PNG.slice();
  const { root, view } = show(PNG);
  try {
    const input = root.querySelector<HTMLInputElement>('input[type="color"]');
    ok(input !== null);
    act(() => { input.value = "#00ff00"; input.dispatchEvent(new Event("input", { bubbles: true })); });
    equal(root.querySelector<HTMLButtonElement>('[data-command="image.toggleColourKey"]')?.textContent, "Show colour key");
    act(() => button(root, "image.toggleColourKey").click());
    equal(root.querySelector<HTMLButtonElement>('[data-command="image.toggleColourKey"]')?.textContent, "Hide colour key");
    equal(Buffer.compare(Buffer.from(source), Buffer.from(PNG)), 0, "the decoded file bytes must not change");
  } finally { act(() => view.dispose()); root.remove(); }
});

test("an animated GIF offers its page count and the play/pause command", () => {
  const bytes = fixture("gif-anim89a.gif");
  const gif = decodeGif(bytes, "Bitmap/anim.gif");
  ok(gif.ok);
  const { root, view } = show(bytes, "Bitmap/anim.gif");
  try {
    equal(root.querySelector(".tkr-image-asset-info")?.textContent?.includes(`page 1 of ${gif.value.frames.length}`), true);
    const control = root.querySelector<HTMLButtonElement>('[data-command="image.toggleAnimation"]');
    equal(control?.textContent, "Pause animation");
    act(() => control?.click());
    equal(root.querySelector<HTMLButtonElement>('[data-command="image.toggleAnimation"]')?.textContent, "Play animation");
  } finally { act(() => view.dispose()); root.remove(); }
});

test("a corrupt file reports its path, byte size and the decoder's reason", () => {
  const bytes = fixture("bmp-rgb24.bmp").slice(0, 20);
  const { root, view } = show(bytes, "Bitmap/broken.bmp");
  try {
    const status = root.querySelector<HTMLElement>('[role="alert"]')?.textContent ?? "";
    equal(status.includes("Bitmap/broken.bmp cannot be shown."), true);
    equal(status.includes(`The file is ${bytes.length} bytes.`), true);
    equal(status.toLowerCase().includes("bitmap"), true);
    equal(root.querySelector(".tkr-image-asset-canvas"), null, "a refused picture draws no canvas");
  } finally { act(() => view.dispose()); root.remove(); }
});

test("a BMP and a JPEG decode through the shared reader", () => {
  const bmp = fixture("bmp-rgb24.bmp");
  for (const [bytes, path, format] of [
    [bmp, "Bitmap/sample.bmp", "BMP"],
    [Uint8Array.from(atob("/9j/4AAQSkZJRgABAQEAYABgAAD/2wBDAAgGBgcGBQgHBwcJCQgKDBQNDAsLDBkSEw8UHRofHh0aHBwgJC4nICIsIxwcKDcpLDAxNDQ0Hyc5PTgyPC4zNDL/wAALCAABAAEBAREA/8QAFAABAAAAAAAAAAAAAAAAAAAACf/EABQQAQAAAAAAAAAAAAAAAAAAAAD/2gAIAQEAAD8AKp//2Q=="), (char) => char.charCodeAt(0)), "Bitmap/sample.jpg", "JPEG"],
  ] as const) {
    const { root, view } = show(bytes, path);
    try {
      equal(root.querySelector(".tkr-image-asset-info")?.textContent?.includes(format), true, path);
      ok(root.querySelector("canvas.tkr-image-asset-canvas") !== null, path);
    } finally { act(() => view.dispose()); root.remove(); }
  }
});

test("every animated page is scheduled at the first page's delay (R-10)", () => {
  const bytes = fixture("gif-anim89a.gif");
  const gif = decodeGif(bytes, "Bitmap/anim.gif");
  ok(gif.ok);
  const expected = Math.max(1000 / 60, Math.round((gif.value.frames[0]?.delay ?? 0) * 1000));
  const original = globalThis.setTimeout;
  const scheduled: { readonly cb: () => void; readonly ms: number }[] = [];
  (globalThis as unknown as { setTimeout: (cb: () => void, ms?: number) => unknown }).setTimeout = (cb, ms) => {
    scheduled.push({ cb, ms: ms ?? 0 });
    return 1;
  };
  try {
    const { root, view } = show(bytes, "Bitmap/anim.gif");
    try {
      if (scheduled.length === 0) act(() => button(root, "image.toggleAnimation").click());
      ok(scheduled.length >= 1, "the first page is scheduled");
      equal(scheduled[0]!.ms, expected);
      act(() => scheduled[0]!.cb());
      ok(scheduled.length >= 2, "the second page is scheduled");
      equal(scheduled.at(-1)!.ms, expected);
      act(() => scheduled.at(-1)!.cb());
      ok(scheduled.length >= 3, "the third page is scheduled");
      equal(scheduled.at(-1)!.ms, expected);
    } finally { act(() => view.dispose()); root.remove(); }
  } finally { globalThis.setTimeout = original; }
});
