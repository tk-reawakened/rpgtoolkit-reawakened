import type { ComponentChildren } from "preact";
import { useMemo } from "preact/hooks";
import { defineCommands } from "@tk-reawakened/editor-model";
import { CommandButton, CommandProvider, useEditorCommands } from "./command-scope.tsx";
import type { IconName } from "./icon-action.tsx";

/**
 * One control drawn from its own declared command, for a view whose rows are generated per slot, frame or cell.
 *
 * Each row's control provides the same stable command id (`area.action`) without a wrapper element, so the row holds no
 * action of its own (ADR 0038). The provider is not a DOM command scope: the button can run the command, but the
 * workbench palette does not list a generated row's command. A view that must list one in the palette contributes it
 * from its own `CommandScope`. `description` says what the action does in plain words, then exactly what happens.
 */
export function CommandAction({ command, description, disabled = false, run, children, icon, class: className, attributes }: {
  readonly command: string;
  readonly icon?: IconName;
  readonly description: string;
  readonly disabled?: boolean;
  readonly run: () => void;
  readonly children: ComponentChildren;
  readonly class?: string;
  /** Data or ARIA attributes for the button itself, such as a stable test hook. */
  readonly attributes?: Readonly<Record<string, string | number | undefined>>;
}) {
  const label = typeof children === "string" ? children : "Change";
  const commands = useEditorCommands(useMemo(() => defineCommands<{ readonly enabled: boolean; run(): void }>([
    { id: command, label, description, ...(icon === undefined ? {} : { icon }), category: "Edit", enabled: (context) => context.enabled || "This change is not available now.", run: (context) => context.run() },
  ]), [command, label, description, icon]), { enabled: !disabled, run });
  return <CommandProvider commands={commands}><CommandButton command={command} display={icon === undefined ? "text" : "icon"} class={className} {...(attributes ?? {})}>{children}</CommandButton></CommandProvider>;
}
