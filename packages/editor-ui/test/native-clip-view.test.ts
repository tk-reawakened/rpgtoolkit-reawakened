import { after, before, test } from "node:test";
import { deepEqual, equal, ok } from "node:assert/strict";
import { GlobalRegistrator } from "@happy-dom/global-registrator";
import { createDocumentIdentity, createPendingEdits, openNativeClipDocument, type NativeClipCommand } from "@tk-reawakened/editor-model";
import { createMemoryPlatformServices } from "@tk-reawakened/platform-services/testing";
import type { NativeClipViewDocument } from "../src/native-clip-view.tsx";
import type { mount as mountEditor } from "../src/index.ts";

let mount: typeof mountEditor;
let act: (callback: () => void | Promise<void>) => void | Promise<void>;
before(async () => {
  // The UI reads browser globals at module initialization, so register the DOM before loading it.
  GlobalRegistrator.register();
  ({ act } = await import("preact/test-utils"));
  ({ mount } = await import("@tk-reawakened/editor-ui"));
});
after(() => GlobalRegistrator.unregister());

test("later text in a number or colour box survives the answer to an earlier edit", async () => {
  const path = "Misc/walk.tkranm";
  const text = "contract: animation-clip\nversion: 1.0.0-pre.1\ncanvas: {width: 32, height: 32}\ndelay: 0.1\ncolourKey: {r: 255, g: 0, b: 0}\nframes:\n  - image: bitmap/walk.png\n";
  const host = createMemoryPlatformServices({ files: { [path]: new TextEncoder().encode(text) } });
  const opened = await openNativeClipDocument(host.fs, createDocumentIdentity("memory-project", path));
  ok(opened.ok);
  const model = opened.document;
  let release: (() => void) | undefined;
  const view: NativeClipViewDocument = {
    kind: model.kind, identity: model.identity,
    getSnapshot: () => model.getSnapshot(), subscribe: (listener) => model.subscribe(listener),
    apply: (command: NativeClipCommand) => new Promise((resolve) => { release = () => resolve(model.apply(command)); }),
    save: () => model.save(), resolveConflict: (choice) => model.resolveConflict(choice),
  };
  const root = document.createElement("div");
  document.body.append(root);
  const handle = mount(root, { nativeRegionBrushAuthoring: null, document: view, services: host });
  const inputs = root.querySelectorAll<HTMLInputElement>("input");
  const delay = inputs[2]!;
  const red = inputs[3]!;
  const type = async (input: HTMLInputElement, value: string) => {
    await act(() => { input.focus(); input.value = value; input.dispatchEvent(new Event("input", { bubbles: true })); });
  };
  const leave = async (input: HTMLInputElement) => {
    release = undefined;
    await act(async () => { input.dispatchEvent(new Event("change", { bubbles: true })); input.blur(); await new Promise<void>((resolve) => setTimeout(resolve, 0)); });
  };
  try {
    await type(delay, "0.25");
    await leave(delay);
    await type(delay, "0.3");
    ok(release);
    await act(async () => { release!(); await Promise.resolve(); });
    equal(model.getSnapshot().clip.delay, 0.25);
    equal(delay.value, "0.3");

    await leave(delay);
    await act(async () => { release!(); await new Promise<void>((resolve) => setTimeout(resolve, 0)); });
    equal(model.getSnapshot().clip.delay, 0.3);

    await type(red, "128");
    await leave(red);
    await type(red, "129");
    ok(release);
    await act(async () => { release!(); await Promise.resolve(); });
    equal(model.getSnapshot().clip.colourKey?.r, 128);
    equal(red.value, "129");
  } finally {
    handle.dispose();
    root.remove();
  }
});

test("native clip UI applies a field edit without changing plugin source", async () => {
  const path = "Misc/plugin.tkranm";
  const source = "contract: animation-clip\nversion: 1.0.0-pre.1\ncanvas: {width: 32, height: 32}\ndelay: 0.15 # timing\nframes:\n  - image: bitmap/walk.png\npluginData: # keep this block\n  com.example.weather:\n    version: 1.0.0\n    data: {wind: 1.10, futureKnob: \"leave: exact\"} # opaque\n";
  const host = createMemoryPlatformServices({ files: { [path]: new TextEncoder().encode(source) } });
  const opened = await openNativeClipDocument(host.fs, createDocumentIdentity("memory-project", path));
  ok(opened.ok);
  const root = document.createElement("div");
  document.body.append(root);
  const handle = mount(root, { nativeRegionBrushAuthoring: null, document: opened.document, services: host });
  const delay = root.querySelectorAll<HTMLInputElement>("input[type=number]")[2]!;
  try {
    await act(async () => {
      delay.focus();
      delay.value = "0.2";
      delay.dispatchEvent(new Event("input", { bubbles: true }));
      delay.dispatchEvent(new Event("change", { bubbles: true }));
      await new Promise<void>((resolve) => setTimeout(resolve, 0));
    });
    const edited = source.replace("delay: 0.15", "delay: 0.2");
    deepEqual(opened.document.serialize(), new TextEncoder().encode(edited));
    ok((await opened.document.save()).ok);
    deepEqual(host.bytesOf(path), new TextEncoder().encode(edited));
  } finally {
    handle.dispose();
    root.remove();
  }
});

