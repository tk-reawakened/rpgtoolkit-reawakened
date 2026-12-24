import { defineCommands, type CurationPaneId, type CurationRecoveryEntry, type CurationRequest, type CurationSnapshot, type CurationTilePicture, type TilesetCurationPort } from "@tk-reawakened/editor-model";
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "preact/hooks";
import { CommandButton, CommandScope, useEditorCommands } from "./command-scope.tsx";

interface CurationContext {
  readonly path: string | null;
  readonly pane: CurationPaneId;
  readonly left: CurationSnapshot["left"];
  readonly right: CurationSnapshot["right"];
  readonly index: number | null;
  readonly position: number;
  readonly pageStartLeft: number;
  readonly pageStartRight: number;
  readonly columns: number;
  readonly nativePath: string;
  readonly insertDestination: string;
  readonly gphWildcard: string;
  readonly exportPath: string;
  readonly reviewId: string;
  readonly acceptedPath: string | null;
  readonly discardDraft: boolean;
  readonly acknowledgeIndices: boolean;
  readonly acknowledgeFootprint: boolean;
  readonly acknowledgeNonAtomic: boolean;
  readonly busy: boolean;
  readonly canSelect: boolean;
  readonly canDragMove: boolean;
  readonly drop: { readonly pane: CurationPaneId; readonly index: number; readonly position: number } | null;
  readonly validPosition: boolean;
  readonly canEditLegacy: boolean;
  readonly canDuplicateNative: boolean;
  readonly hasSelectedLegacy: boolean;
  readonly canInsert: boolean;
  readonly canMove: boolean;
  readonly canUndo: boolean;
  readonly canRedo: boolean;
  readonly canConfirm: boolean;
  readonly canAcceptInsertion: boolean;
  readonly canCancelInsertion: boolean;
  readonly insertionPageStart: number;
  readonly needsRecovery: boolean;
  readonly deniedOpen: boolean;
  readonly onClose: () => void;
  readonly request: (request: CurationRequest) => Promise<boolean>;
  readonly refreshInputs: () => void;
}

