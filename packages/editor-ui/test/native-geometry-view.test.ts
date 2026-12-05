import { after, afterEach, before, beforeEach, test } from "node:test";
import { deepEqual, equal, ok } from "node:assert/strict";
import { GlobalRegistrator } from "@happy-dom/global-registrator";
import { createHash } from "node:crypto";
import { deflateSync } from "node:zlib";
import { setImmediate as nextTurn } from "node:timers/promises";
import { createDocumentIdentity, openNativeGeometryDocument, type NativeGeometryKind } from "@tk-reawakened/editor-model";
import { createMemoryPlatformServices } from "@tk-reawakened/platform-services/testing";
import type { PlatformServices, ReadSignal } from "@tk-reawakened/platform-services";
import type { mount as mountEditor } from "../src/index.ts";
import { createBrowserSession } from "../dist/brush.js";

let mount: typeof mountEditor;
let act: (callback: () => void | Promise<void>) => void | Promise<void>;
before(async () => {
  // The UI reads browser globals at module initialization, so register the DOM before loading it.
  GlobalRegistrator.register();
  ({ act } = await import("preact/test-utils"));
  ({ mount } = await import("@tk-reawakened/editor-ui"));
});
after(() => GlobalRegistrator.unregister());
let recording: ReturnType<typeof recordCanvasPictures>;
beforeEach(() => { recording = recordCanvasPictures(); });
afterEach(() => recording.restore());

const TILE_PATH = "Tiles/fence.tkrtle";
const PACK_PATH = "Packs/props.tkrpack";
const TILE = `contract: tile
version: 1.0.0-pre.1
# A village fence.
name: Fence # display name
projection: 2d
role: decorative
visual:
  transparent: {mode: alpha}
  sample: {file: art/fence.png, rect: [0, 0, 32, 32]} # sample
pluginData:
  com.example.glow:
    version: 1.0.0
    data: {bloom: 0.4} # opaque
`;
const MANAGED_TILE = TILE.replace(
  "sample: {file: art/fence.png, rect: [0, 0, 32, 32]}",
  "sample: {source: Art/first.tkrart, frame: still, region: crop}",
);
const MANAGED_CELS_TILE = TILE.replace(
  "sample: {file: art/fence.png, rect: [0, 0, 32, 32]}",
  "cels:\n    - {id: first, sample: {source: Art/first.tkrart, frame: still, region: crop}}\n    - {id: second, sample: {source: Art/second.tkrart, frame: still, region: crop}}\n  timeline: {frames: [{cel: second, ms: 100}, {cel: first, ms: 100}]}",
);
function checksum(bytes: Uint8Array): number {
  let value = 0xffffffff;
  for (const byte of bytes) {
    value ^= byte;
    for (let bit = 0; bit < 8; bit += 1) value = (value & 1) === 1 ? (value >>> 1) ^ 0xedb88320 : value >>> 1;
  }
  return (value ^ 0xffffffff) >>> 0;
}
function pngChunk(type: string, data: Uint8Array): Uint8Array {
  const result = new Uint8Array(12 + data.length);
  const view = new DataView(result.buffer);
  view.setUint32(0, data.length, false);
  for (let index = 0; index < 4; index += 1) result[4 + index] = type.charCodeAt(index);
  result.set(data, 8);
  view.setUint32(8 + data.length, checksum(result.subarray(4, 8 + data.length)), false);
  return result;
}
function fixturePng(width: number, height: number, pixel: (x: number, y: number) => readonly number[]): Uint8Array {
  const header = new Uint8Array(13);
  new DataView(header.buffer).setUint32(0, width, false);
  new DataView(header.buffer).setUint32(4, height, false);
  header[8] = 8;
  header[9] = 6;
  const stride = width * 4 + 1;
  const scanlines = new Uint8Array(height * stride);
  for (let y = 0; y < height; y += 1) for (let x = 0; x < width; x += 1) scanlines.set(pixel(x, y), y * stride + 1 + x * 4);
  const chunks = [pngChunk("IHDR", header), pngChunk("IDAT", new Uint8Array(deflateSync(scanlines))), pngChunk("IEND", new Uint8Array())];
  const bytes = new Uint8Array(8 + chunks.reduce((sum, chunk) => sum + chunk.length, 0));
  bytes.set([137, 80, 78, 71, 13, 10, 26, 10]);
  let offset = 8;
  for (const chunk of chunks) { bytes.set(chunk, offset); offset += chunk.length; }
  return bytes;
}
const MANAGED_PNG = fixturePng(4, 3, (x, y) => [y * 4 + x + 1, 60, 120, 255]);
const ORDINARY_PNG = fixturePng(64, 32, (x) => [x < 32 ? 10 : 210, 70, 90, 255]);
const MANAGED_PNG_DIGEST = createHash("sha256").update(MANAGED_PNG).digest("hex");
const MANAGED_SOURCE = [
  "contract: artwork-source", "version: 1.0.0-pre.1", "canvas: [4, 3]",
  "layers: [{id: ink, name: Ink, visible: true, opacity: 255}]",
  "regions: [{id: crop, name: Crop}]", "frames:",
  `  - {id: still, name: Still, durationMs: 100, cels: [{layer: ink, png: .tkr-artwork-pixels/${MANAGED_PNG_DIGEST}.png, offset: [0, 0]}], regions: [{region: crop, rect: [1, 0, 2, 3]}], recipe: null, overrides: []}`,
  "retired: {layers: [], frames: [], regions: []}", "",
].join("\n");
const MANAGED_FILES = {
  "Art/first.tkrart": new TextEncoder().encode(MANAGED_SOURCE),
  [`.tkr-artwork-pixels/${MANAGED_PNG_DIGEST}.png`]: MANAGED_PNG,
};
const PACK = `contract: asset-pack
version: 1.0.0-pre.1
name: Props
projection: 2d
grid:
  tileWidth: 32
  tileHeight: 32
sources:
  - id: atlas
    file: Bitmap/props.png
assets:
  - id: gate
    name: Gate
    kind: prop
    anchor: {x: 16, y: 32, snap: bottom-center}
    visuals:
      - source: atlas
        rect: [0, 0, 32, 32]
  - id: fence
    name: Fence
    kind: prop
    anchor: {x: 16, y: 32, snap: bottom-center}
    visuals:
      - source: atlas
        rect: [32, 0, 32, 32]
`;
const RAIL_LINE = "  - {label: Rail, closed: false, points: [[-4, 20], [36, 20]]}";
const WITH_RAIL = TILE.replace("# sample\n", `# sample\nsolid:\n${RAIL_LINE}\n`);

