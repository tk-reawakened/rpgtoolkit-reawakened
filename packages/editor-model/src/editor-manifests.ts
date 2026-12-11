/**
 * The editor-view half of the document-kind registry (ADR 0026 decision 7).
 *
 * A kind says which editor view edits it (`DocumentKind.editorView`); this table says what that view is, in one place,
 * so no host keeps its own list of view types or kinds. The VS Code extension manifest's `customEditors` entries and
 * `onCustomEditor:` activation events are generated from here by `tools/editor-manifests/generate.mjs`.
 *
 * The `customEditor` strings are the VS Code extension's contribution, kept here because the registry is their source;
 * the browser and desktop hosts use only `id` and the kind grouping. A view with `provider: "none"` is deliberate: its
 * kind is edited elsewhere (the host's text editor) or has no VS Code editor at all, and saying so lets the manifest
 * check tell "deliberately none" from "forgotten".
 *
 * This module imports nothing at runtime, so reaching it costs nothing and a build tool can read it of a plain build.
 */
import type { DocumentKind } from "./kinds.ts";

/** Who supplies the view: the binary document provider, the host's own text editor, or nobody. */
export type EditorProvider = "document" | "text" | "none";

/** The VS Code custom-editor contribution for one view. */
export interface EditorCustomEditor {
  /** The `viewType` the extension registers and the manifest selects files for. */
  readonly viewType: string;
  /** The title a person sees when the view is open. */
  readonly displayName: string;
}

/** One editor view: a group of kinds edited by the same view. */
export interface EditorViewDefinition {
  /** The host-neutral view identifier; a kind names it in `DocumentKind.editorView`. */
  readonly id: string;
  readonly provider: EditorProvider;
  /** The VS Code custom editor for this view, or `null` when it has none. */
  readonly customEditor: EditorCustomEditor | null;
}

/**
 * Every editor view, in the order the extension manifest lists them. Order is presentation only; the kinds of a view
 * follow the registry's own order.
 */
export const EDITOR_VIEWS = [
  { id: "game-settings", provider: "document", customEditor: { viewType: "tkr.gameSettings", displayName: "RPG Toolkit Game Settings" } },
  { id: "board", provider: "document", customEditor: { viewType: "tkr.board", displayName: "RPG Toolkit Board Editor" } },
  { id: "tileset", provider: "document", customEditor: { viewType: "tkr.tileset", displayName: "Reawakened Tileset Artwork Prototype" } },
  { id: "tile-bitmap", provider: "document", customEditor: { viewType: "tkr.tileBitmap", displayName: "RPG Toolkit Tile Bitmap Editor" } },
  { id: "animation", provider: "document", customEditor: { viewType: "tkr.animation", displayName: "RPG Toolkit Animation Editor" } },
  { id: "battle-data", provider: "document", customEditor: { viewType: "tkr.battleData", displayName: "RPG Toolkit Battle Data Editor" } },
  { id: "font", provider: "document", customEditor: { viewType: "tkr.font", displayName: "RPG Toolkit Bitmap Font Editor" } },
  { id: "native-clip", provider: "text", customEditor: { viewType: "tkr.nativeClip", displayName: "RPG Toolkit Native Animation Clip" } },
  { id: "artwork-source", provider: "text", customEditor: { viewType: "tkr.artworkSource", displayName: "RPG Toolkit Native Artwork Source" } },
  { id: "native-scene", provider: "text", customEditor: { viewType: "tkr.nativeScene", displayName: "RPG Toolkit Native Scene Terrain" } },
  { id: "native-geometry", provider: "text", customEditor: { viewType: "tkr.nativeGeometry", displayName: "RPG Toolkit Native Collision and Walk-behind" } },
  // Browser-only views: no VS Code custom editor, declared so the check can tell them from a forgotten entry.
  { id: "tile-animation", provider: "none", customEditor: null },
  { id: "program", provider: "none", customEditor: null },
] as const satisfies readonly EditorViewDefinition[];

/** The identifier of a registered editor view. A kind's `editorView` is one of these. */
export type EditorViewId = (typeof EDITOR_VIEWS)[number]["id"];

type ViewWithEditor = Extract<(typeof EDITOR_VIEWS)[number], { readonly customEditor: EditorCustomEditor }>;

/** The `viewType` of a view that has a VS Code custom editor. */
export type DocumentViewType = ViewWithEditor["customEditor"]["viewType"];

