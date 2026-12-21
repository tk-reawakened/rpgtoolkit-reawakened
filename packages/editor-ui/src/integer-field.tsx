import type { JSX } from "preact";

interface IntegerFieldProps {
  readonly label: string;
  /** Keeps the label for assistive technology only, where a table already names the value. */
  readonly hideLabel?: boolean;
  /** The text the field shows, which may be an uncommitted draft. */
  readonly value: string;
  readonly minimum: number;
  readonly maximum: number;
  readonly disabled: boolean;
  readonly error: string | undefined;
  readonly errorId: string;
  /** A hint that describes the field whether or not it has an error. */
  readonly hintId?: string | undefined;
  /** Whether a new error is announced as an alert. */
  readonly announceError?: boolean;
  readonly onInput: (raw: string) => void;
  readonly onCommit: (raw: string) => void;
}

/** A labelled whole-number input with its error message. Each editor keeps its own rules for drafts and commits. */
export function IntegerField({ label, hideLabel = false, value, minimum, maximum, disabled, error, errorId, hintId, announceError = false, onInput, onCommit }: IntegerFieldProps): JSX.Element {
  const describedBy = [error === undefined ? undefined : errorId, hintId].filter((id) => id !== undefined).join(" ");
  return <>
    <label>{hideLabel ? <span class="tkr-sr-only">{label}</span> : label}<input aria-label={label} type="number" step="1" min={minimum} max={maximum} value={value} disabled={disabled}
      aria-invalid={error === undefined ? undefined : "true"} aria-describedby={describedBy === "" ? undefined : describedBy}
      onInput={(event) => onInput(event.currentTarget.value)}
      onBlur={(event) => onCommit(event.currentTarget.value)} /></label>
    {error !== undefined && <p id={errorId} class="tkr-field-error" role={announceError ? "alert" : undefined}>{error}</p>}
  </>;
}
