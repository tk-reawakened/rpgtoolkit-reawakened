import { ArtworkRepeatPreview } from "./artwork-repeat-preview.tsx";
import { TilesetInspector } from "./tileset-inspector.tsx";
import { defineCommands, listCandidates, reservedFolder, stampFromBitmap, tilesetAllTilesLayout, tilesetArtFill, tilesetArtGesturePixels, tilesetArtReplace, tilesetArtSample, tilesetSheetCellAt, tilesetSheetLayout, tilesetSheetMovePixels, tilesetSheetTransformPixels, type AssetCandidate, type PixelRgba, type ProjectLayout, type TilesetArtSnapshot, type TilesetArtTool, type TilesetArtTransform, type TilesetSheetLayout, type TilesetSheetPixelChange, type TilesetSheetSelection } from "@tk-reawakened/editor-model";
import { useContext, useEffect, useLayoutEffect, useMemo, useRef, useState } from "preact/hooks";
import { revealInScrollers } from "./reveal-in-scroller.ts";
import { CommandButton, CommandScope, useEditorCommands } from "./command-scope.tsx";
import { AssetRefreshContext } from "./asset-refresh.ts";
import type { BrowserSelection } from "./brush.ts";
import type { TilesetBrowserContext } from "./tileset-browser.tsx";

interface SheetGesture {
  readonly pointerId: number | null;
  readonly revision: number;
  readonly tool: TilesetArtTool;
  readonly rgba: PixelRgba;
  readonly start: readonly [number, number];
  last: readonly [number, number];
  readonly changes: Map<number, TilesetSheetPixelChange>;
}

interface SelectionGesture {
  readonly pointerId: number;
  readonly start: readonly [number, number];
}

interface SheetCommandContext {
  readonly selectedTile: number | null;
  readonly editable: boolean;
  readonly hasSelection: boolean;
  readonly canGrow: boolean;
  /** `true`, or what is still missing. */
  readonly canSaveBrush: true | string;
  readonly move: (copy: boolean) => void;
  readonly transform: (transform: Extract<TilesetArtTransform, "mirror-horizontal" | "flip-vertical">) => void;
  readonly grow: () => void;
  readonly saveBrush: () => void;
  readonly canUseOnBoard: boolean;
  readonly useOnBoard: () => void;
  readonly toggleGrid: () => void;
  readonly changeZoom: (step: -1 | 1) => void;
  readonly openTile: () => void;
}

const selectedEdit = (context: SheetCommandContext): true | string => !context.editable
  ? "Tileset not editable"
  : context.hasSelection || "Select sheet cells first";

/** Why the selected cells cannot be saved as a brush now, or `true`; the first thing to do is named first. */
export function brushSaveReason(state: {
  readonly enabled: boolean; readonly saving: boolean; readonly available: boolean;
  /** A sheet layout is chosen, instead of all tiles in order. */
  readonly sheet: boolean; readonly loaded: boolean; readonly selected: boolean; readonly named: boolean;
}): true | string {
  return !state.enabled ? "Tileset not editable" : state.saving ? "Saving brush" : !state.available ? "Brush saving unavailable"
    : !state.sheet ? "Choose sheet layout" : !state.loaded ? "Sheet not loaded" : !state.selected ? "Select cells first" : state.named || "Name brush first";
}

const SHEET_COMMANDS = defineCommands<SheetCommandContext>([
  { id: "tilesetSheet.moveCells", label: "Move selected cells", description: "Move selected tile pixels to existing sheet cells as one undoable artwork edit.", category: "Edit",
    enabled: selectedEdit, run: (context) => context.move(false) },
  { id: "tilesetSheet.copyCells", label: "Copy selected cells", description: "Copy selected tile pixels to existing sheet cells as one undoable artwork edit.", category: "Edit",
    enabled: selectedEdit, run: (context) => context.move(true) },
  { id: "tilesetSheet.mirrorCells", icon: "mirror", label: "Mirror selected cells", description: "Mirror selected sheet cells and their local pixels as one undoable artwork edit.", category: "Edit",
    enabled: selectedEdit, run: (context) => context.transform("mirror-horizontal") },
  { id: "tilesetSheet.flipCells", icon: "flip", label: "Flip selected cells", description: "Flip selected sheet cells and their local pixels as one undoable artwork edit.", category: "Edit",
    enabled: selectedEdit, run: (context) => context.transform("flip-vertical") },
  { id: "tilesetSheet.grow", label: "Grow sheet", description: "Add paintable cells without changing tile numbers. Saves the tileset before the larger layout; project History can restore the layout.", category: "Edit",
    enabled: (context) => context.canGrow || "Choose writable bitmap", run: (context) => context.grow() },
  { id: "tilesetSheet.saveBrush", label: "Make Brush from Selection", description: "Persist the selected sheet cells as a new legacy bitmap brush.", category: "File",
    enabled: (context) => context.canSaveBrush, run: (context) => context.saveBrush() },
  { id: "tilesetSheet.useOnBoard", label: "Use on board", description: "Make this the board brush. A saved layout becomes a stamp of the whole sheet; with all tiles shown, the selected tile becomes the brush. Nothing is painted until you draw on a board.", category: "Edit",
    enabled: (context) => context.canUseOnBoard || "Select a tile, or choose a saved sheet layout", run: (context) => context.useOnBoard() },
  { id: "tilesetSheet.grid", icon: "grid", label: "Cell grid", description: "Show or hide cell guides without changing artwork.", category: "View",
    run: (context) => context.toggleGrid() },
  { id: "tilesetSheet.zoomIn", icon: "plus", label: "Zoom sheet in", description: "Enlarge the sheet without changing artwork pixels.", category: "View",
    run: (context) => context.changeZoom(1) },
  { id: "tilesetSheet.zoomOut", icon: "minus", label: "Zoom sheet out", description: "Shrink the view of the sheet without changing artwork pixels.", category: "View",
    run: (context) => context.changeZoom(-1) },
  { id: "tilesetSheet.openTile", label: "Open selected tile", description: "Return to the single-tile artwork surface at the selected sheet cell's tile.", category: "Go",
    enabled: (context) => context.selectedTile === null ? "Select a nonblank sheet cell first" : true, run: (context) => context.openTile() },
]);

