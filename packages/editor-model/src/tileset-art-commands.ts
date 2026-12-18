import { defineCommands } from "./command-definitions.ts";
import type { TilesetArtScrollDirection, TilesetArtTool, TilesetArtTransform } from "./tileset-art-tools.ts";

export interface TilesetArtCommandContext {
  /** The tool a drag uses; `null` while the sheet selects cells, so every drawing tool can be chosen. */
  readonly selected: TilesetArtTool | null;
  readonly enabled: boolean;
  readonly transformEnabled: boolean;
  readonly scrollEnabled: boolean;
  readonly select: (tool: TilesetArtTool) => void;
  readonly clear: () => void;
  readonly transform: (operation: TilesetArtTransform) => void;
  readonly scroll: (direction: TilesetArtScrollDirection) => void;
  readonly previewOpen: boolean;
  readonly openEffects: () => void;
  readonly imageImportAvailable: boolean;
  readonly imageImportEnabled: boolean;
  readonly openImageImport: () => void;
  readonly isoExportAvailable: boolean;
  readonly exportIso: () => void;
}

function enabledTool(context: TilesetArtCommandContext, tool: TilesetArtTool, label: string): true | string {
  if (!context.enabled) return "The tileset cannot be edited now";
  return context.selected === tool ? `${label} is already selected` : true;
}

function enabledTransform(context: TilesetArtCommandContext): true | string {
  return context.transformEnabled || "The tileset cannot be edited now";
}
function enabledScroll(context: TilesetArtCommandContext): true | string {
  if (!context.transformEnabled) return "The tileset cannot be edited now";
  return context.scrollEnabled || "Enter a whole wrap-scroll amount between 1 and the tile width";
}

