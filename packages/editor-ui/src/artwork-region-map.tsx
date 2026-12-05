import { defineCommands, planNativeRegionBrushLayout, unusableName, type ArtworkSourceSnapshot } from "@tk-reawakened/editor-model";
import type { ComponentChildren } from "preact";
import { useLayoutEffect, useMemo, useRef, useState } from "preact/hooks";
import { CommandButton, CommandScope, useEditorCommands } from "./command-scope.tsx";
import { ArtworkRepeatPreview } from "./artwork-repeat-preview.tsx";
import { useArtworkPixelCanvases, useArtworkPreview, type ArtworkFramePreview } from "./artwork-pixel-preview.tsx";

type Artwork = ArtworkSourceSnapshot["artwork"];
type MapRect = readonly [number, number, number, number];
type GestureKind = "draw" | "move" | "nw" | "ne" | "sw" | "se";
interface RegionGesture {
  readonly pointerId: number;
  readonly kind: GestureKind;
  readonly frameId: string;
  readonly regionId: string | null;
  readonly origin: readonly [number, number];
  readonly initial: MapRect | null;
  point: readonly [number, number];
  rect: MapRect;
}
type GestureAction =
  | { readonly type: "begin"; readonly pointerId: number; readonly kind: GestureKind; readonly frameId: string; readonly regionId: string | null; readonly point: readonly [number, number] }
  | { readonly type: "update"; readonly pointerId: number; readonly point: readonly [number, number] }
  | { readonly type: "finish"; readonly pointerId: number; readonly point: readonly [number, number] }
  | { readonly type: "cancel"; readonly pointerId: number | null };

function mapPoint(svg: SVGSVGElement, clientX: number, clientY: number): readonly [number, number] | null {
  const matrix = svg.getScreenCTM();
  if (matrix === null) return null;
  const point = svg.createSVGPoint();
  point.x = clientX;
  point.y = clientY;
  const transformed = point.matrixTransform(matrix.inverse());
  return [transformed.x, transformed.y];
}

function clampPixel(value: number, max: number): number {
  return Math.max(0, Math.min(max - 1, value));
}
function clampEdge(value: number, max: number): number {
  return Math.max(0, Math.min(max, value));
}

function updateGesture(gesture: RegionGesture, point: readonly [number, number], canvas: readonly [number, number]): MapRect {
  const [x, y] = point;
  const [width, height] = canvas;
  if (gesture.kind === "draw") {
    const sx = clampPixel(Math.floor(gesture.origin[0]), width), sy = clampPixel(Math.floor(gesture.origin[1]), height);
    const ex = clampPixel(Math.floor(x), width), ey = clampPixel(Math.floor(y), height);
    return [Math.min(sx, ex), Math.min(sy, ey), Math.abs(ex - sx) + 1, Math.abs(ey - sy) + 1];
  }
  const initial = gesture.initial!;
  if (gesture.kind === "move") {
    const dx = Math.round(x - gesture.origin[0]), dy = Math.round(y - gesture.origin[1]);
    return [
      Math.max(0, Math.min(width - initial[2], initial[0] + dx)),
      Math.max(0, Math.min(height - initial[3], initial[1] + dy)),
      initial[2], initial[3],
    ];
  }
  const left = gesture.kind.endsWith("w");
  const top = gesture.kind.startsWith("n");
  const oppositeX = left ? initial[0] + initial[2] : initial[0];
  const oppositeY = top ? initial[1] + initial[3] : initial[1];
  const anchorX = left ? initial[0] : initial[0] + initial[2];
  const anchorY = top ? initial[1] : initial[1] + initial[3];
  const draggedX = clampEdge(anchorX + Math.round(x - gesture.origin[0]), width);
  const draggedY = clampEdge(anchorY + Math.round(y - gesture.origin[1]), height);
  const newLeft = left ? Math.min(draggedX, oppositeX - 1) : oppositeX;
  const newTop = top ? Math.min(draggedY, oppositeY - 1) : oppositeY;
  const newRight = left ? oppositeX : Math.max(draggedX, oppositeX + 1);
  const newBottom = top ? oppositeY : Math.max(draggedY, oppositeY + 1);
  return [newLeft, newTop, newRight - newLeft, newBottom - newTop];
}

