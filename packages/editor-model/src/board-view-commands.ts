import { defineCommands } from "./command-definitions.ts";

export type BoardViewMode = "tiles" | "vectors" | "programs" | "sprites" | "images";
export type BoardViewTool = "draw" | "select" | "flood" | "erase" | "rectangle" | "dropper" | "scroll" | "zoom";

/** View-level board actions; direct canvas gestures and selection remain owned by the view. */
export interface BoardViewCommandContext {
  readonly mode: BoardViewMode;
  readonly busy: boolean;
  readonly readOnly: boolean;
  readonly canUndo: boolean;
  readonly canRedo: boolean;
  readonly hasSelection: boolean;
  readonly hasObject: boolean;
  readonly hasPoints: boolean;
  readonly hasPendingPath: boolean;
  readonly hasBrush: boolean;
  readonly canSave: boolean;
  readonly canExport: boolean;
  readonly exportPending: boolean;
  readonly exportReady: boolean;
  readonly canImport: boolean;
  readonly zoomIndex: number;
  readonly maxZoomIndex: number;
  readonly hasBackground: boolean;
  readonly canConfirmCut: boolean;
  /** Why the pointed-at tile's artwork cannot be opened, or null when it can. */
  readonly artworkRefusal: string | null;
  readonly editArtwork: () => void;
  readonly showInspector?: () => void;
  readonly showSettings?: () => void;
  readonly setMode: (mode: BoardViewMode) => void;
  readonly setTool: (tool: BoardViewTool) => void;
  readonly undo: () => void;
  readonly redo: () => void;
  readonly copy: () => void;
  readonly cut: () => void;
  readonly paste: () => void;
  readonly selectAll: () => void;
  readonly selectAllPoints: () => void;
  readonly subdivide: () => void;
  readonly resumePath: () => void;
  readonly deletePoints: () => void;
  readonly finishPath: (open: boolean) => void;
  readonly moveSelection: (copy: boolean) => void;
  readonly eraseSelection: () => void;
  readonly clearSelection: () => void;
  readonly paintBrush: () => void;
  readonly editTile: () => void;
  readonly paintTile: () => void;
  readonly confirmCut: () => void;
  readonly zoomIn: () => void;
  readonly zoomOut: () => void;
  readonly toggleGrid: () => void;
  readonly toggleAutoTiling: () => void;
  readonly toggleBackground: () => void;
  /** Region kinds and programs hidden from this view's canvas; absent means none (story 30.3). */
  readonly hiddenObjectTypes?: readonly (number | "program")[];
  readonly setObjectTypeVisible?: (type: number | "program", visible: boolean) => void;
  readonly showOnlyCurrent: () => void;
  readonly showAll: () => void;
  readonly save: () => void;
  readonly openExport: () => void;
  readonly prepareExport: () => void;
  readonly saveExport: () => void;
  readonly cancelExport: () => void;
  readonly importScene: () => void;
  readonly upgrade: (kind: "stacked-to-rotated" | "tile-to-pixel" | "pre-vector") => void;
  readonly cancel: () => void;
  readonly erase: () => void;
}

const EDIT = "Edit" as const;
const VIEW = "View" as const;
const SELECTION = "Selection" as const;
const FILE = "File" as const;

/** The canvas filters by region kind, shown in the board's Overlays menu (story 30.3). */
export const BOARD_REGION_FILTERS: readonly { readonly id: string; readonly type: number | "program"; readonly label: string; readonly what: string }[] = [
  { id: "board.filterPassable", type: 0, label: "Passable Regions", what: "passable regions (vector type 0)" },
  { id: "board.filterSolid", type: 1, label: "Solid Regions", what: "solid regions (vector type 1)" },
  { id: "board.filterUnder", type: 2, label: "Under Regions", what: "walk-behind (under) regions (vector type 2)" },
  { id: "board.filterType4", type: 4, label: "Legacy Type 4 Regions", what: "regions of the legacy vector type 4" },
  { id: "board.filterStairs", type: 8, label: "Stairs Regions", what: "stairs regions (vector type 8)" },
  { id: "board.filterWaypoint", type: 16, label: "Waypoint Regions", what: "waypoint regions (vector type 16)" },
  { id: "board.filterPrograms", type: "program", label: "Program Regions", what: "the trigger areas of board programs" },
];

