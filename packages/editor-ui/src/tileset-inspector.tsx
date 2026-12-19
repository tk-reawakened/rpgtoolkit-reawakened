import { createPortal, type ComponentChildren } from "preact";

interface TilesetInspectorProps {
  readonly target: HTMLElement | undefined;
  readonly source: string;
  readonly selection: string;
  readonly tileSize: string;
  readonly sheetSize?: string;
  readonly onKeyDown?: (event: KeyboardEvent) => void;
  readonly children: ComponentChildren;
}

export function TilesetInspector({ target, source, selection, tileSize, sheetSize, onKeyDown, children }: TilesetInspectorProps) {
  const sheet = sheetSize !== undefined;
  const content = <section class={sheet ? "tkr-tileset-sheet-inspector" : "tkr-tile-inspector"} aria-label={sheet ? "Sheet selection" : "Tile tools"}
    onKeyDown={target === undefined ? undefined : onKeyDown}>
    <dl class="tkr-tileset-inspector-metadata">
      <dt>Selection</dt><dd>{selection}</dd>
      <dt>Source</dt><dd>{source}</dd>
      <dt>Tile size</dt><dd>{tileSize}</dd>
      {sheet ? <><dt>Sheet size</dt><dd>{sheetSize}</dd></> : null}
    </dl>
    {children}
  </section>;
  return target === undefined ? content : createPortal(content, target);
}
