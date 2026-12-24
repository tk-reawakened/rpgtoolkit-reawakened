// Save asks every view of the document first: text one of them holds that the file cannot store stops the write, and the
// reason is shown (story 35.11). The other editors prove this with their own fields; these four have none that hold text.
import { deepEqual, equal, ok } from "node:assert/strict";
import { after, before, test } from "node:test";
import { GlobalRegistrator } from "@happy-dom/global-registrator";
import { createDocumentIdentity, createPendingEdits, newAnimationBytes, openAnimationDocument, openFontDocument, openNativeGeometryDocument, openNativeSkinDocument } from "@tk-reawakened/editor-model";
import { createMemoryPlatformServices } from "@tk-reawakened/platform-services/testing";
import type { mount as mountEditor } from "../src/index.ts";

let mount!: typeof mountEditor;
let act!: (callback: () => void | Promise<void>) => void | Promise<void>;
before(async () => {
  GlobalRegistrator.register();
  ({ act } = await import("preact/test-utils"));
  ({ mount } = await import("@tk-reawakened/editor-ui"));
});
after(() => GlobalRegistrator.unregister());

const encode = (text: string): Uint8Array => new TextEncoder().encode(text);
type Host = ReturnType<typeof createMemoryPlatformServices>;
type MountedDocument = Parameters<typeof mountEditor>[1]["document"];
const identity = (path: string) => createDocumentIdentity("memory-project", path);
const FONT = `RPGTLKIT FONT\r\n2\r\n0\r\n${" 255 \r\n".repeat(256 * 8)}`;
const TILE = "contract: tile\nversion: 1.0.0-pre.1\nname: Fence\nprojection: 2d\nrole: decorative\nvisual:\n  transparent: {mode: alpha}\n  sample: {file: art/fence.png, rect: [0, 0, 32, 32]}\n";
const SKIN = "contract: skin\nversion: 1.0.0-pre.1\nwindowImage: bitmap/window.png\nbuttonImage: bitmap/button.png\n";

/** One changed document of each kind. */
const CASES: readonly { readonly name: string; readonly path: string; readonly bytes: Uint8Array; open(host: Host, path: string): Promise<MountedDocument> }[] = [
  { name: "animation", path: "Misc/walk.anm", bytes: newAnimationBytes(), open: async (host, path) => {
    const opened = await openAnimationDocument(host.fs, identity(path)); ok(opened.ok);
    opened.document.apply({ type: "set-animation-canvas", width: 48, height: 40 }); return opened.document as MountedDocument;
  } },
  { name: "font", path: "Font/retro.fnt", bytes: encode(FONT), open: async (host, path) => {
    const opened = await openFontDocument(host.fs, identity(path)); ok(opened.ok);
    opened.document.apply({ type: "clear-font-glyph", glyph: 65 }); return opened.document as MountedDocument;
  } },
  { name: "native skin", path: "Skins/plain.skin.yaml", bytes: encode(SKIN), open: async (host, path) => {
    const opened = await openNativeSkinDocument(host.fs, identity(path)); ok(opened.ok);
    opened.document.apply({ type: "set-native-skin-image", field: "windowImage", reference: "bitmap/other.png" }); return opened.document as MountedDocument;
  } },
  { name: "native tile", path: "Tiles/fence.tile.yaml", bytes: encode(TILE), open: async (host, path) => {
    const opened = await openNativeGeometryDocument("native-tile", host.fs, identity(path)); ok(opened.ok);
    opened.document.apply({ type: "set-native-geometry", solid: [{ label: "post", closed: true, points: [[0, 0], [8, 0], [8, 8]] }], under: [] }); return opened.document as MountedDocument;
  } },
];

for (const { name, path, bytes, open } of CASES) {
  test(`${name}: Save writes nothing while another view holds text the file cannot store (#5023)`, async () => {
    const host = createMemoryPlatformServices({ files: { [path]: bytes } });
    const document_ = await open(host, path);
    equal(document_.getSnapshot().dirty, true);
    const pendingEdits = createPendingEdits();
    const release = pendingEdits.register({ busy: () => false, idle: async () => undefined, refusal: (reason) => reason === "explicit" ? "Speed holds a word" : null });
    const root = document.createElement("div");
    document.body.append(root);
    let handle: ReturnType<typeof mountEditor> | undefined;
    await act(() => { handle = mount(root, { nativeRegionBrushAuthoring: null, document: document_, services: host, pendingEdits }); });
    const save = [...root.querySelectorAll("button")].find((button) => button.textContent?.trim() === "Save");
    ok(save !== undefined);
    const press = (): void | Promise<void> => act(async () => { save.click(); await new Promise((done) => setTimeout(done, 0)); });
    await press();
    deepEqual(host.bytesOf(path), bytes, "nothing is written");
    ok(root.textContent?.includes("Not saved: Speed holds a word"), root.textContent ?? "");
    release();
    await press();
    equal(document_.getSnapshot().dirty, false, "with the text gone the save goes through");
    ok(!root.textContent?.includes("Not saved:"));
    handle!.dispose();
    root.remove();
  });
}
