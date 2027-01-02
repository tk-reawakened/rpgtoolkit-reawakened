import { typedBack, typedTextTaken } from "./field-undo.ts";
import { createEditTracker, createPendingEdits, defineCommands, type PendingEdits } from "@tk-reawakened/editor-model";
import type { JSX } from "preact";
import { useEffect, useLayoutEffect, useRef, useState } from "preact/hooks";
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
  /** The drafts that differ from the document as it is now, not as it was last drawn: a draft left out here is dropped. */
  changed(drafts: Partial<Values>): Partial<Values>;
  /** The part of `changed` the document can take now. What is left out stays in its field. */
  storable(changed: Partial<Values>): Partial<Values>;
  /**
   * Send the values as one edit. Resolves with null when the document took them, else with its reason. A form that
   * sends its fields one by one names those refused; the others went in.
   */
  send(values: Partial<Values>): Promise<string | null | FieldsRefused<Values>>;
  /** Why the host must not go on while a draft is left, in the words after "Not saved:". */
  readonly refusals: Readonly<Record<"explicit" | "guard" | "package-preflight", string>>;
  /** The drafts were dropped because the document went back to its file. */
  reverted?(): void;
}

export interface FieldsRefused<Values extends object> {
  readonly message: string;
  readonly refused: readonly (keyof Values)[];
}

const listeners = new WeakMap<PendingEdits, Set<() => void>>();

/** Hear every change of the field text held for a document, in whichever of its views: discarding text edits no document. */
export function onFieldDrafts(pendingEdits: PendingEdits, heard: () => void): () => void {
  const all = listeners.get(pendingEdits) ?? new Set<() => void>();
  listeners.set(pendingEdits, all.add(heard));
  return () => { all.delete(heard); };
}

/**
 * Take a "Not saved" line away once the text it speaks of changes: it answered a save asked for before that. `clear` is
 * given to the message's own setter, so another message in the same line stays.
 */
export function useNotSavedLine(pendingEdits: PendingEdits, setMessage: (update: (message: string | null) => string | null) => void): void {
  useEffect(() => onFieldDrafts(pendingEdits, () => setMessage((message) => message?.startsWith("Not saved: ") === true ? null : message)), [pendingEdits]);
}

/** The host's registry, or the form's own when it is mounted without one, so its boxes follow the rule either way. */
export function useOwnPendingEdits(given: PendingEdits | undefined): PendingEdits {
  const own = useRef<PendingEdits | null>(null);
  return given ?? (own.current ??= createPendingEdits());
}

/** The forms of a document whose fields must wait, with what to run once they need not. */
const waits = new WeakMap<PendingEdits, { count: number; readonly then: Set<() => void> }>();

/**
 * Send no field of this document while `work` runs. The answer to a conflict needs it: the document may be edited again
 * the moment the disk version is in, and text typed against the old version would go on top of it before the caller
 * could drop it. The forms have been drawn with the new state before this resolves, so a save may follow at once.
 */
