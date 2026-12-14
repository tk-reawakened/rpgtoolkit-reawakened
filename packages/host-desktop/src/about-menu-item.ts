import { ABOUT_COMMAND_ID } from "@tk-reawakened/editor-ui";
import type { NativeMenuSnapshot } from "@tk-reawakened/platform-services";

type NativeMenuCommand = NativeMenuSnapshot["commands"][number];

export type MacAboutMenuItem =
  | { readonly id: "tkr:app:about"; readonly role: "about" }
  | {
    readonly id: "tkr:app:about";
    readonly label: string;
    readonly enabled: boolean;
    readonly click: () => void;
  };

/** Route macOS About to the shared dialog when a ready editor window can receive it. */
export function createMacAboutMenuItem(
  commands: readonly NativeMenuCommand[],
  revision: number,
  invokeCommand: (id: string, revision: number) => void,
  hasReadyEditorWindow: boolean,
): MacAboutMenuItem {
  if (!hasReadyEditorWindow) return { id: "tkr:app:about", role: "about" };
  const about = commands.find(({ id }) => id === ABOUT_COMMAND_ID);
  return {
    id: "tkr:app:about",
    label: about?.label ?? "About TK Reawakened",
    enabled: about?.enabled ?? true,
    click: () => invokeCommand(ABOUT_COMMAND_ID, revision),
  };
}
