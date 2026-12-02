import { defineCommands, extractTileGrab, type TileGrabCell, type TileGrabGrid, type TileGrabOptions, type TileGrabResult } from "@tk-reawakened/editor-model";
import type { DecodedTexture } from "@tk-reawakened/core";
import { useLayoutEffect, useMemo, useRef, useState } from "preact/hooks";
import type { JSX } from "preact";
import { CommandButton, CommandScope, useEditorCommands } from "./command-scope.tsx";

export interface TileGrabberPanelProps {
  readonly id: string;
  readonly image: DecodedTexture;
  readonly onReview: (result: TileGrabResult, grid: TileGrabGrid, options: TileGrabOptions) => void;
  readonly onCancel: () => void;
  readonly hidden?: boolean;
  readonly busy?: boolean;
}

interface CellPoint {
  readonly x: number;
  readonly y: number;
}

interface GrabberCommandContext {
  readonly canSelectAll: boolean;
  readonly canSelectNone: boolean;
  readonly canPickKey: boolean;
  readonly canReview: boolean;
  readonly selectAll: () => void;
  readonly selectNone: () => void;
  readonly pickKey: () => void;
  readonly review: () => void;
  readonly cancel: () => void;
}

const maxGrabBatchItems = 32_767;

const pointKey = (x: number, y: number): string => `${x},${y}`;

function drawDiamond(context: CanvasRenderingContext2D, x: number, y: number, width: number, height: number): void {
  context.beginPath();
  context.moveTo(x + width / 2, y);
  context.lineTo(x + width, y + height / 2);
  context.lineTo(x + width / 2, y + height);
  context.lineTo(x, y + height / 2);
  context.closePath();
}

const GRABBER_COMMANDS = defineCommands<GrabberCommandContext>([
  { id: "tileGrabber.selectAll", label: "Select all", description: "Select every source cell in the current extraction grid.", category: "Edit",
    enabled: (context) => context.canSelectAll || "Select a smaller region; each destination holds at most 32,767 tiles", run: (context) => context.selectAll() },
  { id: "tileGrabber.selectNone", label: "Select none", description: "Clear the current source-cell selection.", category: "Edit",
    enabled: (context) => context.canSelectNone || "The current grid has no cells to select", run: (context) => context.selectNone() },
  { id: "tileGrabber.pickKey", label: "Pick RGB key from image", description: "Choose an exact RGB transparency key by clicking a source pixel.", category: "Edit",
    enabled: (context) => context.canPickKey || "The source image is not ready", run: (context) => context.pickKey() },
  { id: "tileGrabber.review", label: "Review extraction", description: "Review the selected source cells before choosing a destination.", category: "Edit",
    enabled: (context) => context.canReview || "Extract at least one valid source cell first", run: (context) => context.review() },
  { id: "tileGrabber.cancel", label: "Cancel extraction", description: "Close Tile Grabber without writing a destination.", category: "Edit",
    run: (context) => context.cancel() },
]);