/** Capture the RGBA submitted to the canvas boundary without inventing a browser renderer. */
function recordCanvasPictures() {
  const originalContext = Object.getOwnPropertyDescriptor(HTMLCanvasElement.prototype, "getContext");
  const originalImageData = Object.getOwnPropertyDescriptor(globalThis, "ImageData");
  ok(originalContext);
  const painted = new WeakMap<HTMLCanvasElement, Uint8ClampedArray>();
  const uploads: Uint8ClampedArray[] = [];
  class CapturedImageData {
    readonly data: Uint8ClampedArray;
    constructor(data: Uint8ClampedArray) { this.data = data; }
  }
  Object.defineProperty(globalThis, "ImageData", { configurable: true, value: CapturedImageData });
  Object.defineProperty(HTMLCanvasElement.prototype, "getContext", {
    configurable: true,
    value(this: HTMLCanvasElement) {
      return {
        imageSmoothingEnabled: false,
        clearRect: () => { painted.delete(this); },
        putImageData: (image: CapturedImageData) => { uploads.push(image.data); painted.set(this, image.data); },
        drawImage: (source: HTMLCanvasElement) => {
          const pixels = painted.get(source);
          if (pixels !== undefined) painted.set(this, pixels);
        },
      };
    },
  });
  return {
    uploads,
    pixels(root: HTMLElement): number[] {
      const canvas = root.querySelector<HTMLCanvasElement>(".tkr-geometry-picture canvas");
      return canvas === null ? [] : Array.from(painted.get(canvas) ?? []);
    },
    restore() {
      Object.defineProperty(HTMLCanvasElement.prototype, "getContext", originalContext);
      if (originalImageData === undefined) Reflect.deleteProperty(globalThis, "ImageData");
      else Object.defineProperty(globalThis, "ImageData", originalImageData);
    },
  };
}

const pictureFrameOf = (root: HTMLElement): Element | null =>
  [...root.querySelectorAll("svg rect")].find((rect) => rect.querySelector("title")?.textContent === "Picture frame") ?? null;

async function open(
  kind: NativeGeometryKind,
  path: string,
  text: string,
  options: {
    readonly bounded?: boolean;
    readonly files?: Readonly<Record<string, Uint8Array>>;
    readonly beforeMount?: (host: PlatformServices) => void;
  } = {},
) {
  const host = createMemoryPlatformServices({ files: { [path]: new TextEncoder().encode(text), ...options.files } });
  options.beforeMount?.(host);
  const opened = await openNativeGeometryDocument(kind, host.fs, createDocumentIdentity("memory-project", path));
  ok(opened.ok);
  const root = document.createElement("div");
  document.body.append(root);
  const services = options.bounded === false ? { ...host, fs: { readProject: host.fs.readProject } } : host;
  const handle = mount(root, { nativeRegionBrushAuthoring: null, document: opened.document, services, browser: { session: createBrowserSession(), fs: host.fs, layout: { projectFolder: "" }, curationPort: null } });
  const text_ = () => new TextDecoder().decode(opened.document.serialize());
  return { doc: opened.document, root, handle, text: text_, host };
}

