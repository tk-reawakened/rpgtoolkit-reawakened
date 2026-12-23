import { defineCommands, type CommandDefinition } from "./command-definitions.ts";

export interface BoardSettingsActions {
  readonly editable: boolean;
  readonly canDiscard: boolean;
  readonly canReturn: true | string;
  readonly canSetInitial: true | string;
  readonly confirming: boolean;
  readonly openReferenceEnabled: true | string;
  /** Whether a picture picker is available for the background image; a sentence when it is not. */
  readonly backgroundPicker: true | string;
  /** Whether the host can make a new bitmap; a sentence when it cannot. */
  readonly backgroundCreator: true | string;
  /** Whether Open can show the stored background image; a sentence when it cannot. */
  readonly backgroundOpen: true | string;
  apply(): void;
  discard(): void;
  pickStart(): void;
  applyStart(): void;
  returnToOrigin(): void;
  confirmInitial(): void;
  cancelInitial(): void;
  setInitial(): void;
  openReference(): void;
  chooseBackground(): void;
  createBackground(): void;
  openBackground(): void;
}

export const BOARD_SETTINGS_COMMANDS = defineCommands<BoardSettingsActions>([
  { id: "board.settings.apply", label: "Apply Board Properties", description: "Applies the drafted properties to this board. The change belongs to one Undo and is not saved yet.",
    category: "Edit", enabled: (board) => board.editable || "Board not editable", run: (board) => board.apply() },
  { id: "board.settings.discard", label: "Discard Board Properties Draft", description: "Replaces the fields with this board’s current properties. It does not change the board or its history.",
    category: "Edit", enabled: (board) => board.canDiscard || "No editable draft", run: (board) => board.discard() },
  { id: "board.settings.pickStart", label: "Set Player Start on Canvas", description: "Lets you choose the spot where a new game begins. The next board-cell click sets the start for that board; Escape cancels.",
    category: "Edit", enabled: (board) => board.editable || "Board not editable", run: (board) => board.pickStart() },
  { id: "board.settings.applyStart", label: "Apply Player Start", description: "Uses the entered column, row and layer for this board’s player start. Indices begin at one. Nothing is written until Save.",
    category: "Edit", enabled: (board) => board.editable || "Board not editable", run: (board) => board.applyStart() },
  { id: "board.settings.confirmInitial", label: "Confirm Initial Board", description: "Changes the owning game’s startup board to this board. Save that game file separately.",
    category: "Edit", enabled: (board) => board.confirming ? board.canSetInitial : "There is no initial board confirmation", run: (board) => board.setInitial() },
  { id: "board.settings.cancelInitial", label: "Cancel Initial Board Change", description: "Closes the confirmation. The game’s initial board is not changed.",
    category: "Edit", enabled: (board) => board.confirming || "There is no initial board confirmation", run: (board) => board.cancelInitial() },
  { id: "board.settings.return", label: "Return to Origin Board", description: "Returns to the board that opened a linked asset. It does not apply the properties draft.",
    category: "Go", enabled: (board) => board.canReturn, run: (board) => board.returnToOrigin() },
  { id: "board.settings.setInitial", label: "Set as Initial Board", description: "Asks before changing the owning game’s initial board. The main game file is edited separately and must be saved separately.",
    category: "Edit", enabled: (board) => board.canSetInitial, run: (board) => board.confirmInitial() },
  { id: "board.settings.openReference", label: "Open Board Reference", description: "Opens the board link or thread program you last focused in its own editor tab, returning to this board. A cancelled visit changes nothing.",
    category: "Edit", enabled: (board) => board.openReferenceEnabled, run: (board) => board.openReference() },
  { id: "board.settings.chooseBackground", label: "Choose Background Image", description: "Pick the picture drawn behind this board's tiles. Choosing changes the settings draft only; the board's picture and file change when you apply, and cancelling changes nothing.",
    category: "Edit", enabled: (board) => board.backgroundPicker, run: (board) => board.chooseBackground() },
  { id: "board.settings.createBackground", label: "New Background Image", description: "Make a new bitmap through this host's New command and use it as this board's background picture. A cancelled or failed creation attaches nothing; the settings change when you apply.",
    category: "Edit", enabled: (board) => board.backgroundCreator, run: (board) => board.createBackground() },
  { id: "board.settings.openBackground", label: "Open Background Image", description: "Open the stored background picture in its own editor tab and return to this board. It does not apply the settings draft or change the board.",
    category: "Edit", enabled: (board) => board.backgroundOpen, run: (board) => board.openBackground() },
]);

