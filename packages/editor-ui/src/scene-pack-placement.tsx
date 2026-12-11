import { copyScenePackPlacement, defineCommands, findTerrainScenePack, moveScenePackPlacement, placeScenePackAsset, removeScenePackPlacement, scenePackPlacementMissing, type Scene, type TerrainScenePack } from "@tk-reawakened/editor-model";
import { useState } from "preact/hooks";
import { CommandButton, CommandScope, useEditorCommands } from "./command-scope.tsx";

/**
 * The native asset picker's pack placements: choose a compatible pack and one of its local assets,
 * then place it, and select a placement to view its floor and anchor, move it, copy it under a fresh
 * instance ID, or remove it. A placement whose pack or asset is missing stays listed as a reference
 * and can still be moved or deleted; it is never silently dropped.
 */
export interface ScenePackPlacementEditorProps {
  readonly scene: Scene;
  readonly packs: readonly TerrainScenePack[];
  readonly activeFloor: string;
  readonly placementId: string;
  readonly onSelect: (instanceId: string) => void;
  readonly packPath: string;
  readonly assetId: string;
  readonly onPackChange: (path: string) => void;
  readonly onAssetChange: (asset: string) => void;
  readonly onChange: (scene: Scene) => void;
  readonly disabled?: boolean;
  readonly onOpenAsset?: (path: string) => void;
}

interface ScenePackCommandContext {
  readonly canOpenPack: boolean;
  readonly canPlace: boolean;
  readonly canMove: boolean;
  readonly hasSelection: boolean;
  readonly canOpenPlacement: boolean;
  openPack(): void;
  place(): void;
  move(): void;
  copy(): void;
  remove(): void;
  openPlacement(): void;
}

const SCENE_PACK_COMMANDS = defineCommands<ScenePackCommandContext>([
  { id: "scenePack.openSource", label: "Open pack source", description: "Open the chosen pack's own file in its editor. Nothing in the scene changes.", category: "Go",
    enabled: (context) => context.canOpenPack ? true : "Choose a pack first, or this host cannot open assets.", run: (context) => context.openPack() },
  { id: "scenePack.place", label: "Place asset", description: "Place the chosen pack asset on this floor at the entered position. This is one scene edit and is not saved yet.", category: "Edit",
    enabled: (context) => context.canPlace ? true : "Choose a compatible pack asset and a known floor, and enter whole-number X and Y.", run: (context) => context.place() },
  { id: "scenePack.move", label: "Apply placement", description: "Move the selected placement to the edited floor and position. This is one scene edit and is not saved yet.", category: "Edit",
    enabled: (context) => context.canMove ? true : "Select a placement and change its floor or position first.", run: (context) => context.move() },
  { id: "scenePack.copy", label: "Copy placement", description: "Make a copy of the selected placement under a fresh instance id. One scene edit, unsaved.", category: "Edit",
    enabled: (context) => context.hasSelection ? true : "Select a placement first.", run: (context) => context.copy() },
  { id: "scenePack.remove", label: "Delete placement", description: "Remove the selected placement from this scene. Its generated image stays with the scene's build history. One scene edit, unsaved.", category: "Edit",
    enabled: (context) => context.hasSelection ? true : "Select a placement first.", run: (context) => context.remove() },
  { id: "scenePack.openPlacementSource", label: "Open placement source", description: "Open the selected placement's pack file in its editor. Nothing in the scene changes.", category: "Go",
    enabled: (context) => context.canOpenPlacement ? true : "Select a placement whose pack is present, or this host cannot open assets.", run: (context) => context.openPlacement() },
]);

const wholeNumber = (text: string): number | null => {
  const value = Number(text);
  return text.trim() !== "" && Number.isInteger(value) ? value : null;
};

type PlacementFields = { readonly floor: string; readonly x: string; readonly y: string };

