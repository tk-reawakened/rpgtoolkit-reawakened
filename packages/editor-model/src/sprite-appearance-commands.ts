import { defineCommands } from "./command-definitions.ts";
import type { SpriteStanceGroupId } from "./sprite-appearance.ts";

/**
 * The shared sprite editor's appearance commands (story 29.3, #2964; ADR 0038). Every user-triggered selection,
 * preview, assignment, wizard and geometry control in the Appearance section dispatches one of these, so the same
 * behaviour is in the command palette and in any shortcut.
 *
 * The definitions live here, in the DOM-free model. The view binds them to its current state: the selected stance,
 * whether a preview is playing and which polygon is being edited are view state and never part of the document.
 */

export interface SpriteAppearanceCommandContext {
  readonly actorType: "character" | "item" | "enemy";
  readonly selectedStanceId: string | null;
  readonly selectedLabel: string;
  readonly selectedGroup: SpriteStanceGroupId | null;
  readonly playing: boolean;
  readonly frameCount: number;
  readonly wizardOpen: boolean;
  readonly wizardValid: boolean;
  readonly canAssignWalk: boolean;
  readonly customSupported: boolean;
  readonly pickerAvailable: boolean;
  readonly canOpenAnimation: boolean;
  readonly shapeAvailable: boolean;
  readonly shapeEditable: boolean;
  readonly canSave: boolean;
  readonly conflict: boolean;
  readonly canReload: boolean;
  togglePlayback(): void;
  stepFrame(delta: number): void;
  selectGroup(group: SpriteStanceGroupId): void;
  openWizard(): void;
  applyWizard(): void | Promise<void>;
  cancelWizard(): void;
  createCustomStance(): void | Promise<void>;
  chooseAnimation(): void | Promise<void>;
  openAnimation(): void | Promise<void>;
  selectBase(base: 0 | 1): void;
  addPoint(): void;
  usePreset(preset: "small" | "large" | "diamond"): void;
  importBases(): void;
  save(): void | Promise<void>;
  keepLocal(): void | Promise<void>;
  reload(): void | Promise<void>;
}

function allow(enabled: boolean, reason: string): true | string {
  return enabled || reason;
}

