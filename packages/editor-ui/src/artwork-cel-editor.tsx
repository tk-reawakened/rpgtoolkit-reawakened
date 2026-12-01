import { createEditTracker, defineCommands, type ArtworkSourceSnapshot, type PendingEdits } from "@tk-reawakened/editor-model";
import type { DocumentEdited } from "@tk-reawakened/platform-services";
import { useEffect, useRef, useState } from "preact/hooks";
import { CommandButton, CommandScope, useEditorCommands } from "./command-scope.tsx";
import { TilesetArtEffectsPanel } from "./tileset-art-effects-panel.tsx";
import type { ArtworkSourceViewDocument } from "./artwork-source-view.tsx";

export interface ArtworkPixelRaster { readonly width: number; readonly height: number; readonly pixels: Uint8Array }
/** Browser host supplies bounded, validated immutable PNG reads and an in-memory stage; staging does not write a file. */
export interface ArtworkPixelAccess {
  read(path: string, maxPixelsRemaining?: number): Promise<ArtworkPixelRaster>;
  stage(raster: ArtworkPixelRaster): Promise<{ readonly path: string; accept(): void; discard(): void }>;
}
interface Props {
  readonly doc: ArtworkSourceViewDocument;
  readonly snapshot: ArtworkSourceSnapshot;
  readonly pixels: ArtworkPixelAccess;
  readonly pendingEdits: PendingEdits;
  readonly onEdited: (event: DocumentEdited) => void;
}
interface Loaded { readonly frame: string; readonly layer: string; readonly original: string; readonly revision: number; readonly document: ArtworkSourceViewDocument; readonly rasters: readonly ArtworkPixelRaster[]; readonly names: readonly string[] }
interface Actions { readonly canOpen: boolean; readonly open: () => void; readonly canToggle: boolean; readonly toggle: () => void }
export const ARTWORK_CEL_COMMANDS = defineCommands<Actions>([
  { id: "artworkSource.previewCelEffect", label: "Preview Artwork Cel Effect", description: "Preview an effect on the selected frame and layer without changing its pixels.", category: "Edit", enabled: (actions) => actions.canOpen || "Choose a cel and wait for the document to become editable", run: (actions) => actions.open() },
  { id: "artworkSource.toggleLayerVisibility", label: "Toggle Artwork Layer Visibility", description: "Show or hide the selected artwork layer.", category: "Edit", enabled: (actions) => actions.canToggle || "Choose a layer and wait for the document to become editable", run: (actions) => actions.toggle() },
]);
const messageOf = (error: unknown): string => error instanceof Error ? error.message : String(error);
let viewsMade = 0;