const CURATION_COMMANDS = defineCommands<CurationContext>([
  { id: "tilesetCuration.cancel", label: "Cancel tileset curator", description: "Close the curator and preserve the prior browser selection.", category: "View", run: async (c) => { if (c.deniedOpen) c.onClose(); else await c.request({ action: "cancel" }); } },
  { id: "tilesetCuration.pageLeft", label: "Show Set A page", description: "Show another page of tiles in Set A.", category: "View", enabled: (c) => !c.busy || "Wait for the current request.", run: async (c) => { await c.request({ action: "page", pane: "left", start: c.pageStartLeft }); } },
  { id: "tilesetCuration.pageRight", label: "Show Set B page", description: "Show another page of tiles in Set B.", category: "View", enabled: (c) => !c.busy || "Wait for the current request.", run: async (c) => { await c.request({ action: "page", pane: "right", start: c.pageStartRight }); } },
  { id: "tilesetCuration.chooseLeft", label: "Choose left tileset", description: "Choose the saved set shown in the left pane.", category: "Selection", enabled: (c) => !c.busy && !c.needsRecovery && !c.canCancelInsertion || "Wait for recovery or finish the insertion preview.", run: async (c) => { await c.request({ action: "choose", pane: "left", path: c.path, discardDraft: c.discardDraft }); } },
  { id: "tilesetCuration.chooseRight", label: "Choose right tileset", description: "Choose the saved set shown in the right pane.", category: "Selection", enabled: (c) => !c.busy && !c.needsRecovery && !c.canCancelInsertion || "Wait for recovery or finish the insertion preview.", run: async (c) => { await c.request({ action: "choose", pane: "right", path: c.path, discardDraft: c.discardDraft }); } },
  { id: "tilesetCuration.select", label: "Select tile", description: "Select a tile and make its set active for editing.", category: "Selection", enabled: (c) => c.canSelect && c[c.pane] !== null || "Choose a set and finish the insertion preview first.", run: async (c) => { await c.request({ action: "select", pane: c.pane, index: c.index }); } },
  { id: "tilesetCuration.activateLeft", label: "Edit Set A", description: "Make the left set the target of editing commands.", category: "Selection", enabled: (c) => c.canSelect && c.left !== null || "Choose a left set and finish the insertion preview first.", run: async (c) => { await c.request({ action: "select", pane: "left", index: c.left?.selected ?? null }); } },
  { id: "tilesetCuration.activateRight", label: "Edit Set B", description: "Make the right set the target of editing commands.", category: "Selection", enabled: (c) => c.canSelect && c.right !== null || "Choose a right set and finish the insertion preview first.", run: async (c) => { await c.request({ action: "select", pane: "right", index: c.right?.selected ?? null }); } },
  { id: "tilesetCuration.display", label: "Set tileset view columns", description: "Change the thumbnail view width without changing tile order.", category: "View", enabled: (c) => !c.busy || "Wait for the current request.", run: async (c) => { await c.request({ action: "display", columns: c.columns }); } },
  { id: "tilesetCuration.insertionPage", label: "Page insertion preview", description: "Show another one-based page of previewed tiles.", category: "View", enabled: (c) => !c.busy && c.canCancelInsertion || "No insertion preview is waiting.", run: async (c) => { await c.request({ action: "insertion-preview-page", start: c.insertionPageStart }); } },
  { id: "tilesetCuration.delete", label: "Delete selected tile", description: "Remove the selected tile from the draft.", category: "Edit", enabled: (c) => c.canEditLegacy && c.hasSelectedLegacy || "Choose a legacy set with a selected tile.", run: async (c) => { await c.request({ action: "operate", operation: { kind: "delete" } }); } },
  { id: "tilesetCuration.blank", label: "Insert blank tile", description: "Insert a transparent tile into the draft.", category: "Edit", enabled: (c) => c.canEditLegacy || "Choose a legacy set.", run: async (c) => { await c.request({ action: "operate", operation: { kind: "blank" } }); } },
  { id: "tilesetCuration.dedupe", label: "Remove exact duplicate tiles", description: "Keep the first copy of byte-identical tiles.", category: "Edit", enabled: (c) => c.canEditLegacy || "Choose a legacy set.", run: async (c) => { await c.request({ action: "operate", operation: { kind: "dedupe" } }); } },
  { id: "tilesetCuration.move", label: "Move selected tile", description: "Move the selected tile to its one-based final position.", category: "Edit", enabled: (c) => c.canMove && c.validPosition || "Select a tile and enter a positive whole-number position.", run: async (c) => { await c.request({ action: "operate", operation: { kind: "move", position: c.position } }); } },
  { id: "tilesetCuration.dragMove", label: "Reorder dragged tile", description: "Select the dragged tile and move it to the drop position.", category: "Edit", enabled: (c) => c.canDragMove || "Drop a dragged tile within its own set.", run: async (c) => {
    const drop = c.drop;
    if (drop === null || !await c.request({ action: "select", pane: drop.pane, index: drop.index })) return;
    await c.request({ action: "operate", operation: { kind: "move", position: drop.position } });
  } },
  { id: "tilesetCuration.insert", label: "Insert from other set", description: "Copy the selected donor tile at the requested position.", category: "Edit", enabled: (c) => c.canInsert && c.validPosition || "Choose a donor tile, a positive whole-number position and, for a native transfer, a destination path.", run: async (c) => { await c.request({ action: "operate", operation: { kind: "insert", position: c.position, newTilePath: c.insertDestination.trim() === "" ? null : c.insertDestination } }); } },
  { id: "tilesetCuration.duplicate", label: "Duplicate native tile", description: "Copy the selected native tile to a new named path.", category: "Edit", enabled: (c) => c.canDuplicateNative && c.validPosition && c.nativePath.trim() !== "" || "Select a native tile and enter a new path and positive whole-number position.", run: async (c) => { await c.request({ action: "operate", operation: { kind: "duplicate", position: c.position, newTilePath: c.nativePath } }); } },
  { id: "tilesetCuration.importGph", label: "Import GPH tiles", description: "Preview ordered GPH matches before inserting them.", category: "Edit", enabled: (c) => c.canEditLegacy && c.validPosition && c.gphWildcard.trim() !== "" || "Choose a legacy set and enter a wildcard and positive whole-number position.", run: async (c) => { await c.request({ action: "operate", operation: { kind: "import-gph", position: c.position, wildcard: c.gphWildcard } }); } },
  { id: "tilesetCuration.exportGph", label: "Export selected tile to GPH", description: "Export the selected tile to the entered GPH destination.", category: "Edit", enabled: (c) => c.canEditLegacy && c.hasSelectedLegacy && c.exportPath.trim() !== "" || "Select a legacy tile and enter a GPH destination path.", run: async (c) => { await c.request({ action: "operate", operation: { kind: "export-gph", destination: c.exportPath } }); } },
  { id: "tilesetCuration.acceptInsertion", label: "Insert previewed tiles", description: "Add the ordered previewed tiles as one draft operation.", category: "Edit", enabled: (c) => c.canAcceptInsertion || "No insertion preview is waiting.", run: async (c) => { await c.request({ action: "accept-insertion" }); } },
  { id: "tilesetCuration.cancelInsertion", label: "Cancel preview", description: "Dismiss the insertion preview without changing the draft.", category: "Edit", enabled: (c) => c.canCancelInsertion || "No insertion preview is waiting.", run: async (c) => { await c.request({ action: "cancel-insertion" }); } },
  { id: "tilesetCuration.undo", label: "Undo curation", description: "Undo the latest accepted draft operation.", category: "Edit", enabled: (c) => !c.busy && !c.needsRecovery && !c.canCancelInsertion && c.canUndo || "No available draft Undo action.", run: async (c) => { await c.request({ action: "undo" }); } },
  { id: "tilesetCuration.redo", label: "Redo curation", description: "Redo the latest undone draft operation.", category: "Edit", enabled: (c) => !c.busy && !c.needsRecovery && !c.canCancelInsertion && c.canRedo || "No available draft Redo action.", run: async (c) => { await c.request({ action: "redo" }); } },
  { id: "tilesetCuration.review", label: "Review tileset changes", description: "Build a fresh impact review for the current draft.", category: "Edit", enabled: (c) => !c.busy && !c.needsRecovery && !c.canCancelInsertion || "Wait for recovery or finish the insertion preview.", run: async (c) => { await c.request({ action: "review" }); } },
  { id: "tilesetCuration.confirm", label: "Confirm reviewed tileset changes", description: "Publish only the current explicitly acknowledged review.", category: "Edit", enabled: (c) => c.canConfirm || "Review current changes and acknowledge each required impact.", run: async (c) => { await c.request({ action: "confirm", reviewId: c.reviewId, acknowledgeIndices: c.acknowledgeIndices, acknowledgeFootprint: c.acknowledgeFootprint, acknowledgeNonAtomic: c.acknowledgeNonAtomic }); } },
  { id: "tilesetCuration.discard", label: "Discard tileset draft", description: "Discard staged changes while keeping the curator open.", category: "Edit", enabled: (c) => !c.busy && !c.canCancelInsertion || "Cancel or accept the insertion preview first.", run: async (c) => { await c.request({ action: "discard" }); } },
  { id: "tilesetCuration.recoveryList", label: "Refresh curation recovery", description: "Refresh saved curation recovery groups.", category: "View", enabled: (c) => !c.busy && (!c.canCancelInsertion || c.needsRecovery) || "Finish the insertion preview first.", run: async (c) => { await c.request({ action: "recovery-list" }); } },
  { id: "tilesetCuration.discardAccepted", label: "Discard accepted unsaved curation", description: "Discard the listed accepted-but-unsaved buffer through the host port.", category: "Edit", enabled: (c) => !c.busy && !c.canCancelInsertion && c.acceptedPath !== null || "No accepted unsaved buffer is selected.", run: async (c) => { if (c.acceptedPath !== null) await c.request({ action: "discard-accepted", path: c.acceptedPath }); } },
  { id: "tilesetCuration.input", label: "Update curator input", description: "Update the active curator form value used by the next command.", category: "Selection", run: (c) => c.refreshInputs() },
]);


