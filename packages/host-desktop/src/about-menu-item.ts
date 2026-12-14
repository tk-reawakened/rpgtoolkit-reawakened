import { ABOUT_COMMAND_ID } from "@tk-reawakened/editor-ui";
import type { NativeMenuSnapshot } from "@tk-reawakened/platform-services";

type NativeMenuCommand = NativeMenuSnapshot["commands"][number];

export type MacAboutMenuItem = {
  readonly id: "tkr:app:about";
  readonly label: string;
  readonly enabled: boolean;
  readonly click: () => void;
};

/** Route macOS About to the editor's shared dialog, including before a project workbench exists. */
export function createMacAboutMenuItem(
  commands: readonly NativeMenuCommand[],
  revision: number,
  invokeCommand: (id: string, revision: number) => void,
): MacAboutMenuItem {
  const about = commands.find(({ id }) => id === ABOUT_COMMAND_ID);
  return {
    id: "tkr:app:about",
    label: about?.label ?? "About TK Reawakened",
    enabled: about?.enabled ?? true,
    click: () => invokeCommand(ABOUT_COMMAND_ID, revision),
  };
}