export const TILESET_ART_COMMANDS = defineCommands<TilesetArtCommandContext>([
  { id: "tilesetArt.selectPencil", icon: "draw", label: "Pencil", description: "Paint pixels with the current color. Each pointer stroke is one undoable edit.", category: "Edit", keys: "P", enabled: (context) => enabledTool(context, "pencil", "Pencil"), run: (context) => context.select("pencil") },
  { id: "tilesetArt.selectEraser", icon: "erase", label: "Transparent Eraser", description: "Erase pixels to transparent. Each pointer stroke is one undoable edit.", category: "Edit", keys: "X", enabled: (context) => enabledTool(context, "eraser", "Transparent Eraser"), run: (context) => context.select("eraser") },
  { id: "tilesetArt.selectDropper", icon: "dropper", label: "Eyedropper", description: "Pick the pixel color under the pointer without editing the tile.", category: "Edit", keys: "I", enabled: (context) => enabledTool(context, "dropper", "Eyedropper"), run: (context) => context.select("dropper") },
  { id: "tilesetArt.selectFill", icon: "flood", label: "Flood Fill", description: "Fill the connected region of matching pixels on this tile as one undoable edit.", category: "Edit", keys: "F", enabled: (context) => enabledTool(context, "fill", "Flood Fill"), run: (context) => context.select("fill") },
  { id: "tilesetArt.selectReplace", icon: "replace", label: "Replace Color", description: "Replace every matching pixel on this tile or in the selected sheet cells as one undoable edit.", category: "Edit", keys: "R", enabled: (context) => enabledTool(context, "replace", "Replace Color"), run: (context) => context.select("replace") },
  { id: "tilesetArt.selectLine", icon: "line", label: "Line", description: "Draw an inclusive straight line between two pixels as one undoable edit.", category: "Edit", keys: "L", enabled: (context) => enabledTool(context, "line", "Line"), run: (context) => context.select("line") },
  { id: "tilesetArt.selectRectangle", icon: "rectangle", label: "Rectangle", description: "Draw an outlined rectangle between two inclusive corner pixels as one undoable edit.", category: "Edit", keys: "B", enabled: (context) => enabledTool(context, "rectangle", "Rectangle"), run: (context) => context.select("rectangle") },
  { id: "tilesetArt.selectFilledRectangle", icon: "rectangleFilled", label: "Filled Rectangle", description: "Draw a filled rectangle between two inclusive corner pixels as one undoable edit.", category: "Edit", keys: "Shift+B", enabled: (context) => enabledTool(context, "rectangle-filled", "Filled Rectangle"), run: (context) => context.select("rectangle-filled") },
  { id: "tilesetArt.selectEllipse", icon: "ellipse", label: "Ellipse", description: "Draw an outlined ellipse in the box between two inclusive corner pixels as one undoable edit.", category: "Edit", keys: "E", enabled: (context) => enabledTool(context, "ellipse", "Ellipse"), run: (context) => context.select("ellipse") },
  { id: "tilesetArt.selectFilledEllipse", icon: "ellipseFilled", label: "Filled Ellipse", description: "Draw a filled ellipse in the box between two inclusive corner pixels as one undoable edit.", category: "Edit", keys: "Shift+E", enabled: (context) => enabledTool(context, "ellipse-filled", "Filled Ellipse"), run: (context) => context.select("ellipse-filled") },
  { id: "tilesetArt.rotateClockwise", icon: "rotateClockwise", label: "Rotate 90° Clockwise", description: "Rotate this tile clockwise as one undoable pixel edit.", category: "Edit", enabled: enabledTransform, run: (context) => context.transform("rotate-90-clockwise") },
  { id: "tilesetArt.rotate180", icon: "rotateHalf", label: "Rotate 180°", description: "Rotate this tile 180° as one undoable pixel edit.", category: "Edit", enabled: enabledTransform, run: (context) => context.transform("rotate-180") },
  { id: "tilesetArt.rotateCounterclockwise", icon: "rotateCounterclockwise", label: "Rotate 90° Counterclockwise", description: "Rotate this tile counterclockwise as one undoable pixel edit.", category: "Edit", enabled: enabledTransform, run: (context) => context.transform("rotate-90-counterclockwise") },
  { id: "tilesetArt.mirrorHorizontal", icon: "mirror", label: "Mirror Horizontally", description: "Mirror this tile left to right as one undoable pixel edit.", category: "Edit", enabled: enabledTransform, run: (context) => context.transform("mirror-horizontal") },
  { id: "tilesetArt.flipVertical", icon: "flip", label: "Flip Vertically", description: "Flip this tile top to bottom as one undoable pixel edit.", category: "Edit", enabled: enabledTransform, run: (context) => context.transform("flip-vertical") },
  { id: "tilesetArt.cutUpperLeft", label: "Cut Upper-Left Corner", description: "Clear the upper-left triangular half of this tile along the diagonal.", category: "Edit", enabled: enabledTransform, run: (context) => context.transform("cut-upper-left") },
  { id: "tilesetArt.cutUpperRight", label: "Cut Upper-Right Corner", description: "Clear the upper-right triangular half of this tile along the diagonal.", category: "Edit", enabled: enabledTransform, run: (context) => context.transform("cut-upper-right") },
  { id: "tilesetArt.cutLowerLeft", label: "Cut Lower-Left Corner", description: "Clear the lower-left triangular half of this tile along the diagonal.", category: "Edit", enabled: enabledTransform, run: (context) => context.transform("cut-lower-left") },
  { id: "tilesetArt.cutLowerRight", label: "Cut Lower-Right Corner", description: "Clear the lower-right triangular half of this tile along the diagonal.", category: "Edit", enabled: enabledTransform, run: (context) => context.transform("cut-lower-right") },
  { id: "tilesetArt.skewRightWrap", label: "Skew Right (Wrap)", description: "Skew rows right by their row number, wrapping pixels at the edge.", category: "Edit", enabled: enabledTransform, run: (context) => context.transform("skew-right-wrap") },
  { id: "tilesetArt.skewLeftWrap", label: "Skew Left (Wrap)", description: "Skew rows left by their row number, wrapping pixels at the edge.", category: "Edit", enabled: enabledTransform, run: (context) => context.transform("skew-left-wrap") },
  { id: "tilesetArt.skewRightBroken", label: "Skew Right (Broken)", description: "Skew rows right by their row number; pixels shifted beyond the edge become transparent.", category: "Edit", enabled: enabledTransform, run: (context) => context.transform("skew-right-broken") },
  { id: "tilesetArt.skewLeftBroken", label: "Skew Left (Broken)", description: "Skew rows left by their row number; pixels shifted beyond the edge become transparent.", category: "Edit", enabled: enabledTransform, run: (context) => context.transform("skew-left-broken") },
  { id: "tilesetArt.scrollNorth", label: "Wrap-scroll North", description: "Move this tile's pixels north by the selected amount, wrapping at the edge.", category: "Edit", enabled: enabledScroll, run: (context) => context.scroll("north") },
  { id: "tilesetArt.scrollSouth", label: "Wrap-scroll South", description: "Move this tile's pixels south by the selected amount, wrapping at the edge.", category: "Edit", enabled: enabledScroll, run: (context) => context.scroll("south") },
  { id: "tilesetArt.scrollEast", label: "Wrap-scroll East", description: "Move this tile's pixels east by the selected amount, wrapping at the edge.", category: "Edit", enabled: enabledScroll, run: (context) => context.scroll("east") },
  { id: "tilesetArt.scrollWest", label: "Wrap-scroll West", description: "Move this tile's pixels west by the selected amount, wrapping at the edge.", category: "Edit", enabled: enabledScroll, run: (context) => context.scroll("west") },
  { id: "tilesetArt.clear", label: "Clear Tile", description: "Make every pixel on this tile transparent as one undoable edit.", category: "Edit", keys: "Ctrl+Shift+Backspace", enabled: enabledTransform, run: (context) => context.clear() },
  { id: "tilesetArt.openEffects", label: "Open Tile Effects", description: "Preview adjustments and effects on this tile without changing its saved pixels.", category: "Edit", enabled: (context) => context.previewOpen ? "An artwork preview is already open" : enabledTransform(context), run: (context) => context.openEffects() },
  { id: "tilesetArt.importImage", label: "Import Tile Image", description: "Choose an image and review a tile-sized crop to replace a slot or append a tile.", category: "Edit",
    enabled: (context) => !context.imageImportAvailable ? "This host cannot choose an outside image" : context.previewOpen ? "An artwork preview or file picker is already open" : context.imageImportEnabled || "The tileset cannot be edited now",
    run: (context) => context.openImageImport() },
  { id: "tilesetArt.exportIso", label: "Export Tileset as .iso", description: "Turn all tiles into a separate isometric tileset. The open tileset and its preview do not change.", category: "Edit",
    enabled: (context) => context.isoExportAvailable || "This host cannot save an .iso export", run: (context) => context.exportIso() },
]);