/** What one board reference row can do now; `enabled` is a sentence when it cannot. */
export interface BoardReferenceCommandState {
  readonly choose: { readonly enabled: true | string; readonly run: () => void };
  readonly create: { readonly enabled: true | string; readonly run: () => void };
  readonly open: { readonly enabled: true | string; readonly run: () => void };
}

/** The reference rows the board inspector can show. */
export type BoardReferenceRow = "program" | "item" | "activationProgram" | "multitaskProgram" | "image";

export interface BoardObjectActions {
  readonly editable: boolean;
  readonly validDraft: boolean;
  /** The selected object is in a group locked in the scene outline, so it cannot be changed. */
  readonly locked: boolean;
  readonly hasDraft: boolean;
  /** Whether an edit is being stored now, so the draft can be neither applied nor discarded. */
  readonly saving: boolean;
  /** The draft belongs to the object that is selected now. */
  readonly draftSelected: true | string;
  readonly confirming: boolean;
  readonly canReturn: true | string;
  readonly canRemove: boolean;
  readonly canMoveUp: boolean;
  readonly canMoveDown: boolean;
  readonly references: Readonly<Record<BoardReferenceRow, BoardReferenceCommandState>>;
  /** The board exit a program region's inline source names, when the inspector shows it as fields (story 30.5). */
  readonly exit: {
    readonly openDestination: { readonly enabled: true | string; readonly run: () => void };
    readonly pickArrival: { readonly enabled: true | string; readonly run: () => void };
    readonly applyArrival: { readonly enabled: true | string; readonly run: () => void };
    readonly cancelArrival: { readonly enabled: true | string; readonly run: () => void };
  };
  /** Whether the conditional-activation fields can be filled with a fresh run-once pattern; a sentence when they cannot. */
  readonly runOnceReason: true | string;
  /** Whether a colour can be picked from the canvas for the image's transparency key; a sentence when it cannot. */
  readonly pickColourReason: true | string;
  apply(): void;
  discard(): void;
  create(): void;
  runOnce(): void;
  pickTransparentColour(): void;
  confirmRemove(): void;
  returnToDraft(): void;
  remove(): void;
  moveUp(): void;
  moveDown(): void;
}

/** The commands one program region's recognised board exit adds to the inspector. */
const BOARD_EXIT_COMMANDS: readonly CommandDefinition<BoardObjectActions>[] = [
  {
    id: "board.object.openDestination", label: "Open Exit Destination",
    description: "Shows the board this exit sends the player to, in its own editor tab. It changes nothing in either board; Return brings you back to this interaction.",
    category: "Go", enabled: (board) => board.exit.openDestination.enabled, run: (board) => board.exit.openDestination.run(),
  },
  {
    id: "board.object.pickArrival", label: "Pick Exit Arrival on Destination Board",
    description: "Opens the destination board and asks you to choose the spot the player arrives at. The choice stays an unapplied draft; it does not move the destination board's player start or create a link back.",
    category: "Edit", enabled: (board) => board.exit.pickArrival.enabled, run: (board) => board.exit.pickArrival.run(),
  },
  {
    id: "board.object.applyArrival", label: "Apply Picked Exit Arrival",
    description: "Writes the picked point into this interaction's inline send(...) call as one undoable edit. Only this board is changed; the destination board and its player start are not.",
    category: "Edit", enabled: (board) => board.exit.applyArrival.enabled, run: (board) => board.exit.applyArrival.run(),
  },
  {
    id: "board.object.cancelArrival", label: "Cancel Picked Exit Arrival",
    description: "Discards the picked arrival and any draft made with it, leaving the interaction exactly as it is stored now. Nothing is written.",
    category: "Edit", enabled: (board) => board.exit.cancelArrival.enabled, run: (board) => board.exit.cancelArrival.run(),
  },
];

/** The five file references a board placement can show, and the words its commands use. */
const REFERENCE_ROWS = [
  ["program", "program"],
  ["item", "item"],
  ["activationProgram", "activation program"],
  ["multitaskProgram", "parallel program"],
  ["image", "image"],
] as const satisfies readonly (readonly [BoardReferenceRow, string])[];

