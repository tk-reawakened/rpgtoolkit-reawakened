import { defineCommands } from "./command-definitions.ts";

/**
 * The browser editor page's frame actions (ADR 0038, follow-up to #4884 and #4894). The page's header buttons, the
 * application menu and the command palette all run one implementation: a page action is declared here, bound to the
 * page's current state, and every control dispatches it. The host supplies what the action actually does; nothing here
 * touches the DOM.
 *
 * The identifiers are the workbench's standard ones where they exist (`file.saveAll`, `file.saveAs`, `file.revert`,
 * `file.close`, `edit.undo`, `edit.redo`, `view.secondView`), so the palette's existing entries resolve to the page's
 * implementation instead of a second copy. The game list has no standard command, so it declares `game.openSelected`.
 */
export interface PageCommandContext {
  /** `true` when the chosen game can be opened now, otherwise why it cannot. */
  readonly canOpenSelectedGame: true | string;
  /** `true` when a project is open to save, otherwise why not. */
  readonly canSaveAll: true | string;
  readonly canSaveAs: true | string;
  readonly canRevert: true | string;
  readonly canClose: true | string;
  readonly canUndo: true | string;
  readonly canRedo: true | string;
  readonly openSelectedGame: () => void;
  readonly saveAll: () => void;
  readonly saveAs: () => void;
  readonly revert: () => void;
  readonly close: () => void;
  readonly undo: () => void;
  readonly redo: () => void;
  readonly toggleSecondView: () => void;
}

export const PAGE_COMMANDS = defineCommands<PageCommandContext>([
  {
    id: "file.saveAll",
    label: "Save All Open Documents",
    description: "Saves every open document that has unsaved changes. Text a code editor is still holding is handed to its document first, so the last words are included; a document that cannot be saved keeps its changes and reports why.",
    category: "File",
    enabled: (page) => page.canSaveAll,
    run: (page) => page.saveAll(),
  },
  {
    id: "file.saveAs",
    label: "Save Active Document As…",
    description: "Saves the active document under another name or folder and opens the new copy. Asks where first; when the source cannot be closed after the copy is written, it stays open and the new path is reported.",
    category: "File",
    enabled: (page) => page.canSaveAs,
    run: (page) => page.saveAs(),
  },
  {
    id: "file.revert",
    label: "Revert Active Document",
    description: "Discards the active document's unsaved changes and reads it again from disk. Asks you to confirm first; cancelling changes nothing.",
    category: "File",
    enabled: (page) => page.canRevert,
    run: (page) => page.revert(),
  },
  {
    id: "file.close",
    label: "Close Active Tab",
    description: "Closes the active tab. Unsaved changes are put to you first; cancelling leaves the tab open.",
    category: "File",
    keys: "Ctrl+W",
    enabled: (page) => page.canClose,
    run: (page) => page.close(),
  },
  {
    id: "edit.undo",
    label: "Undo",
    description: "Takes back the active document's most recent edit. Edit a code editor is still holding is settled first, so its last edit is taken back; when there is nothing to take back, says so.",
    category: "Edit",
    enabled: (page) => page.canUndo,
    run: (page) => page.undo(),
  },
  {
    id: "edit.redo",
    label: "Redo",
    description: "Puts back the edit the last undo took away. Edit a code editor is still holding is settled first; when there is nothing to put back, says so.",
    category: "Edit",
    enabled: (page) => page.canRedo,
    run: (page) => page.redo(),
  },
  {
    id: "view.secondView",
    label: "Toggle Split Second View",
    description: "Shows or hides a second view of the active document beside the editor, for comparing two places. Both views share one document, so edits and undo history stay together.",
    category: "View",
    run: (page) => page.toggleSecondView(),
  },
  {
    id: "game.openSelected",
    label: "Open Selected Game",
    description: "Opens the game chosen in the project's game list. Reads that file from the project and makes it the active document; when no game is chosen, asks you to choose one first.",
    category: "File",
    enabled: (page) => page.canOpenSelectedGame,
    run: (page) => page.openSelectedGame(),
  },
]);