export async function whileFieldsWait<Result>(pendingEdits: PendingEdits, work: () => Promise<Result>): Promise<Result> {
  const wait = waits.get(pendingEdits) ?? { count: 0, then: new Set<() => void>() };
  wait.count += 1;
  waits.set(pendingEdits, wait);
  try {
    const result = await work();
    await new Promise<void>((resolve) => setTimeout(resolve, 0));
    return result;
  } finally {
    wait.count -= 1;
    if (wait.count === 0) {
      waits.delete(pendingEdits);
      for (const then of wait.then) then();
    }
  }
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
  /**
   * Drop these fields' drafts, so they show the document's values again. `then` runs once they do. `keep` is what a
   * field holding several values (a list) still has to say once its bad part is gone; it goes in at once.
   */
  discard(fields: readonly (keyof Values)[], then?: () => void, keep?: Partial<Values>): void;
  /** Drop the drafts of fields that are no longer there. Unlike a discard, it leaves the box being typed in alone. */
  forget(fields: readonly (keyof Values)[]): void;
  /** Put these on the element around the form's fields. */
  readonly events: {
    readonly onInputCapture: (event: Event) => void;
    readonly onChange: () => void;
    readonly onFocusOut: (event: Event) => void;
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
  /** The values being sent, or null. */
  const sending = useRef<Partial<Values> | null>(null);
  const again = useRef(false);
  /** The send that follows was asked for by a save, so it tries refused values again too. */
  const retrying = useRef(false);
  const refusals = useRef(0);
  /** The document's reason while a value it refused is still a draft: a save that stops on it says this. */
  const refused = useRef<(FieldDraftRefusal<Values> & { readonly values: Partial<Values> }) | null>(null);
  /** The box being typed in: the target of the last input event, until its change event. */
  const typingIn = useRef<EventTarget | null>(null);
  /** The field that box stages. */
  const typingField = useRef<keyof Values | null>(null);
  /** What this field's draft was when typing in the box began: absent before the first staged text, then wrapped. */
  const arrivedWith = useRef<{ readonly draft: unknown } | null>(null);
  /** The text now coming in is what the box held on arrival. */
  const broughtBack = useRef(false);
  const afterDiscard = useRef<(() => void) | null>(null);
  const draftVersion = useRef(0);

  const sendWaiting = useRef((): void => { if (typingIn.current === null) commitNow.current(); });
  const commitNow = useRef<() => void>(() => undefined);

  const publish = (next: Partial<Values>): void => {
    if (Object.keys(next).length > 0) draftVersion.current += 1;
    latest.current = next;
    setDrafts(next);
    for (const heard of listeners.get(rulesNow.current.pendingEdits) ?? []) heard();
  };
  const keep = (test: (field: keyof Values, value: unknown) => boolean): Partial<Values> =>
    Object.fromEntries(Object.entries(latest.current).filter(([field, value]) => test(field as keyof Values, value))) as Partial<Values>;
  const holds = (): boolean => Object.keys(rulesNow.current.changed(latest.current)).length > 0;
  /** Everything held could go in, were the form not shut. */
  const waitsForForm = (): boolean => {
    const { changed, storable, readOnly } = rulesNow.current;
    const held = changed(latest.current);
    return readOnly && Object.keys(held).length > 0 && Object.keys(storable(held)).length === Object.keys(held).length
      && Object.keys(stillRefused()).length === 0;
  };
  /** The values the document refused that are drafts yet, just as it refused them. */
  const stillRefused = (): Partial<Values> => keep((field, value) => refused.current !== null && field in refused.current.values && refused.current.values[field] === value);
  const refuse = (message: string, sent: Partial<Values>): void => {
    refusals.current += 1;
    // One reason is shown at a time, but every refused value still held must be there to discard.
    const values = { ...stillRefused(), ...sent };
    refused.current = { message, fields: Object.keys(values) as (keyof Values)[], key: refusals.current, values };
    setRefusal(refused.current);
  };
  const accept = (): void => {
    refused.current = null;
    setRefusal(null);
  };

  /** Send every draft the document can take as one edit. One send runs at a time; a change made meanwhile follows it. */
  const commit = (retry = false): void => {
    if (rulesNow.current.readOnly) return;
    const wait = waits.get(rulesNow.current.pendingEdits);
    if (wait !== undefined) { wait.then.add(sendWaiting.current); return; }
    if (sending.current !== null) {
      const now = sending.current;
      again.current = true;
      // A value that is being tried this moment is not tried once more for the same save: the save would never see the
      // form at rest, and would give that as its reason instead of the document's.
      retrying.current ||= retry && Object.entries(stillRefused()).some(([field, value]) => now[field as keyof Values] !== value);
      return;
    }
    // Text put back to the document's value is no longer a draft. Kept, it would hide the document's next change, such
    // as an undo, and a later save would write it.
    const differs = rulesNow.current.changed(latest.current);
    if (Object.keys(latest.current).some((field) => !(field in differs))) publish(keep((field) => field in differs));
    if (refused.current !== null && !refused.current.fields.some((field) => field in latest.current)) accept();
    const takeable = rulesNow.current.storable(rulesNow.current.changed(latest.current));
    // A refused value is tried again when it is typed again or a save asks, never beside another field's value: that
    // one would be refused with it.
    const before = stillRefused();
    // An answer can arrive while another box is typed in. Only a save takes that box's text before it is left.
    const open = !retry && typingIn.current !== null && typingIn.current === document.activeElement ? typingField.current : null;
    const fresh = Object.fromEntries(Object.entries(takeable).filter(([field]) => !(field in before) && field !== open)) as Partial<Values>;
    const sent = Object.keys(fresh).length === 0 && retry ? takeable : fresh;
    if (retry && sent === fresh && Object.keys(before).length > 0) { again.current = true; retrying.current = true; }
    if (Object.keys(sent).length === 0) return;
    const finish = submitted.current.begin();
    sending.current = sent;
    void Promise.resolve()
      .then(() => rulesNow.current.send(sent))
      .then((problem) => {
        const bad = problem === null ? {} : typeof problem === "string" ? sent
          : Object.fromEntries(Object.entries(sent).filter(([field]) => problem.refused.includes(field as keyof Values))) as Partial<Values>;
        // Drop only what went in unchanged: a field typed in again while this ran keeps its newer draft.
        if (Object.keys(bad).length < Object.keys(sent).length) publish(keep((field, value) => !(field in sent) || field in bad || sent[field] !== value));
        if (problem !== null) {
          // Text discarded or typed again while this ran is no longer what was refused.
          if (Object.entries(bad).some(([field, value]) => latest.current[field as keyof Values] === value)) refuse(typeof problem === "string" ? problem : problem.message, bad);
          return;
        }
        if (Object.keys(stillRefused()).length === 0) accept();
        // Only this form's own box: another form may be typed in by now.
        if (Object.keys(latest.current).length === 0 && typingIn.current !== null && typingIn.current === document.activeElement) typedTextTaken(document);
      })
      .catch((error: unknown) => refuse(error instanceof Error ? error.message : String(error), sent))
      .finally(() => {
        finish();
        sending.current = null;
        if (again.current) {
          const ask = retrying.current;
          again.current = false;
          retrying.current = false;
          commit(ask);
        }
      });
  };

  commitNow.current = () => commit();

  const { pendingEdits } = rules;
  useLayoutEffect(() => pendingEdits.register({
    busy: () => submitted.current.busy(),
    holdsDraft: holds,
    draftRevision: () => draftVersion.current,
    // Asked once `idle` has sent everything the document can take, so what is left is what it cannot.
    refusal: (reason) => {
      if ((reason !== "explicit" && reason !== "guard" && reason !== "package-preflight") || !holds()) return null;
      if (waitsForForm()) return "the editor is busy with an earlier change or save; try again in a moment";
      return reason !== "package-preflight" && refused.current !== null ? refused.current.message : rulesNow.current.refusals[reason];
    },
    idle: async (reason) => {
      // Ctrl+S keeps focus in the box, so text still being typed goes in before a save, autosave, save guard or package
      // check reads the document. A query or a revert sends nothing.
      const takes = reason === "explicit" || reason === "autosave" || reason === "guard" || reason === "package-preflight";
      if (takes) commit(true);
      await submitted.current.idle(reason);
      // A form can be shut while the document answers another edit. Its text is only late, not wrong, so wait for that
      // answer, and for the form to be drawn open again.
      if (takes && waitsForForm() && rulesNow.current.pendingEdits.busy()) {
        while (rulesNow.current.pendingEdits.busy()) await new Promise((resolve) => setTimeout(resolve, 5));
        await new Promise((resolve) => setTimeout(resolve, 0));
        commit(true);
        await submitted.current.idle(reason);
      }
      if (reason !== "revert") return;
      publish({});
      accept();
      rulesNow.current.reverted?.();
    },
  }), [pendingEdits]);

  // A choice goes in as soon as it is staged; typed text waits for its box's change event.
  useLayoutEffect(() => {
    if (Object.keys(drafts).length === 0) return;
    if (typingIn.current !== null && typingIn.current === document.activeElement) return;
    typingIn.current = null;
    commit();
    // What could not be sent while the document was busy goes in once it is not.
  }, [drafts, rules.readOnly]);
  useLayoutEffect(() => {
    const then = afterDiscard.current;
    afterDiscard.current = null;
    then?.();
  }, [drafts]);

  return {
    drafts,
    refusal,
    stage: (field, value) => {
      if (typingIn.current !== null) typingField.current = field;
      arrivedWith.current ??= { draft: latest.current[field] };
      const back = broughtBack.current;
      broughtBack.current = false;
      // The box had nothing of its own on arrival, so it has nothing now. Sent, its old text would replace a change the
      // document has had from elsewhere since.
      if (back && arrivedWith.current.draft === undefined) { publish(keep((other) => other !== field)); return; }
      if (refused.current !== null && field in refused.current.values) {
        const { [field]: _again, ...values } = refused.current.values;
        refused.current = { ...refused.current, values: values as Partial<Values> };
      }
      publish({ ...latest.current, [field]: value });
    },
    choose: () => { typingIn.current = null; broughtBack.current = false; },
    discard: (fields, then, kept = {}) => {
      typingIn.current = null;
      afterDiscard.current = then ?? null;
      accept();
      publish({ ...keep((field) => !fields.includes(field)), ...kept });
    },
    forget: (fields) => {
      publish(keep((field) => !fields.includes(field)));
      if (refused.current !== null && !refused.current.fields.some((field) => field in latest.current)) accept();
    },
    events: {
      // Capture phase: a browser runs the re-render, and with it the check above, between the field's own listener and a
      // bubbling one, so the box must be marked before the field stages its text.
      // Text brought back to its start is no draft to keep: it would stay on top of what a document Undo does next.
      onInputCapture: (event) => {
        if (typingIn.current !== event.target) arrivedWith.current = null;
        broughtBack.current = typedBack(event.target);
        typingIn.current = broughtBack.current ? null : event.target;
      },
      onChange: () => { typingIn.current = null; commit(); },
      // A browser sends no change event for text typed back to what its box held on arrival, and the document may hold
      // something else by then.
      onFocusOut: (event) => {
        if (typingIn.current !== event.target) return;
        typingIn.current = null;
        commit();
      },
    },
  };
}

export interface DiscardTextContext {
  /** True, or why nothing can be discarded now. */
  readonly enabled: true | string;
  discard(): void;
}

/** A form puts this in its own command scope too, so the palette offers it for the field that needs it (ADR 0038). */
export const DISCARD_TEXT_COMMANDS = defineCommands<DiscardTextContext>([
  { id: "form.discardText", label: "Discard unapplied text", category: "Edit",
    description: "Put back the value the document holds in a field whose text it cannot store. The text never reached the document, so there is nothing to undo. In a list, only the wrong values go; its other changes go into the document.",
    enabled: (context) => context.enabled, run: (context) => context.discard() },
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
  const commands = useEditorCommands(DISCARD_TEXT_COMMANDS, { enabled: !disabled || "Editing unavailable", discard });
  return <CommandProvider commands={commands}><CommandButton command="form.discardText" class="tkr-discard-text" aria-describedby={describedBy}>Discard unapplied text</CommandButton></CommandProvider>;
}