test("each clip field is one undo step, and a wrong one stops the save until it is discarded (#5018)", async () => {
  const path = "Misc/walk.tkranm";
  const text = "contract: animation-clip\nversion: 1.0.0-pre.1\ncanvas: {width: 32, height: 32}\ndelay: 0.1\nframes:\n  - image: bitmap/walk.png\n";
  const host = createMemoryPlatformServices({ files: { [path]: new TextEncoder().encode(text) } });
  const opened = await openNativeClipDocument(host.fs, createDocumentIdentity("memory-project", path));
  ok(opened.ok);
  const model = opened.document;
  const root = document.createElement("div");
  document.body.append(root);
  const edits = createPendingEdits();
  const handle = mount(root, { nativeRegionBrushAuthoring: null, document: model, services: host, pendingEdits: edits });
  const box = (label: string) => {
    const found = [...root.querySelectorAll<HTMLInputElement>("input")].find((candidate) => candidate.getAttribute("aria-label") === label);
    ok(found, label);
    return found;
  };
  const press = async (label: string) => {
    const found = [...root.querySelectorAll("button")].find((candidate) => candidate.textContent === label);
    ok(found, label);
    await act(async () => { found.click(); await new Promise<void>((resolve) => setTimeout(resolve, 0)); });
  };
  const enter = async (label: string, value: string) => {
    await act(async () => {
      const input = box(label);
      input.focus();
      input.value = value;
      input.dispatchEvent(new Event("input", { bubbles: true }));
      input.dispatchEvent(new Event("change", { bubbles: true }));
      input.blur();
      await new Promise<void>((resolve) => setTimeout(resolve, 0));
    });
  };
  try {
    equal([...root.querySelectorAll("button")].some((button) => /^(Set|Apply)/.test(button.textContent ?? "")), false, "no Set or Apply is left");
    await enter("Canvas width (pixels)", "48");
    await enter("Canvas height (pixels)", "64");
    await enter("Sound reference to add", "step.wav");
    await press("Add colour key");
    const { clip, edits: steps } = model.getSnapshot();
    deepEqual([clip.canvas, clip.frames[0]?.sound, clip.colourKey, steps.length], [{ width: 48, height: 64 }, "step.wav", { r: 255, g: 0, b: 255 }, 4]);
    for (const [label, wrong, reason] of [["Red", "300", /0 to 255/], ["Delay (seconds)", "-3", /zero or more/], ["Sound reference", "", /Remove sound reference/], ["Canvas width (pixels)", "1.5", /at least 1/]] as const) {
      await enter(label, wrong);
      ok(reason.test(root.querySelector('[role="alert"]')?.textContent ?? ""), label);
      await press("Discard unapplied text");
    }
    for (const wrong of ["", "-4"]) {
      await enter("Canvas width (pixels)", wrong);
      equal(model.getSnapshot().clip.canvas.width, 48);
      equal((await edits.settle("explicit")).ok, false);
      ok(root.querySelector('[role="alert"]')?.textContent);
      await press("Discard unapplied text");
      equal(box("Canvas width (pixels)").value, "48");
      deepEqual(await edits.settle("explicit"), { ok: true });
    }
  } finally {
    handle.dispose();
    root.remove();
  }
});

test("the version on disk replaces clip text typed before the conflict (#5018)", async () => {
  const path = "Misc/walk.tkranm";
  const text = "contract: animation-clip\nversion: 1.0.0-pre.1\ncanvas: {width: 32, height: 32}\ndelay: 0.1\nframes:\n  - image: bitmap/walk.png\n";
  const host = createMemoryPlatformServices({ files: { [path]: new TextEncoder().encode(text) } });
  const opened = await openNativeClipDocument(host.fs, createDocumentIdentity("memory-project", path));
  ok(opened.ok);
  const root = document.createElement("div");
  document.body.append(root);
  const handle = mount(root, { nativeRegionBrushAuthoring: null, document: opened.document, services: host });
  try {
    const delay = root.querySelector<HTMLInputElement>('[aria-label="Delay (seconds)"]')!;
    ok((await host.fs.writeProject("memory-project", path, new TextEncoder().encode(text.replace("0.1\n", "0.2\n")))).ok);
    await act(() => { opened.document.apply({ type: "set-native-clip-property", path: ["canvas", "width"], value: 48 }); });
    await act(() => { delay.focus(); delay.value = "0.5"; delay.dispatchEvent(new Event("input", { bubbles: true })); });
    await act(async () => { equal(await opened.document.checkExternal(), "conflict"); });
    await act(async () => {
      delay.dispatchEvent(new Event("change", { bubbles: true }));
      delay.blur();
      [...root.querySelectorAll("button")].find((button) => button.textContent === "Use the version on disk")!.click();
      await new Promise<void>((resolve) => setTimeout(resolve, 20));
    });
    deepEqual([opened.document.getSnapshot().clip.delay, opened.document.getSnapshot().dirty, delay.value], [0.2, false, "0.2"]);
  } finally {
    handle.dispose();
    root.remove();
  }
});
