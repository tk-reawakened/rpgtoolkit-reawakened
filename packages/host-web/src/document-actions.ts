// The document actions a page puts over the workbench: they act on the focused pane, hand buffered typing to the
// document first, and say what happened. The browser editor page and the desktop editor share them.

import type { AnyDocument, MessageSeverity } from "@tk-reawakened/editor-model";
import { historyKey, keepsHistoryKey, typedTextTaken, watchTypedText } from "@tk-reawakened/editor-ui";
import type { WebProject } from "./index.ts";
import type { Workbench } from "./workbench.ts";

export interface ShownWorkbench {
  readonly project: WebProject;
  readonly workbench: Workbench;
}

export interface DocumentActionsHost {
  /** The workbench on screen. What an action did after another has replaced it goes only to the output log. */
  current(): ShownWorkbench | null;
  report(message: string, severity: MessageSeverity): void;
  recordOutput(message: string, severity: MessageSeverity): void;
  failed(error: unknown): void;
  /** Runs once a tab has closed, for a page that keeps its own controls in step. */
  closed?(shown: ShownWorkbench): void;
}

export interface DocumentActions {
  undo(): void;
  redo(): void;
  save(): void;
  saveAs(): void;
  saveAll(): void;
  revert(): void;
  close(): void;
  /** Save, Undo and Redo keys; `execute` runs the page's registered undo and redo commands. */
  bindKeyboard(page: Window, execute: (id: "edit.undo" | "edit.redo") => void): void;
}

type ActionMessage = { readonly message: string; readonly severity: MessageSeverity };
const info = (message: string): ActionMessage => ({ message, severity: "info" });
const warning = (message: string): ActionMessage => ({ message, severity: "warning" });
const error = (message: string): ActionMessage => ({ message, severity: "error" });

