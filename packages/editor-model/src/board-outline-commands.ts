import { BOARD_GUIDE_GROUPS, type BoardGuideGroup } from "./board-objects.ts";
import { defineCommands } from "./command-definitions.ts";

/** Current outline state and editor actions shared by the fixed-group commands. */
export interface BoardOutlineCommandContext {
  readonly hiddenGuides: readonly BoardGuideGroup[];
  readonly lockedGuides: readonly BoardGuideGroup[];
  readonly canRevealSelectedLayer: boolean;
  readonly hasOverlap: boolean;
  setGuideVisible(group: BoardGuideGroup, visible: boolean): void;
  setGuideLocked(group: BoardGuideGroup, locked: boolean): void;
  revealSelectedLayer(): void;
  dismissOverlap(): void;
}

const GROUP_COMMAND_PART: Readonly<Record<BoardGuideGroup, string>> = {
  walls: "Walls",
  "walk-behind": "WalkBehind",
  "other-geometry": "OtherGeometry",
  interactions: "Interactions",
  people: "People",
  images: "Images",
};

export const BOARD_OUTLINE_COMMANDS = defineCommands<BoardOutlineCommandContext>([
  ...BOARD_GUIDE_GROUPS.flatMap(({ id: group, label }) => {
    const commandPart = GROUP_COMMAND_PART[group];
    return [
      {
        id: `board.outline.toggle${commandPart}Guides`,
        label: `Show/Hide ${label} guides`,
        description: `Shows or hides ${label.toLowerCase()} editing guides without changing the board document.`,
        category: "View" as const,
        run: (context: BoardOutlineCommandContext) => context.setGuideVisible(group, context.hiddenGuides.includes(group)),
      },
      {
        id: `board.outline.toggle${commandPart}Lock`,
        label: `Lock/Unlock ${label} edits`,
        description: `Locks or unlocks edits to ${label.toLowerCase()} objects without changing the board document.`,
        category: "Edit" as const,
        run: (context: BoardOutlineCommandContext) => context.setGuideLocked(group, !context.lockedGuides.includes(group)),
      },
    ];
  }),
  {
    id: "board.outline.revealSelectedLayer",
    label: "Reveal Selected Layer",
    description: "Shows the selected object’s layer and makes it the current layer. The board document is unchanged.",
    category: "View",
    enabled: (context) => context.canRevealSelectedLayer || "The selected object is already on the current layer",
    run: (context) => context.revealSelectedLayer(),
  },
  {
    id: "board.outline.dismissOverlap",
    label: "Cancel Choosing an Object",
    description: "Closes the overlap chooser without changing the selected object.",
    category: "Selection",
    enabled: (context) => context.hasOverlap || "There is no object chooser open",
    run: (context) => context.dismissOverlap(),
  },
]);
