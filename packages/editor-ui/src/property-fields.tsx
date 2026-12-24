import type { PendingEdits } from "@tk-reawakened/editor-model";
import type { JSX } from "preact";
import { useEffect, useId, useRef } from "preact/hooks";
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
  /** What the fields belong to, as in "an artwork field". A form that can hide a box names it here, so it can be found. */
  readonly noun: string | ((key: string) => string);
}

/** How a box is drawn in a form with its own layout. */
export interface PropertyFieldLook {
  /** The label, then the box, its reason and Discard, each placed by the form's own layout. */
  readonly stacked?: boolean;
  /** Keeps the label for assistive technology only, where a table already names the value. */
  readonly hideLabel?: boolean;
  readonly minimum?: number;
  readonly maximum?: number;
  /** How far one press of the arrow keys goes; whole numbers when absent, and "any" for a value that need not be whole. */
  readonly step?: number | "any";
  /** A class for the box itself, for its width. */
  readonly class?: string;
  /** False for a name or code, which a spelling checker would only mark as wrong. */
  readonly spellcheck?: boolean;
  /** A hint that describes the box whether or not something is wrong. */
  readonly hintId?: string | undefined;
  readonly onFocus?: (() => void) | undefined;
}

export interface PropertyFields {
  readonly events: FieldDrafts<Record<string, string>>["events"];
  /** One labelled box, with its reason and Discard beside it while the document cannot store its text. */
  field(key: string, label: string, stored: string | number, disabled: boolean, look?: PropertyFieldLook): JSX.Element;
  /** Drop the text of these fields, or of every field, as when the document is replaced by its file. */
  drop(test?: (key: string) => boolean): void;
  /** What the box shows: its draft when it holds one, else this stored value. */
  text(key: string, stored: string | number): string;
  /** Give a box a value that was picked, not typed: it goes into the document at once. */
  choose(key: string, value: string | number): void;
  /** The boxes whose text the document does not have and cannot store, or has refused. */
  problems(): readonly string[];
  /** Counts what has been typed in a box, so an answer that comes later can tell whether it was typed in meanwhile. */
  typed(key: string): number;
}

/** The boxes of a document edited one property at a time, each on the shared rule: it goes in when it is left. */
export function usePropertyFields(rules: PropertyFieldRules): PropertyFields {
  const id = useId();
  const boxes = useRef(new Map<string, HTMLElement>());
  /** The document's reason for each box it refused. */
  const reasons = useRef(new Map<string, string>());
  const typed = useRef(new Map<string, number>());
  /** The drafts a refusal is about: the shared rule asks what differs just before it asks for the words. */
  const held = useRef<readonly string[]>([]);
  const holding = (): string => typeof rules.noun === "string" ? rules.noun : rules.noun(held.current[0] ?? "");
  const stage = (key: string, text: string): void => {
    typed.current.set(key, (typed.current.get(key) ?? 0) + 1);
    fields.stage(key, text);
  };
  const problemOf = (key: string, text: string): string | null => {
    if (typeof rules.stored(key) !== "number") return rules.problem(key, text);
    return text.trim() === "" || !Number.isFinite(Number(text)) ? "Enter a number." : rules.problem(key, Number(text));
  };
  const fields = useFieldDrafts<Record<string, string>>({
    pendingEdits: rules.pendingEdits,
    readOnly: rules.readOnly,
    changed: (drafts) => {
      const changed = Object.entries(drafts).filter(([key, text]) => {
        const stored = rules.stored(key);
        return stored !== null && (typeof stored === "number" ? text!.trim() === "" || Number(text) !== stored : text !== stored);
      });
      held.current = changed.map(([key]) => key);
      return Object.fromEntries(changed);
    },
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
      get explicit() { return `${holding()} holds a value the file cannot store; correct it or discard it`; },
      get guard() { return `${holding()} holds a value that is not in the document yet; correct it or discard it`; },
      get "package-preflight"() { return `${holding()} has an error. Fix it or discard it before packaging`; },
    },
  });
  // A box can go away with what it belongs to, such as a removed colour. Kept, its text would be back with the next one.
  useEffect(() => {
    const gone = Object.keys(fields.drafts).filter((key) => rules.stored(key) === null);
    if (gone.length > 0) fields.forget(gone);
  });
  const reason = (key: string): string | null => {
    const draft = fields.drafts[key];
    if (draft === undefined) return null;
    return problemOf(key, draft) ?? (fields.refusal?.fields.includes(key) === true ? reasons.current.get(key) ?? fields.refusal.message : null);
  };
  return {
    events: fields.events,
    drop: (test = () => true) => fields.discard([...typed.current.keys()].filter(test)),
    text: (key, stored) => fields.drafts[key] ?? String(stored),
    choose: (key, value) => { fields.choose(); stage(key, String(value)); },
    problems: () => Object.keys(fields.drafts).filter((key) => rules.stored(key) !== null && reason(key) !== null),
    typed: (key) => typed.current.get(key) ?? 0,
    field: (key, label, stored, disabled, look = {}) => {
      const draft = fields.drafts[key];
      const refused = fields.refusal?.fields.includes(key) === true ? fields.refusal : null;
      const problem = reason(key);
      const problemId = `${id}-${key}`;
      const box = (element: HTMLElement | null): void => { if (element === null) boxes.current.delete(key); else boxes.current.set(key, element); };
      const describedBy = [problem === null ? undefined : problemId, look.hintId].filter((part) => part !== undefined).join(" ") || undefined;
      const input = typeof stored === "number"
        ? <NumberInput label={label} field={key} value={draft ?? stored} disabled={disabled} invalid={problem !== null} minimum={look.minimum} maximum={look.maximum} step={look.step} class={look.class}
            describedBy={describedBy} onText={(text) => stage(key, text)} />
        : <input aria-label={label} data-draft-field={key} class={look.class} type="text" spellcheck={look.spellcheck} value={draft ?? stored} disabled={disabled} aria-invalid={problem !== null ? true : undefined}
            aria-describedby={describedBy} onFocus={look.onFocus} onInput={(event) => stage(key, event.currentTarget.value)} />;
      const discard = <DiscardText disabled={disabled} describedBy={problemId} discard={() => fields.discard([key], () => boxes.current.get(key)?.querySelector("input")?.focus())} />;
      if (look.stacked === true) {
        return <span key={key} ref={box} class="tkr-form-field">
          <label>{look.hideLabel === true ? <span class="tkr-sr-only">{label}</span> : label}{input}</label>
          {problem !== null && <p key={refused?.key} id={problemId} class="tkr-field-error" role="alert">{problem}</p>}
          {problem !== null && discard}
        </span>;
      }
      return <span ref={box} class="tkr-property-field">
        <label>{label}{" "}{input}</label>
        {problem !== null && <span class="tkr-board-object-problem">{" "}<span key={refused?.key} id={problemId} role="alert">{problem}</span>{" "}{discard}</span>}
      </span>;
    },
  };
}
