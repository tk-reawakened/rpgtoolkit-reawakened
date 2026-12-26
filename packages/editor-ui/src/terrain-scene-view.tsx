import { placeScenePackAsset, placementPointForCell, type BoardPicture, type Scene, type SceneTerrainCellTile, type TilesetCurationPort } from "@tk-reawakened/editor-model";
import { defineCommands } from "@tk-reawakened/editor-model";
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "preact/hooks";
import { beginBrowserSelectionIntent, type BrowserSelectionIntent } from "./brush.ts";
import { CommandButton, CommandScope, useEditorCommands } from "./command-scope.tsx";
import { ScenePackPlacementEditor } from "./scene-pack-placement.tsx";
import type { NativeSceneBrushPort, NativeRegionBrushSelection } from "./native-region-brush-port.ts";
import type { TerrainSceneAssets, TerrainSceneAssetSource } from "./terrain-assets.ts";
import { useDocumentSnapshot } from "./use-document.ts";
import { TilesetCurationPanel } from "./tileset-curation-panel.tsx";
type SceneTerrainRegion = NonNullable<Scene["terrainRegions"]>[number];

export interface TerrainSceneViewProps {
  readonly scene: Scene;
  readonly assets: TerrainSceneAssetSource;
  readonly onRefreshAssets?: () => void;
  readonly onOpenAsset?: (path: string) => void;
  readonly nativeBrushes: NativeSceneBrushPort | null;
  readonly curationPort: TilesetCurationPort | null;
  readonly onCurateTileset: ((path: string) => void) | null;
  readonly onChange: (scene: Scene) => void;
  readonly onSave?: () => void;
  readonly onPreview?: () => Promise<BoardPicture>;
  readonly onRun?: () => void;
  readonly disabled?: boolean;
}

type Point = readonly [number, number];
type Tool = "select" | "paint" | "reshape" | "tile" | "empty" | "clear" | "pack" | "native-brush";

/** Native terrain coverage is stored as horizontal spans; the base floor runs remain untouched.
 * See docs/spec/formats/native-scene.md#resolving-painted-terrain. */
function rectangle(a: Point, b: Point): SceneTerrainRegion["coverage"] {
  const left = Math.min(a[0], b[0]);
  const right = Math.max(a[0], b[0]);
  const top = Math.min(a[1], b[1]);
  const bottom = Math.max(a[1], b[1]);
  const spans: [number, number, number][] = [];
  for (let y = top; y <= bottom; y += 1) spans.push([left, y, right - left + 1]);
  return { shape: "tile-grid", spans };
}

function contains(region: SceneTerrainRegion, x: number, y: number): boolean {
  return region.coverage.spans.some(([start, row, length]) => row === y && x >= start && x < start + length);
}

