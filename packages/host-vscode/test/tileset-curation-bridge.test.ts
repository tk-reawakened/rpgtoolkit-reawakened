import { deepEqual, equal, match, ok } from "node:assert/strict";
import { test } from "node:test";
import type { CurationSnapshot } from "@tk-reawakened/editor-model";
import { platformError, type PlatformResult } from "@tk-reawakened/platform-services";
import { handleTilesetCurationBridgeRequest, parseTilesetCurationBridgeRequest } from "../src/tileset-curation-bridge.ts";

const request = { type: "tileset-curation", requestId: "c1", request: { action: "open", path: "Tiles/Stone.tst" } } as const;

test("curation bridge accepts complete requests and rejects malformed union members and paths", () => {
  deepEqual(parseTilesetCurationBridgeRequest(request), request);
  ok(parseTilesetCurationBridgeRequest({ type: "tileset-curation", requestId: "c2", request: { action: "confirm", reviewId: "review", acknowledgeIndices: true, acknowledgeFootprint: false, acknowledgeNonAtomic: true } }));
  for (const action of ["accept-insertion", "cancel-insertion"] as const) {
    const message = { type: "tileset-curation", requestId: "preview", request: { action } };
    deepEqual(parseTilesetCurationBridgeRequest(message), message);
  }
  const page = { type: "tileset-curation", requestId: "preview-page", request: { action: "insertion-preview-page", start: 64 } };
  deepEqual(parseTilesetCurationBridgeRequest(page), page);
  for (const start of [undefined, null, -1, 0, 1.5, "64", Number.NaN]) {
    equal(parseTilesetCurationBridgeRequest({ ...page, request: { action: "insertion-preview-page", start } }), null);
  }
  equal(parseTilesetCurationBridgeRequest({ type: "tileset-curation", requestId: "c3", request: { action: "open", path: "../Tiles/Stone.tst" } }), null);
  equal(parseTilesetCurationBridgeRequest({ type: "tileset-curation", requestId: "c4", request: { action: "open", path: "/Tiles/Stone.tst" } }), null);
  equal(parseTilesetCurationBridgeRequest({ type: "tileset-curation", requestId: "c5", request: { action: "open", path: "Tiles\\Stone.tst" } }), null);
  equal(parseTilesetCurationBridgeRequest({ type: "tileset-curation", requestId: "c6", request: { action: "choose", pane: "third", path: null, discardDraft: false } }), null);
  equal(parseTilesetCurationBridgeRequest({ type: "tileset-curation", requestId: "c7", request: { action: "display", columns: 33 } }), null);
  equal(parseTilesetCurationBridgeRequest({ type: "tileset-curation", requestId: "c8", request: { action: "recover", groupId: "g", mode: "inverse", repairPaths: ["../x.tst"], adoptPaths: [] } }), null);
  equal(parseTilesetCurationBridgeRequest({ type: "tileset-curation", requestId: "c9", request: { action: "operate", operation: { kind: "export-gph", destination: "Tiles/Stone.tst" } } }), null);
  equal(parseTilesetCurationBridgeRequest({ type: "tileset-curation", requestId: "c10", request: { action: "not-an-action" } }), null);
});

test("malformed recognized curation requests settle by id without dispatching a draft mutation", async () => {
  let dispatches = 0;
  const port = {
    async dispatch(): Promise<PlatformResult<CurationSnapshot>> {
      dispatches += 1;
      return platformError("unavailable", "Should not be dispatched");
    },
  };
  const duplicate = { action: "operate", operation: { kind: "duplicate", position: 1, newTilePath: "" } };
  const emptyWildcard = { action: "operate", operation: { kind: "import-gph", position: 1, wildcard: "" } };
  for (const [index, fields] of [duplicate, emptyWildcard, null, undefined].entries()) {
    const requestId = `malformed-${index}`;
    const reply = await handleTilesetCurationBridgeRequest({ type: "tileset-curation", requestId, request: fields }, port);
    ok(reply !== null && !reply.result.ok);
    equal(reply.requestId, requestId);
    equal(reply.result.error.code, "invalid-request");
    match(reply.result.error.message, /required fields|invalid values/);
  }
  for (const unsafe of [
    { ...request, type: "unknown" },
    { ...request, requestId: "" },
    { ...request, requestId: 9 },
    { type: request.type, request: duplicate },
  ]) equal(await handleTilesetCurationBridgeRequest(unsafe, port), null);
  equal(dispatches, 0);
});

test("curation bridge drops replies after disposal", async () => {
  let dispatches = 0;
  let current = true;
  let complete!: (result: PlatformResult<CurationSnapshot>) => void;
  const port = {
    dispatch: (): Promise<PlatformResult<CurationSnapshot>> => {
      dispatches += 1;
      return new Promise((resolve) => { complete = resolve; });
    },
  };
  equal(dispatches, 0);
  const response = handleTilesetCurationBridgeRequest(request, port, () => current);
  equal(dispatches, 1);
  current = false;
  complete(platformError("unavailable", "disposed"));
  equal(await response, null);
});