export const BOARD_VIEW_COMMANDS = defineCommands<BoardViewCommandContext>([
  { id: "board.modeTiles", label: "Tiles Mode", description: "Edits board tiles. Switches the board to tile editing; nothing is saved.", category: VIEW, keys: "1", enabled: (c) => !c.busy || "A board gesture is in progress", run: (c) => c.setMode("tiles") },
  { id: "board.modeVectors", label: "Vectors Mode", description: "Edits board regions. Switches the board to vector editing; nothing is saved.", category: VIEW, keys: "2", enabled: (c) => !c.busy || "A board gesture is in progress", run: (c) => c.setMode("vectors") },
  { id: "board.modePrograms", label: "Programs Mode", description: "Edits board programs. Switches the board to program editing; nothing is saved.", category: VIEW, keys: "3", enabled: (c) => !c.busy || "A board gesture is in progress", run: (c) => c.setMode("programs") },
  { id: "board.modeSprites", label: "Sprites Mode", description: "Edits placed sprites. Switches the board to sprite editing; nothing is saved.", category: VIEW, keys: "4", enabled: (c) => !c.busy || "A board gesture is in progress", run: (c) => c.setMode("sprites") },
  { id: "board.modeImages", label: "Images Mode", description: "Edits placed images. Switches the board to image editing; nothing is saved.", category: VIEW, keys: "5", enabled: (c) => !c.busy || "A board gesture is in progress", run: (c) => c.setMode("images") },
  { id: "board.zAction", label: "Zoom Tool or Subdivide Segments", description: "Zooms in the board tool modes or subdivides a selected region in region modes. Selects Zoom or subdivides the current region; nothing is saved.", category: VIEW, keys: "Z", enabled: (c) => (c.mode === "vectors" || c.mode === "programs") ? c.hasObject && !c.busy && !c.readOnly || "Select an editable region first" : true, run: (c) => (c.mode === "vectors" || c.mode === "programs") ? c.subdivide() : c.setTool("zoom") },
  { id: "board.toolDraw", label: "Draw", description: "Draws on the board. Selects the Draw tool; nothing changes until a gesture.", category: VIEW, keys: "D", icon: "draw", run: (c) => c.setTool("draw") },
  { id: "board.toolSelect", label: "Select", description: "Selects board content. Selects the Select tool; nothing is saved.", category: VIEW, keys: "S", icon: "select", run: (c) => c.setTool("select") },
  { id: "board.toolFlood", label: "Flood fill", description: "Fills matching board cells. Selects the Flood fill tool; nothing changes until a gesture.", category: VIEW, keys: "F", icon: "flood", enabled: (c) => c.mode === "tiles" || "Flood fill is available in tile mode", run: (c) => c.setTool("flood") },
  { id: "board.toolErase", label: "Erase", description: "Erases board content. Selects the Erase tool; nothing changes until a gesture.", category: VIEW, keys: "E", icon: "erase", enabled: (c) => c.mode === "tiles" || "Erase is available in tile mode", run: (c) => c.setTool("erase") },
  { id: "board.toolRectangle", label: "Rectangle", description: "Draws a rectangular board area. Selects the Rectangle tool; nothing changes until a gesture.", category: VIEW, keys: "R", icon: "rectangle", run: (c) => c.setTool("rectangle") },
  { id: "board.toolDropper", label: "Dropper", description: "Picks a board tile. Selects the Dropper tool; nothing changes until a gesture.", category: VIEW, keys: "I", icon: "dropper", enabled: (c) => c.mode === "tiles" || "Dropper is available in tile mode", run: (c) => c.setTool("dropper") },
  { id: "board.toolScroll", label: "Scroll", description: "Moves the board view. Selects the Scroll tool; nothing is saved.", category: VIEW, keys: "H", icon: "scroll", run: (c) => c.setTool("scroll") },
  { id: "board.toolZoom", label: "Zoom", description: "Changes the board view scale. Selects the Zoom tool; nothing is saved.", category: VIEW, icon: "zoom", run: (c) => c.setTool("zoom") },
  { id: "board.subdivide", label: "Subdivide Segments", description: "Adds points between selected region segments. Subdivides the selected object; one undo reverses it.", category: EDIT, enabled: (c) => (c.mode === "vectors" || c.mode === "programs") && c.hasObject && !c.busy && !c.readOnly || "Select an editable region first", run: (c) => c.subdivide() },
  { id: "board.resumePath", label: "Resume Drawing", description: "Continues a region path. Resumes the selected object path; nothing is saved until the path is finished.", category: EDIT, keys: "X", enabled: (c) => (c.mode === "vectors" || c.mode === "programs") && c.hasObject && !c.busy && !c.readOnly || "Select an editable region first", run: (c) => c.resumePath() },
  { id: "board.zoomIn", label: "Zoom in", description: "Makes the board view larger. Increases its zoom; nothing is saved.", category: VIEW, keys: "=", icon: "plus", enabled: (c) => c.zoomIndex < c.maxZoomIndex || "The board is already at maximum zoom", run: (c) => c.zoomIn() },
  { id: "board.zoomOut", label: "Zoom out", description: "Makes the board view smaller. Decreases its zoom; nothing is saved.", category: VIEW, keys: "-", icon: "minus", enabled: (c) => c.zoomIndex > 0 || "The board is already at minimum zoom", run: (c) => c.zoomOut() },
  { id: "board.toggleGrid", label: "Grid", description: "Shows or hides the board grid. Changes only this view; nothing is saved.", category: VIEW, keys: "G", icon: "grid", run: (c) => c.toggleGrid() },
  { id: "board.toggleAutoTiling", label: "Toggle Autotile", description: "Turns autotiling on or off. Changes this board view's painting behavior; nothing is saved.", category: VIEW, keys: "A", enabled: (c) => c.mode === "tiles" && !c.readOnly && !c.busy || "Autotiling is available while editing tiles", run: (c) => c.toggleAutoTiling() },
  { id: "board.toggleBackground", label: "Toggle Background", description: "Shows or hides the background image. Changes only this view; nothing is saved.", category: VIEW, keys: "B", enabled: (c) => c.hasBackground || "This board has no background image", run: (c) => c.toggleBackground() },
  { id: "board.undo", label: "Undo", description: "Reverses the last board edit. Undoes one edit; nothing is saved.", icon: "undo", category: EDIT, enabled: (c) => c.canUndo && !c.readOnly || "Nothing to undo", run: (c) => c.undo() },
  { id: "board.redo", label: "Redo", description: "Restores the last undone board edit. Redoes one edit; nothing is saved.", icon: "redo", category: EDIT, enabled: (c) => c.canRedo && !c.readOnly || "Nothing to redo", run: (c) => c.redo() },
  { id: "board.copy", label: "Copy", description: "Copies the selected board content. Copies it to the system clipboard; the board is unchanged.", icon: "copy", category: SELECTION, keys: "Ctrl+C", run: (c) => c.copy() },
  { id: "board.cut", label: "Cut", description: "Moves selected board content to the clipboard. Copies and removes it from the board; one undo restores it.", icon: "cut", category: SELECTION, keys: "Ctrl+X", enabled: (c) => !c.readOnly && !c.busy || "This board cannot be edited now", run: (c) => c.cut() },
  { id: "board.paste", label: "Paste", description: "Pastes board content from the clipboard. Adds it to this board; one undo removes it.", icon: "paste", category: EDIT, keys: "Ctrl+V", enabled: (c) => !c.readOnly && !c.busy || "This board cannot be edited now", run: (c) => c.paste() },
  { id: "board.selectAll", label: "Select All", description: "Selects all board content. Changes the current selection only; nothing is saved.", icon: "selectAll", category: SELECTION, keys: "Ctrl+A", run: (c) => c.selectAll() },
  { id: "board.selectAllPoints", label: "Select All Points", description: "Selects every point on the selected region. Changes the current selection only; nothing is saved.", category: SELECTION, enabled: (c) => c.hasObject && !c.busy || "Select a region first", run: (c) => c.selectAllPoints() },
  { id: "board.deletePoints", label: "Delete Selected Points", description: "Removes selected region points. Changes the board; one undo restores them.", category: EDIT, enabled: (c) => !c.readOnly && !c.busy && c.hasPoints || "Select editable points first", run: (c) => c.deletePoints() },
  { id: "board.finishClosedPath", label: "Finish Closed Region", description: "Finishes a region as a closed path. Adds the region to the board; one undo removes it.", category: EDIT, enabled: (c) => c.hasPendingPath && !c.busy || "No path started", run: (c) => c.finishPath(false) },
  { id: "board.finishOpenPath", label: "Finish Open Region", description: "Finishes a region as an open path. Adds the region to the board; one undo removes it.", category: EDIT, enabled: (c) => c.hasPendingPath && !c.busy || "No path started", run: (c) => c.finishPath(true) },
  { id: "board.moveSelection", label: "Move Selection", description: "Moves the selected board cells. Moves them by the entered row and column offset; one undo reverses the move.", category: EDIT, enabled: (c) => !c.readOnly && c.hasSelection || "Select editable board cells first", run: (c) => c.moveSelection(false) },
  { id: "board.copySelection", label: "Copy Selection", description: "Copies selected board cells. Copies them by the entered row and column offset; one undo removes the copy.", category: EDIT, enabled: (c) => !c.readOnly && c.hasSelection || "Select board cells first", run: (c) => c.moveSelection(true) },
  { id: "board.eraseSelection", label: "Erase Selection", description: "Erases selected board content. Changes the board; one undo restores it.", category: EDIT, enabled: (c) => !c.readOnly && c.hasSelection || "Select editable board cells first", run: (c) => c.eraseSelection() },
  { id: "board.clearSelection", label: "Clear Selection", description: "Clears the current board selection. Changes only view state; nothing is saved.", category: SELECTION, enabled: (c) => c.hasSelection || "No cells selected", run: (c) => c.clearSelection() },
  { id: "board.editTile", label: "Edit Cell Tile", description: "Shows the tile name of the cell under the cursor, so you can read it or type another. Opens a field under the canvas and moves the keyboard there; Enter paints the typed tile, and Escape closes the field and changes nothing.", category: EDIT, enabled: (c) => c.mode === "tiles" || "Switch to Tiles mode", run: (c) => c.editTile() },
  { id: "board.paintTile", label: "Paint Tile", description: "Changes the tile in the current board cell. Applies the entered tile; one undo restores the cell.", category: EDIT, enabled: (c) => !c.readOnly && c.mode === "tiles" || "Tile painting is unavailable now", run: (c) => c.paintTile() },
  { id: "board.paintBrush", label: "Paint Selected Brush", description: "Paints the selected tile into the current board cell. Changes one board cell; one undo restores it.", category: EDIT, enabled: (c) => !c.readOnly && c.hasBrush || "Choose an editable board tile first", run: (c) => c.paintBrush() },
  { id: "board.editArtwork", label: "Edit Tile Artwork", description: "Opens the artwork of the selected tiles, or of the cell under the cursor, in its editor. The board keeps its view and selection, and Return to board goes back. Saving the artwork changes every place that uses that tile.", category: EDIT, enabled: (c) => c.artworkRefusal === null || c.artworkRefusal, run: (c) => c.editArtwork() },
  { id: "board.confirmCut", label: "Cut and Renumber", description: "Confirms cutting selected board objects. Removes them and renumbers later object slots; one undo restores them.", category: EDIT, enabled: (c) => c.canConfirmCut || "There is no cut to confirm", run: (c) => c.confirmCut() },
  { id: "board.showOnlyCurrentLayer", label: "Show Only Current Layer", description: "Hides all other board layers. Changes only layer visibility in this view; nothing is saved.", category: VIEW, run: (c) => c.showOnlyCurrent() },
  { id: "board.showAllLayers", label: "Show All Layers", description: "Shows every board layer. Changes only layer visibility in this view; nothing is saved.", category: VIEW, run: (c) => c.showAll() },
  { id: "board.showInspector", label: "Show Board Inspector", description: "Reopens the shelf for this view. The board and its selection stay where they are.", icon: "inspector", category: VIEW, enabled: (c) => c.showInspector !== undefined || "This view has no separate inspector", run: (c) => c.showInspector?.() },
  { id: "board.showSettings", label: "Board Settings", icon: "settings", description: "Shows this board’s properties in the inspector without replacing the canvas.", category: VIEW, enabled: (c) => c.showSettings !== undefined || "This view has no separate inspector", run: (c) => c.showSettings?.() },
  { id: "board.save", label: "Save Board", description: "Saves board changes. Settles pending edits and saves this board.", category: FILE, enabled: (c) => c.canSave || "There are no board changes to save", run: (c) => c.save() },
  { id: "board.exportPng", label: "Export Board Image", description: "Exports a PNG image of the board. Opens the export options; the board is unchanged.", category: FILE, run: (c) => c.openExport() },
  { id: "board.preparePng", label: "Prepare PNG", description: "Prepares a PNG from the chosen board area. Creates an image ready to save; the board is unchanged.", category: FILE, enabled: (c) => c.canExport && !c.exportPending || "The PNG cannot be prepared now", run: (c) => c.prepareExport() },
  { id: "board.savePng", label: "Save PNG", description: "Saves the prepared board image. Writes the PNG through this host; the board is unchanged.", category: FILE, enabled: (c) => c.canExport && c.exportReady && !c.exportPending || "Prepare a PNG first", run: (c) => c.saveExport() },
  { id: "board.cancelExport", label: "Cancel Export", description: "Closes board image export. Discards the prepared PNG; the board is unchanged.", category: FILE, run: (c) => c.cancelExport() },
  { id: "board.importScene", label: "Import Board as Scene", description: "Imports this board as a native scene. Reusable collision, walk-behind and linked pack placements are edited in native scenes, not legacy boards. Settles pending edits and asks the host to import it.", category: FILE, enabled: (c) => c.canImport || "This board cannot be imported as a scene", run: (c) => c.importScene() },
  { id: "board.upgradeCoordinates", label: "Convert Stacked Coordinates", description: "Converts stacked board coordinates to rotated coordinates. Reviews and applies the board format change.", category: EDIT, run: (c) => c.upgrade("stacked-to-rotated") },
  { id: "board.upgradePixelCoordinates", label: "Convert Tile Coordinates", description: "Converts board coordinates from tiles to pixels. Reviews and applies the board format change.", category: EDIT, run: (c) => c.upgrade("tile-to-pixel") },
  { id: "board.upgradePreVector", label: "Upgrade Pre-Vector Board", description: "Upgrades an older board format. Reviews and applies the board format change.", category: EDIT, run: (c) => c.upgrade("pre-vector") },
  { id: "board.cancel", label: "Cancel Board Action", description: "Cancels the active board action. Clears a pending action or selection; nothing is saved.", category: SELECTION, keys: "Escape", run: (c) => c.cancel() },
  { id: "board.erase", label: "Erase Board Selection", description: "Erases selected board content. Changes the board; one undo restores it.", category: EDIT, keys: "Delete", enabled: (c) => !c.readOnly && !c.busy && (c.hasSelection || c.hasObject) || "Select editable board content first", run: (c) => c.erase() },
  ...BOARD_REGION_FILTERS.map(({ id, type, label, what }) => ({
    id,
    label: `Toggle ${label}`,
    description: `Shows or hides ${what} on the canvas, so you can see and pick what is behind them. Changes only this view; the board file and the game are unchanged. Hidden regions cannot be picked on the canvas until they are shown again.`,
    category: VIEW,
    enabled: (c: BoardViewCommandContext) => c.setObjectTypeVisible !== undefined || "This view has no region filters",
    run: (c: BoardViewCommandContext) => c.setObjectTypeVisible?.(type, (c.hiddenObjectTypes ?? []).includes(type)),
  })),
]);