export function TileGrabberPanel({ id, image, onReview, onCancel, hidden = false, busy = false }: TileGrabberPanelProps) {
  const [mode, setMode] = useState<TileGrabOptions["mode"]>("standard");
  const [width, setWidth] = useState("32");
  const [height, setHeight] = useState("32");
  const [originX, setOriginX] = useState("0");
  const [originY, setOriginY] = useState("0");
  const [marginLeft, setMarginLeft] = useState("0");
  const [marginTop, setMarginTop] = useState("0");
  const [marginRight, setMarginRight] = useState("0");
  const [marginBottom, setMarginBottom] = useState("0");
  const [gapX, setGapX] = useState("0");
  const [gapY, setGapY] = useState("0");
  const [halfOffset, setHalfOffset] = useState(false);
  const [fit, setFit] = useState(false);
  const [partial, setPartial] = useState<TileGrabOptions["partial"]>("pad");
  const [skipBlank, setSkipBlank] = useState(false);
  const [keyMode, setKeyMode] = useState(false);
  const [keyColor, setKeyColor] = useState("#000102");
  const [pickingKey, setPickingKey] = useState(false);
  const [gridColor, setGridColor] = useState("#00ffff");
  const [selectionColor, setSelectionColor] = useState("#ffb400");
  const [selection, setSelection] = useState<Set<string> | null>(null);
  const [selectionNotice, setSelectionNotice] = useState<string | null>(null);
  const [active, setActive] = useState<CellPoint>({ x: 0, y: 0 });
  const canvas = useRef<HTMLCanvasElement>(null);
  const previewCanvas = useRef<HTMLCanvasElement>(null);
  const dragStart = useRef<CellPoint | null>(null);

  const grid: TileGrabGrid = {
    width: Number(width),
    height: Number(height),
    originX: Number(originX),
    originY: Number(originY),
    marginLeft: Number(marginLeft),
    marginTop: Number(marginTop),
    marginRight: Number(marginRight),
    marginBottom: Number(marginBottom),
    gapX: Number(gapX),
    gapY: Number(gapY),
    halfOffset,
  };
  const rgb = keyColor.match(/^#([\da-f]{2})([\da-f]{2})([\da-f]{2})$/i);
  const options: TileGrabOptions = {
    mode,
    fit,
    partial,
    skipBlank,
    transparency: keyMode && rgb
      ? { kind: "key", r: Number.parseInt(rgb[1]!, 16), g: Number.parseInt(rgb[2]!, 16), b: Number.parseInt(rgb[3]!, 16) }
      : { kind: "alpha" },
  };
  const result = useMemo(
    () => extractTileGrab(image, grid, options, selection ?? undefined),
    [image, width, height, originX, originY, marginLeft, marginTop, marginRight, marginBottom, gapX, gapY, halfOffset, mode, fit, partial, skipBlank, keyMode, keyColor, selection],
  );
  const cells = result.ok ? result.value.cells : [];
  const [previewNumber, setPreviewNumber] = useState("1");
  const parsedPreview = Number(previewNumber);
  const previewOrdinal = cells.length === 0 ? 0
    : Number.isSafeInteger(parsedPreview) ? Math.min(cells.length, Math.max(1, parsedPreview)) : 1;
  const previewCell: TileGrabCell | undefined = previewOrdinal === 0 ? undefined : cells[previewOrdinal - 1];
  const imageReady = Number.isSafeInteger(image.w) && image.w > 0 && Number.isSafeInteger(image.h) && image.h > 0
    && image.rgba.length === image.w * image.h * 4;
  const halfHeight = halfOffset && mode === "isometric" ? Math.floor(grid.height / 2) : 0;
  const startX = grid.originX + grid.marginLeft;
  const startY = grid.originY + grid.marginTop + halfHeight;
  const validPitch = imageReady && Number.isSafeInteger(grid.width) && grid.width > 0
    && Number.isSafeInteger(grid.height) && grid.height > 0
    && Number.isSafeInteger(grid.gapX) && grid.gapX >= 0
    && Number.isSafeInteger(grid.gapY) && grid.gapY >= 0
    && Number.isSafeInteger(grid.marginLeft) && grid.marginLeft >= 0
    && Number.isSafeInteger(grid.marginTop) && grid.marginTop >= 0
    && Number.isSafeInteger(grid.marginRight) && grid.marginRight >= 0
    && Number.isSafeInteger(grid.marginBottom) && grid.marginBottom >= 0
    && Number.isSafeInteger(grid.originX) && Number.isSafeInteger(grid.originY)
    && Number.isSafeInteger(grid.width + grid.gapX) && Number.isSafeInteger(grid.height + grid.gapY)
    && Number.isSafeInteger(startX) && Number.isSafeInteger(startY)
    && grid.originX >= -(grid.width + grid.marginLeft)
    && grid.originY >= -(grid.height + grid.marginTop + halfHeight);
  const gridColumns = validPitch
    ? Math.ceil(Math.max(0, image.w - grid.marginRight - startX) / (grid.width + grid.gapX))
    : 0;
  const gridRows = validPitch
    ? Math.ceil(Math.max(0, image.h - grid.marginBottom - startY) / (grid.height + grid.gapY))
    : 0;
  const measuredCellCount = gridColumns * gridRows;
  const candidateCount = Number.isSafeInteger(measuredCellCount) ? measuredCellCount : 0;
  const columns = candidateCount === measuredCellCount ? gridColumns : 0;
  const rows = candidateCount === measuredCellCount ? gridRows : 0;
  const activeCell = {
    x: Math.max(0, Math.min(columns - 1, active.x)),
    y: Math.max(0, Math.min(rows - 1, active.y)),
  };
  const activeSelected = selection === null || selection.has(pointKey(activeCell.x, activeCell.y));

  useLayoutEffect(() => {
    if (previewOrdinal > 0 && previewNumber !== String(previewOrdinal)) setPreviewNumber(String(previewOrdinal));
  }, [previewOrdinal, previewNumber]);
  useLayoutEffect(() => {
    const target = previewCanvas.current;
    const context = target?.getContext("2d");
    if (target === null || target === undefined || context === null || context === undefined || previewCell === undefined) return;
    target.width = previewCell.width;
    target.height = previewCell.height;
    const pixels = context.createImageData(previewCell.width, previewCell.height);
    pixels.data.set(previewCell.pixels);
    context.putImageData(pixels, 0, 0);
  }, [previewCell]);

  const paint = (selectionValue: Set<string> | null, cursor: CellPoint): void => {
    const target = canvas.current;
    const context = target?.getContext("2d");
    if (target === null || target === undefined || context === null || context === undefined) return;
    target.width = image.w;
    target.height = image.h;
    const source = context.createImageData(image.w, image.h);
    source.data.set(image.rgba);
    context.putImageData(source, 0, 0);
    const startX = grid.originX + grid.marginLeft;
    const startY = grid.originY + grid.marginTop + (halfOffset && mode === "isometric" ? Math.floor(grid.height / 2) : 0);
    context.lineWidth = 1;
    context.strokeStyle = gridColor;
    if (candidateCount > maxGrabBatchItems) {
      const endX = startX + columns * (grid.width + grid.gapX) - grid.gapX;
      const endY = startY + rows * (grid.height + grid.gapY) - grid.gapY;
      context.beginPath();
      for (let column = 0; column <= columns; column++) {
        const x = startX + column * (grid.width + grid.gapX);
        context.moveTo(x + 0.5, startY);
        context.lineTo(x + 0.5, endY);
      }
      for (let row = 0; row <= rows; row++) {
        const y = startY + row * (grid.height + grid.gapY);
        context.moveTo(startX, y + 0.5);
        context.lineTo(endX, y + 0.5);
      }
      context.stroke();
      if (selectionValue !== null) {
        context.fillStyle = `${selectionColor}38`;
        for (const key of selectionValue) {
          const comma = key.indexOf(",");
          const column = Number(key.slice(0, comma));
          const row = Number(key.slice(comma + 1));
          if (!Number.isInteger(column) || !Number.isInteger(row) || column < 0 || row < 0 || column >= columns || row >= rows) continue;
          const x = startX + column * (grid.width + grid.gapX);
          const y = startY + row * (grid.height + grid.gapY);
          if (mode === "isometric") {
            drawDiamond(context, x, y, grid.width, grid.height);
            context.fill();
          } else context.fillRect(x, y, grid.width, grid.height);
        }
      }
    } else {
      for (let row = 0; row < rows; row++) {
        for (let column = 0; column < columns; column++) {
          const x = startX + column * (grid.width + grid.gapX);
          const y = startY + row * (grid.height + grid.gapY);
          const selected = selectionValue === null || selectionValue.has(pointKey(column, row));
          if (mode === "isometric") {
            drawDiamond(context, x, y, grid.width, grid.height);
            if (selected) {
              context.fillStyle = `${selectionColor}38`;
              context.fill();
            }
            context.stroke();
          } else {
            if (selected) {
              context.fillStyle = `${selectionColor}38`;
              context.fillRect(x, y, grid.width, grid.height);
            }
            context.strokeRect(x + 0.5, y + 0.5, grid.width, grid.height);
          }
        }
      }
    }
    if (columns === 0 || rows === 0) return;
    context.strokeStyle = selectionColor;
    context.lineWidth = 2;
    const cursorX = startX + cursor.x * (grid.width + grid.gapX);
    const cursorY = startY + cursor.y * (grid.height + grid.gapY);
    if (mode === "isometric") {
      drawDiamond(context, cursorX, cursorY, grid.width, grid.height);
      context.stroke();
    } else {
      context.strokeRect(cursorX + 0.5, cursorY + 0.5, grid.width, grid.height);
    }
  };

  useLayoutEffect(() => paint(selection, activeCell), [
    image, grid.width, grid.height, grid.originX, grid.originY, grid.marginLeft, grid.marginTop,
    grid.gapX, grid.gapY, selection, activeCell.x, activeCell.y, rows, columns, mode, halfOffset, gridColor, selectionColor,
  ]);

  const sourcePoint = (event: MouseEvent): CellPoint | null => {
    const target = canvas.current;
    const bounds = target?.getBoundingClientRect();
    if (target === null || target === undefined || bounds === undefined || bounds.width <= 0 || bounds.height <= 0) return null;
    const computedStyle = getComputedStyle(target);
    const borderLeft = Number.parseFloat(computedStyle.borderLeftWidth);
    const borderRight = Number.parseFloat(computedStyle.borderRightWidth);
    const borderTop = Number.parseFloat(computedStyle.borderTopWidth);
    const borderBottom = Number.parseFloat(computedStyle.borderBottomWidth);
    const cssWidth = Number.parseFloat(computedStyle.width);
    const cssHeight = Number.parseFloat(computedStyle.height);
    const horizontalBorders = (Number.isFinite(borderLeft) ? borderLeft : 0) + (Number.isFinite(borderRight) ? borderRight : 0);
    const verticalBorders = (Number.isFinite(borderTop) ? borderTop : 0) + (Number.isFinite(borderBottom) ? borderBottom : 0);
    const borderBoxWidth = computedStyle.boxSizing === "border-box" ? cssWidth : cssWidth + horizontalBorders;
    const borderBoxHeight = computedStyle.boxSizing === "border-box" ? cssHeight : cssHeight + verticalBorders;
    const contentCssWidth = computedStyle.boxSizing === "border-box" ? cssWidth - horizontalBorders : cssWidth;
    const contentCssHeight = computedStyle.boxSizing === "border-box" ? cssHeight - verticalBorders : cssHeight;
    let contentLeft: number;
    let contentTop: number;
    let contentWidth: number;
    let contentHeight: number;
    if (Number.isFinite(borderBoxWidth) && borderBoxWidth > 0 && Number.isFinite(borderBoxHeight) && borderBoxHeight > 0
      && contentCssWidth > 0 && contentCssHeight > 0) {
      const scaleX = bounds.width / borderBoxWidth;
      const scaleY = bounds.height / borderBoxHeight;
      contentLeft = bounds.left + (Number.isFinite(borderLeft) ? borderLeft : 0) * scaleX;
      contentTop = bounds.top + (Number.isFinite(borderTop) ? borderTop : 0) * scaleY;
      contentWidth = contentCssWidth * scaleX;
      contentHeight = contentCssHeight * scaleY;
    } else {
      const scaleX = target.offsetWidth > 0 ? bounds.width / target.offsetWidth : 1;
      const scaleY = target.offsetHeight > 0 ? bounds.height / target.offsetHeight : 1;
      contentLeft = bounds.left + (target.offsetWidth > 0 ? target.clientLeft * scaleX : 0);
      contentTop = bounds.top + (target.offsetHeight > 0 ? target.clientTop * scaleY : 0);
      contentWidth = target.offsetWidth > 0 && target.clientWidth > 0 ? target.clientWidth * scaleX : bounds.width;
      contentHeight = target.offsetHeight > 0 && target.clientHeight > 0 ? target.clientHeight * scaleY : bounds.height;
    }
    if (contentWidth <= 0 || contentHeight <= 0) return null;
    const x = Math.floor((event.clientX - contentLeft) * image.w / contentWidth);
    const y = Math.floor((event.clientY - contentTop) * image.h / contentHeight);
    if (x < 0 || y < 0 || x >= image.w || y >= image.h) return null;
    return { x, y };
  };
  const cellAt = (event: MouseEvent): CellPoint | null => {
    const point = sourcePoint(event);
    if (point === null || columns === 0 || rows === 0) return null;
    const startX = grid.originX + grid.marginLeft;
    const startY = grid.originY + grid.marginTop + (halfOffset && mode === "isometric" ? Math.floor(grid.height / 2) : 0);
    return {
      x: Math.max(0, Math.min(columns - 1, Math.floor((point.x - startX) / (grid.width + grid.gapX)))),
      y: Math.max(0, Math.min(rows - 1, Math.floor((point.y - startY) / (grid.height + grid.gapY)))),
    };
  };
  const reanchor = (event: MouseEvent): void => {
    event.preventDefault();
    const point = sourcePoint(event);
    if (point === null) return;
    setOriginX(String(point.x - grid.marginLeft));
    setOriginY(String(point.y - grid.marginTop - (halfOffset && mode === "isometric" ? Math.floor(grid.height / 2) : 0)));
    setSelection(null);
    setActive({ x: 0, y: 0 });
  };
  const selectRect = (start: CellPoint, end: CellPoint): void => {
    const left = Math.min(start.x, end.x);
    const right = Math.max(start.x, end.x);
    const top = Math.min(start.y, end.y);
    const bottom = Math.max(start.y, end.y);
    const size = (right - left + 1) * (bottom - top + 1);
    if (size > maxGrabBatchItems) {
      setSelectionNotice(`Select no more than ${maxGrabBatchItems.toLocaleString("en-US")} source cells at a time.`);
      return;
    }
    const next = new Set<string>();
    for (let y = top; y <= bottom; y++) {
      for (let x = left; x <= right; x++) next.add(pointKey(x, y));
    }
    setSelection(next);
    setSelectionNotice(null);
    setActive(end);
  };
  const numberField = (label: string, value: string, set: (next: string) => void): JSX.Element => {
    const min = label === "Origin X" ? -(grid.width + grid.marginLeft)
      : label === "Origin Y" ? -(grid.height + grid.marginTop + (halfOffset && mode === "isometric" ? Math.floor(grid.height / 2) : 0))
        : 0;
    return <label>{label}<input type="number" min={min} step="1" value={value} onInput={(event) => set(event.currentTarget.value)} /></label>;
  };
  const commands = useEditorCommands(GRABBER_COMMANDS, {
    canSelectAll: validPitch && candidateCount > 0 && candidateCount <= maxGrabBatchItems,
    canSelectNone: validPitch && candidateCount > 0,
    canPickKey: imageReady,
    canReview: result.ok && cells.length > 0 && !busy,
    selectAll: () => { setSelection(null); setSelectionNotice(null); },
    selectNone: () => { setSelection(new Set()); setSelectionNotice(null); },
    pickKey: () => setPickingKey(true),
    review: () => {
      if (result.ok) onReview(result.value, grid, options);
    },
    cancel: onCancel,
  });

  return <CommandScope commands={commands} as="section" class="tkr-tile-grabber" aria-labelledby={`${id}-title`} hidden={hidden}
    onKeyDown={(event) => {
      if (event.key !== "Escape" || !pickingKey) return;
      event.preventDefault();
      event.stopPropagation();
      setPickingKey(false);
      return false;
    }}>
    <h3 id={`${id}-title`}>Tile Grabber — {image.w} × {image.h}</h3>
    <div class="tkr-tile-grabber-controls">
      <label>Mode<select value={mode} onChange={(event) => {
        const next = event.currentTarget.value as TileGrabOptions["mode"];
        setMode(next);
        setWidth(next === "isometric" ? "64" : next === "legacy16" ? "16" : "32");
        setHeight(next === "legacy16" ? "16" : "32");
        setFit(false);
      }}>
        <option value="standard">Standard 32×32</option>
        <option value="isometric">Isometric 64×32</option>
        <option value="legacy16">Legacy 16×16 (doubled in game)</option>
      </select></label>
      {numberField("Cell width", width, setWidth)}
      {numberField("Cell height", height, setHeight)}
      {numberField("Origin X", originX, setOriginX)}
      {numberField("Origin Y", originY, setOriginY)}
      {numberField("Left margin", marginLeft, setMarginLeft)}
      {numberField("Top margin", marginTop, setMarginTop)}
      {numberField("Right margin", marginRight, setMarginRight)}
      {numberField("Bottom margin", marginBottom, setMarginBottom)}
      {numberField("Horizontal gap", gapX, setGapX)}
      {numberField("Vertical gap", gapY, setGapY)}
      {mode === "isometric" ? <label><input type="checkbox" checked={halfOffset} onChange={(event) => setHalfOffset(event.currentTarget.checked)} />Vertical half-cell offset</label> : null}
      <label><input type="checkbox" checked={fit} onChange={(event) => setFit(event.currentTarget.checked)} />Opt in to nearest-neighbor fit for mismatched cells</label>
      <label>Partial cells<select value={partial} onChange={(event) => setPartial(event.currentTarget.value as TileGrabOptions["partial"])}>
        <option value="pad">Pad with transparency</option>
        <option value="skip">Skip partial cells</option>
      </select></label>
      <label><input type="checkbox" checked={keyMode} onChange={(event) => setKeyMode(event.currentTarget.checked)} />Use exact RGB transparency key</label>
      {keyMode ? <label>RGB key<input type="color" value={keyColor} onInput={(event) => setKeyColor(event.currentTarget.value)} /></label> : null}
      <CommandButton command="tileGrabber.pickKey" />
      <label>Grid color<input type="color" value={gridColor} onInput={(event) => setGridColor(event.currentTarget.value)} /></label>
      <label>Selection color<input type="color" value={selectionColor} onInput={(event) => setSelectionColor(event.currentTarget.value)} /></label>
      <label><input type="checkbox" checked={skipBlank} onChange={(event) => setSkipBlank(event.currentTarget.checked)} />Skip blank cells</label>
    </div>
    <p>Drag to select cells. Right-click to reanchor the grid at a source pixel. Arrow keys move the active cell; Space selects or clears the active cell. Use Select all or Select none for whole-image imports.</p>
    <CommandButton command="tileGrabber.selectAll" />
    <CommandButton command="tileGrabber.selectNone" />
    <canvas
      ref={canvas}
      role="grid"
      aria-label={`Source image extraction grid; active cell row ${activeCell.y + 1}, column ${activeCell.x + 1}, ${activeSelected ? "selected" : "not selected"}`}
      aria-describedby={`${id}-grid-status`}
      aria-rowcount={rows}
      aria-colcount={columns}
      tabIndex={0}
      onContextMenu={reanchor}
      onPointerDown={(event) => {
        if (event.button !== 0) return;
        if (pickingKey) {
          const point = sourcePoint(event);
          if (point !== null) {
            const offset = (point.y * image.w + point.x) * 4;
            const hex = [image.rgba[offset]!, image.rgba[offset + 1]!, image.rgba[offset + 2]!]
              .map((channel) => channel.toString(16).padStart(2, "0")).join("");
            setKeyColor(`#${hex}`);
            setKeyMode(true);
            setPickingKey(false);
          }
          return;
        }
        const point = cellAt(event);
        if (point === null) return;
        dragStart.current = point;
        event.currentTarget.setPointerCapture(event.pointerId);
        selectRect(point, point);
      }}
      onPointerMove={(event) => {
        if (dragStart.current === null) return;
        const point = cellAt(event);
        if (point !== null) selectRect(dragStart.current, point);
      }}
      onPointerUp={(event) => {
        if (event.currentTarget.hasPointerCapture(event.pointerId)) event.currentTarget.releasePointerCapture(event.pointerId);
        dragStart.current = null;
      }}
      onPointerCancel={() => { dragStart.current = null; }}
      onKeyDown={(event) => {
        if (pickingKey || columns === 0 || rows === 0) return;
        if (event.key === "ArrowLeft") setActive({ ...activeCell, x: Math.max(0, activeCell.x - 1) });
        else if (event.key === "ArrowRight") setActive({ ...activeCell, x: Math.min(columns - 1, activeCell.x + 1) });
        else if (event.key === "ArrowUp") setActive({ ...activeCell, y: Math.max(0, activeCell.y - 1) });
        else if (event.key === "ArrowDown") setActive({ ...activeCell, y: Math.min(rows - 1, activeCell.y + 1) });
        else if (event.key === " ") {
          const key = pointKey(activeCell.x, activeCell.y);
          if (selection === null && candidateCount > maxGrabBatchItems) {
            setSelectionNotice("Select none or drag a smaller region before toggling an individual cell in this large grid.");
            event.preventDefault();
            return;
          }
          const next = new Set(selection ?? Array.from({ length: candidateCount }, (_, index) => pointKey(index % columns, Math.floor(index / columns))));
          if (next.has(key)) next.delete(key);
          else if (next.size >= maxGrabBatchItems) {
            setSelectionNotice(`Select no more than ${maxGrabBatchItems.toLocaleString("en-US")} source cells at a time.`);
            event.preventDefault();
            return;
          } else next.add(key);
          setSelection(next);
          setSelectionNotice(null);
        } else return;
        event.preventDefault();
      }}
    />
    <p id={`${id}-grid-status`} role="status" aria-live="polite">
      {selectionNotice ?? (pickingKey ? "Click a source pixel to choose its exact RGB transparency key. Press Escape to cancel."
        : `Active source cell row ${activeCell.y + 1}, column ${activeCell.x + 1}; ${activeSelected ? "selected" : "not selected"}.`)}
    </p>
    {previewCell === undefined ? null : <div class="tkr-tile-grabber-preview">
      <label for={`${id}-preview-number`}>Preview extracted tile</label>
      <input id={`${id}-preview-number`} type="number" min="1" max={cells.length} step="1" value={previewNumber} disabled={cells.length === 0}
        aria-describedby={`${id}-preview-position`} onInput={(event) => {
          const value = event.currentTarget.valueAsNumber;
          if (Number.isSafeInteger(value)) setPreviewNumber(String(Math.min(cells.length, Math.max(1, value))));
        }} />
      <p id={`${id}-preview-position`} role="status">{`Tile ${previewOrdinal} of ${cells.length}; source cell ${previewCell.column + 1}, ${previewCell.row + 1}.`}</p>
      <canvas ref={previewCanvas} role="img" class="tkr-tile-grabber-preview-canvas"
        aria-label={`Extracted tile ${previewOrdinal} from source cell ${previewCell.column + 1}, ${previewCell.row + 1}`} />
    </div>}
    <p role="status">{result.ok ? `${cells.length} tile(s); ${result.value.skippedBlank} blank and ${result.value.skippedPartial} partial skipped.` : result.error.message}</p>
    <CommandButton command="tileGrabber.review" />
    <CommandButton command="tileGrabber.cancel" />
  </CommandScope>;
}
