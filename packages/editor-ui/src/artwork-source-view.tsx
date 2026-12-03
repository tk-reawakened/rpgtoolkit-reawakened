import { createEditTracker, defineCommands, type ArtworkSourceCommand, type ArtworkSourceSnapshot, type PendingEdits } from "@tk-reawakened/editor-model";
import type { Capability, DocumentEdited } from "@tk-reawakened/platform-services";
import { useLayoutEffect, useRef, useState } from "preact/hooks";
import { CommandButton, CommandScope, useEditorCommands } from "./command-scope.tsx";
import { ArtworkRegionMap } from "./artwork-region-map.tsx";
import type { ViewDocument } from "./mount.ts";
import { useDocumentSnapshot } from "./use-document.ts";

export type ArtworkSourceViewDocument = ViewDocument<ArtworkSourceSnapshot, ArtworkSourceCommand>;
export interface ArtworkSourceViewProps {
  readonly doc: ArtworkSourceViewDocument;
  readonly capabilities: ReadonlySet<Capability>;
  readonly pendingEdits: PendingEdits;
  readonly onEdited: (event: DocumentEdited) => void;
}
type Drafts = Readonly<Record<string, string>>;
const draftKey = (recordId: string, property: string): string => JSON.stringify([recordId, property]);
const problem = (error: unknown): string => error instanceof Error ? error.message : String(error);

interface RegionCropContext {
  readonly enabled: boolean;
  readonly stale: boolean;
  readonly apply: () => void;
  readonly discard: () => void;
}
const REGION_CROP_COMMANDS = defineCommands<RegionCropContext>([
  { id: "artworkSource.applyRegionCrop", label: "Apply artwork region crop", description: "Save the edited bounds of this frame's existing artwork region.", category: "Edit",
    enabled: (context) => context.enabled || "The artwork source cannot be edited now", run: (context) => context.apply() },
  { id: "artworkSource.discardStaleRegionCrop", label: "Discard stale artwork region crop", description: "Discard this frame's stale unapplied crop drafts.", category: "Edit",
    enabled: (context) => context.stale || "There is no stale artwork crop draft to discard", run: (context) => context.discard() },
]);

type CropRect = readonly [number, number, number, number];
interface RegionCropEditorProps {
  readonly frameId: string;
  readonly regionId: string;
  readonly rect: CropRect;
  readonly canvas: readonly [number, number];
  readonly disabled: boolean;
  readonly value: (axis: string, actual: number) => string;
  readonly revision: (axis: string) => number;
  readonly hasDraft: boolean;
  readonly baseline: CropRect | undefined;
  readonly setValue: (axis: string, value: string) => void;
  readonly run: (command: ArtworkSourceCommand) => Promise<boolean>;
  readonly accepted: (revisions: readonly number[], rect: CropRect) => void;
  readonly discardDraft: () => void;
  readonly report: (message: string) => void;
}
function RegionCropEditor({ frameId, regionId, rect, canvas, disabled, value, revision, hasDraft, baseline, setValue, run, accepted, discardDraft, report }: RegionCropEditorProps) {
  const axes = ["X", "Y", "Width", "Height"] as const;
  const apply = (): void => {
    if (hasDraft && baseline !== undefined && axes.some((_, index) => baseline[index] !== rect[index])) {
      report(`The ${regionId} crop changed elsewhere (draft baseline ${baseline.join(",")}, current ${rect.join(",")}). Your draft is preserved. Discard it explicitly or re-enter the crop against the current geometry.`);
      return;
    }
    const next = axes.map((axis, index) => {
      const raw = value(axis, rect[index]!);
      return raw.trim() === "" || !Number.isInteger(Number(raw)) ? null : Number(raw);
    });
    if (next.some((coordinate) => coordinate === null) || next[2]! < 1 || next[3]! < 1
      || next[0]! + next[2]! > canvas[0] || next[1]! + next[3]! > canvas[1]) {
      report(`The ${regionId} crop must have a positive size wholly within the canvas.`);
      return;
    }
    const revisions = axes.map(revision);
    const command: ArtworkSourceCommand = {
      type: "set-artwork-source-region-rect", frameId, regionId,
      previousRect: hasDraft && baseline !== undefined ? baseline : rect,
      rect: next as unknown as CropRect,
    };
    void run(command).then((wasAccepted) => { if (wasAccepted) accepted(revisions, next as unknown as CropRect); });
  };
  const stale = hasDraft && baseline !== undefined && axes.some((_, index) => baseline[index] !== rect[index]);
  const commands = useEditorCommands(REGION_CROP_COMMANDS, { enabled: !disabled, stale, apply, discard: () => {
    discardDraft();
    report(`The ${regionId} crop draft was discarded.`);
  } });
  return <CommandScope as="fieldset" data-tkr-editor="Artwork region" data-artwork-frame={frameId} data-artwork-region={regionId} commands={commands}>
    <legend>{regionId} crop</legend>
    {axes.map((axis, index) => <label key={axis}>
      {axis}{" "}<input type="number" name={axis.toLowerCase()} min={axis === "Width" || axis === "Height" ? 1 : 0}
        max={canvas[axis === "X" || axis === "Width" ? 0 : 1]}
        value={value(axis, rect[index]!)} disabled={disabled} onInput={(event) => setValue(axis, event.currentTarget.value)} />
    </label>)}
    <CommandButton command="artworkSource.applyRegionCrop">Apply crop</CommandButton>
    {stale && <p role="status">This crop changed elsewhere. Your draft is preserved; discard it explicitly before re-entering the crop.</p>}
    {stale && <CommandButton command="artworkSource.discardStaleRegionCrop">Discard stale crop draft</CommandButton>}
  </CommandScope>;
}

