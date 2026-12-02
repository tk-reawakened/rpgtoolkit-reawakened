import { defineCommands, stampFromBitmap, tilesetArtFill, tilesetArtGesturePixels, tilesetArtReplace, tilesetArtSample, tilesetSheetCellAt, tilesetSheetLayout, tilesetSheetMovePixels, tilesetSheetTransformPixels, type PixelRgba, type TilesetArtSnapshot, type TilesetArtTool, type TilesetArtTransform, type TilesetSheetLayout, type TilesetSheetPixelChange, type TilesetSheetSelection } from "@tk-reawakened/editor-model";
import { useContext, useEffect, useLayoutEffect, useRef, useState } from "preact/hooks";
import { CommandButton, CommandScope, useEditorCommands } from "./command-scope.tsx";
import { AssetRefreshContext } from "./asset-refresh.ts";
import type { BrowserSelection } from "./brush.ts";
import { TilesetBrowser, type TilesetBrowserContext } from "./tileset-browser.tsx";

interface SheetGesture {
  readonly pointerId: number;
  readonly start: readonly [number, number];
  last: readonly [number, number];
  readonly changes: Map<string, TilesetSheetPixelChange>;
}

interface SelectionGesture {
  readonly pointerId: number;
  readonly start: readonly [number, number];
}

interface SheetCommandContext {
  readonly selectedTile: number | null;
  readonly editable: boolean;
  readonly canGrow: boolean;
  readonly canSaveBrush: boolean;
  readonly selectCells: () => void;
  readonly move: (copy: boolean) => void;
  readonly transform: (transform: Extract<TilesetArtTransform, "mirror-horizontal" | "flip-vertical">) => void;
  readonly grow: () => void;
  readonly saveBrush: () => void;
  readonly openTile: () => void;
}

const SHEET_COMMANDS = defineCommands<SheetCommandContext>([
  { id: "tilesetSheet.selectCells", label: "Select cells", description: "Select an inclusive rectangle of sheet cells for an explicit move or copy.", category: "Edit",
    enabled: (context) => context.editable || "The tileset cannot be edited now", run: (context) => context.selectCells() },
  { id: "tilesetSheet.moveCells", label: "Move selected cells", description: "Move selected tile pixels to existing sheet cells as one undoable artwork edit.", category: "Edit",
    enabled: (context) => context.editable || "The tileset cannot be edited now", run: (context) => context.move(false) },
  { id: "tilesetSheet.copyCells", label: "Copy selected cells", description: "Copy selected tile pixels to existing sheet cells as one undoable artwork edit.", category: "Edit",
    enabled: (context) => context.editable || "The tileset cannot be edited now", run: (context) => context.move(true) },
  { id: "tilesetSheet.mirrorCells", label: "Mirror selected cells", description: "Mirror selected sheet cells and their local pixels as one undoable artwork edit.", category: "Edit",
    enabled: (context) => context.editable || "The tileset cannot be edited now", run: (context) => context.transform("mirror-horizontal") },
  { id: "tilesetSheet.flipCells", label: "Flip selected cells", description: "Flip selected sheet cells and their local pixels as one undoable artwork edit.", category: "Edit",
    enabled: (context) => context.editable || "The tileset cannot be edited now", run: (context) => context.transform("flip-vertical") },
  { id: "tilesetSheet.grow", label: "Grow sheet", description: "Append transparent legacy tile slots, then publish the selected bitmap's larger cell layout.", category: "Edit",
    enabled: (context) => context.canGrow || "Choose a saved tile bitmap in a writable tileset", run: (context) => context.grow() },
  { id: "tilesetSheet.saveBrush", label: "Save selection as brush", description: "Persist the selected sheet cells as a new legacy bitmap brush.", category: "File",
    enabled: (context) => context.canSaveBrush || "Select sheet cells, name the brush, and choose a writable bitmap", run: (context) => context.saveBrush() },
  { id: "tilesetSheet.openTile", label: "Open selected tile", description: "Return to the single-tile artwork surface at the selected sheet cell's tile.", category: "Go",
    enabled: (context) => context.selectedTile === null ? "Select a nonblank sheet cell first" : true, run: (context) => context.openTile() },
]);