const buttonOf = (root: HTMLElement, label: string): HTMLButtonElement => {
  const found = [...root.querySelectorAll("button")].find((candidate) => candidate.textContent === label || candidate.getAttribute("aria-label") === label);
  ok(found, `no button named ${label}`);
  return found;
};
const fieldOf = (root: HTMLElement, label: string): HTMLInputElement | HTMLSelectElement => {
  const found = [...root.querySelectorAll("label")].find((candidate) => candidate.textContent?.trim() === label);
  const control = found?.control;
  ok(control instanceof HTMLInputElement || control instanceof HTMLSelectElement, `no field labelled ${label}`);
  return control;
};
const click = (button: HTMLElement) => act(() => button.click());
const type = (input: HTMLInputElement, value: string) => act(() => { input.value = value; input.dispatchEvent(new Event("input", { bubbles: true })); });
const check = (input: HTMLInputElement, checked: boolean) => act(() => { input.checked = checked; input.dispatchEvent(new Event("change", { bubbles: true })); });
const settle = () => act(async () => { await Promise.resolve(); await Promise.resolve(); });
async function settleManagedPreview(root: HTMLElement, signal: AbortSignal): Promise<void> {
  do {
    signal.throwIfAborted();
    // Real WebCrypto completion needs an event-loop turn, not a guessed count of microtasks or a sleep.
    await act(async () => { await nextTurn(); });
  } while (root.querySelector("[data-tkr-managed-preview]")?.textContent?.startsWith("Loading managed artwork"));
}
function deferred() {
  let resolve!: () => void;
  const promise = new Promise<void>((done) => { resolve = done; });
  return { promise, resolve };
}
const drain = () => act(async () => { await nextTurn(); });
const status = (root: HTMLElement): string => root.querySelector("[data-tkr-geometry-status]")?.textContent ?? "";

test("a fence barrier is drawn from labelled fields, applied once, and the author's text stays", async () => {
  const { doc, root, handle, text } = await open("native-tile", TILE_PATH, TILE, { files: { "art/fence.png": ORDINARY_PNG } });
  try {
    ok(root.querySelector("section[data-tkr-geometry]"), "the editor region is present");
    ok(root.querySelector("svg[data-tkr-geometry-canvas]"), "the drawing surface is present");
    await drain();
    deepEqual(recording.pixels(root).slice(0, 4), [10, 70, 90, 255], "the ordinary tile's picture is painted behind its geometry");
    await click(buttonOf(root, "New solid barrier"));
    ok(buttonOf(root, "Apply shape").disabled, "an empty draft cannot be applied");
    await type(fieldOf(root, "Shape label") as HTMLInputElement, "Rail");
    await click(buttonOf(root, "Add point"));
    await click(buttonOf(root, "Add point"));
    await type(fieldOf(root, "Point 1 X") as HTMLInputElement, "-4");
    await type(fieldOf(root, "Point 1 Y") as HTMLInputElement, "20");
    await type(fieldOf(root, "Point 2 X") as HTMLInputElement, "36");
    await type(fieldOf(root, "Point 2 Y") as HTMLInputElement, "20");
    equal(buttonOf(root, "Apply shape").disabled, false);
    equal(text(), TILE, "nothing is written before Apply");
    await click(buttonOf(root, "Apply shape"));
    await settle();
    equal(text(), WITH_RAIL);
    equal(doc.getSnapshot().edits.length, 1);
    equal(root.querySelector("fieldset[aria-label='Shape being drawn']"), null, "the draft closes after Apply");
    ok(root.querySelector("[data-tkr-shape='solid:0']"), "the barrier is listed");
  } finally { handle.dispose(); root.remove(); }
});

test("cancelling a draft writes nothing and leaves the document clean", async () => {
  const { doc, root, handle, text } = await open("native-tile", TILE_PATH, TILE);
  try {
    await click(buttonOf(root, "New walk-behind region"));
    await type(fieldOf(root, "Shape label") as HTMLInputElement, "Roof");
    await click(buttonOf(root, "Add point"));
    await click(buttonOf(root, "Cancel draft"));
    equal(root.querySelector("fieldset[aria-label='Shape being drawn']"), null);
    ok(status(root).includes("Nothing was written"));
    equal(text(), TILE);
    equal(doc.getSnapshot().dirty, false);
    equal(doc.getSnapshot().edits.length, 0);
  } finally { handle.dispose(); root.remove(); }
});

test("a point needs whole numbers and enough company; the reason is shown and Apply waits", async () => {
  const { root, handle } = await open("native-tile", TILE_PATH, TILE);
  try {
    await click(buttonOf(root, "New solid barrier"));
    await type(fieldOf(root, "Shape label") as HTMLInputElement, "Rail");
    await click(buttonOf(root, "Add point"));
    ok(buttonOf(root, "Apply shape").disabled);
    ok(root.querySelector("[data-tkr-geometry-problem]")?.textContent?.includes("at least two points"));
    await click(buttonOf(root, "Add point"));
    await type(fieldOf(root, "Point 2 X") as HTMLInputElement, "1.5");
    ok(root.querySelector("[data-tkr-geometry-problem]")?.textContent?.includes("Point 2 X must be a whole number"));
    await type(fieldOf(root, "Point 2 X") as HTMLInputElement, "-8");
    equal(buttonOf(root, "Apply shape").disabled, false, "negative whole numbers are fine");
    await check(fieldOf(root, "Closed") as HTMLInputElement, true);
    ok(root.querySelector("[data-tkr-geometry-problem]")?.textContent?.includes("at least three points"));
  } finally { handle.dispose(); root.remove(); }
});

