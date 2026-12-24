import { useEffect, useState } from "preact/hooks";
import type { JSX } from "preact";

/** The number a box's text stands for; an empty box is no number at all, not zero. */
export const typedNumber = (value: string): number => value.trim() === "" ? Number.NaN : Number(value);

/**
 * A number field that never rewrites what is being typed. A browser gives a number field holding only `-` an empty
 * value; writing the record's number back at that moment would clear the sign, so `-5` would become `5`.
 */
export function NumberInput({ id, label, field, value, disabled, invalid = false, describedBy, minimum, maximum, step, class: className, onText }: {
  readonly id?: string;
  readonly label: string;
  readonly field: string;
  readonly value: string | number;
  readonly disabled: boolean;
  readonly invalid?: boolean;
  readonly describedBy?: string | undefined;
  readonly minimum?: number | undefined;
  readonly maximum?: number | undefined;
  readonly step?: number | "any" | undefined;
  readonly class?: string | undefined;
  readonly onText: (text: string) => void;
}): JSX.Element {
  const [typed, setTyped] = useState<{ readonly text: string; readonly before: string | number } | null>(null);
  // Once the record has taken the typed number, its old number coming back is Discard or Undo, not a refusal.
  useEffect(() => { setTyped((now) => now !== null && !Object.is(value, now.before) && Object.is(Number(value), typedNumber(now.text)) ? { ...now, before: value } : now); }, [value]);
  // The record may take the typed number, or refuse it and stay as it was. Any other number came from elsewhere.
  const current = typed !== null && (Object.is(Number(value), typedNumber(typed.text)) || Object.is(value, typed.before));
  return <input id={id} aria-label={label} data-draft-field={field} aria-describedby={describedBy} type="number" min={minimum} max={maximum} step={step} class={className} value={current ? typed.text : Number.isNaN(value) ? "" : String(value)} aria-invalid={invalid ? true : undefined} disabled={disabled}
    onInput={(event) => { setTyped({ text: event.currentTarget.value, before: value }); onText(event.currentTarget.value); }}
    onBlur={() => setTyped(null)} />;
}
