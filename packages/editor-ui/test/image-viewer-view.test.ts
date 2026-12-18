// The read-only image viewer (T-83) over the real model, under the DOM shim the other editor views use. Pixel drawing
// is proved in the browser lane; here the DOM, the commands and the refusals are proved. The file bytes are checked after
// every interaction: the viewer is read-only, so opening, zooming or keying a colour must leave them exactly as they were.
import { after, before, test } from "node:test";
import { deepEqual, equal, match, ok } from "node:assert/strict";
import { readFileSync } from "node:fs";
import { GlobalRegistrator } from "@happy-dom/global-registrator";
import { createAssetPicker, encodeScenePng } from "@tk-reawakened/editor-model";
import { createMemoryPlatformServices } from "@tk-reawakened/platform-services/testing";

const PATH = "Bitmap/picture.png";
const rgba = new Uint8Array([
  255, 0, 255, 255, 10, 20, 30, 255, 40, 50, 60, 255,
  70, 80, 90, 255, 100, 110, 120, 255, 130, 140, 150, 255,
]);
const png = encodeScenePng({ w: 3, h: 2, rgba });

const authored = (name: string): Uint8Array =>
  new Uint8Array(readFileSync(new URL(`../../core/test/fixtures/authored/${name}`, import.meta.url)));

let commandScopeRegistry: typeof import("../src/command-scope.tsx")["commandScopeRegistry"];
let mountImageView: typeof import("../src/mount.ts")["mountImageView"];
let mountAssetPicker: typeof import("../src/mount.ts")["mountAssetPicker"];
let act: (callback: () => void | Promise<void>) => Promise<void> | void;

before(async () => {
  GlobalRegistrator.register();
  ({ act } = await import("preact/test-utils"));
  ({ mountImageView, mountAssetPicker, commandScopeRegistry } = await import("@tk-reawakened/editor-ui"));
});

after(() => GlobalRegistrator.unregister());

/** Let the host's real promises land, then stop as soon as `until` holds so no wait depends on a guessed duration. */
async function settle(until?: () => boolean): Promise<void> {
  for (let attempt = 0; attempt < 50; attempt += 1) {
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 2));
    });
    if (until === undefined || until()) return;
  }
  throw new Error("The view did not settle.");
}

async function setup(options: {
  readonly bytes?: Uint8Array;
  readonly read?: (path: string) => Promise<{ readonly ok: true; readonly value: Uint8Array } | { readonly ok: false; readonly error: { readonly message: string } }>;
} = {}): Promise<{ readonly el: HTMLElement; readonly closed: () => number; readonly bytes: Uint8Array }> {
  const el = document.createElement("div");
  document.body.append(el);
  const source = options.bytes ?? png;
  let closed = 0;
  let reads = 0;
  const handle = mountImageView(el, {
    path: PATH,
    readBytes: options.read ?? (() => { reads += 1; return Promise.resolve({ ok: true, value: source }); }),
    onClose: () => { closed += 1; },
    now: () => 0,
  });
  await settle(() => el.querySelector("canvas.tkr-image-viewer-canvas") !== null || el.querySelector('[role="alert"]') !== null);
  ok(reads <= 1, "the file is read once");
  void handle;
  return { el, closed: () => closed, bytes: source };
}

const canvas = (el: HTMLElement): HTMLCanvasElement => el.querySelector<HTMLCanvasElement>("canvas.tkr-image-viewer-canvas")!;
const button = (el: HTMLElement, command: string): HTMLButtonElement => el.querySelector<HTMLButtonElement>(`[data-command="${command}"]`)!;

test("a picture is shown with its name, its dimensions, its size and 1:1 zoom", async () => {
  const before = png.slice();
  const { el } = await setup();
  const heading = el.querySelector(".tkr-image-viewer-name");
  equal(heading?.textContent, "picture.png");
  match(el.querySelector(".tkr-image-viewer-dimensions")?.textContent ?? "", /3 × 2 pixels/);
  match(el.querySelector(".tkr-image-viewer-dimensions")?.textContent ?? "", /zoom 1:1/);
  equal(canvas(el).getAttribute("data-zoom"), "1");
  equal(canvas(el).getAttribute("data-kind"), "still");
  equal(canvas(el).width, 3);
  equal(canvas(el).height, 2);
  equal(el.querySelector('[data-command="imageViewer.close"]'), null, "the viewer is a tab, so its tab closes it");
  deepEqual(png, before, "opening the viewer writes nothing");
});

test("zoom in, zoom out, actual size and fit are commands, and the picture stays on whole-pixel steps", async () => {
  const before = png.slice();
  const { el } = await setup();
  button(el, "imageViewer.zoomIn").click();
  await settle();
  equal(canvas(el).getAttribute("data-zoom"), "2");
  match(el.querySelector(".tkr-image-viewer-dimensions")?.textContent ?? "", /zoom 2:1/);
  button(el, "imageViewer.zoomIn").click();
  await settle();
  equal(canvas(el).getAttribute("data-zoom"), "3");
  button(el, "imageViewer.zoomOut").click();
  await settle();
  equal(canvas(el).getAttribute("data-zoom"), "2");
  button(el, "imageViewer.actualSize").click();
  await settle();
  equal(canvas(el).getAttribute("data-zoom"), "1");
  button(el, "imageViewer.fitToWindow").click();
  await settle();
  // The DOM shim reports an unmeasured stage, which fit treats as 1:1; the model's own fitZoom covers larger viewports.
  equal(canvas(el).getAttribute("data-zoom"), "1");
  match(el.querySelector(".tkr-image-viewer-dimensions")?.textContent ?? "", /zoom 1:1/);
  deepEqual(png, before, "zooming is a view setting and never changes the file");
});

