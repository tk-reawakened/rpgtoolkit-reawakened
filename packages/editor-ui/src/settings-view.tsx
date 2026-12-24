import { defineCommands, type ConflictChoice, type PendingEdits, type SaveFailure } from "@tk-reawakened/editor-model";
import { onFieldDrafts, whileFieldsWait } from "./field-drafts.tsx";
import type { Capabilities, DocumentEdited } from "@tk-reawakened/platform-services";
import { useCallback, useEffect, useRef, useState } from "preact/hooks";
import { CommandButton, CommandScope, useEditorCommands } from "./command-scope.tsx";
import { DocumentConflictGroup, DocumentReadOnlyNote, DocumentSaveState, type DocumentConflictCommands, reloadReason, saveReason } from "./document-status.tsx";
import { DocumentHeader, documentFileName } from "./document-header.tsx";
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
  readonly canReload: true | string;
  readonly canCancel: boolean;
  readonly canSave: true | string;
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
    enabled: (context) => context.canReload, run: (context) => context.reload() },
  { id: "settings.cancelConflict", label: "Cancel", description: "Hide the conflict choices. Both versions stay as they are.", category: "File",
    enabled: (context) => context.canCancel || "The conflict is already being answered.", run: (context) => context.cancel() },
  { id: "settings.save", label: "Save", description: "Write the settings as they are now. A save that fails says why and keeps the changes.", category: "File",
    enabled: (context) => context.canSave, run: (context) => context.save() },
]);

/** The conflict group's four commands, as the shared status markup needs them by role. */
const SETTINGS_CONFLICT_COMMAND_IDS: DocumentConflictCommands = {
  review: "settings.reviewConflict",
  keep: "settings.keepMine",
  reload: "settings.useDisk",
  cancel: "settings.cancelConflict",
};

/** How many views have been given ids. Ids must be unique in the page, and two views mounted by one host are two render roots. */
let viewsMade = 0;
/**
 * Game settings in one form: a field goes into the document when it is left, and Save writes the document.
 * A disk conflict offers the host's supported resolution choices (ADR 0022 D3.5), rendered by the shared status blocks.
 */
export function SettingsView({ doc, capabilities, pendingEdits, onEdited }: SettingsViewProps) {
  const snapshot = useDocumentSnapshot(doc);
  const [fieldHelp, setFieldHelp] = useState<{ readonly title: string; readonly markdown: string } | null>(null);
  const helpInvoker = useRef<HelpInvokerRef>({ current: null });
  const [savePending, setSavePending] = useState(false);
  const [sectionLabel, setSectionLabel] = useState("");
  /** The form holds text the document does not: it is still being typed, or the file cannot store it. */
  const [drafting, setDrafting] = useState(false);
  /** Why the last save wrote nothing: a field holds text the file cannot store. */
  const [held, setHeld] = useState<string | null>(null);
  const noteDrafting = useCallback((next: boolean): void => {
    setDrafting(next);
    if (!next) setHeld(null);
  }, []);
  // Another view of this document may hold the text, so its going is heard through the document as well.
  useEffect(() => { if (!pendingEdits.holdsDraft()) setHeld(null); }, [snapshot, pendingEdits]);
  useEffect(() => onFieldDrafts(pendingEdits, () => { if (!pendingEdits.holdsDraft()) setHeld(null); }), [pendingEdits]);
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
      .then(async () => {
        // A save follows this choice, so ask the fields first: refused afterwards, the choice would be used up and
        // nothing written.
        if (choice === "keep-local" && capabilities.has("conflictAutoSave")) {
          const settled = await pendingEdits.settle("explicit");
          if (!settled.ok) return { ok: false as const, message: `Not saved: ${settled.message}` };
        }
        return whileFieldsWait(pendingEdits, async () => {
          const answered = await doc.resolveConflict(choice);
          // Text typed against the version being replaced goes with it.
          if (answered.ok && choice === "reload") await pendingEdits.settle("revert");
          return answered;
        });
      })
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
    canReload: reloadReason({ conflict: conflict, dismissed: conflictChoicesDismissed, busy: resolving, canReload: capabilities.has("conflictReload") }),
    canCancel: conflict !== null && !conflictChoicesDismissed && !resolving,
    canSave: saveReason({ readOnly, saving: savePending || snapshot.saving, conflict: conflict !== null, dirty: snapshot.dirty || drafting }),
    review: () => setConflictChoicesDismissed(false),
    keep: () => { void resolve("keep-local"); },
    reload: () => { void resolve("reload"); },
    cancel: () => setConflictChoicesDismissed(true),
    save: () => {
      saveErrorAtStart.current = snapshot.saveError;
      setSavePending(true);
      setHeld(null);
      // Ctrl+S keeps focus in the field, so its text goes into the document first; text the file cannot store refuses.
      void pendingEdits.settle("explicit").then(async (settled) => {
        if (settled.ok) await doc.save();
        else setHeld(settled.message);
      }).catch(() => undefined).finally(() => setSavePending(false));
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
      <DocumentHeader class="tkr-settings-header" icon="settings" trail={sectionLabel === "" ? [documentFileName(doc.identity.path)] : [documentFileName(doc.identity.path), sectionLabel]} title="Game settings" titleClass="tkr-settings-heading" />
      <DocumentReadOnlyNote prefix="tkr-settings" readOnly={snapshot.readOnly} />
      {conflict === null ? null : (
        <DocumentConflictGroup
          prefix="tkr-settings"
          message={conflict.message}
          externalTitle={conflict.externalTitle}
          dismissed={conflictChoicesDismissed}
          resolveError={resolveError}
          canReload={capabilities.has("conflictReload")}
          autoSave={capabilities.has("conflictAutoSave")}
          commands={SETTINGS_CONFLICT_COMMAND_IDS}
          compare={conflict.externalTitle === null ? undefined : (
            <>
              <dt>Your title</dt>
              <dd>{snapshot.gameTitle}</dd>
              <dt>Title on disk</dt>
              <dd>{conflict.externalTitle}</dd>
            </>
          )}
        />
      )}
      <DocumentSaveState
        prefix="tkr-settings"
        stateId={stateId}
        saving={snapshot.saving || (savePending && snapshot.saveError === saveErrorAtStart.current)}
        dirty={snapshot.dirty}
        held={drafting}
      />
      <CommandButton command="settings.save" data-editor-save="true" class="tkr-settings-save">Save</CommandButton>
      {failure === null || (failure.kind === "conflict" && conflict !== null) ? null : (
        <p key={failureShown.current.key} class="tkr-settings-error" role="alert">
          {failure.message}
        </p>
      )}
      {held === null ? null : <p class="tkr-settings-error" role="alert">Not saved: {held}</p>}
      <GameSettingsForm doc={doc} snapshot={snapshot} pendingEdits={pendingEdits} ids={ids} readOnly={readOnly} onEdited={onEdited} onSection={setSectionLabel} onDrafting={noteDrafting} />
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
