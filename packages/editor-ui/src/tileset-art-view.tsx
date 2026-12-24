import { useSaveState } from "./save-state.ts";
import { ArtworkRepeatPreview } from "./artwork-repeat-preview.tsx";
import { TileGrabberPanel } from "./tile-grabber-panel.tsx";
import { TilesetArtBatchDestinationInspector } from "./tileset-art-batch-destination-inspector.tsx";
import { TILESET_ART_COMMANDS, convertTilesetArtToIso, createEditTracker, decodeTilesetImport, defineCommands, tilesetArtFill, tilesetArtGesturePixels, tilesetArtReplace, tilesetArtSample, type ApplyResult, type ArtworkEffectRaster, type ConflictChoice, type PendingEdits, type TileDestinationBatchItem, type TileDestinationService, type TileGrabGrid, type TileGrabOptions, type TileGrabResult, type TilesetArtCommand, type TilesetArtCommandContext, type TilesetArtScrollDirection, type TilesetArtSnapshot, type TilesetArtTool, type TilesetArtTransform, type TilesetSheetPixelChange } from "@tk-reawakened/editor-model";
import { DOS_PALETTE, isoSourceOffset, type DecodedTexture } from "@tk-reawakened/core";
import type { Capabilities, DocumentEdited, ImageExportService, OutsideFile, PlatformResult } from "@tk-reawakened/platform-services";
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "preact/hooks";
import { CommandButton, CommandScope, useEditorCommands } from "./command-scope.tsx";
import type { ViewDocument } from "./mount.ts";
import { TilesetArtEffectsPanel } from "./tileset-art-effects-panel.tsx";
import { TilesetArtDestinationInspector } from "./tileset-art-destination-inspector.tsx";
import { TilesetArtImportPanel } from "./tileset-art-import-panel.tsx";
import { documentFileName } from "./document-header.tsx";
import { TilesetOverview } from "./tileset-overview.tsx";
import { TilesetInspector } from "./tileset-inspector.tsx";
import { TilesetSheetView, tileBrush, tilesetReference } from "./tileset-sheet-view.tsx";
import type { TilesetBrowserContext } from "./tileset-browser.tsx";
import type { BoardArtworkVisitContext } from "./source-visit.ts";
import { useDocumentSnapshot } from "./use-document.ts";
import { reloadReason, saveReason } from "./document-status.tsx";

const CANVAS_SIZE = 512;
const DOS_COLOR_LABELS = Array.from({ length: 16 }, (_, index) => {
  const offset = index * 3;
  return `#${Array.from(DOS_PALETTE.slice(offset, offset + 3), (channel) => channel.toString(16).padStart(2, "0")).join("")}`;
});

export interface TilesetArtViewProps {
  readonly inspector?: HTMLElement;
  readonly doc: ViewDocument<TilesetArtSnapshot, TilesetArtCommand>;
  readonly capabilities: Capabilities;
  readonly pendingEdits: PendingEdits;
  readonly onEdited: (event: DocumentEdited) => void;
  readonly pickTileImage?: () => Promise<PlatformResult<OutsideFile | null>>;
  readonly tileDestination?: TileDestinationService;
  readonly browser?: TilesetBrowserContext;
  readonly isoExport?: ImageExportService;
  /** Navigation only: bind the one-based tile selector and read-only origin context; `null` retires it on disposal. */
  readonly onRevealReady?: (reveal: ((tile: number, context: BoardArtworkVisitContext | null) => void) | null) => void;
}

interface TilePreviewBase {
  readonly document: TilesetArtViewProps["doc"];
  readonly revision: number;
  readonly tile: number;
}
type TilePreview = TilePreviewBase & (
  | { readonly kind: "effects"; readonly tiles: TilesetArtSnapshot["tiles"] }
  | { readonly kind: "image"; readonly fileName: string; readonly image: DecodedTexture;
      readonly baseline: ArtworkEffectRaster | null; readonly size: 16 | 32; readonly appendSlot: number }
  | { readonly kind: "destination"; readonly raster: ArtworkEffectRaster }
  | { readonly kind: "grabber"; readonly image: DecodedTexture }
  | { readonly kind: "batch-destination"; readonly image: DecodedTexture; readonly items: readonly TileDestinationBatchItem[] }
);
type TilesetArtViewCommandContext = TilesetArtCommandContext & {
  readonly destinationAvailable: true | string;
  readonly openDestination: () => void;
  readonly openSurface: (surface: "sheet" | "tile") => void;
  readonly onSheet: boolean;
  readonly selectCells: () => void;
  readonly canUseOnBoard: true | string;
  readonly useOnBoard: () => void;
  readonly grabberAvailable: boolean;
  readonly openGrabber: () => void;
  readonly canSave: true | string;
  readonly canReviewConflict: boolean;
  readonly canKeepConflict: boolean;
  readonly canReloadConflict: true | string;
  readonly canCancelConflict: boolean;
  saveArtwork(): void;
  reviewConflict(): void;
  keepConflict(): void;
  reloadConflict(): void;
  cancelConflict(): void;
};

/** Why the tile cannot be copied to another tileset now, or `true`; the first thing in the way is named. */
export function tileDestinationReason(state: {
  readonly available: boolean; readonly readOnly: boolean; readonly hasTiles: boolean; readonly onTile: boolean; readonly selected: boolean;
  readonly previewing: boolean; readonly choosingImage: boolean; readonly conflict: boolean; readonly hasCanvas: boolean; readonly saving: boolean; readonly canPaint: boolean;
}): true | string {
  return !state.available ? "Saving unavailable here" : state.readOnly ? "Tileset not editable" : !state.hasTiles ? "No tiles yet" : !state.onTile ? "Open tile first" : !state.selected ? "Select tile first"
    : state.previewing ? "Finish preview first" : state.choosingImage ? "Choosing image" : state.conflict ? "Resolve conflict first"
    : !state.hasCanvas ? "Pixel canvas unavailable" : state.saving ? "Save in progress" : state.canPaint || "Edit in progress";
}

const TILESET_ART_VIEW_COMMANDS = defineCommands<TilesetArtViewCommandContext>([
  ...TILESET_ART_COMMANDS.definitions,
  { id: "tilesetSurface.openSheet", label: "Sheet", description: "See every tile of the set together, to select tiles and draw across them. Changes only the view.", category: "Go",
    run: (context) => context.openSurface("sheet") },
  { id: "tilesetSurface.openTile", label: "Tile", description: "Draw on one tile, enlarged. Opens the tile last selected in the sheet. Changes only the view.", category: "Go",
    run: (context) => context.openSurface("tile") },
  { id: "tilesetSheet.selectCells", icon: "select", label: "Select cells", description: "Drag over the sheet to select whole tiles, to move, copy, mirror or flip them. Drawing resumes when you choose a drawing tool. Selecting changes no pixels.", category: "Edit",
    enabled: (context) => context.onSheet || "Open the sheet first", run: (context) => context.selectCells() },
  { id: "tilesetArt.useOnBoard", label: "Use on board", description: "Make this tile the board brush. Nothing is painted until you draw on a board.", category: "Edit",
    enabled: (context) => context.canUseOnBoard, run: (context) => context.useOnBoard() },
  { id: "tilesetDestination.open", label: "Copy Tile to Tileset…", description: "Open the destination review inspector to copy the accepted tile raster into another project tileset.", category: "Edit",
    enabled: (context) => context.destinationAvailable, run: (context) => context.openDestination() },
  { id: "tilesetArt.save", label: "Save", description: "Write this tile artwork as it is now. Nothing is written when there is nothing new to save.", category: "File",
    enabled: (context) => context.canSave, run: (context) => context.saveArtwork() },
  { id: "tilesetArt.reviewConflict", label: "Review conflict", description: "Show the choices for an artwork file that changed on disk while it had unsaved edits.", category: "File",
    enabled: (context) => context.canReviewConflict || "There is no dismissed conflict to review.", run: (context) => context.reviewConflict() },
  { id: "tilesetArt.keepConflict", label: "Keep my version", description: "Answer the disk conflict with the artwork in this editor. The version on disk is not read.", category: "File",
    enabled: (context) => context.canKeepConflict || "This conflict cannot be answered now.", run: (context) => context.keepConflict() },
  { id: "tilesetArt.reloadConflict", label: "Use the version on disk", description: "Replace the artwork in this editor with the file's version on disk.", category: "File",
    enabled: (context) => context.canReloadConflict, run: (context) => context.reloadConflict() },
  { id: "tilesetArt.cancelConflict", label: "Cancel", description: "Hide the conflict choices. Both versions stay as they are.", category: "File",
    enabled: (context) => context.canCancelConflict || "The conflict is already being answered.", run: (context) => context.cancelConflict() },
  { id: "tilesetGrabber.open", label: "Open Tile Grabber", description: "Extract a grid of tiles from an image and review their destination.", category: "Edit",
    enabled: (context) => context.grabberAvailable || "Connect image picking and tile destination saving", run: (context) => context.openGrabber() },
]);

interface Pixel {
  readonly x: number;
  readonly y: number;
  readonly rgba: readonly [number, number, number, number];
}

interface Gesture {
  readonly pointerId: number;
  readonly tile: number;
  readonly baseTiles: TilesetArtSnapshot["tiles"];
  readonly tool: TilesetArtTool;
  readonly rgba: readonly [number, number, number, number];
  readonly changes: Set<number>;
  moved: boolean;
  readonly startX: number;
  readonly startY: number;
  lastX: number;
  lastY: number;
  lastClientX: number;
  lastClientY: number;
}

interface RenderCache {
  readonly target: HTMLCanvasElement;
  readonly targetContext: CanvasRenderingContext2D;
  readonly source: HTMLCanvasElement;
  readonly sourceContext: CanvasRenderingContext2D;
  readonly imageData: ImageData;
  renderedTiles: TilesetArtSnapshot["tiles"] | null;
  renderedTile: number;
  renderedPreviewVersion: number;
  renderedPreviewAllowed: boolean;
}
interface PendingFocus {
  readonly target: HTMLElement;
  cancelled: boolean;
  readonly onFocusIn: (event: FocusEvent) => void;
  readonly onPointerDown: (event: PointerEvent) => void;
}