export interface TilesetSheetViewProps {
  readonly snapshot: TilesetArtSnapshot;
  readonly tilesetPath: string;
  readonly inspector: HTMLElement | undefined;
  readonly browser?: TilesetBrowserContext;
  readonly tool: TilesetArtTool;
  readonly rgba: PixelRgba;
  readonly enabled: boolean;
  readonly onPaint: (changes: readonly TilesetSheetPixelChange[], revision: number) => void;
  readonly onSample: (rgba: PixelRgba) => void;
  readonly onOpenTile: (tile: number) => void;
  /** The tile shown in Tile view, where the sheet's cursor starts. */
  readonly tile: number;
  /** The cursor moved to another tile, so Tile view opens on it. */
  readonly onTileFocus: (tile: number) => void;
  /** Dragging selects whole cells instead of drawing. */
  readonly selecting: boolean;
}

function isShape(tool: TilesetArtTool): boolean {
  return tool === "line" || tool === "rectangle" || tool === "rectangle-filled" || tool === "ellipse" || tool === "ellipse-filled";
}

function pointAt(canvas: HTMLCanvasElement, event: MouseEvent): readonly [number, number] | null {
  const bounds = canvas.getBoundingClientRect();
  if (bounds.width <= 0 || bounds.height <= 0) return null;
  const x = Math.floor((event.clientX - bounds.left) * canvas.width / bounds.width);
  const y = Math.floor((event.clientY - bounds.top) * canvas.height / bounds.height);
  return x < 0 || y < 0 || x >= canvas.width || y >= canvas.height ? null : [x, y];
}

function cellSelection(layout: TilesetSheetLayout, x: number, y: number, size: number): TilesetSheetSelection | null {
  const cellX = Math.floor(x / size);
  const cellY = Math.floor(y / size);
  return tilesetSheetCellAt(layout, cellX, cellY) === null && layout.cells[cellY * layout.width + cellX] === undefined
    ? null
    : { x0: cellX, y0: cellY, x1: cellX, y1: cellY };
}

function rectangle(from: readonly [number, number], to: readonly [number, number], size: number): TilesetSheetSelection {
  const x0 = Math.floor(from[0] / size);
  const y0 = Math.floor(from[1] / size);
  const x1 = Math.floor(to[0] / size);
  const y1 = Math.floor(to[1] / size);
  return { x0: Math.min(x0, x1), y0: Math.min(y0, y1), x1: Math.max(x0, x1), y1: Math.max(y0, y1) };
}

function cellsBetween(from: readonly [number, number], to: readonly [number, number], size: number): { readonly columns: number; readonly rows: number } {
  return { columns: Math.floor(to[0] / size) - Math.floor(from[0] / size), rows: Math.floor(to[1] / size) - Math.floor(from[1] / size) };
}

/** One tile as the board brush, the same choice the tileset browser makes. */
export function tileBrush(path: string, file: string, tile: number): BrowserSelection {
  const reference = `${file}${tile + 1}`;
  return { kind: "tiles", path, reference, label: `${file} tile ${tile + 1}`, boardTile: reference, stamp: null };
}

/** How a board names this tileset: its path inside the Tiles folder, or its file name when it lives elsewhere. */
export function tilesetReference(path: string, layout: ProjectLayout | undefined): string {
  const folder = `${reservedFolder(layout ?? { projectFolder: "" }, "tiles")}/`;
  return path.toLowerCase().startsWith(folder.toLowerCase()) ? path.slice(folder.length) : path.slice(path.lastIndexOf("/") + 1);
}