test("clicking the drawing adds a whole-pixel point only while a shape is open", async () => {
  const { root, handle } = await open("native-tile", TILE_PATH, TILE);
  try {
    const surface = root.querySelector("svg[data-tkr-geometry-canvas]") as SVGSVGElement;
    // The 32-pixel tile and its margin span authored x and y from -8 to 40: one screen unit is one authored pixel here.
    surface.getBoundingClientRect = () => ({ left: 0, top: 0, width: 48, height: 48, right: 48, bottom: 48, x: 0, y: 0, toJSON: () => ({}) });
    await act(() => { surface.dispatchEvent(new MouseEvent("click", { bubbles: true, clientX: 12, clientY: 28 })); });
    equal(root.querySelector("fieldset[aria-label='Shape being drawn']"), null, "no draft, no point");
    await click(buttonOf(root, "New solid barrier"));
    await act(() => { surface.dispatchEvent(new MouseEvent("click", { bubbles: true, clientX: 12, clientY: 28 })); });
    equal((fieldOf(root, "Point 1 X") as HTMLInputElement).value, "4");
    equal((fieldOf(root, "Point 1 Y") as HTMLInputElement).value, "20");
    await act(() => { surface.dispatchEvent(new MouseEvent("mousemove", { bubbles: true, clientX: 16, clientY: 16 })); });
    ok(root.textContent?.includes("Pointer: 8, 8."));
  } finally { handle.dispose(); root.remove(); }
});

test("an existing barrier is edited, then removed, and the document returns to its first text", async () => {
  const { doc, root, handle, text } = await open("native-tile", TILE_PATH, WITH_RAIL);
  try {
    await click(root.querySelector("[data-tkr-shape='solid:0']") as HTMLElement);
    equal((fieldOf(root, "Shape label") as HTMLInputElement).value, "Rail");
    equal((fieldOf(root, "Point 1 X") as HTMLInputElement).value, "-4");
    await type(fieldOf(root, "Point 2 X") as HTMLInputElement, "40");
    await click(buttonOf(root, "Apply shape"));
    await settle();
    equal(text(), TILE.replace("# sample\n", "# sample\nsolid:\n  - {label: Rail, closed: false, points: [[-4, 20], [40, 20]]}\n"));
    await click(root.querySelector("[data-tkr-shape='solid:0']") as HTMLElement);
    await click(buttonOf(root, "Remove shape"));
    await settle();
    equal(text(), TILE);
    equal(doc.getSnapshot().edits.length, 2);
    ok(doc.undo().ok);
    ok(doc.undo().ok);
    equal(text(), WITH_RAIL);
  } finally { handle.dispose(); root.remove(); }
});

test("a walk-behind region is always closed and carries the chosen mask bits", async () => {
  const { root, handle, text } = await open("native-tile", TILE_PATH, TILE);
  try {
    await click(buttonOf(root, "New walk-behind region"));
    ok(!root.textContent?.includes("Closed"), "walk-behind has no open or closed choice");
    await type(fieldOf(root, "Shape label") as HTMLInputElement, "Upper gate");
    await check(fieldOf(root, "Covers background") as HTMLInputElement, true);
    await check(fieldOf(root, "Intersects the frame") as HTMLInputElement, true);
    for (const [x, y] of [["0", "0"], ["32", "0"], ["32", "-24"]] as const) {
      await click(buttonOf(root, "Add point"));
      const at = root.querySelectorAll("ol[aria-label='Points'] > li").length;
      await type(fieldOf(root, `Point ${at} X`) as HTMLInputElement, x);
      await type(fieldOf(root, `Point ${at} Y`) as HTMLInputElement, y);
    }
    await click(buttonOf(root, "Apply shape"));
    await settle();
    equal(text(), TILE.replace("# sample\n", "# sample\nunder:\n  - {label: Upper gate, attributes: 5, closed: true, points: [[0, 0], [32, 0], [32, -24]]}\n"));
  } finally { handle.dispose(); root.remove(); }
});

