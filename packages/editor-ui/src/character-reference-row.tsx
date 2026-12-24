import type { ComponentChildren, JSX } from "preact";

/** A file box with its actions under it, and what else there is to say about the file. */
export function CharacterReferenceRow({ input, actions, actionsLabel, children }: {
  readonly input: JSX.Element;
  readonly actions: ComponentChildren;
  readonly actionsLabel: string;
  readonly children?: ComponentChildren;
}) {
  return <div>
    {input}
    <div role="group" aria-label={actionsLabel} class="tkr-character-reference-actions">{actions}</div>
    {children}
  </div>;
}
