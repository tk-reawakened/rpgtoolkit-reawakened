import { defineCommands } from "./command-definitions.ts";
import type { TilesetArtTool } from "./tileset-art-tools.ts";

export interface TilesetArtCommandContext {
  readonly selected: TilesetArtTool;
  readonly enabled: boolean;
  readonly select: (tool: TilesetArtTool) => void;
  readonly clear: () => void;
}

function enabledTool(context: TilesetArtCommandContext, tool: TilesetArtTool, label: string): true | string {
  if (!context.enabled) return "The tileset cannot be edited now";
  return context.selected === tool ? `${label} is already selected` : true;
}

export const TILESET_ART_COMMANDS = defineCommands<TilesetArtCommandContext>([
  { id: "tilesetArt.selectPencil", label: "Pencil", description: "Paint pixels with the current color. Each pointer stroke is one undoable edit.", category: "Edit", keys: "P", enabled: (context) => enabledTool(context, "pencil", "Pencil"), run: (context) => context.select("pencil") },
  { id: "tilesetArt.selectEraser", label: "Transparent Eraser", description: "Erase pixels to transparent. Each pointer stroke is one undoable edit.", category: "Edit", keys: "X", enabled: (context) => enabledTool(context, "eraser", "Transparent Eraser"), run: (context) => context.select("eraser") },
  { id: "tilesetArt.selectDropper", label: "Eyedropper", description: "Pick the pixel color under the pointer without editing the tile.", category: "Edit", keys: "I", enabled: (context) => enabledTool(context, "dropper", "Eyedropper"), run: (context) => context.select("dropper") },
  { id: "tilesetArt.selectFill", label: "Flood Fill", description: "Fill the connected region of matching pixels on this tile as one undoable edit.", category: "Edit", keys: "F", enabled: (context) => enabledTool(context, "fill", "Flood Fill"), run: (context) => context.select("fill") },
  { id: "tilesetArt.selectReplace", label: "Replace Color", description: "Replace every matching pixel on this tile as one undoable edit.", category: "Edit", keys: "R", enabled: (context) => enabledTool(context, "replace", "Replace Color"), run: (context) => context.select("replace") },
  { id: "tilesetArt.selectLine", label: "Line", description: "Draw an inclusive straight line between two pixels as one undoable edit.", category: "Edit", keys: "L", enabled: (context) => enabledTool(context, "line", "Line"), run: (context) => context.select("line") },
  { id: "tilesetArt.selectRectangle", label: "Rectangle", description: "Draw an outlined rectangle between two inclusive corner pixels as one undoable edit.", category: "Edit", keys: "B", enabled: (context) => enabledTool(context, "rectangle", "Rectangle"), run: (context) => context.select("rectangle") },
  { id: "tilesetArt.selectFilledRectangle", label: "Filled Rectangle", description: "Draw a filled rectangle between two inclusive corner pixels as one undoable edit.", category: "Edit", keys: "Shift+B", enabled: (context) => enabledTool(context, "rectangle-filled", "Filled Rectangle"), run: (context) => context.select("rectangle-filled") },
  { id: "tilesetArt.selectEllipse", label: "Ellipse", description: "Draw an outlined ellipse in the box between two inclusive corner pixels as one undoable edit.", category: "Edit", keys: "E", enabled: (context) => enabledTool(context, "ellipse", "Ellipse"), run: (context) => context.select("ellipse") },
  { id: "tilesetArt.selectFilledEllipse", label: "Filled Ellipse", description: "Draw a filled ellipse in the box between two inclusive corner pixels as one undoable edit.", category: "Edit", keys: "Shift+E", enabled: (context) => enabledTool(context, "ellipse-filled", "Filled Ellipse"), run: (context) => context.select("ellipse-filled") },
  { id: "tilesetArt.clear", label: "Clear Tile", description: "Make every pixel on this tile transparent as one undoable edit.", category: "Edit", keys: "Ctrl+Shift+Backspace", enabled: (context) => context.enabled || "The tileset cannot be edited now", run: (context) => context.clear() },
]);