test("a pack asset is chosen first; the other asset and the pack's text are not touched", async () => {
  const { root, handle, text } = await open("native-asset-pack", PACK_PATH, PACK, { files: { "Bitmap/props.png": ORDINARY_PNG } });
  try {
    await drain();
    deepEqual(recording.pixels(root).slice(0, 4), [10, 70, 90, 255], "the first pack asset paints its own crop");
    const select = fieldOf(root, "Pack asset") as HTMLSelectElement;
    deepEqual([...select.options].map((option) => option.value), ["gate", "fence"]);
    await act(() => { select.value = "fence"; select.dispatchEvent(new Event("change", { bubbles: true })); });
    await drain();
    deepEqual(recording.pixels(root).slice(0, 4), [210, 70, 90, 255], "the second pack asset paints the offset crop, not the first asset");
    await click(buttonOf(root, "New solid barrier"));
    ok((fieldOf(root, "Pack asset") as HTMLSelectElement).disabled, "the asset cannot change under an open draft");
    await type(fieldOf(root, "Shape label") as HTMLInputElement, "Rail");
    await click(buttonOf(root, "Add point"));
    await click(buttonOf(root, "Add point"));
    await type(fieldOf(root, "Point 1 X") as HTMLInputElement, "-16");
    await type(fieldOf(root, "Point 1 Y") as HTMLInputElement, "-8");
    await type(fieldOf(root, "Point 2 X") as HTMLInputElement, "16");
    await type(fieldOf(root, "Point 2 Y") as HTMLInputElement, "-8");
    await click(buttonOf(root, "Apply shape"));
    await settle();
    equal(text(), PACK.replace("        rect: [32, 0, 32, 32]\n", "        rect: [32, 0, 32, 32]\n    solid:\n      - {label: Rail, closed: false, points: [[-16, -8], [16, -8]]}\n"));
  } finally { handle.dispose(); root.remove(); }
});

test("a draft for an asset that disappears from the authoritative text is discarded, never committed into the fallback asset", async () => {
  const { doc, root, handle, text } = await open("native-asset-pack", PACK_PATH, PACK);
  try {
    await act(() => { const select = fieldOf(root, "Pack asset") as HTMLSelectElement; select.value = "fence"; select.dispatchEvent(new Event("change", { bubbles: true })); });
    await click(buttonOf(root, "New solid barrier"));
    await type(fieldOf(root, "Shape label") as HTMLInputElement, "Rail");
    await click(buttonOf(root, "Add point"));
    await click(buttonOf(root, "Add point"));
    await type(fieldOf(root, "Point 2 X") as HTMLInputElement, "8");
    equal(buttonOf(root, "Apply shape").disabled, false);
    // The document itself changes: a restored version has no `fence` asset, so the view would fall back to `gate`.
    const gateOnly = PACK.slice(0, PACK.indexOf("  - id: fence"));
    const restored = doc.restoreVersion(new TextEncoder().encode(gateOnly));
    ok(restored.ok);
    await settle();
    equal(root.querySelector("fieldset[aria-label='Shape being drawn']"), null, "the stale draft is gone");
    ok(status(root).includes("draft was discarded"));
    deepEqual([...(fieldOf(root, "Pack asset") as HTMLSelectElement).options].map((option) => option.value), ["gate"]);
    equal(text(), gateOnly, "nothing was written into the remaining asset");
    equal(doc.getSnapshot().edits.length, 1);
  } finally { handle.dispose(); root.remove(); }
});
test("managed samples without bounded project reads keep bounds unknown and geometry editable", async () => {
  const { root, handle } = await open("native-tile", TILE_PATH, MANAGED_TILE, { bounded: false });
  try {
    await settle();
    ok(root.textContent?.includes("Managed artwork preview unavailable"), "the unsupported preview is explained");
    ok(root.textContent?.match(/picture bounds unknown/i), "unknown dimensions are explicit");
    equal(pictureFrameOf(root), null, "the navigation grid is not labelled as a picture frame");
    equal(buttonOf(root, "New solid barrier").disabled, false, "geometry stays editable without bounded reads");
  } finally { handle.dispose(); root.remove(); }
});

