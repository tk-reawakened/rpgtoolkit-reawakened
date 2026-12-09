import type { ComponentChildren } from "preact";

export interface HelpTipProps {
  /** What the help is about; the button is named "Help: <label>". */
  readonly label: string;
  readonly children: ComponentChildren;
}

/**
 * How-to text kept out of the way until asked for (story 30.3): a small "?" disclosure. It is a native `<details>`, so it
 * opens with Enter or Space, needs no command and changes no document.
 */
export function HelpTip({ label, children }: HelpTipProps) {
  return (
    <details class="tkr-help-tip">
      <summary aria-label={`Help: ${label}`} title={`Help: ${label}`}><span aria-hidden="true">?</span></summary>
      <div class="tkr-help-tip-body">{children}</div>
    </details>
  );
}
