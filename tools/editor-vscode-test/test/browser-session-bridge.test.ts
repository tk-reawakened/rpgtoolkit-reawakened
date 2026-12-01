import { deepEqual, equal, ok } from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { tilesetDetail, writeTileset } from "@tk-reawakened/core";
import { createBrowserSession, type BrowserState, type BrowserStatePatch } from "@tk-reawakened/editor-ui/browser-session";
import { createDocumentIdentity, createBoardDocument, createEditTracker, createTilesetArtDocument, type TilesetArtSnapshot } from "@tk-reawakened/editor-model";
import { createMemoryPlatformServices } from "@tk-reawakened/platform-services/testing";
import { RemoteDocument, handleEditorHostRequest, isEditorHostRequest, type BridgedDocument, type BridgeMessage, type EditorHostRequest } from "@tk-reawakened/host-vscode/testing";

const selection = {
  kind: "tiles" as const,
  path: "Tiles/village.tst",
  reference: "Tiles/village.tst2",
  label: "village tile 2",
  boardTile: "Tiles/village.tst2",
  stamp: null,
};

test("asynchronous split-view patches merge independently and preserve unknown session fields", async () => {
  const boardBytes = new Uint8Array(readFileSync(new URL("../../../docs/spec/examples/versions/board/board_minor4.brd", import.meta.url)));
  const storage = createMemoryPlatformServices({ files: { "Boards/village.brd": boardBytes } });
  const opened = createBoardDocument(storage.fs, createDocumentIdentity("shared-project", "Boards/village.brd"), boardBytes);
  ok(opened.ok);
  const initial = { selection: null, path: null, scrollTop: 0, autotileMarks: [], futureField: "preserved" } as BrowserState;
  const outboundA: EditorHostRequest[] = [];
  const outboundB: EditorHostRequest[] = [];
  const makeApi = (outbound: EditorHostRequest[]) => ({
    postMessage: (message: EditorHostRequest) => { outbound.push(message); },
    getState: () => undefined,
    setState: () => undefined,
  });
  const first = new RemoteDocument("board", opened.document.getSnapshot(), initial, makeApi(outboundA));
  const second = new RemoteDocument("board", opened.document.getSnapshot(), initial, makeApi(outboundB));
  const authority = createBrowserSession(initial);
  const broadcast: BrowserStatePatch[] = [];
  authority.subscribe((update) => { broadcast.push(update); });

  const marks = ["village.tst"];
  first.browserSession.update({ selection, autotileMarks: marks });
  equal(outboundA.length, 1);
  ok(isEditorHostRequest(outboundA[0]));
  equal(outboundA[0]?.type, "browser-context");
  if (outboundA[0]?.type !== "browser-context") throw new Error("selection and marks patch was not sent");
  deepEqual(outboundA[0].changes, [{ field: "selection", value: selection }, { field: "autotileMarks", value: marks }]);
  applyPatch(authority, outboundA[0].changes);
  deepEqual(broadcast, [[{ field: "selection", value: selection }, { field: "autotileMarks", value: marks }]]);

  // B's scroll event races the delayed selection and mark broadcast from A; a full-state message would erase its local scroll.
  second.browserSession.update({ scrollTop: 240 });
  equal(outboundB.length, 1);
  if (outboundB[0]?.type !== "browser-context") throw new Error("scroll patch was not sent");
  deepEqual(outboundB[0].changes, [{ field: "scrollTop", value: 240 }]);
  second.receive({ type: "browser-state", changes: broadcast[0]! });
  deepEqual(second.browserSession.getSnapshot(), { selection, path: null, scrollTop: 240, autotileMarks: marks, futureField: "preserved" });

  // Deliver B's delayed scroll to the host and its broadcast back to A: all fields survive independent delivery.
  applyPatch(authority, outboundB[0].changes);
  first.receive({ type: "browser-state", changes: broadcast[1]! });
  deepEqual(authority.getSnapshot(), { selection, path: null, scrollTop: 240, autotileMarks: marks, futureField: "preserved" });
  deepEqual(first.browserSession.getSnapshot(), authority.getSnapshot());

  ok(isEditorHostRequest({ type: "browser-context", changes: [{ field: "scrollTop", value: 5 }], futureField: "also preserved" }));
  ok(isEditorHostRequest({ type: "browser-context", changes: [{ field: "autotileMarks", value: ["village.tst"] }] }));
  equal(isEditorHostRequest({ type: "browser-context", changes: [{ field: "autotileMarks", value: ["../outside.tst"] }] }), false);
  equal(isEditorHostRequest({ type: "browser-context", changes: [{ field: "autotileMarks", value: ["image.png"] }] }), false);
  equal(isEditorHostRequest({ type: "browser-context", state: { selection: null, path: null, scrollTop: 5 } }), false);
});

function applyPatch(session: ReturnType<typeof createBrowserSession>, changes: BrowserStatePatch): void {
  const update: { -readonly [Key in keyof BrowserState]?: BrowserState[Key] } = {};
  for (const change of changes) {
    if (change.field === "selection") update.selection = change.value;
    else if (change.field === "path") update.path = change.value;
    else if (change.field === "autotileMarks") update.autotileMarks = change.value;
    else update.scrollTop = change.value;
  }
  session.update(update);
}