/** Edits approved scalar artwork-source fields through the shared document lifecycle; pixels and recipes are not authored here. */
export function ArtworkSourceView({ doc, capabilities, pendingEdits, onEdited }: ArtworkSourceViewProps) {
  const snapshot = useDocumentSnapshot(doc);
  const submitted = useRef(createEditTracker());
  const queue = useRef(Promise.resolve());
  const revisions = useRef<Record<string, number>>({});
  const [drafts, setDrafts] = useState<Drafts>({});
  const draftsRef = useRef(drafts);
  draftsRef.current = drafts;
  const cropBases = useRef<Record<string, CropRect>>({});
  const dirtyCropAxes = useRef(new Set<string>());
  const [message, setMessage] = useState<string | null>(null);
  const [resolving, setResolving] = useState(false);
  const inspector = useRef<HTMLElement>(null);
  const discardDrafts = (): void => {
    setDrafts({});
    cropBases.current = {};
    dirtyCropAxes.current.clear();
  };
  useLayoutEffect(() => pendingEdits.register({
    busy: () => submitted.current.busy(),
    holdsDraft: () => Object.keys(draftsRef.current).length > 0,
    refusal: (reason) => (reason === "explicit" || reason === "guard" || reason === "package-preflight")
      && Object.keys(draftsRef.current).length > 0
      ? "Apply or discard the unapplied artwork fields before saving or packaging."
      : null,
    idle: async (reason) => {
      await submitted.current.idle(reason);
      if (reason === "revert") discardDrafts();
    },
  }), [pendingEdits]);
  const run = (command: ArtworkSourceCommand): Promise<boolean> => {
    const finish = submitted.current.begin();
    const operation = queue.current.then(async () => {
      try {
        const result = await doc.apply(command);
        if (!result.ok) { setMessage(result.rejection.message); return false; }
        const edit = doc.getSnapshot().edits.find((entry) => entry.editId === result.editId);
        onEdited({ document: doc.identity.key, editId: result.editId, label: edit?.label ?? "Edit artwork source" });
        setMessage(null);
        return true;
      } catch (error) { setMessage(problem(error)); return false; }
      finally { finish(); }
    });
    queue.current = operation.then(() => undefined);
    return operation;
  };
  const save = async (): Promise<void> => {
    try {
      const settled = await pendingEdits.settle("explicit");
      if (!settled.ok) { setMessage(settled.message); return; }
      const result = await doc.save();
      setMessage(result.ok ? "Artwork source saved." : result.failure.message);
    } catch (error) { setMessage(problem(error)); }
  };
  const resolve = async (choice: "keep-local" | "reload"): Promise<void> => {
    setResolving(true);
    try {
      const result = await doc.resolveConflict(choice);
      if (!result.ok) setMessage(result.message);
      else if (choice === "keep-local" && capabilities.has("conflictAutoSave")) {
        const saved = await doc.save();
        setMessage(saved.ok ? "Artwork source saved." : saved.failure.message);
      } else {
        if (choice === "reload") discardDrafts();
        setMessage(null);
      }
    } catch (error) { setMessage(problem(error)); }
    finally { setResolving(false); }
  };
  const disabled = snapshot.readOnly !== null || snapshot.conflict !== null || snapshot.saving;
  const artwork = snapshot.artwork;
  const value = (recordId: string, property: string, actual: string | number): string => drafts[draftKey(recordId, property)] ?? String(actual);
  const regionRect = (frameId: string, regionId: string, rect: CropRect) => {
    const regionKey = `${frameId}:${regionId}`;
    const baseline = cropBases.current[regionKey];
    const hasDraft = ["X", "Y", "Width", "Height"].some((axis) => dirtyCropAxes.current.has(draftKey(regionKey, axis)));
    return <RegionCropEditor key={regionKey} frameId={frameId} regionId={regionId} rect={rect}
      canvas={artwork.canvas} disabled={disabled} hasDraft={hasDraft} baseline={baseline}
      value={(axis, actual) => value(regionKey, axis, actual)}
      revision={(axis) => revisions.current[draftKey(regionKey, axis)] ?? 0}
      setValue={(axis, nextValue) => {
        const key = draftKey(regionKey, axis);
        if (!dirtyCropAxes.current.has(key)) {
          if (!hasDraft) cropBases.current[regionKey] = [...rect] as CropRect;
          dirtyCropAxes.current.add(key);
        }
        revisions.current[key] = (revisions.current[key] ?? 0) + 1;
        setDrafts((previous) => ({ ...previous, [key]: nextValue }));
      }}
      run={run}
      accepted={(submittedRevisions, acceptedRect) => {
        cropBases.current[regionKey] = [...acceptedRect] as CropRect;
        const axes = ["X", "Y", "Width", "Height"] as const;
        axes.forEach((axis, index) => {
          const key = draftKey(regionKey, axis);
          if ((revisions.current[key] ?? 0) === submittedRevisions[index]) dirtyCropAxes.current.delete(key);
        });
        if (!axes.some((axis) => dirtyCropAxes.current.has(draftKey(regionKey, axis)))) delete cropBases.current[regionKey];
        setDrafts((previous) => {
          const updated = { ...previous };
          axes.forEach((axis, index) => {
            const key = draftKey(regionKey, axis);
            if ((revisions.current[key] ?? 0) === submittedRevisions[index]) delete updated[key];
          });
          return updated;
        });
      }}
      discardDraft={() => {
        delete cropBases.current[regionKey];
        for (const axis of ["X", "Y", "Width", "Height"]) {
          const key = draftKey(regionKey, axis);
          dirtyCropAxes.current.delete(key);
          setDrafts((previous) => { const updated = { ...previous }; delete updated[key]; return updated; });
        }
      }}
      report={setMessage} />;
  };
  const field = (collection: "layers" | "regions" | "frames", recordId: string, property: string, label: string, actual: string | number) => <label>
    {label}{" "}<input type="text" value={value(recordId, property, actual)} disabled={disabled} onInput={(event) => {
      const key = draftKey(recordId, property);
      revisions.current[key] = (revisions.current[key] ?? 0) + 1;
      const text = event.currentTarget.value;
      setDrafts((previous) => ({ ...previous, [key]: text }));
    }} />{" "}
    <button type="button" disabled={disabled} onClick={() => {
      const key = draftKey(recordId, property);
      const revision = revisions.current[key] ?? 0;
      const raw = value(recordId, property, actual);
      if (typeof actual === "number" && (raw.trim() === "" || !Number.isInteger(Number(raw)))) { setMessage(`${label} must be a whole number.`); return; }
      const command: ArtworkSourceCommand = {
        type: "set-artwork-source-property", collection, recordId, property,
        value: typeof actual === "number" ? Number(raw) : raw,
      };
      void run(command).then((accepted) => {
        if (accepted && (revisions.current[key] ?? 0) === revision) setDrafts((previous) => { const next = { ...previous }; delete next[key]; return next; });
      });
    }}>Apply</button>
  </label>;
  const inspectCrop = (frameId: string, regionId: string): void => {
    const input = inspector.current?.querySelector<HTMLInputElement>(
      `[data-artwork-frame="${frameId}"][data-artwork-region="${regionId}"] input[name="x"]`,
    );
    input?.focus({ preventScroll: true });
    input?.scrollIntoView({ block: "nearest", inline: "nearest" });
  };
  return <main class="tkr-artwork-source-editor" aria-label="Native artwork source">
    <header>
      <h1>Native artwork source</h1>
      <button type="button" data-editor-save="true" disabled={snapshot.saving || snapshot.readOnly !== null || Object.keys(drafts).length > 0} onClick={() => void save()}>Save</button>
      <p>Contract: artwork-source · version: 1.0.0-pre.1</p>
      <p>Source records are editable here. Pixel drawing, recipes and generated outputs are not authored by this view.</p>
    </header>
    {snapshot.readOnly !== null && <p role="status">Read only: {snapshot.readOnly.message}</p>}
    {snapshot.conflict !== null && <section role="alert">
      <p>{snapshot.conflict.message} Nothing was saved.</p>
      <button type="button" disabled={resolving || snapshot.readOnly !== null} onClick={() => void resolve("keep-local")}>{capabilities.has("conflictAutoSave") ? "Save my version" : "Keep my version"}</button>
      {capabilities.has("conflictReload") && snapshot.conflict.externalTitle !== null && <button type="button" disabled={resolving} onClick={() => void resolve("reload")}>Use the version on disk</button>}
    </section>}
    {Object.keys(drafts).length > 0 && <p role="status">Unapplied field changes will not be saved. <button type="button" onClick={discardDrafts}>Discard unapplied changes</button></p>}
    <div class="tkr-artwork-source-workspace">
    <ArtworkRegionMap artwork={artwork} onInspect={inspectCrop} />
    <aside class="tkr-artwork-source-inspector" aria-label="Source inspector" ref={inspector}>
    <h2>Source inspector</h2>
    <section aria-label="Artwork layers"><h2>Layers ({artwork.layers.length})</h2><ol>{artwork.layers.map((layer) => <li key={layer.id}>
      <fieldset><legend>{layer.name} ({layer.id})</legend>
        {field("layers", layer.id, "name", "Name", layer.name)}
        {field("layers", layer.id, "opacity", "Opacity", layer.opacity)}
        <p>Visible: {layer.visible ? "yes" : "no"} · cels retain their native payload references.</p>
      </fieldset>
    </li>)}</ol></section>
    <section aria-label="Artwork regions"><h2>Regions ({artwork.regions.length})</h2><ol>{artwork.regions.map((region) => <li key={region.id}>
      <fieldset><legend>{region.name} ({region.id})</legend>{field("regions", region.id, "name", "Name", region.name)}</fieldset>
    </li>)}</ol></section>
    <section aria-label="Artwork frames"><h2>Frames ({artwork.frames.length})</h2><ol>{artwork.frames.map((frame) => <li key={frame.id}>
      <fieldset><legend>{frame.name} ({frame.id})</legend>
        {field("frames", frame.id, "name", "Name", frame.name)}
        {field("frames", frame.id, "durationMs", "Duration (ms)", frame.durationMs)}
        {frame.regions.map(({ region, rect }) => regionRect(frame.id, region, rect))}
        <p>{frame.cels.length} cel(s), {frame.regions.length} region rectangle(s), {frame.recipe?.inputs.length ?? 0} recipe input(s), {frame.overrides.length} patch(es). IDs, order, recipe inputs and payload references remain authored and unchanged.</p>
      </fieldset>
    </li>)}</ol></section>
    </aside>
    </div>
    {message !== null && <p role="status">{message}</p>}
  </main>;
}
