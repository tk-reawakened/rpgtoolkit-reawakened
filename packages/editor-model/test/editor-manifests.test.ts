// The editor-view projection of the kind registry (ADR 0026 decision 7, #2495). The registry is the one source of truth
// for which view edits a kind and what the VS Code extension manifest ships; these tests prove the projection covers every
// kind exactly once and that a new kind flows through without a hand edit anywhere.
import { deepEqual, equal, ok } from "node:assert/strict";
import { test } from "node:test";
import {
  DOCUMENT_KINDS,
  EDITOR_VIEWS,
  customEditorViewType,
  customEditorViewTypes,
  editorViewManifests,
  editorViewProblems,
  kindById,
  type DocumentKind,
} from "../src/index.ts";

test("the real registry's editor views are consistent", () => {
  deepEqual(editorViewProblems(DOCUMENT_KINDS), []);
});

test("every registered kind is carried by exactly one view or opts out of the manifest", () => {
  const views = editorViewManifests(DOCUMENT_KINDS);
  const carried = views.flatMap((view) => view.kinds);
  equal(carried.length, new Set(carried).size, "no kind is carried twice");
  const optedOut = DOCUMENT_KINDS.filter((kind) => kind.vsCodeManifest === "none").map((kind) => kind.id);
  deepEqual(
    [...carried, ...optedOut].sort(),
    DOCUMENT_KINDS.map((kind) => kind.id).sort(),
    "every kind is either in one view's manifest or explicitly outside it",
  );
});

test("the game-settings manifest still serves the same files it shipped before the projection", () => {
  const view = editorViewManifests(DOCUMENT_KINDS).find((entry) => entry.id === "game-settings");
  ok(view !== undefined);
  deepEqual([...view.kinds].sort(), ["character", "item", "main", "skin"], "the enemy stays out: the extension has never selected .ene");
  deepEqual([...view.extensions].sort(), [".gam", ".itm", ".tem", ".tkrskin"]);
});

test("a kind added to the registry reaches its view without editing the view table or a host", () => {
  const template = kindById("main");
  ok(template !== null);
  const fixture: DocumentKind = { ...template, id: "fixture-document", extensions: [".fix"], label: "Fixture document" };
  const withFixture = editorViewManifests([...DOCUMENT_KINDS, fixture]);
  const view = withFixture.find((entry) => entry.id === "game-settings");
  ok(view !== undefined);
  ok(view.kinds.includes("fixture-document"));
  ok(view.extensions.includes(".fix"));
  // The projection is a function of the kinds alone: no list in a host or in the table changed.
  deepEqual(editorViewProblems([...DOCUMENT_KINDS, fixture]), []);
});

test("a kind naming a view the table no longer has is a reported problem, not a silent omission", () => {
  const withoutFont = EDITOR_VIEWS.filter((view) => view.id !== "font");
  deepEqual(editorViewProblems(DOCUMENT_KINDS, withoutFont), [{ code: "unknown-view", detail: "font names font" }]);
  // And the projection over that table leaves that kind out rather than inventing a row for it.
  ok(!editorViewManifests(DOCUMENT_KINDS, withoutFont).some((view) => view.id === "font"));
});

test("two kinds may not claim one extension, and an unnecessary manifest opt-out is reported", () => {
  const main = kindById("main");
  ok(main !== null);
  const copy: DocumentKind = { ...main, id: "copy-of-main" };
  ok(editorViewProblems([...DOCUMENT_KINDS, copy]).some((problem) => problem.code === "duplicate-extension"));

  const redundant: DocumentKind = { ...main, id: "redundant", extensions: [".rnd"], editorView: "program", vsCodeManifest: "none" };
  ok(editorViewProblems([...DOCUMENT_KINDS, redundant]).some((problem) => problem.code === "unnecessary-manifest-exception"));
});

test("the view types the host registers are the ones the manifest can select", () => {
  deepEqual(customEditorViewTypes(DOCUMENT_KINDS, "document"), [
    "tkr.gameSettings",
    "tkr.board",
    "tkr.tileset",
    "tkr.tileBitmap",
    "tkr.animation",
    "tkr.battleData",
    "tkr.font",
  ]);
  equal(customEditorViewType("artwork-source"), "tkr.artworkSource");
  deepEqual(
    editorViewManifests(DOCUMENT_KINDS).filter((view) => view.customEditor === null).map((view) => view.id),
    ["tile-animation", "program"],
    "browser-only views are declared, so the check can tell them from a forgotten entry",
  );
});
