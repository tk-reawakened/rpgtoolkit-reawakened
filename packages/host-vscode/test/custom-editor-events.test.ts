import { deepEqual, equal, notEqual } from "node:assert/strict";
import { test } from "node:test";
import { DOCUMENT_KINDS_BY_VIEW_TYPE, documentKindsForViewType, eventsForDocumentKind, NATIVE_ARTWORK_SOURCE_VIEW_TYPE, VIEW_TYPES } from "../src/custom-editor.ts";
import { scopeEditorHostRequest } from "../src/document-bridge.ts";

test("custom editor change notifications reach each registered view type without cross-provider leaks", () => {
  type Event = { readonly document: { readonly model: { readonly kind: string } }; readonly label: string };
  const sourceListeners: ((event: Event) => unknown)[] = [];
  const source = (listener: (event: Event) => unknown) => {
    sourceListeners.push(listener);
    return { dispose: () => { const index = sourceListeners.indexOf(listener); if (index >= 0) sourceListeners.splice(index, 1); } };
  };
  deepEqual(
    [...documentKindsForViewType("tkr.gameSettings")].sort(),
    ["character", "item", "main", "skin"],
    "the game-settings manifest provider owns .gam, .tem, .itm, and .tkrskin edits",
  );
  equal(documentKindsForViewType("tkr.tileAnimation").length, 0, "a view type nothing registers owns no kinds");
  deepEqual(
    [...VIEW_TYPES].sort(),
    ["tkr.animation", "tkr.battleData", "tkr.board", "tkr.font", "tkr.gameSettings", "tkr.tileBitmap", "tkr.tileset"],
    "the registered view types are the registry's document views, not a hand list",
  );
  deepEqual(Object.keys(DOCUMENT_KINDS_BY_VIEW_TYPE).sort(), [...VIEW_TYPES].sort(), "every registered view type has exactly one kinds entry");
  equal(NATIVE_ARTWORK_SOURCE_VIEW_TYPE, "tkr.artworkSource");
  equal(Object.prototype.hasOwnProperty.call(DOCUMENT_KINDS_BY_VIEW_TYPE, NATIVE_ARTWORK_SOURCE_VIEW_TYPE), false, "artwork source does not use binary custom-document edit events");
  const registrations = Object.entries(DOCUMENT_KINDS_BY_VIEW_TYPE);
  const received = new Map<string, Event[]>();
  const subscriptions = registrations.map(([viewType, kinds]) => eventsForDocumentKind(source, kinds)((event) => {
    const events = received.get(viewType) ?? [];
    events.push(event);
    received.set(viewType, events);
  }));
  const edits: Event[] = ["main", "character", "item", "skin", "board", "tileset", "tile-bitmap", "animation", "font", "special-move", "status-effect", "battle-background"]
    .map((kind) => ({ document: { model: { kind } }, label: `${kind} edit` }));

  for (const edit of edits) for (const listener of sourceListeners) listener(edit);
  // Native documents use VS Code's TextDocument, not this binary custom-document event stream.

  equal(sourceListeners.length, registrations.length, "each registered view type subscribes to the shared provider event");
  for (const [viewType, kinds] of registrations) {
    deepEqual(
      [...(received.get(viewType)?.map((event) => event.document.model.kind) ?? [])].sort(),
      [...kinds].sort(),
      `${viewType} receives only its manifest-selected document kinds`,
    );
  }
  equal([...received.values()].reduce((total, events) => total + events.length, 0), edits.length, "every document edit is delivered once");
  for (const subscription of subscriptions) subscription.dispose();
  equal(sourceListeners.length, 0);
});

void test("coalesced edit keys are namespaced per webview for the same document", () => {
  const edit = { type: "edit", command: { type: "edit-field" }, requestId: "edit-1", coalesce: "fight background:music:1" } as const;
  const firstView = scopeEditorHostRequest(edit, "webview:1");
  const secondView = scopeEditorHostRequest(edit, "webview:2");
  if (firstView.type !== "edit" || secondView.type !== "edit") throw new Error("edit request lost its discriminant");
  equal(firstView.coalesce, "webview:1:fight background:music:1");
  equal(secondView.coalesce, "webview:2:fight background:music:1");
  notEqual(firstView.coalesce, secondView.coalesce, "the same local gesture token from two views must produce separate native undo entries");
  const invalidEdit = { ...edit, coalesce: Symbol("invalid") } as unknown as typeof edit;
  equal(scopeEditorHostRequest(invalidEdit, "webview:1"), invalidEdit);
  equal(scopeEditorHostRequest({ type: "ready" }, "webview:1").type, "ready");
});
