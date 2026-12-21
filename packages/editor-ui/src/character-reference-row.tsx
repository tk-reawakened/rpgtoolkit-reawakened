import type { ComponentChildren, JSX } from "preact";

export function CharacterReferenceRow({ label, input, actions, actionsLabel, children }: {
  readonly label: string;
  readonly input: JSX.IntrinsicElements["input"];
  readonly actions: ComponentChildren;
  readonly actionsLabel: string;
  readonly children?: ComponentChildren;
}) {
  return <div>
    <label class="tkr-character-reference">{label}
      <span class="tkr-character-reference-row"><input {...input} /></span>
    </label>
    <div role="group" aria-label={actionsLabel} class="tkr-character-reference-actions">{actions}</div>
    {children}
  </div>;
}