function releasePendingFocus(pending: PendingFocus): void {
  document.removeEventListener("focusin", pending.onFocusIn, true);
  document.removeEventListener("pointerdown", pending.onPointerDown, true);
}

function brushRgba(color: string, transparent: boolean): readonly [number, number, number, number] {
  return [
    Number.parseInt(color.slice(1, 3), 16),
    Number.parseInt(color.slice(3, 5), 16),
    Number.parseInt(color.slice(5, 7), 16),
    transparent ? 0 : 255,
  ];
}

const ERASE_RGBA = [0, 0, 0, 0] as const;

function paintRgba(tool: TilesetArtTool, color: string, transparent: boolean): readonly [number, number, number, number] {
  return tool === "eraser" ? ERASE_RGBA : brushRgba(color, transparent);
}
function isShapeTool(tool: TilesetArtTool): boolean {
  return tool === "line" || tool === "rectangle" || tool === "rectangle-filled" || tool === "ellipse" || tool === "ellipse-filled";
}

let viewsMade = 0;

function pixelKey(x: number, y: number, width: number): number {
  return y * width + x;
}

function interpolate(x0: number, y0: number, x1: number, y1: number, visit: (x: number, y: number) => void): void {
  let x = x0;
  let y = y0;
  const dx = Math.abs(x1 - x0);
  const sx = x0 < x1 ? 1 : -1;
  const dy = -Math.abs(y1 - y0);
  const sy = y0 < y1 ? 1 : -1;
  let error = dx + dy;
  while (true) {
    visit(x, y);
    if (x === x1 && y === y1) return;
    const twice = error * 2;
    if (twice >= dy) {
      error += dy;
      x += sx;
    }
    if (twice <= dx) {
      error += dx;
      y += sy;
    }
  }
}


/** Render equality used to retain view objects across cloned snapshots; delayed edit guards use the model revision. */
function sameTiles(left: TilesetArtSnapshot["tiles"], right: TilesetArtSnapshot["tiles"]): boolean {
  if (left === right) return true;
  if (left.length !== right.length) return false;
  for (let index = 0; index < left.length; index += 1) {
    const before = left[index]!;
    const after = right[index]!;
    if (before === after) continue;
    if (before.width !== after.width || before.height !== after.height || before.pixels.length !== after.pixels.length) return false;
    for (let pixel = 0; pixel < before.pixels.length; pixel += 1) {
      if (before.pixels[pixel] !== after.pixels[pixel]) return false;
    }
  }
  return true;
}

