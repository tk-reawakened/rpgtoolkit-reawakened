import type { WorkbenchCommand } from "@tk-reawakened/editor-model";
import { ABOUT_LINK_COMMAND_IDS, ABOUT_LINKS, aboutCommands } from "@tk-reawakened/editor-ui";

/** Add the shared Help > About command to the desktop's host-owned registry. */
interface AboutCommandRegistry {
  registerMany(commands: readonly WorkbenchCommand[]): void;
}

export function registerDesktopAboutCommand(
  commands: AboutCommandRegistry,
  openAbout: () => void,
  openExternal: (url: string) => void,
): void {
  commands.registerMany([
    ...aboutCommands(openAbout),
    {
      id: ABOUT_LINK_COMMAND_IDS.license,
      category: "Help",
      label: "Open project license",
      description: "Open the project license in the system browser.",
      run: () => openExternal(ABOUT_LINKS.license),
    },
    {
      id: ABOUT_LINK_COMMAND_IDS.notices,
      category: "Help",
      label: "Open third-party notices",
      description: "Open this build's third-party notices in the system browser.",
      run: () => openExternal(ABOUT_LINKS.notices),
    },
    {
      id: ABOUT_LINK_COMMAND_IDS.codicons,
      category: "Help",
      label: "Open Codicons project",
      description: "Open the Codicons project in the system browser.",
      run: () => openExternal(ABOUT_LINKS.codicons),
    },
    {
      id: ABOUT_LINK_COMMAND_IDS.creativeCommons,
      category: "Help",
      label: "Open Creative Commons license",
      description: "Open the Creative Commons Attribution 4.0 license in the system browser.",
      run: () => openExternal(ABOUT_LINKS.creativeCommons),
    },
  ]);
}
