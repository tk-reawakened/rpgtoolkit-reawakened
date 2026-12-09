import { BOARD_TILE_SELECTION_COMMANDS } from "@tk-reawakened/editor-model";
import { useState } from "preact/hooks";
import { CommandButton, CommandScope, useEditorCommands } from "./command-scope.tsx";
import type { BoardTileSelection } from "./board-workspace-port.ts";

let selectionsMade = 0;

export interface BoardTileSelectionViewProps {
  readonly selection: BoardTileSelection;
  readonly disabled: boolean;
  /** The offset fields changed; the board keeps the numbers so the palette's Move and Copy Selection use them too. */
  readonly onOffset: (columns: string, rows: string) => void;
  readonly onMove: (copy: boolean) => void;
  readonly onErase: () => void;
  readonly onClear: () => void;
}

/**
 * The selected tiles, in the inspector (story 30.3): shown only while tiles are selected. It names the selected area, and
 * moves or copies it by a typed number of columns and rows, the keyboard and exact alternative to dragging. Erase and
 * Clear are here too. Each action is one board edit that one Undo takes back; Clear changes only the selection.
 */
export function BoardTileSelectionView({ selection, disabled, onOffset, onMove, onErase, onClear }: BoardTileSelectionViewProps) {
  const [ids] = useState(() => {
    selectionsMade += 1;
    return `tkr-tile-selection-${selectionsMade}`;
  });
  const commands = useEditorCommands(BOARD_TILE_SELECTION_COMMANDS, { disabled, move: onMove, erase: onErase, clear: onClear });
  const { layer, x0, y0, x1, y1, columns, rows } = selection;
  const width = x1 - x0 + 1;
  const height = y1 - y0 + 1;
  return (
    <section class="tkr-board-tile-selection" aria-labelledby={`${ids}-title`}>
      <h3 id={`${ids}-title`}>Selected tiles</h3>
      <fieldset class="tkr-board-selection" disabled={disabled}>
        <legend>Selection</legend>
        <p class="tkr-board-note" role="status">
          {`Layer ${layer + 1}, columns ${x0 + 1} to ${x1 + 1}, rows ${y0 + 1} to ${y1 + 1}`} ({width} × {height} {width * height === 1 ? "cell" : "cells"}).
        </p>
        <p class="tkr-board-note">Move or copy them by a number of cells; negative numbers go left or up.</p>
        <div class="tkr-board-selection-offset">
          <label for={`${ids}-columns`}>Columns</label>
          <input id={`${ids}-columns`} type="number" step="1" value={columns} onInput={(event) => onOffset(event.currentTarget.value, rows)} />
          <label for={`${ids}-rows`}>Rows</label>
          <input id={`${ids}-rows`} type="number" step="1" value={rows} onInput={(event) => onOffset(columns, event.currentTarget.value)} />
        </div>
        <CommandScope commands={commands} as="div" class="tkr-board-selection-actions">
          <CommandButton command="board.tiles.move" class="tkr-board-move" />
          <CommandButton command="board.tiles.copy" class="tkr-board-copy" />
          <CommandButton command="board.tiles.erase" class="tkr-board-erase-selection" />
          <CommandButton command="board.tiles.clear" class="tkr-board-clear-selection" />
        </CommandScope>
      </fieldset>
    </section>
  );
}