export const SPRITE_APPEARANCE_COMMANDS = defineCommands<SpriteAppearanceCommandContext>([
  ...(["walk", "idle", "battle", "custom"] as const).map((group) => ({
    id: `sprite.select${group[0]!.toUpperCase()}${group.slice(1)}Stances`,
    label: `Show ${group} stances`,
    description: `Selects the ${group} stance family without changing the document.`,
    category: "View" as const,
    enabled: (context: SpriteAppearanceCommandContext) => allow(context.selectedGroup !== group, `The ${group} stances are already selected.`),
    run: (context: SpriteAppearanceCommandContext) => context.selectGroup(group),
  })),
  {
    id: "sprite.playPreview",
    label: "Play the stance preview",
    description: "Starts the selected stance's animation so you can see it move. Plays the decoded frames in the preview only; it changes no field and never dirties the document.",
    category: "View",
    enabled: (context) => allow(!context.playing && context.frameCount > 1, context.frameCount > 1 ? "The preview is already playing." : "This stance has only one previewable frame."),
    run: (context) => { if (!context.playing) context.togglePlayback(); },
  },
  {
    id: "sprite.pausePreview",
    label: "Pause the stance preview",
    description: "Stops the selected stance's animation on the frame shown now. Changes only the preview; the document is untouched.",
    category: "View",
    enabled: (context) => allow(context.playing, "The preview is not playing."),
    run: (context) => { if (context.playing) context.togglePlayback(); },
  },
  {
    id: "sprite.previousFrame",
    label: "Previous preview frame",
    description: "Shows the frame before this one in the selected stance's preview. Moves the preview only; the document is untouched.",
    category: "View",
    enabled: (context) => allow(context.frameCount > 1, "This stance has only one previewable frame."),
    run: (context) => context.stepFrame(-1),
  },
  {
    id: "sprite.nextFrame",
    label: "Next preview frame",
    description: "Shows the next frame of the selected stance's preview. Moves the preview only; the document is untouched.",
    category: "View",
    enabled: (context) => allow(context.frameCount > 1, "This stance has only one previewable frame."),
    run: (context) => context.stepFrame(1),
  },
  {
    id: "sprite.openAssignmentWizard",
    label: "Assign walk directions from a filename…",
    description: "Opens the walk assignment wizard and lists every direction it would change before anything is written. The template needs exactly one * for the direction code.",
    category: "Edit",
    enabled: (context) => allow(context.canAssignWalk && !context.wizardOpen, context.wizardOpen ? "The assignment wizard is already open." : "This file version does not store walk animations."),
    run: (context) => context.openWizard(),
  },
  {
    id: "sprite.applyAssignmentWizard",
    label: "Apply the walk assignments",
    description: "Assigns all eight walk animations from the template, in stored direction order S, N, E, W, NW, NE, SW, SE. Each assignment is one ordinary edit and Undo reverses them in order.",
    category: "Edit",
    enabled: (context) => allow(context.wizardOpen && context.wizardValid, context.wizardOpen ? "Enter a filename template with exactly one *." : "Open the assignment wizard first."),
    run: (context) => context.applyWizard(),
  },
  {
    id: "sprite.cancelAssignmentWizard",
    label: "Cancel the walk assignments",
    description: "Closes the assignment wizard without writing anything, so every direction keeps its current animation. Changes only the view.",
    category: "View",
    enabled: (context) => allow(context.wizardOpen, "The assignment wizard is not open."),
    run: (context) => context.cancelWizard(),
  },
  {
    id: "sprite.createCustomStance",
    label: "Add a custom stance",
    description: "Adds one new custom stance with the typed name at the end of the stored list, so scripts can play it. Writes one pair; existing stances keep their order and files.",
    category: "Edit",
    enabled: (context) => allow(context.customSupported, "This file version does not store custom stances."),
    run: (context) => context.createCustomStance(),
  },
  {
    id: "sprite.chooseAnimation",
    label: "Choose the stance animation…",
    description: "Opens the project's animation picker and assigns the chosen .anm or animated GIF to the selected stance. Cancelling the picker changes nothing.",
    category: "Edit",
    enabled: (context) => allow(context.selectedStanceId !== null && context.pickerAvailable, context.selectedStanceId === null ? "Select a stance first." : "This host has no asset picker."),
    run: (context) => context.chooseAnimation(),
  },
  {
    id: "sprite.openAnimation",
    label: "Open the stance animation",
    description: "Opens the selected stance's .anm file in its own editor tab. Changes only what the editor opens; the sprite document is untouched.",
    category: "Go",
    enabled: (context) => allow(context.canOpenAnimation, "This stance has no .anm file to open here."),
    run: (context) => context.openAnimation(),
  },
  {
    id: "sprite.selectCollisionBase",
    label: "Edit the collision polygon",
    description: "Points the drawing and point table at the collision polygon, which stops sprite movement. Changes only which polygon is being edited.",
    category: "Selection",
    enabled: (context) => allow(context.shapeAvailable, "This file version does not store editable polygons."),
    run: (context) => context.selectBase(0),
  },
  {
    id: "sprite.selectActivationBase",
    label: "Edit the activation polygon",
    description: "Points the drawing and point table at the activation polygon, which marks the interaction area. Changes only which polygon is being edited.",
    category: "Selection",
    enabled: (context) => allow(context.shapeAvailable, "This file version does not store editable polygons."),
    run: (context) => context.selectBase(1),
  },
  {
    id: "sprite.addShapePoint",
    label: "Add a polygon point",
    description: "Adds a point at the sprite origin, bottom centre, to the polygon being edited. The drawing and the numeric table both show it immediately; Undo removes it.",
    category: "Edit",
    enabled: (context) => allow(context.shapeEditable, "The polygon cannot be edited now."),
    run: (context) => context.addPoint(),
  },
  {
    id: "sprite.useSmallShape",
    label: "Use a small rectangle",
    description: "Replaces the edited polygon with the small default rectangle around the bottom-centre origin. This is one polygon edit shared by the drawing and the table.",
    category: "Edit",
    enabled: (context) => allow(context.shapeEditable, "The polygon cannot be edited now."),
    run: (context) => context.usePreset("small"),
  },
  {
    id: "sprite.useLargeShape",
    label: "Use a large rectangle",
    description: "Replaces the edited polygon with the large default rectangle around the bottom-centre origin. This is one polygon edit shared by the drawing and the table.",
    category: "Edit",
    enabled: (context) => allow(context.shapeEditable, "The polygon cannot be edited now."),
    run: (context) => context.usePreset("large"),
  },
  {
    id: "sprite.useDiamondShape",
    label: "Use an isometric diamond",
    description: "Replaces the edited polygon with the isometric diamond around the bottom-centre origin. This is one polygon edit shared by the drawing and the table.",
    category: "Edit",
    enabled: (context) => allow(context.shapeEditable, "The polygon cannot be edited now."),
    run: (context) => context.usePreset("diamond"),
  },
  {
    id: "sprite.importShapeBases",
    label: "Import both polygons from another sprite",
    description: "Copies the collision and activation pair from another character or item file, replacing both polygons together. The file version must store polygons.",
    category: "Edit",
    enabled: (context) => allow(context.shapeEditable, "The polygons cannot be edited now."),
    run: (context) => context.importBases(),
  },
  {
    id: "sprite.saveGraphics",
    label: "Save the sprite graphics",
    description: "Writes the sprite document's accepted edits to its file. Waits for edits still being applied, then reports whether the save succeeded.",
    category: "File",
    enabled: (context) => allow(context.canSave, "There are no unsaved sprite changes to save."),
    run: (context) => context.save(),
  },
  {
    id: "sprite.keepLocalEdits",
    label: "Keep local sprite edits",
    description: "Keeps this editor's version when the file changed outside it, so the local edits can be saved over it.",
    category: "File",
    enabled: (context) => allow(context.conflict, "This file has no external-change conflict."),
    run: (context) => context.keepLocal(),
  },
  {
    id: "sprite.reloadFromDisk",
    label: "Reload the sprite from disk",
    description: "Discards this editor's unsaved sprite edits and reads the file as it is now. Only offered when the host can reload the file in place.",
    category: "File",
    enabled: (context) => allow(context.conflict && context.canReload, context.conflict ? "This host cannot safely reload the file in place." : "This file has no external-change conflict."),
    run: (context) => context.reload(),
  },
]);