const BOARD_REFERENCE_COMMANDS: readonly CommandDefinition<BoardObjectActions>[] = REFERENCE_ROWS.flatMap(([row, word]) => {
  const cap = `${row[0]?.toUpperCase() ?? ""}${row.slice(1)}`;
  return [
    {
      id: `board.object.choose${cap}`,
      label: `Choose ${word}`,
      description: `Chooses the ${word} file for this placement from the project. A cancelled picker changes nothing; the chosen file stays an unapplied draft until Apply. Browsing writes no file.`,
      category: "Edit" as const,
      enabled: (board: BoardObjectActions) => board.references[row].choose.enabled,
      run: (board: BoardObjectActions) => board.references[row].choose.run(),
    },
    {
      id: `board.object.create${cap}`,
      label: `Create New ${word[0]?.toUpperCase() ?? ""}${word.slice(1)} Reference`,
      description: `Makes a new ${word} file through the host’s own New command, then attaches it to this placement as one named board edit. Cancelling or a refusal attaches nothing; a file made before a refused attach is named back to you and kept.`,
      category: "Edit" as const,
      enabled: (board: BoardObjectActions) => board.references[row].create.enabled,
      run: (board: BoardObjectActions) => board.references[row].create.run(),
    },
    {
      id: `board.object.open${cap}`,
      label: `Open ${word[0]?.toUpperCase() ?? ""}${word.slice(1)}`,
      description: `Opens this placement’s ${word} in its own editor tab and remembers this board and view, so Return comes back to the same selection. Changes nothing in either file.`,
      category: "Edit" as const,
      enabled: (board: BoardObjectActions) => board.references[row].open.enabled,
      run: (board: BoardObjectActions) => board.references[row].open.run(),
    },
  ];
});

/** Why the selected object cannot be moved or removed now, or `null` when only the selection itself stops it. */
const objectReason = (board: { readonly saving: boolean; readonly hasDraft: boolean; readonly editable: boolean; readonly locked: boolean }): string | null =>
  board.saving ? "Save in progress" : board.hasDraft ? "Resolve draft first" : !board.editable ? "Board not editable" : board.locked ? "Unlock group first" : null;

/** Why the draft cannot be applied now. A locked group comes last: unlocking helps only when it is all that is in the way. */
const applyReason = (board: { readonly saving: boolean; readonly hasDraft: boolean; readonly editable: boolean; readonly draftSelected: true | string }): string =>
  board.saving ? "Save in progress" : !board.editable ? "Board not editable" : !board.hasDraft ? "No object draft" : board.draftSelected !== true ? board.draftSelected : "Unlock group first";

export const BOARD_INSPECTOR_OBJECT_COMMANDS = defineCommands<BoardObjectActions>([
  { id: "board.object.runOnce", label: "Run Once", description: "Fill the conditional activation fields with a fresh run-once pattern: a new variable id, no starting value, and the variable set to _guid after the first run. The draft changes; the board changes when you apply.",
    category: "Edit", enabled: (board) => board.runOnceReason, run: (board) => board.runOnce() },
  { id: "board.object.pickTransparentColour", label: "Pick colour from canvas", description: "Choose the transparency key colour for this board image from the canvas. The draft changes; the board changes when you apply.",
    category: "Edit", enabled: (board) => board.pickColourReason, run: (board) => board.pickTransparentColour() },
  { id: "board.object.add", label: "Add Board Object", description: "Places one object of the current kind at the canvas cursor. It stays unsaved until Save.",
    category: "Edit", enabled: (board) => board.editable ? !board.hasDraft || "Resolve draft first" : "Board not editable", run: (board) => board.create() },
  { id: "board.object.apply", label: "Apply Board Object Draft", description: "Updates only the object the draft was made for. It refuses if the object or board changed, and does not save the file.",
    category: "Edit", enabled: (board) => board.validDraft || applyReason(board), run: (board) => board.apply() },
  { id: "board.object.discard", label: "Discard Board Object Draft", description: "Discards the unapplied draft and shows the object as it is stored now. No edit is added.",
    category: "Edit", enabled: (board) => board.hasDraft || (board.saving ? "Save in progress" : "No object draft"), run: (board) => board.discard() },
  { id: "board.object.returnToDraft", label: "Return to Board Object Draft", description: "Selects the slot the current draft belongs to without applying the draft.",
    category: "Selection", enabled: (board) => board.canReturn, run: (board) => board.returnToDraft() },
  { id: "board.object.confirmRemove", label: "Remove and renumber", description: "Renumbers later slots",
    category: "Edit", enabled: (board) => board.confirming && board.canRemove || "No pending removal", run: (board) => board.confirmRemove() },
  { id: "board.object.remove", label: "Remove object slot", description: "Confirm before removing",
    category: "Edit", enabled: (board) => board.canRemove || objectReason(board) || "Select object first", run: (board) => board.remove() },
  { id: "board.object.moveUp", label: "Move slot up", description: "Stored order only",
    category: "Edit", enabled: (board) => board.canMoveUp || objectReason(board) || "Cannot move earlier", run: (board) => board.moveUp() },
  { id: "board.object.moveDown", label: "Move slot down", description: "Stored order only",
    category: "Edit", enabled: (board) => board.canMoveDown || objectReason(board) || "Cannot move later", run: (board) => board.moveDown() },
  ...BOARD_EXIT_COMMANDS,
  ...BOARD_REFERENCE_COMMANDS,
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
