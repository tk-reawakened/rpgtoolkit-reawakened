import { deepEqual, equal, ok } from "node:assert/strict";
import { test } from "node:test";
import { DEFAULT_EDITOR_PREFERENCES, type NativeRegionBrushCreation } from "@tk-reawakened/editor-model";
import { createBrowserSession } from "@tk-reawakened/editor-ui/browser-session";
import { platformOk } from "@tk-reawakened/platform-services";
import { RemoteDocument, isEditorHostRequest, type BridgedSnapshot, type EditorHostRequest, type VscodeApi } from "../src/document-bridge.ts";

const sourceSnapshot = {
  identity: { key: "project:Art/source.tkrart", projectId: "project", path: "Art/source.tkrart" },
} as unknown as BridgedSnapshot;

function remoteAt(revision: number, sent: EditorHostRequest[]): RemoteDocument {
  const vscode: VscodeApi = { postMessage: (message) => sent.push(message), getState: () => undefined, setState: () => undefined };
  return new RemoteDocument("artwork-source", sourceSnapshot, createBrowserSession().getSnapshot(), vscode,
    DEFAULT_EDITOR_PREFERENCES, undefined, true, [], false, revision);
}

test("native brush host requests validate expected source revision and reject foreign project paths", () => {
  ok(isEditorHostRequest({ type: "native-region-brush-create", requestId: "create-1", request: {
    frameId: "frame", regionId: "roof", fileName: "roof-brush", expectedRevision: 17,
  } }));
  equal(isEditorHostRequest({ type: "native-region-brush-create", requestId: "create-2", request: {
    frameId: "frame", regionId: "roof", fileName: "roof-brush", expectedRevision: -1,
  } }), false);
  ok(isEditorHostRequest({ type: "native-region-brush-select", requestId: "select-1", tilesetPath: "Art/Roof.tkrtst" }));
  equal(isEditorHostRequest({ type: "native-region-brush-select", requestId: "select-2", tilesetPath: "../Other/Roof.tkrtst" }), false);
  equal(isEditorHostRequest({ type: "native-region-brush-select", requestId: "select-3", tilesetPath: "/Other/Roof.tkrtst" }), false);
});

test("native brush create RPC carries the actual current source edit revision", async () => {
  const sent: EditorHostRequest[] = [];
  const document = remoteAt(17, sent);
  const authoring = document.nativeRegionBrushAuthoring;
  if (authoring === undefined) throw new Error("The live artwork source did not expose native brush authoring.");
  const controller = new AbortController();
  const result = authoring.create({ frameId: "frame", regionId: "roof", fileName: "roof-brush", expectedRevision: authoring.revision() }, controller.signal);
  equal(authoring.revision(), 17);
  equal(sent.length, 1);
  const request = sent[0];
  if (request?.type !== "native-region-brush-create") throw new Error("Native brush create request was not sent.");
  deepEqual(request.request, { frameId: "frame", regionId: "roof", fileName: "roof-brush", expectedRevision: 17 });
  let settled = false;
  void result.then(() => { settled = true; });
  controller.abort();
  const cancel = sent[1];
  if (cancel?.type !== "native-region-brush-cancel") throw new Error("Native brush cancellation was not sent.");
  if (!isEditorHostRequest(cancel)) throw new Error("Native brush cancellation did not pass the host request validator.");
  equal(cancel.requestId, request.requestId);
  await Promise.resolve();
  equal(settled, false, "an abort must not discard a host-side durable creation receipt");
  const receipt = {
    tilesetPath: "Tiles/roof-brush.tkrtst", artworkPath: "Tiles/roof-brush/source.tkrart", width: 1, height: 1,
    checkpoint: {
      schema: 3, writeMode: "create-only", creationPolicy: "native-region-brush", id: "group",
      reason: "before-wizard", time: "2026-12-03T00:00:00.000Z", name: null, restores: null, files: [], uncovered: [],
    },
  } satisfies NativeRegionBrushCreation;
  const outcome = platformOk(receipt);
  document.receive({ type: "native-region-brush-create-result", requestId: request.requestId, result: outcome });
  deepEqual(await result, outcome);
});

test("a newer actual document revision cancels an in-flight native brush create without losing its result", async () => {
  const sent: EditorHostRequest[] = [];
  const document = remoteAt(23, sent);
  const authoring = document.nativeRegionBrushAuthoring;
  if (authoring === undefined) throw new Error("The live artwork source did not expose native brush authoring.");
  const result = authoring.create({ frameId: "frame", regionId: "roof", fileName: "roof-brush", expectedRevision: 23 }, new AbortController().signal);
  document.receive({ type: "document-revision", revision: 24 });
  equal(authoring.revision(), 24);
  const cancel = sent[1];
  if (cancel?.type !== "native-region-brush-cancel") throw new Error("Revision change did not cancel the native brush request.");
  const create = sent[0];
  if (create?.type !== "native-region-brush-create") throw new Error("Native brush create request was not sent.");
  equal(cancel.requestId, create.requestId);
  const failure = { ok: false as const, error: { code: "unavailable" as const, message: "The source changed after the partial write." } };
  document.receive({ type: "native-region-brush-create-result", requestId: create.requestId, result: failure });
  deepEqual(await result, failure);
});