/** One stance row's commands: the section context cannot know which row a palette entry should act on. */
export interface SpriteStanceCommandContext {
  select(): void;
  rename?(): void;
  remove?(): void;
  readonly canRename?: boolean;
  readonly canRemove?: boolean;
}

export const SPRITE_STANCE_COMMANDS = defineCommands<SpriteStanceCommandContext>([
  {
    id: "sprite.selectStance",
    label: "Select this stance",
    description: "Shows this stance's animation, assignment and playback controls in the detail pane. Changes only the view and never dirties the document.",
    category: "Selection",
    run: (context) => context.select(),
  },
  {
    id: "sprite.renameCustomStance",
    label: "Rename the custom stance",
    description: "Changes this custom stance's name in place. Keeps its slot position and animation, and Undo restores the previous name.",
    category: "Edit",
    enabled: (context) => allow(context.canRename === true && context.rename !== undefined, "This stance has no new name to record."),
    run: (context) => { context.rename?.(); },
  },
  {
    id: "sprite.deleteCustomStance",
    label: "Delete the custom stance",
    description: "Removes this custom stance and its animation. Keeps the other stances in order; Undo restores the same pair at the same slot.",
    category: "Edit",
    enabled: (context) => allow(context.canRemove === true && context.remove !== undefined, "This stance cannot be deleted now."),
    run: (context) => { context.remove?.(); },
  },
]);

/** One polygon point row's remove command, which needs that row's index. */
export interface SpritePointCommandContext {
  readonly canRemove: boolean;
  remove(): void;
}

export const SPRITE_POINT_COMMANDS = defineCommands<SpritePointCommandContext>([
  {
    id: "sprite.removeShapePoint",
    label: "Remove this polygon point",
    description: "Removes this point from the polygon being edited while at least three points remain. The drawing and the numeric table change together; Undo restores it.",
    category: "Edit",
    enabled: (context) => allow(context.canRemove, "A polygon keeps at least three points."),
    run: (context) => context.remove(),
  },
]);