test("the first authored managed cel is selected and geometry edits do not reload its identical sample", { timeout: 1_000 }, async (t) => {
  let listed = 0;
  const { doc, root, handle, text } = await open("native-tile", TILE_PATH, MANAGED_CELS_TILE, {
    files: MANAGED_FILES,
    beforeMount: (services) => {
      const listProject = services.fs.listProject.bind(services.fs);
      services.fs.listProject = async (...args) => { listed += 1; return listProject(...args); };
    },
  });
  try {
    await settleManagedPreview(root, t.signal);
    ok(root.textContent?.includes("Picture frame: x 0 to 2, y 0 to 3"), "the first cel's existing managed source resolves successfully");
    ok(pictureFrameOf(root), "the first cel's resolved crop supplies actual preview bounds");
    const initialListings = listed;
    const initialUploads = recording.uploads.length;
    await click(buttonOf(root, "New solid barrier"));
    await type(fieldOf(root, "Shape label") as HTMLInputElement, "Rail");
    await click(buttonOf(root, "Add point"));
    await click(buttonOf(root, "Add point"));
    for (const x of ["96", "160", "240"]) await type(fieldOf(root, "Point 2 X") as HTMLInputElement, x);
    equal(recording.uploads.length, initialUploads, "viewport extent changes reuse the unchanged pixels rather than uploading them again");
    await click(buttonOf(root, "Apply shape"));
    await settle();
    equal(listed, initialListings, "editing geometry does not re-resolve the unchanged sample");
    ok(text().includes("source: Art/first.tkrart") && text().includes("source: Art/second.tkrart"), "geometry editing preserves every managed sample reference");
    equal(doc.getSnapshot().dirty, true);
  } finally { handle.dispose(); root.remove(); }
});
test("a managed offset non-square crop defines tile-local picture bounds", { timeout: 1_000 }, async (t) => {
  const { root, handle } = await open("native-tile", TILE_PATH, MANAGED_TILE, {
    files: MANAGED_FILES,
  });
  try {
    await settleManagedPreview(root, t.signal);
    const frame = pictureFrameOf(root);
    ok(frame, "the resolved sample has a real picture frame");
    equal(frame.getAttribute("x"), "0");
    equal(frame.getAttribute("y"), "0");
    equal(frame.getAttribute("width"), "2");
    equal(frame.getAttribute("height"), "3");
    ok(root.textContent?.includes("Picture frame: x 0 to 2, y 0 to 3"));
    equal(root.querySelector("[data-tkr-managed-preview]"), null, "the loaded preview has no failure or loading notice");
  } finally { handle.dispose(); root.remove(); }
});
test("asset refresh cancels a pending managed preview and ignores its late completion", { timeout: 1_000 }, async (t) => {
  const blocked = deferred();
  const began = deferred();
  const completed = deferred();
  const signals: ReadSignal[] = [];
  let reads = 0;
  const { root, handle } = await open("native-tile", TILE_PATH, MANAGED_TILE, {
    files: MANAGED_FILES,
    beforeMount: (services) => {
      const readProjectBounded = services.fs.readProjectBounded.bind(services.fs);
      services.fs.readProjectBounded = async (...args) => {
        if (args[1] === "Art/first.tkrart") {
          reads += 1;
          if (reads === 1) {
            signals.push(args[3]); began.resolve(); await blocked.promise;
            completed.resolve();
            throw new Error("obsolete refresh result");
          }
        }
        return readProjectBounded(...args);
      };
    },
  });
  try {
    await act(async () => { await began.promise; });
    await act(() => handle.refreshAssets?.());
    equal(signals[0]?.aborted, true, "refresh aborts the obsolete provider request");
    await settleManagedPreview(root, t.signal);
    ok(root.textContent?.includes("Picture frame: x 0 to 2, y 0 to 3"), "the refreshed crop has its resolved bounds");
    blocked.resolve();
    await completed.promise;
    await drain();
    ok(root.textContent?.includes("Picture frame: x 0 to 2, y 0 to 3"), "the cancelled earlier completion cannot replace the refreshed crop");
    equal(reads, 2);
  } finally { blocked.resolve(); handle.dispose(); root.remove(); }
});
test("a changed managed sample rejects the earlier sample's late result", { timeout: 1_000 }, async (t) => {
  const blocked = deferred();
  const began = deferred();
  const completed = deferred();
  const signals: ReadSignal[] = [];
  const { doc, root, handle } = await open("native-tile", TILE_PATH, MANAGED_TILE, {
    files: MANAGED_FILES,
    beforeMount: (services) => {
      const readProjectBounded = services.fs.readProjectBounded.bind(services.fs);
      services.fs.readProjectBounded = async (...args) => {
        if (args[1] === "Art/first.tkrart") {
          signals.push(args[3]); began.resolve(); await blocked.promise;
          completed.resolve();
          throw new Error("obsolete first artwork result");
        }
        return readProjectBounded(...args);
      };
    },
  });
  try {
    await act(async () => { await began.promise; });
    const changed = doc.restoreVersion(new TextEncoder().encode(MANAGED_TILE.replace("Art/first.tkrart", "Art/second.tkrart")));
    ok(changed.ok);
    await settleManagedPreview(root, t.signal);
    equal(signals[0]?.aborted, true, "changing the sample aborts its prior provider request");
    blocked.resolve();
    await completed.promise;
    await drain();
    ok(root.textContent?.includes("Art/second.tkrart"), "the current sample's failure is shown");
    ok(!root.textContent?.includes("Art/first.tkrart"), "the superseded sample cannot restore its pixels or status");
    ok(root.textContent?.match(/picture bounds unknown/i), "reference changes immediately discard prior bounds");
  } finally { blocked.resolve(); handle.dispose(); root.remove(); }
});

