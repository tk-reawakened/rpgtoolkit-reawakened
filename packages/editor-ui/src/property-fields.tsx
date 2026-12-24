import type { PendingEdits } from "@tk-reawakened/editor-model";
import type { JSX } from "preact";
import { useId, useRef } from "preact/hooks";
import { DiscardText, useFieldDrafts, type FieldDrafts } from "./field-drafts.tsx";
import { NumberInput } from "./number-input.tsx";

/** One stored property's box, for a document edited one property at a time. */
export interface PropertyFieldRules {
  readonly pendingEdits: PendingEdits;
  readonly readOnly: boolean;
  /** What the document holds for this key now, or null when nothing of that name is left to edit. */
  stored(key: string): string | number | null;
  /** Why the document cannot store this value, before it is asked. */
  problem(key: string, value: string | number): string | null;
  /** Send one property as one edit. Resolves with null when the document took it, else with its reason. */
  send(key: string, value: string | number): Promise<string | null>;
  /** What the fields belong to, as in "an artwork field". */
  readonly noun: string;
}

export interface PropertyFields {
  readonly events: FieldDrafts<Record<string, string>>["events"];
  /** One labelled box, with its reason and Discard beside it while the document cannot store its text. */
  field(key: string, label: string, stored: string | number, disabled: boolean): JSX.Element;
  /** Drop every field's text, as when the document is replaced by its file. */
  drop(): void;
}

/** The boxes of a document edited one property at a time, each on the shared rule: it goes in when it is left. */
export function usePropertyFields(rules: PropertyFieldRules): PropertyFields {
  const id = useId();
  const boxes = useRef(new Map<string, HTMLElement>());
  /** The document's reason for each box it refused. */
  const reasons = useRef(new Map<string, string>());
  const problemOf = (key: string, text: string): string | null => {
    if (typeof rules.stored(key) !== "number") return rules.problem(key, text);
    return text.trim() === "" || !Number.isFinite(Number(text)) ? "Enter a number." : rules.problem(key, Number(text));
  };
  const fields = useFieldDrafts<Record<string, string>>({
    pendingEdits: rules.pendingEdits,
    readOnly: rules.readOnly,
    changed: (drafts) => Object.fromEntries(Object.entries(drafts).filter(([key, text]) => {
      const stored = rules.stored(key);
      return stored !== null && (typeof stored === "number" ? text!.trim() === "" || Number(text) !== stored : text !== stored);
    })),
    storable: (changed) => Object.fromEntries(Object.entries(changed).filter(([key, text]) => problemOf(key, text!) === null)),
    send: async (values) => {
      // One at a time, and a refused one never holds the others back.
      const refused: string[] = [];
      for (const [key, text] of Object.entries(values)) {
        const problem = await rules.send(key, typeof rules.stored(key) === "number" ? Number(text) : text!);
        if (problem === null) continue;
        refused.push(key);
        reasons.current.set(key, problem);
      }
      return refused.length === 0 ? null : { message: reasons.current.get(refused[0]!)!, refused };
    },
    refusals: {
      explicit: `${rules.noun} holds a value the file cannot store; correct it or discard it`,
      guard: `${rules.noun} holds a value that is not in the document yet; correct it or discard it`,
      "package-preflight": `${rules.noun} has an error. Fix it or discard it before packaging`,
    },
  });
  return {
    events: fields.events,
    drop: () => fields.discard(Object.keys(fields.drafts)),
    field: (key, label, stored, disabled) => {
      const draft = fields.drafts[key];
      const refused = fields.refusal?.fields.includes(key) === true ? fields.refusal : null;
      const problem = (draft === undefined ? null : problemOf(key, draft)) ?? (refused === null ? null : reasons.current.get(key) ?? refused.message);
      const problemId = `${id}-${key}`;
      const box = (element: HTMLElement | null): void => { if (element === null) boxes.current.delete(key); else boxes.current.set(key, element); };
      return <span ref={box} class="tkr-property-field">
        <label>{label}{" "}{typeof stored === "number"
          ? <NumberInput label={label} field={key} value={draft ?? stored} disabled={disabled} invalid={problem !== null}
              describedBy={problem === null ? undefined : problemId} onText={(text) => fields.stage(key, text)} />
          : <input aria-label={label} data-draft-field={key} type="text" value={draft ?? stored} disabled={disabled} aria-invalid={problem !== null ? true : undefined}
              aria-describedby={problem === null ? undefined : problemId} onInput={(event) => fields.stage(key, event.currentTarget.value)} />}</label>
        {problem !== null && <span class="tkr-board-object-problem">{" "}<span key={refused?.key} id={problemId} role="alert">{problem}</span>{" "}
          <DiscardText disabled={disabled} describedBy={problemId} discard={() => fields.discard([key], () => boxes.current.get(key)?.querySelector("input")?.focus())} /></span>}
      </span>;
    },
  };
}
