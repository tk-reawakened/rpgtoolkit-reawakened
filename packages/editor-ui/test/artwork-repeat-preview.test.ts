import { after, before, test } from "node:test";
import { deepEqual, equal, ok } from "node:assert/strict";
import { GlobalRegistrator } from "@happy-dom/global-registrator";
import type { render as Render, createElement as CreateElement } from "preact";
import type { act as Act } from "preact/test-utils";
import type { ArtworkRepeatPreview as Preview } from "../src/artwork-repeat-preview.tsx";

let render: typeof Render;
let h: typeof CreateElement;
let act: typeof Act;
let ArtworkRepeatPreview: typeof Preview;
before(async () => {
  GlobalRegistrator.register();
  ({ render, createElement: h } = await import("preact"));
  ({ act } = await import("preact/test-utils"));
  ({ ArtworkRepeatPreview } = await import("../dist/artwork-repeat-preview.js"));
});
after(() => GlobalRegistrator.unregister());

test("repeat preserves the crop and neighbors clip at source edges instead of stretching", async () => {
  const root = document.createElement("div");
  document.body.append(root);
  const source = document.createElement("canvas");
  source.width = 8; source.height = 4;
  const draws: unknown[][] = [];
  let clears = 0;
  const original = HTMLCanvasElement.prototype.getContext;
  HTMLCanvasElement.prototype.getContext = (() => ({
    clearRect: () => { clears += 1; draws.length = 0; },
    drawImage: (...args: unknown[]) => draws.push(args),
    imageSmoothingEnabled: true,
  })) as unknown as typeof original;
  const paint = async (rect: readonly [number, number, number, number] | null) => {
    await act(() => render(h(ArtworkRepeatPreview, { source: () => source, rect, label: "Selected rectangle" }), root));
  };
  try {
    await paint([0, 0, 2, 2]);
    equal(draws.length, 9);
    for (const draw of draws) { equal(draw[0], source); deepEqual(draw.slice(1, 5), [0, 0, 2, 2]); }
    deepEqual(draws[4]?.slice(5), [6, 6, 6, 6]);
    const button = [...root.querySelectorAll("button")].find(item => item.textContent === "Source neighbors");
    ok(button);
    await act(() => button.click());
    equal(draws.length, 4);
    deepEqual(draws.map(draw => draw.slice(1)), [
      [0, 0, 2, 2, 6, 6, 6, 6], [2, 0, 2, 2, 12, 6, 6, 6],
      [0, 2, 2, 2, 6, 12, 6, 6], [2, 2, 2, 2, 12, 12, 6, 6],
    ]);
    // A source-edge crop retains transparent space on the right, rather than stretching the last pixel.
    await paint([7, 0, 2, 2]);
    deepEqual(draws.find(draw => draw[1] === 7 && draw[2] === 0)?.slice(1), [7, 0, 1, 2, 6, 6, 3, 6]);
    const previousClears = clears;
    await paint([7, 0, 2, 2]);
    ok(clears > previousClears, "new accepted pixels redraw even with the same source canvas");
    await paint(null);
    equal(root.querySelector("canvas"), null);
    ok(root.textContent?.includes("unavailable"));
  } finally {
    await act(() => render(null, root));
    root.remove();
    HTMLCanvasElement.prototype.getContext = original;
  }
});

test("a large nonsquare crop uses a bounded proportional presentation canvas", async () => {
  const root = document.createElement("div");
  try {
    await act(() => render(h(ArtworkRepeatPreview, { source: () => null, rect: [0, 0, 8192, 4096], label: "Rectangle context" }), root));
    const canvas = root.querySelector("canvas");
    ok(canvas);
    equal(canvas.width, 288);
    equal(canvas.height, 144);
    await act(() => render(h(ArtworkRepeatPreview, { source: () => null, rect: [0, 0, 0, 4], label: "Rectangle context" }), root));
    equal(root.querySelector("canvas"), null);
  } finally { await act(() => render(null, root)); }
});

test("accepted pixel buffers render bounded repeat and neighbor pixels without copying or changing the source", async () => {
  const root = document.createElement("div");
  const data = Uint8ClampedArray.from([240, 20, 30, 255, 0, 0, 255, 255]);
  const baseline = data.slice();
  let output: ImageData | null = null;
  const original = HTMLCanvasElement.prototype.getContext;
  HTMLCanvasElement.prototype.getContext = (() => ({
    clearRect: () => {},
    createImageData: (width: number, height: number) => ({ width, height, data: new Uint8ClampedArray(width * height * 4) }),
    putImageData: (image: ImageData) => { output = image; },
  })) as unknown as typeof original;
  const pixel = (x: number, y: number) => {
    ok(output);
    return [...output.data.slice((y * output.width + x) * 4, (y * output.width + x + 1) * 4)];
  };
  try {
    await act(() => render(h(ArtworkRepeatPreview, { source: () => ({ width: 2, height: 1, data }), rect: [0, 0, 1, 1], label: "Accepted cell" }), root));
    deepEqual(pixel(0, 0), [240, 20, 30, 255]);
    deepEqual(pixel(8, 8), [240, 20, 30, 255]);
    const neighbors = [...root.querySelectorAll("button")].find(item => item.textContent === "Source neighbors");
    ok(neighbors);
    await act(() => neighbors.click());
    deepEqual(pixel(0, 0), [0, 0, 0, 0]);
    deepEqual(pixel(3, 3), [240, 20, 30, 255]);
    deepEqual(pixel(6, 3), [0, 0, 255, 255]);
    deepEqual(data, baseline);
    let reads = 0;
    const large = { width: 8192, height: 4096, data: new Proxy({}, { get: () => { reads += 1; return 255; } }) as ArrayLike<number> };
    await act(() => render(h(ArtworkRepeatPreview, { source: () => large, rect: [0, 0, 8192, 4096], label: "Large accepted sheet" }), root));
    ok(reads <= 288 * 144 * 4, "work is bounded by presentation pixels, not the source frame");
  } finally {
    await act(() => render(null, root));
    HTMLCanvasElement.prototype.getContext = original;
  }
});