/** Sheet artwork surface: every tile in order, or a legacy `.tbm` arrangement of them. It changes only existing `.tst` slots; bitmap layout and board references remain authoritative. */
export function TilesetSheetView({ snapshot, tilesetPath, browser, tool, rgba, enabled, onPaint, onSample, onOpenTile, tile, onTileFocus, selecting: selectionMode, inspector }: TilesetSheetViewProps) {
  const assetRevision = useContext(AssetRefreshContext);
  const [sources, setSources] = useState<readonly AssetCandidate[]>([]);
  const [source, setSource] = useState<AssetCandidate | null>(null);
  const tilesetFile = tilesetReference(tilesetPath, browser?.layout);
  const startTile = useRef(tile);
  startTile.current = tile;
  const reportedTile = useRef(tile);
  const [layout, setLayout] = useState<TilesetSheetLayout | null>(null);
  const [layoutMessage, setLayoutMessage] = useState("");
  const [message, setMessage] = useState("");
  const [layoutRefresh, refreshLayout] = useState(0);
  const [cursor, setCursor] = useState({ x: 0, y: 0 });
  const [selection, setSelection] = useState<TilesetSheetSelection | null>(null);
  const [showGrid, setShowGrid] = useState(true);
  const [zoom, setZoom] = useState(0);
  const [moveX, setMoveX] = useState("1");
  const [moveY, setMoveY] = useState("0");
  const [growWidth, setGrowWidth] = useState("");
  const [growHeight, setGrowHeight] = useState("");
  const [growing, setGrowing] = useState(false);
  const [brushFileName, setBrushFileName] = useState("");
  const [savingBrush, setSavingBrush] = useState(false);
  const [version, setVersion] = useState(0);
  /** How far the selection is being dragged, in cells. */
  const [drag, setDrag] = useState<{ readonly columns: number; readonly rows: number } | null>(null);
  const carrying = useRef<SelectionGesture | null>(null);
  const basePixels = useRef<ImageData | null>(null);
  const draftSlots = useRef(new Set<number>());
  const sourceRef = useRef(source);
  const canvas = useRef<HTMLCanvasElement>(null);
  const preview = useRef<HTMLCanvasElement>(null);
  const gesture = useRef<SheetGesture | null>(null);
  const selecting = useRef<SelectionGesture | null>(null);
  const keyboardAnchor = useRef<readonly [number, number] | null>(null);

  useEffect(() => {
    if (browser === undefined) return;
    let current = true;
    void listCandidates(browser.fs, browser.layout, "bitmaps", [".tbm"]).then(({ candidates, failures }) => {
      if (!current) return;
      setSources(candidates);
      if (failures.length > 0) setLayoutMessage(failures.map(({ path, error }) => `${path}: ${error.message}`).join("; "));
    }).catch((error: unknown) => {
      if (current) setLayoutMessage(error instanceof Error ? error.message : String(error));
    });
    return () => { current = false; };
  }, [assetRevision, browser]);

  const chooseSource = (path: string): void => {
    if (sourceRef.current?.path === path) return;
    const next = sources.find((candidate) => candidate.path === path) ?? null;
    sourceRef.current = next;
    gesture.current = null;
    selecting.current = null;
    keyboardAnchor.current = null;
    setMessage("");
    setGrowWidth("");
    setGrowHeight("");
    setSelection(null);
    setLayout(null);
    setSource(next);
  };
  useEffect(() => {
    gesture.current = null;
    selecting.current = null;
    let current = true;
    if (browser === undefined || source === null) {
      const all = snapshot.tiles.length === 0 ? null : tilesetAllTilesLayout(snapshot.tiles.length, tilesetFile);
      setLayout(all);
      setSelection((previous) => previous !== null && all !== null && previous.x1 < all.width && previous.y1 < all.height ? previous : null);
      setLayoutMessage(all === null ? "This tileset has no tiles yet." : `${all.width} × ${all.height} tiles`);
      if (all !== null) {
        const at = all.cells[Math.min(startTile.current, snapshot.tiles.length - 1)];
        if (at !== undefined) setCursor({ x: at.x * snapshot.tileSize, y: at.y * snapshot.tileSize });
      }
      return () => { current = false; };
    }
    if (layout === null) setLayoutMessage(`Opening ${source.reference}…`);
    void browser.fs.read(source.path).then((bytes) => {
      if (!current || sourceRef.current?.path !== source.path) return;
      if (!bytes.ok) {
        setLayout(null);
        setLayoutMessage(`Cannot read ${source.path}: ${bytes.error.message}`);
        return;
      }
      const stamp = stampFromBitmap(bytes.value, source.path, source.name);
      if (!stamp.ok) {
        setLayout(null);
        setLayoutMessage(stamp.error.message);
        return;
      }
      const resolved = tilesetSheetLayout({
        width: stamp.value.width,
        height: stamp.value.height,
        cells: stamp.value.cells.map((tile, index) => ({ tile, r: stamp.value.tints[index]?.r ?? 0, g: stamp.value.tints[index]?.g ?? 0, b: stamp.value.tints[index]?.b ?? 0 })),
      }, tilesetPath, snapshot.tiles.length, browser.layout);
      if (!resolved.ok) {
        setLayout(null);
        setLayoutMessage(resolved.message);
        return;
      }
      setLayout(resolved.value);
      setSelection((previous) => previous !== null && previous.x1 < resolved.value.width && previous.y1 < resolved.value.height ? previous : null);
      setGrowWidth((previous) => Number.isInteger(Number(previous)) && Number(previous) >= resolved.value.width ? previous : String(resolved.value.width));
      setGrowHeight((previous) => Number.isInteger(Number(previous)) && Number(previous) >= resolved.value.height ? previous : String(resolved.value.height));
      setLayoutMessage(`${source.reference}: ${resolved.value.width} × ${resolved.value.height} cells. Bitmap tint applies when placed on a board.`);
      setCursor((previous) => ({
        x: Math.min(previous.x, resolved.value.width * snapshot.tileSize - 1),
        y: Math.min(previous.y, resolved.value.height * snapshot.tileSize - 1),
      }));
    }).catch((error: unknown) => {
      if (current) {
        setLayout(null);
        setLayoutMessage(error instanceof Error ? error.message : String(error));
      }
    });
    return () => { current = false; };
  }, [assetRevision, browser, layoutRefresh, source, snapshot.tileSize, snapshot.tiles.length, tilesetFile, tilesetPath]);

  const cellsBySlot = useMemo(() => {
    const bySlot = new Map<number, TilesetSheetLayout["cells"][number][]>();
    for (const cell of layout?.cells ?? []) {
      if (cell.tile === null) continue;
      const cells = bySlot.get(cell.tile);
      if (cells === undefined) bySlot.set(cell.tile, [cell]);
      else cells.push(cell);
    }
    return bySlot;
  }, [layout]);

  const stage = (target: readonly [number, number]): void => {
    const active = gesture.current;
    if (active === null || active.revision !== snapshot.revision || layout === null) return;
    const width = layout.width * snapshot.tileSize;
    const height = layout.height * snapshot.tileSize;
    const shape = isShape(active.tool);
    const points = shape
      ? tilesetArtGesturePixels(active.tool, active.start, target, width, height)
      : tilesetArtGesturePixels("line", active.last, target, width, height);
    if (shape) active.changes.clear();
    for (const [x, y] of points) {
      const tile = tilesetSheetCellAt(layout, Math.floor(x / snapshot.tileSize), Math.floor(y / snapshot.tileSize));
      if (tile === null) continue;
      const localX = x % snapshot.tileSize;
      const localY = y % snapshot.tileSize;
      active.changes.set((tile * snapshot.tileSize + localY) * snapshot.tileSize + localX, { tile, x: localX, y: localY, rgba: active.rgba });
    }
    active.last = target;
    setCursor({ x: target[0], y: target[1] });
    setVersion((current) => current + 1);
  };

  const beginGesture = (pointerId: number | null, point: readonly [number, number]): void => {
    gesture.current = { pointerId, revision: snapshot.revision, tool, rgba, start: point, last: point, changes: new Map() };
    stage(point);
  };
  const finishGesture = (point: readonly [number, number] | null): void => {
    const active = gesture.current;
    if (active === null) return;
    if (point !== null) stage(point);
    gesture.current = null;
    setVersion((current) => current + 1);
    if (enabled && active.revision === snapshot.revision && active.changes.size > 0) onPaint([...active.changes.values()], active.revision);
  };

  useLayoutEffect(() => {
    basePixels.current = null;
    draftSlots.current.clear();
    const target = canvas.current;
    if (target === null || layout === null || typeof ImageData === "undefined") return;
    const width = layout.width * snapshot.tileSize;
    const height = layout.height * snapshot.tileSize;
    target.width = width;
    target.height = height;
    const context = target.getContext("2d");
    if (context === null) return;
    const image = new ImageData(width, height);
    for (const cell of layout.cells) {
      if (cell.tile === null) continue;
      const tile = snapshot.tiles[cell.tile];
      if (tile === undefined) continue;
      for (let y = 0; y < snapshot.tileSize; y += 1) {
        for (let x = 0; x < snapshot.tileSize; x += 1) {
          const from = (y * snapshot.tileSize + x) * 4;
          const to = ((cell.y * snapshot.tileSize + y) * width + cell.x * snapshot.tileSize + x) * 4;
          image.data[to] = tile.pixels[from] ?? 0;
          image.data[to + 1] = tile.pixels[from + 1] ?? 0;
          image.data[to + 2] = tile.pixels[from + 2] ?? 0;
          image.data[to + 3] = tile.pixels[from + 3] ?? 0;
        }
      }
    }
    basePixels.current = image;
    context.putImageData(image, 0, 0);
  }, [layout, snapshot.tileSize, snapshot.tiles]);

  useLayoutEffect(() => {
    const image = basePixels.current;
    const context = canvas.current?.getContext("2d");
    if (image === null || context == null) return;
    const size = snapshot.tileSize;
    const dirty = draftSlots.current;
    for (const slot of dirty) {
      for (const cell of cellsBySlot.get(slot) ?? []) {
        context.putImageData(image, 0, 0, cell.x * size, cell.y * size, size, size);
      }
    }
    dirty.clear();
    const active = gesture.current;
    if (active === null) return;
    if (active.revision !== snapshot.revision || active.pointerId === null && active.tool !== tool) {
      gesture.current = null;
      return;
    }
    let brush: PixelRgba | undefined;
    for (const change of active.changes.values()) {
      if (brush !== change.rgba) {
        brush = change.rgba;
        context.fillStyle = `rgb(${brush[0]} ${brush[1]} ${brush[2]})`;
      }
      dirty.add(change.tile);
      for (const cell of cellsBySlot.get(change.tile) ?? []) {
        const x = cell.x * size + change.x;
        const y = cell.y * size + change.y;
        if (brush[3] === 0) context.clearRect(x, y, 1, 1);
        else context.fillRect(x, y, 1, 1);
      }
    }
  }, [cellsBySlot, snapshot.revision, snapshot.tileSize, snapshot.tiles, tool, version]);

  const sheetWidth = layout === null ? 0 : layout.width * snapshot.tileSize;
  const sheetHeight = layout === null ? 0 : layout.height * snapshot.tileSize;
  const cell = layout === null ? null : layout.cells[Math.floor(cursor.y / snapshot.tileSize) * layout.width + Math.floor(cursor.x / snapshot.tileSize)] ?? null;
  const selectedTile = cell?.tile ?? null;
  useEffect(() => {
    // Compared with the last tile reported, not the `tile` prop: during a quick stroke the prop can still be one report behind.
    if (selectedTile === null || selectedTile === reportedTile.current) return;
    reportedTile.current = selectedTile;
    onTileFocus(selectedTile);
  }, [selectedTile]);
  useEffect(() => {
    // Choosing a drawing tool, or Select, ends whatever the last tool had begun.
    gesture.current = null;
    selecting.current = null;
    keyboardAnchor.current = null;
    setVersion((current) => current + 1);
  }, [selectionMode]);
  const previewArea = selection ?? (cell === null ? null : { x0: cell.x, y0: cell.y, x1: cell.x, y1: cell.y });
  const previewRect = layout === null || previewArea === null ? null : [
    previewArea.x0 * snapshot.tileSize,
    previewArea.y0 * snapshot.tileSize,
    (previewArea.x1 - previewArea.x0 + 1) * snapshot.tileSize,
    (previewArea.y1 - previewArea.y0 + 1) * snapshot.tileSize,
  ] as const;
  useLayoutEffect(() => {
    const target = preview.current;
    const source = basePixels.current;
    if (target === null || source === null || cell === null) return;
    const size = snapshot.tileSize;
    const area = selection ?? { x0: cell.x, y0: cell.y, x1: cell.x, y1: cell.y };
    const width = (area.x1 - area.x0 + 1) * size;
    const height = (area.y1 - area.y0 + 1) * size;
    target.width = width;
    target.height = height;
    const x = area.x0 * size;
    const y = area.y0 * size;
    target.getContext("2d")?.putImageData(source, -x, -y, x, y, width, height);
  }, [cell, selection, snapshot.tileSize, snapshot.tiles]);

  const applyMove = (copy: boolean, columns = Number(moveX), rows = Number(moveY)): boolean => {
    if (!enabled || layout === null || selection === null) return false;
    const result = tilesetSheetMovePixels(layout, snapshot.tiles, selection, columns, rows, copy);
    if (!result.ok) {
      setMessage(result.message);
      return false;
    }
    setMessage("");
    if (result.changes.length > 0) onPaint(result.changes, snapshot.revision);
    // The selection goes with the pixels, so a further move carries on from here.
    const moved = { x0: selection.x0 + columns, y0: selection.y0 + rows, x1: selection.x1 + columns, y1: selection.y1 + rows };
    setSelection(moved);
    setCursor({ x: moved.x0 * snapshot.tileSize, y: moved.y0 * snapshot.tileSize });
    return true;
  };
  // The keys can move the cursor outside the scrolled part of the sheet; the pointer cannot, so only the keys scroll it.
  const keyed = useRef<"cursor" | "selection" | null>(null);
  useLayoutEffect(() => {
    const moved = keyed.current;
    if (moved === null) return;
    keyed.current = null;
    const size = selectionMode ? snapshot.tileSize : 1;
    revealInScrollers(canvas.current, moved === "selection" && selection !== null
      ? { x: selection.x0 * size, y: selection.y0 * size, width: (selection.x1 - selection.x0 + 1) * size, height: (selection.y1 - selection.y0 + 1) * size }
      : { x: Math.floor(cursor.x / size) * size, y: Math.floor(cursor.y / size) * size, width: size, height: size });
  }, [cursor]);

  /** Arrow keys while selecting: whole tiles; Shift extends the selection; Alt moves the selected artwork. */
  const stepCells = (dx: number, dy: number, extend: boolean, carry: boolean): void => {
    if (layout === null) return;
    // A move can be refused, and then the cursor stays where it is.
    if (carry) { if (applyMove(false, dx, dy)) keyed.current = "selection"; return; }
    const size = snapshot.tileSize;
    const from = [Math.floor(cursor.x / size), Math.floor(cursor.y / size)] as const;
    const to = [Math.max(0, Math.min(layout.width - 1, from[0] + dx)), Math.max(0, Math.min(layout.height - 1, from[1] + dy))] as const;
    const point = [to[0] * size, to[1] * size] as const;
    keyed.current = "cursor";
    setCursor({ x: point[0], y: point[1] });
    if (extend) {
      keyboardAnchor.current ??= [from[0] * size, from[1] * size];
      setSelection(rectangle(keyboardAnchor.current, point, size));
    } else {
      keyboardAnchor.current = null;
      setSelection(null);
    }
  };

  const transformSelection = (transform: Extract<TilesetArtTransform, "mirror-horizontal" | "flip-vertical">): void => {
    if (!enabled || layout === null || selection === null) return;
    const result = tilesetSheetTransformPixels(layout, snapshot.tiles, selection, transform);
    if (!result.ok) {
      setMessage(result.message);
      return;
    }
    if (result.changes.length > 0) onPaint(result.changes, snapshot.revision);
  };

  const grow = (): void => {
    if (browser?.growSheet === undefined || source === null || layout === null || growing) return;
    const width = Number(growWidth);
    const height = Number(growHeight);
    if (!Number.isInteger(width) || !Number.isInteger(height) || width < layout.width || height < layout.height) {
      setMessage(`Sheet columns and rows must be whole numbers no smaller than ${layout.width} × ${layout.height}.`);
      return;
    }
    setGrowing(true);
    void browser.growSheet(source.path, width, height).then((result) => {
      if (sourceRef.current?.path !== source.path) return;
      if (!result.ok) {
        setMessage(`Could not grow ${source.reference}: ${result.error.message}`);
        return;
      }
      const notWritten = result.value.files.filter((file) => file.status !== "written");
      if (notWritten.length === 0) refreshLayout((current) => current + 1);
      setMessage(notWritten.length === 0
        ? `Grew ${source.reference} to ${width} × ${height}; both legacy files were written.`
        : `Growth checkpoint completed, but these files were not written: ${notWritten.map((file) => `${file.path} (${file.status}${file.message === null ? "" : `: ${file.message}`})`).join("; ")}.`);
    }).catch((error: unknown) => {
      if (sourceRef.current?.path === source.path) {
        setMessage(`Could not grow ${source.reference}: ${error instanceof Error ? error.message : String(error)}`);
      }
    }).finally(() => setGrowing(false));
  };

  const saveBrush = (): void => {
    if (browser?.saveSheetBrush === undefined || source === null || layout === null || selection === null || savingBrush) return;
    const fileName = brushFileName.trim();
    if (fileName === "") {
      setMessage("Enter a Brush file name before saving the selected cells.");
      return;
    }
    const references: string[] = [];
    for (let y = selection.y0; y <= selection.y1; y += 1) {
      for (let x = selection.x0; x <= selection.x1; x += 1) {
        const cell = layout.cells[y * layout.width + x];
        if (cell === undefined) {
          setMessage("The selected sheet cells are no longer available.");
          return;
        }
        references.push(cell.reference);
      }
    }
    setSavingBrush(true);
    void browser.saveSheetBrush(source.path, fileName, selection, references).then((result) => {
      if (sourceRef.current?.path !== source.path) return;
      if (!result.ok) {
        setMessage(`Could not save brush ${fileName}: ${result.error.message}`);
        return;
      }
      browser.session.update({ selection: {
        kind: "bitmaps",
        path: result.value.path,
        reference: result.value.reference,
        label: result.value.label,
        boardTile: null,
        stamp: { width: result.value.width, height: result.value.height },
      } });
      setMessage(`Saved ${result.value.label} as a ${result.value.width} × ${result.value.height} board brush.`);
    }).catch((error: unknown) => {
      if (sourceRef.current?.path === source.path) {
        setMessage(`Could not save brush ${fileName}: ${error instanceof Error ? error.message : String(error)}`);
      }
    }).finally(() => setSavingBrush(false));
  };
  const paintAt = (point: readonly [number, number]): void => {
    if (!enabled || layout === null) return;
    const slot = tilesetSheetCellAt(layout, Math.floor(point[0] / snapshot.tileSize), Math.floor(point[1] / snapshot.tileSize));
    if (slot === null) return;
    const localX = point[0] % snapshot.tileSize;
    const localY = point[1] % snapshot.tileSize;
    const current = snapshot.tiles[slot];
    if (current === undefined) return;
    if (tool === "dropper") {
      const sample = tilesetArtSample(current, localX, localY);
      if (sample !== null) onSample(sample);
      return;
    }
    if (tool === "fill") {
      onPaint(tilesetArtFill(current, localX, localY, rgba).map((change) => ({ ...change, tile: slot })), snapshot.revision);
      return;
    }
    if (tool === "replace") {
      const sampled = tilesetArtSample(current, localX, localY);
      if (sampled === null) return;
      const within = (candidate: TilesetSheetLayout["cells"][number]): boolean => selection !== null
        && candidate.x >= selection.x0 && candidate.x <= selection.x1 && candidate.y >= selection.y0 && candidate.y <= selection.y1;
      const targets = selection === null ? [slot] : [...new Set(layout.cells
        .filter(within).flatMap((candidate) => candidate.tile === null ? [] : [candidate.tile]))];
      const changes: TilesetSheetPixelChange[] = [];
      for (const tile of targets) {
        const target = snapshot.tiles[tile];
        if (target === undefined) continue;
        const replaced = tilesetArtReplace(target, localX, localY, rgba, sampled);
        if (replaced.length === 0) continue;
        if (selection !== null && cellsBySlot.get(tile)?.some((candidate) => !within(candidate)) === true) {
          setMessage("A tile to recolor also appears outside the selection.");
          return;
        }
        for (const change of replaced) changes.push({ ...change, tile });
      }
      onPaint(changes, snapshot.revision);
      return;
    }
    onPaint([{ tile: slot, x: localX, y: localY, rgba }], snapshot.revision);
  };
  const commands = useEditorCommands(SHEET_COMMANDS, {
    selectedTile,
    editable: enabled && layout !== null,
    hasSelection: selection !== null,
    canGrow: enabled && !growing && layout !== null && source !== null && browser?.growSheet !== undefined,
    canSaveBrush: brushSaveReason({ enabled, saving: savingBrush, available: browser?.saveSheetBrush !== undefined, sheet: source !== null, loaded: layout !== null, selected: selection !== null, named: brushFileName.trim() !== "" }),
    canUseOnBoard: layout !== null && browser !== undefined && (source !== null || selectedTile !== null),
    useOnBoard: () => {
      if (layout === null || browser === undefined) return;
      if (source === null) {
        if (selectedTile !== null) browser.session.update({ selection: tileBrush(tilesetPath, tilesetFile, selectedTile) });
        return;
      }
      browser.session.update({ selection: {
        kind: "bitmaps", path: source.path, reference: source.reference, label: source.name,
        boardTile: null, stamp: { width: layout.width, height: layout.height },
      } });
    },
    toggleGrid: () => setShowGrid((shown) => !shown),
    changeZoom: (step) => setZoom((current) => Math.min(3, Math.max(0, current + step))),
    move: applyMove,
    transform: transformSelection,
    grow,
    saveBrush,
    openTile: () => { if (selectedTile !== null) onOpenTile(selectedTile); },
  });

  const layoutName = source?.reference ?? tilesetFile;
  return <CommandScope as="section" commands={commands} class="tkr-tileset-sheet" aria-label="Tileset sheet">
    <div class="tkr-tileset-sheet-main">
      <div class="tkr-tile-stage-heading">
        <strong>{layoutName}</strong>
        <p role="status">{layoutMessage}</p>
        <div class="tkr-tile-stage-view" role="group" aria-label="Sheet view">
          <CommandButton command="tilesetSheet.mirrorCells" display="icon" />
          <CommandButton command="tilesetSheet.flipCells" display="icon" />
          <span class="tkr-tile-bar-divider" aria-hidden="true" />
          <CommandButton command="tilesetSheet.grid" display="icon" aria-pressed={showGrid} />
          <CommandButton command="tilesetSheet.zoomOut" display="icon" />
          <span>{2 ** zoom}×</span>
          <CommandButton command="tilesetSheet.zoomIn" display="icon" />
        </div>
      </div>
      {message === "" ? null : <p role="status">{message}</p>}
      <div class="tkr-tileset-sheet-scroll">
      {layout === null ? null : <div class="tkr-tileset-sheet-stage" style={{ "--tkr-sheet-columns": layout.width, "--tkr-sheet-zoom": 2 ** zoom }}>
        <canvas ref={canvas} class="tkr-tileset-sheet-canvas" role="img" aria-label="Sheet pixel canvas" tabIndex={0}
          onPointerDown={(event) => {
            if ((!enabled && !selectionMode) || !event.isPrimary || event.button !== 0) return;
            const point = pointAt(event.currentTarget, event);
            if (point === null) return;
            const startCell = cellSelection(layout, point[0], point[1], snapshot.tileSize);
            if (startCell === null) return;
            event.currentTarget.focus();
            event.currentTarget.setPointerCapture(event.pointerId);
            if (selectionMode && enabled && selection !== null && startCell.x0 >= selection.x0 && startCell.x0 <= selection.x1
              && startCell.y0 >= selection.y0 && startCell.y0 <= selection.y1) {
              carrying.current = { pointerId: event.pointerId, start: point };
              setDrag({ columns: 0, rows: 0 });
              return;
            }
            setCursor({ x: point[0], y: point[1] });
            if (selectionMode) {
              keyboardAnchor.current = null;
              selecting.current = { pointerId: event.pointerId, start: point };
              setSelection(startCell);
              return;
            }
            if (tool === "dropper" || tool === "fill" || tool === "replace") {
              paintAt(point);
              return;
            }
            beginGesture(event.pointerId, point);
          }}
          onPointerMove={(event) => {
            if (carrying.current?.pointerId === event.pointerId) {
              const point = pointAt(event.currentTarget, event);
              if (point !== null) setDrag(cellsBetween(carrying.current.start, point, snapshot.tileSize));
              return;
            }
            const selectingGesture = selecting.current;
            if (selectingGesture?.pointerId === event.pointerId) {
              const point = pointAt(event.currentTarget, event);
              if (point !== null) setSelection(rectangle(selectingGesture.start, point, snapshot.tileSize));
              return;
            }
            if (gesture.current?.pointerId !== event.pointerId) return;
            const point = pointAt(event.currentTarget, event);
            if (point !== null) stage(point);
          }}
          onPointerUp={(event) => {
            const carried = carrying.current;
            if (carried?.pointerId === event.pointerId) {
              carrying.current = null;
              setDrag(null);
              const point = pointAt(event.currentTarget, event);
              const by = point === null ? null : cellsBetween(carried.start, point, snapshot.tileSize);
              if (by !== null && (by.columns !== 0 || by.rows !== 0)) applyMove(event.altKey, by.columns, by.rows);
              else if (by !== null) {
                // A press without a drag picks that one tile out of the selection.
                setCursor({ x: carried.start[0], y: carried.start[1] });
                setSelection(rectangle(carried.start, carried.start, snapshot.tileSize));
              }
              if (event.currentTarget.hasPointerCapture(event.pointerId)) event.currentTarget.releasePointerCapture(event.pointerId);
              return;
            }
            const selectionGesture = selecting.current;
            if (selectionGesture?.pointerId === event.pointerId) {
              const point = pointAt(event.currentTarget, event);
              if (point !== null) setSelection(rectangle(selectionGesture.start, point, snapshot.tileSize));
              selecting.current = null;
            } else {
              const active = gesture.current;
              if (active === null || active.pointerId !== event.pointerId) return;
              finishGesture(pointAt(event.currentTarget, event));
            }
            if (event.currentTarget.hasPointerCapture(event.pointerId)) event.currentTarget.releasePointerCapture(event.pointerId);
          }}
          onDblClick={(event) => {
            if (!selectionMode) return;
            const point = pointAt(event.currentTarget, event);
            const at = point === null ? null : tilesetSheetCellAt(layout, Math.floor(point[0] / snapshot.tileSize), Math.floor(point[1] / snapshot.tileSize));
            if (at !== null) onOpenTile(at);
          }}
          onPointerCancel={() => { carrying.current = null; setDrag(null); gesture.current = null; selecting.current = null; setVersion((current) => current + 1); }}
          onKeyDown={(event) => {
            if (event.key === "Escape") {
              if (selectionMode && carrying.current === null) setSelection(null);
              carrying.current = null;
              setDrag(null);
              gesture.current = null;
              selecting.current = null;
              keyboardAnchor.current = null;
              setVersion((current) => current + 1);
              return;
            }
            if (selectionMode && !event.ctrlKey && !event.metaKey) {
              const step = event.key === "ArrowLeft" ? [-1, 0] as const : event.key === "ArrowRight" ? [1, 0] as const
                : event.key === "ArrowUp" ? [0, -1] as const : event.key === "ArrowDown" ? [0, 1] as const : null;
              if (step !== null) {
                event.preventDefault();
                stepCells(step[0], step[1], event.shiftKey, event.altKey);
              } else if ((event.key === "Enter" || event.key === " ") && !event.repeat) {
                event.preventDefault();
                if (selectedTile !== null) onOpenTile(selectedTile);
              }
              return;
            }
            if (layout === null || event.ctrlKey || event.metaKey || event.altKey || event.shiftKey) return;
            const next = event.key === "ArrowLeft" ? { x: Math.max(0, cursor.x - 1), y: cursor.y }
              : event.key === "ArrowRight" ? { x: Math.min(sheetWidth - 1, cursor.x + 1), y: cursor.y }
              : event.key === "ArrowUp" ? { x: cursor.x, y: Math.max(0, cursor.y - 1) }
              : event.key === "ArrowDown" ? { x: cursor.x, y: Math.min(sheetHeight - 1, cursor.y + 1) }
              : null;
            if (next !== null) {
              event.preventDefault();
              keyed.current = "cursor";
              if (gesture.current?.pointerId === null) stage([next.x, next.y]);
              else setCursor(next);
              return;
            }
            if ((event.key === " " || event.key === "Enter") && !event.repeat) {
              event.preventDefault();
              if (!enabled || (gesture.current !== null && gesture.current.pointerId !== null)) return;
              const point = [cursor.x, cursor.y] as const;
              if (gesture.current !== null) finishGesture(point);
              else if (isShape(tool)) beginGesture(null, point);
              else paintAt(point);
            }
          }} />
        <svg class="tkr-tileset-sheet-overlay" aria-hidden="true" viewBox={`0 0 ${sheetWidth} ${sheetHeight}`}>
          {showGrid && layout !== null ? <path class="tkr-tileset-sheet-guides" d={[
            ...Array.from({ length: layout.width - 1 }, (_, index) => `M ${(index + 1) * snapshot.tileSize} 0 V ${sheetHeight}`),
            ...Array.from({ length: layout.height - 1 }, (_, index) => `M 0 ${(index + 1) * snapshot.tileSize} H ${sheetWidth}`),
          ].join(" ")} /> : null}
          {selection === null ? null : <rect class="tkr-tileset-sheet-selection" x={selection.x0 * snapshot.tileSize} y={selection.y0 * snapshot.tileSize}
            width={(selection.x1 - selection.x0 + 1) * snapshot.tileSize} height={(selection.y1 - selection.y0 + 1) * snapshot.tileSize} />}
          {drag === null || selection === null ? null : <rect class="tkr-tileset-sheet-selection tkr-tileset-sheet-carry"
            x={(selection.x0 + drag.columns) * snapshot.tileSize} y={(selection.y0 + drag.rows) * snapshot.tileSize}
            width={(selection.x1 - selection.x0 + 1) * snapshot.tileSize} height={(selection.y1 - selection.y0 + 1) * snapshot.tileSize} />}
          {selectionMode ? (selection === null ? <rect class="tkr-tileset-sheet-selection" x={Math.floor(cursor.x / snapshot.tileSize) * snapshot.tileSize}
            y={Math.floor(cursor.y / snapshot.tileSize) * snapshot.tileSize} width={snapshot.tileSize} height={snapshot.tileSize} /> : null)
            : <rect class="tkr-tileset-sheet-cursor" x={cursor.x} y={cursor.y} width="1" height="1" />}
        </svg>
      </div>}
      </div>
      <div class="tkr-tile-stage-footer">
        <details class="tkr-tile-more">
          <summary>Sheet gestures</summary>
          {selectionMode ? <ul>
            <li>Drag to select</li><li>Drag selection</li><li>Alt+drag copies</li>
            <li>Enter opens tile</li><li>Double-click opens tile</li><li>Arrows navigate</li>
            <li>Shift+arrows extend</li><li>Alt+arrows move</li>
          </ul> : <ul>
            <li>Arrows move</li>{isShape(tool)
              ? <><li>Enter/Space starts shape</li><li>Enter/Space ends shape</li></>
              : <li>Enter/Space applies</li>}<li>Escape cancels</li>
          </ul>}
        </details>
        <span>{selectionMode ? "" : `Pixel ${cursor.x}, ${cursor.y} · `}{snapshot.tileSize} px tiles</span>
      </div>
    </div>
      <TilesetInspector target={inspector} source={tilesetPath} tileSize={`${snapshot.tileSize} × ${snapshot.tileSize} px`}
        sheetSize={layout === null ? "—" : `${layout.width} columns × ${layout.height} rows`}
        selection={selection !== null ? `${selection.x1 - selection.x0 + 1} × ${selection.y1 - selection.y0 + 1} tiles` : cell === null ? "Nothing selected" : cell.tile === null ? `Blank cell ${cell.x + 1}, ${cell.y + 1}` : `Tile ${cell.tile + 1} · column ${cell.x + 1}, row ${cell.y + 1}`}>
        {cell === null ? null : <canvas ref={preview} role="img" aria-label="Selected sheet artwork" />}
        <ArtworkRepeatPreview source={() => basePixels.current} version={snapshot.tiles} rect={previewRect}
          label={selection === null ? "Cursor cell" : "Selected sheet cells"} />
        <div class="tkr-tileset-sheet-actions">
          <CommandButton command="tilesetSheet.useOnBoard" />
          <CommandButton command="tilesetSheet.openTile" />
        </div>
        <details class="tkr-tile-more tkr-tileset-sheet-fields">
          <summary>Exact values</summary>
          <label>Sheet pixel column <input type="number" min="1" max={Math.max(1, sheetWidth)} value={String(cursor.x + 1)} disabled={layout === null} onInput={(event) => setCursor((current) => ({ ...current, x: Math.max(0, Math.min(sheetWidth - 1, Math.trunc(event.currentTarget.valueAsNumber) - 1 || 0)) }))} /></label>
          <label>Sheet pixel row <input type="number" min="1" max={Math.max(1, sheetHeight)} value={String(cursor.y + 1)} disabled={layout === null} onInput={(event) => setCursor((current) => ({ ...current, y: Math.max(0, Math.min(sheetHeight - 1, Math.trunc(event.currentTarget.valueAsNumber) - 1 || 0)) }))} /></label>
          <label>Cell move columns <input type="number" value={moveX} onInput={(event) => setMoveX(event.currentTarget.value)} disabled={!enabled || selection === null} /></label>
          <label>Cell move rows <input type="number" value={moveY} onInput={(event) => setMoveY(event.currentTarget.value)} disabled={!enabled || selection === null} /></label>
          <div class="tkr-tileset-sheet-actions">
            <CommandButton command="tilesetSheet.moveCells" />
            <CommandButton command="tilesetSheet.copyCells" />
          </div>
        </details>
        {browser === undefined ? null : <section class="tkr-tileset-sheet-fields" aria-label="Sheet layout file">
          <h3>Layout</h3>
          <label class="tkr-tileset-sheet-layout-choice">Sheet layout
            <select value={source?.path ?? ""} onChange={(event) => chooseSource(event.currentTarget.value)}>
              <option value="">All tiles, in order</option>
              {sources.map((candidate) => <option key={candidate.path} value={candidate.path}>{candidate.reference}</option>)}
            </select>
          </label>
          {source === null ? <p>Choose a saved layout to draw across tiles the way they sit together on a board.</p> : <>
        <label>Brush file name <input type="text" value={brushFileName} onInput={(event) => setBrushFileName(event.currentTarget.value)} disabled={browser?.saveSheetBrush === undefined || savingBrush || selection === null} /></label>
        <CommandButton command="tilesetSheet.saveBrush" />
        <details class="tkr-tile-more tkr-tileset-sheet-fields">
          <summary>Grow layout</summary>
          <label>Sheet columns <input type="number" min={layout?.width ?? 1} value={growWidth} onInput={(event) => setGrowWidth(event.currentTarget.value)} disabled={browser?.growSheet === undefined || growing || layout === null} /></label>
          <label>Sheet rows <input type="number" min={layout?.height ?? 1} value={growHeight} onInput={(event) => setGrowHeight(event.currentTarget.value)} disabled={browser?.growSheet === undefined || growing || layout === null} /></label>
          <CommandButton command="tilesetSheet.grow" />
          <p>Growth saves both files and starts fresh Undo history for them. Project History can restore the old layout without removing allocated tile slots.</p>
        </details>
          </>}
        </section>}
      </TilesetInspector>
  </CommandScope>;
}
