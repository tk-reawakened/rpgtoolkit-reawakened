import { createEditTracker, defineCommands, type PendingEdits } from "@tk-reawakened/editor-model";
import type { JSX } from "preact";
import { useLayoutEffect, useRef, useState } from "preact/hooks";
import { CommandButton, CommandProvider, useEditorCommands } from "./command-scope.tsx";

/**
 * The one way an ordinary form holds what a creator types (docs/editor-features.md, "One rule for edits and saves";
 * ADR 0022, amendment of 2026-12-23). A typed value is a draft until its field is left, a choice goes in at once, and
 * each goes into the document as one undo step. There is no Apply. A value the file cannot store stays in its field and
 * never reaches the document; a save, a save guard and packaging refuse while it stands, and "Discard unapplied text"
 * puts the document's value back.
 *
 * The form keeps its own rules: which drafts differ from the document, which of them it can store, and how to send
 * them. This hook keeps the order of events, which is the part that is easy to get wrong.
 */
export interface FieldDraftRules<Values extends object> {
  /** The host's document-scoped registry: a save waits for this form and hears its refusal. */
  readonly pendingEdits: PendingEdits;
  /** While true nothing is sent; drafts are kept. */
  readonly readOnly: boolean;
  /** The drafts that differ from the document as it is now. */
  changed(drafts: Partial<Values>): Partial<Values>;
  /** The part of `changed` the document can take now. What is left out stays in its field. */
  storable(changed: Partial<Values>): Partial<Values>;
  /** Send the values as one edit. Resolves with null when the document took them, else with its reason. */
  send(values: Partial<Values>): Promise<string | null>;
  /** Why the host must not go on while a draft is left, in the words after "Not saved:". */
  readonly refusals: Readonly<Record<"explicit" | "guard" | "package-preflight", string>>;
  /** The drafts were dropped because the document went back to its file. */
  reverted?(): void;
}

export interface FieldDraftRefusal<Values extends object> {
  readonly message: string;
  /** The fields that were sent and are still drafts. */
  readonly fields: readonly (keyof Values)[];
  /** Changes with every refusal, so the same words are announced again. */
  readonly key: number;
}

export interface FieldDrafts<Values extends object> {
  readonly drafts: Partial<Values>;
  /** The document's reason for not taking the last values sent, or null. */
  readonly refusal: FieldDraftRefusal<Values> | null;
  /** Hold a value for a field. It goes in once the field is left, or at once when it was not typed. */
  stage<Key extends keyof Values>(field: Key, value: Values[Key]): void;
  /** The next staged value is a choice, whatever box has focus: a browser may leave focus in the box beside a clicked button. */
  choose(): void;
  /** Drop these fields' drafts, so they show the document's values again. `then` runs once they do. */
  discard(fields: readonly (keyof Values)[], then?: () => void): void;
  /** Put these on the element around the form's fields. */
  readonly events: {
    readonly onInputCapture: (event: Event) => void;
    readonly onChange: () => void;
  };
}

