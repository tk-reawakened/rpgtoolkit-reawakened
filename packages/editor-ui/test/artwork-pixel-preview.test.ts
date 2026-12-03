import { after, before, test } from "node:test";
import { equal, ok } from "node:assert/strict";
import { GlobalRegistrator } from "@happy-dom/global-registrator";
import type { ReadSignal } from "@tk-reawakened/platform-services";
import type { render as Render, createElement as CreateElement } from "preact";
import type { act as Act } from "preact/test-utils";
import type { ArtworkFramePreview, useArtworkPreview as UsePreview } from "../src/artwork-pixel-preview.tsx";

let render: typeof Render;
let h: typeof CreateElement;
let act: typeof Act;
let usePreview: typeof UsePreview;
before(async () => {
  GlobalRegistrator.register();
  ({ render, createElement: h } = await import("preact"));
  ({ act } = await import("preact/test-utils"));
  ({ useArtworkPreview: usePreview } = await import("../dist/artwork-pixel-preview.js"));
});
after(() => GlobalRegistrator.unregister());

type Result = Awaited<ReturnType<ArtworkFramePreview>>;
function controlled() {
  const requests: { readonly frame: string; readonly signal: ReadSignal; readonly finish: (result: Result) => void }[] = [];
  const load: ArtworkFramePreview = (frame, signal) => new Promise((finish) => requests.push({ frame, signal, finish }));
  return { load, requests };
}
const picture = (red: number): Result => ({ ok: true, picture: { w: 1, h: 1, rgba: new Uint8Array([red, 0, 0, 255]) } });

async function setup(load: ArtworkFramePreview) {
  const root = document.createElement("div");
  document.body.append(root);
  let current: ReturnType<typeof usePreview> | null = null;
  function Surface({ load, frame }: { readonly load: ArtworkFramePreview; readonly frame: string }) {
    current = usePreview(load, frame);
    return h("output", null, current.picture === null ? current.message : `Red ${current.picture.rgba[0]}`);
  }
  const update = async (load: ArtworkFramePreview, frame: string) => { await act(() => render(h(Surface, { load, frame }), root)); };
  await update(load, "first");
  return {
    root, update,
    refresh: async () => { await act(() => { ok(current); current.refresh(); }); },
    dispose: async () => { await act(() => render(null, root)); root.remove(); },
  };
}

for (const change of ["frame", "source"] as const) {
  test(`changing ${change} clears old pixels and refuses an obsolete completion after the new picture`, async () => {
    const old = controlled();
    const replacement = controlled();
    const ui = await setup(old.load);
    try {
      await act(async () => { old.requests[0]!.finish(picture(10)); });
      equal(ui.root.textContent, "Red 10");
      await ui.update(old.load, "pending");
      equal(ui.root.textContent, "Loading artwork pixels…");
      equal(old.requests[0]!.signal.aborted, true);
      const obsolete = old.requests[1]!;
      await ui.update(change === "source" ? replacement.load : old.load, "latest");
      equal(obsolete.signal.aborted, true);
      const newest = change === "source" ? replacement.requests[0]! : old.requests[2]!;
      equal(newest.frame, "latest");
      await act(async () => { newest.finish(picture(30)); });
      equal(ui.root.textContent, "Red 30");
      await act(async () => { obsolete.finish(picture(20)); });
      equal(ui.root.textContent, "Red 30", "a late reply must not erase or replace the current frame");
    } finally { await ui.dispose(); }
  });
}

test("refresh clears the previous picture, reports refusal, and cancels an outstanding request on close", async () => {
  const reader = controlled();
  const ui = await setup(reader.load);
  try {
    await act(async () => { reader.requests[0]!.finish(picture(42)); });
    equal(ui.root.textContent, "Red 42");
    await ui.refresh();
    equal(ui.root.textContent, "Loading artwork pixels…");
    equal(reader.requests[0]!.signal.aborted, true);
    equal(reader.requests[1]!.frame, "first");
    await act(async () => { reader.requests[1]!.finish({ ok: false, message: "PNG digest mismatch" }); });
    equal(ui.root.textContent, "Artwork preview unavailable: PNG digest mismatch");
    await ui.refresh();
    equal(ui.root.textContent, "Loading artwork pixels…");
    await ui.dispose();
    equal(reader.requests[2]!.signal.aborted, true);
    await act(async () => { reader.requests[2]!.finish(picture(99)); });
    equal(ui.root.textContent, "");
  } finally { await ui.dispose(); }
});
