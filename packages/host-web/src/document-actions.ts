// The document actions a page puts over the workbench: they act on the focused pane, hand buffered typing to the
// document first, and say what happened. The browser editor page and the desktop editor share them.

import type { AnyDocument } from "@tk-reawakened/editor-model";
import type { WebProject } from "./index.ts";
import type { Workbench } from "./workbench.ts";

export interface ShownWorkbench {
  readonly project: WebProject;
  readonly workbench: Workbench;
}

export interface DocumentActionsHost {
  /** The workbench on screen. An action that finishes after another has replaced it says nothing. */
  current(): ShownWorkbench | null;
  report(message: string): void;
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

export function createDocumentActions(host: DocumentActionsHost): DocumentActions {
  const still = (shown: ShownWorkbench): boolean => host.current() === shown;
  const failed = (shown: ShownWorkbench) => (error: unknown): void => { if (still(shown)) host.failed(error); };

  const activeCommand = (action: (shown: ShownWorkbench, document: AnyDocument) => Promise<string | null> | string | null): () => void => () => {
    const shown = host.current();
    const active = shown?.workbench.activeDocument() ?? null;
    if (shown === null || active === null) return;
    void Promise.resolve(action(shown, active))
      .then((message) => { if (message !== null && still(shown)) host.report(message); })
      .catch(failed(shown));
  };

  const undo = activeCommand(async ({ project }, active) => {
    if (active.kind === "program") await project.workspace.pendingEdits(active).settle();
    const undone = active.kind === "program" ? active.undo() : project.workspace.undo(active);
    return undone.ok ? null : "Nothing to undo.";
  });
  const redo = activeCommand(async ({ project }, active) => {
    if (active.kind === "program") await project.workspace.pendingEdits(active).settle();
    const redone = active.kind === "program" ? active.redo() : project.workspace.redo(active);
    return redone.ok ? null : "Nothing to redo.";
  });
  const save = activeCommand(async (shown, active) => {
    // Typing a code editor has buffered is handed to the document first (#2613): a save never leaves out the last words.
    await shown.project.workspace.pendingEdits(active).settle();
    const saved = await active.save();
    return saved.ok ? null : saved.failure.message;
  });
  const saveAs = activeCommand(async (shown, active) => {
    const sourceView = shown.workbench.activeView();
    if (sourceView === null || sourceView.document !== active) return "The active document view is no longer available.";
    const saved = await shown.project.workspace.saveAs(active);
    if (!saved.ok) return saved.reason === "cancelled" ? null : saved.failure.message;
    if (!still(shown)) return null;
    const sourceClosed = saved.document === active
      ? { closed: true }
      : await sourceView.close();
    if (!still(shown)) return null;
    const openProblem = await shown.workbench.openDocument(saved.document);
    if (openProblem !== null) return openProblem;
    const sourceNotice = sourceClosed.closed ? "" : ` The source ${active.identity.path} remains open.`;
    return `${shown.project.project.name}: ${saved.document.identity.path} (saved as a copy of ${active.identity.path}).${sourceNotice}`;
  });
  const saveAll = (): void => {
    const shown = host.current();
    if (shown === null) return;
    void shown.project.workspace.saveAll().then((results) => {
      if (!still(shown)) return;
      if (results.length === 0) {
        host.report("Nothing to save.");
        return;
      }
      host.report(results.map(({ document, result }) => (result.ok ? `Saved ${document}.` : result.failure.message)).join(" "));
    }).catch(failed(shown));
  };
  const revert = activeCommand(async (shown, active) => {
    const reverted = await shown.project.workspace.revert(active);
    if (reverted.ok) return `Reverted ${active.identity.path} to the version on disk.`;
    return reverted.reason === "cancelled" ? null : reverted.failure.message;
  });
  const close = (): void => {
    const shown = host.current();
    const view = shown?.workbench.activeView() ?? null;
    if (shown === null || view === null) return;
    const active = view.document;
    void view.close().then((closed) => {
      if (!still(shown)) return;
      if (!closed.closed) {
        if (closed.reason !== "cancelled") host.report(`${active.identity.path} is still open: ${closed.failure.message}`);
        return;
      }
      host.closed?.(shown);
      if (shown.workbench.activeDocument() === null) host.report("No document open.");
    }).catch(failed(shown));
  };

  const bindKeyboard = (page: Window, execute: (id: "edit.undo" | "edit.redo") => void): void => {
    page.addEventListener("keydown", (event) => {
      if (event.defaultPrevented || event.isComposing || event.altKey || !(event.ctrlKey || event.metaKey)) return;
      const key = event.key.toLowerCase();
      const saving = key === "s" && !event.shiftKey;
      const undoing = key === "z" && !event.shiftKey;
      const redoing = key === "z" && event.shiftKey || key === "y" && !event.shiftKey;
      if (!saving && !undoing && !redoing) return;
      // A window listener receives keys from modal overlays even though the background workbench is inert.
      if (page.document.querySelector('[role="dialog"][aria-modal="true"], dialog:modal') !== null) {
        if (saving) event.preventDefault();
        return;
      }
      const target = event.target as HTMLElement | null;
      if (!saving && (target?.tagName === "INPUT" || target?.tagName === "TEXTAREA" || target?.isContentEditable === true)) return;
      if ((host.current()?.workbench.activeDocument() ?? null) === null) return;
      event.preventDefault();
      if (saving) save();
      else execute(undoing ? "edit.undo" : "edit.redo");
    });
  };

  return { undo, redo, save, saveAs, saveAll, revert, close, bindKeyboard };
}