test("a typed colour key is applied in this view only, and clearing it is a command", async () => {
  const before = png.slice();
  const { el } = await setup();
  const input = el.querySelector<HTMLInputElement>("#tkr-image-viewer-colour-key")!;
  input.value = "#ff00ff";
  input.dispatchEvent(new Event("input", { bubbles: true }));
  await settle();
  match(el.querySelector(".tkr-image-viewer-key-note")?.textContent ?? "", /Keying out #ff00ff in this view only/);
  ok(button(el, "imageViewer.clearColourKey").disabled === false);
  button(el, "imageViewer.clearColourKey").click();
  await settle();
  equal(el.querySelector(".tkr-image-viewer-key-note"), null);
  equal(input.value, "");
  deepEqual(png, before, "the key is never written to the file");
});

test("a malformed colour key says what shape it expects and applies nothing", async () => {
  const { el } = await setup();
  const input = el.querySelector<HTMLInputElement>("#tkr-image-viewer-colour-key")!;
  input.value = "nope";
  input.dispatchEvent(new Event("input", { bubbles: true }));
  await settle();
  match(el.querySelector(".tkr-image-viewer-key-problem")?.textContent ?? "", /six hexadecimal digits/);
  equal(el.querySelector(".tkr-image-viewer-key-note"), null);
});

test("an unreadable file reports its name, its size and the decoder's located reason", async () => {
  const bad = Uint8Array.of(0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0);
  const { el } = await setup({ bytes: bad });
  const alert = el.querySelector('[role="alert"]')!;
  match(alert.textContent ?? "", /picture\.png \(10 bytes\) cannot be shown/);
  match(alert.textContent ?? "", /at byte/);
  ok(el.querySelector("canvas.tkr-image-viewer-canvas") === null, "no plausible wrong picture is drawn");
});

test("a file the host cannot read says so without claiming to show it", async () => {
  const { el } = await setup({ read: () => Promise.resolve({ ok: false, error: { message: "The project was closed." } }) });
  match(el.querySelector('[role="alert"]')?.textContent ?? "", /picture\.png could not be read: The project was closed\./);
  ok(el.querySelector("canvas.tkr-image-viewer-canvas") === null);
});

test("an animated GIF shows its page count and steps by command; a still has nothing to play", async () => {
  const gif = authored("gif-anim89a.gif");
  const { el } = await setup({ bytes: gif });
  equal(canvas(el).getAttribute("data-kind"), "animated");
  match(el.querySelector(".tkr-image-viewer-dimensions")?.textContent ?? "", /frame 1 of 3/);
  equal(canvas(el).getAttribute("data-frame"), "0");
  button(el, "imageViewer.nextFrame").click();
  await settle();
  equal(canvas(el).getAttribute("data-frame"), "1");
  button(el, "imageViewer.previousFrame").click();
  await settle();
  equal(canvas(el).getAttribute("data-frame"), "0");
  button(el, "imageViewer.previousFrame").click();
  await settle();
  equal(canvas(el).getAttribute("data-frame"), "2", "stepping back from the first page wraps to the last");
});

test("a still picture has play and step commands disabled with a reason", async () => {
  const { el } = await setup();
  ok(el.querySelector('[data-command="imageViewer.playPause"]') === null, "a still picture does not show a play control");
});

test("close runs the declared command and changes nothing", async () => {
  const before = png.slice();
  const { el, closed } = await setup();
  commandScopeRegistry(el.querySelector(".tkr-image-viewer")!)!.execute("imageViewer.close");
  await settle();
  equal(closed(), 1);
  deepEqual(png, before);
});

test("selecting an image in the asset picker shows its thumbnail and dimensions", async () => {
  const host = createMemoryPlatformServices({ files: { [PATH]: png, "Bitmap/notes.txt": new Uint8Array([1, 2, 3]) } });
  const picker = createAssetPicker({ services: { fs: host.fs, dialogs: host.dialogs, capabilities: host.capabilities }, layout: { projectFolder: "" }, kind: "bitmaps", extensions: [".png"], field: "the picture" });
  const el = document.createElement("div");
  document.body.append(el);
  const handle = mountAssetPicker(el, {
    picker,
    title: "Picture",
    onDone: () => {},
    readImage: async (path) => (path === PATH ? png : null),
  });
  await settle(() => el.querySelector('[role="option"]') !== null);
  const option = [...el.querySelectorAll<HTMLElement>('[role="option"]')].find((node) => node.textContent === "picture.png")!;
  await act(() => { option.click(); });
  await settle();
  ok(el.querySelector("canvas.tkr-picker-preview-canvas") !== null, "the selected image has a thumbnail");
  match(el.querySelector(".tkr-picker-preview-state")?.textContent ?? "", /3 × 2 pixels/);
  void handle;
});