/** A tileset pixel editor whose only editable authority is the host's tileset document. */
export function TilesetArtView({ doc, capabilities, pendingEdits, onEdited, onRevealReady, pickTileImage, tileDestination, isoExport, browser, inspector }: TilesetArtViewProps) {
  const saveState = useSaveState();
  const snapshot = useDocumentSnapshot(doc);
  const [ids] = useState(() => {
    viewsMade += 1;
    return `tkr-tileset-art-${viewsMade}`;
  });
  const [tile, setTile] = useState(0);
  const [visitContext, setVisitContext] = useState<BoardArtworkVisitContext | null>(null);
  const [surface, setSurface] = useState<"sheet" | "tile">(inspector === undefined ? "tile" : "sheet");
  // The sheet opens ready to pick tiles; choosing a drawing tool draws on it instead.
  const [selectingCells, setSelectingCells] = useState(true);
  const [cursor, setCursor] = useState({ x: 0, y: 0 });
  const [color, setColor] = useState("#000000");
  const [transparentBrush, setTransparentBrush] = useState(false);
  const [tool, setTool] = useState<TilesetArtTool>("pencil");
  const [paletteChoice, setPaletteChoice] = useState("custom");
  const [bankIndex, setBankIndex] = useState(0);
  const [colorBank, setColorBank] = useState(["#000000", "#ffffff", "#aa0000", "#00aa00", "#0000aa", "#aaaa00", "#aa00aa", "transparent"]);
  const [shapeAnchor, setShapeAnchor] = useState<readonly [number, number] | null>(null);
  const [previewVersion, setPreviewVersion] = useState(0);
  const [scrollAmountInput, setScrollAmountInput] = useState("1");
  const [previewOrigin, setPreviewOrigin] = useState<TilePreview | null>(null);
  const [pickingImage, setPickingImage] = useState(false);
  const [destinationPending, setDestinationPending] = useState(false);
  const [destinationReceipt, setDestinationReceipt] = useState<string | null>(null);
  const [isoExportPending, setIsoExportPending] = useState(false);
  const [isoExportNotice, setIsoExportNotice] = useState<string | null>(null);
  const [isoExportError, setIsoExportError] = useState<string | null>(null);
  const pickingImageRef = useRef(false);
  const effectsTrigger = useRef<HTMLSpanElement>(null);
  const imageTrigger = useRef<HTMLSpanElement>(null);
  const destinationTrigger = useRef<HTMLSpanElement>(null);
  const grabberTrigger = useRef<HTMLSpanElement>(null);
  const previewPanel = useRef<HTMLDivElement>(null);
  const restorePreviewFocus = useRef<TilePreview["kind"] | null>(null);
  const [showGrid, setShowGrid] = useState(false);
  const [refusal, setRefusal] = useState<string | null>(null);
  const [savePending, setSavePending] = useState(false);
  const [applyPending, setApplyPending] = useState(false);
  const [pendingEditsLocked, setPendingEditsLocked] = useState(false);
  const [resolving, setResolving] = useState(false);
  const [resolveError, setResolveError] = useState<string | null>(null);
  const [conflictDismissed, setConflictDismissed] = useState(false);
  const gesture = useRef<Gesture | null>(null);
  const applyPendingRef = useRef(false);
  const applyingPreview = useRef(false);
  const destinationPendingRef = useRef(false);
  const savePendingRef = useRef(false);
  const submitted = useRef(createEditTracker());
  const mountedRef = useRef(false);
  const pendingEditsLockedRef = useRef(false);
  const currentDocumentRef = useRef(doc);
  currentDocumentRef.current = doc;
  const pendingCommandsRef = useRef<{
    readonly document: typeof doc;
    readonly command: TilesetArtCommand;
    readonly finish: () => void;
  }[]>([]);
  const pendingCommandBaselineRef = useRef<{ readonly document: typeof doc; readonly revision: number } | null>(null);
  const applyCommandRef = useRef<(command: TilesetArtCommand, finish?: () => void) => void>(() => undefined);
  const pendingFocusRef = useRef<PendingFocus | null>(null);
  useLayoutEffect(() => {
    mountedRef.current = true;
    const unregister = pendingEdits.register({
      busy: () => submitted.current.busy(),
      idle: () => submitted.current.idle(),
      lock: (locked) => {
        pendingEditsLockedRef.current = locked;
        setPendingEditsLocked(locked);
      },
    });
    return () => {
      mountedRef.current = false;
      unregister();
    };
  }, [pendingEdits]);
  const canvas = useRef<HTMLCanvasElement>(null);
  const oneToOne = useRef<HTMLCanvasElement>(null);
  const isoPreview = useRef<HTMLCanvasElement>(null);
  const [canvasIssue, setCanvasIssue] = useState<string | null>(null);
  const [saveError, setSaveError] = useState<string | null>(null);
  const [editNotice, setEditNotice] = useState<string | null>(null);
  const renderCache = useRef<RenderCache | null>(null);

  // A native webview receives cloned JSON on save-status changes. Preserve view identity only when pixel data is equal.
  const lastIncomingTiles = useRef(snapshot.tiles);
  const acceptedTiles = useRef(snapshot.tiles);
  if (lastIncomingTiles.current !== snapshot.tiles) {
    if (!sameTiles(acceptedTiles.current, snapshot.tiles)) acceptedTiles.current = snapshot.tiles;
    lastIncomingTiles.current = snapshot.tiles;
  }
  const tiles = acceptedTiles.current;
  const tileCount = useRef(0);
  tileCount.current = tiles.length;
  const hasTiles = tiles.length > 0;
  const selectedTile = hasTiles ? Math.min(tile, tiles.length - 1) : -1;
  const active = selectedTile < 0 ? undefined : tiles[selectedTile];
  const readOnly = snapshot.readOnly !== null;
  const editable = !readOnly && snapshot.conflict === null;
  const canTransform = hasTiles && editable && canvasIssue === null;
  const canStartEdit = canTransform && !pendingEditsLocked && !savePending;
  const canPaint = canStartEdit && !applyPending;
  const importable = hasTiles ? canTransform : editable;
  const canImport = importable && !pendingEditsLocked && !savePending && !applyPending;
  const stalePreview = previewOrigin !== null && (previewOrigin.document !== doc || previewOrigin.revision !== snapshot.revision
    || ((previewOrigin.kind !== "grabber" && previewOrigin.kind !== "batch-destination") && previewOrigin.tile !== selectedTile)
    || !((previewOrigin.kind === "image" || previewOrigin.kind === "grabber" || previewOrigin.kind === "batch-destination") ? importable : canTransform));
  useLayoutEffect(() => {
    // When Undo removes a tile, an append from another view must not resurrect its selection.
    const last = Math.max(0, tiles.length - 1);
    setTile((current) => Math.min(current, last));
  }, [tiles.length]);
  useLayoutEffect(() => {
    const kind = restorePreviewFocus.current;
    if (previewOrigin !== null || kind === null || applyPending || pickingImage) return;
    // The command registry republishes the now-enabled launcher after this render.
    const previousFocus = document.activeElement;
    const frame = requestAnimationFrame(() => {
      restorePreviewFocus.current = null;
      if (document.activeElement !== previousFocus && document.activeElement !== document.body) return;
      const button = (kind === "effects" ? effectsTrigger : kind === "image" ? imageTrigger : kind === "grabber" || kind === "batch-destination" ? grabberTrigger : destinationTrigger).current?.querySelector("button");
      if (button?.disabled === false) button.focus();
      else canvas.current?.focus();
    });
    return () => cancelAnimationFrame(frame);
  }, [applyPending, pickingImage, previewOrigin]);
  const scrollAmountValue = Number(scrollAmountInput);
  const scrollAmountValid = active !== undefined && scrollAmountInput !== ""
    && Number.isInteger(scrollAmountValue) && scrollAmountValue > 0 && scrollAmountValue <= active.width;

  const cancelGesture = (clearAnchor = true): void => {
    const current = gesture.current;
    gesture.current = null;
    if (current !== null) {
      const target = canvas.current;
      if (target?.hasPointerCapture(current.pointerId)) target.releasePointerCapture(current.pointerId);
      setPreviewVersion((version) => version + 1);
    }
    if (clearAnchor) setShapeAnchor(null);
  };
  const chooseTool = (next: TilesetArtTool): void => {
    cancelGesture();
    setShapeAnchor(null);
    setSelectingCells(false);
    setTool(next);
  };

  useLayoutEffect(() => {
    // Equivalent transported tiles retain identity; changed pixels, document, conflict or read-only state cancel a stroke.
    cancelGesture();
    setCursor((current) => {
      const x = Math.min(current.x, (active?.width ?? 1) - 1);
      const y = Math.min(current.y, (active?.height ?? 1) - 1);
      return current.x === x && current.y === y ? current : { x, y };
    });
    setRefusal(null);
    setScrollAmountInput((current) => {
      const amount = Number(current);
      return current === "" || !Number.isInteger(amount) || amount < 1
        ? current
        : String(Math.min(active?.width ?? 1, amount));
    });
  }, [doc, tiles, selectedTile, snapshot.conflict, snapshot.readOnly]);
  useLayoutEffect(() => {
    if (applyPending) return;
    const pending = pendingFocusRef.current;
    if (pending === null) return;
    let frame = 0;
    const clear = (): void => {
      releasePendingFocus(pending);
      if (pendingFocusRef.current === pending) pendingFocusRef.current = null;
    };
    const restore = (): void => {
      if (pending.cancelled || !pending.target.isConnected) {
        clear();
        return;
      }
      const active = document.activeElement;
      if (active !== document.body && active !== pending.target) {
        pending.cancelled = true;
        clear();
        return;
      }
      if (pending.target.matches(":disabled")) {
        if (!canTransform || (!pendingEditsLocked && !savePending)) {
          clear();
          return;
        }
        frame = requestAnimationFrame(restore);
        return;
      }
      pending.target.focus();
      clear();
    };
    frame = requestAnimationFrame(restore);
    return () => cancelAnimationFrame(frame);
  }, [applyPending, canTransform, pendingEditsLocked, savePending]);
  useEffect(() => {
    const onWindowBlur = (): void => cancelGesture(false);
    window.addEventListener("blur", onWindowBlur);
    return () => {
      window.removeEventListener("blur", onWindowBlur);
      cancelGesture();
      renderCache.current = null;
      const pendingFocus = pendingFocusRef.current;
      if (pendingFocus !== null) {
        releasePendingFocus(pendingFocus);
        pendingFocusRef.current = null;
      }
    };
  }, []);
  useEffect(() => {
    if (snapshot.conflict === null) setConflictDismissed(false);
  }, [snapshot.conflict]);

  // A source visit selects a tile without touching the document, its drafts or its history; a closed view retires it.
  useEffect(() => {
    onRevealReady?.((requested, context) => {
      if (!Number.isInteger(requested) || requested < 1) return;
      cancelGesture();
      setTile(Math.min(requested, Math.max(1, tileCount.current)) - 1);
      setVisitContext(context);
      setSurface("tile");
      setCursor({ x: 0, y: 0 });
      setRefusal(null);
    });
    return () => onRevealReady?.(null);
  }, [onRevealReady]);

  useEffect(() => {
    setSaveError(snapshot.saveError?.message ?? null);
  }, [snapshot.saveError]);

  useLayoutEffect(() => {
    const element = canvas.current;
    if (active === undefined) {
      setCanvasIssue(null);
      return;
    }
    if (element === null) return;
    if (typeof ImageData === "undefined") {
      setCanvasIssue("Canvas pixel buffers are not available in this browser.");
      return;
    }
    let cache = renderCache.current;
    if (cache === null || cache.target !== element || cache.imageData.width !== active.width || cache.imageData.height !== active.height) {
      if (element.width !== CANVAS_SIZE) element.width = CANVAS_SIZE;
      if (element.height !== CANVAS_SIZE) element.height = CANVAS_SIZE;
      const targetContext = element.getContext("2d");
      const source = document.createElement("canvas");
      source.width = active.width;
      source.height = active.height;
      const sourceContext = source.getContext("2d");
      if (targetContext === null || sourceContext === null) {
        renderCache.current = null;
        setCanvasIssue("A 2D canvas context is unavailable in this browser.");
        return;
      }
      cache = {
        target: element,
        targetContext,
        source,
        sourceContext,
        imageData: new ImageData(active.width, active.height),
        renderedTiles: null,
        renderedTile: -1,
        renderedPreviewVersion: -1,
        renderedPreviewAllowed: false,
      };
      renderCache.current = cache;
    }
    const preview = gesture.current;
    const shapePreview = preview === null && shapeAnchor !== null && isShapeTool(tool)
      && snapshot.conflict === null && snapshot.readOnly === null;
    const shapePixels = shapePreview && shapeAnchor !== null
      ? tilesetArtGesturePixels(tool, shapeAnchor, [cursor.x, cursor.y], active.width, active.height) : [];
    const previewAllowed = (preview !== null && preview.tile === selectedTile && preview.baseTiles === tiles
      || shapePreview) && snapshot.conflict === null && snapshot.readOnly === null;
    const pixelsChanged = cache.renderedTiles !== tiles || cache.renderedTile !== selectedTile
      || cache.renderedPreviewVersion !== previewVersion || cache.renderedPreviewAllowed !== previewAllowed || shapePreview;
    if (pixelsChanged) {
      const data = cache.imageData.data;
      for (let index = 0; index < data.length; index += 1) data[index] = active.pixels[index] ?? 0;
      if (previewAllowed && preview !== null) {
        for (const key of preview.changes) {
          const offset = key * 4;
          data[offset] = preview.rgba[0];
          data[offset + 1] = preview.rgba[1];
          data[offset + 2] = preview.rgba[2];
          data[offset + 3] = preview.rgba[3];
        }
      } else if (previewAllowed && shapePreview) {
        const rgba = brushRgba(color, transparentBrush);
        for (const [x, y] of shapePixels) {
          const offset = (y * active.width + x) * 4;
          data[offset] = rgba[0];
          data[offset + 1] = rgba[1];
          data[offset + 2] = rgba[2];
          data[offset + 3] = rgba[3];
        }
      }
      const oneToOneCanvas = oneToOne.current;
      if (oneToOneCanvas !== null) {
        oneToOneCanvas.width = active.width;
        oneToOneCanvas.height = active.height;
        const context = oneToOneCanvas.getContext("2d");
        if (context !== null) context.putImageData(cache.imageData, 0, 0);
      }
      const isoCanvas = isoPreview.current;
      if (isoCanvas !== null) {
        isoCanvas.width = 64;
        isoCanvas.height = 32;
        const context = isoCanvas.getContext("2d");
        if (context !== null) {
          const projected = new ImageData(64, 32);
          for (let y = 0; y < 32; y += 1) {
            for (let x = 0; x < 64; x += 1) {
              const source = isoSourceOffset(x, y);
              if (source === null) continue;
              const sourceX = Math.min(active.width - 1, Math.floor(source[0] * active.width / 32));
              const sourceY = Math.min(active.height - 1, Math.floor(source[1] * active.height / 32));
              const from = (sourceY * active.width + sourceX) * 4;
              const to = (y * 64 + x) * 4;
              for (let channel = 0; channel < 4; channel += 1) projected.data[to + channel] = cache.imageData.data[from + channel] ?? 0;
            }
          }
          context.putImageData(projected, 0, 0);
        }
      }
      cache.sourceContext.putImageData(cache.imageData, 0, 0);
      cache.renderedTiles = tiles;
      cache.renderedTile = selectedTile;
      cache.renderedPreviewVersion = previewVersion;
      cache.renderedPreviewAllowed = previewAllowed;
    }
    cache.targetContext.imageSmoothingEnabled = false;
    cache.targetContext.clearRect(0, 0, CANVAS_SIZE, CANVAS_SIZE);
    cache.targetContext.drawImage(cache.source, 0, 0, CANVAS_SIZE, CANVAS_SIZE);
    const cursorX = Math.floor(cursor.x * CANVAS_SIZE / active.width);
    const cursorY = Math.floor(cursor.y * CANVAS_SIZE / active.height);
    const cursorSize = CANVAS_SIZE / active.width;
    cache.targetContext.lineWidth = 3;
    cache.targetContext.strokeStyle = "#ffffff";
    if (showGrid) {
      const cellSize = CANVAS_SIZE / active.width;
      cache.targetContext.beginPath();
      for (let x = 0; x <= active.width; x += 1) {
        const edge = x * cellSize + 0.5;
        cache.targetContext.moveTo(edge, 0);
        cache.targetContext.lineTo(edge, CANVAS_SIZE);
      }
      for (let y = 0; y <= active.height; y += 1) {
        const edge = y * cellSize + 0.5;
        cache.targetContext.moveTo(0, edge);
        cache.targetContext.lineTo(CANVAS_SIZE, edge);
      }
      cache.targetContext.strokeStyle = "rgba(0, 0, 0, 0.4)";
      cache.targetContext.lineWidth = 1;
      cache.targetContext.stroke();
    }
    cache.targetContext.strokeStyle = "#ffffff";
    cache.targetContext.lineWidth = 3;
    cache.targetContext.strokeRect(cursorX + 1.5, cursorY + 1.5, cursorSize - 3, cursorSize - 3);
    cache.targetContext.lineWidth = 1;
    cache.targetContext.strokeStyle = "#000000";
    cache.targetContext.strokeRect(cursorX + 1.5, cursorY + 1.5, cursorSize - 3, cursorSize - 3);
    setCanvasIssue(null);
  }, [active, color, cursor, previewVersion, selectedTile, shapeAnchor, showGrid, snapshot.conflict, snapshot.readOnly, surface, tiles, tool, transparentBrush]);

  const drainPendingCommands = (): void => {
    let next: (typeof pendingCommandsRef.current)[number] | undefined;
    while (next === undefined && pendingCommandsRef.current.length > 0) {
      const candidate = pendingCommandsRef.current.shift()!;
      if (candidate.document === currentDocumentRef.current) next = candidate;
      else candidate.finish();
    }
    if (next === undefined) {
      if (!applyPendingRef.current) pendingCommandBaselineRef.current = null;
      return;
    }
    queueMicrotask(() => {
      if (next.document !== currentDocumentRef.current) {
        next.finish();
        drainPendingCommands();
        return;
      }
      applyCommandRef.current(next.command, next.finish);
    });
  };
  const applyCommand = (command: TilesetArtCommand, finishPending?: () => void, onApplied?: () => void): void => {
    const canEdit = command.type === "append-tileset-tile" ? importable : canTransform;
    if (finishPending === undefined && (!canEdit || pendingEditsLockedRef.current || savePendingRef.current)) return;
    if (pendingCommandBaselineRef.current?.document !== doc) {
      pendingCommandBaselineRef.current = { document: doc, revision: doc.getSnapshot().revision };
    }
    const finish = finishPending ?? submitted.current.begin();
    if (finishPending !== undefined) {
      if (doc !== currentDocumentRef.current) {
        finish();
        drainPendingCommands();
        return;
      }
      const current = doc.getSnapshot();
      if (current.conflict !== null || current.readOnly !== null || current.tiles.length === 0 || canvasIssue !== null) {
        setRefusal("The tileset is no longer editable; the queued artwork command was not applied.");
        finish();
        drainPendingCommands();
        return;
      }
      const baseline = pendingCommandBaselineRef.current;
      if (baseline !== null && baseline.revision !== current.revision) {
        setRefusal("The tileset changed while artwork commands were waiting; the queued artwork command was not applied.");
        finish();
        drainPendingCommands();
        return;
      }
    }
    if (applyPendingRef.current) {
      pendingCommandsRef.current.push({ document: doc, command, finish });
      return;
    }
    if (mountedRef.current && pendingFocusRef.current === null && document.activeElement instanceof HTMLElement && document.activeElement !== document.body) {
      const target = document.activeElement;
      const pending: PendingFocus = {
        target,
        cancelled: false,
        onFocusIn: (event) => {
          if (event.target !== target && event.target !== document.body) pending.cancelled = true;
        },
        onPointerDown: (event) => {
          if (!(event.target instanceof Node) || !target.contains(event.target)) pending.cancelled = true;
        },
      };
      pendingFocusRef.current = pending;
      document.addEventListener("focusin", pending.onFocusIn, true);
      document.addEventListener("pointerdown", pending.onPointerDown, true);
    }
    applyPendingRef.current = true;
    setApplyPending(true);
    void Promise.resolve().then(() => {
      const baseline = pendingCommandBaselineRef.current;
      if (baseline?.document !== doc || baseline.revision !== doc.getSnapshot().revision) {
        setRefusal("The tileset changed while artwork commands were waiting; the queued artwork command was not applied.");
        return null;
      }
      return doc.apply(command, { expectedRevision: baseline.revision });
    }).then((result) => {
      if (result === null) return;
      if (!result.ok) {
        if (result.rejection.unchanged === true) setRefusal(null);
        else setRefusal(result.rejection.message);
        return;
      }
      pendingCommandBaselineRef.current = { document: doc, revision: doc.getSnapshot().revision };
      setRefusal(null);
      setEditNotice(null);
      try {
        const edit = doc.getSnapshot().edits.find((entry) => entry.editId === result.editId);
        onEdited({
          document: doc.identity.key,
          editId: result.editId,
          label: edit?.label ?? (command.type === "append-tileset-tile" ? "Append tileset tile"
            : command.type === "paint-tileset-pixels" ? "Paint tileset pixels"
              : command.type === "paint-tileset-sheet-pixels" ? "Paint tileset sheet pixels" : "Transform tileset pixels"),
        });
      } catch (error) {
        setEditNotice(`The document accepted this edit, but the host could not be notified: ${error instanceof Error ? error.message : String(error)}`);
      }
      onApplied?.();
    }).catch((error: unknown) => {
      setRefusal(error instanceof Error ? error.message : String(error));
    }).finally(() => {
      finish();
      applyPendingRef.current = false;
      applyingPreview.current = false;
      setApplyPending(false);
      drainPendingCommands();
    });
  };
  applyCommandRef.current = applyCommand;
  const save = async (): Promise<void> => {
    if (savePendingRef.current) return;
    savePendingRef.current = true;
    setSavePending(true);
    try {
      const settled = await pendingEdits.settle("explicit");
      if (!settled.ok) {
        setSaveError(settled.message);
        return;
      }
      const result = await doc.save();
      setSaveError(result.ok ? null : result.failure.message);
    } catch (error) {
      setSaveError(error instanceof Error ? error.message : String(error));
    } finally {
      savePendingRef.current = false;
      setSavePending(false);
    }
  };
  const resolve = (choice: ConflictChoice): void => {
    setResolving(true);
    setResolveError(null);
    void Promise.resolve().then(async () => {
      const settled = await pendingEdits.settle("explicit");
      if (!settled.ok) {
        setResolveError(settled.message);
        return null;
      }
      return doc.resolveConflict(choice);
    }).then(async (result) => {
      if (result === null) return;
      if (!result.ok) {
        setResolveError(result.message);
        return;
      }
      if (choice === "keep-local" && capabilities.has("conflictAutoSave")) {
        try {
          const saved = await doc.save();
          setSaveError(saved.ok ? null : saved.failure.message);
        } catch (error) {
          setSaveError(error instanceof Error ? error.message : String(error));
        }
      }
    }).catch((error: unknown) => setResolveError(error instanceof Error ? error.message : String(error))).finally(() => setResolving(false));
  };

  const submit = (
    changes: readonly Pixel[],
    baseline: TilesetArtSnapshot["tiles"][number] | undefined = active,
    finishPending?: () => void,
  ): void => {
    if (changes.length === 0 || selectedTile < 0 || baseline === undefined || (finishPending === undefined ? !canPaint : !canTransform)) {
      finishPending?.();
      return;
    }
    const effective = changes.filter(({ x, y, rgba }) => {
      const offset = (y * baseline.width + x) * 4;
      return baseline.pixels[offset + 3] !== rgba[3]
        || (rgba[3] !== 0 && (baseline.pixels[offset] !== rgba[0] || baseline.pixels[offset + 1] !== rgba[1] || baseline.pixels[offset + 2] !== rgba[2]));
    });
    if (effective.length === 0) {
      finishPending?.();
      return;
    }
    applyCommand({
      type: "paint-tileset-pixels",
      tile: selectedTile,
      changes: effective,
    }, finishPending);
  };

  const submitSheet = (changes: readonly TilesetSheetPixelChange[], revision: number): void => {
    if (!canPaint) return;
    if (doc.getSnapshot().revision !== revision) {
      setRefusal("The tileset changed before the sheet edit was accepted; draw again on the current sheet.");
      return;
    }
    const effective = changes.filter((change) => {
      const target = tiles[change.tile];
      if (target === undefined) return false;
      const offset = (change.y * target.width + change.x) * 4;
      return target.pixels[offset + 3] !== change.rgba[3]
        || (change.rgba[3] !== 0 && (target.pixels[offset] !== change.rgba[0] || target.pixels[offset + 1] !== change.rgba[1] || target.pixels[offset + 2] !== change.rgba[2]));
    });
    if (effective.length > 0) applyCommand({ type: "paint-tileset-sheet-pixels", changes: effective });
  };
  const conflict = snapshot.conflict;

  const coordinateAt = (clientX: number, clientY: number, width: number, height: number): { x: number; y: number } => {
    const bounds = canvas.current?.getBoundingClientRect();
    if (bounds === undefined || bounds.width === 0 || bounds.height === 0) return cursor;
    return {
      x: Math.max(0, Math.min(width - 1, Math.floor((clientX - bounds.left) * width / bounds.width))),
      y: Math.max(0, Math.min(height - 1, Math.floor((clientY - bounds.top) * height / bounds.height))),
    };
  };

  const stage = (current: Gesture, x: number, y: number): void => {
    const width = active?.width ?? 32;
    const height = active?.height ?? 32;
    if (current.tool === "pencil" || current.tool === "eraser") {
      interpolate(current.lastX, current.lastY, x, y, (px, py) => current.changes.add(pixelKey(px, py, width)));
    } else {
      current.changes.clear();
      for (const [px, py] of tilesetArtGesturePixels(current.tool, [current.startX, current.startY], [x, y], width, height)) {
        current.changes.add(pixelKey(px, py, width));
      }
    }
    if (isShapeTool(current.tool) && (x !== current.startX || y !== current.startY)) current.moved = true;
    current.lastX = x;
    current.lastY = y;
    setCursor({ x, y });
    setPreviewVersion((version) => version + 1);
  };
  const applyAt = (x: number, y: number): void => {
    const currentTile = doc.getSnapshot().tiles[selectedTile];
    if (currentTile === undefined) return;
    if (tool === "dropper") {
      const sample = tilesetArtSample(currentTile, x, y);
      if (sample === null) return;
      if (sample[3] === 0) {
        setColorBank((current) => current.map((entry, index) => index === bankIndex ? "transparent" : entry));
        setTransparentBrush(true);
        setPaletteChoice("transparent");
      } else {
        const next = `#${sample.slice(0, 3).map((channel) => channel.toString(16).padStart(2, "0")).join("")}`;
        setColor(next);
        setColorBank((current) => current.map((entry, index) => index === bankIndex ? next : entry));
        setTransparentBrush(false);
        setPaletteChoice("custom");
      }
      chooseTool("pencil");
      return;
    }
    const rgba = brushRgba(color, transparentBrush);
    submit(tool === "fill" ? tilesetArtFill(currentTile, x, y, rgba) : tilesetArtReplace(currentTile, x, y, rgba), currentTile);
  };

  const clear = (): void => {
    cancelGesture();
    if (active === undefined) return;
    submit(Array.from({ length: active.width * active.height }, (_, key) => ({
      x: key % active.width,
      y: Math.floor(key / active.width),
      rgba: [0, 0, 0, 0] as const,
    })));
  };

  const transform = (operation: TilesetArtTransform): void => {
    cancelGesture();
    setShapeAnchor(null);
    applyCommand({ type: "transform-tileset-pixels", tile: selectedTile, operation: { type: "transform", transform: operation } });
  };
  const scroll = (direction: TilesetArtScrollDirection): void => {
    if (!scrollAmountValid) return;
    cancelGesture();
    setShapeAnchor(null);
    const currentTile = doc.getSnapshot().tiles[selectedTile];
    if (currentTile === undefined) return;
    applyCommand({ type: "transform-tileset-pixels", tile: selectedTile, operation: { type: "scroll", direction, amount: scrollAmountValue } });
  };
  const openEffects = (): void => {
    if (!canPaint || previewOrigin !== null || pickingImageRef.current) return;
    cancelGesture();
    setRefusal(null);
    setPreviewOrigin({ kind: "effects", document: doc, revision: snapshot.revision, tile: selectedTile, tiles });
  };
  const openImageImport = (): void => {
    if (!canImport || previewOrigin !== null || pickingImageRef.current || pickTileImage === undefined) return;
    cancelGesture();
    setRefusal(null);
    setDestinationReceipt(null);
    pickingImageRef.current = true;
    setPickingImage(true);
    const ownedFocus = imageTrigger.current?.matches(":focus-within") === true;
    void (async () => {
      let opened = false;
      try {
        const picked = await pickTileImage();
        if (!mountedRef.current || currentDocumentRef.current !== doc) return;
        if (!picked.ok) {
          setRefusal(picked.error.message);
        } else if (picked.value !== null) {
          const decoded = decodeTilesetImport(picked.value);
          if (!decoded.ok) setRefusal(decoded.error.message);
          else {
            setPreviewOrigin({ kind: "image", document: doc, revision: snapshot.revision, tile: selectedTile,
              fileName: picked.value.name, image: decoded.value, baseline: active ?? null, size: snapshot.tileSize, appendSlot: tiles.length + 1 });
            opened = true;
          }
        }
      } catch (error) {
        if (mountedRef.current && currentDocumentRef.current === doc) {
          setRefusal(`Could not choose an image: ${error instanceof Error ? error.message : String(error)}`);
        }
      } finally {
        pickingImageRef.current = false;
        if (mountedRef.current) {
          if (!opened && ownedFocus && currentDocumentRef.current === doc
              && (document.activeElement === document.body || imageTrigger.current?.matches(":focus-within") === true)) {
            restorePreviewFocus.current = "image";
          }
          setPickingImage(false);
        }
      }
    })();
  };
  const openTileGrabber = (): void => {
    if (!canImport || previewOrigin !== null || pickingImageRef.current || pickTileImage === undefined || tileDestination === undefined) return;
    cancelGesture();
    setRefusal(null);
    setDestinationReceipt(null);
    pickingImageRef.current = true;
    setPickingImage(true);
    const ownedFocus = grabberTrigger.current?.matches(":focus-within") === true;
    void (async () => {
      let opened = false;
      try {
        const picked = await pickTileImage();
        if (!mountedRef.current || currentDocumentRef.current !== doc) return;
        if (!picked.ok) setRefusal(picked.error.message);
        else if (picked.value !== null) {
          const decoded = decodeTilesetImport(picked.value);
          if (!decoded.ok) setRefusal(decoded.error.message);
          else {
            setPreviewOrigin({ kind: "grabber", document: doc, revision: snapshot.revision, tile: selectedTile, image: decoded.value });
            opened = true;
          }
        }
      } catch (error) {
        if (mountedRef.current && currentDocumentRef.current === doc) setRefusal(`Could not choose an image: ${error instanceof Error ? error.message : String(error)}`);
      } finally {
        pickingImageRef.current = false;
        if (mountedRef.current) {
          if (!opened && ownedFocus && currentDocumentRef.current === doc
              && (document.activeElement === document.body || grabberTrigger.current?.matches(":focus-within") === true)) {
            restorePreviewFocus.current = "grabber";
          }
          setPickingImage(false);
        }
      }
    })();
  };
  const reportDestinationPending = useCallback((pending: boolean): void => {
    destinationPendingRef.current = pending;
    setDestinationPending(pending);
  }, []);
  const closePreview = (): void => {
    if (applyingPreview.current || destinationPendingRef.current) return;
    if (previewOrigin !== null && (previewPanel.current?.matches(":focus-within") === true || document.activeElement === document.body)) {
      restorePreviewFocus.current = previewOrigin.kind;
    }
    setPreviewOrigin(null);
  };
  const exportIso = (): void => {
    const exportService = isoExport;
    if (exportService === undefined || isoExportPending) return;
    setIsoExportPending(true);
    setIsoExportNotice(null);
    setIsoExportError(null);
    void (async () => {
      try {
        const settled = await pendingEdits.settle("explicit");
        if (!mountedRef.current || currentDocumentRef.current !== doc) return;
        if (!settled.ok) {
          setIsoExportError(settled.message);
          return;
        }
        const bytes = convertTilesetArtToIso(doc.getSnapshot());
        const sourceName = doc.identity.path.slice(doc.identity.path.lastIndexOf("/") + 1);
        const fileName = /\.tst$/i.test(sourceName) ? sourceName.replace(/\.tst$/i, ".iso") : `${sourceName}.iso`;
        const result = await exportService.saveFile(fileName, bytes);
        if (!mountedRef.current || currentDocumentRef.current !== doc) return;
        if (!result.ok) setIsoExportError(result.error.message);
        else if (result.value) {
          setIsoExportNotice(exportService.completion === "saved" ? "Saved ISO export." : "ISO download started.");
        }
      } catch (error) {
        if (mountedRef.current && currentDocumentRef.current === doc) {
          setIsoExportError(error instanceof Error ? error.message : "Could not convert the tileset to .iso.");
        }
      } finally {
        if (mountedRef.current && currentDocumentRef.current === doc) setIsoExportPending(false);
      }
    })();
  };
  const finishDestination = (path: string, slot: number): void => {
    setDestinationReceipt(`Saved tile ${slot} to ${path}.`);
    closePreview();
  };
  const finishBatchDestination = (path: string, firstSlot: number, count: number): void => {
    setDestinationReceipt(`Saved ${count} tile${count === 1 ? "" : "s"} to ${path} in slots ${firstSlot}–${firstSlot + count - 1}.`);
    closePreview();
  };
  const openDestination = (): void => {
    if (tileDestination === undefined || active === undefined || !canPaint || previewOrigin !== null || pickingImage) return;
    cancelGesture();
    setDestinationReceipt(null);
    setPreviewOrigin({ kind: "destination", document: doc, revision: snapshot.revision, tile: selectedTile, raster: active });
  };
  const applyPreview = (command: TilesetArtCommand): void => {
    if (previewOrigin === null || stalePreview || !(previewOrigin.kind === "image" ? canImport : canPaint)
        || applyPendingRef.current || pendingEditsLockedRef.current || savePendingRef.current) return;
    if (previewOrigin.revision !== doc.getSnapshot().revision) {
      setRefusal("The tileset changed. Open a fresh preview before applying it.");
      return;
    }
    const ownedFocus = previewPanel.current?.matches(":focus-within") === true;
    applyingPreview.current = true;
    applyCommand(command, undefined, () => {
      if (!mountedRef.current || currentDocumentRef.current !== doc) return;
      if (previewOrigin.kind === "image" && command.type === "append-tileset-tile") {
        setTile((current) => current === Math.max(0, previewOrigin.tile) ? previewOrigin.appendSlot - 1 : current);
      }
      if (ownedFocus && (document.activeElement === document.body || previewPanel.current?.matches(":focus-within") === true)) {
        restorePreviewFocus.current = previewOrigin.kind;
      }
      setPreviewOrigin((current) => current === previewOrigin ? null : current);
    });
  };
  const openSurface = (next: "sheet" | "tile"): void => {
    if (next === "sheet" && (pickingImage || applyingPreview.current || destinationPendingRef.current)) return;
    cancelGesture();
    setShapeAnchor(null);
    if (next === "sheet" && previewOrigin !== null) closePreview();
    setSurface(next);
  };
  const chooseTile = (next: number): void => {
    cancelGesture();
    setTile(next);
    setVisitContext(null);
    setCursor({ x: 0, y: 0 });
    setRefusal(null);
  };
  const chooseBank = (index: number): void => {
    const entry = colorBank[index];
    if (entry === undefined) return;
    setBankIndex(index);
    setPaletteChoice(entry === "transparent" ? "transparent" : "custom");
    setTransparentBrush(entry === "transparent");
    if (entry !== "transparent") setColor(entry);
  };
  /** The tool a drag uses now; none while the sheet is selecting. */
  const drawing = surface === "sheet" && selectingCells ? null : tool;
  const commands = useEditorCommands(TILESET_ART_VIEW_COMMANDS, {
    selected: drawing,
    enabled: canPaint,
    transformEnabled: surface === "tile" && canStartEdit,
    scrollEnabled: scrollAmountValid,
    select: chooseTool,
    clear,
    transform,
    scroll,
    previewOpen: previewOrigin !== null || pickingImage,
    openEffects,
    imageImportAvailable: pickTileImage !== undefined,
    imageImportEnabled: surface === "tile" && canImport,
    openImageImport,
    isoExportAvailable: isoExport !== undefined && !isoExportPending,
    exportIso,
    destinationAvailable: tileDestinationReason({ available: tileDestination !== undefined, onTile: surface === "tile", selected: active !== undefined, previewing: previewOrigin !== null,
      choosingImage: pickingImage, conflict: conflict !== null, readOnly, hasTiles, hasCanvas: canvasIssue === null, saving: savePending, canPaint }),
    openDestination,
    openSurface,
    onSheet: surface === "sheet",
    selectCells: () => { cancelGesture(); setShapeAnchor(null); setSelectingCells(true); },
    canUseOnBoard: browser === undefined ? "Open project first" : active !== undefined || "Select tile first",
    useOnBoard: () => browser?.session.update({ selection: tileBrush(doc.identity.path, tilesetReference(doc.identity.path, browser.layout), selectedTile) }),
    grabberAvailable: surface === "tile" && pickTileImage !== undefined && tileDestination !== undefined && canImport && previewOrigin === null && !pickingImage,
    openGrabber: openTileGrabber,
    canSave: saveReason({ readOnly, saving: savePending || snapshot.saving, conflict: conflict !== null, dirty: snapshot.dirty }),
    canReviewConflict: conflict !== null && conflictDismissed,
    canKeepConflict: conflict !== null && !conflictDismissed && !resolving && !readOnly,
    canReloadConflict: reloadReason({ conflict: conflict, dismissed: conflictDismissed, busy: resolving, canReload: capabilities.has("conflictReload") }),
    canCancelConflict: conflict !== null && !conflictDismissed && !resolving,
    saveArtwork: () => { void save(); },
    reviewConflict: () => setConflictDismissed(false),
    keepConflict: () => { void resolve("keep-local"); },
    reloadConflict: () => { void resolve("reload"); },
    cancelConflict: () => setConflictDismissed(true),
  });
  const importButton = <span ref={imageTrigger}><CommandButton command="tilesetArt.importImage" aria-expanded={previewOrigin?.kind === "image"}
    aria-controls={previewOrigin?.kind === "image" ? `${ids}-preview` : undefined} /></span>;
  const grabberButton = <span ref={grabberTrigger}><CommandButton command="tilesetGrabber.open" aria-expanded={previewOrigin?.kind === "grabber" || previewOrigin?.kind === "batch-destination"}
    aria-controls={previewOrigin?.kind === "grabber" || previewOrigin?.kind === "batch-destination" ? `${ids}-preview` : undefined} /></span>;
  const cancelArtworkInteraction = (event: KeyboardEvent): void => {
    if (event.defaultPrevented || event.key !== "Escape" || event.ctrlKey || event.metaKey || event.altKey) return;
    if (previewOrigin !== null) {
      event.preventDefault();
      closePreview();
    } else if (shapeAnchor !== null) {
      event.preventDefault();
      setShapeAnchor(null);
    }
  };
  return (
    <CommandScope as="section" commands={commands} class="tkr-tileset-art" aria-label="Tileset artwork" onKeyDown={cancelArtworkInteraction}>
      <header class="tkr-tile-bar">
        {hasTiles ? <div class="tkr-tile-bar-tools" role="toolbar" aria-label="Drawing tools">
          {surface === "sheet" ? <CommandButton command="tilesetSheet.selectCells" display="icon" aria-pressed={selectingCells} /> : null}
          <CommandButton command="tilesetArt.selectPencil" display="icon" aria-pressed={drawing === "pencil"} />
          <CommandButton command="tilesetArt.selectEraser" display="icon" aria-pressed={drawing === "eraser"} />
          <CommandButton command="tilesetArt.selectDropper" display="icon" aria-pressed={drawing === "dropper"} />
          <CommandButton command="tilesetArt.selectFill" display="icon" aria-pressed={drawing === "fill"} />
          <CommandButton command="tilesetArt.selectReplace" display="icon" aria-pressed={drawing === "replace"} />
          <span class="tkr-tile-bar-divider" aria-hidden="true" />
          <CommandButton command="tilesetArt.selectLine" display="icon" aria-pressed={drawing === "line"} />
          <CommandButton command="tilesetArt.selectRectangle" display="icon" aria-pressed={drawing === "rectangle"} />
          <CommandButton command="tilesetArt.selectFilledRectangle" display="icon" aria-pressed={drawing === "rectangle-filled"} />
          <CommandButton command="tilesetArt.selectEllipse" display="icon" aria-pressed={drawing === "ellipse"} />
          <CommandButton command="tilesetArt.selectFilledEllipse" display="icon" aria-pressed={drawing === "ellipse-filled"} />
          {surface === "tile" ? <>
            <span class="tkr-tile-bar-divider" aria-hidden="true" />
            <CommandButton command="tilesetArt.rotateCounterclockwise" display="icon" />
            <CommandButton command="tilesetArt.rotateClockwise" display="icon" />
            <CommandButton command="tilesetArt.rotate180" display="icon" />
            <CommandButton command="tilesetArt.mirrorHorizontal" display="icon" />
            <CommandButton command="tilesetArt.flipVertical" display="icon" />
          </> : null}
        </div> : null}
        <p class="tkr-tileset-art-state" role="status">{saveState.line({ saving: snapshot.saving || savePending, dirty: snapshot.dirty })}</p>
        <CommandButton command="tilesetArt.save" data-editor-save="true">Save</CommandButton>
        <div class="tkr-tile-surface" role="group" aria-label="Artwork surface">
          <CommandButton command="tilesetSurface.openSheet" aria-pressed={surface === "sheet"} />
          <CommandButton command="tilesetSurface.openTile" aria-pressed={surface === "tile"} />
        </div>
      </header>
      <div class="tkr-tile-notices">
      {readOnly ? <p class="tkr-tileset-art-note" role="note">Read only: {snapshot.readOnly?.message}</p> : null}
      {conflict === null ? null : (
        <div class="tkr-tileset-art-conflict" role="group" aria-label="Changed on disk">
          <p role="alert">{conflict.message}</p>
          {conflictDismissed ? <CommandButton command="tilesetArt.reviewConflict">Review conflict</CommandButton> : <>
            <CommandButton command="tilesetArt.keepConflict">
              {capabilities.has("conflictAutoSave") ? "Save my version" : "Keep my version"}
            </CommandButton>
            {capabilities.has("conflictReload") && conflict.externalTitle !== null ? <CommandButton command="tilesetArt.reloadConflict">Use the version on disk</CommandButton> : null}
            {!capabilities.has("conflictReload") ? <p role="note">This host cannot safely reload the file in place. Both versions remain unchanged.</p> : null}
            <CommandButton command="tilesetArt.cancelConflict">Cancel</CommandButton>
          </>}
          {resolveError === null ? null : <p role="alert">{resolveError}</p>}
        </div>
      )}
      {canvasIssue === null ? null : <p class="tkr-tileset-art-error" role="alert">Pixel canvas unavailable: {canvasIssue}</p>}
      {editNotice === null ? null : <p class="tkr-tileset-art-error" role="alert">{editNotice}</p>}
      {refusal === null ? null : <p class="tkr-tileset-art-error" role="alert">The tile edit was refused or failed: {refusal}</p>}
      {destinationReceipt === null ? null : <p role="status">{destinationReceipt}</p>}
      {isoExportNotice === null ? null : <p role="status">{isoExportNotice}</p>}
      {isoExportError === null ? null : <p class="tkr-tileset-art-error" role="alert">ISO export failed: {isoExportError}</p>}
      {saveError === null ? null : <p class="tkr-tileset-art-error" role="alert">{saveError}</p>}
      </div>
      <div class="tkr-tile-body">
      <aside class="tkr-tile-side" aria-label="Tileset">
        <section>
          <h3>Tileset</h3>
          <p class="tkr-tile-file" title={doc.identity.path}>{documentFileName(doc.identity.path)}</p>
          {surface === "tile" && hasTiles ? <>
            <p>Sheet overview</p>
            <TilesetOverview snapshot={snapshot} tile={selectedTile} onChoose={chooseTile} />
          </> : null}
        </section>
        {hasTiles && surface === "tile" ? <section>
          <h3>Selection</h3>
          <p>Tile {selectedTile + 1} of {tiles.length}</p>
          {browser === undefined ? null : <CommandButton command="tilesetArt.useOnBoard" />}
          <details class="tkr-tile-more">
            <summary>Exact values</summary>
            <div class="tkr-tile-row"><label for={`${ids}-tile`}>Tile</label>
        <select id={`${ids}-tile`} aria-label="Tile" value={String(selectedTile)} disabled={readOnly} onChange={(event) => chooseTile(Number(event.currentTarget.value))}>
          {tiles.map((_, index) => <option key={index} value={String(index)}>{index + 1}</option>)}
        </select><span>of {tiles.length}</span></div>
            <div class="tkr-tile-row tkr-tile-cursor">{active === undefined ? null : <>
          <label for={`${ids}-x`}>Pixel X</label>
          <input id={`${ids}-x`} aria-label="Pixel X" type="number" min="0" max={String(active.width - 1)} step="1" value={String(cursor.x)} onInput={(event) => {
            const value = event.currentTarget.valueAsNumber;
            if (Number.isFinite(value)) setCursor((current) => ({ ...current, x: Math.max(0, Math.min(active.width - 1, Math.round(value))) }));
          }} onKeyDown={(event) => {
            if (event.key === "Escape" && shapeAnchor !== null) {
              event.preventDefault();
              setShapeAnchor(null);
            }
          }} />
          <label for={`${ids}-y`}>Pixel Y</label>
          <input id={`${ids}-y`} aria-label="Pixel Y" type="number" min="0" max={String(active.height - 1)} step="1" value={String(cursor.y)} onInput={(event) => {
            const value = event.currentTarget.valueAsNumber;
            if (Number.isFinite(value)) setCursor((current) => ({ ...current, y: Math.max(0, Math.min(active.height - 1, Math.round(value))) }));
          }} onKeyDown={(event) => {
            if (event.key === "Escape" && shapeAnchor !== null) {
              event.preventDefault();
              setShapeAnchor(null);
            }
          }} />
        </>}</div>
          </details>
        </section> : null}
        {hasTiles ? <section>
          <h3>Colors</h3>
          <div class="tkr-tile-swatches" role="radiogroup" aria-label="Palette bank">
            {colorBank.map((entry, index) => <button key={index} type="button" role="radio" data-editor-commands="exclude" disabled={!canPaint}
              aria-checked={index === bankIndex} aria-label={`Color ${index + 1}: ${entry}`} title={entry} onClick={() => chooseBank(index)}>
              <svg aria-hidden="true" viewBox="0 0 10 10" preserveAspectRatio="none">{entry === "transparent" ? <path d="M0 10 10 0" /> : <rect width="10" height="10" fill={entry} />}</svg>
            </button>)}
          </div>
          <div class="tkr-tile-row"><label for={`${ids}-color`}>Brush color</label>
        <input id={`${ids}-color`} aria-label="Brush color" type="color" value={color} disabled={!canPaint} onInput={(event) => {
          const next = event.currentTarget.value;
          setPaletteChoice("custom");
          setColor(next);
          setTransparentBrush(false);
          setColorBank((current) => current.map((entry, index) => index === bankIndex ? next : entry));
        }} onChange={(event) => {
          const next = event.currentTarget.value;
          setPaletteChoice("custom");
          setColor(next);
          setTransparentBrush(false);
          setColorBank((current) => current.map((entry, index) => index === bankIndex ? next : entry));
        }} /></div>
          <div class="tkr-tile-field"><label for={`${ids}-dos`}>DOS 16 palette</label>
        <select id={`${ids}-dos`} aria-label="DOS 16 palette" value={paletteChoice} disabled={!canPaint} onChange={(event) => {
          const selected = event.currentTarget.value;
          setPaletteChoice(selected);
          if (selected === "transparent") {
            setColorBank((current) => current.map((entry, slot) => slot === bankIndex ? "transparent" : entry));
            setTransparentBrush(true);
            return;
          }
          if (selected === "custom") {
            setColorBank((current) => current.map((entry, slot) => slot === bankIndex ? color : entry));
            setTransparentBrush(false);
            return;
          }
          const index = Number(selected);
          if (!Number.isInteger(index) || index < 0 || index >= 16) return;
          const offset = index * 3;
          const next = `#${Array.from(DOS_PALETTE.slice(offset, offset + 3), (channel) => channel.toString(16).padStart(2, "0")).join("")}`;
          setColor(next);
          setTransparentBrush(false);
          setColorBank((current) => current.map((entry, slot) => slot === bankIndex ? next : entry));
        }}>
          <option value="custom">Custom RGB</option>
          <option value="transparent">Transparent</option>
          {Array.from({ length: 16 }, (_, index) => <option key={index} value={String(index)}>{index}: {DOS_COLOR_LABELS[index]}</option>)}
        </select></div>
        </section> : null}
        {surface === "tile" ? <section aria-label="Tile actions">
          <h3>Tile actions</h3>
          <div class="tkr-tile-actions">
            {active === undefined ? null : <span ref={effectsTrigger}><CommandButton command="tilesetArt.openEffects" aria-expanded={previewOrigin?.kind === "effects"}
              aria-controls={previewOrigin?.kind === "effects" ? `${ids}-preview` : undefined} /></span>}
            {importButton}
            {grabberButton}
            {tileDestination === undefined || active === undefined ? null : <span ref={destinationTrigger}><CommandButton command="tilesetDestination.open" /></span>}
            {active === undefined ? null : <CommandButton command="tilesetArt.clear" />}
            <CommandButton command="tilesetArt.exportIso" />
          </div>
          {active === undefined ? null : <details class="tkr-tile-more">
            <summary>Cut, skew and scroll</summary>
            <div class="tkr-tile-actions">
              <CommandButton command="tilesetArt.cutUpperLeft" /><CommandButton command="tilesetArt.cutUpperRight" /><CommandButton command="tilesetArt.cutLowerLeft" /><CommandButton command="tilesetArt.cutLowerRight" /><CommandButton command="tilesetArt.skewRightWrap" /><CommandButton command="tilesetArt.skewLeftWrap" /><CommandButton command="tilesetArt.skewRightBroken" /><CommandButton command="tilesetArt.skewLeftBroken" />
            </div>
            <div class="tkr-tile-row"><label for={`${ids}-scroll-amount`}>Wrap-scroll pixels</label>
              <input id={`${ids}-scroll-amount`} type="number" min="1" max={String(active.width)} step="1" value={scrollAmountInput} disabled={!canPaint} onInput={(event) => {
                setScrollAmountInput(event.currentTarget.value);
              }} />
            </div>
            <div class="tkr-tile-actions">
              <CommandButton command="tilesetArt.scrollNorth" /><CommandButton command="tilesetArt.scrollSouth" /><CommandButton command="tilesetArt.scrollEast" /><CommandButton command="tilesetArt.scrollWest" />
            </div>
          </details>}
        </section> : null}
        {hasTiles && !readOnly && capabilities.has("folderWrite") ? <p class="tkr-tileset-art-note" role="note">
        <strong>Shared tileset</strong><br />
        Saving updates boards<br />
        Other uses possible
      </p> : null}
        {visitContext === null ? null : <section class="tkr-tileset-art-note" aria-label="Board placement context">
        <p>{visitContext.boardPath} · layer {visitContext.layer + 1} · {visitContext.tileLabel}</p>
        <p>{visitContext.selection === null
          ? `Selected cell: column ${visitContext.focus.x + 1}, row ${visitContext.focus.y + 1}`
          : `Selected cells: columns ${visitContext.selection.x0 + 1}–${visitContext.selection.x1 + 1}, rows ${visitContext.selection.y0 + 1}–${visitContext.selection.y1 + 1}`}</p>
        {visitContext.selection === null ? null : <p>Artwork focus: column {visitContext.focus.x + 1}, row {visitContext.focus.y + 1}</p>}
        <ul>{visitContext.neighbours.map((neighbour) => <li key={`${neighbour.x},${neighbour.y}`}>
          Column {neighbour.x + 1}, row {neighbour.y + 1}: {neighbour.reference ?? "empty"}{neighbour.selected ? " (selected)" : ""}
        </li>)}</ul>
        <h3>Matching placements on this board</h3>
        <p>{visitContext.knownPlacements.count} matching placements in this board. This is not a project-wide use count; RPGCode may construct asset names dynamically.</p>
        {visitContext.knownPlacements.entries.length < visitContext.knownPlacements.count
          ? <p>Showing the first {visitContext.knownPlacements.entries.length} of {visitContext.knownPlacements.count} matching placements.</p>
          : null}
        <ul>{visitContext.knownPlacements.entries.map((placement) => <li key={`${placement.layer},${placement.x},${placement.y}`}>
          Layer {placement.layer + 1}, column {placement.x + 1}, row {placement.y + 1}{placement.selected ? " (selected)" : ""}
        </li>)}</ul>
      </section>}
      </aside>
      <div class={previewOrigin === null ? "tkr-tile-work" : "tkr-tile-work tkr-tileset-art-effect-layout"}>
      {hasTiles ? null : <p class="tkr-tileset-art-empty" role="status">This tileset contains no tiles.</p>}
      {surface === "sheet" ? <TilesetSheetView snapshot={snapshot} tilesetPath={doc.identity.path} {...(browser === undefined ? {} : { browser })} inspector={inspector} tool={tool} tile={selectedTile} selecting={selectingCells}
        onTileFocus={(next) => { setTile(next); setVisitContext(null); }}
        rgba={paintRgba(tool, color, transparentBrush)} enabled={canPaint} onPaint={submitSheet} onSample={(sample) => {
          if (sample[3] === 0) {
            setColorBank((current) => current.map((entry, index) => index === bankIndex ? "transparent" : entry));
            setTransparentBrush(true);
            setPaletteChoice("transparent");
          } else {
            const next = `#${sample.slice(0, 3).map((channel) => channel.toString(16).padStart(2, "0")).join("")}`;
            setColor(next);
            setColorBank((current) => current.map((entry, index) => index === bankIndex ? next : entry));
            setTransparentBrush(false);
            setPaletteChoice("custom");
          }
          chooseTool("pencil");
        }} onOpenTile={(next) => {
          cancelGesture();
          setTile(next);
          setVisitContext(null);
          setCursor({ x: 0, y: 0 });
          setSurface("tile");
        }} /> : null}
      {surface === "tile" && active !== undefined ? <div class="tkr-tile-main">
        <div class="tkr-tile-stage-heading">
          <strong>{documentFileName(doc.identity.path)}</strong>
          <p>Tile {selectedTile + 1} · {active.width} × {active.height} px</p>
          <div class="tkr-tile-stage-view"><label><input type="checkbox" checked={showGrid} onChange={(event) => setShowGrid(event.currentTarget.checked)} /> Pixel grid</label></div>
        </div>
        <div class="tkr-tileset-art-canvas-wrap">
        <canvas
          ref={canvas}
          class="tkr-tileset-art-canvas"
          aria-label="Pixel canvas"
          role="img"
          tabIndex={0}
          aria-disabled={!canPaint}
          aria-describedby={`${ids}-instructions`}
          onPointerDown={(event) => {
            if (!canPaint || event.button !== 0 || active === undefined || gesture.current !== null) return;
            event.currentTarget.focus({ preventScroll: true });
            const point = coordinateAt(event.clientX, event.clientY, active.width, active.height);
            if (tool === "fill" || tool === "replace" || tool === "dropper") {
              setCursor(point);
              applyAt(point.x, point.y);
              return;
            }
            const shaped = isShapeTool(tool);
            const start = shaped && shapeAnchor !== null ? shapeAnchor : [point.x, point.y] as const;
            const current: Gesture = { pointerId: event.pointerId, tile: selectedTile, baseTiles: tiles, tool, rgba: paintRgba(tool, color, transparentBrush), changes: new Set(), startX: start[0], startY: start[1], lastX: point.x, lastY: point.y, lastClientX: event.clientX, lastClientY: event.clientY, moved: false };
            gesture.current = current;
            event.currentTarget.setPointerCapture(event.pointerId);
            stage(current, point.x, point.y);
          }}
          onPointerMove={(event) => {
            const current = gesture.current;
            if (current === null) {
              if (shapeAnchor !== null && active !== undefined) {
                const point = coordinateAt(event.clientX, event.clientY, active.width, active.height);
                setCursor((previous) => previous.x === point.x && previous.y === point.y ? previous : point);
              }
              return;
            }
            if (current.pointerId !== event.pointerId) return;
            if (!canTransform || active === undefined || current.tile !== selectedTile || current.baseTiles !== tiles) {
              cancelGesture();
              return;
            }
            // Scrolling/reflow can emit a pointermove without physical movement.
            if (event.clientX === current.lastClientX && event.clientY === current.lastClientY) return;
            current.lastClientX = event.clientX;
            current.lastClientY = event.clientY;
            const point = coordinateAt(event.clientX, event.clientY, active.width, active.height);
            stage(current, point.x, point.y);
          }}
          onPointerUp={(event) => {
            const current = gesture.current;
            if (current === null || current.pointerId !== event.pointerId) return;
            if (!canTransform || active === undefined || current.tile !== selectedTile || current.baseTiles !== tiles) {
              cancelGesture();
              return;
            }
            const changes: Pixel[] = Array.from(current.changes, (key) => ({
              x: key % active.width,
              y: Math.floor(key / active.width),
              rgba: current.rgba,
            }));
            const shaped = isShapeTool(current.tool);
            const shapeMoved = current.moved;
            gesture.current = null;
            setPreviewVersion((version) => version + 1);
            if (event.currentTarget.hasPointerCapture(event.pointerId)) event.currentTarget.releasePointerCapture(event.pointerId);
            if (shaped && !shapeMoved && shapeAnchor === null) {
              setShapeAnchor([current.startX, current.startY]);
              return;
            }
            if (shaped) setShapeAnchor(null);
            submit(changes, active, submitted.current.begin());
          }}
          onPointerCancel={() => cancelGesture(false)}
          onLostPointerCapture={() => { if (gesture.current !== null) cancelGesture(false); }}
          onBlur={() => cancelGesture(false)}
          onKeyDown={(event) => {
            if (active === undefined) return;
            if (event.key === "Escape" && !event.ctrlKey && !event.metaKey && !event.altKey) {
              if (gesture.current !== null || shapeAnchor !== null) {
                event.preventDefault();
                cancelGesture();
                setShapeAnchor(null);
              }
              return;
            }
            if (gesture.current !== null) {
              if (!event.ctrlKey && !event.metaKey && !event.altKey
                && ["ArrowLeft", "ArrowRight", "ArrowUp", "ArrowDown", " ", "Space", "Spacebar", "Enter"].includes(event.key)) {
                event.preventDefault();
              }
              return;
            }
            if (event.ctrlKey || event.metaKey || event.altKey) return;
            // The focused canvas owns Space and the arrows with or without Shift, so they never scroll the editor pane.
            if (["ArrowLeft", "ArrowRight", "ArrowUp", "ArrowDown", " ", "Space", "Spacebar"].includes(event.key)) event.preventDefault();
            if (event.shiftKey) return;
            const next = event.key === "ArrowLeft" ? { x: Math.max(0, cursor.x - 1), y: cursor.y }
              : event.key === "ArrowRight" ? { x: Math.min(active.width - 1, cursor.x + 1), y: cursor.y }
              : event.key === "ArrowUp" ? { x: cursor.x, y: Math.max(0, cursor.y - 1) }
              : event.key === "ArrowDown" ? { x: cursor.x, y: Math.min(active.height - 1, cursor.y + 1) }
              : null;
            if (next !== null) {
              event.preventDefault();
              setCursor(next);
              return;
            }
            if ((event.key === " " || event.key === "Enter") && canPaint && !event.repeat) {
              event.preventDefault();
              if (tool === "fill" || tool === "replace" || tool === "dropper") applyAt(cursor.x, cursor.y);
              else if (isShapeTool(tool)) {
                if (shapeAnchor === null) setShapeAnchor([cursor.x, cursor.y]);
                else {
                  const rgba = brushRgba(color, transparentBrush);
                  const changes: Pixel[] = tilesetArtGesturePixels(tool, shapeAnchor, [cursor.x, cursor.y], active.width, active.height)
                    .map(([x, y]) => ({ x, y, rgba }));
                  setShapeAnchor(null);
                  submit(changes);
                }
              } else {
                submit([{ x: cursor.x, y: cursor.y, rgba: paintRgba(tool, color, transparentBrush) }]);
              }
            }
          }}
        />
        </div>
        <div class="tkr-tile-stage-footer">
          <details class="tkr-tile-more">
            <summary id={`${ids}-instructions`}>Tile gestures</summary>
            <ul><li>{isShapeTool(tool) ? "Drag a shape" : "Drag to draw"}</li>
              <li>Arrows move</li>{isShapeTool(tool)
                ? <><li>Enter/Space starts shape</li><li>Enter/Space ends shape</li></>
                : <li>Enter/Space applies</li>}<li>Escape cancels</li></ul>
          </details>
          <span>Pixel {cursor.x}, {cursor.y} · {active.width} px tiles</span>
        </div>
      </div> : null}
      {previewOrigin === null ? null : <div id={`${ids}-preview`} class="tkr-tileset-art-effect-panel" ref={previewPanel}>
        {previewOrigin.kind === "effects"
          ? <TilesetArtEffectsPanel id={`${ids}-effect`} tiles={previewOrigin.tiles} tile={previewOrigin.tile}
            stale={stalePreview} busy={!canPaint} applying={applyingPreview.current}
            onApply={(changes) => applyPreview({ type: "paint-tileset-pixels", tile: previewOrigin.tile, changes })} onCancel={closePreview} />
          : previewOrigin.kind === "image"
            ? <TilesetArtImportPanel id={`${ids}-import`} fileName={previewOrigin.fileName} image={previewOrigin.image}
              size={previewOrigin.size} tile={previewOrigin.baseline} replaceSlot={previewOrigin.tile + 1} appendSlot={previewOrigin.appendSlot}
              sourceRevision={previewOrigin.revision} sourceTile={previewOrigin.tile}
              stale={stalePreview} busy={!canImport} applying={applyingPreview.current || destinationPending}
              {...(tileDestination === undefined ? {} : { tileDestination })}
              onPendingChange={reportDestinationPending} onSaved={finishDestination} onApply={applyPreview} onCancel={closePreview} />
            : previewOrigin.kind === "destination"
              ? tileDestination === undefined ? <p role="note">Another-tileset saving is unavailable in this host.</p>
                : <TilesetArtDestinationInspector id={`${ids}-destination`} service={tileDestination} raster={previewOrigin.raster}
                  sourceRevision={previewOrigin.revision} sourceTile={previewOrigin.tile} stale={stalePreview} busy={!canPaint}
                  onPendingChange={reportDestinationPending} onSaved={finishDestination} onCancel={closePreview} />
              : previewOrigin.kind === "grabber" || previewOrigin.kind === "batch-destination"
                ? <>
                  <TileGrabberPanel id={`${ids}-grabber`} image={previewOrigin.image} hidden={previewOrigin.kind !== "grabber"}
                  busy={!canImport} onCancel={closePreview} onReview={(result) => {
                    if (previewOrigin.kind !== "grabber") return;
                    const source = previewOrigin;
                    setPreviewOrigin({ kind: "batch-destination", document: source.document, revision: snapshot.revision, tile: source.tile,
                      image: source.image, items: result.cells.map((cell, index) => ({ width: cell.width, height: cell.height, slot: index + 1, rgba: Array.from(cell.pixels) })) });
                  }} />
                  {previewOrigin.kind !== "batch-destination" ? null
                    : tileDestination === undefined ? <p role="note">Another-tileset saving is unavailable in this host.</p>
                      : <TilesetArtBatchDestinationInspector id={`${ids}-batch-destination`} service={tileDestination} items={previewOrigin.items}
                        sourceRevision={previewOrigin.revision} stale={stalePreview} busy={!canImport}
                        onPendingChange={reportDestinationPending} onSaved={finishBatchDestination} onCancel={closePreview}
                        onBack={() => setPreviewOrigin({ kind: "grabber", document: previewOrigin.document, revision: snapshot.revision,
                          tile: previewOrigin.tile, image: previewOrigin.image })} />}
                </>
                : null}
      </div>}
      </div>
      {surface === "tile" ? <TilesetInspector target={inspector} source={doc.identity.path} onKeyDown={cancelArtworkInteraction}
        selection={active === undefined ? "Nothing selected" : `Tile ${selectedTile + 1} of ${tiles.length}`}
        tileSize={active === undefined ? "—" : `${active.width} × ${active.height} px`}>
        {active === undefined ? null : <>
        <section>
          <h3>Preview</h3>
          <div class="tkr-tileset-art-previews">
          <div role="group" aria-label="1:1 preview">
            <p>1:1 preview</p>
            <canvas ref={oneToOne} aria-label="Tile at 1:1 pixel size" role="img" />
          </div>
          <div role="group" aria-label="Isometric preview">
            <p>Isometric preview</p>
            <canvas ref={isoPreview} aria-label="Isometric tile preview" role="img" />
          </div>
        </div>
        </section>
        <ArtworkRepeatPreview
          source={() => ({ width: active.width, height: active.height, data: active.pixels })}
          version={active}
          rect={[0, 0, active.width, active.height]}
          label={`Tile ${selectedTile + 1}`}
        />
        </>}
      </TilesetInspector> : null}
      </div>
    </CommandScope>
  );
}