export interface TilesetCurationPanelProps {
  readonly port: TilesetCurationPort;
  readonly initialRequest: CurationRequest;
  readonly onClose: () => void;
  readonly onPublished?: (path: string) => void;
}

function TileCanvas({ picture, label }: { readonly picture: CurationTilePicture; readonly label: string }) {
  const canvas = useRef<HTMLCanvasElement>(null);
  useLayoutEffect(() => {
    const context = canvas.current?.getContext("2d") ?? null;
    if (context === null) return;
    const image = context.createImageData(picture.width, picture.height);
    image.data.set(picture.rgba);
    context.putImageData(image, 0, 0);
  }, [picture]);
  return <canvas ref={canvas} width={picture.width} height={picture.height} role="img" aria-label={label} />;
}

type RecoverRequest = Extract<CurationRequest, { action: "recover" }>;

function RecoveryCard({ entry, initial, blocked, request }: {
  readonly entry: CurationRecoveryEntry;
  readonly initial: RecoverRequest | null;
  readonly blocked: boolean;
  readonly request: CurationContext["request"];
}) {
  const [mode, setMode] = useState<RecoverRequest["mode"] | null>(initial?.mode ?? null);
  const [repair, setRepair] = useState(initial?.repairPaths.join(", ") ?? "");
  const [adopt, setAdopt] = useState(initial?.adoptPaths.join(", ") ?? "");
  // The workbench collects commands across nested scopes and deduplicates IDs.
  const id = useMemo(() => `tilesetCuration.recover.g${entry.id.split("").map((unit) => unit.charCodeAt(0).toString(16).padStart(4, "0")).join("")}`, [entry.id]);
  const definitions = useMemo(() => defineCommands<{
    readonly blocked: boolean;
    readonly repair: string;
    readonly adopt: string;
    readonly request: CurationContext["request"];
    readonly mode: RecoverRequest["mode"] | null;
  }>([{
    id,
    label: `Review recovery: ${entry.name} (${entry.id})`,
    description: "Build a fresh proposal using this checkpoint’s recovery options.",
    category: "Edit",
    enabled: (c) => !c.blocked && c.mode !== null || "Choose a recovery mode for this checkpoint and finish any insertion preview.",
    run: async (c) => {
      if (c.mode === null) return;
      const [repairPaths = [], adoptPaths = []] = [c.repair, c.adopt].map((value) => value.split(",").map((path) => path.trim()).filter(Boolean));
      await c.request({ action: "recover", groupId: entry.id, mode: c.mode, repairPaths, adoptPaths });
    },
  }]), [id, entry.name, entry.id]);
  const commands = useEditorCommands(definitions, { blocked, mode, repair, adopt, request });
  return <CommandScope as="article" commands={commands}>
    <h3>{entry.name}</h3>
    <select aria-label={`Recovery mode ${entry.name}`} value={mode ?? ""} disabled={blocked} onChange={(event) => {
      const value = event.currentTarget.value;
      setMode(value === "remaining" || value === "inverse" ? value : null);
    }}>
      <option value="" disabled>Select recovery action</option>
      <option value="remaining">Review remaining</option>
      <option value="inverse">Review restore (inverse)</option>
    </select>
    {entry.files.map((file) => <p key={file.path}>{file.path}: {file.status}{file.message === null ? "" : ` — ${file.message}`}</p>)}
    <label>Repair paths <input aria-label="Repair paths" value={repair} disabled={blocked} onInput={(event) => setRepair(event.currentTarget.value)} /></label>
    <label>Adopt paths <input aria-label="Adopt paths" value={adopt} disabled={blocked} onInput={(event) => setAdopt(event.currentTarget.value)} /></label>
    <CommandButton command={id}>Review recovery</CommandButton>
  </CommandScope>;
}

