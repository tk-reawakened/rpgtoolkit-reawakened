import type { ReadOnlyReason } from "@tk-reawakened/editor-model";
import type { ComponentChildren } from "preact";
import { CommandButton, CommandScope } from "./command-scope.tsx";
import type { CommandRegistry } from "@tk-reawakened/editor-model";

/**
 * The document status blocks every editor renders: why a document is read-only, whether it has unsaved changes, and what
 * to do about a file that changed on disk while it had unsaved edits (ADR 0022 D3.5, D3.6). The markup lives here once;
 * a view supplies its own class prefix and the ids of its own registered commands, so each editor keeps its appearance,
 * its commands and its tests while the structure cannot drift between views (#2495).
 */

/** The four conflict commands a view registers; the labels are the same everywhere. */
export interface DocumentConflictCommands {
  readonly review: string;
  readonly keep: string;
  readonly reload: string;
  readonly cancel: string;
}

export interface DocumentReadOnlyNoteProps {
  /** The view's class prefix, e.g. `tkr-board`; the note is rendered as `<p class="{prefix}-readonly">`. */
  readonly prefix: string;
  readonly readOnly: ReadOnlyReason | null;
}

/** Why the document cannot be edited, when it cannot. Nothing renders for an editable document. */
export function DocumentReadOnlyNote({ prefix, readOnly }: DocumentReadOnlyNoteProps) {
  return readOnly === null ? null : <p class={`${prefix}-readonly`} role="note">Read only: {readOnly.message}</p>;
}

export interface DocumentSaveStateProps {
  readonly prefix: string;
  /** The status line's id, when the view labels a control with it. */
  readonly stateId?: string;
  readonly saving: boolean;
  readonly dirty: boolean;
  /** A block of its own (`p`, the default) or a phrase inside a status bar (`span`). */
  readonly as?: "p" | "span";
}

/** Saving, unsaved, or saved: the same three states in every editor. */
export function DocumentSaveState({ prefix, stateId, saving, dirty, as = "p" }: DocumentSaveStateProps) {
  const Element = as;
  return (
    <Element id={stateId} class={`${prefix}-state`} role="status">
      {saving ? "Saving…" : dirty ? "Unsaved changes" : "All changes saved"}
    </Element>
  );
}

export interface DocumentConflictGroupProps {
  readonly prefix: string;
  readonly message: string;
  readonly externalTitle: string | null;
  /** The choices are hidden until the author asks for them again. */
  readonly dismissed: boolean;
  readonly resolveError: string | null;
  /** The host can safely reload the file in place (`conflictReload`). */
  readonly canReload: boolean;
  /** The host saves the kept version itself (`conflictAutoSave`); it changes only the keep button's label. */
  readonly autoSave: boolean;
  readonly commands: DocumentConflictCommands;
  /** A value comparison between the message and the choices, such as the two titles. */
  readonly compare?: ComponentChildren;
  /**
   * The registry holding the conflict commands, when they are not in the surrounding scope. The board view registers
   * them beside the group; the settings and tile-bitmap views register them with the rest of their commands.
   */
  readonly scope?: CommandRegistry;
}

/** What to do about a file that changed on disk while it had unsaved edits. */
export function DocumentConflictGroup({ prefix, message, externalTitle, dismissed, resolveError, canReload, autoSave, commands, compare, scope }: DocumentConflictGroupProps) {
  const body = (
    <>
      <p role="alert">{message}</p>
      {compare === undefined ? null : <dl class={`${prefix}-compare`}>{compare}</dl>}
      {dismissed ? (
        <CommandButton command={commands.review} class={`${prefix}-review`}>Review conflict</CommandButton>
      ) : (
        <>
          <CommandButton command={commands.keep} class={`${prefix}-keep`}>
            {autoSave ? "Save my version" : "Keep my version"}
          </CommandButton>
          {canReload && externalTitle !== null ? (
            <CommandButton command={commands.reload} class={`${prefix}-reload`}>Use the version on disk</CommandButton>
          ) : null}
          {!canReload ? (
            <p class={`${prefix}-host-note`} role="note">This host cannot safely reload the file in place. Both versions remain unchanged.</p>
          ) : null}
          <CommandButton command={commands.cancel} class={`${prefix}-cancel`}>Cancel</CommandButton>
        </>
      )}
      {resolveError === null ? null : <p class={`${prefix}-error`}>{resolveError}</p>}
    </>
  );
  return scope === undefined
    ? <div class={`${prefix}-conflict`} role="group" aria-label="Changed on disk">{body}</div>
    : <CommandScope commands={scope} as="div" class={`${prefix}-conflict`} role="group" aria-label="Changed on disk">{body}</CommandScope>;
}