export function ArtworkCelEditor({ doc, snapshot, pixels, pendingEdits, onEdited }: Props) {
  const [frameId, setFrameId] = useState(snapshot.artwork.frames[0]?.id ?? "");
  const [layerId, setLayerId] = useState(snapshot.artwork.layers[0]?.id ?? "");
  const [loaded, setLoaded] = useState<Loaded | null>(null);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const tracker = useRef(createEditTracker());
  const [previewId] = useState(() => `native-artwork-${++viewsMade}`);
  const launcher = useRef<HTMLDivElement>(null);
  const previewRoot = useRef<HTMLDivElement>(null);
  const frameSelector = useRef<HTMLSelectElement>(null);
  useEffect(() => {
    const work = tracker.current;
    const unregister = pendingEdits.register(work);
    return () => { if (work.busy()) void work.idle().then(unregister); else unregister(); };
  }, [pendingEdits]);
  const frame = snapshot.artwork.frames.find((item) => item.id === frameId);
  const layer = snapshot.artwork.layers.find((item) => item.id === layerId);
  const cel = frame?.cels.find((item) => item.layer === layerId);
  const disabled = snapshot.readOnly !== null || snapshot.conflict !== null || snapshot.saving;
  const stale = loaded !== null && (loaded.document !== doc || loaded.revision !== snapshot.revision || loaded.frame !== frameId || loaded.layer !== layerId || loaded.original !== cel?.png);
  const open = async (): Promise<void> => {
    if (cel === undefined || frame === undefined || busy || disabled) return;
    setBusy(true); setMessage(null);
    const revision = snapshot.revision;
    try {
      const original = await pixels.read(cel.png, 16_777_216);
      const cached = new Map<string, ArtworkPixelRaster>([[cel.png, original]]);
      let totalPixels = original.width * original.height;
      const others = frame.cels.filter((candidate) => candidate.layer !== layerId);
      const rasters = [original];
      const names = [`${layer?.name ?? layerId} (${layerId})`];
      for (const candidate of others) {
        let raster = cached.get(candidate.png);
        if (raster === undefined) {
          raster = await pixels.read(candidate.png, 16_777_216 - totalPixels);
          totalPixels += raster.width * raster.height;
          if (totalPixels > 16_777_216) throw new Error("Artwork cel preview exceeds the source's aggregate raster limit.");
          cached.set(candidate.png, raster);
        }
        if (raster.width === original.width && raster.height === original.height) {
          rasters.push(raster);
          names.push(`${snapshot.artwork.layers.find((item) => item.id === candidate.layer)?.name ?? candidate.layer} (${candidate.layer})`);
        }
      }
      if (doc.getSnapshot().revision !== revision) { setMessage("The artwork changed while opening the preview. Try again."); return; }
      setLoaded({ frame: frameId, layer: layerId, original: cel.png, revision, document: doc, rasters, names });
    } catch (error) { setMessage(messageOf(error)); }
    finally { setBusy(false); }
  };
  const toggle = async (): Promise<void> => {
    if (layer === undefined || disabled || busy || loaded !== null) return;
    const finish = tracker.current.begin();
    setBusy(true);
    try {
      const result = await doc.apply({ type: "set-artwork-source-property", collection: "layers", recordId: layer.id, property: "visible", value: !layer.visible });
      if (!result.ok) { setMessage(result.rejection.message); return; }
      const edit = doc.getSnapshot().edits.find((entry) => entry.editId === result.editId);
      onEdited({ document: doc.identity.key, editId: result.editId, label: edit?.label ?? "Change layer visibility" });
    } catch (error) { setMessage(messageOf(error)); }
    finally { setBusy(false); finish(); }
  };
  const commands = useEditorCommands(ARTWORK_CEL_COMMANDS, {
    canOpen: cel !== undefined && !busy && !disabled && loaded === null, open: () => void open(),
    canToggle: layer !== undefined && !busy && !disabled && loaded === null, toggle: () => void toggle(),
  });
  const cancel = (): void => {
    if (busy) return;
    setLoaded(null);
    queueMicrotask(() => {
      const button = launcher.current?.querySelector("button");
      if (button !== null && button !== undefined && !button.disabled) button.focus();
      else frameSelector.current?.focus();
    });
  };
  const apply = async (result: Uint8Array): Promise<void> => {
    if (loaded === null || stale || busy || disabled) return;
    const ownedFocus = previewRoot.current?.contains(document.activeElement) === true;
    const finish = tracker.current.begin();
    setBusy(true);
    let lease: Awaited<ReturnType<ArtworkPixelAccess["stage"]>> | null = null;
    let retained = false;
    try {
      const source = loaded.rasters[0]!;
      lease = await pixels.stage({ width: source.width, height: source.height, pixels: result });
      const current = doc.getSnapshot();
      if (current.revision !== loaded.revision || current.conflict !== null || current.readOnly !== null || current.saving) {
        setMessage("The artwork changed or became unavailable; cancel and open a fresh preview.");
        return;
      }
      const accepted = await doc.apply({ type: "apply-artwork-cel-effect", frameId: loaded.frame, layerId: loaded.layer, original: loaded.original, png: lease.path }, { expectedRevision: loaded.revision });
      if (!accepted.ok) { setMessage(accepted.rejection.message); return; }
      lease.accept(); retained = true;
      const edit = doc.getSnapshot().edits.find((entry) => entry.editId === accepted.editId);
      onEdited({ document: doc.identity.key, editId: accepted.editId, label: edit?.label ?? "Apply artwork cel effect" });
      const restore = ownedFocus && (previewRoot.current?.contains(document.activeElement) === true || document.activeElement === document.body);
      setLoaded(null); setMessage("Effect applied. Save to publish the edited pixels.");
      if (restore) queueMicrotask(() => launcher.current?.querySelector("button")?.focus());
    } catch (error) { setMessage(messageOf(error)); }
    finally {
      if (!retained) lease?.discard();
      setBusy(false);
      finish();
      if (!retained && ownedFocus && document.activeElement === document.body) {
        queueMicrotask(() => { if (document.activeElement === document.body) previewRoot.current?.querySelector("select")?.focus(); });
      }
    }
  };
  return <CommandScope commands={commands} as="section" class="tkr-native-cel" aria-label="Artwork cel effects" onKeyDown={(event) => {
    if (event.key === "Escape" && loaded !== null && !busy && !event.ctrlKey && !event.metaKey && !event.altKey) {
      event.preventDefault(); event.stopPropagation(); cancel(); return false;
    }
    return undefined;
  }}>
    <h2>Frame and layer</h2>
    <label>Frame <select ref={frameSelector} value={frameId} disabled={loaded !== null || busy} onChange={(event) => setFrameId(event.currentTarget.value)}>{snapshot.artwork.frames.map((item) => <option key={item.id} value={item.id}>{item.name} ({item.id})</option>)}</select></label>
    <label>Layer <select value={layerId} disabled={loaded !== null || busy} onChange={(event) => setLayerId(event.currentTarget.value)}>{snapshot.artwork.layers.map((item) => <option key={item.id} value={item.id}>{item.name} ({item.id}){item.visible ? "" : " (hidden)"}</option>)}</select></label>
    <CommandButton command="artworkSource.toggleLayerVisibility">{layer?.visible ? "Hide layer" : "Show layer"}</CommandButton>
    {cel === undefined && <p>This layer has no cel in the selected frame.</p>}
    {loaded === null && <div ref={launcher}><CommandButton command="artworkSource.previewCelEffect">Preview effect</CommandButton></div>}
    {loaded !== null && <div ref={previewRoot}><TilesetArtEffectsPanel id={`artwork-cel-${previewId}`} tiles={loaded.rasters} tile={0} celNames={loaded.names} stale={stale} busy={disabled || busy} applying={busy} onApplyRaster={(result) => void apply(result)} onCancel={cancel} /></div>}
    {message !== null && <p role="status">{message}</p>}
  </CommandScope>;
}