export interface TilesetSheetViewProps {
  readonly snapshot: TilesetArtSnapshot;
  readonly tilesetPath: string;
  readonly browser?: TilesetBrowserContext;
  readonly tool: TilesetArtTool;
  readonly rgba: PixelRgba;
  readonly enabled: boolean;
  readonly onPaint: (changes: readonly TilesetSheetPixelChange[]) => void;
  readonly onSample: (rgba: PixelRgba) => void;
  readonly onOpenTile: (tile: number) => void;
}

function isShape(tool: TilesetArtTool): boolean {
  return tool === "line" || tool === "rectangle" || tool === "rectangle-filled" || tool === "ellipse" || tool === "ellipse-filled";
}

function pointAt(canvas: HTMLCanvasElement, event: PointerEvent): readonly [number, number] | null {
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

/** Legacy `.tbm` sheet artwork surface. It changes only existing `.tst` slots; bitmap layout and board references remain authoritative. */
export function TilesetSheetView({ snapshot, tilesetPath, browser, tool, rgba, enabled, onPaint, onSample, onOpenTile }: TilesetSheetViewProps) {
  const assetRevision = useContext(AssetRefreshContext);
  const [source, setSource] = useState<BrowserSelection | null>(browser?.session.getSnapshot().selection ?? null);
  const [layout, setLayout] = useState<TilesetSheetLayout | null>(null);
  const [message, setMessage] = useState("Choose a saved tile bitmap as this sheet's brush.");
  const [cursor, setCursor] = useState({ x: 0, y: 0 });
  const [selection, setSelection] = useState<TilesetSheetSelection | null>(null);
  const [selectionMode, setSelectionMode] = useState(false);
  const [moveX, setMoveX] = useState("1");
  const [moveY, setMoveY] = useState("0");
  const [growWidth, setGrowWidth] = useState("");
  const [growHeight, setGrowHeight] = useState("");
  const [growing, setGrowing] = useState(false);
  const [brushFileName, setBrushFileName] = useState("");
  const [savingBrush, setSavingBrush] = useState(false);
  const [version, setVersion] = useState(0);
  const sourceRef = useRef(source);
  const canvas = useRef<HTMLCanvasElement>(null);
  const preview = useRef<HTMLCanvasElement>(null);
  const gesture = useRef<SheetGesture | null>(null);
  const selecting = useRef<SelectionGesture | null>(null);

  useEffect(() => browser?.session.subscribe(() => {
    const next = browser.session.getSnapshot().selection;
    sourceRef.current = next;
    setSource(next);
  }) ?? undefined, [browser]);
  useEffect(() => { sourceRef.current = source; }, [source]);
  useEffect(() => {
    gesture.current = null;
    selecting.current = null;
    let current = true;
    if (browser === undefined || source?.kind !== "bitmaps") {
      setLayout(null);
      setSelection(null);
      setMessage(browser === undefined ? "This host does not provide the project tile browser." : "Choose a tile bitmap to edit as a sheet.");
      return () => { current = false; };
    }
    const sourceKey = `${source.path}\u0000${source.reference}`;
    void browser.fs.read(source.path).then((bytes) => {
      if (!current || sourceKey !== `${source.path}\u0000${source.reference}`) return;
      if (!bytes.ok) {
        setLayout(null);
        setMessage(`Cannot read ${source.path}: ${bytes.error.message}`);
        return;
      }
      const stamp = stampFromBitmap(bytes.value, source.path, source.label);
      if (!stamp.ok) {
        setLayout(null);
        setMessage(stamp.error.message);
        return;
      }
      const resolved = tilesetSheetLayout({
        width: stamp.value.width,
        height: stamp.value.height,
        cells: stamp.value.cells.map((tile, index) => ({ tile, r: stamp.value.tints[index]?.r ?? 0, g: stamp.value.tints[index]?.g ?? 0, b: stamp.value.tints[index]?.b ?? 0 })),
      }, tilesetPath, snapshot.tiles.length);
      if (!resolved.ok) {
        setLayout(null);
        setMessage(resolved.message);
        return;
      }
      setLayout(resolved.value);
      setSelection((previous) => previous !== null && previous.x1 < resolved.value.width && previous.y1 < resolved.value.height ? previous : null);
      setGrowWidth((previous) => Number.isInteger(Number(previous)) && Number(previous) >= resolved.value.width ? previous : String(resolved.value.width));
      setGrowHeight((previous) => Number.isInteger(Number(previous)) && Number(previous) >= resolved.value.height ? previous : String(resolved.value.height));
      setMessage(`${source.label}: ${resolved.value.width} × ${resolved.value.height} reusable cells. Its bitmap tint remains a board-brush concern.`);
      setCursor((previous) => ({
        x: Math.min(previous.x, resolved.value.width * snapshot.tileSize - 1),
        y: Math.min(previous.y, resolved.value.height * snapshot.tileSize - 1),
      }));
    });
    return () => { current = false; };
  }, [assetRevision, browser, source, snapshot.revision, snapshot.tileSize, snapshot.tiles.length, tilesetPath]);

  const stage = (target: readonly [number, number], reset: boolean): void => {
    const active = gesture.current;
    if (active === null || layout === null) return;
    const width = layout.width * snapshot.tileSize;
    const height = layout.height * snapshot.tileSize;
    const points = isShape(tool)
      ? tilesetArtGesturePixels(tool, active.start, target, width, height)
      : tilesetArtGesturePixels("line", active.last, target, width, height);
    if (reset) active.changes.clear();
    for (const [x, y] of points) {
      const tile = tilesetSheetCellAt(layout, Math.floor(x / snapshot.tileSize), Math.floor(y / snapshot.tileSize));
      if (tile === null) continue;
      const localX = x % snapshot.tileSize;
      const localY = y % snapshot.tileSize;
      active.changes.set(`${tile}:${localX}:${localY}`, { tile, x: localX, y: localY, rgba });
    }
    active.last = target;
    setCursor({ x: target[0], y: target[1] });
    setVersion((current) => current + 1);
  };

  useLayoutEffect(() => {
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
    for (const change of gesture.current?.changes.values() ?? []) {
      for (const cell of layout.cells) {
        if (cell.tile !== change.tile) continue;
        const to = ((cell.y * snapshot.tileSize + change.y) * width + cell.x * snapshot.tileSize + change.x) * 4;
        image.data[to] = change.rgba[0];
        image.data[to + 1] = change.rgba[1];
        image.data[to + 2] = change.rgba[2];
        image.data[to + 3] = change.rgba[3];
      }
    }
    context.putImageData(image, 0, 0);
  }, [layout, snapshot.tileSize, snapshot.tiles, version]);

  const sheetWidth = layout === null ? 0 : layout.width * snapshot.tileSize;
  const sheetHeight = layout === null ? 0 : layout.height * snapshot.tileSize;
  const cell = layout === null ? null : layout.cells[Math.floor(cursor.y / snapshot.tileSize) * layout.width + Math.floor(cursor.x / snapshot.tileSize)] ?? null;
  const selectedTile = cell?.tile ?? null;
  useLayoutEffect(() => {
    const target = preview.current;
    if (target === null || selectedTile === null || typeof ImageData === "undefined") return;
    const tile = snapshot.tiles[selectedTile];
    if (tile === undefined) return;
    target.width = tile.width;
    target.height = tile.height;
    const context = target.getContext("2d");
    if (context !== null) context.putImageData(new ImageData(new Uint8ClampedArray(tile.pixels), tile.width, tile.height), 0, 0);
  }, [selectedTile, snapshot.tiles]);

  const applyMove = (copy: boolean): void => {
    if (!enabled || layout === null || selection === null) return;
    const result = tilesetSheetMovePixels(layout, snapshot.tiles, selection, Number(moveX), Number(moveY), copy);
    if (!result.ok) {
      setMessage(result.message);
      return;
    }
    if (result.changes.length > 0) onPaint(result.changes);
  };

  const transformSelection = (transform: Extract<TilesetArtTransform, "mirror-horizontal" | "flip-vertical">): void => {
    if (!enabled || layout === null || selection === null) return;
    const result = tilesetSheetTransformPixels(layout, snapshot.tiles, selection, transform);
    if (!result.ok) {
      setMessage(result.message);
      return;
    }
    if (result.changes.length > 0) onPaint(result.changes);
  };

  const grow = (): void => {
    if (browser?.growSheet === undefined || source?.kind !== "bitmaps" || layout === null || growing) return;
    const width = Number(growWidth);
    const height = Number(growHeight);
    if (!Number.isInteger(width) || !Number.isInteger(height) || width < layout.width || height < layout.height) {
      setMessage(`Sheet columns and rows must be whole numbers no smaller than ${layout.width} × ${layout.height}.`);
      return;
    }
    const sourceKey = `${source.path}\u0000${source.reference}`;
    setGrowing(true);
    void browser.growSheet(source.path, width, height).then((result) => {
      const current = sourceRef.current;
      if (current?.kind !== "bitmaps" || `${current.path}\u0000${current.reference}` !== sourceKey) return;
      if (!result.ok) {
        setMessage(`Could not grow ${source.label}: ${result.error.message}`);
        return;
      }
      const notWritten = result.value.files.filter((file) => file.status !== "written");
      setMessage(notWritten.length === 0
        ? `Grew ${source.label} to ${width} × ${height}; both legacy files were written.`
        : `Growth checkpoint completed, but these files were not written: ${notWritten.map((file) => `${file.path} (${file.status}${file.message === null ? "" : `: ${file.message}`})`).join("; ")}.`);
    }).catch((error: unknown) => {
      const current = sourceRef.current;
      if (current?.kind === "bitmaps" && `${current.path}\u0000${current.reference}` === sourceKey) {
        setMessage(`Could not grow ${source.label}: ${error instanceof Error ? error.message : String(error)}`);
      }
    }).finally(() => {
      const current = sourceRef.current;
      if (current?.kind === "bitmaps" && `${current.path}\u0000${current.reference}` === sourceKey) setGrowing(false);
    });
  };

  const saveBrush = (): void => {
    if (browser?.saveSheetBrush === undefined || source?.kind !== "bitmaps" || layout === null || selection === null || savingBrush) return;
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
    const sourceKey = `${source.path}\u0000${source.reference}`;
    setSavingBrush(true);
    void browser.saveSheetBrush(source.path, fileName, selection, references).then((result) => {
      const current = sourceRef.current;
      if (current?.kind !== "bitmaps" || `${current.path}\u0000${current.reference}` !== sourceKey) return;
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
      const current = sourceRef.current;
      if (current?.kind === "bitmaps" && `${current.path}\u0000${current.reference}` === sourceKey) {
        setMessage(`Could not save brush ${fileName}: ${error instanceof Error ? error.message : String(error)}`);
      }
    }).finally(() => setSavingBrush(false));
  };
  const paintAt = (point: readonly [number, number]): void => {
    if (layout === null || selectedTile === null) return;
    const localX = point[0] % snapshot.tileSize;
    const localY = point[1] % snapshot.tileSize;
    const current = snapshot.tiles[selectedTile];
    if (current === undefined) return;
    if (tool === "dropper") {
      const sample = tilesetArtSample(current, localX, localY);
      if (sample !== null) onSample(sample);
      return;
    }
    if (tool === "fill") {
      onPaint(tilesetArtFill(current, localX, localY, rgba).map((change) => ({ ...change, tile: selectedTile })));
      return;
    }
    if (tool === "replace") {
      const targets = selection === null ? [selectedTile] : [...new Set(layout.cells
        .filter((candidate) => candidate.x >= selection.x0 && candidate.x <= selection.x1 && candidate.y >= selection.y0 && candidate.y <= selection.y1)
        .flatMap((candidate) => candidate.tile === null ? [] : [candidate.tile]))];
      onPaint(targets.flatMap((tile) => {
        const target = snapshot.tiles[tile];
        return target === undefined ? [] : tilesetArtReplace(target, localX, localY, rgba).map((change) => ({ ...change, tile }));
      }));
    }
  };
  const commands = useEditorCommands(SHEET_COMMANDS, {
    selectedTile,
    editable: enabled && layout !== null,
    canGrow: enabled && !growing && layout !== null && source?.kind === "bitmaps" && browser?.growSheet !== undefined,
    canSaveBrush: enabled && !savingBrush && layout !== null && selection !== null && source?.kind === "bitmaps" && browser?.saveSheetBrush !== undefined && brushFileName.trim() !== "",
    selectCells: () => setSelectionMode(true),
    move: applyMove,
    transform: transformSelection,
    grow,
    saveBrush,
    openTile: () => { if (selectedTile !== null) onOpenTile(selectedTile); },
  });

  return <CommandScope as="section" commands={commands} class="tkr-tileset-sheet" aria-label="Tileset sheet">
    {browser === undefined ? null : <TilesetBrowser context={browser} sourceLabel="Sheet layout" brushActionLabel="Use on board" />}
    <p role="status">{message}</p>
    <div class="tkr-tileset-sheet-actions">
      <CommandButton command="tilesetSheet.selectCells" aria-pressed={selectionMode} />
      <CommandButton command="tilesetSheet.moveCells" />
      <CommandButton command="tilesetSheet.copyCells" />
      <CommandButton command="tilesetSheet.mirrorCells" />
      <CommandButton command="tilesetSheet.flipCells" />
      <CommandButton command="tilesetSheet.grow" />
      <CommandButton command="tilesetSheet.saveBrush" />
      <CommandButton command="tilesetSheet.openTile" />
    </div>
    <label>Cell move columns <input type="number" value={moveX} onInput={(event) => setMoveX(event.currentTarget.value)} disabled={!enabled || selection === null} /></label>
    <label>Cell move rows <input type="number" value={moveY} onInput={(event) => setMoveY(event.currentTarget.value)} disabled={!enabled || selection === null} /></label>
    <label>Sheet columns <input type="number" min={layout?.width ?? 1} value={growWidth} onInput={(event) => setGrowWidth(event.currentTarget.value)} disabled={browser?.growSheet === undefined || growing || layout === null} /></label>
    <label>Sheet rows <input type="number" min={layout?.height ?? 1} value={growHeight} onInput={(event) => setGrowHeight(event.currentTarget.value)} disabled={browser?.growSheet === undefined || growing || layout === null} /></label>
    <label>Brush file name <input type="text" value={brushFileName} onInput={(event) => setBrushFileName(event.currentTarget.value)} disabled={browser?.saveSheetBrush === undefined || savingBrush || selection === null} /></label>
    <label>Sheet pixel column <input type="number" min="1" max={Math.max(1, sheetWidth)} value={String(cursor.x + 1)} disabled={layout === null} onInput={(event) => setCursor((current) => ({ ...current, x: Math.max(0, Math.min(sheetWidth - 1, Number(event.currentTarget.value) - 1 || 0)) }))} /></label>
    <label>Sheet pixel row <input type="number" min="1" max={Math.max(1, sheetHeight)} value={String(cursor.y + 1)} disabled={layout === null} onInput={(event) => setCursor((current) => ({ ...current, y: Math.max(0, Math.min(sheetHeight - 1, Number(event.currentTarget.value) - 1 || 0)) }))} /></label>
    <div class="tkr-tileset-sheet-layout">
      {layout === null ? null : <div class="tkr-tileset-sheet-stage">
        <canvas ref={canvas} class="tkr-tileset-sheet-canvas" role="img" aria-label="Sheet pixel canvas" tabIndex={0}
          onPointerDown={(event) => {
            if (!enabled) return;
            const point = pointAt(event.currentTarget, event);
            if (point === null) return;
            const startCell = cellSelection(layout, point[0], point[1], snapshot.tileSize);
            if (startCell === null) return;
            event.currentTarget.setPointerCapture(event.pointerId);
            setCursor({ x: point[0], y: point[1] });
            if (selectionMode) {
              selecting.current = { pointerId: event.pointerId, start: point };
              setSelection(startCell);
              return;
            }
            if (tool === "dropper" || tool === "fill" || tool === "replace") {
              paintAt(point);
              return;
            }
            gesture.current = { pointerId: event.pointerId, start: point, last: point, changes: new Map() };
            stage(point, true);
          }}
          onPointerMove={(event) => {
            const selectingGesture = selecting.current;
            if (selectingGesture?.pointerId === event.pointerId) {
              const point = pointAt(event.currentTarget, event);
              if (point !== null) setSelection(rectangle(selectingGesture.start, point, snapshot.tileSize));
              return;
            }
            if (gesture.current?.pointerId !== event.pointerId) return;
            const point = pointAt(event.currentTarget, event);
            if (point !== null) stage(point, isShape(tool));
          }}
          onPointerUp={(event) => {
            const selectionGesture = selecting.current;
            if (selectionGesture?.pointerId === event.pointerId) {
              const point = pointAt(event.currentTarget, event);
              if (point !== null) setSelection(rectangle(selectionGesture.start, point, snapshot.tileSize));
              selecting.current = null;
              setSelectionMode(false);
            } else {
              const active = gesture.current;
              if (active === null || active.pointerId !== event.pointerId) return;
              const point = pointAt(event.currentTarget, event);
              if (point !== null) stage(point, isShape(tool));
              gesture.current = null;
              setVersion((current) => current + 1);
              if (active.changes.size > 0) onPaint([...active.changes.values()]);
            }
            if (event.currentTarget.hasPointerCapture(event.pointerId)) event.currentTarget.releasePointerCapture(event.pointerId);
          }}
          onPointerCancel={() => { gesture.current = null; selecting.current = null; setVersion((current) => current + 1); }}
          onKeyDown={(event) => {
            if (event.key === "Escape") {
              gesture.current = null;
              selecting.current = null;
              setSelectionMode(false);
              setVersion((current) => current + 1);
              return;
            }
            if (layout === null || event.ctrlKey || event.metaKey || event.altKey || event.shiftKey) return;
            const next = event.key === "ArrowLeft" ? { x: Math.max(0, cursor.x - 1), y: cursor.y }
              : event.key === "ArrowRight" ? { x: Math.min(sheetWidth - 1, cursor.x + 1), y: cursor.y }
              : event.key === "ArrowUp" ? { x: cursor.x, y: Math.max(0, cursor.y - 1) }
              : event.key === "ArrowDown" ? { x: cursor.x, y: Math.min(sheetHeight - 1, cursor.y + 1) }
              : null;
            if (next !== null) { event.preventDefault(); setCursor(next); return; }
            if ((event.key === " " || event.key === "Enter") && !event.repeat) { event.preventDefault(); paintAt([cursor.x, cursor.y]); }
          }} />
        <svg class="tkr-tileset-sheet-overlay" aria-hidden="true" viewBox={`0 0 ${sheetWidth} ${sheetHeight}`}>
          {selection === null ? null : <rect class="tkr-tileset-sheet-selection" x={selection.x0 * snapshot.tileSize} y={selection.y0 * snapshot.tileSize}
            width={(selection.x1 - selection.x0 + 1) * snapshot.tileSize} height={(selection.y1 - selection.y0 + 1) * snapshot.tileSize} />}
          <rect class="tkr-tileset-sheet-cursor" x={cursor.x} y={cursor.y} width="1" height="1" />
        </svg>
      </div>}
      <aside class="tkr-tileset-sheet-inspector" aria-label="Sheet selection">
        <p>Selection: {cell === null ? "outside the sheet" : cell.tile === null ? `blank cell ${cell.x + 1}, ${cell.y + 1}` : `${cell.reference} at cell ${cell.x + 1}, ${cell.y + 1}`}</p>
        <canvas ref={preview} role="img" aria-label="Selected sheet tile preview" />
      </aside>
    </div>
    <p role="note">Select cells before moving or copying. Region transforms mirror or flip only; quarter-turns remain explicit single-Tile actions. Duplicate or overlapping `.tstN` slots refuse rather than silently choose an order. Arrow keys move one sheet pixel; Space or Enter uses the active tool; Escape cancels an active gesture.</p>
  </CommandScope>;
}