interface NativeBrushRailProps {
  readonly enabled: boolean;
  readonly fileName: string;
  readonly createdPath: string | null;
  readonly creating: boolean;
  readonly message: string;
  readonly onFileNameChange: (value: string) => void;
  readonly onCreate: (frameId: string, regionId: string, fileName: string) => void;
  readonly onUse: () => void;
}
const NATIVE_BRUSH_RAIL_COMMANDS = defineCommands<NativeBrushRailProps & { readonly frameId: string; readonly regionId: string | null; readonly planValid: boolean }>([
  { id: "artworkRegionMap.createNativeBrush", label: "Create native region brush", description: "Create the selected artwork crop as saved native tiles; creation writes project files and is not atomic.", category: "Edit",
    enabled: (context) => context.enabled && context.planValid && context.regionId !== null && !context.creating || "Select an editable crop and enter a valid file name",
    run: (context) => { if (context.regionId !== null) context.onCreate(context.frameId, context.regionId, context.fileName.trim()); } },
  { id: "artworkRegionMap.useNativeBrush", label: "Use native region brush", description: "Select the newly created native tileset in the shared project browser; this does not paint a scene.", category: "View",
    enabled: (context) => context.createdPath !== null && context.enabled && !context.creating || "Create a complete native region brush first", run: (context) => context.onUse() },
]);
function NativeBrushRail({ frameId, regionId, cropSize, ...props }: NativeBrushRailProps & { readonly frameId: string; readonly regionId: string | null; readonly cropSize: readonly [number, number] | null }) {
  const [nameHelpId] = useState(() => `tkr-region-name-help-${globalThis.crypto.randomUUID()}`);
  const name = props.fileName.trim().replace(/\.tkrtst$/i, "");
  const nameProblem = unusableName(name);
  const plan = cropSize === null || nameProblem !== null ? null : planNativeRegionBrushLayout(cropSize, `Tiles/${name}.tkrtst`);
  const commands = useEditorCommands(NATIVE_BRUSH_RAIL_COMMANDS, { ...props, frameId, regionId, planValid: plan?.ok === true });
  return <CommandScope as="section" class="tkr-artwork-native-brush" aria-label="Native region brush" commands={commands}>
    <h3>Create native brush</h3>
    <p class="tkr-artwork-native-brush-warning">Single-user, non-atomic file creation: choose a new name and do not edit the same project from another session while files are being written. A file created after the check but before its write may be replaced.</p>
    <label>Tileset file name (required) <input type="text" name="native-brush-file-name" value={props.fileName} required
      disabled={!props.enabled || props.creating} autoCapitalize="none" spellcheck={false}
      aria-describedby={nameHelpId} onInput={(event) => props.onFileNameChange(event.currentTarget.value)} /></label>
    <p id={nameHelpId}>A tileset and its artwork source are written as separate project files.</p>
    {plan?.ok === true ? <div class="tkr-artwork-native-brush-plan" role="note" aria-label="Planned native brush files">
      <p>Selected crop: {cropSize![0]} × {cropSize![1]} px. Brush: {plan.value.width} × {plan.value.height} cells at 32 × 32 px each ({plan.value.width * 32} × {plan.value.height * 32} px); any extra space is transparent padding on the right or bottom. {plan.value.width * plan.value.height + 2} native files. Paths are relative to this source's game.</p>
      <ul>
        <li>{plan.value.artworkPath}</li>
        {plan.value.width * plan.value.height <= 8
          ? Array.from({ length: plan.value.width * plan.value.height }, (_, index) => <li key={index}>Tiles/{name}/cell-{index % plan.value.width + 1}-{Math.floor(index / plan.value.width) + 1}.tkrtle</li>)
          : <li>Tiles/{name}/cell-&#123;column&#125;-&#123;row&#125;.tkrtle: columns 1–{plan.value.width}, rows 1–{plan.value.height} ({plan.value.width * plan.value.height} files)</li>}
        <li>{plan.value.tilesetPath}</li>
      </ul>
      <p>Original artwork and PNGs stay unchanged. The separate later scene-build output target is {plan.value.outputTarget}; brush creation does not write it.</p>
    </div> : props.fileName.trim() !== "" && <p>{nameProblem ?? (plan?.ok === false ? plan.error.message : "Select a saved crop to see the planned files.")}</p>}
    <div class="tkr-artwork-native-brush-actions">
      <CommandButton command="artworkRegionMap.createNativeBrush">Create brush</CommandButton>
      <CommandButton command="artworkRegionMap.useNativeBrush">Use on board</CommandButton>
    </div>
    <p role="status" aria-live="polite">{props.message || (!props.enabled ? "Save source changes and finish or discard pending edits before creating a native brush." : "")}</p>
  </CommandScope>;
}

interface ArtworkRegionMapProps {
  readonly artwork: Artwork;
  readonly preview: ArtworkFramePreview;
  /** The frame shown, owned by the artwork view so Pixels and Named regions stay on the same frame. */
  readonly frameId: string;
  readonly onFrameChange: (frameId: string) => void;
  readonly inspectEnabled: boolean;
  readonly mutationsEnabled: boolean;
  readonly cropDraftRegions: ReadonlySet<string>;
  readonly regionMapVisible?: boolean;
  readonly nativeBrushRail?: NativeBrushRailProps;
  readonly onSelectionChange?: (frameId: string, regionId: string | null) => void;
  readonly children: ComponentChildren;
  readonly onInspect: (frameId: string, regionId: string) => void;
  readonly onCreateRegion: (frameId: string, rect: MapRect) => Promise<{ readonly frameId: string; readonly regionId: string } | null>;
  readonly onEditRegion: (frameId: string, regionId: string, previousRect: MapRect, rect: MapRect) => void;
}

interface RegionMapCommandContext {
  readonly hasSelection: boolean;
  readonly inspectEnabled: boolean;
  readonly mutationsEnabled: boolean;
  readonly canQueueGestureAction: (type: GestureAction["type"]) => boolean;
  readonly canBeginKeyboardGesture: () => boolean;
  readonly canCancelGesture: () => boolean;
  readonly canFinishGesture: () => boolean;
  readonly selectFrame: (frameId: string) => void;
  readonly selectRegion: (regionId: string) => void;
  readonly whole: () => void;
  readonly focus: () => void;
  readonly inspect: () => void;
  readonly refresh: () => void;
  readonly draw: () => void;
  readonly createWhole: () => void;
  readonly beginGesture: () => void;
  readonly gesture: () => void;
  readonly finishGesture: () => void;
  readonly cancelGesture: () => void;
}

function mapCommandId(kind: "frame" | "region", id: string): string {
  let part = "id";
  for (let index = 0; index < id.length; index += 1) part += id.charCodeAt(index).toString(16).padStart(4, "0");
  return `artworkRegionMap.${kind}.${part}`;
}

export function ArtworkRegionMap({ artwork, preview, frameId, onFrameChange, inspectEnabled, mutationsEnabled: sourceEditable, cropDraftRegions, nativeBrushRail, onSelectionChange, onInspect, onCreateRegion, onEditRegion, children, regionMapVisible = true }: ArtworkRegionMapProps) {
  // Crop geometry is only editable while its own mode is showing; a hidden map keeps no live crop commands.
  const mutationsEnabled = sourceEditable && regionMapVisible;
  const frame = artwork.frames.find((candidate) => candidate.id === frameId) ?? artwork.frames[0];
  const regionNames = useMemo(() => new Map(artwork.regions.map((region) => [region.id, region.name])), [artwork.regions]);
  const regions = useMemo(() => frame?.regions.map((entry) => ({
    id: entry.region, commandId: mapCommandId("region", entry.region), name: regionNames.get(entry.region) ?? entry.region, rect: entry.rect,
  })) ?? [], [frame?.regions, regionNames]);
  const [selectedRegionId, setSelectedRegionId] = useState("");
  const selectedRegion = regions.find((region) => region.id === selectedRegionId) ?? regions[0];
  const [focusRegionId, setFocusRegionId] = useState("");
  const focusRegion = regions.find((region) => region.id === focusRegionId);
  const [focused, setFocused] = useState(false);
  const isFocused = focused && selectedRegion !== undefined;
  const selectedFrameId = frame?.id ?? "";
  const pixels = useArtworkPreview(preview, regionMapVisible ? selectedFrameId : "");
  const canvases = useArtworkPixelCanvases(pixels.picture, pixels.fail);
  const selectedPreviewCanvas = useRef<HTMLCanvasElement>(null);
  useLayoutEffect(() => { onSelectionChange?.(selectedFrameId, selectedRegion?.id ?? null); }, [selectedFrameId, selectedRegion?.id, onSelectionChange]);
  // The frame belongs to the whole artwork view, so a change made from the pixel editor resets this map's frame-local state too.
  useLayoutEffect(() => { setSelectedRegionId(""); setFocused(false); setDrawMode(false); }, [selectedFrameId]);
  useLayoutEffect(() => {
    const canvas = selectedPreviewCanvas.current;
    const texture = pixels.picture;
    if (canvas === null || texture === null || selectedRegion === undefined) return;
    canvas.width = selectedRegion.rect[2];
    canvas.height = selectedRegion.rect[3];
    const context = canvas.getContext("2d");
    if (context === null) return;
    const data = new ImageData(new Uint8ClampedArray(texture.rgba.buffer as ArrayBuffer, texture.rgba.byteOffset, texture.rgba.byteLength), texture.w, texture.h);
    context.putImageData(data, -selectedRegion.rect[0], -selectedRegion.rect[1]);
  }, [pixels.picture, selectedRegion]);
  const mapRef = useRef<SVGSVGElement>(null);
  const frameControlRef = useRef<HTMLSelectElement>(null);
  const restoreMapFocus = useRef(false);
  const [drawMode, setDrawMode] = useState(false);
  const [gestureRect, setGestureRect] = useState<MapRect | null>(null);
  const [handleSize, setHandleSize] = useState<readonly [number, number]>([0, 0]);
  const [keyboardPoint, setKeyboardPoint] = useState<readonly [number, number]>([0, 0]);
  const [selectionIntentRevision, setSelectionIntentRevision] = useState(0);
  const [pendingSelection, setPendingSelection] = useState<{
    readonly frameId: string;
    readonly regionId: string;
    readonly intent: number;
    readonly focusTarget: Element | null;
  } | null>(null);
  const gestureRef = useRef<RegionGesture | null>(null);
  const selectionIntent = useRef(0);
  const alive = useRef(true);
  const cropDraftKey = (targetFrameId: string, regionId: string): string => `${targetFrameId}:${regionId}`;
  const canManipulate = mutationsEnabled && selectedRegion !== undefined
    && !cropDraftRegions.has(cropDraftKey(selectedFrameId, selectedRegion.id));
  const gestureAction = useRef<GestureAction | null>(null);
  const advanceSelectionIntent = (): number => {
    const next = selectionIntent.current + 1;
    selectionIntent.current = next;
    setSelectionIntentRevision(next);
    return next;
  };
  const requestCreation = (targetFrameId: string, targetRect: MapRect): void => {
    const intent = advanceSelectionIntent();
    const focusTarget = mapRef.current?.ownerDocument.activeElement ?? null;
    void onCreateRegion(targetFrameId, targetRect).then((created) => {
      if (created !== null && alive.current) setPendingSelection({ ...created, intent, focusTarget });
    });
  };
  useLayoutEffect(() => {
    alive.current = true;
    return () => { alive.current = false; gestureRef.current = null; };
  }, []);
  useLayoutEffect(() => {
    const active = gestureRef.current;
    if (active !== null && (active.frameId !== selectedFrameId || (active.regionId !== null && active.regionId !== selectedRegion?.id))) {
      dispatchGesture({ type: "cancel", pointerId: null });
    }
  }, [selectedFrameId, selectedRegion?.id]);
  useLayoutEffect(() => {
    const active = gestureRef.current;
    if (active !== null && (!mutationsEnabled
      || (active.regionId !== null && cropDraftRegions.has(cropDraftKey(active.frameId, active.regionId))))) {
      dispatchGesture({ type: "cancel", pointerId: null });
    }
  }, [mutationsEnabled, cropDraftRegions]);
  useLayoutEffect(() => {
    if (pendingSelection === null) return;
    if (pendingSelection.intent !== selectionIntentRevision || pendingSelection.frameId !== selectedFrameId) {
      setPendingSelection(null);
      return;
    }
    const targetFrame = artwork.frames.find((candidate) => candidate.id === pendingSelection.frameId);
    const hasRegion = artwork.regions.some((region) => region.id === pendingSelection.regionId);
    const hasFrameRect = targetFrame?.regions.some((entry) => entry.region === pendingSelection.regionId) === true;
    if (!hasRegion || !hasFrameRect) {
      if (artwork.retired.regions.includes(pendingSelection.regionId)) setPendingSelection(null);
      return;
    }
    setPendingSelection(null);
    setSelectedRegionId(pendingSelection.regionId);
    setFocused(false);
    if (mapRef.current?.ownerDocument.activeElement === pendingSelection.focusTarget) onInspect(pendingSelection.frameId, pendingSelection.regionId);
  }, [pendingSelection, selectionIntentRevision, selectedFrameId, artwork, onInspect]);
  const rememberMapFocus = (): void => {
    const map = mapRef.current;
    restoreMapFocus.current = map !== null && map.contains(map.ownerDocument.activeElement);
  };
  useLayoutEffect(() => {
    if (!restoreMapFocus.current) return;
    restoreMapFocus.current = false;
    const frameControl = frameControlRef.current;
    if (frameControl === null) return;
    const map = mapRef.current;
    const active = frameControl.ownerDocument.activeElement;
    if (active !== frameControl.ownerDocument.body && map?.contains(active) !== true) return;
    const target = selectedRegion === undefined ? frameControl
      : map?.querySelector<SVGElement>(`[data-artwork-map-region="${selectedRegion.id}"]`);
    target?.focus({ preventScroll: true });
  }, [selectedFrameId, selectedRegion?.id, isFocused]);
  const processGesture = (): void => {
    const action = gestureAction.current;
    gestureAction.current = null;
    if (action === null) return;
    if (action.type === "cancel") {
      const active = gestureRef.current;
      if (active === null || action.pointerId === null || action.pointerId === active.pointerId) {
        gestureRef.current = null;
        setGestureRect(null);
        setDrawMode(false);
      }
      return;
    }
    if (action.type === "begin") {
      if (!mutationsEnabled || gestureRef.current !== null || action.frameId !== selectedFrameId) return;
      const target = action.regionId === null ? undefined : regions.find((region) => region.id === action.regionId);
      if (action.kind !== "draw" && (!canManipulate || target?.id !== selectedRegion?.id)) return;
      const initial = target?.rect ?? null;
      const gesture: RegionGesture = {
        pointerId: action.pointerId, kind: action.kind, frameId: action.frameId, regionId: action.regionId,
        origin: action.point, initial, point: action.point, rect: initial ?? [0, 0, 1, 1],
      };
      gesture.rect = updateGesture(gesture, action.point, artwork.canvas);
      gestureRef.current = gesture;
      setGestureRect(gesture.rect);
      return;
    }
    const gesture = gestureRef.current;
    if (gesture === null || action.pointerId !== gesture.pointerId) return;
    if (!mutationsEnabled || gesture.frameId !== selectedFrameId) {
      gestureRef.current = null;
      setGestureRect(null);
      return;
    }
    gesture.point = action.point;
    gesture.rect = updateGesture(gesture, action.point, artwork.canvas);
    setGestureRect(gesture.rect);
    if (action.type === "finish") {
      gestureRef.current = null;
      setGestureRect(null);
      setDrawMode(false);
      const previous = gesture.initial;
      if (previous === null) requestCreation(gesture.frameId, gesture.rect);
      else if (gesture.regionId !== null && previous.some((value, index) => value !== gesture.rect[index])) {
        onEditRegion(gesture.frameId, gesture.regionId, previous, gesture.rect);
      }
    }
  };
  const finishGesture = (): void => {
    if (gestureAction.current === null) {
      const active = gestureRef.current;
      if (active === null) return;
      gestureAction.current = { type: "finish", pointerId: active.pointerId, point: active.point };
    }
    processGesture();
  };
  const cancelGesture = (): void => {
    if (gestureAction.current?.type !== "cancel") gestureAction.current = { type: "cancel", pointerId: null };
    processGesture();
  };
  const commands = useMemo(() => defineCommands<RegionMapCommandContext>([
    ...artwork.frames.map((candidate) => ({
      id: mapCommandId("frame", candidate.id),
      label: `Select artwork frame ${candidate.name} (${candidate.id})`,
      description: "Show this frame's authored crop rectangles without changing the source document.",
      category: "View" as const,
      run: (context: RegionMapCommandContext) => context.selectFrame(candidate.id),
    })),
    ...regions.map((region) => ({
      id: region.commandId,
      label: `Select ${region.name} (${region.id})`,
      description: "Select this named artwork region without changing the source document.",
      category: "View" as const,
      run: (context: RegionMapCommandContext) => context.selectRegion(region.id),
    })),
    { id: "artworkRegionMap.wholeCanvas", label: "Whole canvas", description: "Show the entire artwork canvas.", category: "View" as const,
      run: (context: RegionMapCommandContext) => context.whole() },
    { id: "artworkRegionMap.focusRegion", label: "Focus selected region", description: "Focus the map on the selected region.", category: "View" as const,
      enabled: (context: RegionMapCommandContext) => context.hasSelection || "Select a region first",
      run: (context: RegionMapCommandContext) => context.focus() },
    { id: "artworkRegionMap.inspectRegion", label: "Edit selected crop", description: "Move focus to the selected region's crop inspector.", category: "View" as const,
      enabled: (context: RegionMapCommandContext) => !context.hasSelection ? "Select a region first" : context.inspectEnabled || "The artwork source cannot be edited now",
      run: (context: RegionMapCommandContext) => context.inspect() },
    { id: "artworkRegionMap.refreshPreview", label: "Refresh artwork preview", description: "Read the artwork's images again and show this frame without editing or saving its source.", category: "View" as const,
      run: (context: RegionMapCommandContext) => context.refresh() },
    { id: "artworkRegionMap.drawNewRegion", label: "Draw new region", description: "Draw a new named region by dragging across the authored canvas.", category: "Edit" as const,
      enabled: (context: RegionMapCommandContext) => context.mutationsEnabled || "Crop editing needs Named regions mode and an editable source",
      run: (context: RegionMapCommandContext) => context.draw() },
    { id: "artworkRegionMap.createWholeCanvasRegion", label: "Create whole-canvas region", description: "Create a named region covering the entire canvas.", category: "Edit" as const,
      enabled: (context: RegionMapCommandContext) => context.mutationsEnabled || "Crop editing needs Named regions mode and an editable source",
      run: (context: RegionMapCommandContext) => context.createWhole() },
    { id: "artworkRegionMap.gestureBegin", label: "Begin artwork region gesture", description: "Begin a pointer gesture or start keyboard drawing at the current map cursor.", category: "Edit" as const,
      enabled: (context: RegionMapCommandContext) => context.mutationsEnabled
        && (context.canQueueGestureAction("begin") || context.canBeginKeyboardGesture()) || "Begin from the drawing tool or map keyboard.",
      run: (context: RegionMapCommandContext) => context.beginGesture() },
    { id: "artworkRegionMap.gestureUpdate", label: "Update artwork region gesture", description: "Update the provisional region outline at the queued pointer or keyboard point.", category: "Edit" as const,
      enabled: (context: RegionMapCommandContext) => context.mutationsEnabled && context.canQueueGestureAction("update") || "No new region gesture point is queued.",
      run: (context: RegionMapCommandContext) => context.gesture() },
    { id: "artworkRegionMap.gestureFinish", label: "Finish artwork region gesture", description: "Commit the active provisional region gesture at its latest point.", category: "Edit" as const,
      enabled: (context: RegionMapCommandContext) => context.mutationsEnabled && context.canFinishGesture() || "There is no active region gesture to finish, or editing is blocked.",
      run: (context: RegionMapCommandContext) => context.finishGesture() },
    { id: "artworkRegionMap.gestureCancel", label: "Cancel artwork region gesture", description: "Discard the active provisional region gesture or armed drawing mode.", category: "Edit" as const,
      enabled: (context: RegionMapCommandContext) => context.canCancelGesture() || "There is no active region gesture or drawing mode to cancel.",
      run: (context: RegionMapCommandContext) => context.cancelGesture() },
  ]), [artwork.frames, regions]);
  const commandContext: RegionMapCommandContext = {
    hasSelection: selectedRegion !== undefined,
    inspectEnabled,
    mutationsEnabled,
    canQueueGestureAction: (type: GestureAction["type"]) => gestureAction.current?.type === type,
    canBeginKeyboardGesture: () => gestureRef.current === null && (drawMode || canManipulate && selectedRegion !== undefined),
    canCancelGesture: () => gestureAction.current?.type === "cancel" || gestureRef.current !== null || drawMode,
    canFinishGesture: () => gestureAction.current?.type === "finish" || gestureRef.current !== null,
    selectFrame: (nextFrameId: string) => {
      advanceSelectionIntent();
      if (nextFrameId !== selectedFrameId || selectedRegion?.id !== regions[0]?.id) rememberMapFocus();
      dispatchGesture({ type: "cancel", pointerId: null });
      onFrameChange(nextFrameId);
      setSelectedRegionId("");
      setFocused(false);
      setDrawMode(false);
    },
    selectRegion: (nextRegionId: string) => {
      advanceSelectionIntent();
      if (nextRegionId !== selectedRegion?.id) rememberMapFocus();
      setSelectedRegionId(nextRegionId);
    },
    whole: () => {
      advanceSelectionIntent();
      if (isFocused) rememberMapFocus();
      setFocused(false);
    },
    focus: () => {
      advanceSelectionIntent();
      if (!isFocused) rememberMapFocus();
      setFocused(true);
    },
    inspect: () => { if (frame !== undefined && selectedRegion !== undefined) onInspect(frame.id, selectedRegion.id); },
    refresh: pixels.refresh,
    draw: () => { advanceSelectionIntent(); setDrawMode(true); setKeyboardPoint([0, 0]); mapRef.current?.focus({ preventScroll: true }); },
    createWhole: () => { if (frame !== undefined && mutationsEnabled) requestCreation(frame.id, [0, 0, artwork.canvas[0], artwork.canvas[1]]); },
    beginGesture: () => {
      if (gestureAction.current === null) {
        if (gestureRef.current !== null || frame === undefined || !mutationsEnabled) return;
        if (drawMode) {
          gestureAction.current = { type: "begin", pointerId: -2, kind: "draw", frameId: frame.id, regionId: null, point: keyboardPoint };
        } else if (canManipulate && selectedRegion !== undefined) {
          const point: readonly [number, number] = [selectedRegion.rect[0], selectedRegion.rect[1]];
          gestureAction.current = { type: "begin", pointerId: -2, kind: "move", frameId: frame.id, regionId: selectedRegion.id, point };
          setKeyboardPoint(point);
          mapRef.current?.focus({ preventScroll: true });
        } else return;
      }
      processGesture();
    },
    gesture: processGesture,
    finishGesture,
    cancelGesture,
  };
  const commandContextRef = useRef(commandContext);
  commandContextRef.current = commandContext;
  const registry = useEditorCommands(commands, commandContext);
  const dispatchGesture = (action: GestureAction): void => {
    gestureAction.current = action;
    const id = action.type === "begin" ? "artworkRegionMap.gestureBegin"
      : action.type === "update" ? "artworkRegionMap.gestureUpdate"
      : action.type === "finish" ? "artworkRegionMap.gestureFinish" : "artworkRegionMap.gestureCancel";
    const definition = commands.definitions.find((candidate) => candidate.id === id);
    const enabled = definition?.enabled?.(commandContextRef.current) ?? true;
    const current = registry.getCommand(id);
    if (current === undefined || enabled !== true) {
      gestureAction.current = null;
      return;
    }
    if (current.disabled) {
      const { disabled: _disabled, disabledReason: _reason, ...available } = current;
      void _disabled;
      void _reason;
      registry.register(available);
    }
    const executed = registry.execute(id);
    if (!executed) {
      gestureAction.current = null;
      return;
    }
    const nextEnabled = definition?.enabled?.(commandContextRef.current) ?? true;
    const after = registry.getCommand(id);
    if (after !== undefined && nextEnabled !== true) registry.register({ ...after, disabled: true, disabledReason: nextEnabled });
  };
  const run = (id: string): void => { registry.execute(id); };
  const rect = isFocused ? selectedRegion.rect : [0, 0, artwork.canvas[0], artwork.canvas[1]] as const;
  const viewBox = rect.join(" ");
  useLayoutEffect(() => {
    const map = mapRef.current;
    if (map === null) return;
    const measure = (): void => {
      const matrix = map.getScreenCTM();
      if (matrix === null) return;
      const scaleX = Math.hypot(matrix.a, matrix.b);
      const scaleY = Math.hypot(matrix.c, matrix.d);
      if (!(scaleX > 0) || !(scaleY > 0)) return;
      const width = 24 / scaleX, height = 24 / scaleY;
      setHandleSize((previous) => previous[0] === width && previous[1] === height ? previous : [width, height]);
    };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(map);
    return () => observer.disconnect();
  }, [viewBox, selectedFrameId]);

  return <CommandScope class="tkr-artwork-source-workspace" commands={registry}>
    <section class="tkr-artwork-region-map" hidden={!regionMapVisible} data-preview={pixels.picture !== null ? "ready" : pixels.loading ? "loading" : "unavailable"}>
    <nav class="tkr-artwork-region-navigation" aria-label="Artwork regions">
      <label class="tkr-artwork-region-frame-label">Frame
        <select ref={frameControlRef} aria-label="Artwork frame" value={selectedFrameId} onChange={(event) => run(mapCommandId("frame", event.currentTarget.value))}>
          {artwork.frames.map((candidate) => <option key={candidate.id} value={candidate.id}>{candidate.name} ({candidate.id})</option>)}
        </select>
      </label>
      {frame !== undefined && <svg class="tkr-artwork-region-overview" viewBox={`0 0 ${artwork.canvas[0]} ${artwork.canvas[1]}`} role="img" aria-label="Region overview">
        <rect class="tkr-artwork-region-canvas" x="0" y="0" width={artwork.canvas[0]} height={artwork.canvas[1]} />
        {pixels.picture !== null && <foreignObject x="0" y="0" width={artwork.canvas[0]} height={artwork.canvas[1]} class="tkr-artwork-pixel-layer" aria-hidden="true">
          <canvas ref={canvases.overview} class="tkr-artwork-pixels" width={canvases.overviewWidth} height={canvases.overviewHeight} />
        </foreignObject>}
        {selectedRegion !== undefined && <rect class="tkr-artwork-overview-shape"
          data-artwork-overview-region={selectedRegion.id}
          x={selectedRegion.rect[0]} y={selectedRegion.rect[1]}
          width={selectedRegion.rect[2]} height={selectedRegion.rect[3]} />}
      </svg>}
      <p class="tkr-artwork-region-summary">Canvas {artwork.canvas[0]} × {artwork.canvas[1]} px</p>
      {selectedRegion !== undefined && <p class="tkr-artwork-region-summary" aria-live="polite">
        {selectedRegion.name}: X {selectedRegion.rect[0]}, Y {selectedRegion.rect[1]} · {selectedRegion.rect[2]} × {selectedRegion.rect[3]} px
      </p>}
      {selectedRegion !== undefined && <figure class="tkr-artwork-region-selected-preview">
        {pixels.picture !== null
          ? <canvas ref={selectedPreviewCanvas} role="img" aria-label={`Selected crop ${selectedRegion.name}, ${selectedRegion.rect[2]} by ${selectedRegion.rect[3]} pixels`} />
          : <div class="tkr-artwork-region-preview-placeholder" role="img" aria-label="Selected crop pixels unavailable">Preview unavailable</div>}
        <figcaption>Selected crop preview · {selectedRegion.rect[2]} × {selectedRegion.rect[3]} px</figcaption>
      </figure>}
      {nativeBrushRail !== undefined && <NativeBrushRail frameId={selectedFrameId} regionId={selectedRegion?.id ?? null} {...nativeBrushRail}
        cropSize={selectedRegion === undefined ? null : [selectedRegion.rect[2], selectedRegion.rect[3]]}
        enabled={nativeBrushRail.enabled && selectedRegion !== undefined && !cropDraftRegions.has(cropDraftKey(selectedFrameId, selectedRegion.id))} />}
      <div class="tkr-artwork-region-list" aria-label="Named regions">
        {regions.map((region) => <CommandButton key={region.id} command={region.commandId} aria-label={`Select ${region.name} (${region.id})`} aria-pressed={selectedRegion?.id === region.id}>
          <span>{region.name}</span><span class="tkr-artwork-region-id" title={region.id} aria-hidden="true">{region.id}</span>
        </CommandButton>)}
        {regions.length === 0 && <p class="tkr-artwork-region-empty">This frame has no named regions.</p>}
      </div>
    </nav>
    <div class="tkr-artwork-region-workspace">
      <h2>Region map</h2>
      <p class="tkr-artwork-region-description" aria-live="polite" data-artwork-preview-status>{pixels.message}</p>
      {frame === undefined ? <p class="tkr-artwork-region-empty">This artwork source has no frames.</p> : <svg ref={mapRef}
        class="tkr-artwork-region-map-svg" viewBox={viewBox} role="group" aria-label="Region map" tabindex={0}
        data-tool={drawMode ? "draw" : "select"}
        onFocusCapture={(event) => setFocusRegionId((event.target as Element).getAttribute("data-artwork-map-region") ?? "")}
        onPointerDown={(event) => {
          if (!mutationsEnabled || event.button !== 0 || frame === undefined) return;
          const point = mapPoint(event.currentTarget, event.clientX, event.clientY);
          if (point === null) return;
          const target = event.target as Element;
          const handle = target.getAttribute("data-artwork-region-handle") as GestureKind | null;
          const regionId = target.getAttribute("data-artwork-map-region");
          const kind: GestureKind | null = drawMode ? "draw"
            : handle !== null ? handle
            : regionId === selectedRegion?.id ? "move" : null;
          if (kind === null || (kind !== "draw" && !canManipulate)) return;
          event.preventDefault();
          event.currentTarget.focus({ preventScroll: true });
          if (kind !== "draw") advanceSelectionIntent();
          dispatchGesture({ type: "begin", pointerId: event.pointerId, kind, frameId: selectedFrameId,
            regionId: kind === "draw" ? null : selectedRegion!.id, point });
          try { event.currentTarget.setPointerCapture(event.pointerId); }
          catch (error) { dispatchGesture({ type: "cancel", pointerId: event.pointerId }); throw error; }
        }}
        onPointerMove={(event) => {
          const gesture = gestureRef.current;
          if (gesture === null || gesture.pointerId !== event.pointerId) return;
          const point = mapPoint(event.currentTarget, event.clientX, event.clientY);
          if (point !== null) dispatchGesture({ type: "update", pointerId: event.pointerId, point });
        }}
        onPointerUp={(event) => {
          if (gestureRef.current?.pointerId !== event.pointerId) return;
          const point = mapPoint(event.currentTarget, event.clientX, event.clientY);
          if (point !== null) dispatchGesture({ type: "finish", pointerId: event.pointerId, point });
        }}
        onPointerCancel={(event) => dispatchGesture({ type: "cancel", pointerId: event.pointerId })}
        onLostPointerCapture={(event) => {
          if (gestureRef.current?.pointerId === event.pointerId) dispatchGesture({ type: "cancel", pointerId: event.pointerId });
        }}
        onKeyDown={(event) => {
          if (event.key === "Escape") {
            event.preventDefault();
            dispatchGesture({ type: "cancel", pointerId: null });
            return;
          }
          const keyboardGesture = gestureRef.current?.pointerId === -2 ? gestureRef.current : null;
          if ((!drawMode && keyboardGesture === null) || !mutationsEnabled) return;
          const [x, y] = keyboardGesture?.point ?? keyboardPoint;
          const next = event.key === "ArrowLeft" ? [Math.max(0, x - 1), y] as const
            : event.key === "ArrowRight" ? [Math.min(artwork.canvas[0] - 1, x + 1), y] as const
            : event.key === "ArrowUp" ? [x, Math.max(0, y - 1)] as const
            : event.key === "ArrowDown" ? [x, Math.min(artwork.canvas[1] - 1, y + 1)] as const : null;
          if (next !== null) {
            event.preventDefault();
            setKeyboardPoint(next);
            if (keyboardGesture !== null) dispatchGesture({ type: "update", pointerId: -2, point: next });
          }
          if (event.key === "Enter" || event.key === " ") {
            event.preventDefault();
            if (keyboardGesture !== null) dispatchGesture({ type: "finish", pointerId: -2, point: keyboardGesture.point });
            else dispatchGesture({ type: "begin", pointerId: -2, kind: "draw", frameId: selectedFrameId, regionId: null, point: keyboardPoint });
          }
        }}>
        <svg x={rect[0]} y={rect[1]} width={rect[2]} height={rect[3]} viewBox={viewBox} overflow="hidden" role="presentation">
          <rect class="tkr-artwork-region-canvas" x="0" y="0" width={artwork.canvas[0]} height={artwork.canvas[1]} />
          {pixels.picture !== null && <foreignObject x="0" y="0" width={artwork.canvas[0]} height={artwork.canvas[1]} class="tkr-artwork-pixel-layer" aria-hidden="true">
            <canvas ref={canvases.main} class="tkr-artwork-pixels" width={pixels.picture.w} height={pixels.picture.h} data-artwork-pixels />
          </foreignObject>}
          {regions.map((region) => <rect key={region.id} class="tkr-artwork-region-shape"
            x={region.rect[0]} y={region.rect[1]} width={region.rect[2]} height={region.rect[3]}
            data-artwork-map-region={region.id} data-editor-commands="exclude"
            aria-label={`Map region ${region.name} (${region.id})`} aria-pressed={selectedRegion?.id === region.id}
            role="button" tabindex={isFocused && selectedRegion?.id !== region.id ? -1 : 0} onClick={() => run(region.commandId)}
            onKeyDown={(event) => {
              if (event.key === "Enter" || event.key === " ") {
                event.preventDefault();
                event.stopPropagation();
                run(region.commandId);
              }
            }} />)}
          {selectedRegion !== undefined && <rect class="tkr-artwork-region-selection" aria-hidden="true"
            x={selectedRegion.rect[0]} y={selectedRegion.rect[1]} width={selectedRegion.rect[2]} height={selectedRegion.rect[3]} />}
          {focusRegion !== undefined && <rect class="tkr-artwork-region-focus" aria-hidden="true"
            x={focusRegion.rect[0]} y={focusRegion.rect[1]} width={focusRegion.rect[2]} height={focusRegion.rect[3]} />}
          {gestureRect !== null && <rect class="tkr-artwork-region-gesture" data-artwork-region-gesture=""
            x={gestureRect[0]} y={gestureRect[1]} width={gestureRect[2]} height={gestureRect[3]} />}
          {drawMode && gestureRef.current?.pointerId !== -2 && <rect class="tkr-artwork-region-gesture" data-artwork-region-cursor=""
            x={keyboardPoint[0]} y={keyboardPoint[1]} width={1} height={1} />}
        </svg>
        {canManipulate && selectedRegion !== undefined && (["nw", "ne", "sw", "se"] as const).map((corner) => {
          const [x, y, width, height] = selectedRegion.rect;
          const cx = corner.endsWith("w") ? x : x + width;
          const cy = corner.startsWith("n") ? y : y + height;
          const label = { nw: "northwest", ne: "northeast", sw: "southwest", se: "southeast" }[corner];
          return <g key={corner}>
            <rect class="tkr-artwork-region-handle" data-artwork-region-handle={corner}
              aria-label={`Resize selected region ${label} corner`} role="button" tabindex={0}
              x={cx - handleSize[0] / 2} y={cy - handleSize[1] / 2} width={handleSize[0]} height={handleSize[1]}
              onKeyDown={(event) => {
                const delta = event.key === "ArrowLeft" ? [-1, 0] as const : event.key === "ArrowRight" ? [1, 0] as const
                  : event.key === "ArrowUp" ? [0, -1] as const : event.key === "ArrowDown" ? [0, 1] as const : null;
                if (delta === null || frame === undefined) return;
                event.preventDefault();
                advanceSelectionIntent();
                const origin: readonly [number, number] = [cx + 0.1, cy + 0.1];
                const point: readonly [number, number] = [cx + delta[0] + 0.1, cy + delta[1] + 0.1];
                dispatchGesture({ type: "begin", pointerId: -1, kind: corner, frameId: frame.id, regionId: selectedRegion.id, point: origin });
                dispatchGesture({ type: "finish", pointerId: -1, point });
              }} />
            <rect class="tkr-artwork-region-handle-mark" aria-hidden="true"
              x={cx - handleSize[0] / 6} y={cy - handleSize[1] / 6} width={handleSize[0] / 3} height={handleSize[1] / 3} />
          </g>;
        })}
      </svg>}
      <div class="tkr-artwork-region-actions">
        <CommandButton command="artworkRegionMap.drawNewRegion" aria-pressed={drawMode}>Draw new region</CommandButton>
        <CommandButton command="artworkRegionMap.createWholeCanvasRegion">Create whole-canvas region</CommandButton>
        <CommandButton command="artworkRegionMap.wholeCanvas" aria-pressed={!isFocused}>Whole canvas</CommandButton>
        <CommandButton command="artworkRegionMap.focusRegion" aria-pressed={isFocused}>Focus selected region</CommandButton>
        <CommandButton command="artworkRegionMap.inspectRegion">Edit selected crop</CommandButton>
        <CommandButton command="artworkRegionMap.refreshPreview">Refresh artwork preview</CommandButton>
      </div>
    </div>
    {regionMapVisible && <ArtworkRepeatPreview source={() => canvases.main.current} version={pixels.picture}
      rect={pixels.picture === null || selectedRegion === undefined ? null : selectedRegion.rect}
      label={selectedRegion === undefined ? "No named region selected" : `Selected named region ${selectedRegion.name}`} />}
    </section>
    {children}
  </CommandScope>;
}
