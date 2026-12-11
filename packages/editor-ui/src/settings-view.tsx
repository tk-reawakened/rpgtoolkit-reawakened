import { defineCommands, type ConflictChoice, type PendingEdits, type SaveFailure } from "@tk-reawakened/editor-model";
import type { Capabilities, DocumentEdited } from "@tk-reawakened/platform-services";
import { useEffect, useRef, useState } from "preact/hooks";
import { CommandButton, CommandScope, useEditorCommands } from "./command-scope.tsx";
import { GameSettingsForm } from "./game-settings-form.tsx";
import { focusedFieldHelp, HelpDocument, type HelpInvokerRef } from "./help-document.tsx";
import { useDocumentSnapshot } from "./use-document.ts";
import type { ViewDocument } from "./mount.ts";
export interface SettingsViewProps {
  readonly doc: ViewDocument;
  /** What the host can do; the view says what it cannot, and never implies it can (ADR 0022 D3.5, D3.6). */
  readonly capabilities: Capabilities;
  /** The document-scoped registry also guards package preflight against settings drafts. */
  readonly pendingEdits: PendingEdits;
  /** A command result is acknowledged only after the document adapter has accepted it. */
  readonly onEdited: (event: DocumentEdited) => void;
}

interface SettingsConflictCommandContext {
  readonly canReview: boolean;
  readonly canKeep: boolean;
  readonly canReload: boolean;
  readonly canCancel: boolean;
  readonly canSave: boolean;
  review(): void;
  keep(): void;
  reload(): void;
  cancel(): void;
  save(): void;
}

const SETTINGS_CONFLICT_COMMANDS = defineCommands<SettingsConflictCommandContext>([
  { id: "settings.reviewConflict", label: "Review conflict", description: "Show the choices for a file that changed on disk while it had unsaved settings.", category: "File",
    enabled: (context) => context.canReview || "There is no dismissed conflict to review.", run: (context) => context.review() },
  { id: "settings.keepMine", label: "Keep my version", description: "Answer the disk conflict with the settings in this editor. The version on disk is not read.", category: "File",
    enabled: (context) => context.canKeep || "This conflict cannot be answered now.", run: (context) => context.keep() },
  { id: "settings.useDisk", label: "Use the version on disk", description: "Replace the settings in this editor with the file's version on disk.", category: "File",
    enabled: (context) => context.canReload || "This host cannot safely reload the file in place.", run: (context) => context.reload() },
  { id: "settings.cancelConflict", label: "Cancel", description: "Hide the conflict choices. Both versions stay as they are.", category: "File",
    enabled: (context) => context.canCancel || "The conflict is already being answered.", run: (context) => context.cancel() },
  { id: "settings.save", label: "Game settings: Save", description: "Write the settings as they are now. A save that fails says why and keeps the changes.", category: "File",
    enabled: (context) => context.canSave || "There is nothing new to save, or a save is already under way.", run: (context) => context.save() },
]);

/** How many views have been given ids. Ids must be unique in the page, and two views mounted by one host are two render roots. */
let viewsMade = 0;
/**
 * Game settings stage in one form; Apply creates a document edit, while Save persists applied changes.
 * A disk conflict offers the host's supported resolution choices (ADR 0022 D3.5).
 */