test("the bridge accepts a stamp selection only with a positive whole size, so the browser never offers an empty bitmap as one", () => {
  const stamp = (value: unknown) => isEditorHostRequest({ type: "browser-context", changes: [{ field: "selection", value: { ...selection, kind: "bitmaps", boardTile: null, stamp: value } }] });
  ok(stamp({ width: 2, height: 1 }));
  ok(stamp(null));
  for (const bad of [{ width: 0, height: 0 }, { width: 2, height: 0 }, { width: -1, height: 1 }, { width: 1.5, height: 1 }, { width: "2", height: 1 }, {}, 2]) {
    equal(stamp(bad), false, JSON.stringify(bad));
  }
});

test("a webview answers the extension host's settle request only after every edit it accepted has been handed over (#2613)", async () => {
  const boardBytes = new Uint8Array(readFileSync(new URL("../../../docs/spec/examples/versions/board/board_minor4.brd", import.meta.url)));
  const storage = createMemoryPlatformServices({ files: { "Boards/village.brd": boardBytes } });
  const opened = createBoardDocument(storage.fs, createDocumentIdentity("shared-project", "Boards/village.brd"), boardBytes);
  ok(opened.ok);
  const outbound: EditorHostRequest[] = [];
  const remote = new RemoteDocument("board", opened.document.getSnapshot(), { selection: null, path: null, scrollTop: 0, autotileMarks: [] }, {
    postMessage: (message) => { outbound.push(message); },
    getState: () => undefined,
    setState: () => undefined,
  });
  ok(isEditorHostRequest({ type: "settled", requestId: "settle-1" }));
  equal(isEditorHostRequest({ type: "settled" }), false, "an answer names the request it answers");

  // A view holds an edit it has not handed over yet.
  const tracker = createEditTracker();
  remote.pendingEdits.register(tracker);
  const handed = tracker.begin();
  remote.receive({ type: "settle", requestId: "settle-1" });
  await Promise.resolve();
  await Promise.resolve();
  // `deepEqual` narrows its first argument, so the sent messages are read through a call.
  const sent = (): readonly EditorHostRequest[] => [...outbound];
  deepEqual(sent(), [], "the host is not told the webview is settled while an edit is still held");

  handed();
  for (let turn = 0; turn < 5; turn += 1) await Promise.resolve();
  deepEqual(sent(), [{ type: "settled", requestId: "settle-1" }]);

  // With nothing held, the answer is immediate, once per request.
  remote.receive({ type: "settle", requestId: "settle-2" });
  for (let turn = 0; turn < 5; turn += 1) await Promise.resolve();
  deepEqual(sent().map((message) => message.type === "settled" ? message.requestId : message.type), ["settle-1", "settle-2"]);
});
test("a tileset art bridge rejects a transform sent from a stale clean-reload snapshot", async () => {
  const detail = tilesetDetail(3);
  ok(detail);
  const makeBytes = (seed: number): Uint8Array => {
    const pixels = new Uint8Array(detail.size * detail.size * detail.bytesPerPixel);
    for (let index = 0; index < pixels.length; index += 1) pixels[index] = (index + seed) % 254;
    const written = writeTileset({ version: 20, detail, tiles: [{ pixels }], residue: new Uint8Array() });
    ok(written.ok);
    return written.value;
  };
  const path = "Tiles/stale-art.tst";
  const identity = createDocumentIdentity("memory-project", path);
  const initialBytes = makeBytes(1);
  const replacementBytes = makeBytes(73);
  const storage = createMemoryPlatformServices({ files: { [path]: initialBytes } });
  const opened = createTilesetArtDocument(storage.fs, identity, initialBytes);
  ok(opened.ok);
  const document = opened.document;
  const outbound: EditorHostRequest[] = [];
  const remote = new RemoteDocument("tileset", document.getSnapshot(), { selection: null, path: null, scrollTop: 0, autotileMarks: [] }, {
    postMessage: (message) => { outbound.push(message); },
    getState: () => undefined,
    setState: () => undefined,
  });
  const initialRevision = (remote.getSnapshot() as TilesetArtSnapshot).revision;
  ok((await storage.fs.writeProject(identity.projectId, path, replacementBytes)).ok);
  equal(await document.checkExternal(), "reloaded");
  ok(document.getSnapshot().revision !== initialRevision);
  equal((remote.getSnapshot() as TilesetArtSnapshot).revision, initialRevision, "the webview has not received the reload snapshot yet");

  const command = { type: "transform-tileset-pixels", tile: 0, operation: { type: "transform", transform: "rotate-90-clockwise" } } as const;
  const pending = remote.apply(command, { expectedRevision: (remote.getSnapshot() as TilesetArtSnapshot).revision });
  const request = outbound[0];
  ok(isEditorHostRequest(request));
  if (request.type !== "edit") throw new Error("the artwork transform did not cross the bridge as an edit request");
  equal(request.expectedRevision, initialRevision, "the existing edit request carries the snapshot generation");

  const replies: BridgeMessage[] = [];
  const hostDocument = { model: document, didEdit: () => undefined } as unknown as BridgedDocument;
  await handleEditorHostRequest(hostDocument, request, (message) => { replies.push(message); });
  const reply = replies[0];
  if (reply?.type !== "edit-result") throw new Error("the host did not return an edit result");
  remote.receive(reply);
  const result = await pending;
  ok(!result.ok, "the host refuses the stale generation");
  deepEqual(document.serialize(), replacementBytes, "the external replacement is not overwritten");
});