/** One view with the kinds that name it, as a host and the manifest generator consume it. */
export interface EditorViewManifest {
  readonly id: EditorViewId;
  readonly provider: EditorProvider;
  readonly customEditor: EditorCustomEditor | null;
  /**
   * The registered kind identifiers this view's custom editor serves, in registry order: the kinds that name the view
   * and do not opt out with `vsCodeManifest: "none"`.
   */
  readonly kinds: readonly string[];
  /** Those kinds' claimed extensions, in registry order; the manifest's file selectors. */
  readonly extensions: readonly string[];
}

/** The view definition for `id`, or `null` when the table has no such view. */
export function editorViewDefinition(id: string): EditorViewDefinition | null {
  return EDITOR_VIEWS.find((view) => view.id === id) ?? null;
}

/** The VS Code view type of a view that must have one; a missing row is a programming error, so this throws. */
export function customEditorViewType(id: EditorViewId): string {
  const view = editorViewDefinition(id);
  if (view === null || view.customEditor === null) throw new Error(`Editor view ${id} has no VS Code custom editor.`);
  return view.customEditor.viewType;
}

/** The custom-editor view types served by `provider`, in manifest order. */
export function customEditorViewTypes(kinds: readonly DocumentKind[], provider: Exclude<EditorProvider, "none">): readonly string[] {
  return editorViewManifests(kinds).flatMap((view) =>
    view.provider === provider && view.customEditor !== null ? [view.customEditor.viewType] : []);
}

/**
 * Project the kind registry onto its editor views: one manifest per table row, in table order, each carrying the kinds
 * that name it. A kind that names no registered view is left out here and reported by `editorViewProblems`, so a caller
 * that projects first never invents a view.
 */
export function editorViewManifests(
  kinds: readonly DocumentKind[],
  views: readonly EditorViewDefinition[] = EDITOR_VIEWS,
): readonly EditorViewManifest[] {
  return views.map((view) => {
    const named = kinds.filter((kind) => kind.editorView === view.id && kind.vsCodeManifest !== "none");
    return {
      id: view.id as EditorViewId,
      provider: view.provider,
      customEditor: view.customEditor,
      kinds: named.map((kind) => kind.id),
      extensions: named.flatMap((kind) => kind.extensions),
    };
  });
}

/** What is wrong with a registry's editor views. The real registry returns none. */
export interface EditorViewProblem {
  readonly code:
    | "duplicate-kind"
    | "duplicate-extension"
    | "unknown-view"
    | "duplicate-view-type"
    | "provider-without-editor"
    | "editor-without-provider"
    | "unnecessary-manifest-exception";
  /** Enough to find the offender without reading the table. */
  readonly detail: string;
}

/** Every kind must name a view that exists, every view that has a provider has an editor, and nothing is claimed twice. */
export function editorViewProblems(
  kinds: readonly DocumentKind[],
  views: readonly EditorViewDefinition[] = EDITOR_VIEWS,
): readonly EditorViewProblem[] {
  const problems: EditorViewProblem[] = [];
  const kindIds = new Set<string>();
  const extensions = new Map<string, string>();
  const viewIds = new Set<string>();
  const viewTypes = new Map<string, string>();

  for (const kind of kinds) {
    if (kindIds.has(kind.id)) problems.push({ code: "duplicate-kind", detail: kind.id });
    kindIds.add(kind.id);
    for (const extension of kind.extensions) {
      const owner = extensions.get(extension);
      if (owner !== undefined) problems.push({ code: "duplicate-extension", detail: `${extension} is claimed by ${owner} and ${kind.id}` });
      else extensions.set(extension, kind.id);
    }
  }

  for (const view of views) {
    if (viewIds.has(view.id)) problems.push({ code: "unknown-view", detail: `${view.id} is declared twice` });
    viewIds.add(view.id);
    if (view.provider === "none") {
      if (view.customEditor !== null) problems.push({ code: "editor-without-provider", detail: view.id });
      continue;
    }
    if (view.customEditor === null) {
      problems.push({ code: "provider-without-editor", detail: `${view.id} is served by ${view.provider} but has no custom editor` });
      continue;
    }
    const owner = viewTypes.get(view.customEditor.viewType);
    if (owner !== undefined) problems.push({ code: "duplicate-view-type", detail: `${view.customEditor.viewType} is used by ${owner} and ${view.id}` });
    else viewTypes.set(view.customEditor.viewType, view.id);
  }

  for (const kind of kinds) {
    if (!viewIds.has(kind.editorView)) problems.push({ code: "unknown-view", detail: `${kind.id} names ${kind.editorView}` });
    if (kind.vsCodeManifest === "none" && editorViewDefinition(kind.editorView)?.customEditor == null) {
      problems.push({ code: "unnecessary-manifest-exception", detail: `${kind.id} opts out of a manifest its view does not have` });
    }
  }
  return problems;
}