function newRegionId(regions: readonly SceneTerrainRegion[]): string {
  const used = new Set(regions.map((region) => region.id.toLowerCase()));
  let n = 1;
  while (used.has(`region-${n}`)) n += 1;
  return `region-${n}`;
}
interface NativeBrushCommandContext {
  readonly canSelect: boolean;
  readonly canOpen: boolean;
  readonly canStamp: boolean;
  readonly canChooseAnchor: boolean;
  readonly canCurate: boolean;
  readonly canSave: boolean;
  readonly canPreview: boolean;
  readonly canRun: boolean;
  readonly canRefresh: boolean;
  readonly canOpenTile: boolean;
  readonly save: () => void;
  readonly preview: () => void;
  readonly play: () => void;
  readonly refresh: () => void;
  readonly openTile: () => void;
  readonly curate: () => void;
  readonly select: () => void;
  readonly open: () => void;
  readonly chooseAnchor: () => void;
  readonly stamp: () => void;
}
const NATIVE_BRUSH_COMMANDS = defineCommands<NativeBrushCommandContext>([
  { id: "terrain.nativeBrushSelect", label: "Select native region brush", description: "Prepare the saved project tileset as a region brush; selection does not stamp cells.", category: "View",
    enabled: (context) => context.canSelect || "Choose a saved native tileset first", run: (context) => context.select() },
  { id: "terrain.nativeBrushOpen", label: "Open native brush artwork", description: "Open the artwork source associated with the prepared native region brush.", category: "View",
    enabled: (context) => context.canOpen || "Choose a saved native tileset first", run: (context) => context.open() },
  { id: "terrain.nativeBrushChooseAnchor", label: "Choose native brush stamp anchor", description: "Set the focused scene cell as the stamp anchor without changing the scene.", category: "View",
    enabled: (context) => context.canChooseAnchor || "Focus a scene cell with the native brush tool and prepare a brush first", run: (context) => context.chooseAnchor() },
  { id: "terrain.nativeBrushStamp", label: "Stamp native region brush", description: "Stamp the prepared region brush at the chosen cell on the active floor.", category: "Edit",
    enabled: (context) => context.canStamp || "Choose and prepare a native region brush, then choose a scene cell", run: (context) => context.stamp() },
  { id: "terrain.save", label: "Save", description: "Write this scene as it is now. Nothing is written when there is nothing to save.", category: "File",
    enabled: (context) => context.canSave || "There is nothing new to save.", run: (context) => context.save() },
  { id: "terrain.preview", label: "Preview build", description: "Build and show how this scene would appear in the game. Previewing does not save it.", category: "View",
    enabled: (context) => context.canPreview || "This host cannot build a scene preview, or one is being built.", run: (context) => context.preview() },
  { id: "terrain.play", label: "Play", description: "Start the project's run with this scene available. Nothing is saved first unless the run setup asks for it.", category: "Run",
    enabled: (context) => context.canRun || "This host cannot start a run here.", run: (context) => context.play() },
  { id: "terrain.refreshRules", label: "Refresh terrain rules", description: "Read the project's terrain rules again without changing the scene.", category: "View",
    enabled: (context) => context.canRefresh || "This host cannot refresh the terrain rules here.", run: (context) => context.refresh() },
  { id: "terrain.openTile", label: "Open tile source", description: "Open the picture file of the manual tile chosen above. Nothing in the scene changes.", category: "Go",
    enabled: (context) => context.canOpenTile || "Choose a manual tile from this floor's tileset first.", run: (context) => context.openTile() },
  { id: "terrain.curateNativeTileset", label: "Curate native tileset", description: "Open the shared curator for a saved native inventory candidate without preparing a brush.", category: "View",
    enabled: (context) => context.canCurate || "Choose an inventoried native tileset and ensure the host curator is available", run: (context) => context.curate() },
]);