export function useFieldDrafts<Values extends object>(rules: FieldDraftRules<Values>): FieldDrafts<Values> {
  const [drafts, setDrafts] = useState<Partial<Values>>({});
  const [refusal, setRefusal] = useState<FieldDraftRefusal<Values> | null>(null);
  // Kept beside the state because a host's save runs outside a render and must see the latest keystroke.
  const latest = useRef(drafts);
  latest.current = drafts;
  const rulesNow = useRef(rules);
  rulesNow.current = rules;
  const submitted = useRef(createEditTracker());
  const sending = useRef(false);
  const again = useRef(false);
  const refusals = useRef(0);
  /** The box being typed in: the target of the last input event, until its change event. */
  const typingIn = useRef<EventTarget | null>(null);
  const afterDiscard = useRef<(() => void) | null>(null);

  const publish = (next: Partial<Values>): void => {
    latest.current = next;
    setDrafts(next);
  };
  const keep = (test: (field: keyof Values, value: unknown) => boolean): Partial<Values> =>
    Object.fromEntries(Object.entries(latest.current).filter(([field, value]) => test(field as keyof Values, value))) as Partial<Values>;
  const holds = (): boolean => Object.keys(rulesNow.current.changed(latest.current)).length > 0;
  const refuse = (message: string, sent: Partial<Values>): void => {
    refusals.current += 1;
    setRefusal({ message, fields: Object.keys(sent) as (keyof Values)[], key: refusals.current });
  };

  /** Send every draft the document can take as one edit. One send runs at a time; a change made meanwhile follows it. */
  const commit = (): void => {
    if (rulesNow.current.readOnly) return;
    if (sending.current) { again.current = true; return; }
    const sent = rulesNow.current.storable(rulesNow.current.changed(latest.current));
    if (Object.keys(sent).length === 0) return;
    const finish = submitted.current.begin();
    sending.current = true;
    void Promise.resolve()
      .then(() => rulesNow.current.send(sent))
      .then((problem) => {
        if (problem !== null) { refuse(problem, sent); return; }
        setRefusal(null);
        // Drop only what went in unchanged: a field typed in again while this ran keeps its newer draft.
        publish(keep((field, value) => !(field in sent) || sent[field] !== value));
      })
      .catch((error: unknown) => refuse(error instanceof Error ? error.message : String(error), sent))
      .finally(() => {
        finish();
        sending.current = false;
        if (again.current) { again.current = false; commit(); }
      });
  };

  const { pendingEdits } = rules;
  useLayoutEffect(() => pendingEdits.register({
    busy: () => submitted.current.busy(),
    holdsDraft: holds,
    // Asked once `idle` has sent everything the document can take, so what is left is what it cannot.
    refusal: (reason) => (reason === "explicit" || reason === "guard" || reason === "package-preflight") && holds()
      ? rulesNow.current.refusals[reason]
      : null,
    idle: async (reason) => {
      // Ctrl+S keeps focus in the box, so text still being typed goes in before a save, autosave, save guard or package
      // check reads the document. A query or a revert sends nothing.
      if (reason === "explicit" || reason === "autosave" || reason === "guard" || reason === "package-preflight") commit();
      await submitted.current.idle(reason);
      if (reason !== "revert") return;
      publish({});
      setRefusal(null);
      rulesNow.current.reverted?.();
    },
  }), [pendingEdits]);

  // A choice goes in as soon as it is staged; typed text waits for its box's change event.
  useLayoutEffect(() => {
    if (Object.keys(drafts).length === 0) return;
    if (typingIn.current !== null && typingIn.current === document.activeElement) return;
    typingIn.current = null;
    commit();
  }, [drafts]);
  useLayoutEffect(() => {
    const then = afterDiscard.current;
    afterDiscard.current = null;
    then?.();
  }, [drafts]);

  return {
    drafts,
    refusal,
    stage: (field, value) => publish({ ...latest.current, [field]: value }),
    choose: () => { typingIn.current = null; },
    discard: (fields, then) => {
      typingIn.current = null;
      afterDiscard.current = then ?? null;
      setRefusal(null);
      publish(keep((field) => !fields.includes(field)));
    },
    events: {
      // Capture phase: a browser runs the re-render, and with it the check above, between the field's own listener and a
      // bubbling one, so the box must be marked before the field stages its text.
      onInputCapture: (event) => { typingIn.current = event.target; },
      onChange: () => { typingIn.current = null; commit(); },
    },
  };
}

const DISCARD_TEXT = defineCommands<{ readonly disabled: boolean; discard(): void }>([
  { id: "form.discardText", label: "Discard unapplied text", category: "Edit",
    description: "Put back the value the document holds in a field whose text it cannot store. The document is not changed, so there is nothing to undo.",
    enabled: (context) => !context.disabled || "Editing unavailable", run: (context) => context.discard() },
]);

/**
 * The control beside a field whose text the document cannot store. A form can show one for each such field, so each owns
 * a scope for the same command.
 */
export function DiscardText({ disabled = false, describedBy, discard }: {
  readonly disabled?: boolean;
  /** The element that says what is wrong, so the button is not read out without its field. */
  readonly describedBy?: string | undefined;
  readonly discard: () => void;
}): JSX.Element {
  const commands = useEditorCommands(DISCARD_TEXT, { disabled, discard });
  return <CommandProvider commands={commands}><CommandButton command="form.discardText" class="tkr-discard-text" aria-describedby={describedBy}>Discard unapplied text</CommandButton></CommandProvider>;
}
