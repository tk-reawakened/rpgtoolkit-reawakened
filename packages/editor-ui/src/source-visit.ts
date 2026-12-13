/**
 * The explicit contract for opening an artwork source in its own editor from a shared view (the tileset browser, an
 * animation's frame image, a terrain scene's owner). The path names the registered kind through the document-kind
 * registry, so a later editor adds its own target to this shape instead of a second host table or a kind-specific button.
 */

/** Read-only placement context captured when a board opens its tile artwork. */
export interface BoardArtworkVisitContext {
  readonly boardPath: string;
  readonly layer: number;
  readonly tileLabel: string;
  readonly focus: { readonly x: number; readonly y: number };
  readonly selection: { readonly x0: number; readonly y0: number; readonly x1: number; readonly y1: number } | null;
  /** Exact matching placement count in this board, plus a bounded row-major prefix for display. Not project-wide. */
  readonly knownPlacements: {
    readonly count: number;
    readonly entries: readonly { readonly x: number; readonly y: number; readonly layer: number; readonly selected: boolean }[];
  };
  readonly neighbours: readonly {
    readonly x: number;
    readonly y: number;
    readonly reference: string | null;
    readonly selected: boolean;
  }[];
}

export interface SourceVisit {
  /** The project-relative path of the source file. */
  readonly path: string;
  /**
   * What the editor should select, in the registered kind's own numbering: a tileset's tile is one-based, as tile numbers
   * are everywhere in the editor. `null` selects nothing, for a whole-file source such as a tile bitmap.
   */
  readonly tile: number | null;
  /** The board placement that led to this artwork, or `null` when opened without board context. */
  readonly context: BoardArtworkVisitContext | null;
}
