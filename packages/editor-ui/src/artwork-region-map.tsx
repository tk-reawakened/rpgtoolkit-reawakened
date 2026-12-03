import { defineCommands, type ArtworkSourceSnapshot } from "@tk-reawakened/editor-model";
import { useMemo, useState } from "preact/hooks";
import { CommandButton, CommandScope, useEditorCommands } from "./command-scope.tsx";

type Artwork = ArtworkSourceSnapshot["artwork"];

interface ArtworkRegionMapProps {
  readonly artwork: Artwork;
  readonly onInspect: (frameId: string, regionId: string) => void;
}

interface RegionMapCommandContext {
  readonly hasSelection: boolean;
  readonly selectFrame: (frameId: string) => void;
  readonly selectRegion: (regionId: string) => void;
  readonly whole: () => void;
  readonly focus: () => void;
  readonly inspect: () => void;
}

export function ArtworkRegionMap({ artwork, onInspect }: ArtworkRegionMapProps) {
  const [frameId, setFrameId] = useState(artwork.frames[0]?.id ?? "");
  const frame = artwork.frames.find((candidate) => candidate.id === frameId) ?? artwork.frames[0];
  const regionNames = useMemo(() => new Map(artwork.regions.map((region) => [region.id, region.name])), [artwork.regions]);
  const regions = useMemo(() => frame?.regions.map((entry) => ({
    id: entry.region, name: regionNames.get(entry.region) ?? entry.region, rect: entry.rect,
  })) ?? [], [frame?.regions, regionNames]);
  const [selectedRegionId, setSelectedRegionId] = useState("");
  const selectedRegion = regions.find((region) => region.id === selectedRegionId) ?? regions[0];
  const [focused, setFocused] = useState(false);
  const selectedFrameId = frame?.id ?? "";
  const commands = useMemo(() => defineCommands<RegionMapCommandContext>([
    ...artwork.frames.map((candidate) => ({
      id: `artworkRegionMap.frame.${candidate.id}`,
      label: `Select artwork frame ${candidate.name} (${candidate.id})`,
      description: "Show this frame's authored crop rectangles without changing the source document.",
      category: "View" as const,
      run: (context: RegionMapCommandContext) => context.selectFrame(candidate.id),
    })),
    ...regions.map((region) => ({
      id: `artworkRegionMap.region.${region.id}`,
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
      enabled: (context: RegionMapCommandContext) => context.hasSelection || "Select a region first",
      run: (context: RegionMapCommandContext) => context.inspect() },
  ]), [artwork.frames, regions]);
  const registry = useEditorCommands(commands, {
    hasSelection: selectedRegion !== undefined,
    selectFrame: (nextFrameId: string) => { setFrameId(nextFrameId); setSelectedRegionId(""); setFocused(false); },
    selectRegion: (nextRegionId: string) => { setSelectedRegionId(nextRegionId); },
    whole: () => setFocused(false),
    focus: () => setFocused(true),
    inspect: () => { if (frame !== undefined && selectedRegion !== undefined) onInspect(frame.id, selectedRegion.id); },
  });
  const run = (id: string): void => { registry.execute(id); };
  const isFocused = focused && selectedRegion !== undefined;
  const rect = isFocused ? selectedRegion.rect : [0, 0, artwork.canvas[0], artwork.canvas[1]] as const;
  const viewBox = rect.join(" ");

  return <CommandScope as="section" class="tkr-artwork-region-map" data-tkr-editor="Artwork region map" commands={registry}>
    <nav class="tkr-artwork-region-navigation" aria-label="Artwork regions">
      <label class="tkr-artwork-region-frame-label">Frame
        <select aria-label="Artwork frame" value={selectedFrameId} onChange={(event) => run(`artworkRegionMap.frame.${event.currentTarget.value}`)}>
          {artwork.frames.map((candidate) => <option key={candidate.id} value={candidate.id}>{candidate.name} ({candidate.id})</option>)}
        </select>
      </label>
      {frame !== undefined && <svg class="tkr-artwork-region-overview" viewBox={`0 0 ${artwork.canvas[0]} ${artwork.canvas[1]}`} role="img" aria-label="Region overview">
        <rect class="tkr-artwork-region-canvas" x="0" y="0" width={artwork.canvas[0]} height={artwork.canvas[1]} />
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
        {regions.map((region) => <CommandButton key={region.id} command={`artworkRegionMap.region.${region.id}`} aria-pressed={selectedRegion?.id === region.id}>
          Select {region.name} ({region.id})
        </CommandButton>)}
        {regions.length === 0 && <p class="tkr-artwork-region-empty">This frame has no named regions.</p>}
      </div>
    </nav>
    <div class="tkr-artwork-region-workspace">
      <h2>Region map</h2>
      <p class="tkr-artwork-region-description">Crop positions and sizes only. Artwork pixels are not displayed.</p>
      {frame === undefined ? <p class="tkr-artwork-region-empty">This artwork source has no frames.</p> : <svg class="tkr-artwork-region-map-svg" viewBox={viewBox} role="group" aria-label="Region map">
        <rect class="tkr-artwork-region-canvas" x="0" y="0" width={artwork.canvas[0]} height={artwork.canvas[1]} />
        {regions.map((region) => <rect key={region.id} class="tkr-artwork-region-shape"
          x={region.rect[0]} y={region.rect[1]} width={region.rect[2]} height={region.rect[3]}
          data-artwork-map-region={region.id}
          aria-label={`Map region ${region.name} (${region.id})`} aria-pressed={selectedRegion?.id === region.id}
          role="button" tabIndex={0} onClick={() => run(`artworkRegionMap.region.${region.id}`)}
          onKeyDown={(event) => {
            if (event.key === "Enter" || event.key === " ") {
              event.preventDefault();
              event.stopPropagation();
              run(`artworkRegionMap.region.${region.id}`);
            }
          }} />)}
      </svg>}
      <div class="tkr-artwork-region-actions">
        <CommandButton command="artworkRegionMap.wholeCanvas" aria-pressed={!isFocused}>Whole canvas</CommandButton>
        <CommandButton command="artworkRegionMap.focusRegion" aria-pressed={isFocused}>Focus selected region</CommandButton>
        <CommandButton command="artworkRegionMap.inspectRegion">Edit selected crop</CommandButton>
      </div>
    </div>
  </CommandScope>;
}