test("managed color-key changes and refresh clear prior pixels before effects, even when navigation bounds stay fixed", { timeout: 1_000 }, async (t) => {
  let ui: Awaited<ReturnType<typeof open>> | null = null;
  const source = `${MANAGED_TILE}\nsolid:\n  - {label: Extent, closed: false, points: [[-8, -8], [40, 40]]}\n`;
  try {
    ui = await open("native-tile", TILE_PATH, source, { files: MANAGED_FILES });
    const { doc, root, handle, text } = ui;
    await settleManagedPreview(root, t.signal);
    const expected = [2, 3, 6, 7, 10, 11].flatMap((red) => [red, 60, 120, 255]);
    deepEqual(recording.pixels(root), expected, "the offset crop, not the whole source, reaches the canvas");
    const originalCanvas = root.querySelector<HTMLCanvasElement>(".tkr-geometry-picture canvas");
    ok(originalCanvas);
    const originalSize = [originalCanvas.width, originalCanvas.height];

    const keyed = source.replace("{mode: alpha}", "{mode: colorKey, color: [2, 60, 120]}");
    ok(doc.restoreVersion(new TextEncoder().encode(keyed)).ok);
    // Flush the document notification/render, not passive effects. The old bitmap must already be absent.
    await Promise.resolve();
    await Promise.resolve();
    equal(pictureFrameOf(root), null, "new sample presentation cannot retain the prior picture bounds");
    const pendingCanvas = root.querySelector<HTMLCanvasElement>(".tkr-geometry-picture canvas");
    ok(pendingCanvas);
    deepEqual([pendingCanvas.width, pendingCanvas.height], originalSize, "geometry keeps the navigation extent unchanged");
    deepEqual(recording.pixels(root), [], "an unchanged canvas size must not preserve the previous bitmap");
    await settleManagedPreview(root, t.signal);
    expected[3] = 0;
    deepEqual(recording.pixels(root), expected, "the tile's color key applies to its managed crop");
    ok(text().includes("sample: {source: Art/first.tkrart, frame: still, region: crop}"));

    ok(handle.refreshAssets);
    handle.refreshAssets();
    equal(pictureFrameOf(root), null, "asset refresh invalidates previously resolved bounds synchronously");
    deepEqual(recording.pixels(root), [], "asset refresh cannot display the preceding bitmap before effects");
    await settleManagedPreview(root, t.signal);
    deepEqual(recording.pixels(root), expected);
  } finally {
    ui?.handle.dispose();
    ui?.root.remove();
  }
});

test("returning to a managed sample waits for a new request instead of restoring cached pixels", { timeout: 1_000 }, async (t) => {
  const aGate = deferred(); const bGate = deferred();
  const aBegan = deferred(); const bBegan = deferred(); const bCompleted = deferred();
  const signals: ReadSignal[] = [];
  let aReads = 0;
  const replacement = new TextEncoder().encode(MANAGED_SOURCE.replace("[1, 0, 2, 3]", "[0, 1, 4, 1]"));
  const { doc, root, handle } = await open("native-tile", TILE_PATH, MANAGED_TILE, {
    files: { ...MANAGED_FILES, "Art/second.tkrart": new TextEncoder().encode(MANAGED_SOURCE) },
    beforeMount: (host) => {
      const read = host.fs.readProjectBounded.bind(host.fs);
      host.fs.readProjectBounded = async (...args) => {
        if (args[1] === "Art/first.tkrart" && ++aReads > 1) {
          aBegan.resolve(); await aGate.promise;
          return { ok: true, value: replacement };
        }
        if (args[1] === "Art/second.tkrart") {
          signals.push(args[3]); bBegan.resolve(); await bGate.promise;
          bCompleted.resolve(); throw new Error("obsolete B result");
        }
        return read(...args);
      };
    },
  });
  try {
    await settleManagedPreview(root, t.signal);
    deepEqual(recording.pixels(root).slice(0, 4), [2, 60, 120, 255]);
    ok(doc.restoreVersion(new TextEncoder().encode(MANAGED_TILE.replace("Art/first.tkrart", "Art/second.tkrart"))).ok);
    await act(async () => { await bBegan.promise; });
    ok(doc.restoreVersion(new TextEncoder().encode(MANAGED_TILE)).ok);
    await act(async () => { await aBegan.promise; });
    equal(signals[0]?.aborted, true);
    equal(pictureFrameOf(root) === null, true, "the replacement has no stale picture bounds");
    deepEqual(recording.pixels(root), [], "old A pixels are not eligible for the new A request");
    ok(root.textContent?.includes("Loading managed artwork"));
    aGate.resolve();
    await settleManagedPreview(root, t.signal);
    ok(root.textContent?.includes("Picture frame: x 0 to 4, y 0 to 1"));
    deepEqual(recording.pixels(root), [5, 6, 7, 8].flatMap((red) => [red, 60, 120, 255]));
    bGate.resolve(); await bCompleted.promise; await drain();
    deepEqual(recording.pixels(root), [5, 6, 7, 8].flatMap((red) => [red, 60, 120, 255]));
  } finally { aGate.resolve(); bGate.resolve(); handle.dispose(); root.remove(); }
});

