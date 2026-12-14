import type { WorkbenchCommand } from "@tk-reawakened/editor-model";
import { aboutCommands } from "@tk-reawakened/editor-ui";

/** Add the shared Help > About command to the desktop's host-owned registry. */
interface AboutCommandRegistry {
  registerMany(commands: readonly WorkbenchCommand[]): void;
}

export function registerDesktopAboutCommand(
  commands: AboutCommandRegistry,
  openAbout: () => void,
): void {
  commands.registerMany(aboutCommands(openAbout));
}