export function TilesetCurationPanel({ port, initialRequest, onClose, onPublished }: TilesetCurationPanelProps) {
  const receiver = useRef({ port, active: true, busyCount: 0 });
  if (receiver.current.port !== port) {
    const previous = receiver.current;
    previous.active = false;
    receiver.current = { port, active: true, busyCount: 0 };
  }
  const currentReceiver = receiver.current;
  const isReceivingCurrent = (): boolean => receiver.current === currentReceiver && currentReceiver.active;
  const [snapshot, setSnapshot] = useState<CurationSnapshot | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  const [, refreshInputState] = useState(0);
  const [busy, setBusy] = useState(false);
  const snapshotRef = useRef(snapshot);
  snapshotRef.current = snapshot;
  const busyRef = useRef(busy);
  busyRef.current = busy;
  const fields = useRef({ path: initialRequest.action === "open" ? initialRequest.path : null, pane: "left" as CurationPaneId, index: null as number | null, drag: null as { readonly pane: CurationPaneId; readonly index: number } | null, dropPosition: null as number | null, position: 1, pageStartLeft: 1, pageStartRight: 1, insertionPageStart: 1, columns: 8, nativePath: "", insertDestination: "", gphWildcard: "", exportPath: "", reviewId: "", acceptedPath: null as string | null, discardDraft: false, acknowledgeIndices: false, acknowledgeFootprint: false, acknowledgeNonAtomic: false, deniedOpen: false });
  const initialRequestRef = useRef(initialRequest);
  useLayoutEffect(() => {
    busyRef.current = false;
    setBusy(false);
    return () => { currentReceiver.active = false; };
  }, [currentReceiver]);
  const request = async (item: CurationRequest): Promise<boolean> => {
    if (!isReceivingCurrent() || (currentReceiver.busyCount > 0 && item.action !== "cancel")) return false;
    currentReceiver.busyCount += 1;
    busyRef.current = true;
    setBusy(true);
    const previousPaths = snapshotRef.current?.review?.files.filter((file) => file.action !== "unchanged").map((file) => file.path) ?? [];
    try {
      const result = await port.dispatch(item, isReceivingCurrent);
      if (!isReceivingCurrent()) return false;
      if (!result.ok) {
        if (item.action === "open") fields.current.deniedOpen = true;
        setMessage(result.error.message);
        return false;
      }
      const previous = snapshotRef.current;
      snapshotRef.current = result.value;
      fields.current.deniedOpen = false;
      for (const pane of ["left", "right"] as const) {
        const pageField = pane === "left" ? "pageStartLeft" : "pageStartRight";
        const previousPage = previous?.[pane]?.pageStart;
        const nextPane = result.value[pane];
        const nextPage = nextPane?.pageStart;
        const changedSet = item.action === "choose" && item.pane === pane && previous?.[pane]?.path !== nextPane?.path;
        const pendingPageIsOutOfRange = nextPane !== null && nextPane !== undefined && fields.current[pageField] > nextPane.tileCount;
        if (item.action === "open" || changedSet || previousPage !== nextPage || pendingPageIsOutOfRange) {
          if (nextPage !== undefined) fields.current[pageField] = nextPage;
        }
      }
      setSnapshot(result.value);
      const { acceptedUnsaved } = result.value;
      if (fields.current.acceptedPath === null || !acceptedUnsaved.includes(fields.current.acceptedPath)) fields.current.acceptedPath = acceptedUnsaved[0] ?? null;
      setMessage(result.value.message);
      const reviewId = result.value.review?.id ?? "";
      if (reviewId !== fields.current.reviewId) {
        fields.current.acknowledgeIndices = false;
        fields.current.acknowledgeFootprint = false;
        fields.current.acknowledgeNonAtomic = false;
      }
      fields.current.reviewId = reviewId;
      if (item.action === "confirm" && result.value.published) {
        const paths = result.value.review?.files.filter((file) => file.action !== "unchanged").map((file) => file.path) ?? previousPaths;
        for (const path of paths) onPublished?.(path);
      }
      if (result.value.closed) onClose();
      return true;
    } finally {
      currentReceiver.busyCount -= 1;
      if (isReceivingCurrent()) {
        busyRef.current = currentReceiver.busyCount > 0;
        setBusy(busyRef.current);
      }
    }
  };
  const refreshInputs = (): void => refreshInputState((version) => version + 1);
  const context = new Proxy({ request, refreshInputs }, { get: (_target, key) => {
    if (key === "drop") {
      const { drag, dropPosition } = fields.current;
      return drag === null || dropPosition === null ? null : { ...drag, position: dropPosition };
    }
    if (key === "acceptedPath") {
      const path = fields.current.acceptedPath;
      return path !== null && snapshotRef.current?.acceptedUnsaved.includes(path) === true ? path : null;
    }
    if (key === "request") return request;
    if (key === "refreshInputs") return refreshInputs;
    if (key === "busy") return busyRef.current;
    if (key === "deniedOpen") return fields.current.deniedOpen;
    if (key === "onClose") return onClose;
    if (typeof key === "string" && Object.hasOwn(fields.current, key)) return fields.current[key as keyof typeof fields.current];
    const current = snapshotRef.current;
    const active = current?.activePane ?? "left";
    const destination = current?.[active] ?? null;
    const donor = current?.[active === "left" ? "right" : "left"] ?? null;
    const needsRecovery = current?.needsRecovery === true;
    const insertionPreview = current?.insertionPreview ?? null;
    const canSelect = !busyRef.current && insertionPreview === null;
    const editable = canSelect && !needsRecovery;
    const hasSelection = destination !== null && destination.selected !== null;
    if (key === "left" || key === "right") return current?.[key] ?? null;
    if (key === "needsRecovery") return needsRecovery;
    if (key === "pageStartLeft") return current?.left?.pageStart ?? fields.current.pageStartLeft;
    if (key === "pageStartRight") return current?.right?.pageStart ?? fields.current.pageStartRight;
    if (key === "canSelect") return canSelect;
    if (key === "canDragMove") return editable && (destination !== null || donor !== null);
    if (key === "validPosition") return Number.isSafeInteger(fields.current.position) && fields.current.position > 0;
    if (key === "canEditLegacy") return editable && destination?.kind === "legacy";
    if (key === "canDuplicateNative") return editable && destination?.kind === "native" && hasSelection;
    if (key === "hasSelectedLegacy") return destination?.kind === "legacy" && hasSelection;
    if (key === "canMove") return editable && hasSelection;
    if (key === "canInsert") return editable && destination !== null && donor !== null && donor.selected !== null
      && destination.kind === donor.kind && (destination.kind === "legacy" || fields.current.insertDestination.trim().length > 0);
    if (key === "canUndo") return !busyRef.current && !needsRecovery && insertionPreview === null && current?.canUndo === true;
    if (key === "canRedo") return !busyRef.current && !needsRecovery && insertionPreview === null && current?.canRedo === true;
    if (key === "canConfirm") return !busyRef.current && insertionPreview === null && (!needsRecovery || current?.review?.purpose !== "initial") && current?.review !== null && current?.review !== undefined
      && (!current.review.changedIndices || fields.current.acknowledgeIndices)
      && (!current.review.changedBrushFootprint || fields.current.acknowledgeFootprint)
      && (!current.review.nonAtomicCreation || fields.current.acknowledgeNonAtomic);
    if (key === "canAcceptInsertion") return !busyRef.current && !needsRecovery && insertionPreview !== null;
    if (key === "canCancelInsertion") return !busyRef.current && insertionPreview !== null;
    return undefined;
  } }) as CurationContext;
  const commands = useEditorCommands(CURATION_COMMANDS, context);
  useEffect(() => { void request(initialRequestRef.current); }, [port]);
  const set = (key: keyof typeof fields.current, value: unknown, command: string): void => {
    Object.assign(fields.current, { [key]: value });
    commands.execute(command);
  };
  const updateInput = (key: keyof typeof fields.current, value: unknown): void => {
    Object.assign(fields.current, { [key]: value });
    commands.execute("tilesetCuration.input");
  };
  const choose = (pane: CurationPaneId, path: string): void => {
    fields.current.pane = pane;
    fields.current.path = path || null;
    commands.execute(pane === "left" ? "tilesetCuration.chooseLeft" : "tilesetCuration.chooseRight");
  };
  const insertionPreview = snapshot?.insertionPreview ?? null;
  const needsRecovery = snapshot?.needsRecovery === true;
  const previewRows = insertionPreview?.rows ?? [];
  const previewPages = insertionPreview === null ? 0 : Math.ceil(insertionPreview.total / 64);
  const paneView = (paneId: CurationPaneId, pane: NonNullable<CurationSnapshot["left"]> | null) => <section class="tkr-curation-pane" aria-label={`${paneId === "left" ? "Left" : "Right"} tileset`}>
    <h2>{paneId === "left" ? "Set A" : "Set B"}</h2>
    <CommandButton command={paneId === "left" ? "tilesetCuration.activateLeft" : "tilesetCuration.activateRight"} aria-pressed={pane !== null && snapshot?.activePane === paneId} />
    <label>Saved set <select aria-label={`Choose ${paneId} tileset`} value={pane?.path ?? ""} disabled={busy || needsRecovery || insertionPreview !== null} onChange={(event) => choose(paneId, event.currentTarget.value)}>
      <option value="">Choose tileset</option>{(snapshot?.candidates ?? []).map((candidate) => <option key={candidate.path} value={candidate.path}>{candidate.path}</option>)}
    </select></label>
    <p class="tkr-curation-path">{pane?.path ?? "No set selected"}</p>
    <div class="tkr-curation-grid" style={{ "--curation-columns": snapshot?.columns ?? 8 }} aria-label={`${paneId} tiles`}>
      {pane?.rows.map((row) => <button key={row.index} type="button" class="tkr-curation-tile" aria-label={row.label} aria-pressed={pane.selected === row.index} disabled={busy || insertionPreview !== null} draggable={!busy && !needsRecovery && insertionPreview === null} data-command="tilesetCuration.select"
        data-editor-commands="exclude"
        onClick={() => { fields.current.pane = paneId; set("index", row.index, "tilesetCuration.select"); }}
        onDragStart={() => { fields.current.drag = { pane: paneId, index: row.index }; }}
        onDragEnd={() => { fields.current.drag = null; }}
        onDragOver={(event) => event.preventDefault()}
        onDrop={(event) => {
          event.preventDefault();
          if (busy || needsRecovery || insertionPreview !== null) return;
          if (fields.current.drag?.pane !== paneId) { setMessage("Reorder tiles by dropping within the same set. Use Insert from other set to copy between sets."); return; }
          fields.current.dropPosition = row.index;
          commands.execute("tilesetCuration.dragMove");
          fields.current.dropPosition = null;
          fields.current.drag = null;
        }}>
        {row.picture === null ? <span aria-hidden="true">{row.problem === null ? "□" : "!"}</span> : <TileCanvas picture={row.picture} label={`${row.label} thumbnail`} />}
        <span>{row.label}</span>{row.problem !== null && <small>{row.problem}</small>}
      </button>)}
    </div>
    <div class="tkr-curation-pages"><label>Page start <input type="number" min="1" max={Math.max(1, pane?.tileCount ?? 1)} value={paneId === "left" ? fields.current.pageStartLeft : fields.current.pageStartRight} onInput={(event) => { fields.current.pane = paneId; updateInput(paneId === "left" ? "pageStartLeft" : "pageStartRight", Math.max(1, Math.min(pane?.tileCount ?? 1, Number(event.currentTarget.value) || 1))); }} /></label><span>{pane === null || pane.tileCount === 0 ? "0 tiles" : `${pane.pageStart}–${Math.min(pane.pageStart + pane.rows.length - 1, pane.tileCount)} of ${pane.tileCount}`}</span><CommandButton command={paneId === "left" ? "tilesetCuration.pageLeft" : "tilesetCuration.pageRight"}>Show page</CommandButton></div>
  </section>;
  const selectedPane = snapshot?.[snapshot.activePane] ?? null;
  const selectedRow = selectedPane?.rows.find((row) => row.index === selectedPane.selected) ?? null;
  return <CommandScope as="section" commands={commands} class="tkr-curation" aria-label="Curate tilesets">
    <header><div><h1 tabIndex={-1}>Curate tilesets</h1><p>{snapshot?.owner.mainPath}</p></div><label>Columns <select aria-label="Thumbnail columns" value={snapshot?.columns ?? 8} onChange={(event) => { updateInput("columns", Number(event.currentTarget.value)); commands.execute("tilesetCuration.display"); }}>{Array.from({ length: 32 }, (_, index) => <option value={index + 1}>{index + 1}</option>)}</select></label></header>
    {message && <p role="status" aria-live="polite">{message}</p>}
    {needsRecovery && <p class="tkr-curation-recovery-warning" role="status">A failed publication left this draft available for inspection. Review fresh remaining or inverse recovery, or discard the draft before normal editing.</p>}
    <div class="tkr-curation-toolbar"><CommandButton command="tilesetCuration.undo">Undo curation</CommandButton><CommandButton command="tilesetCuration.redo">Redo curation</CommandButton><label>Position <input type="number" min="1" value={fields.current.position} disabled={busy || needsRecovery || insertionPreview !== null} onInput={(event) => updateInput("position", Number(event.currentTarget.value))} /></label><CommandButton command="tilesetCuration.move">Move</CommandButton><label>Native transfer destination path <input aria-label="Native transfer destination path" value={fields.current.insertDestination} disabled={busy || needsRecovery || insertionPreview !== null} onInput={(event) => updateInput("insertDestination", event.currentTarget.value)} /></label><CommandButton command="tilesetCuration.insert">Insert from other set</CommandButton><CommandButton command="tilesetCuration.blank">Blank</CommandButton><CommandButton command="tilesetCuration.delete">Delete</CommandButton><CommandButton command="tilesetCuration.dedupe">Deduplicate</CommandButton><label>GPH wildcard <input aria-label="GPH wildcard" value={fields.current.gphWildcard} disabled={busy || needsRecovery || insertionPreview !== null} onInput={(event) => updateInput("gphWildcard", event.currentTarget.value)} /></label><CommandButton command="tilesetCuration.importGph">Import GPH</CommandButton><label>Export path <input aria-label="Export path" value={fields.current.exportPath} disabled={busy || needsRecovery || insertionPreview !== null} onInput={(event) => updateInput("exportPath", event.currentTarget.value)} /></label><CommandButton command="tilesetCuration.exportGph">Export GPH</CommandButton></div>
    {insertionPreview !== null && <section class="tkr-curation-insertion-preview" aria-label="Insertion preview">
      <h2>Insertion preview</h2>
      <p>{insertionPreview.kind === "gph" ? "GPH import" : "TST to ISO conversion"} · Target <code>{insertionPreview.targetPath}</code> · Insert at position {insertionPreview.position}; {insertionPreview.total} preview tiles</p>
      <ol class="tkr-curation-preview-grid" aria-label="Insertion preview tiles" role="list" style={{ "--curation-columns": snapshot?.columns ?? 8 }}>
        {previewRows.map((row) => <li key={row.index} class="tkr-curation-tile">
          {row.picture === null ? <span aria-hidden="true">{row.problem === null ? "□" : "!"}</span> : <TileCanvas picture={row.picture} label={`${row.label}, insertion position ${row.index}`} />}
          <span>Position {row.index}</span><span>Source: {row.label}</span>{row.problem !== null && <small>{row.problem}</small>}
        </li>)}
      </ol>
      <div class="tkr-curation-pages"><label>Preview page start <input aria-label="Preview page start" type="number" min="1" max={Math.max(1, insertionPreview.total)} value={insertionPreview.pageStart} disabled={busy} onInput={(event) => updateInput("insertionPageStart", Math.max(1, Math.min(insertionPreview.total, Number(event.currentTarget.value) || 1)))}/></label><span>{insertionPreview.total === 0 ? "0 preview tiles" : `${insertionPreview.pageStart}–${Math.min(insertionPreview.pageStart + previewRows.length - 1, insertionPreview.total)} of ${insertionPreview.total}`} · page {Math.ceil(insertionPreview.pageStart / 64)} of {previewPages}</span><CommandButton command="tilesetCuration.insertionPage">Show preview page</CommandButton></div>
      <div class="tkr-curation-preview-actions"><CommandButton command="tilesetCuration.acceptInsertion">Insert previewed tiles</CommandButton><CommandButton command="tilesetCuration.cancelInsertion">Cancel preview</CommandButton></div>
    </section>}
    <div class="tkr-curation-workspace">
      <div class="tkr-curation-panes">{paneView("left", snapshot?.left ?? null)}{paneView("right", snapshot?.right ?? null)}</div>
      <aside class="tkr-curation-inspector"><h2>Selected tile</h2><p>{selectedPane?.path ?? "No set selected"} · {selectedRow?.label ?? "No tile selected"}</p>{selectedRow !== null && selectedRow.picture !== null && <figure><TileCanvas picture={selectedRow.picture} label={`${selectedRow.label} preview`} /><figcaption>{selectedRow.problem ?? selectedRow.identity ?? selectedRow.label}</figcaption></figure>}<label>Insert position <input type="number" min="1" value={fields.current.position} disabled={busy || needsRecovery || insertionPreview !== null} onInput={(event) => updateInput("position", Number(event.currentTarget.value))} /></label><label>New native path <input aria-label="New native path" value={fields.current.nativePath} disabled={busy || needsRecovery || insertionPreview !== null} onInput={(event) => updateInput("nativePath", event.currentTarget.value)} /></label><CommandButton command="tilesetCuration.duplicate">Duplicate native tile</CommandButton></aside>
    </div>
    {(!needsRecovery || snapshot?.review?.purpose !== "initial") && snapshot?.review !== null && snapshot?.review !== undefined && <section class="tkr-curation-review" aria-label="Review changes"><h2>{snapshot.review.purpose === "initial" ? "Review changes" : snapshot.review.purpose === "remaining" ? "Review remaining changes" : "Review inverse restore"}</h2>{snapshot.review.files.map((file) => <article><h3>{file.path} · {file.action}</h3><p>{file.explanation}</p><div><b>Before</b> {file.beforeOrder.join(" → ") || "empty"}</div><div><b>After</b> {file.afterOrder.join(" → ") || "empty"}</div></article>)}
      <h3>Known uses</h3><ul>{snapshot.review.knownUses.map((use) => <li>{use.path} · {use.location}: {use.message}</li>)}</ul><h3>Uncertain or unexamined uses</h3><ul>{snapshot.review.uncertainUses.map((use) => <li>{use.path} · {use.location}: {use.message}</li>)}</ul><h3>Rebuilds and refusals</h3><ul>{[...snapshot.review.rebuildPaths.map((path) => `${path}: rebuild required`), ...snapshot.review.refusals.map((use) => `${use.path} · ${use.location}: ${use.message}`)].map((entry) => <li>{entry}</li>)}</ul>
      {snapshot.review.changedIndices && <label><input type="checkbox" checked={fields.current.acknowledgeIndices} disabled={busy || insertionPreview !== null || needsRecovery && snapshot.review.purpose === "initial"} onChange={(event) => updateInput("acknowledgeIndices", event.currentTarget.checked)} /> I understand existing numeric references are not rewritten; untouched references may now point to different tiles or become invalid.</label>}{snapshot.review.changedBrushFootprint && <label><input type="checkbox" checked={fields.current.acknowledgeFootprint} disabled={busy || insertionPreview !== null || needsRecovery && snapshot.review.purpose === "initial"} onChange={(event) => updateInput("acknowledgeFootprint", event.currentTarget.checked)} /> I acknowledge the brush footprint change</label>}{snapshot.review.nonAtomicCreation && <label><input type="checkbox" checked={fields.current.acknowledgeNonAtomic} disabled={busy || insertionPreview !== null || needsRecovery && snapshot.review.purpose === "initial"} onChange={(event) => updateInput("acknowledgeNonAtomic", event.currentTarget.checked)} /> I understand an external file created at this path during creation can be overwritten.</label>}
      <p role="note">Successful confirmation starts fresh structural Undo history. Reversing a published change requires reviewed recovery, not the prior Undo stack.</p><CommandButton command="tilesetCuration.confirm">Confirm this review</CommandButton></section>}
    <section class="tkr-curation-recovery" aria-label="Curation recovery"><h2>Recovery</h2><CommandButton command="tilesetCuration.recoveryList">Refresh recovery</CommandButton>
      {snapshot?.recovery.map((entry) => <RecoveryCard key={entry.id} entry={entry} initial={initialRequest.action === "recover" && initialRequest.groupId === entry.id ? initialRequest : null} blocked={busy || insertionPreview !== null} request={request} />)}
      {snapshot?.acceptedUnsaved.map((path) => <p key={path}>Accepted but not saved: {path}</p>)}
      {snapshot !== null && snapshot.acceptedUnsaved.length > 0 && <p><label>Accepted buffer to discard <select aria-label="Accepted unsaved buffer" value={fields.current.acceptedPath ?? ""} disabled={busy || insertionPreview !== null} onChange={(event) => updateInput("acceptedPath", event.currentTarget.value)}>{snapshot.acceptedUnsaved.map((path) => <option key={path} value={path}>{path}</option>)}</select></label><CommandButton command="tilesetCuration.discardAccepted">Discard accepted buffer</CommandButton></p>}
    </section>
    <footer><CommandButton command="tilesetCuration.review">Review</CommandButton><CommandButton command="tilesetCuration.discard">Discard draft</CommandButton><CommandButton command="tilesetCuration.cancel">Cancel</CommandButton></footer>
  </CommandScope>;
}
