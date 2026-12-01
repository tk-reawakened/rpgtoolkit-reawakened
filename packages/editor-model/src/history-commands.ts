import { defineCommands } from "./command-definitions.ts";

/**
 * The History panel's commands (ADR 0022 D12; ADR 0038 as amended 2026-12-01; story 11.31). The panel keeps its own
 * view state; this is what its commands read and call. Restore and delete take two steps: the first arms the action,
 * the second carries it out, and Cancel disarms it.
 */
export interface HistoryCommandContext {
  readonly timeline: "document" | "project" | "checkpoints";
  /** Whether an entry or checkpoint is selected. */
  readonly hasSelection: boolean;
  readonly armed: "restore" | "delete" | null;
  /** Whether history is over its size warning. */
  readonly overWarning: boolean;
  /** Entries a thinning would remove, or null while the plan is not shown. */
  readonly thinningCount: number | null;
  readonly ignoreOffered: boolean;
  readonly canNeverOfferIgnore: boolean;
  /** Files that failed in the last restore report, or null without a report. */
  readonly failedInReport: number | null;
  readonly canUndoRestore: boolean;
  readonly showTimeline: (timeline: "document" | "project" | "checkpoints") => void;
  readonly restoreSelected: () => void;
  readonly deleteSelected: () => void;
  readonly cancelConfirmation: () => void;
  readonly createCheckpoint: () => void;
  readonly showThinning: () => void;
  readonly thin: () => void;
  readonly keepEverything: () => void;
  readonly acceptIgnore: () => void;
  readonly dismissIgnore: () => void;
  readonly neverOfferIgnore: () => void;
  readonly retryFailed: () => void;
  readonly undoRestore: () => void;
}

const NEEDS_SELECTION = "Choose a history entry or checkpoint first";

export const HISTORY_COMMANDS = defineCommands<HistoryCommandContext>([
  {
    id: "history.showDocumentTimeline",
    label: "Show Document History",
    description: "Lists the saved versions of the document in front. The list follows whichever document you switch to; nothing is changed.",
    category: "View",
    run: (history) => history.showTimeline("document"),
  },
  {
    id: "history.showProjectTimeline",
    label: "Show Project History",
    description: "Lists the saved versions of every file in the project, newest first. Nothing is changed.",
    category: "View",
    run: (history) => history.showTimeline("project"),
  },
  {
    id: "history.showCheckpoints",
    label: "Show Checkpoints",
    description: "Lists checkpoint groups: named checkpoints you made and the groups the editor records around runs and restores. Nothing is changed.",
    category: "View",
    run: (history) => history.showTimeline("checkpoints"),
  },
  {
    id: "history.createCheckpoint",
    label: "Create Project Checkpoint",
    description: "Saves a named checkpoint of every file history keeps, so the whole project can be restored to this moment later. Uses the name typed in the panel; files history does not keep are listed with it.",
    category: "File",
    run: (history) => history.createCheckpoint(),
  },
  {
    id: "history.restoreSelected",
    label: "Restore Selected History Entry",
    description: "Puts the selected saved version, or every file of the selected checkpoint, back into the project. The first use asks you to confirm; the second restores. The restore is recorded as its own group, so it can be undone.",
    category: "File",
    enabled: (history) => history.hasSelection || NEEDS_SELECTION,
    run: (history) => history.restoreSelected(),
  },
  {
    id: "history.deleteSelected",
    label: "Delete Selected History Entry",
    description: "Removes the selected saved version or checkpoint from history. Project files are not changed. The first use asks you to confirm; the second deletes.",
    category: "Edit",
    keys: "Delete",
    enabled: (history) => history.hasSelection || NEEDS_SELECTION,
    run: (history) => history.deleteSelected(),
  },
  {
    id: "history.cancelConfirmation",
    label: "Cancel History Restore or Delete",
    description: "Cancels a restore or delete that is waiting for you to confirm. Nothing is changed.",
    category: "Edit",
    keys: "Escape",
    enabled: (history) => history.armed !== null || "Nothing is waiting for confirmation",
    run: (history) => history.cancelConfirmation(),
  },
  {
    id: "history.showThinning",
    label: "Show What History Could Thin",
    description: "When history is larger than its warning size, lists the old autosave entries that could be removed and how much space that frees. Nothing is removed until you choose to.",
    category: "View",
    enabled: (history) => !history.overWarning ? "History is within its size warning"
      : history.thinningCount !== null ? "The thinning plan is already shown" : true,
    run: (history) => history.showThinning(),
  },
  {
    id: "history.thin",
    label: "Remove Listed Autosave Entries",
    description: "Removes the old autosave entries in the thinning plan. Saves you made yourself, group records and checkpoints are never removed.",
    category: "Edit",
    enabled: (history) => history.thinningCount === null ? "Show what history could thin first"
      : history.thinningCount === 0 ? "No autosave entry is old enough to thin" : true,
    run: (history) => history.thin(),
  },
  {
    id: "history.keepEverything",
    label: "Keep All History",
    description: "Closes the thinning plan without removing anything.",
    category: "View",
    enabled: (history) => history.thinningCount !== null || "The thinning plan is not shown",
    run: (history) => history.keepEverything(),
  },
  {
    id: "history.acceptIgnore",
    label: "Add History Folder to .gitignore",
    description: "Adds the history folder to the project's .gitignore so history is not committed to Git. Only that one line is written.",
    category: "File",
    enabled: (history) => history.ignoreOffered || "The project is not a Git repository, or the line is already there",
    run: (history) => history.acceptIgnore(),
  },
  {
    id: "history.dismissIgnore",
    label: "Not Now: History .gitignore",
    description: "Hides the .gitignore offer until the panel next opens. Nothing is written.",
    category: "View",
    enabled: (history) => history.ignoreOffered || "There is no .gitignore offer",
    run: (history) => history.dismissIgnore(),
  },
  {
    id: "history.neverOfferIgnore",
    label: "Never Offer History .gitignore",
    description: "Turns off the .gitignore offer for history in your editor preferences. Nothing is written to the project.",
    category: "View",
    enabled: (history) => !history.ignoreOffered ? "There is no .gitignore offer"
      : history.canNeverOfferIgnore ? true : "This host cannot remember that choice",
    run: (history) => history.neverOfferIgnore(),
  },
  {
    id: "history.retryFailed",
    label: "Retry Failed Restores",
    description: "Restores again only the files that failed in the last restore. Each file is restored on its own.",
    category: "File",
    enabled: (history) => (history.failedInReport ?? 0) > 0 || "No file failed in the last restore",
    run: (history) => history.retryFailed(),
  },
  {
    id: "history.undoRestore",
    label: "Undo Last History Restore",
    description: "Puts back the files exactly as they were before the last restore, using the group that restore recorded.",
    category: "Edit",
    enabled: (history) => history.canUndoRestore || "There is no restore to undo",
    run: (history) => history.undoRestore(),
  },
]);