export function createDocumentActions(host: DocumentActionsHost): DocumentActions {
  const still = (shown: ShownWorkbench): boolean => host.current() === shown;
  const failed = (shown: ShownWorkbench) => (cause: unknown): void => {
    if (still(shown)) host.failed(cause);
    else host.recordOutput(cause instanceof Error ? cause.message : String(cause), "error");
  };

  const activeCommand = (action: (shown: ShownWorkbench, document: AnyDocument) => Promise<ActionMessage | null> | ActionMessage | null): () => void => () => {
    const shown = host.current();
    const active = shown?.workbench.activeDocument() ?? null;
    if (shown === null || active === null) return;
    void Promise.resolve(action(shown, active))
      .then((result) => {
        if (result === null) return;
        if (still(shown)) host.report(result.message, result.severity);
        else host.recordOutput(result.message, result.severity);
      })
      .catch(failed(shown));
  };

  const undo = activeCommand(async ({ project }, active) => {
    if (active.kind === "program") await project.workspace.pendingEdits(active).settle();
    const undone = active.kind === "program" ? active.undo() : project.workspace.undo(active);
    return undone.ok ? null : warning("Nothing to undo.");
  });
  const redo = activeCommand(async ({ project }, active) => {
    if (active.kind === "program") await project.workspace.pendingEdits(active).settle();
    const redone = active.kind === "program" ? active.redo() : project.workspace.redo(active);
    return redone.ok ? null : warning("Nothing to redo.");
  });
  const save = activeCommand(async (shown, active) => {
    // Typing a code editor has buffered is handed to the document first (#2613): a save never leaves out the last words.
    // Text the document cannot store refuses the save instead of being left out of it.
    const settled = await shown.project.workspace.pendingEdits(active).settle("explicit");
    if (!settled.ok) return error(`Not saved: ${settled.message}`);
    const saved = await active.save();
    return saved.ok ? null : error(saved.failure.message);
  });
  const saveAs = activeCommand(async (shown, active) => {
    const sourceView = shown.workbench.activeView();
    if (sourceView === null || sourceView.document !== active) return error("The active document view is no longer available.");
    const saved = await shown.project.workspace.saveAs(active);
    if (!saved.ok) return saved.reason === "cancelled" ? null : error(saved.failure.message);
    const copied = `${shown.project.project.name}: ${saved.document.identity.path} (saved as a copy of ${active.identity.path}).`;
    if (!still(shown)) return info(copied);
    const sourceClosed = saved.document === active
      ? { closed: true }
      : await sourceView.close();
    if (!still(shown)) return info(copied);
    const openProblem = await shown.workbench.openDocument(saved.document);
    if (openProblem !== null) return error(`${copied} Not opened: ${openProblem}`);
    const sourceNotice = sourceClosed.closed ? "" : ` The source ${active.identity.path} remains open.`;
    return info(`${copied}${sourceNotice}`);
  });
  const saveAll = (): void => {
    const shown = host.current();
    if (shown === null) return;
    void shown.project.workspace.saveAll().then((results) => {
      const showing = still(shown);
      if (results.length === 0) {
        if (!showing) return;
        host.report("Nothing to save.", "warning");
        return;
      }
      let failedCount = 0;
      for (const { document, result } of results) {
        if (result.ok) {
          host.recordOutput(`Saved ${document}.`, "info");
        } else {
          failedCount++;
          host.recordOutput(result.failure.message, "error");
        }
      }
      if (!showing) return;
      const savedCount = results.length - failedCount;
      host.report(
        failedCount === 0
          ? `Saved ${savedCount} ${savedCount === 1 ? "file" : "files"}.`
          : `Save All: ${failedCount} failed, ${savedCount} saved.`,
        failedCount === 0 ? "info" : "error",
      );
    }).catch(failed(shown));
  };
  const revert = activeCommand(async (shown, active) => {
    const reverted = await shown.project.workspace.revert(active);
    if (reverted.ok) return info(`Reverted ${active.identity.path} to the version on disk.`);
    return reverted.reason === "cancelled" ? null : error(reverted.failure.message);
  });
  const close = (): void => {
    const shown = host.current();
    const view = shown?.workbench.activeView() ?? null;
    if (shown === null || view === null) return;
    const active = view.document;
    void view.close().then((closed) => {
      if (!closed.closed) {
        if (closed.reason === "cancelled") return;
        const message = `${active.identity.path} is still open: ${closed.failure.message}`;
        if (still(shown)) host.report(message, "warning");
        else host.recordOutput(message, "warning");
        return;
      }
      if (!still(shown)) return;
      host.closed?.(shown);
      if (shown.workbench.activeDocument() === null) host.report("No document open.", "info");
    }).catch(failed(shown));
  };

  const bindKeyboard = (page: Window, execute: (id: "edit.undo" | "edit.redo") => void): void => {
    watchTypedText(page.document);
    page.addEventListener("keydown", (event) => {
      if (event.defaultPrevented || event.isComposing || event.altKey || !(event.ctrlKey || event.metaKey)) return;
      const key = event.key.toLowerCase();
      const saving = key === "s" && !event.shiftKey;
      const history = historyKey(event);
      if (!saving && history === null) return;
      // A window listener receives keys from modal overlays even though the background workbench is inert.
      if (page.document.querySelector('[role="dialog"][aria-modal="true"], dialog:modal') !== null) {
        if (saving) event.preventDefault();
        return;
      }
      // A field with typed text keeps its own Undo; any other field of the document undoes the document (story 35.8).
      if (history !== null && keepsHistoryKey(event.target, history === "redo")) return;
      if ((host.current()?.workbench.activeDocument() ?? null) === null) return;
      event.preventDefault();
      if (saving) save();
      else {
        typedTextTaken(page.document);
        execute(history === "undo" ? "edit.undo" : "edit.redo");
      }
    });
  };

  return { undo, redo, save, saveAs, saveAll, revert, close, bindKeyboard };
}