export function SettingsView({ doc, capabilities, pendingEdits, onEdited }: SettingsViewProps) {
  const snapshot = useDocumentSnapshot(doc);
  const [fieldHelp, setFieldHelp] = useState<{ readonly title: string; readonly markdown: string } | null>(null);
  const helpInvoker = useRef<HelpInvokerRef>({ current: null });
  const [savePending, setSavePending] = useState(false);
  const [resolving, setResolving] = useState(false);
  const [conflictChoicesDismissed, setConflictChoicesDismissed] = useState(false);
  const [resolveError, setResolveError] = useState<string | null>(null);
  useEffect(() => {
    if (snapshot.conflict === null) setConflictChoicesDismissed(false);
  }, [snapshot.conflict]);
  // `useId` numbers a component by its place in its own render tree, so two mounted views would both be `P0-0`: their
  // labels and descriptions would point into each other. The view takes its prefix once, when it is first made.
  const [ids] = useState(() => {
    viewsMade += 1;
    return `tkr-settings-${viewsMade}`;
  });
  const saveErrorAtStart = useRef<SaveFailure | null>(null);
  const failureShown = useRef<{ failure: SaveFailure | null; key: number }>({ failure: null, key: 0 });
  const stateId = `${ids}-state`;
  const readOnly = snapshot.readOnly !== null;


  // A host may save the chosen local version immediately only when it can target this document. Otherwise keep it
  // dirty for an explicit host save. Reload is offered only where the host can safely reset the intended document.
  const resolve = (choice: ConflictChoice): void => {
    setResolving(true);
    setResolveError(null);
    void Promise.resolve()
      .then(() => doc.resolveConflict(choice))
      .then(async (result) => {
        if (!result.ok) {
          setResolveError(result.message);
          return;
        }
        if (choice === "keep-local" && capabilities.has("conflictAutoSave")) await doc.save().catch(() => undefined);
      })
      .catch((error: unknown) => setResolveError(error instanceof Error ? error.message : String(error)))
      .finally(() => setResolving(false));
  };

  const failure = snapshot.saveError;
  if (failure !== failureShown.current.failure) failureShown.current = { failure, key: failureShown.current.key + 1 };
  const conflict = snapshot.conflict;

  const commands = useEditorCommands(SETTINGS_CONFLICT_COMMANDS, {
    canReview: conflict !== null && conflictChoicesDismissed,
    canKeep: conflict !== null && !conflictChoicesDismissed && !resolving && !readOnly,
    canReload: conflict !== null && !conflictChoicesDismissed && !resolving && capabilities.has("conflictReload") && conflict.externalTitle !== null,
    canCancel: conflict !== null && !conflictChoicesDismissed && !resolving,
    canSave: !readOnly && !savePending && !snapshot.saving && conflict === null && snapshot.dirty,
    review: () => setConflictChoicesDismissed(false),
    keep: () => { void resolve("keep-local"); },
    reload: () => { void resolve("reload"); },
    cancel: () => setConflictChoicesDismissed(true),
    save: () => {
      saveErrorAtStart.current = snapshot.saveError;
      setSavePending(true);
      void doc.save().catch(() => undefined).finally(() => setSavePending(false));
    },
  });
  return (
    <CommandScope commands={commands} as="section"
      class="tkr-settings"
      aria-label="Game settings"
      onKeyDown={(event) => {
        if (event.defaultPrevented || event.key !== "F1") return;
        const target = event.target instanceof Element ? event.target : null;
        const help = focusedFieldHelp(target);
        if (help === null) return;
        event.preventDefault();
        event.stopPropagation();
        helpInvoker.current.current = target instanceof HTMLElement ? target : null;
        setFieldHelp(help);
      }}
    >
      <h2 class="tkr-settings-heading">Game settings</h2>
      {snapshot.readOnly === null ? null : (
        <p class="tkr-settings-readonly" role="note">
          Read only: {snapshot.readOnly.message}
        </p>
      )}
      {conflict === null ? null : (
        <div class="tkr-settings-conflict" role="group" aria-label="Changed on disk">
          <p role="alert">{conflict.message}</p>
          {conflict.externalTitle === null ? null : (
            <dl class="tkr-settings-compare">
              <dt>Your title</dt>
              <dd>{snapshot.gameTitle}</dd>
              <dt>Title on disk</dt>
              <dd>{conflict.externalTitle}</dd>
            </dl>
          )}
          {conflictChoicesDismissed ? (
            <CommandButton command="settings.reviewConflict" class="tkr-settings-review">
              Review conflict
            </CommandButton>
          ) : (
            <>
              <CommandButton command="settings.keepMine" class="tkr-settings-keep">
                {capabilities.has("conflictAutoSave") ? "Save my version" : "Keep my version"}
              </CommandButton>
              {capabilities.has("conflictReload") && conflict.externalTitle !== null ? (
                <CommandButton command="settings.useDisk" class="tkr-settings-reload">
                  Use the version on disk
                </CommandButton>
              ) : null}
              {!capabilities.has("conflictReload") ? (
                <p class="tkr-settings-host-note" role="note">
                  This host cannot safely reload the file in place. Both versions remain unchanged.
                </p>
              ) : null}
              <CommandButton command="settings.cancelConflict" class="tkr-settings-cancel">
                Cancel
              </CommandButton>
            </>
          )}
          {resolveError === null ? null : <p class="tkr-settings-error">{resolveError}</p>}
        </div>
      )}
      <p id={stateId} class="tkr-settings-state" role="status">
        {snapshot.saving || (savePending && snapshot.saveError === saveErrorAtStart.current) ? "Saving…" : snapshot.dirty ? "Unsaved changes" : "All changes saved"}
      </p>
      <CommandButton command="settings.save" data-editor-save="true" class="tkr-settings-save">Save</CommandButton>
      {failure === null || (failure.kind === "conflict" && conflict !== null) ? null : (
        <p key={failureShown.current.key} class="tkr-settings-error" role="alert">
          {failure.message}
        </p>
      )}
      <GameSettingsForm doc={doc} snapshot={snapshot} pendingEdits={pendingEdits} ids={ids} readOnly={readOnly} onEdited={onEdited} />
      {fieldHelp === null ? null : (
        <HelpDocument
          title={fieldHelp.title}
          markdown={fieldHelp.markdown}
          invoker={helpInvoker.current}
          onClose={() => setFieldHelp(null)}
        />
      )}
    </CommandScope>
  );
}
