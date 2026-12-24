import { createEditTracker, type PendingEdits, type SpriteCommand, type SpriteDocumentSnapshot } from "@tk-reawakened/editor-model";
import type { DocumentEdited } from "@tk-reawakened/platform-services";
import type { JSX } from "preact";
import { useEffect, useLayoutEffect, useRef, useState } from "preact/hooks";
import { useOwnPendingEdits } from "./field-drafts.tsx";
import { usePropertyFields, type PropertyFieldLook, type PropertyFields } from "./property-fields.tsx";
import { useSaveState } from "./save-state.ts";
import type { SpriteViewDocument } from "./sprite-view.tsx";
import { useDocumentSnapshot } from "./use-document.ts";

/** One box of the form: how to read its value from the document, and the edit that stores another. */
interface Box {
  readonly label: string;
  readonly read: (now: SpriteDocumentSnapshot) => string | number;
  readonly command: (value: never) => SpriteCommand;
  readonly problem?: ((value: never) => string | null) | undefined;
}

interface Range { readonly minimum: number; readonly maximum: number }
type Look = Pick<PropertyFieldLook, "hintId" | "hideLabel" | "onFocus" | "class"> & {
  /** What a refused save calls the box, where its label alone would not find it. */
  readonly name?: string;
};

export interface SpriteForm {
  readonly fields: PropertyFields;
  /** Send one edit. Resolves with null when the document took it, else with its reason, which the status line also shows. */
  submit(command: SpriteCommand): Promise<string | null>;
  text(key: string, label: string, read: (now: SpriteDocumentSnapshot) => string, command: (value: string) => SpriteCommand, disabled: boolean, look?: Look): JSX.Element;
  number(key: string, label: string, read: (now: SpriteDocumentSnapshot) => number, range: Range, command: (value: number) => SpriteCommand, disabled: boolean, look?: Look): JSX.Element;
  /** A list or a check box, which goes in as soon as it is changed. */
  choice(key: string, label: string, read: (now: SpriteDocumentSnapshot) => number, command: (value: number) => SpriteCommand): { readonly value: number; choose(value: number): void };
  /** Put a file the author picked in this box and the document, unless the box was typed in while the picker was open. */
  place(key: string, typedBefore: number, reference: string): void;
  readonly feedback: string;
  setFeedback(message: string): void;
  readonly pending: number;
}

/**
 * The boxes of a character, item or enemy, on the shared rule for edits and saves: each goes into the document when it is left,
 * and a value the file cannot store stays in its box and stops a save.
 */
export function useSpriteForm({ doc, pendingEdits, onEdited, noun, disabled }: {
  readonly doc: SpriteViewDocument;
  readonly pendingEdits: PendingEdits | undefined;
  readonly onEdited: (event: DocumentEdited) => void;
  /** What the document is, in lower case. */
  readonly noun: string;
  readonly disabled: boolean;
}): SpriteForm {
  const saveState = useSaveState();
  const snapshot = useDocumentSnapshot(doc);
  const [feedback, setFeedback] = useState("");
  const [pending, setPending] = useState(0);
  const submitted = useRef(createEditTracker());
  const edits = useOwnPendingEdits(pendingEdits);
  useLayoutEffect(() => edits.register(submitted.current), [edits]);
  const boxes = useRef(new Map<string, Box>());

  const submit = async (command: SpriteCommand): Promise<string | null> => {
    const finish = submitted.current.begin();
    setPending((count) => count + 1);
    let problem: string | null = null;
    try {
      if (doc.getSnapshot().conflict !== null) problem = "Resolve conflict first";
      else {
        const result = await doc.apply(command);
        if (result.ok) onEdited({ document: doc.identity.key, editId: result.editId, label: `Edit ${noun}` });
        else problem = result.rejection.message;
      }
    } catch (error) {
      problem = error instanceof Error ? error.message : "Change not applied";
    } finally {
      setFeedback(problem ?? saveState.note(`Unsaved ${noun} change`) ?? "");
      setPending((count) => count - 1);
      finish();
    }
    return problem;
  };

  const fields = usePropertyFields({
    pendingEdits: edits,
    readOnly: disabled,
    // Asked for the document as it is now: it may have changed since the form was drawn.
    stored: (key) => boxes.current.get(key)?.read(doc.getSnapshot()) ?? null,
    problem: (key, value) => {
      if (typeof value === "string") return value.includes("\0") ? "Invalid character" : null;
      return boxes.current.get(key)?.problem?.(value as never) ?? null;
    },
    send: (key, value) => submit(boxes.current.get(key)!.command(value as never)),
    // The box may be in a section that is not on screen, so a refusal names it.
    noun: (key) => boxes.current.get(key)?.label ?? `An ${noun} field`,
  });

  const drop = useRef(fields.drop);
  drop.current = fields.drop;
  const observed = useRef(snapshot);
  useEffect(() => {
    observed.current = doc.getSnapshot();
    return doc.subscribe(() => {
      const previous = observed.current;
      const next = doc.getSnapshot();
      observed.current = next;
      if (previous.conflict !== null && next.conflict === null && !next.dirty && next.edits.length === 0) {
        drop.current();
        setFeedback("Reloaded from disk");
      }
    });
  }, [doc]);

  return {
    fields,
    submit,
    text: (key, label, read, command, off, look = {}) => {
      boxes.current.set(key, { label: look.name ?? label, read, command });
      return fields.field(key, label, read(snapshot), off, { stacked: true, ...look });
    },
    number: (key, label, read, range, command, off, look = {}) => {
      boxes.current.set(key, { label: look.name ?? label, read, command, problem: (value: number) => Number.isSafeInteger(value) && value >= range.minimum && value <= range.maximum ? null
        : `Enter a whole number from ${range.minimum} to ${range.maximum}.` });
      return fields.field(key, label, read(snapshot), off, { stacked: true, ...range, ...look });
    },
    choice: (key, label, read, command) => {
      boxes.current.set(key, { label, read, command });
      return { value: Number(fields.text(key, read(snapshot))), choose: (value) => fields.choose(key, value) };
    },
    place: (key, typedBefore, reference) => {
      if (fields.typed(key) === typedBefore) fields.choose(key, reference);
      else setFeedback("Newer edit kept");
    },
    feedback,
    setFeedback,
    pending,
  };
}
