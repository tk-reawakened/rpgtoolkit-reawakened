import { ABOUT_COMMAND_ID } from "@tk-reawakened/editor-ui";
import type { NativeMenuSnapshot } from "@tk-reawakened/platform-services";

type NativeMenuCommand = NativeMenuSnapshot["commands"][number];

export type MacAboutMenuItem =
  | { readonly role: "about" }
  | { readonly id: "tkr:app:about"; readonly label: string; readonly enabled: boolean; readonly click: () => void };

/** Route macOS About to the editor's shared dialog when available; retain Electron's native fallback otherwise. */
export function createMacAboutMenuItem(
  commands: readonly NativeMenuCommand[],
  revision: number,
  invokeCommand: (id: string, revision: number) => void,
): MacAboutMenuItem {
  const about = commands.find(({ id }) => id === ABOUT_COMMAND_ID);
  if (about === undefined) return { role: "about" };
  return {
    id: "tkr:app:about",
    label: about.label,
    enabled: about.enabled,
    click: () => invokeCommand(ABOUT_COMMAND_ID, revision),
  };
}
