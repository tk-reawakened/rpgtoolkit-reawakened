import { defineCommands, type ArtworkSourceSnapshot } from "@tk-reawakened/editor-model";
import type { ComponentChildren } from "preact";
import { useLayoutEffect, useMemo, useRef, useState } from "preact/hooks";
import { CommandButton, CommandScope, useEditorCommands } from "./command-scope.tsx";
import { useArtworkPixelCanvases, useArtworkPreview, type ArtworkFramePreview } from "./artwork-pixel-preview.tsx";

type Artwork = ArtworkSourceSnapshot["artwork"];

interface ArtworkRegionMapProps {
  readonly artwork: Artwork;
  readonly preview: ArtworkFramePreview;
  readonly inspectEnabled: boolean;
  readonly children: ComponentChildren;
  readonly onInspect: (frameId: string, regionId: string) => void;
}

interface RegionMapCommandContext {
  readonly hasSelection: boolean;
  readonly inspectEnabled: boolean;
  readonly selectFrame: (frameId: string) => void;
  readonly selectRegion: (regionId: string) => void;
  readonly whole: () => void;
  readonly focus: () => void;
  readonly inspect: () => void;
  readonly refresh: () => void;
}

function mapCommandId(kind: "frame" | "region", id: string): string {
  let part = "id";
  for (let index = 0; index < id.length; index += 1) part += id.charCodeAt(index).toString(16).padStart(4, "0");
  return `artworkRegionMap.${kind}.${part}`;
}

export function ArtworkRegionMap({ artwork, preview, inspectEnabled, onInspect, children }: ArtworkRegionMapProps) {
  const [frameId, setFrameId] = useState(artwork.frames[0]?.id ?? "");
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
  const pixels = useArtworkPreview(preview, selectedFrameId);
  const canvases = useArtworkPixelCanvases(pixels.picture, pixels.fail);
  const mapRef = useRef<SVGSVGElement>(null);
  const frameControlRef = useRef<HTMLSelectElement>(null);
  const restoreMapFocus = useRef(false);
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
  ]), [artwork.frames, regions]);
  const registry = useEditorCommands(commands, {
    hasSelection: selectedRegion !== undefined,
    inspectEnabled,
    selectFrame: (nextFrameId: string) => {
      if (nextFrameId !== selectedFrameId || selectedRegion?.id !== regions[0]?.id) rememberMapFocus();
      setFrameId(nextFrameId);
      setSelectedRegionId("");
      setFocused(false);
    },
    selectRegion: (nextRegionId: string) => {
      if (nextRegionId !== selectedRegion?.id) rememberMapFocus();
      setSelectedRegionId(nextRegionId);
    },
    whole: () => {
      if (isFocused) rememberMapFocus();
      setFocused(false);
    },
    focus: () => {
      if (!isFocused) rememberMapFocus();
      setFocused(true);
    },
    inspect: () => { if (frame !== undefined && selectedRegion !== undefined) onInspect(frame.id, selectedRegion.id); },
    refresh: pixels.refresh,
  });
  const run = (id: string): void => { registry.execute(id); };
  const rect = isFocused ? selectedRegion.rect : [0, 0, artwork.canvas[0], artwork.canvas[1]] as const;
  const viewBox = rect.join(" ");

  return <CommandScope class="tkr-artwork-source-workspace" commands={registry}>
    <section class="tkr-artwork-region-map" data-preview={pixels.picture !== null ? "ready" : pixels.loading ? "loading" : "unavailable"}>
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
      <div class="tkr-artwork-region-list" aria-label="Named regions">
        {regions.map((region) => <CommandButton key={region.id} command={region.commandId} aria-pressed={selectedRegion?.id === region.id}>
          Select {region.name} ({region.id})
        </CommandButton>)}
        {regions.length === 0 && <p class="tkr-artwork-region-empty">This frame has no named regions.</p>}
      </div>
    </nav>
    <div class="tkr-artwork-region-workspace">
      <h2>Region map</h2>
      <p class="tkr-artwork-region-description" aria-live="polite" data-artwork-preview-status>{pixels.message}</p>
      {frame === undefined ? <p class="tkr-artwork-region-empty">This artwork source has no frames.</p> : <svg ref={mapRef}
        class="tkr-artwork-region-map-svg" viewBox={viewBox} role="group" aria-label="Region map"
        onFocusCapture={(event) => setFocusRegionId((event.target as Element).getAttribute("data-artwork-map-region") ?? "")}>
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
        </svg>
      </svg>}
      <div class="tkr-artwork-region-actions">
        <CommandButton command="artworkRegionMap.wholeCanvas" aria-pressed={!isFocused}>Whole canvas</CommandButton>
        <CommandButton command="artworkRegionMap.focusRegion" aria-pressed={isFocused}>Focus selected region</CommandButton>
        <CommandButton command="artworkRegionMap.inspectRegion">Edit selected crop</CommandButton>
        <CommandButton command="artworkRegionMap.refreshPreview">Refresh artwork preview</CommandButton>
      </div>
    </div>
    </section>
    {children}
  </CommandScope>;
}