export function TerrainSceneView({ scene, assets, onRefreshAssets, onOpenAsset, nativeBrushes, curationPort, onCurateTileset, onChange, onSave, onPreview, onRun, disabled = false }: TerrainSceneViewProps) {
  const snapshot = useDocumentSnapshot(assets);
  const { tilesets, assetTiles, packs, problems = [] } = snapshot;
  const compatiblePacks = packs.filter((entry) => entry.external !== true && entry.projection === scene.projection);
  const [floorId, setFloorId] = useState(scene.floors[0]?.id ?? "");
  const [tilesetPath, setTilesetPath] = useState(tilesets[0]?.path ?? "");
  const [terrainId, setTerrainId] = useState(tilesets[0]?.terrains[0]?.id ?? "");
  const [selectedId, setSelectedId] = useState("");
  const [tileReference, setTileReference] = useState<string | null>(assetTiles[0] === undefined ? null : tileReferenceOf(assetTiles[0].tile));
  const [anchor, setAnchor] = useState<Point | null>(null);
  const [tool, setTool] = useState<Tool>("select");
  const [nativeBrushPath, setNativeBrushPath] = useState("");
  const [curationCandidatePath, setCurationCandidatePath] = useState("");
  const [curatingPath, setCuratingPath] = useState<string | null>(null);
  const [nativeSelection, setNativeSelection] = useState<NativeRegionBrushSelection | null>(null);
  const displayedNativeSelection = nativeSelection?.brush.tilesetPath === nativeBrushPath ? nativeSelection : null;
  const [nativeMessage, setNativeMessage] = useState("");
  const [nativeBusy, setNativeBusy] = useState(false);
  const [nativeStampBusy, setNativeStampBusy] = useState(false);
  const [nativePrepEpoch, setNativePrepEpoch] = useState(0);
  const nativeController = useRef<AbortController | null>(null);
  const nativeRequest = useRef(0);
  const nativeStampController = useRef<AbortController | null>(null);
  const nativeBrushCanvas = useRef<HTMLCanvasElement>(null);
  const [nativeCellFocused, setNativeCellFocused] = useState(false);
  const nativeGrid = useRef<HTMLTableElement>(null);
  const nativeSelectionIntent = useRef<BrowserSelectionIntent | null>(null);
  const [placementId, setPlacementId] = useState("");
  const [packPath, setPackPath] = useState(compatiblePacks[0]?.path ?? "");
  const [packAsset, setPackAsset] = useState(compatiblePacks[0]?.assets[0]?.id ?? "");
  const [preview, setPreview] = useState<{ readonly scene: Scene; readonly assets: TerrainSceneAssets; readonly picture: BoardPicture } | null>(null);
  const [previewBusy, setPreviewBusy] = useState(false);
  const previewCanvas = useRef<HTMLCanvasElement>(null);
  // A picture belongs to the scene *and* the recipes it was built from: either changing makes it out of date, not current.
  const picture = preview !== null && preview.scene === scene && preview.assets === snapshot ? preview.picture : null;
  useEffect(() => {
    if (picture?.ok !== true || typeof ImageData === "undefined") return;
    const context = previewCanvas.current?.getContext("2d");
    context?.putImageData(new ImageData(new Uint8ClampedArray(picture.rgba), picture.width, picture.height), 0, 0);
  }, [picture]);
  useEffect(() => {
    const canvas = nativeBrushCanvas.current;
    const texture = displayedNativeSelection?.brush.picture;
    if (canvas === null || texture === undefined || typeof ImageData === "undefined") return;
    canvas.width = texture.w;
    canvas.height = texture.h;
    canvas.getContext("2d")?.putImageData(new ImageData(new Uint8ClampedArray(texture.rgba.buffer as ArrayBuffer, texture.rgba.byteOffset, texture.rgba.byteLength), texture.w, texture.h), 0, 0);
  }, [displayedNativeSelection]);
  const showPreview = async (): Promise<void> => {
    if (previewBusy || onPreview === undefined) return;
    setPreviewBusy(true);
    setPreview(null);
    // What this build is of: if either changes while it runs, its result is not shown as the current scene.
    const from = { scene, assets: snapshot };
    try { setPreview({ ...from, picture: await onPreview() }); }
    catch (error) { setPreview({ ...from, picture: { ok: false, message: `Could not preview the scene: ${String(error)}` } }); }
    finally { setPreviewBusy(false); }
  };
  const regions = scene.terrainRegions ?? [];
  const overrides = scene.tileOverrides ?? [];
  const floor = scene.floors.find((entry) => entry.id === floorId) ?? scene.floors[0];
  const activeFloor = floor?.id ?? "";
  const selected = regions.find((region) => region.id === selectedId && region.floor === activeFloor);
  const tileset = tilesets.find((entry) => entry.path === tilesetPath);
  useEffect(() => {
    if (tilesets.length > 0) {
      const chosen = tilesets.find((entry) => entry.path === tilesetPath) ?? tilesets[0]!;
      if (chosen.path !== tilesetPath) { setTilesetPath(chosen.path); setSelectedId(""); setAnchor(null); }
      if (!chosen.terrains.some((entry) => entry.id === terrainId)) { setTerrainId(chosen.terrains[0]?.id ?? ""); setAnchor(null); }
    }
    // The chosen manual tile follows its own reference; a refresh that reorders the list must not silently repoint it.
    if (tileReference === null) {
      if (assetTiles[0] !== undefined) setTileReference(tileReferenceOf(assetTiles[0].tile));
    } else if (!assetTiles.some((entry) => tileReferenceOf(entry.tile) === tileReference)) {
      setTileReference(assetTiles[0] === undefined ? null : tileReferenceOf(assetTiles[0].tile));
    }
  }, [tilesets, assetTiles, tilesetPath, terrainId, tileReference]);
  const tileIndex = Math.max(0, assetTiles.findIndex((entry) => tileReferenceOf(entry.tile) === tileReference));
  const choice = tileReference !== null && assetTiles[tileIndex] !== undefined && tileReferenceOf(assetTiles[tileIndex]!.tile) === tileReference ? assetTiles[tileIndex] : undefined;
  const terrain = tileset?.terrains.find((entry) => entry.id === terrainId);
  const rotated = scene.projection === "iso-rotated";
  const width = rotated ? scene.size.width + scene.size.height : scene.size.width;
  const height = rotated ? width : scene.size.height;
  const nativeCandidates = useMemo(() => tilesets.filter((entry) => /\.tkrtst$/i.test(entry.path)), [tilesets]);
  useEffect(() => {
    const candidate = nativeCandidates.find((entry) => entry.path === nativeBrushPath);
    if (candidate === undefined || nativeBrushes === null) {
      nativeController.current?.abort();
      nativeController.current = null;
      setNativeSelection(null);
      setAnchor(null);
      setNativeBusy(false);
      setNativeMessage(candidate === undefined && nativeBrushPath !== "" ? "The selected native tileset is no longer in this project's inventory." : "");
      return;
    }
    const controller = new AbortController();
    nativeController.current?.abort();
    nativeController.current = controller;
    const request = ++nativeRequest.current;
    const preparedForRevision = nativeBrushes.revision();
    setNativeSelection(null);
    setNativeBusy(true);
    void nativeBrushes.prepare(candidate.path, controller.signal).then((result) => {
      if (controller.signal.aborted || request !== nativeRequest.current) return;
      if (preparedForRevision !== nativeBrushes.revision()) {
        setNativeMessage("The scene changed while the native brush was being prepared. Select brush to prepare again.");
        return;
      }
      if (!result.ok) { setNativeMessage(result.error.message); return; }
      setNativeSelection(result.value);
      if (nativeSelectionIntent.current?.isCurrent()) {
        nativeSelectionIntent.current.publish({
          kind: "tiles", path: result.value.brush.tilesetPath, reference: result.value.brush.tilesetPath,
          label: result.value.brush.tilesetPath, boardTile: null,
          stamp: { width: result.value.brush.width, height: result.value.brush.height },
        });
      }
      setNativeMessage(`Prepared ${result.value.brush.width} × ${result.value.brush.height} native region brush.`);
    }).catch((error: unknown) => {
      if (!controller.signal.aborted && request === nativeRequest.current && preparedForRevision === nativeBrushes.revision()) {
        setNativeMessage(error instanceof Error ? error.message : String(error));
      }
    }).finally(() => {
      if (request === nativeRequest.current) setNativeBusy(false);
    });
    return () => controller.abort();
  }, [nativeBrushPath, nativePrepEpoch, nativeBrushes, nativeCandidates]);
  useEffect(() => () => {
    nativeController.current?.abort();
    nativeStampController.current?.abort();
    nativeStampController.current = null;
  }, []);
  useLayoutEffect(() => {
    if (nativeBrushes === null) return;
    const synchronizeSelection = (): void => {
      const selection = nativeBrushes.session.getSnapshot().selection;
      setNativeBrushPath(selection?.kind === "tiles" && /\.tkrtst$/i.test(selection.path) ? selection.path : "");
    };
    synchronizeSelection();
    const stopSelection = nativeBrushes.session.subscribe((changes, origin) => {
      if (origin === "selection-metadata" || !changes.some((change) => change.field === "selection")) return;
      invalidateStamp("Stamp cancelled because the brush changed.");
      synchronizeSelection();
    });
    let observedRevision = nativeBrushes.revision();
    const stopRevision = nativeBrushes.subscribeRevision?.((stampSignal) => {
      const revision = nativeBrushes.revision();
      if (revision === observedRevision) return;
      observedRevision = revision;
      if (nativeStampController.current?.signal !== stampSignal) invalidateStamp("Stamp cancelled because the scene changed.");
    });
    return () => { stopSelection(); stopRevision?.(); };
  }, [nativeBrushes]);
  useLayoutEffect(() => {
    invalidateStamp("Stamp cancelled because the stamp target changed.");
  }, [activeFloor, anchor, nativeBrushPath, nativeSelection]);
  const invalidateStamp = (message: string): void => {
    const controller = nativeStampController.current;
    if (controller === null) return;
    nativeStampController.current = null;
    controller.abort();
    setNativeStampBusy(false);
    setNativeMessage(message);
  };

  const stampNative = (): void => {
    if (nativeBrushes === null || displayedNativeSelection === null || anchor === null || floor === undefined || disabled || nativeStampBusy) return;
    const controller = new AbortController();
    nativeStampController.current?.abort();
    nativeStampController.current = controller;
    const expectedRevision = nativeBrushes.revision();
    const request = {
      token: displayedNativeSelection.token, tilesetPath: displayedNativeSelection.brush.tilesetPath, floor: activeFloor,
      x: anchor[0], y: anchor[1], expectedRevision,
    };
    setNativeStampBusy(true);
    setNativeMessage(`Stamping at ${request.x}, ${request.y} on ${request.floor}…`);
    void nativeBrushes.stamp(request, controller.signal).then((result) => {
      if (controller.signal.aborted) return;
      // Completion is no longer pending when its own anchor reset renders.
      if (nativeStampController.current === controller) nativeStampController.current = null;
      setNativeMessage(result.ok ? "Native region brush stamped." : result.rejection.message);
      if (result.ok) setAnchor(null);
    }).catch((error: unknown) => {
      if (!controller.signal.aborted) setNativeMessage(error instanceof Error ? error.message : String(error));
    }).finally(() => {
      if (nativeStampController.current === controller) nativeStampController.current = null;
      if (!controller.signal.aborted) setNativeStampBusy(false);
    });
  };
  const chooseNativeAnchor = (point: Point): void => {
    if (displayedNativeSelection === null) return;
    invalidateStamp("Stamp cancelled because the anchor changed.");
    setAnchor(point);
    setNativeMessage(`Stamp anchor selected at ${point[0]}, ${point[1]}; use Stamp brush to apply.`);
  };
  const nativeCommandContext: NativeBrushCommandContext = {
    canSelect: nativeBrushes !== null && nativeBrushPath !== "" && nativeCandidates.some((entry) => entry.path === nativeBrushPath) && !nativeBusy && !nativeStampBusy,
    canOpen: displayedNativeSelection !== null && onOpenAsset !== undefined,
    canStamp: nativeBrushes !== null && displayedNativeSelection !== null && anchor !== null && tool === "native-brush" && !nativeBusy && !nativeStampBusy && !disabled,
    canChooseAnchor: nativeBrushes !== null && displayedNativeSelection !== null && tool === "native-brush" && nativeCellFocused && !disabled,
    canCurate: curationPort !== null && onCurateTileset !== undefined && onCurateTileset !== null && nativeCandidates.some((entry) => entry.path === curationCandidatePath),
    canSave: onSave !== undefined && !disabled,
    canPreview: onPreview !== undefined && !previewBusy,
    canRun: onRun !== undefined && !disabled,
    canRefresh: onRefreshAssets !== undefined && !disabled,
    canOpenTile: onOpenAsset !== undefined && !disabled && choice !== undefined && "tile" in (choice?.tile ?? {}),
    save: () => onSave?.(),
    preview: () => { void showPreview(); },
    play: () => onRun?.(),
    refresh: () => onRefreshAssets?.(),
    openTile: () => { const tile = choice?.tile; if (tile !== undefined && "tile" in tile) onOpenAsset?.(tile.tile); },
    curate: () => { if (curationPort !== null && onCurateTileset !== undefined && onCurateTileset !== null && nativeCandidates.some((entry) => entry.path === curationCandidatePath)) { onCurateTileset(curationCandidatePath); setCuratingPath(curationCandidatePath); } },
    select: () => {
      const candidate = nativeCandidates.find((entry) => entry.path === nativeBrushPath);
      if (candidate === undefined || nativeBrushes === null) return;
      nativeSelectionIntent.current = beginBrowserSelectionIntent(nativeBrushes.session);
      setNativeMessage(`Preparing ${candidate.path}…`);
      setNativeSelection(null);
      setAnchor(null);
      setNativePrepEpoch((epoch) => epoch + 1);
    },
    open: () => { if (displayedNativeSelection !== null) onOpenAsset?.(displayedNativeSelection.brush.sourcePath); },
    chooseAnchor: () => {
      const grid = nativeGrid.current;
      const cell = grid?.ownerDocument.activeElement;
      if (grid === null || !(cell instanceof HTMLButtonElement) || !grid.contains(cell)) return;
      const x = Number(cell.dataset.sceneCellX);
      const y = Number(cell.dataset.sceneCellY);
      if (Number.isSafeInteger(x) && Number.isSafeInteger(y)) chooseNativeAnchor([x, y]);
    },
    stamp: stampNative,
  };
  const nativeCommands = useEditorCommands(NATIVE_BRUSH_COMMANDS, nativeCommandContext);
  if (curatingPath !== null && curationPort !== null) {
    return <TilesetCurationPanel port={curationPort} initialRequest={{ action: "open", path: curatingPath }} onClose={() => setCuratingPath(null)} onPublished={() => onRefreshAssets?.()} />;
  }

  const chooseTool = (next: Tool): void => {
    if (next !== tool) invalidateStamp("Stamp cancelled because the terrain tool changed.");
    setTool(next);
    setAnchor(null);
  };
  const choosePack = (path: string): void => {
    setPackPath(path);
    setPackAsset(packs.find((entry) => entry.path === path)?.assets[0]?.id ?? "");
  };
  const clickCell = (x: number, y: number): void => {
    if (disabled || floor === undefined) return;
    if (tool === "pack") {
      const chosen = compatiblePacks.find((entry) => entry.path === packPath);
      const asset = chosen?.assets.find((entry) => entry.id === packAsset);
      if (asset === undefined) return;
      const at = placementPointForCell(scene, asset.anchor.snap, x, y);
      if (at === null) return;
      const placed = placeScenePackAsset(scene, { pack: packPath, asset: asset.id, floor: activeFloor }, at.x, at.y);
      onChange(placed.scene);
      setPlacementId(placed.instanceId);
      return;
    }
    if (tool === "select") {
      const hit = [...regions].reverse().find((region) => region.floor === activeFloor && contains(region, x, y));
      setSelectedId(hit?.id ?? "");
      return;
    }
    if (tool === "tile" || tool === "empty" || tool === "clear") {
      if (tool === "tile" && choice === undefined) return;
      const existing = overrides.find((entry) => entry.floor === activeFloor && entry.cell[0] === x && entry.cell[1] === y);
      const rest = overrides.filter((entry) => entry.floor !== activeFloor || entry.cell[0] !== x || entry.cell[1] !== y);
      const tile = tool === "empty" ? {} : choice?.tile;
      onChange({ ...scene, tileOverrides: tool === "clear" || tile === undefined ? rest : [...rest, { ...existing, floor: activeFloor, cell: [x, y], tile }] });
      return;
    }
    if (tool === "native-brush") {
      chooseNativeAnchor([x, y]);
      return;
    }
    if (tool === "paint" && terrain === undefined) return;
    if (tool === "reshape" && selected === undefined) return;
    if (anchor === null) { setAnchor([x, y]); return; }
    const coverage = rectangle(anchor, [x, y]);
    setAnchor(null);
    if (tool === "reshape" && selected !== undefined) {
      onChange({ ...scene, terrainRegions: regions.map((region) => region === selected ? { ...region, coverage } : region) });
    } else if (terrain !== undefined && tileset !== undefined) {
      const id = newRegionId(regions);
      const region: SceneTerrainRegion = { id, floor: activeFloor, terrain: { tileset: tileset.path, terrain: terrain.id }, coverage };
      onChange({ ...scene, terrainRegions: [...regions, region] });
      setSelectedId(id);
    }
  };

  return <CommandScope as="section" class="tkr-board-properties" aria-label="Scene terrain editor" data-tkr-editor="Scene terrain" commands={nativeCommands}>
    <h2>Scene terrain</h2>
    <div>
      {onSave !== undefined && <CommandButton command="terrain.save" data-editor-save="true">Save</CommandButton>}
      {onPreview !== undefined && <CommandButton command="terrain.preview" aria-disabled={previewBusy ? "true" : "false"}>Preview build</CommandButton>}
      {onRun !== undefined && <CommandButton command="terrain.play">Play</CommandButton>}
    </div>
    {previewBusy && <progress aria-label="Building scene preview" />}
    {picture?.ok === true && <figure class="tkr-scene-preview">
      <canvas ref={previewCanvas} width={picture.width} height={picture.height} role="img" aria-label="Compiled scene preview">The preview canvas is unavailable.</canvas>
      <figcaption>Current scene as it would appear in the game. Previewing does not save it.</figcaption>
      {picture.warnings.length > 0 && <ul aria-label="Preview warnings">{picture.warnings.map((warning) => <li key={warning}>{warning}</li>)}</ul>}
    </figure>}
    <div role="status" aria-label="Scene preview status">{picture?.ok === false ? picture.message : ""}</div>
    {(nativeBrushes !== null || (onCurateTileset !== undefined && onCurateTileset !== null)) && <section aria-label="Native region brush">
      <h3>Native region brush</h3>
      <p>Choose a saved .tkrtst tileset from this project's inventory. Selecting a brush does not stamp it.</p>
      <label>Saved native tileset <select value={nativeBrushPath} disabled={disabled || nativeBusy || nativeStampBusy} onChange={(event) => {
        const path = event.currentTarget.value;
        nativeSelectionIntent.current = nativeBrushes === null ? null : beginBrowserSelectionIntent(nativeBrushes.session);
        setNativeBrushPath(path);
        setNativeSelection(null);
        setAnchor(null);
        invalidateStamp("Stamp cancelled because the brush changed.");
      }}>
        <option value="">Choose native tileset</option>
        {nativeCandidates.map((entry) => <option key={entry.path} value={entry.path}>{entry.path}</option>)}
      </select></label>
      {onCurateTileset === undefined || onCurateTileset === null ? null : <><label>Native tileset to curate <select aria-label="Native tileset to curate" value={curationCandidatePath} onChange={(event) => setCurationCandidatePath(event.currentTarget.value)}><option value="">Choose native inventory candidate</option>{nativeCandidates.map((entry) => <option key={entry.path} value={entry.path}>{entry.path}</option>)}</select></label><CommandButton command="terrain.curateNativeTileset">Curate selected tileset</CommandButton></>}
      <div class="tkr-native-brush-actions">
        <CommandButton command="terrain.nativeBrushSelect">Select brush</CommandButton>
        <CommandButton command="terrain.nativeBrushOpen">Open artwork</CommandButton>
        <CommandButton command="terrain.nativeBrushStamp">Stamp brush</CommandButton>
      </div>
      {displayedNativeSelection !== null && <figure class="tkr-native-brush-preview">
        <canvas ref={nativeBrushCanvas} width={displayedNativeSelection.brush.picture.w} height={displayedNativeSelection.brush.picture.h}
          role="img" aria-label={`Native region brush footprint ${displayedNativeSelection.brush.width} by ${displayedNativeSelection.brush.height}`} />
        <figcaption>{displayedNativeSelection.brush.width} × {displayedNativeSelection.brush.height} cells · {displayedNativeSelection.brush.tilesetPath}</figcaption>
      </figure>}
      <p role="status" aria-live="polite">{nativeMessage || (nativeBusy ? "Preparing native region brush…" : "")}</p>
    </section>}
    <label>Floor <select value={activeFloor} disabled={disabled} onChange={(event) => {
      invalidateStamp("Stamp cancelled because the floor changed.");
      setFloorId(event.currentTarget.value);
      setSelectedId("");
      setAnchor(null);
    }}>
      {scene.floors.map((entry) => <option key={entry.id} value={entry.id}>{entry.id}</option>)}
    </select></label>
    <label>Tileset <select value={tilesetPath} disabled={disabled} onChange={(event) => {
      const path = event.currentTarget.value;
      setTilesetPath(path);
      setTerrainId(tilesets.find((entry) => entry.path === path)?.terrains[0]?.id ?? "");
      setAnchor(null);
    }}>
      <option value="">Choose tileset</option>{tilesets.map((entry) => <option key={entry.path} value={entry.path}>{entry.path}</option>)}
    </select></label>
    <label>Terrain <select value={terrainId} disabled={disabled || tileset === undefined} onChange={(event) => { setTerrainId(event.currentTarget.value); setAnchor(null); }}>
      <option value="">Choose terrain</option>{tileset?.terrains.map((entry) => <option key={entry.id} value={entry.id}>{entry.label ?? entry.id}</option>)}
    </select></label>
    {problems.length > 0 ? <div role="alert" aria-label="Terrain rules unavailable">
      Terrain rules could not be read, so none are shown as current: {problems.join("; ")}
    </div> : null}
    {onRefreshAssets === undefined ? null : <CommandButton command="terrain.refreshRules" data-tkr-terrain-rules-refresh="true">Refresh terrain rules</CommandButton>}
    {terrain !== undefined ? <section aria-label="Native terrain roles" data-tkr-terrain-roles={terrain.id}>
      <h3>Native terrain rules: {terrain.label}</h3>
      <p>{terrain.roles.neighbours === "cardinal-4" ? "Four neighbours" : terrain.roles.neighbours === "blob-8" ? "Eight neighbours (reduced)" : "Eight neighbours (exact)"}, {terrain.roles.coverage} coverage: {terrain.roles.situations - terrain.roles.missing.length} of {terrain.roles.situations} neighbourhoods have a tile. Native roles are these rules; they are not the legacy 52-slot order, and this terrain is not an original-format set.</p>
      <ul aria-label="Terrain rules">{terrain.roles.rules.map((rule) => <li key={rule.id}>
        {rule.id}: {rule.when} uses {rule.tiles.join(", ")} ({rule.situations} {rule.situations === 1 ? "neighbourhood" : "neighbourhoods"})
      </li>)}</ul>
      {terrain.roles.problems.length > 0
        ? <ul role="alert" aria-label="Terrain rule problems">{terrain.roles.problems.map((problem) => <li key={problem}>{problem}</li>)}</ul>
        : null}
      {terrain.roles.missing.length > 0
        ? <p role="note">Missing role assignments: {terrain.roles.missing.join("; ")}. Painting these neighbourhoods is reported when the scene is built; nothing is replaced.</p>
        : <p>Every neighbourhood has a tile.</p>}
    </section> : null}
    <label>Region <select value={selected?.id ?? ""} disabled={disabled} onChange={(event) => { setSelectedId(event.currentTarget.value); setAnchor(null); }}>
      <option value="">No region selected</option>{regions.filter((region) => region.floor === activeFloor).map((region) => <option key={region.id} value={region.id}>{region.presentation?.friendlyName ?? region.label ?? region.id}</option>)}
    </select></label>
    <label>Manual tile <select data-tkr-manual-tile="true" value={String(tileIndex)} disabled={disabled || assetTiles.length === 0} onChange={(event) => {
      const picked = assetTiles[Number(event.currentTarget.value)];
      if (picked !== undefined) setTileReference(tileReferenceOf(picked.tile));
    }}>
      {assetTiles.map((entry, index) => <option key={index} value={String(index)}>{entry.label}</option>)}
    </select></label>
    {onOpenAsset !== undefined && <CommandButton command="terrain.openTile" data-tkr-tile-open="true">Open tile source</CommandButton>}
    <fieldset disabled={disabled}><legend>Terrain tool</legend>
      {([
        ["select", "Select region"], ["paint", "Paint rectangle"], ["reshape", "Reshape region"],
        ["tile", "Manual tile"], ["empty", "Manual empty"], ["clear", "Clear override"], ["pack", "Place pack asset"],
        ...(nativeBrushes === null ? [] : [["native-brush", "Native region brush"] as const]),
      ] as const).map(([value, label]) => <label key={value}><input type="radio" name="scene-terrain-tool" data-tkr-tool={value} checked={tool === value} onChange={() => chooseTool(value)} />{label}</label>)}
    </fieldset>
    <ScenePackPlacementEditor
      scene={scene}
      packs={packs}
      activeFloor={activeFloor}
      placementId={placementId}
      onSelect={setPlacementId}
      packPath={packPath}
      assetId={packAsset}
      onPackChange={choosePack}
      onAssetChange={setPackAsset}
      onChange={onChange}
      disabled={disabled}
      {...(onOpenAsset === undefined ? {} : { onOpenAsset })}
    />
    <p role="status">{anchor === null
      ? (tool === "paint" || tool === "reshape" ? "Choose the first corner of a rectangle." : tool === "pack" ? "Choose a cell to place the chosen pack asset." : tool === "native-brush" ? "Choose a cell for the prepared native brush, then stamp it using the command." : "Choose a cell.")
      : (tool === "native-brush" ? `Stamp anchor: ${anchor[0]}, ${anchor[1]}.` : `First corner: ${anchor[0]}, ${anchor[1]}. Choose the opposite corner.`)}</p>
    <div class="tkr-terrain-grid">
      <table ref={nativeGrid} role="grid" aria-label="Scene cells"><tbody>
        {Array.from({ length: height }, (_, y) => <tr key={y}>
          {Array.from({ length: width }, (_, x) => {
            const owner = [...regions].reverse().find((region) => region.floor === activeFloor && contains(region, x, y));
            const override = overrides.find((entry) => entry.floor === activeFloor && entry.cell[0] === x && entry.cell[1] === y);
            const description = override !== undefined ? ("tile" in override.tile ? `tile ${override.tile.tile}` : "legacy" in override.tile ? `tile ${override.tile.legacy}` : "empty override") : owner === undefined ? "base" : `terrain ${owner.terrain.terrain}, region ${owner.id}`;
            return <td key={x} role="gridcell"><button type="button" data-editor-commands="exclude" disabled={disabled} aria-label={`Cell ${x}, ${y}: ${description}`} aria-pressed={selected !== undefined && owner?.id === selected.id} title={description} data-scene-cell-x={x} data-scene-cell-y={y}
              onFocus={() => setNativeCellFocused(true)}
              onBlur={(event) => {
                // Keep the command listed while the palette owns focus; all other exits clear cell availability.
                if (!(event.relatedTarget instanceof Element) || event.relatedTarget.closest(".tkr-command-palette-overlay") === null) setNativeCellFocused(false);
              }}
              onClick={() => clickCell(x, y)}>{override !== undefined ? ("tile" in override.tile || "legacy" in override.tile ? "T" : "∅") : owner === undefined ? "·" : owner.id === selected?.id ? "■" : "▧"}</button></td>;
          })}
        </tr>)}
      </tbody></table>
    </div>
  </CommandScope>;
}

/** What identifies a manual tile across a re-read: the reference it names, not where it sits in the list. */
function tileReferenceOf(tile: SceneTerrainCellTile): string {
  if ("tile" in tile && tile.tile !== undefined) return tile.tile;
  if ("legacy" in tile && tile.legacy !== undefined) return tile.legacy;
  return "";
}
