import { defineCommands } from "./command-definitions.ts";

export interface BoardSettingsActions {
  readonly editable: boolean;
  readonly canDiscard: boolean;
  readonly canReturn: boolean;
  readonly canSetInitial: boolean;
  readonly confirming: boolean;
  apply(): void;
  discard(): void;
  pickStart(): void;
  applyStart(): void;
  returnToOrigin(): void;
  confirmInitial(): void;
  cancelInitial(): void;
  setInitial(): void;
}

export const BOARD_SETTINGS_COMMANDS = defineCommands<BoardSettingsActions>([
  { id: "board.settings.apply", label: "Apply Board Properties", description: "Applies the drafted properties to this board. The change belongs to one Undo and is not saved yet.",
    category: "Edit", enabled: (board) => board.editable || "The board is not editable now", run: (board) => board.apply() },
  { id: "board.settings.discard", label: "Discard Board Properties Draft", description: "Replaces the fields with this board’s current properties. It does not change the board or its history.",
    category: "Edit", enabled: (board) => board.canDiscard || "There is no editable draft to discard", run: (board) => board.discard() },
  { id: "board.settings.pickStart", label: "Set Player Start on Canvas", description: "Lets you choose the spot where a new game begins. The next board-cell click sets the start for that board; Escape cancels.",
    category: "Edit", enabled: (board) => board.editable || "The board is not editable now", run: (board) => board.pickStart() },
  { id: "board.settings.applyStart", label: "Apply Player Start", description: "Uses the entered column, row and layer for this board’s player start. Indices begin at one. Nothing is written until Save.",
    category: "Edit", enabled: (board) => board.editable || "The board is not editable now", run: (board) => board.applyStart() },
  { id: "board.settings.confirmInitial", label: "Confirm Initial Board", description: "Changes the owning game’s startup board to this board. Save that game file separately.",
    category: "Edit", enabled: (board) => board.confirming && board.canSetInitial || "There is no initial board confirmation", run: (board) => board.setInitial() },
  { id: "board.settings.cancelInitial", label: "Cancel Initial Board Change", description: "Closes the confirmation. The game’s initial board is not changed.",
    category: "Edit", enabled: (board) => board.confirming || "There is no initial board confirmation", run: (board) => board.cancelInitial() },
  { id: "board.settings.return", label: "Return to Origin Board", description: "Returns to the board that opened a linked asset. It does not apply the properties draft.",
    category: "Go", enabled: (board) => board.canReturn || "This host does not offer linked returns here", run: (board) => board.returnToOrigin() },
  { id: "board.settings.setInitial", label: "Set as Initial Board", description: "Asks before changing the owning game’s initial board. The main game file is edited separately and must be saved separately.",
    category: "Edit", enabled: (board) => board.canSetInitial || "There is no editable owning game here", run: (board) => board.confirmInitial() },
]);

export interface BoardObjectActions {
  readonly editable: boolean;
  readonly validDraft: boolean;
  readonly hasDraft: boolean;
  readonly confirming: boolean;
  readonly canReturn: boolean;
  readonly canRemove: boolean;
  readonly canMoveUp: boolean;
  readonly canMoveDown: boolean;
  apply(): void;
  discard(): void;
  create(): void;
  confirmRemove(): void;
  returnToDraft(): void;
  remove(): void;
  moveUp(): void;
  moveDown(): void;
}

export const BOARD_INSPECTOR_OBJECT_COMMANDS = defineCommands<BoardObjectActions>([
  { id: "board.object.add", label: "Add Board Object", description: "Places one object of the current kind at the canvas cursor. It stays unsaved until Save.",
    category: "Edit", enabled: (board) => board.editable && !board.hasDraft || "Apply or discard the draft before adding an object", run: (board) => board.create() },
  { id: "board.object.apply", label: "Apply Board Object Draft", description: "Updates only the object the draft was made for. It refuses if the object or board changed, and does not save the file.",
    category: "Edit", enabled: (board) => board.validDraft || "Select the draft’s original object to apply it", run: (board) => board.apply() },
  { id: "board.object.discard", label: "Discard Board Object Draft", description: "Discards the unapplied draft and shows the object as it is stored now. No edit is added.",
    category: "Edit", enabled: (board) => board.hasDraft || "There is no object draft to discard", run: (board) => board.discard() },
  { id: "board.object.returnToDraft", label: "Return to Board Object Draft", description: "Selects the slot the current draft belongs to without applying the draft.",
    category: "Selection", enabled: (board) => board.canReturn || "There is no draft in another selection", run: (board) => board.returnToDraft() },
  { id: "board.object.confirmRemove", label: "Confirm Board Object Removal", description: "Removes the selected object and shifts the following legacy slots. The board is not saved.",
    category: "Edit", enabled: (board) => board.confirming && board.canRemove || "There is no current removal confirmation", run: (board) => board.confirmRemove() },
  { id: "board.object.remove", label: "Remove Board Object and Renumber", description: "Asks before removing the selected object. Later legacy slots are renumbered; Undo restores their order.",
    category: "Edit", enabled: (board) => board.canRemove || "Select an object without an unapplied draft first", run: (board) => board.remove() },
  { id: "board.object.moveUp", label: "Move Board Object Up", description: "Moves the selected object one slot earlier in the stored order. It does not move the object on the canvas.",
    category: "Edit", enabled: (board) => board.canMoveUp || "This object cannot move earlier", run: (board) => board.moveUp() },
  { id: "board.object.moveDown", label: "Move Board Object Down", description: "Moves the selected object one slot later in the stored order. It does not move the object on the canvas.",
    category: "Edit", enabled: (board) => board.canMoveDown || "This object cannot move later", run: (board) => board.moveDown() },
]);

export const BOARD_INSPECTOR_DOCK_COMMANDS = defineCommands<{ readonly hide: () => void }>([
  { id: "board.hideInspector", label: "Hide Board Inspector", description: "Folds away the board shelf, leaving the canvas and selection in place. Use Show Board Inspector to bring it back.",
    category: "View", icon: "panelClose", run: (dock) => dock.hide() },
]);

export interface BoardTileSelectionActions {
  readonly disabled: boolean;
  move(copy: boolean): void;
  erase(): void;
  clear(): void;
}

export const BOARD_TILE_SELECTION_COMMANDS = defineCommands<BoardTileSelectionActions>([
  { id: "board.tiles.move", label: "Move Selected Tiles", description: "Moves the selected tiles by the typed number of columns and rows. One board edit; one Undo takes it back, and a move off the board is refused.",
    category: "Selection", enabled: (tiles) => !tiles.disabled || "This board cannot be edited now", run: (tiles) => tiles.move(false) },
  { id: "board.tiles.copy", label: "Copy Selected Tiles", description: "Copies the selected tiles to the typed columns and rows, leaving the originals in place. One board edit; one Undo takes it back.",
    category: "Selection", enabled: (tiles) => !tiles.disabled || "This board cannot be edited now", run: (tiles) => tiles.move(true) },
  { id: "board.tiles.erase", label: "Erase Selected Tiles", description: "Erases exactly the selected tiles on the current layer. One board edit; one Undo restores them.",
    category: "Selection", enabled: (tiles) => !tiles.disabled || "This board cannot be edited now", run: (tiles) => tiles.erase() },
  { id: "board.tiles.clear", label: "Clear Tile Selection", description: "Clears which tiles are selected. It changes only the selection; the board file and the game are unchanged.",
    category: "Selection", enabled: (tiles) => !tiles.disabled || "This board cannot be edited now", run: (tiles) => tiles.clear() },
]);
