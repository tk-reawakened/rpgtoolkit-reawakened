import type { DecodedTexture, PixelPoint } from "@tk-reawakened/core";
import type { ReadSignal } from "@tk-reawakened/platform-services";
import type { ApplyResult, ArtworkPixelAuthoring, ArtworkPixelBasis, ArtworkPixelEffect, ArtworkPixelEffectHandle, ArtworkPixelOperation, ArtworkPixelPreviewResult, ArtworkPixelRect, ArtworkPixelScope, ArtworkPixelTarget, ArtworkSourceSnapshot, TilesetArtTransformOperation } from "@tk-reawakened/editor-model";
import { defineCommands } from "@tk-reawakened/editor-model";
import { useCallback, useLayoutEffect, useMemo, useRef, useState } from "preact/hooks";
import { ArtworkRepeatPreview } from "./artwork-repeat-preview.tsx";
import { CommandButton, CommandScope, useEditorCommands } from "./command-scope.tsx";

type Artwork = ArtworkSourceSnapshot["artwork"];
type Tool = "select" | "pencil" | "eraser" | "line" | "rectangle" | "rectangle-filled" | "ellipse" | "ellipse-filled" | "fill" | "replace" | "sample" | "move" | "copy";
type Point = readonly [number, number];
type PixelCapture = { readonly basis: ArtworkPixelBasis; readonly target: ArtworkPixelTarget; readonly scope: ArtworkPixelScope; readonly revision: number };
interface PixelEditorProps {
  readonly artwork: Artwork;
  readonly revision: number;
  readonly assetRevision?: number;
  readonly disabled: boolean;
  readonly visible: boolean;
  /** The frame edited, owned by the artwork view so Pixels and Named regions stay on the same frame. */
  readonly frameId: string;
  readonly onFrameChange: (frameId: string) => void;
  readonly authoring: ArtworkPixelAuthoring;
  readonly recipePreview?: { readonly frameId: string; readonly revision: number; readonly assetRevision: number; readonly result: ArtworkPixelPreviewResult } | null;
  readonly submit: (run: () => Promise<ApplyResult>, label: string) => Promise<ApplyResult>;
  readonly onAccepted: (editId: string, label: string) => void;
  readonly onMessage: (message: string) => void;
}
interface Actions {
  readonly setProjection: (projection: "composite" | "cel") => void;
  readonly zoomIn: () => void;
  readonly zoomOut: () => void;
  readonly fit: () => void;
  readonly toggleGrid: () => void;
  readonly grid: boolean;
  readonly toggleRail: () => void;
  readonly railOpen: boolean;
  readonly setScopeMode: (mode: "rectangle" | "cells") => void;
  readonly scrollAmount: number;
  readonly clear: () => void;
  readonly transform: (operation: TilesetArtTransformOperation) => void;
  readonly moveCopy: () => void;
  readonly canMoveCopy: boolean;
  readonly toggleCell: () => void;
  readonly canToggleCell: boolean;
  readonly applyTransform: () => void;
  readonly canApplyTransform: boolean;
  readonly previewing: boolean;
  readonly beginEffect: () => void;
  readonly applyEffect: () => void;
  readonly canApplyEffect: boolean;
  readonly cancelEffect: () => void;
  readonly addLayer: () => void;
  readonly chooseTool: (tool: Tool) => void;
  readonly addBlocker: () => void;
  readonly removeBlocker: () => void;
  readonly canAddBlocker: boolean;
  readonly canRemoveBlocker: boolean;
  readonly applyAtScopeOrigin: () => void;
  readonly canApplyAtScopeOrigin: boolean;
  readonly runParameterChange: () => void;
  readonly runPointerGesture: () => void;
  readonly cancelActive: () => void;
  readonly beginNumericGesture: () => void;
  readonly updateNumericGesture: () => void;
  readonly finishNumericGesture: () => void;
  readonly canUpdateNumericGesture: boolean;
  readonly canFinishNumericGesture: boolean;
}
const COMMANDS = defineCommands<Actions>([
  { id: "artworkPixels.zoomIn", label: "Zoom In", icon: "plus", description: "Enlarge the pixel view without changing the artwork.", category: "View", run: a => a.zoomIn() },
  { id: "artworkPixels.zoomOut", label: "Zoom Out", icon: "minus", description: "Reduce the pixel view without changing the artwork.", category: "View", run: a => a.zoomOut() },
  { id: "artworkPixels.fit", label: "Fit Artwork", icon: "zoom", description: "Fit the artwork to the canvas viewport.", category: "View", run: a => a.fit() },
  { id: "artworkPixels.grid", label: "Toggle Pixel Grid", icon: "grid", description: "Show or hide pixel boundaries without changing the artwork.", category: "View", run: a => a.toggleGrid() },
  { id: "artworkPixels.selectionRail", label: "Toggle Selection and View Rail", description: "Expand or collapse the overview and selection controls.", category: "View", run: a => a.toggleRail() },
  { id: "artworkPixels.select", label: "Select Pixels", icon: "select", description: "Drag to set the exact pixel rectangle scope without editing the artwork.", category: "Edit", keys: "S", run: a => a.chooseTool("select") },
  { id: "artworkPixels.pencil", label: "Pencil", icon: "draw", description: "Draw freehand pixels on the selected frame and layer.", category: "Edit", keys: "P", run: a => a.chooseTool("pencil") },
  { id: "artworkPixels.eraser", label: "Eraser", icon: "erase", description: "Erase pixels from the selected cel.", category: "Edit", keys: "E", run: a => a.chooseTool("eraser") },
  { id: "artworkPixels.line", label: "Line", icon: "line", description: "Draw a straight line in the selected cel.", category: "Edit", keys: "L", run: a => a.chooseTool("line") },
  { id: "artworkPixels.rectangle", label: "Rectangle", icon: "rectangle", description: "Draw an outlined rectangle in the selected cel.", category: "Edit", keys: "R", run: a => a.chooseTool("rectangle") },
  { id: "artworkPixels.rectangleFilled", label: "Filled Rectangle", icon: "rectangleFilled", description: "Draw a filled rectangle in the selected cel.", category: "Edit", keys: "Shift+R", run: a => a.chooseTool("rectangle-filled") },
  { id: "artworkPixels.ellipse", label: "Ellipse", icon: "ellipse", description: "Draw an outlined ellipse in the selected cel.", category: "Edit", keys: "O", run: a => a.chooseTool("ellipse") },
  { id: "artworkPixels.ellipseFilled", label: "Filled Ellipse", icon: "ellipseFilled", description: "Draw a filled ellipse in the selected cel.", category: "Edit", keys: "Shift+O", run: a => a.chooseTool("ellipse-filled") },
  { id: "artworkPixels.fill", label: "Fill", icon: "flood", description: "Fill the connected color area under the pointer.", category: "Edit", keys: "F", run: a => a.chooseTool("fill") },
  { id: "artworkPixels.replace", label: "Replace", icon: "replace", description: "Replace the matching color throughout the scope.", category: "Edit", keys: "Shift+F", run: a => a.chooseTool("replace") },
  { id: "artworkPixels.sample", label: "Sample", icon: "dropper", description: "Sample a pixel from the selected frame and layer.", category: "Edit", keys: "I", run: a => a.chooseTool("sample") },
  { id: "artworkPixels.move", label: "Move", icon: "move", description: "Move the exact selected scope to a destination.", category: "Edit", keys: "M", run: a => a.chooseTool("move") },
  { id: "artworkPixels.copy", label: "Copy", icon: "copy", description: "Copy the exact selected scope to a destination.", category: "Edit", keys: "C", run: a => a.chooseTool("copy") },
  { id: "artworkPixels.clear", label: "Clear", description: "Clear only pixels inside the current scope.", category: "Edit", keys: "Delete", run: a => a.clear() },
  { id: "artworkPixels.addLayer", label: "New Paint Layer", icon: "plus", description: "Add a native paint layer to the artwork source.", category: "Edit", enabled: a => !a.previewing || "Wait for the pixel preview to finish.", run: a => a.addLayer() },
  { id: "artworkPixels.previewEffect", label: "Preview Effect", description: "Prepare a bounded effect preview without changing the artwork.", category: "Edit", run: a => a.beginEffect() },
  { id: "artworkPixels.applyEffect", label: "Apply Effect", description: "Apply the accepted effect preview and preserve its original pixels in a hidden layer.", category: "Edit", enabled: a => a.canApplyEffect || "Prepare a changed effect preview first", run: a => a.applyEffect() },
  { id: "artworkPixels.cancelEffect", label: "Cancel Effect Preview", description: "Cancel the staged effect without changing the original cel.", category: "Edit", run: a => a.cancelEffect() },
  { id: "artworkPixels.addShadowBlocker", label: "Add Shadow Blocker", description: "Add a blocker using pixel coordinates relative to each selected rectangle's top-left corner.", category: "Edit", enabled: a => a.canAddBlocker || "Enter an unused whole-pixel coordinate inside every selected rectangle", run: a => a.addBlocker() },
  { id: "artworkPixels.removeShadowBlocker", label: "Remove Shadow Blocker", description: "Remove the most recently added shadow blocker.", category: "Edit", enabled: a => a.canRemoveBlocker || "Add a shadow blocker first", run: a => a.removeBlocker() },
  { id: "artworkPixels.rotateClockwise", label: "Rotate 90° Clockwise", description: "Rotate the selected pixel scope clockwise.", category: "Edit", run: a => a.transform({ type: "transform", transform: "rotate-90-clockwise" }) },
  { id: "artworkPixels.rotate180", label: "Rotate 180°", description: "Rotate the exact selected pixel scope half a turn.", category: "Edit", run: a => a.transform({ type: "transform", transform: "rotate-180" }) },
  { id: "artworkPixels.rotateCounterclockwise", label: "Rotate 90° Counterclockwise", description: "Rotate the selected pixel scope counterclockwise.", category: "Edit", run: a => a.transform({ type: "transform", transform: "rotate-90-counterclockwise" }) },
  { id: "artworkPixels.mirror", label: "Mirror Horizontally", description: "Mirror the selected pixel scope horizontally.", category: "Edit", run: a => a.transform({ type: "transform", transform: "mirror-horizontal" }) },
  { id: "artworkPixels.flip", label: "Flip Vertically", description: "Flip the selected pixel scope vertically.", category: "Edit", run: a => a.transform({ type: "transform", transform: "flip-vertical" }) },
  { id: "artworkPixels.cornerCut", label: "Cut Upper-Left Corner", description: "Cut the upper-left corner of a square selected scope.", category: "Edit", run: a => a.transform({ type: "transform", transform: "cut-upper-left" }) },
  { id: "artworkPixels.cutUpperRight", label: "Cut Upper-Right Corner", description: "Cut the upper-right corner of a square selected scope.", category: "Edit", run: a => a.transform({ type: "transform", transform: "cut-upper-right" }) },
  { id: "artworkPixels.cutLowerLeft", label: "Cut Lower-Left Corner", description: "Cut the lower-left corner of a square selected scope.", category: "Edit", run: a => a.transform({ type: "transform", transform: "cut-lower-left" }) },
  { id: "artworkPixels.cutLowerRight", label: "Cut Lower-Right Corner", description: "Cut the lower-right corner of a square selected scope.", category: "Edit", run: a => a.transform({ type: "transform", transform: "cut-lower-right" }) },
  { id: "artworkPixels.wrapNorth", label: "Wrap-scroll North", description: "Scroll the selected scope north with wrap-around.", category: "Edit", run: a => a.transform({ type: "scroll", direction: "north", amount: a.scrollAmount }) },
  { id: "artworkPixels.skewRight", label: "Skew Right", description: "Skew the selected square scope right.", category: "Edit", run: a => a.transform({ type: "transform", transform: "skew-right-broken" }) },
  { id: "artworkPixels.skewRightWrap", label: "Skew Right (Wrap)", description: "Skew the selected square scope right with wrap-around.", category: "Edit", run: a => a.transform({ type: "transform", transform: "skew-right-wrap" }) },
  { id: "artworkPixels.skewLeftWrap", label: "Skew Left (Wrap)", description: "Skew the selected square scope left with wrap-around.", category: "Edit", run: a => a.transform({ type: "transform", transform: "skew-left-wrap" }) },
  { id: "artworkPixels.skewLeft", label: "Skew Left", description: "Skew the selected square scope left without wrapping.", category: "Edit", run: a => a.transform({ type: "transform", transform: "skew-left-broken" }) },
  { id: "artworkPixels.scrollSouth", label: "Scroll South", description: "Scroll the selected scope south by the entered amount.", category: "Edit", run: a => a.transform({ type: "scroll", direction: "south", amount: a.scrollAmount }) },
  { id: "artworkPixels.scrollEast", label: "Scroll East", description: "Scroll the selected scope east by the entered amount.", category: "Edit", run: a => a.transform({ type: "scroll", direction: "east", amount: a.scrollAmount }) },
  { id: "artworkPixels.scrollWest", label: "Scroll West", description: "Scroll the selected scope west by the entered amount.", category: "Edit", run: a => a.transform({ type: "scroll", direction: "west", amount: a.scrollAmount }) },
  { id: "artworkPixels.moveCopy", label: "Apply Move or Copy", description: "Apply the move or copy to the selected exact scope.", category: "Edit", enabled: a => a.canMoveCopy || "Choose the Move or Copy tool first", run: a => a.moveCopy() },
  { id: "artworkPixels.toggleCell", label: "Toggle Selected Cell", description: "Add or remove the entered Cell X and Cell Y from the exact selected-cell scope without editing pixels.", category: "Edit", enabled: a => a.canToggleCell || "Enter an in-bounds cell coordinate", run: a => a.toggleCell() },
  { id: "artworkPixels.projectionComposite", label: "Composite Projection", description: "Preview the frame composite without changing the selected cel target.", category: "Edit", run: a => a.setProjection("composite") },
  { id: "artworkPixels.projectionCel", label: "Cel Projection", description: "Preview only the selected cel without changing the pixel target.", category: "Edit", run: a => a.setProjection("cel") },
  { id: "artworkPixels.rectangleScope", label: "Rectangle Scope", description: "Edit the exact numeric rectangle scope.", category: "Edit", run: a => a.setScopeMode("rectangle") },
  { id: "artworkPixels.cellsScope", label: "Selected Cells Scope", description: "Edit only the exact set of selected cells.", category: "Edit", run: a => a.setScopeMode("cells") },
  { id: "artworkPixels.applyTransform", label: "Apply Quarter-turn", description: "Apply the staged 90-degree transform at the selected scope origin.", category: "Edit", enabled: a => a.canApplyTransform || "Stage a quarter-turn first", run: a => a.applyTransform() },
  { id: "artworkPixels.updateParameter", label: "Apply Pixel Control Change", description: "Apply the focused pixel parameter control.", category: "Edit", run: a => a.runParameterChange() },
  { id: "artworkPixels.applyAtScopeOrigin", label: "Apply Selected Tool at Scope Origin", description: "Use the focused drawing tool at the exact numeric scope origin.", category: "Edit", enabled: a => a.canApplyAtScopeOrigin || "Choose a drawing tool and wait for an editable cel preview", run: a => a.applyAtScopeOrigin() },
  { id: "artworkPixels.pointerGesture", label: "Update Pixel Canvas Gesture", description: "Begin, update, finish, or cancel the active pointer gesture.", category: "Edit", run: a => a.runPointerGesture() },
  { id: "artworkPixels.cancelActive", label: "Cancel Pixel Gesture", description: "Cancel the provisional canvas gesture or staged operation.", category: "Edit", keys: "Escape", run: a => a.cancelActive() },
  { id: "artworkPixels.beginNumericGesture", label: "Begin Numeric Gesture", description: "Capture the exact target, revision, and scope for a keyboard-driven gesture.", category: "Edit", run: a => a.beginNumericGesture() },
  { id: "artworkPixels.updateNumericGesture", label: "Update Numeric Gesture", description: "Preview the numeric gesture endpoint without changing pixels.", category: "Edit", enabled: a => a.canUpdateNumericGesture || "Begin a numeric gesture first", run: a => a.updateNumericGesture() },
  { id: "artworkPixels.finishNumericGesture", label: "Finish Numeric Gesture", description: "Apply the keyboard-driven drawing gesture as one accepted operation.", category: "Edit", enabled: a => a.canFinishNumericGesture || "Begin a numeric gesture first", run: a => a.finishNumericGesture() },
]);
const EFFECTS = ["shade", "grayscale", "blur", "motion-blur", "shadow", "texture", "pattern", "overlay"] as const;
function rgbaFromHex(value: string, alpha: number): readonly [number, number, number, number] {
  const hex = value.replace(/^#/, "");
  return [Number.parseInt(hex.slice(0, 2), 16), Number.parseInt(hex.slice(2, 4), 16), Number.parseInt(hex.slice(4, 6), 16), alpha];
}
function rectScope(rect: ArtworkPixelRect, cells: readonly ArtworkPixelRect[], mode: "rectangle" | "cells"): ArtworkPixelScope {
  return mode === "cells" ? { kind: "cells", rects: cells } : { kind: "rectangle", rect };
}
/** The first pixel of the scope and its far corner: the exact cell or rectangle the author selected, never a bounding box of unrelated cells. */
function scopeEnds(scope: ArtworkPixelScope): readonly [Point | null, Point | null] {
  const rects = scope.kind === "rectangle" ? [scope.rect] : scope.rects;
  const first = rects[0], last = rects[rects.length - 1];
  if (first === undefined || last === undefined) return [null, null];
  return [[first[0], first[1]], [last[0] + last[2] - 1, last[1] + last[3] - 1]];
}
/** Below this many screen pixels per artwork pixel a grid would turn the picture solid, so it is not drawn. */
const MIN_GRID_SCALE = 4;
function pointFor(canvas: HTMLCanvasElement, event: PointerEvent): PixelPoint | null {
  const bounds = canvas.getBoundingClientRect();
  if (!bounds.width || !bounds.height) return null;
  const x = Math.floor((event.clientX - bounds.left) * canvas.width / bounds.width);
  const y = Math.floor((event.clientY - bounds.top) * canvas.height / bounds.height);
  return x < 0 || y < 0 || x >= canvas.width || y >= canvas.height ? null : [x, y];
}

export function ArtworkPixelEditor({ artwork, frameId, onFrameChange, revision, assetRevision = 0, disabled, visible, authoring, recipePreview = null, submit, onAccepted, onMessage }: PixelEditorProps) {
  const frame = artwork.frames.find(item => item.id === frameId) ?? artwork.frames[0];
  const [layerId, setLayerId] = useState(artwork.layers[0]?.id ?? "");
  const layer = artwork.layers.find(item => item.id === layerId) ?? artwork.layers[0];
  const [projection, setProjection] = useState<"composite" | "cel">("composite");
  const [zoom, setZoom] = useState<number | null>(null);
  const [grid, setGrid] = useState(false);
  const [railOpen, setRailOpen] = useState(true);
  const [gridId] = useState(() => `tkr-pixel-grid-${globalThis.crypto.randomUUID()}`);
  const [tool, setTool] = useState<Tool>("pencil");
  const [scopeMode, setScopeMode] = useState<"rectangle" | "cells">("rectangle");
  const [scrollAmount, setScrollAmount] = useState(1);
  const [explicitScopeRect, setExplicitScopeRect] = useState<ArtworkPixelRect | null>(null);
  const scopeRect: ArtworkPixelRect = explicitScopeRect ?? [0, 0, artwork.canvas[0], artwork.canvas[1]];
  const [cells, setCells] = useState<readonly ArtworkPixelRect[]>([]);
  const [color, setColor] = useState("#ffffff");
  const [alpha, setAlpha] = useState("255");
  const [preview, setPreview] = useState<{ readonly key: string; readonly picture: DecodedTexture; readonly basis: ArtworkPixelBasis | null } | null>(null);
  const [message, setMessage] = useState("");
  const [effect, setEffect] = useState<typeof EFFECTS[number]>("grayscale");
  const [effectFields, setEffectFields] = useState<Record<string, number>>({ opacity: 50, radius: 1, angle: 0, length: 1, strength: 100, amount: 25, coverage: 50, red: 0, green: 0, blue: 0, seed: 1 });
  const [blockerPoint, setBlockerPoint] = useState<PixelPoint>([0, 0]);
  const [cellPoint, setCellPoint] = useState<PixelPoint>([0, 0]);
  const [overlayOrigin, setOverlayOrigin] = useState<Point | null>(null);
  const [displayScale, setDisplayScale] = useState(0);
  const [overlayFrameId, setOverlayFrameId] = useState(artwork.frames[0]?.id ?? "");
  const [overlayLayerId, setOverlayLayerId] = useState(artwork.layers[0]?.id ?? "");
  const [blockers, setBlockers] = useState<readonly PixelPoint[]>([]);
  const [effectPicture, setEffectPicture] = useState<DecodedTexture | null>(null);
  const [stagedTransform, setStagedTransform] = useState<{ readonly operation: TilesetArtTransformOperation; readonly capture: PixelCapture; readonly destination: ArtworkPixelRect } | null>(null);
  const pendingParameter = useRef<(() => void) | null>(null);
  const endpointTouched = useRef(false);
  const effectHandle = useRef<ArtworkPixelEffectHandle | null>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const overviewRef = useRef<HTMLCanvasElement>(null);
  const effectCanvasRef = useRef<HTMLCanvasElement>(null);
  const previewRequest = useRef<AbortController | null>(null);
  const previewDone = useRef<Promise<void>>(Promise.resolve());
  const sampleRequest = useRef<AbortController | null>(null);
  const effectRequest = useRef<AbortController | null>(null);
  const gesture = useRef<{ readonly pointer: number; readonly target: ArtworkPixelTarget; readonly basis: ArtworkPixelBasis; readonly scope: ArtworkPixelScope; readonly start: Point; readonly points: Point[]; readonly tool: Tool; readonly revision: number; readonly selectionOnly: boolean } | null>(null);
  const pendingPointerGesture = useRef<{ readonly kind: "down" | "move" | "up" | "cancel"; readonly event: PointerEvent } | null>(null);
  const [dragBox, setDragBox] = useState<readonly [number, number, number, number] | null>(null);
  const [destination, setDestination] = useState<Point>([0, 0]);
  const [keyboardEndpoint, setKeyboardEndpoint] = useState<Point>([0, 0]);
  const [busy, setBusy] = useState(false);
  const [previewing, setPreviewing] = useState(false);
  const alive = useRef(true);
  const target = useMemo(() => frame && layer ? { frameId: frame.id, layerId: layer.id } : null, [frame, layer]);
  const activeTarget = useRef(target);
  activeTarget.current = target;
  const previewKey = `${frame?.id ?? ""}\u0000${layer?.id ?? ""}\u0000${projection}\u0000${revision}\u0000${assetRevision}`;
  const activePreview = preview !== null && preview.key === previewKey ? preview : null;
  const activeRecipePreview = projection === "composite" && recipePreview !== null && recipePreview.frameId === frame?.id
    && recipePreview.revision === revision && recipePreview.assetRevision === assetRevision && recipePreview.result.ok
    ? recipePreview.result : null;
  useLayoutEffect(() => {
    if (activeRecipePreview !== null) discardEffect();
  }, [activeRecipePreview]);
  const picture = activeRecipePreview?.picture ?? activePreview?.picture ?? null;
  const basis = activeRecipePreview === null ? activePreview?.basis ?? null : null;
  const selectedRects = scopeMode === "rectangle" ? [scopeRect] : cells;
  let blockerWidth = selectedRects[0]?.[2] ?? 0;
  let blockerHeight = selectedRects[0]?.[3] ?? 0;
  for (let index = 1; index < selectedRects.length; index += 1) {
    blockerWidth = Math.min(blockerWidth, selectedRects[index]![2]);
    blockerHeight = Math.min(blockerHeight, selectedRects[index]![3]);
  }
  const overlayTarget = useMemo(() => artwork.frames.some(item => item.id === overlayFrameId) && artwork.layers.some(item => item.id === overlayLayerId)
    ? { frameId: overlayFrameId, layerId: overlayLayerId } : null, [artwork.frames, artwork.layers, overlayFrameId, overlayLayerId]);
  const getScope = useCallback(() => rectScope(scopeRect, cells, scopeMode), [scopeRect, cells, scopeMode]);
  const load = useCallback(async () => {
    previewRequest.current?.abort();
    const controller = new AbortController(); previewRequest.current = controller;
    setPreview(null);
    if (!visible || !frame) { setPreviewing(false); return; }
    setPreviewing(true);
    try {
      const key = `${frame.id}\u0000${layer?.id ?? ""}\u0000${projection}\u0000${revision}\u0000${assetRevision}`;
      const result = await authoring.preview({ revision, frameId: frame.id, layerId: layer?.id ?? null, projection }, controller.signal as ReadSignal);
      if (!alive.current || controller.signal.aborted) return;
      if (!result.ok) { setMessage(result.message); return; }
      setMessage(""); setPreview({ key, picture: result.picture, basis: result.basis });
    } finally {
      if (alive.current && previewRequest.current === controller) setPreviewing(false);
    }
  }, [authoring, revision, assetRevision, frame?.id, layer?.id, projection, visible]);
  useLayoutEffect(() => { previewDone.current = load(); }, [load]);
  // Small artwork gets a whole-number enlargement so the overview stays readable; large artwork shrinks to fit the rail.
  const overviewFit = picture === null ? 1 : Math.min(160 / picture.w, 128 / picture.h);
  const overviewScale = overviewFit >= 1 ? Math.floor(overviewFit) : overviewFit;
  const overviewWidth = picture === null ? 1 : Math.max(1, Math.round(picture.w * overviewScale));
  const overviewHeight = picture === null ? 1 : Math.max(1, Math.round(picture.h * overviewScale));
  useLayoutEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas || !picture) return;
    canvas.width = picture.w; canvas.height = picture.h;
    const context = canvas.getContext("2d");
    const rgba = picture.rgba.buffer instanceof ArrayBuffer
      ? new Uint8ClampedArray(picture.rgba.buffer, picture.rgba.byteOffset, picture.rgba.byteLength)
      : new Uint8ClampedArray(picture.rgba);
    if (context) {
      context.putImageData(new ImageData(rgba, picture.w, picture.h), 0, 0);
      const overview = overviewRef.current;
      const overviewContext = overview?.getContext("2d");
      if (overview && overviewContext) {
        overviewContext.clearRect(0, 0, overview.width, overview.height);
        overviewContext.imageSmoothingEnabled = false;
        overviewContext.drawImage(canvas, 0, 0, overview.width, overview.height);
      }
    }
  }, [picture]);
  useLayoutEffect(() => {
    const canvas = canvasRef.current;
    if (canvas === null || picture === null || typeof ResizeObserver === "undefined") { setDisplayScale(0); return undefined; }
    const measure = (): void => setDisplayScale(canvas.getBoundingClientRect().width / picture.w);
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(canvas);
    return () => observer.disconnect();
  }, [picture, zoom, visible]);
  useLayoutEffect(() => {
    const canvas = effectCanvasRef.current;
    if (!canvas || !effectPicture) return;
    canvas.width = effectPicture.w; canvas.height = effectPicture.h;
    const rgba = effectPicture.rgba.buffer instanceof ArrayBuffer
      ? new Uint8ClampedArray(effectPicture.rgba.buffer, effectPicture.rgba.byteOffset, effectPicture.rgba.byteLength)
      : new Uint8ClampedArray(effectPicture.rgba);
    canvas.getContext("2d")?.putImageData(new ImageData(rgba, effectPicture.w, effectPicture.h), 0, 0);
  }, [effectPicture]);
  useLayoutEffect(() => () => {
    alive.current = false;
    previewRequest.current?.abort();
    sampleRequest.current?.abort();
    effectRequest.current?.abort();
    cancelGesture();
    if (effectHandle.current) authoring.cancelEffect(effectHandle.current);
  }, [authoring]);
  useLayoutEffect(() => { discardEffect(); setStagedTransform(null); }, [revision, assetRevision]);
  // The frame is shared with the region view, so a change made there also ends provisional work aimed at the old frame.
  useLayoutEffect(() => { cancelGesture(); discardEffect(); setStagedTransform(null); }, [frame?.id]);
  const cancelGesture = (): void => {
    const active = gesture.current;
    gesture.current = null;
    if (active && active.pointer >= 0 && canvasRef.current?.hasPointerCapture(active.pointer)) canvasRef.current.releasePointerCapture(active.pointer);
    sampleRequest.current?.abort();
    setDragBox(null);
  };
  const zoomBy = (factor: number): void => {
    const canvas = canvasRef.current;
    if (canvas === null || picture === null) return;
    cancelGesture();
    const scale = zoom ?? canvas.getBoundingClientRect().width / picture.w;
    setZoom(Math.max(1 / 16, Math.min(64, scale * factor)));
  };
  useLayoutEffect(() => {
    if (visible) return;
    cancelGesture();
    sampleRequest.current?.abort();
    effectRequest.current?.abort();
    discardEffect();
  }, [visible]);
  const context: Actions = {
    zoomIn: () => zoomBy(2),
    zoomOut: () => zoomBy(0.5),
    fit: () => { cancelGesture(); setZoom(null); },
    toggleGrid: () => setGrid(value => !value),
    grid,
    toggleRail: () => setRailOpen(value => !value),
    railOpen,
    chooseTool: next => { cancelGesture(); setStagedTransform(null); discardEffect(); setTool(next); },
    setProjection: next => { cancelGesture(); setStagedTransform(null); discardEffect(); setProjection(next); },
    setScopeMode: next => { cancelGesture(); setStagedTransform(null); discardEffect(); setScopeMode(next); },
    scrollAmount,
    clear: () => void execute({ type: "clear" }),
    transform: operation => stageOrApplyTransform(operation),
    moveCopy: () => { if (tool === "move" || tool === "copy") void execute({ type: tool, destination }); },
    canMoveCopy: (tool === "move" || tool === "copy") && basis !== null && selectedRects.length > 0 && !disabled && !busy,
    toggleCell: () => toggleCellAt(cellPoint),
    canToggleCell: Number.isInteger(cellPoint[0]) && Number.isInteger(cellPoint[1]) && cellPoint[0] >= 0 && cellPoint[1] >= 0
      && cellPoint[0] < artwork.canvas[0] && cellPoint[1] < artwork.canvas[1] && !disabled && !busy,
    applyTransform: () => { void applyStagedTransform(); },
    canApplyTransform: stagedTransform !== null && stagedTransform.destination[0] >= 0 && stagedTransform.destination[1] >= 0
      && stagedTransform.destination[0] + stagedTransform.destination[2] <= artwork.canvas[0]
      && stagedTransform.destination[1] + stagedTransform.destination[3] <= artwork.canvas[1] && !disabled && !busy,
    previewing,
    beginEffect: () => void prepareEffect(),
    applyEffect: () => { if (!disabled && !busy) void acceptEffect(); },
    canApplyEffect: effectHandle.current !== null && !disabled && !busy,
    cancelEffect: discardEffect,
    addLayer: () => void addLayer(),
    addBlocker: () => { discardEffect(); setBlockers(previous => blockers.some(point => point[0] === blockerPoint[0] && point[1] === blockerPoint[1]) ? previous : [...previous, blockerPoint]); },
    removeBlocker: () => { discardEffect(); setBlockers(previous => previous.slice(0, -1)); },
    applyAtScopeOrigin: () => { void applyAtScopeOrigin(); },
    canApplyAtScopeOrigin: tool !== "select" && basis !== null && target !== null && selectedRects.length > 0 && !disabled && !busy,
    canAddBlocker: Number.isInteger(blockerPoint[0]) && Number.isInteger(blockerPoint[1]) && blockerPoint[0] >= 0 && blockerPoint[1] >= 0
      && blockerPoint[0] < blockerWidth && blockerPoint[1] < blockerHeight && !blockers.some(point => point[0] === blockerPoint[0] && point[1] === blockerPoint[1]),
    runParameterChange: () => { const action = pendingParameter.current; pendingParameter.current = null; action?.(); },
    beginNumericGesture: () => beginNumericGesture(),
    updateNumericGesture: () => updateNumericGesture(),
    finishNumericGesture: () => { void finishNumericGesture(); },
    canUpdateNumericGesture: gesture.current?.pointer === -1 && !disabled && !busy,
    canFinishNumericGesture: gesture.current?.pointer === -1 && !disabled && !busy,
    runPointerGesture: () => {
      const pending = pendingPointerGesture.current;
      pendingPointerGesture.current = null;
      if (!pending) return;
      if (pending.kind === "down") pointerDown(pending.event);
      else if (pending.kind === "move") pointerMove(pending.event);
      else finishGesture(pending.event, pending.kind === "cancel");
    },
    cancelActive: () => { cancelGesture(); setStagedTransform(null); discardEffect(); },
    canRemoveBlocker: blockers.length > 0,
  };
  const registry = useEditorCommands(COMMANDS, context);
  const dispatchPointerGesture = (kind: "down" | "move" | "up" | "cancel", event: PointerEvent): void => {
    pendingPointerGesture.current = { kind, event };
    void registry.execute("artworkPixels.pointerGesture");
  };
  const changeParameter = (action: () => void): void => {
    discardEffect();
    pendingParameter.current = action;
    void registry.execute("artworkPixels.updateParameter");
  };
  const notifyResult = async (run: () => Promise<ApplyResult>, label: string): Promise<boolean> => {
    setBusy(true);
    try {
      const result = await run();
      if (!result.ok) { setMessage(result.rejection.message); onMessage(result.rejection.message); return false; }
      onAccepted(result.editId, label);
      setMessage("Pixel edit accepted.");
      return true;
    } catch (error) {
      const detail = error instanceof Error ? error.message : String(error);
      setMessage(detail);
      onMessage(detail);
      return false;
    } finally { if (alive.current) setBusy(false); }
  };
  async function execute(operation: ArtworkPixelOperation, captured?: PixelCapture): Promise<boolean> {
    const basisAtStart = captured?.basis ?? basis;
    const targetAtStart = captured?.target ?? target;
    if (!basisAtStart || !targetAtStart || disabled || busy) return false;
    const scopeAtStart = captured?.scope ?? getScope();
    const label = operation.type === "clear" ? "Clear artwork pixels" : operation.type === "move" ? "Move artwork pixels" : operation.type === "copy" ? "Copy artwork pixels" : operation.type === "transform" ? "Transform artwork pixels" : "Edit native artwork pixels";
    return notifyResult(() => submit(() => authoring.apply({ basis: basisAtStart, target: targetAtStart, scope: scopeAtStart, operation }, new AbortController().signal as ReadSignal), label), label);
  }
  function stageOrApplyTransform(operation: TilesetArtTransformOperation): void {
    const basisAtStart = basis, targetAtStart = target;
    if (!basisAtStart || !targetAtStart || disabled || busy) return;
    const scope = getScope();
    if (operation.type !== "transform" || (operation.transform !== "rotate-90-clockwise" && operation.transform !== "rotate-90-counterclockwise")) {
      setStagedTransform(null);
      void execute({ type: "transform", operation }, { basis: basisAtStart, target: targetAtStart, scope, revision });
      return;
    }
    const rects = scope.kind === "rectangle" ? [scope.rect] : scope.rects;
    if (rects.length === 0) { setMessage("Select at least one cell before transforming."); return; }
    const left = Math.min(...rects.map(rect => rect[0]));
    const top = Math.min(...rects.map(rect => rect[1]));
    const right = Math.max(...rects.map(rect => rect[0] + rect[2]));
    const bottom = Math.max(...rects.map(rect => rect[1] + rect[3]));
    setStagedTransform({ operation, capture: { basis: basisAtStart, target: targetAtStart, scope, revision }, destination: [left, top, bottom - top, right - left] });
  }
  async function applyStagedTransform(): Promise<void> {
    const staged = stagedTransform;
    if (!staged || disabled || busy || staged.capture.revision !== revision) return;
    if (await execute({ type: "transform", operation: staged.operation }, staged.capture)) setStagedTransform(null);
  }
  async function applyAtScopeOrigin(): Promise<void> {
    if (!basis || !target || disabled || busy) return;
    const [origin, far] = scopeEnds(getScope());
    if (origin === null || far === null) { setMessage("Select at least one cell before using the selected tool."); return; }
    const point: Point = origin;
    const end: Point = far;
    if (tool === "sample") {
      const result = await authoring.sample({ basis, target, point }, new AbortController().signal as ReadSignal);
      if (!result.ok) { setMessage(result.message); return; }
      setColor(`#${result.rgba.slice(0,3).map(value => value.toString(16).padStart(2,"0")).join("")}`);
      setAlpha(String(result.rgba[3]));
    } else if (tool === "move" || tool === "copy") setDestination(point);
    else if (tool === "pencil" || tool === "eraser") {
      await execute({ type: "stroke", tool, points: [point], rgba: tool === "eraser" ? [0,0,0,0] : rgbaFromHex(color, Number(alpha)) });
    } else if (tool === "fill" || tool === "replace") await execute({ type: tool, seed: point, rgba: rgbaFromHex(color, Number(alpha)) });
    else if (tool !== "select") await execute({ type: "shape", tool, start: point, end, rgba: rgbaFromHex(color, Number(alpha)) });
  }
  function beginNumericGesture(): void {
    if (!basis || !target || disabled || busy) return;
    cancelGesture();
    setStagedTransform(null);
    discardEffect();
    const scope = getScope();
    const [start, end] = scopeEnds(scope);
    if (start === null || end === null) { setMessage("Select at least one cell before beginning a numeric gesture."); return; }
    gesture.current = { pointer: -1, target, basis, scope, start, points: [start], tool, revision, selectionOnly: false };
    // The endpoint is the author's to enter; default it to the scope's far corner only until they have.
    if (!endpointTouched.current) setKeyboardEndpoint(end);
    setDragBox([start[0], start[1], 1, 1]);
  }
  function updateNumericGesture(): void {
    const current = gesture.current;
    if (!current || current.pointer !== -1) return;
    const end = keyboardEndpoint;
    const previous = current.points[current.points.length - 1];
    if (!previous || previous[0] !== end[0] || previous[1] !== end[1]) current.points.push(end);
    if (current.tool === "move" || current.tool === "copy") setDestination(end);
    setDragBox([Math.min(current.start[0], end[0]), Math.min(current.start[1], end[1]), Math.abs(current.start[0] - end[0]) + 1, Math.abs(current.start[1] - end[1]) + 1]);
  }
  async function finishNumericGesture(): Promise<void> {
    const current = gesture.current;
    if (!current || current.pointer !== -1 || disabled || busy) return;
    const end = keyboardEndpoint;
    gesture.current = null;
    setDragBox(null);
    if (current.tool === "sample") {
      const result = await authoring.sample({ basis: current.basis, target: current.target, point: end }, new AbortController().signal as ReadSignal);
      if (!result.ok) { setMessage(result.message); return; }
      setColor(`#${result.rgba.slice(0,3).map(value => value.toString(16).padStart(2,"0")).join("")}`);
      setAlpha(String(result.rgba[3]));
    } else if (current.tool === "select") {
      setExplicitScopeRect([Math.min(current.start[0], end[0]), Math.min(current.start[1], end[1]), Math.abs(current.start[0] - end[0]) + 1, Math.abs(current.start[1] - end[1]) + 1]);
      setScopeMode("rectangle");
    } else if (current.tool === "move" || current.tool === "copy") {
      await execute({ type: current.tool, destination: end }, current);
    } else if (current.tool === "pencil" || current.tool === "eraser") {
      const last = current.points[current.points.length - 1];
      const points = last !== undefined && last[0] === end[0] && last[1] === end[1] ? current.points : [...current.points, end];
      await execute({ type: "stroke", tool: current.tool, points, rgba: current.tool === "eraser" ? [0,0,0,0] : rgbaFromHex(color, Number(alpha)) }, current);
    } else if (current.tool === "fill" || current.tool === "replace") {
      await execute({ type: current.tool, seed: current.start, rgba: rgbaFromHex(color, Number(alpha)) }, current);
    } else {
      await execute({ type: "shape", tool: current.tool, start: current.start, end, rgba: rgbaFromHex(color, Number(alpha)) }, current);
    }
  }
  function toggleCellAt(point: Point): void {
    if (disabled || busy) return;
    cancelGesture();
    setStagedTransform(null);
    discardEffect();
    setScopeMode("cells");
    setCells(previous => previous.some(rect => rect[0] === point[0] && rect[1] === point[1])
      ? previous.filter(rect => rect[0] !== point[0] || rect[1] !== point[1])
      : [...previous, [point[0], point[1], 1, 1]]);
  }
  async function addLayer(): Promise<void> {
    if (disabled || busy) return;
    // A click that raced a selection change can arrive before the disabled state paints: wait for the in-flight
    // preview to release the authoring lease instead of letting addLayer be refused as busy (#4783).
    await previewDone.current.catch(() => undefined);
    if (disabled || busy) return;
    const id = `paint-${globalThis.crypto.randomUUID()}`;
    const accepted = await notifyResult(() => submit(() => authoring.addLayer({ revision, layerId: id, name: "Paint layer" }, new AbortController().signal as ReadSignal), "Add paint layer"), "Add paint layer");
    if (accepted) setLayerId(id);
  }
  async function prepareEffect(): Promise<void> {
    if (!basis || !target || disabled || busy) return;
    const capturedBasis = basis;
    const capturedTarget = target;
    const sourceScope = getScope();
    let selected: ArtworkPixelEffect;
    switch (effect) {
      case "shade": selected = { kind: "shade", red: effectFields.red ?? 0, green: effectFields.green ?? 0, blue: effectFields.blue ?? 0 }; break;
      case "grayscale": selected = { kind: "grayscale" }; break;
      case "blur": selected = { kind: "blur", radius: effectFields.radius ?? 1 }; break;
      case "motion-blur": selected = { kind: "motion-blur", angle: effectFields.angle ?? 0, length: effectFields.length ?? 1 }; break;
      case "shadow": selected = { kind: "shadow", angle: effectFields.angle ?? 0, length: effectFields.length ?? 1, strength: effectFields.strength ?? 100, blockers }; break;
      case "texture": selected = { kind: "texture", seed: effectFields.seed ?? 1, amount: effectFields.amount ?? 25 }; break;
      case "pattern": selected = { kind: "pattern", coverage: effectFields.coverage ?? 50 }; break;
      default: {
        if (!overlayTarget) { setMessage("Choose an overlay source frame and layer."); return; }
        const destinations = sourceScope.kind === "rectangle" ? [sourceScope.rect] : sourceScope.rects;
        const first = destinations[0];
        if (!first || destinations.some(rect => rect[2] !== first[2] || rect[3] !== first[3])) {
          setMessage("Overlay needs every selected area to be the same size; select equal-sized cells or one rectangle.");
          return;
        }
        const origin = overlayOrigin ?? [first[0], first[1]] as const;
        selected = { kind: "overlay", source: { target: overlayTarget, scope: { kind: "rectangle", rect: [origin[0], origin[1], first[2], first[3]] } }, opacity: effectFields.opacity ?? 50 };
      }
    }
    effectRequest.current?.abort();
    discardEffect();
    const controller = new AbortController();
    effectRequest.current = controller;
    setBusy(true);
    try {
      const result = await authoring.prepareEffect({ basis: capturedBasis, target: capturedTarget, scope: sourceScope, projection, effect: selected, backupLayerId: `original-${globalThis.crypto.randomUUID()}`, backupLayerName: "Effect original" }, controller.signal as ReadSignal);
      if (controller.signal.aborted) { if (result.ok && result.handle) authoring.cancelEffect(result.handle); return; }
      if (!result.ok) { setMessage(result.message); return; }
      effectHandle.current = result.handle; setEffectPicture(result.picture);
      setMessage(result.handle ? "Effect preview ready. The original cel remains unchanged until Apply." : "Effect produced no change.");
    } catch (error) { if (!controller.signal.aborted) setMessage(error instanceof Error ? error.message : String(error)); }
    finally {
      if (effectRequest.current === controller) effectRequest.current = null;
      if (alive.current) setBusy(false);
    }
  }
  async function acceptEffect(): Promise<void> {
    const handle = effectHandle.current;
    if (!handle) return;
    effectHandle.current = null; setEffectPicture(null);
    setBusy(true);
    try {
      const result = await submit(() => authoring.applyEffect(handle, new AbortController().signal as ReadSignal), "Apply artwork effect");
      if (!result.ok) { setMessage(result.rejection.message); return; }
      onAccepted(result.editId, "Apply artwork effect");
      setMessage("Effect applied with hidden original.");
    } finally { if (alive.current) setBusy(false); }
  }
  function discardEffect(): void {
    const hadPreview = effectRequest.current !== null || effectHandle.current !== null || effectPicture !== null;
    effectRequest.current?.abort();
    effectRequest.current = null;
    if (effectHandle.current) authoring.cancelEffect(effectHandle.current);
    effectHandle.current = null;
    setEffectPicture(null);
    if (hadPreview) setMessage("Effect preview cancelled.");
  }
  function updateScopeAxis(index: number, value: number): void {
    discardEffect();
    setStagedTransform(null);
    setExplicitScopeRect(previous => {
      const next: ArtworkPixelRect = previous ?? [0, 0, artwork.canvas[0], artwork.canvas[1]];
      return next.map((coordinate, axis) => axis === index ? value : coordinate) as unknown as ArtworkPixelRect;
    });
  }
  function updateEffectField(key: string, value: number): void {
    discardEffect();
    setEffectFields(previous => ({ ...previous, [key]: value }));
  }
  const pointerDown = (event: PointerEvent): void => {
    if (disabled || busy || event.button !== 0 || !target || !basis || !canvasRef.current) return;
    const point = pointFor(canvasRef.current, event); if (!point) return;
    const selectionOnly = scopeMode === "cells" && (event.shiftKey || event.ctrlKey || event.metaKey);
    const captured = { pointer: event.pointerId, target, basis, scope: getScope(), start: point, points: [point], tool, revision, selectionOnly };
    gesture.current = captured;
    // Capture first so a release outside the canvas still finishes or cancels this gesture.
    try { canvasRef.current.setPointerCapture(event.pointerId); }
    catch (error) {
      gesture.current = null;
      setMessage(error instanceof Error ? error.message : String(error));
      return;
    }
    discardEffect();
    setStagedTransform(null);
    if (selectionOnly) {
      const cell: ArtworkPixelRect = [point[0], point[1], 1, 1];
      setCells(previous => previous.some(rect => rect[0] === cell[0] && rect[1] === cell[1]) ? previous.filter(rect => rect[0] !== cell[0] || rect[1] !== cell[1]) : [...previous, cell]);
    }
    else if (tool === "sample") {
      sampleRequest.current?.abort();
      const controller = new AbortController();
      sampleRequest.current = controller;
      void authoring.sample({ basis, target, point }, controller.signal as ReadSignal).then(result => {
        if (controller.signal.aborted || activeTarget.current !== target) return;
        if (!result.ok) { setMessage(result.message); return; }
        setColor(`#${result.rgba.slice(0,3).map(v => v.toString(16).padStart(2,"0")).join("")}`);
        setAlpha(String(result.rgba[3]));
      });
    } else if (tool === "fill" || tool === "replace") void execute({ type: tool, seed: point, rgba: rgbaFromHex(color, Number(alpha)) }, captured);
    else if (tool === "move" || tool === "copy") setDestination(point);
    if (!selectionOnly) setDragBox([point[0], point[1], 1, 1]);
  };
  const pointerMove = (event: PointerEvent): void => {
    const current = gesture.current; if (!current || current.pointer !== event.pointerId || !canvasRef.current) return;
    const point = pointFor(canvasRef.current, event); if (!point) return;
    if (current.selectionOnly) return;
    const lastPoint = current.points[current.points.length - 1];
    if (!lastPoint || lastPoint[0] !== point[0] || lastPoint[1] !== point[1]) current.points.push(point);
    if (current.tool === "move" || current.tool === "copy") setDestination(point);
    else setDragBox([Math.min(current.start[0], point[0]), Math.min(current.start[1], point[1]), Math.abs(current.start[0]-point[0])+1, Math.abs(current.start[1]-point[1])+1]);
  };
  const finishGesture = (event: PointerEvent, cancelled = false): void => {
    const current = gesture.current; if (!current || current.pointer !== event.pointerId) return;
    if (cancelled) { gesture.current = null; sampleRequest.current?.abort(); setDragBox(null); return; }
    // A release outside the canvas keeps the last in-canvas point rather than dropping or widening the gesture.
    const point = canvasRef.current ? pointFor(canvasRef.current, event) : null;
    if (point) {
      const lastPoint = current.points[current.points.length - 1];
      if (!lastPoint || lastPoint[0] !== point[0] || lastPoint[1] !== point[1]) current.points.push(point);
    }
    const end = current.points[current.points.length - 1] ?? current.start;
    gesture.current = null; setDragBox(null);
    if (canvasRef.current?.hasPointerCapture(event.pointerId)) canvasRef.current.releasePointerCapture(event.pointerId);
    if (current.selectionOnly) return;
    if (current.tool === "select") {
      setExplicitScopeRect([Math.min(current.start[0], end[0]), Math.min(current.start[1], end[1]), Math.abs(current.start[0] - end[0]) + 1, Math.abs(current.start[1] - end[1]) + 1]);
      setScopeMode("rectangle");
    }
    else if (current.tool === "pencil" || current.tool === "eraser") void execute({ type: "stroke", tool: current.tool, points: current.points, rgba: current.tool === "eraser" ? [0,0,0,0] : rgbaFromHex(color, Number(alpha)) }, current);
    else if (["line", "rectangle", "rectangle-filled", "ellipse", "ellipse-filled"].includes(current.tool)) void execute({ type: "shape", tool: current.tool as Extract<ArtworkPixelOperation,{type:"shape"}>["tool"], start: current.start, end, rgba: rgbaFromHex(color, Number(alpha)) }, current);
  };
  const targetChange = (next: string, choose: (value: string) => void): void => {
    cancelGesture();
    setStagedTransform(null);
    discardEffect(); choose(next);
  };
  const texture = picture;
  const previewRect = selectedRects.length === 0 ? null : selectedRects.reduce((bounds, rect) => [
    Math.min(bounds[0], rect[0]),
    Math.min(bounds[1], rect[1]),
    Math.max(bounds[0] + bounds[2], rect[0] + rect[2]) - Math.min(bounds[0], rect[0]),
    Math.max(bounds[1] + bounds[3], rect[1] + rect[3]) - Math.min(bounds[1], rect[1]),
  ] as const, selectedRects[0]!);
  const previewLabel = scopeMode === "rectangle"
    ? `Selected rectangle ${previewRect?.[2] ?? 0} by ${previewRect?.[3] ?? 0} pixels`
    : `Bounding rectangle of ${selectedRects.length} selected cell${selectedRects.length === 1 ? "" : "s"}; gaps are not selected`;
  const anchor = selectedRects.length === 0 ? [0, 0] as const : selectedRects.reduce((origin, rect) => [Math.min(origin[0], rect[0]), Math.min(origin[1], rect[1])] as const, [Number.MAX_SAFE_INTEGER, Number.MAX_SAFE_INTEGER] as const);
  return <CommandScope commands={registry} class="tkr-artwork-pixel-editor" aria-label="Native pixel editor" hidden={!visible}>
    <div class="tkr-artwork-pixel-toolbar" role="toolbar" aria-label="Native pixel tools">
      <div class="tkr-artwork-pixel-targets" role="group" aria-label="Pixel target and projection">
      <label>Frame <select value={frame?.id ?? ""} disabled={disabled} onChange={event => { const value = event.currentTarget.value; changeParameter(() => targetChange(value, onFrameChange)); }}>{artwork.frames.map(item => <option value={item.id}>{item.name}</option>)}</select></label>
      <label>Layer <select value={layer?.id ?? ""} disabled={disabled} onChange={event => { const value = event.currentTarget.value; changeParameter(() => targetChange(value, setLayerId)); }}>{artwork.layers.map(item => <option value={item.id}>{item.name}</option>)}</select></label>
      <CommandButton command="artworkPixels.addLayer" display="icon" />
      <label>Projection <select value={projection} onChange={event => { const value = event.currentTarget.value as "composite" | "cel"; changeParameter(() => context.setProjection(value)); }}>{["composite", "cel"].map(value => <option value={value}>{value === "composite" ? "Composite" : "Cel"}</option>)}</select></label>
      </div>
      <div class="tkr-artwork-pixel-tool-buttons" role="group" aria-label="Drawing tools">
      {(["select","pencil","eraser","line","rectangle","rectangleFilled","ellipse","ellipseFilled","fill","replace","sample","move","copy"] as const).map(name => {
        const toolName = name === "rectangleFilled" ? "rectangle-filled" : name === "ellipseFilled" ? "ellipse-filled" : name;
        return <CommandButton command={`artworkPixels.${name}`} display="icon" aria-pressed={tool === toolName} />;
      })}
      </div>
    </div>
    <p class="tkr-artwork-pixel-hint">Select Pixels drags the exact scope without editing. Toggle Selected Cell, or Shift-click in Selected cells, adds exact cells. Esc cancels a gesture.</p>
    <div class="tkr-artwork-pixel-stage">
      <div class="tkr-artwork-pixel-canvas-wrap" data-pixel-mode="pixels" data-pixel-tool={tool}>
        {texture ? <div class="tkr-artwork-pixel-surface" style={{ width: zoom === null ? `min(100%, ${Math.max(160, texture.w * 20)}px)` : `${texture.w * zoom}px`, aspectRatio: `${texture.w} / ${texture.h}` }}>
          <canvas ref={canvasRef} class="tkr-artwork-pixel-canvas" tabIndex={0} aria-label={`Pixel canvas for ${frame?.name ?? "frame"}, ${layer?.name ?? "layer"}`} onPointerDown={event => dispatchPointerGesture("down", event)} onPointerMove={event => dispatchPointerGesture("move", event)} onPointerUp={event => dispatchPointerGesture("up", event)} onPointerCancel={event => dispatchPointerGesture("cancel", event)} onLostPointerCapture={event => dispatchPointerGesture("cancel", event)} onKeyDown={event => { if (event.key === "Escape") { event.preventDefault(); void registry.execute("artworkPixels.cancelActive"); } }} />
          <svg class="tkr-artwork-pixel-overlay" viewBox={`0 0 ${texture.w} ${texture.h}`} aria-hidden="true" preserveAspectRatio="none">
            {grid && displayScale >= MIN_GRID_SCALE && <>
              <defs><pattern id={gridId} width="1" height="1" patternUnits="userSpaceOnUse"><path d="M1 0H0V1" class="tkr-artwork-pixel-grid-line" /></pattern></defs>
              <rect class="tkr-artwork-pixel-grid" width={texture.w} height={texture.h} fill={`url(#${gridId})`} />
            </>}
            {(frame?.regions ?? []).map(({ rect }) => <rect class="tkr-artwork-pixel-region-context" x={rect[0]} y={rect[1]} width={rect[2]} height={rect[3]} />)}
            {selectedRects.map(rect => <rect class="tkr-artwork-pixel-selection" x={rect[0]} y={rect[1]} width={rect[2]} height={rect[3]} />)}
            {dragBox && <rect class="tkr-artwork-pixel-gesture" x={dragBox[0]} y={dragBox[1]} width={dragBox[2]} height={dragBox[3]} />}
            {(tool === "move" || tool === "copy") && selectedRects.map(rect => <rect class="tkr-artwork-pixel-gesture" x={destination[0] + rect[0] - anchor[0]} y={destination[1] + rect[1] - anchor[1]} width={rect[2]} height={rect[3]} />)}
            {stagedTransform && <rect class="tkr-artwork-pixel-transform-destination" x={stagedTransform.destination[0]} y={stagedTransform.destination[1]} width={stagedTransform.destination[2]} height={stagedTransform.destination[3]} />}
          </svg>
        </div> : <p>Pixel preview unavailable.</p>}
      </div>
      <section class="tkr-artwork-pixel-rail" aria-label="Selection and view">
        <CommandButton command="artworkPixels.selectionRail" aria-expanded={railOpen}>Selection and view</CommandButton>
        <div class="tkr-artwork-pixel-rail-content" hidden={!railOpen}>
          {texture && <div class="tkr-artwork-pixel-overview" style={{ width: `min(100%, ${overviewWidth}px)`, aspectRatio: `${overviewWidth} / ${overviewHeight}` }}>
            <canvas ref={overviewRef} width={overviewWidth} height={overviewHeight} role="img" aria-label="Artwork overview" />
            <svg viewBox={`0 0 ${texture.w} ${texture.h}`} aria-hidden="true" preserveAspectRatio="none">
              {selectedRects.map(rect => <rect class="tkr-artwork-pixel-overview-selection" x={rect[0]} y={rect[1]} width={rect[2]} height={rect[3]} />)}
            </svg>
          </div>}
          <div class="tkr-artwork-pixel-view-tools" role="group" aria-label="Canvas view">
            <CommandButton command="artworkPixels.zoomOut" display="icon" />
            <CommandButton command="artworkPixels.zoomIn" display="icon" />
            <CommandButton command="artworkPixels.fit" display="icon" aria-pressed={zoom === null} />
            <CommandButton command="artworkPixels.grid" display="icon" aria-pressed={grid} />
            <output>{zoom === null ? "Fit" : `${Math.round(zoom * 100)}%`}</output>
          </div>
      <div class="tkr-artwork-pixel-controls">
        <label>Scope <select value={scopeMode} onChange={event => { const value = event.currentTarget.value as "rectangle" | "cells"; changeParameter(() => context.setScopeMode(value)); }}><option value="rectangle">Exact rectangle</option><option value="cells">Selected cells</option></select></label>
        {(["X","Y","Width","Height"] as const).map((label,index) => <label>{label}<input type="number" min={index < 2 ? 0 : 1} value={scopeRect[index]} onInput={event => { const value = Number(event.currentTarget.value); changeParameter(() => updateScopeAxis(index, value)); }} /></label>)}
        <label>Cell X <input type="number" min="0" max={artwork.canvas[0] - 1} value={cellPoint[0]} onInput={event => { const value = Number(event.currentTarget.value); changeParameter(() => setCellPoint([value, cellPoint[1]])); }} /></label>
        <label>Cell Y <input type="number" min="0" max={artwork.canvas[1] - 1} value={cellPoint[1]} onInput={event => { const value = Number(event.currentTarget.value); changeParameter(() => setCellPoint([cellPoint[0], value])); }} /></label>
        <CommandButton command="artworkPixels.toggleCell" />
        <label>Color <input type="color" value={color} onInput={event => { const value = event.currentTarget.value; changeParameter(() => setColor(value)); }} /></label>
        <label>Alpha <input type="number" min="0" max="255" value={alpha} onInput={event => { const value = event.currentTarget.value; changeParameter(() => setAlpha(value)); }} /></label>
        <CommandButton command="artworkPixels.applyAtScopeOrigin">Use selected tool at scope origin</CommandButton>
        {stagedTransform && <CommandButton command="artworkPixels.applyTransform">Apply quarter-turn</CommandButton>}
        <details class="tkr-artwork-pixel-advanced"><summary>Transforms and scrolling</summary>
        <div class="tkr-artwork-pixel-actions">
          <CommandButton command="artworkPixels.rotateClockwise" />
          <CommandButton command="artworkPixels.rotateCounterclockwise" />
          <CommandButton command="artworkPixels.mirror" />
          <CommandButton command="artworkPixels.flip" />
          <CommandButton command="artworkPixels.rotate180" />
          <CommandButton command="artworkPixels.cornerCut" />
          <CommandButton command="artworkPixels.cutUpperRight" />
          <CommandButton command="artworkPixels.cutLowerLeft" />
          <CommandButton command="artworkPixels.cutLowerRight" />
          <CommandButton command="artworkPixels.wrapNorth" />
          <CommandButton command="artworkPixels.skewRight" />
          <CommandButton command="artworkPixels.skewRightWrap" />
          <CommandButton command="artworkPixels.skewLeftWrap" />
          <CommandButton command="artworkPixels.skewLeft" />
          <label>Scroll amount <input type="number" min="1" value={scrollAmount} onInput={event => { const value = Number(event.currentTarget.value); changeParameter(() => setScrollAmount(value)); }} /></label>
          <CommandButton command="artworkPixels.scrollSouth" />
          <CommandButton command="artworkPixels.scrollEast" />
          <CommandButton command="artworkPixels.scrollWest" />
        </div>
        </details>
        <label>Destination X <input type="number" value={destination[0]} onInput={event => { const value = Number(event.currentTarget.value); changeParameter(() => setDestination([value,destination[1]])); }} /></label>
        <label>Destination Y <input type="number" value={destination[1]} onInput={event => { const value = Number(event.currentTarget.value); changeParameter(() => setDestination([destination[0],value])); }} /></label>
        <CommandButton command="artworkPixels.moveCopy">Apply Move or Copy</CommandButton>
        <CommandButton command="artworkPixels.clear">Clear scope</CommandButton>
      </div>
      <details class="tkr-artwork-pixel-advanced">
        <summary>Keyboard gesture</summary>
        <label>Endpoint X <input type="number" min="0" max={artwork.canvas[0] - 1} value={keyboardEndpoint[0]} onInput={event => { const value = Number(event.currentTarget.value); changeParameter(() => { endpointTouched.current = true; setKeyboardEndpoint([value, keyboardEndpoint[1]]); }); }} /></label>
        <label>Endpoint Y <input type="number" min="0" max={artwork.canvas[1] - 1} value={keyboardEndpoint[1]} onInput={event => { const value = Number(event.currentTarget.value); changeParameter(() => { endpointTouched.current = true; setKeyboardEndpoint([keyboardEndpoint[0], value]); }); }} /></label>
        <CommandButton command="artworkPixels.beginNumericGesture" />
        <CommandButton command="artworkPixels.updateNumericGesture" />
        <CommandButton command="artworkPixels.finishNumericGesture" />
      </details>
      <details class="tkr-artwork-pixel-advanced"><summary>Effects</summary>
      <section aria-label="Pixel effects">
        <h3>Effects</h3>
        <div class="tkr-artwork-pixel-controls">
          <label>Effect <select value={effect} onChange={event => { const value = event.currentTarget.value as typeof effect; changeParameter(() => setEffect(value)); }}>{EFFECTS.map(value => <option value={value}>{value}</option>)}</select></label>
          {effect === "overlay" && <>
            <label>Overlay source frame <select value={overlayFrameId} onChange={event => { const value = event.currentTarget.value; changeParameter(() => setOverlayFrameId(value)); }}>{artwork.frames.map(item => <option value={item.id}>{item.name}</option>)}</select></label>
            <label>Overlay source layer <select value={overlayLayerId} onChange={event => { const value = event.currentTarget.value; changeParameter(() => setOverlayLayerId(value)); }}>{artwork.layers.map(item => <option value={item.id}>{item.name}</option>)}</select></label>
            <label>Overlay source X <input type="number" min="0" value={overlayOrigin?.[0] ?? selectedRects[0]?.[0] ?? 0} onInput={event => { const value = Number(event.currentTarget.value); changeParameter(() => setOverlayOrigin([value, overlayOrigin?.[1] ?? selectedRects[0]?.[1] ?? 0])); }} /></label>
            <label>Overlay source Y <input type="number" min="0" value={overlayOrigin?.[1] ?? selectedRects[0]?.[1] ?? 0} onInput={event => { const value = Number(event.currentTarget.value); changeParameter(() => setOverlayOrigin([overlayOrigin?.[0] ?? selectedRects[0]?.[0] ?? 0, value])); }} /></label>
          </>}
          {(effect === "shade" ? ["red","green","blue"] : effect === "blur" ? ["radius"] : effect === "motion-blur" ? ["angle","length"] : effect === "shadow" ? ["angle","length","strength"] : effect === "texture" ? ["seed","amount"] : effect === "pattern" ? ["coverage"] : ["opacity"]).map(key => <label>{key}<input type="number" value={effectFields[key]} onInput={event => { const value = Number(event.currentTarget.value); changeParameter(() => updateEffectField(key,value)); }} /></label>)}
          {effect === "shadow" && <>
            <p>Blockers use pixels relative to the top-left corner of each selected rectangle, not the canvas.</p>
            <label>Blocker local X <input type="number" min="0" max={blockerWidth - 1} disabled={selectedRects.length === 0} value={blockerPoint[0]} onInput={event => { const value = Number(event.currentTarget.value); changeParameter(() => setBlockerPoint([value, blockerPoint[1]])); }} /></label>
            <label>Blocker local Y <input type="number" min="0" max={blockerHeight - 1} disabled={selectedRects.length === 0} value={blockerPoint[1]} onInput={event => { const value = Number(event.currentTarget.value); changeParameter(() => setBlockerPoint([blockerPoint[0], value])); }} /></label>
            <CommandButton command="artworkPixels.addShadowBlocker" />
            <CommandButton command="artworkPixels.removeShadowBlocker" />
            <output>{blockers.map(([x, y]) => `(${x}, ${y})`).join(" · ") || "No blockers"}</output>
          </>}
        </div>
        <div class="tkr-artwork-pixel-actions"><CommandButton command="artworkPixels.previewEffect" /><CommandButton command="artworkPixels.applyEffect" /><CommandButton command="artworkPixels.cancelEffect" /></div>
        {effectPicture && <figure><figcaption>Staged output — original cel is untouched until Apply</figcaption><canvas class="tkr-artwork-pixel-effect-preview" ref={effectCanvasRef} /></figure>}
      </section>
      </details>
        </div>
      </section>
    </div>
    {visible && <ArtworkRepeatPreview source={() => canvasRef.current} version={texture} rect={texture === null ? null : previewRect} label={previewLabel} />}
    {(message || (texture === null && !disabled)) && <p class="tkr-artwork-pixel-status" role="status">{message}</p>}
  </CommandScope>;
}