test("returning to an ordinary pack asset does not repaint its obsolete pixels", { timeout: 1_000 }, async () => {
  const bGate = deferred(); const aGate = deferred();
  const bBegan = deferred(); const aBegan = deferred(); const bCompleted = deferred();
  let reads = 0;
  const changed = fixturePng(64, 32, () => [30, 220, 50, 255]);
  const { root, handle } = await open("native-asset-pack", PACK_PATH, PACK, {
    files: { "Bitmap/props.png": ORDINARY_PNG },
    beforeMount: (host) => {
      const read = host.fs.read.bind(host.fs);
      host.fs.read = async (...args) => {
        if (args[0] === "Bitmap/props.png") {
          reads += 1;
          if (reads === 2) {
            bBegan.resolve(); await bGate.promise; bCompleted.resolve();
            throw new Error("obsolete ordinary B");
          }
          if (reads === 3) { aBegan.resolve(); await aGate.promise; return { ok: true, value: changed }; }
        }
        return read(...args);
      };
    },
  });
  const select = fieldOf(root, "Pack asset") as HTMLSelectElement;
  try {
    await drain();
    deepEqual(recording.pixels(root).slice(0, 4), [10, 70, 90, 255]);
    await act(() => { select.value = "fence"; select.dispatchEvent(new Event("change", { bubbles: true })); });
    await bBegan.promise;
    await act(() => { select.value = "gate"; select.dispatchEvent(new Event("change", { bubbles: true })); });
    await aBegan.promise;
    deepEqual(recording.pixels(root), [], "returning to A cannot restore the old A bitmap");
    aGate.resolve(); await drain();
    deepEqual(recording.pixels(root).slice(0, 4), [30, 220, 50, 255]);
    bGate.resolve(); await bCompleted.promise; await drain();
    deepEqual(recording.pixels(root).slice(0, 4), [30, 220, 50, 255]);
  } finally { aGate.resolve(); bGate.resolve(); handle.dispose(); root.remove(); }
});

for (const missing of ["main", "staging"] as const) {
  test(`a missing ${missing} canvas context reports unavailable managed pixels without disabling geometry`, { timeout: 1_000 }, async (t) => {
    const recordedContext = HTMLCanvasElement.prototype.getContext;
    Object.defineProperty(HTMLCanvasElement.prototype, "getContext", {
      configurable: true,
      value(this: HTMLCanvasElement) {
        return (this.isConnected ? "main" : "staging") === missing ? null : recordedContext.call(this, "2d");
      },
    });
    const { root, handle } = await open("native-tile", TILE_PATH, MANAGED_TILE, { files: MANAGED_FILES });
    try {
      await settleManagedPreview(root, t.signal);
      ok(root.textContent?.includes("could not create a canvas"));
      equal(pictureFrameOf(root) === null, true, "unavailable rendering has no picture bounds");
      deepEqual(recording.pixels(root), []);
      equal(buttonOf(root, "New solid barrier").disabled, false);
    } finally { handle.dispose(); root.remove(); }
  });
}

test("wide managed crops keep their full bounds and authored points while the grid stays bounded", { timeout: 1_000 }, async (t) => {
  const blank = [
    "contract: artwork-source", "version: 1.0.0-pre.1", "canvas: [8192, 4]", "layers: []",
    "regions: [{id: crop, name: Crop}]", "frames:",
    "  - {id: still, name: Still, durationMs: 100, cels: [], regions: [{region: crop, rect: [0, 0, 8192, 4]}], recipe: null, overrides: []}",
    "retired: {layers: [], frames: [], regions: []}", "",
  ].join("\n");
  const tile = `${MANAGED_TILE}solid:\n  - {label: Wide, closed: false, points: [[5000, 1], [8204, 3]]}\n`;
  const { root, handle } = await open("native-tile", TILE_PATH, tile, { files: { "Art/first.tkrart": new TextEncoder().encode(blank) } });
  try {
    await settleManagedPreview(root, t.signal);
    const surface = root.querySelector<SVGSVGElement>("svg[data-tkr-geometry-canvas]");
    ok(surface);
    const [x, , width] = surface.getAttribute("viewBox")!.split(" ").map(Number);
    ok(x! + width! >= 8204, "geometry just beyond a large picture remains in view");
    equal(pictureFrameOf(root)?.getAttribute("width"), "8192");
    equal(surface.querySelector("polyline")?.getAttribute("points"), "5000,1 8204,3");
    ok(surface.querySelectorAll("line").length <= 84, "large picture bounds do not create an unbounded grid");
  } finally { handle.dispose(); root.remove(); }
});

test("a distant pack anchor keeps its complete picture and a bounded adaptive grid", { timeout: 1_000 }, async () => {
  const pack = PACK.replace("anchor: {x: 16, y: 32", "anchor: {x: 65536, y: 32");
  const { root, handle } = await open("native-asset-pack", PACK_PATH, pack, { files: { "Bitmap/props.png": ORDINARY_PNG } });
  try {
    await drain();
    const surface = root.querySelector<SVGSVGElement>("svg[data-tkr-geometry-canvas]");
    ok(surface);
    const [x, , width] = surface.getAttribute("viewBox")!.split(" ").map(Number);
    ok(x! <= -65536 && x! + width! >= 0);
    deepEqual(recording.pixels(root).slice(0, 4), [10, 70, 90, 255]);
    ok(surface.querySelectorAll("line").length <= 84, "the grid adapts beyond the largest fixed step");
  } finally { handle.dispose(); root.remove(); }
});