export function ScenePackPlacementEditor(props: ScenePackPlacementEditorProps) {
  const { scene, packs, activeFloor, placementId, onSelect, packPath, assetId, onPackChange, onAssetChange, onChange, disabled = false, onOpenAsset } = props;
  const placements = scene.placedPacks ?? [];
  const selected = placements.find((placement) => placement.instanceId === placementId);
  const chosenPack = packs.find((pack) => pack.path === packPath);
  const chosenAsset = chosenPack?.assets.find((asset) => asset.id === assetId);
  const selectedPack = selected === undefined ? null : findTerrainScenePack(packs, selected.pack);
  const missing = selected === undefined ? null : scenePackPlacementMissing(packs, selected);
  const authoringPacks = packs.filter((pack) => pack.external !== true);
  const source = { instanceId: selected?.instanceId ?? "", floor: selected?.floor ?? activeFloor, x: String(selected?.x ?? 0), y: String(selected?.y ?? 0) };
  const [draft, setDraft] = useState<{ readonly source: typeof source; readonly fields: PlacementFields } | null>(null);
  const [message, setMessage] = useState("");
  // Select/copy starts a new draft immediately. An effect after render could otherwise overwrite
  // the first keystroke while the new selection is already visible.
  const fields = draft !== null && draft.source.instanceId === source.instanceId && draft.source.floor === source.floor
    && draft.source.x === source.x && draft.source.y === source.y ? draft.fields : source;
  const { floor, x, y } = fields;
  const setField = (field: keyof PlacementFields, value: string) => setDraft({ source, fields: { ...fields, [field]: value } });

  const point = { x: wholeNumber(x), y: wholeNumber(y) };
  const floorKnown = scene.floors.some((entry) => entry.id === floor);
  const canPlace = !disabled && chosenPack !== undefined && chosenAsset !== undefined
    && chosenPack.projection === scene.projection && floorKnown && point.x !== null && point.y !== null;
  const changed = selected !== undefined && floorKnown && point.x !== null && point.y !== null
    && (selected.floor !== floor || selected.x !== point.x || selected.y !== point.y);
  const canMove = !disabled && changed;
  const description = (placement: (typeof placements)[number]): string => {
    const state = scenePackPlacementMissing(packs, placement);
    return `${placement.instanceId} — ${placement.pack}#${placement.asset}${state === "pack" ? " (missing pack)" : state === "asset" ? " (missing asset)" : ""}`;
  };

  const commands = useEditorCommands(SCENE_PACK_COMMANDS, {
    canOpenPack: !disabled && chosenPack !== undefined && onOpenAsset !== undefined,
    canPlace,
    canMove,
    hasSelection: !disabled && selected !== undefined,
    canOpenPlacement: !disabled && selected !== undefined && selectedPack !== null && onOpenAsset !== undefined,
    openPack: () => { if (chosenPack !== undefined) onOpenAsset?.(chosenPack.path); },
    place: () => {
      if (chosenPack === undefined || chosenAsset === undefined || point.x === null || point.y === null) return;
      const placed = placeScenePackAsset(scene, { pack: chosenPack.path, asset: chosenAsset.id, floor }, point.x, point.y);
      onChange(placed.scene);
      onSelect(placed.instanceId);
      setMessage(`Placed ${chosenPack.path}#${chosenAsset.id} as ${placed.instanceId}.`);
    },
    move: () => {
      if (selected === undefined || point.x === null || point.y === null) return;
      const moved = moveScenePackPlacement(scene, selected.instanceId, { floor, x: point.x, y: point.y });
      if (moved === null) { setMessage(`Placement ${selected.instanceId} is no longer in the scene.`); return; }
      onChange(moved);
      setMessage(`Moved ${selected.instanceId} to ${floor} at ${point.x}, ${point.y}.`);
    },
    copy: () => {
      if (selected === undefined) return;
      const copied = copyScenePackPlacement(scene, selected.instanceId);
      if (copied === null) { setMessage(`Placement ${selected.instanceId} is no longer in the scene.`); return; }
      onChange(copied.scene);
      onSelect(copied.instanceId);
      setMessage(`Copied ${selected.instanceId} to ${copied.instanceId}.`);
    },
    remove: () => {
      if (selected === undefined) return;
      const removed = selected.instanceId;
      onChange(removeScenePackPlacement(scene, removed));
      onSelect("");
      setMessage(`Removed placement ${removed}. Its generated image stays with the scene's build history and the board no longer lists it.`);
    },
    openPlacement: () => { if (selectedPack !== null) onOpenAsset?.(selectedPack.path); },
  });

  return <CommandScope commands={commands} as="section" class="tkr-board-properties" aria-label="Pack placements" data-tkr-pack-placements="true">
    <h3>Pack placements</h3>
    <label>Pack source <select data-tkr-pack-source="true" aria-label="Pack source" value={packPath} disabled={disabled} onChange={(event) => onPackChange(event.currentTarget.value)}>
      <option value="">Choose pack</option>
      {authoringPacks.map((pack) => <option key={pack.path} value={pack.path} disabled={pack.projection !== scene.projection}>{pack.projection === scene.projection ? pack.path : `${pack.path} (${pack.projection} pack)`}</option>)}
    </select></label>
    <label>Pack asset <select data-tkr-pack-asset="true" aria-label="Pack asset" value={assetId} disabled={disabled || chosenPack === undefined} onChange={(event) => onAssetChange(event.currentTarget.value)}>
      <option value="">Choose asset</option>
      {(chosenPack?.assets ?? []).map((asset) => <option key={asset.id} value={asset.id}>{asset.name === asset.id ? asset.id : `${asset.name} (${asset.id})`}</option>)}
    </select></label>
    {onOpenAsset !== undefined && <CommandButton command="scenePack.openSource" data-tkr-pack-open="true">Open pack source</CommandButton>}
    <label>Pack placement <select data-tkr-placement-select="true" aria-label="Pack placement" value={selected?.instanceId ?? ""} disabled={disabled} onChange={(event) => { onSelect(event.currentTarget.value); setMessage(""); }}>
      <option value="">No placement selected</option>
      {placements.map((placement) => <option key={placement.instanceId} value={placement.instanceId}>{description(placement)}</option>)}
    </select></label>
    <label>Placement floor <select data-tkr-placement-floor="true" aria-label="Placement floor" value={floor} disabled={disabled} onChange={(event) => setField("floor", event.currentTarget.value)}>
      {scene.floors.map((entry) => <option key={entry.id} value={entry.id}>{entry.id}</option>)}
    </select></label>
    <label>Placement X <input data-tkr-placement-x="true" aria-label="Placement X" type="number" step="1" value={x} disabled={disabled} onInput={(event) => setField("x", event.currentTarget.value)} /></label>
    <label>Placement Y <input data-tkr-placement-y="true" aria-label="Placement Y" type="number" step="1" value={y} disabled={disabled} onInput={(event) => setField("y", event.currentTarget.value)} /></label>
    <div>
      <CommandButton command="scenePack.place" data-tkr-placement-add="true">Place asset</CommandButton>
      <CommandButton command="scenePack.move" data-tkr-placement-move="true">Apply placement</CommandButton>
      <CommandButton command="scenePack.copy" data-tkr-placement-copy="true">Copy placement</CommandButton>
      <CommandButton command="scenePack.remove" data-tkr-placement-delete="true">Delete placement</CommandButton>
      {onOpenAsset !== undefined && <CommandButton command="scenePack.openPlacementSource" data-tkr-placement-open="true">Open placement source</CommandButton>}
    </div>
    {missing !== null && selected !== undefined && <p role="status" data-tkr-placement-missing="true">
      Placement {selected.instanceId} references a missing {missing}: {missing === "pack" ? selected.pack : `${selected.pack}#${selected.asset}`}. It stays visible and can be moved or deleted.
    </p>}
    <p role="status">{message}</p>
  </CommandScope>;
}
