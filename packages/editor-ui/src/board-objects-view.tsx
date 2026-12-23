import {
  BOARD_INSPECTOR_OBJECT_COMMANDS,
  boardExitEdit,
  boardObjectGuide,
  boardObjectLabel,
  boardReferenceAttachLabel,
  boardReferenceDescriptor,
  boardReferenceEdit,
  boardReferenceKindLabel,
  canCreateReference,
  createEditTracker,
  lockedBoardGuideEdit,
  parseBoardExit,
  rewriteBoardExit,
  sameStoredValue,
  validateBoardExit,
} from "@tk-reawakened/editor-model";
import type {
  BoardDocumentSnapshot, BoardGuideGroup, BoardObjectKind, BoardObjectSelection, PendingEdits, SetBoardFieldsCommand,
  BoardReferenceObjectField, BoardReferenceRole, BoardReferenceRow, AssetKind, ReferenceCreation,
  BoardArrivalPickOutcome, BoardArrivalPickRequest, BoardExitDescription, BoardExitTarget, BoardExitValues,
} from "@tk-reawakened/editor-model";
import { coordLayout, pixelToTile, tileToPixel, usesPixelCoordinates } from "@tk-reawakened/core";
import type { BoardImage, BoardPoint, BoardProgram, BoardSprite, BoardVector } from "@tk-reawakened/core";
import type { Colorref } from "@tk-reawakened/core";
import type { DocumentEdited } from "@tk-reawakened/platform-services";
import { useEffect, useLayoutEffect, useRef, useState } from "preact/hooks";
import type { BoardViewDocument } from "./mount.ts";
import { CommandButton, CommandScope, useEditorCommands } from "./command-scope.tsx";

let inspectorsMade = 0;

export interface BoardObjectsNavigation {
  open(path: string): Promise<string | null>;
  pickAsset(kind: "program" | "sprite" | "image", current: string): Promise<string | null>;
  /** The host's route to make a new file for a reference row; absent in a host that cannot create. */
  referenceCreation?: ReferenceCreation;
  /** Read a destination board's own shape for typed exit fields; absent means the host leaves the call as source. */
  describeBoard?(path: string): Promise<BoardExitDescription>;
  /** Open the destination board and ask for one arrival point (story 30.5); absent means typing the numbers only. */
  pickArrival?(request: BoardArrivalPickRequest): Promise<BoardArrivalPickOutcome>;
  reportNotice?(message: string): void;
}

export interface BoardObjectsViewProps {
  readonly doc: BoardViewDocument;
  readonly snapshot: BoardDocumentSnapshot;
  readonly mode: BoardObjectKind;
  readonly selection: BoardObjectSelection | null;
  readonly pointSelection: readonly number[];
  readonly disabled: boolean;
  readonly lockedGuides?: readonly BoardGuideGroup[];
  readonly pendingEdits: PendingEdits;
  readonly onEdited: (event: DocumentEdited) => void;
  readonly onSelect: (index: number | null) => void;
  readonly onReturnToDraft: (selection: BoardObjectSelection) => void;
  readonly onSelectPoints: (indices: readonly number[]) => void;
  readonly onCreate: () => Promise<boolean>;
  readonly onDelete: () => Promise<boolean>;
  readonly onReorder: (index: number) => Promise<boolean>;
  readonly onPickTransparent: (accept: (colour: Colorref) => void) => void;
  readonly navigation?: BoardObjectsNavigation;
  readonly isLive?: () => boolean;
}

type RecordValue = BoardVector | BoardProgram | BoardSprite | BoardImage;
type RecordFields = BoardVector & BoardProgram & BoardSprite & BoardImage;
const arrays = (snapshot: BoardDocumentSnapshot, mode: BoardObjectKind): readonly RecordValue[] => snapshot[mode];
const NO_LOCKS: readonly BoardGuideGroup[] = [];
const labels: Record<BoardObjectKind, string> = { vectors: "Vector", programs: "Program", sprites: "Sprite", images: "Image" };
const flag = (value: number, bit: number): boolean => (value & bit) !== 0;
const withFlag = (value: number, bit: number, enabled: boolean): number => enabled ? value | bit : value & ~bit;
/** Boards store each coordinate as a signed 32-bit whole number. */
const storable = (value: number): boolean => value === (value | 0);
/** The first point the file cannot store and what is wrong with it, or `null`. */
const pointProblem = (points: readonly BoardPoint[]): { readonly point: number; readonly text: string } | null => {
  for (const [index, point] of points.entries()) {
    for (const value of [point.x, point.y]) {
      if (storable(value)) continue;
      return { point: index + 1, text: Number.isNaN(value) ? "Number missing" : Number.isInteger(value) ? "Outside allowed range" : "Whole numbers only" };
    }
  }
  return null;
};
const asInt = (value: string): number => value.trim() === "" ? Number.NaN : Number(value);

/**
 * A number field that never rewrites what is being typed. A browser gives a number field holding only `-` an empty
 * value; writing the record's number back at that moment would clear the sign, so `-5` would become `5`.
 */
function NumberInput({ label, value, disabled, invalid = false, onText }: {
  readonly label: string;
  readonly value: string | number;
  readonly disabled: boolean;
  readonly invalid?: boolean;
  readonly onText: (text: string) => void;
}) {
  const [typed, setTyped] = useState<{ readonly text: string; readonly before: string | number } | null>(null);
  // Once the record has taken the typed number, its old number coming back is Discard or Undo, not a refusal.
  useEffect(() => { setTyped((now) => now !== null && !Object.is(value, now.before) && Object.is(Number(value), asInt(now.text)) ? { ...now, before: value } : now); }, [value]);
  // The record may take the typed number, or refuse it and stay as it was. Any other number came from elsewhere.
  const current = typed !== null && (Object.is(Number(value), asInt(typed.text)) || Object.is(value, typed.before));
  return <input aria-label={label} type="number" value={current ? typed.text : Number.isNaN(value) ? "" : String(value)} aria-invalid={invalid ? true : undefined} disabled={disabled}
    onInput={(event) => { setTyped({ text: event.currentTarget.value, before: value }); onText(event.currentTarget.value); }}
    onBlur={() => setTyped(null)} />;
}

/** The picked arrival in the destination's own words, for the inspector's status line. */
function arrivalPointText(target: BoardExitTarget, x: number, y: number, layer: number): string {
  return usesPixelCoordinates(target.coordType)
    ? `${target.path}, pixel ${x} across by ${y} down, layer ${layer}`
    : `${target.path}, column ${x}, row ${y}, layer ${layer}`;
}

export function BoardObjectsView(props: BoardObjectsViewProps) {
  const { doc, snapshot, mode, selection, pointSelection, lockedGuides = NO_LOCKS, pendingEdits, onEdited, onSelect, onReturnToDraft, onSelectPoints, onCreate, onDelete, onReorder, onPickTransparent, navigation } = props;
  const submitted = useRef(createEditTracker());
  useEffect(() => pendingEdits.register(submitted.current), [pendingEdits]);
  const records = arrays(snapshot, mode);
  const selectedIndex = selection?.kind === mode ? selection.index : null;
  const source = selectedIndex === null ? undefined : records[selectedIndex];
  const locked = source !== undefined && lockedGuides.includes(boardObjectGuide(mode, source));
  const disabled = props.disabled || locked;
  const [titleId] = useState(() => `tkr-board-object-remove-${++inspectorsMade}`);
  const [draft, setDraft] = useState<RecordValue | null>(source ?? null);
  const [draftOwner, setDraftOwner] = useState({ kind: mode, index: selectedIndex });
  const sourceBaseline = useRef<RecordValue | null>(source ?? null);
  const draftRevision = useRef(snapshot.revision);
  const currentSelection = useRef({ mode, index: selectedIndex, locked });
  currentSelection.current = { mode, index: selectedIndex, locked };
  const [dirty, setDirty] = useState(false);
  const [positionUnits, setPositionUnits] = useState<"pixels" | "tiles">("pixels");
  /** The recognised exit's field texts, kept apart so a half-typed number never rewrites the source. */
  const [exitText, setExitText] = useState<{ source: string; destination: string; x: string; y: string; layer: string } | null>(null);
  /** The point a pick returned, valid only while the draft still carries its rewritten source. */
  const [arrival, setArrival] = useState<{ text: string; target: BoardExitTarget; x: number; y: number; layer: number } | null>(null);
  const [saving, setSaving] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const [pointRefused, setPointRefused] = useState(false);
  const [confirm, setConfirm] = useState(false);
  const confirmTarget = useRef<{ readonly mode: BoardObjectKind; readonly index: number; readonly revision: number } | null>(null);
  /** The value each reference row shows now, so a command's enabled state and run read the same text the author sees. */
  const referenceValues = useRef(new Map<string, string>());
  const dialog = useRef<HTMLDialogElement>(null);
  const vertices = useRef<HTMLDetailsElement>(null);
  const [verticesOpen, setVerticesOpen] = useState(false);
  const [vertexRecovery, setVertexRecovery] = useState(0);
  useLayoutEffect(() => {
    if (vertexRecovery > 0) vertices.current?.querySelector<HTMLInputElement>('[aria-invalid="true"]')?.focus();
  }, [vertexRecovery]);
  useEffect(() => {
    if (!dirty) {
      sourceBaseline.current = source ?? null;
      draftRevision.current = snapshot.revision;
      setDraft(source ?? null);
      setDraftOwner({ kind: mode, index: selectedIndex });
    }
  }, [source, selectedIndex, mode, dirty, snapshot.revision]);
  useEffect(() => {
    const program = mode === "programs" && draft !== null ? (draft as BoardProgram).program : null;
    const parsed = program === null ? null : parseBoardExit(program);
    if (parsed === null || !parsed.ok) {
      if (exitText !== null) setExitText(null);
      return;
    }
    if (exitText?.source === parsed.source) return;
    setExitText({
      source: parsed.source, destination: parsed.destination,
      x: String(parsed.x), y: String(parsed.y), layer: parsed.layer === null ? "" : String(parsed.layer),
    });
  }, [draft, mode, exitText]);
  useEffect(() => {
    const element = dialog.current;
    if (!element) return;
    if (confirm && !element.open) element.showModal();
    else if (!confirm && element.open) element.close();
  }, [confirm]);
  const update = <K extends keyof RecordFields>(key: K, value: RecordFields[K]): void => {
    setDirty(true);
    setDraft((current) => current === null ? current : { ...current, [key]: value } as RecordValue);
  };
  const apply = async (): Promise<void> => {
    if (draft === null || selectedIndex === null || disabled) return;
    if (props.isLive?.() === false) { setMessage("This board view was closed. Nothing was changed."); return; }
    if (draftOwner.kind !== mode || draftOwner.index !== selectedIndex) { setMessage("Selection changed while this draft was open. Re-select its original object before applying."); return; }
    const latest = doc.getSnapshot();
    const currentSource = latest[mode][selectedIndex];
    if (latest.revision !== draftRevision.current || sourceBaseline.current === null || currentSource === undefined || !sameStoredValue(currentSource, sourceBaseline.current)) {
      setMessage("This object changed while the draft was open. Discard the draft or refresh the selection before applying.");
      return;
    }
    if ("points" in draft && pointProblem(draft.points) !== null) {
      // The fields may be folded away, so open them and go to the one to correct.
      setMessage(null);
      setPointRefused(true);
      setVerticesOpen(true);
      setVertexRecovery((current) => current + 1);
      return;
    }
    if (mode === "programs") {
      if (exitText !== null && exitValues(exitText) === null) {
        setMessage("The exit fields contain a value that is not a whole number. Correct it, or edit the inline source directly.");
        return;
      }
      const parsed = parseBoardExit((draft as BoardProgram).program);
      const describe = navigation?.describeBoard;
      if (parsed.ok && describe !== undefined) {
        const described = await describe(parsed.destination);
        if (!described.ok) { setMessage(described.message); return; }
        const validation = validateBoardExit(parsed, described.target);
        if (!validation.ok) { setMessage(validation.message); return; }
      }
    }
    if ("layer" in sourceBaseline.current && "layer" in draft && draft.layer !== sourceBaseline.current.layer
      && (!Number.isInteger(draft.layer) || draft.layer < 1 || draft.layer > latest.layers)) {
      setMessage(`Layer must be between 1 and ${latest.layers}.`);
      return;
    }
    if ("type" in draft && draft.type === 8 && "attributes" in sourceBaseline.current && "attributes" in draft
      && (sourceBaseline.current.type !== 8 || draft.attributes !== sourceBaseline.current.attributes)
      && (!Number.isInteger(draft.attributes) || draft.attributes < 1 || draft.attributes > latest.layers)) {
      setMessage(`Stairs target layer must be between 1 and ${latest.layers}.`);
      return;
    }
    const next = latest[mode].map((record, index) => index === selectedIndex ? draft : record);
    if (lockedBoardGuideEdit(mode, latest[mode], next, lockedGuides) !== null) {
      setMessage("This change would edit a locked guide. Unlock its group in the scene outline to apply it.");
      return;
    }
    const baseline = sourceBaseline.current;
    const onlyProgramChanged = mode === "programs" && baseline !== null
      && Object.keys(baseline).every((key) => key === "program" || (baseline as unknown as Record<string, unknown>)[key] === (draft as unknown as Record<string, unknown>)[key])
      && parseBoardExit((baseline as BoardProgram).program).ok && parseBoardExit((draft as BoardProgram).program).ok;
    let command: SetBoardFieldsCommand = {
      type: "set-board-fields",
      fields: { [mode]: next } as SetBoardFieldsCommand["fields"],
    };
    if (onlyProgramChanged) {
      const exitEdit = boardExitEdit(latest, selectedIndex, (draft as BoardProgram).program);
      if (!exitEdit.ok) { setMessage(exitEdit.message); return; }
      command = exitEdit.command;
    }
    const finish = submitted.current.begin();
    setPointRefused(false); setSaving(true); setMessage(null);
    try {
      const result = await doc.apply(command, { expectedRevision: draftRevision.current });
      if (!result.ok) { setMessage(result.rejection.message); return; }
      const edit = doc.getSnapshot().edits.find((entry) => entry.editId === result.editId);
      onEdited({ document: doc.identity.key, editId: result.editId, label: edit?.label ?? `Edit ${labels[mode].toLowerCase()}` });
      sourceBaseline.current = draft;
      setDirty(false);
      setArrival(null);
    } catch (error) { setMessage(error instanceof Error ? error.message : String(error)); }
    finally { finish(); setSaving(false); }
  };
  const input = (label: string, value: string | number, change: (value: string) => void, numeric = false) => <label class="tkr-board-object-field">{label}{numeric ? <NumberInput label={label} value={value} disabled={disabled || saving} onText={(text) => { setDirty(true); change(text); }} /> : <input aria-label={label} type="text" value={String(value)} disabled={disabled || saving} onInput={(event) => { setDirty(true); change(event.currentTarget.value); }} />}</label>;
  const pointTable = (points: readonly BoardPoint[]) => <details ref={vertices} open={verticesOpen} onToggle={(event) => setVerticesOpen(event.currentTarget.open)}><summary>Vertices (board pixels){points.map((point, index) => storable(point.x) && storable(point.y) ? null : <strong key={index} class="tkr-board-object-vertex-error"> Fix point {index + 1} · {pointProblem([point])?.text}</strong>)}</summary><fieldset class="tkr-board-object-points"><legend>Exact vertices</legend>{points.map((point, index) => <fieldset key={index}><legend>Point {index + 1}</legend><label><input type="checkbox" aria-label={`Select point ${index + 1}`} checked={pointSelection.includes(index)} disabled={disabled} onChange={(event) => onSelectPoints(event.currentTarget.checked ? [...pointSelection, index] : pointSelection.filter((selected) => selected !== index))} />Select</label>{(["x", "y"] as const).map((axis) => <label>{axis.toUpperCase()}<NumberInput label={`Point ${index + 1} ${axis.toUpperCase()}`} value={point[axis]} invalid={!storable(point[axis])} disabled={disabled || saving} onText={(text) => { const value = asInt(text); setDirty(true); setDraft((current) => { if (current === null || !("points" in current)) return current; const next = current.points.map((p, i) => i === index ? { ...p, [axis]: value } : p); return { ...current, points: next } as RecordValue; }); }} /></label>)}</fieldset>)}</fieldset></details>;
  const check = (label: string, checked: boolean, change: (checked: boolean) => void) => <label><input type="checkbox" aria-label={label} checked={checked} disabled={disabled || saving} onChange={(event) => { setDirty(true); change(event.currentTarget.checked); }} />{label}</label>;
  const linkedInput = async (kind: "program" | "sprite" | "image", value: string, set: (value: string) => void) => {
    const picked = await navigation?.pickAsset(kind, value);
    if (picked === null || picked === undefined) return;
    if (props.isLive?.() === false || doc.getSnapshot().revision !== snapshot.revision
      || currentSelection.current.mode !== mode || currentSelection.current.index !== selectedIndex || currentSelection.current.locked) {
      const message = props.isLive?.() === false
        ? "The original board view closed before the asset was chosen. Nothing was changed."
        : "The original board selection changed before the asset was chosen. Nothing was changed.";
      setMessage(message);
      navigation?.reportNotice?.(message);
      return;
    }
    setDirty(true);
    set(picked);
  };
  const referenceKey = (field: BoardReferenceObjectField): string => `${mode}:${field}`;
  const referenceValue = (field: BoardReferenceObjectField): string => referenceValues.current.get(referenceKey(field)) ?? "";
  const referenceRoleOf = (field: BoardReferenceObjectField): BoardReferenceRole =>
    field === "itemFile" ? "item" : field === "file" ? "image" : "program";
  const assetKindOf = (role: BoardReferenceRole): AssetKind | null =>
    role === "program" ? "programs" : role === "item" ? "items" : role === "image" ? "bitmaps" : null;
  const extensionsOf = (role: BoardReferenceRole): readonly string[] =>
    role === "item" ? [".itm"] : role === "image" ? [".tbm"] : role === "board" ? [".brd"] : [".prg"];
  const pickKindOf = (role: BoardReferenceRole): "program" | "sprite" | "image" =>
    role === "item" ? "sprite" : role === "image" ? "image" : "program";
  const commandSuffix = (field: BoardReferenceObjectField): string =>
    field === "program" ? "Program" : field === "itemFile" ? "Item" : field === "activationPrg" ? "ActivationProgram"
      : field === "multitaskPrg" ? "MultitaskProgram" : "Image";
  const syncReferenceValues = (record: RecordValue | null): void => {
    if (record === null) return;
    if (mode === "programs") referenceValues.current.set(referenceKey("program"), (record as BoardProgram).program);
    else if (mode === "sprites") {
      const sprite = record as BoardSprite;
      referenceValues.current.set(referenceKey("itemFile"), sprite.itemFile);
      referenceValues.current.set(referenceKey("activationPrg"), sprite.activationPrg);
      referenceValues.current.set(referenceKey("multitaskPrg"), sprite.multitaskPrg);
    } else if (mode === "images") referenceValues.current.set(referenceKey("file"), (record as BoardImage).file);
  };
  syncReferenceValues(draft ?? source ?? null);

  const openReference = async (field: BoardReferenceObjectField): Promise<void> => {
    const described = boardReferenceDescriptor(referenceRoleOf(field), referenceValue(field));
    if (!described.ok) { setMessage(described.message); return; }
    if (navigation?.open === undefined) { setMessage("This host cannot open referenced files."); return; }
    try { setMessage(await navigation.open(described.path)); }
    catch (error) { setMessage(error instanceof Error ? error.message : String(error)); }
  };
  const chooseReference = async (field: BoardReferenceObjectField, set: (value: string) => void): Promise<void> => {
    await linkedInput(pickKindOf(referenceRoleOf(field)), referenceValue(field), set);
  };
  /**
   * Make a file through the host's own New command, then attach only that file to the placement captured before the
   * dialog. A cancelled or failed creation attaches nothing; a file made before a refused attach is named and kept.
   */
  const createReference = async (field: BoardReferenceObjectField): Promise<void> => {
    const role = referenceRoleOf(field);
    const kind = assetKindOf(role);
    const creation = navigation?.referenceCreation;
    if (kind === null || creation === undefined || !canCreateReference(creation, kind)) {
      setMessage("This host cannot create that kind of file; choose an existing one or type the reference.");
      return;
    }
    if (mode !== "programs" && mode !== "sprites" && mode !== "images") return;
    if (selectedIndex === null || source === undefined || dirty) {
      setMessage(dirty ? "Apply or discard your changes before creating a new file." : "Select a placement first.");
      return;
    }
    const capturedMode = mode;
    const capturedIndex = selectedIndex;
    const capturedRecord = source;
    const capturedRevision = doc.getSnapshot().revision;
    // The file exists now, so "try again" would make a second one: the way on is to choose it.
    const notAttached = (reference: string, reason: string): void => {
      const text = `${reference} created · Not attached · ${reason.replace(/ · Try again$/, "")} · Choose that file`;
      setMessage(text);
      navigation?.reportNotice?.(text);
    };
    try {
      const outcome = await creation.create({ kind, extensions: extensionsOf(role), field: `${boardReferenceKindLabel(role).toLowerCase()} reference` });
      if (!outcome.created) { if (outcome.message !== undefined) setMessage(outcome.message); return; }
      const created = boardReferenceDescriptor(role, outcome.reference);
      if (!created.ok) {
        const text = `${outcome.reference} was created, but it cannot be used here: ${created.message}`;
        setMessage(text); navigation?.reportNotice?.(text); return;
      }
      const latest = doc.getSnapshot();
      const stillValid = props.isLive?.() !== false && latest.revision === capturedRevision
        && currentSelection.current.mode === capturedMode && currentSelection.current.index === capturedIndex
        && !currentSelection.current.locked && latest[capturedMode][capturedIndex] === capturedRecord;
      if (!stillValid) {
        notAttached(outcome.reference, "Placement changed"); return;
      }
      const edit = boardReferenceEdit(latest, capturedMode, capturedIndex, field, outcome.reference, boardReferenceAttachLabel(created));
      if (!edit.ok) {
        notAttached(outcome.reference, edit.message); return;
      }
      const result = await doc.apply(edit.command);
      if (!result.ok) {
        notAttached(outcome.reference, result.rejection.message); return;
      }
      const record = doc.getSnapshot().edits.find((entry) => entry.editId === result.editId);
      onEdited({ document: doc.identity.key, editId: result.editId, label: record?.label ?? boardReferenceAttachLabel(created) });
      setMessage(`${outcome.reference} was created and attached to this placement.`);
    } catch (error) {
      setMessage(error instanceof Error ? error.message : "The host could not create the file.");
    }
  };
  const wholeNumber = (value: string): boolean => /^[+-]?[0-9]+$/.test(value.trim());
  const exitValues = (text: { destination: string; x: string; y: string; layer: string }): BoardExitValues | null => {
    if (!wholeNumber(text.x) || !wholeNumber(text.y)) return null;
    if (text.layer.trim() !== "" && !wholeNumber(text.layer)) return null;
    return {
      destination: text.destination,
      x: Number(text.x),
      y: Number(text.y),
      layer: text.layer.trim() === "" ? null : Number(text.layer),
    };
  };
  /** Rewrite only the changed argument of the recognised inline call; a half-typed value stays in its field. */
  const changeExitField = (key: "destination" | "x" | "y" | "layer", raw: string): void => {
    if (exitText === null || draft === null || mode !== "programs") return;
    const text = { ...exitText, [key]: raw };
    const values = exitValues(text);
    if (values === null) { setExitText(text); return; }
    const parsed = parseBoardExit((draft as BoardProgram).program);
    if (!parsed.ok) return;
    const rewritten = rewriteBoardExit(parsed, values);
    if (!rewritten.ok) { setMessage(rewritten.message); return; }
    setDirty(true);
    setExitText({ ...text, source: rewritten.text });
    update("program", rewritten.text as never);
  };
  const openExitDestination = async (): Promise<void> => {
    if (draft === null || mode !== "programs") return;
    const parsed = parseBoardExit((draft as BoardProgram).program);
    if (!parsed.ok) { setMessage("This interaction is not a single inline send(...) board exit."); return; }
    const described = boardReferenceDescriptor("board", parsed.destination);
    if (!described.ok) { setMessage(described.message); return; }
    if (described.extension !== ".brd") { setMessage(`An exit destination must be a board (.brd). “${parsed.destination}” is not a board.`); return; }
    if (navigation?.open === undefined) { setMessage("This host cannot open boards."); return; }
    try { setMessage(await navigation.open(described.path)); }
    catch (error) { setMessage(error instanceof Error ? error.message : String(error)); }
  };
  /**
   * Ask the host to open the destination and get one point. The origin's slot, revision and source are captured first,
   * and a result that arrives after any of them changed is refused instead of written to another board.
   */
  const pickArrival = async (): Promise<void> => {
    if (draft === null || mode !== "programs" || selectedIndex === null) return;
    const parsed = parseBoardExit((draft as BoardProgram).program);
    if (!parsed.ok) { setMessage("This interaction is not a single inline send(...) board exit."); return; }
    if (dirty) { setMessage("Apply or discard your changes before picking an arrival."); return; }
    const describe = navigation?.describeBoard;
    const picker = navigation?.pickArrival;
    if (describe === undefined || picker === undefined) {
      setMessage("This host cannot open the destination board to pick an arrival. Type the exact position and layer instead.");
      return;
    }
    setMessage(null);
    const described = await describe(parsed.destination);
    if (!described.ok) { setMessage(described.message); return; }
    const validation = validateBoardExit(parsed, described.target);
    if (!validation.ok) { setMessage(validation.message); return; }
    const captured = { index: selectedIndex, revision: doc.getSnapshot().revision, source: parsed.source };
    let outcome: BoardArrivalPickOutcome;
    try {
      outcome = await picker({ destination: parsed.destination, originPath: doc.identity.path, originKey: doc.identity.key, source: parsed.source });
    } catch (error) {
      setMessage(error instanceof Error ? error.message : "The destination board could not be opened for picking.");
      return;
    }
    if (props.isLive?.() === false) {
      navigation?.reportNotice?.("The original board view closed while the arrival was being picked. Nothing was changed.");
      return;
    }
    if (!outcome.picked) {
      if (outcome.message !== "") { setMessage(outcome.message); navigation?.reportNotice?.(outcome.message); }
      return;
    }
    const latest = doc.getSnapshot();
    const current = latest.programs[captured.index];
    if (latest.revision !== captured.revision || currentSelection.current.mode !== "programs"
      || currentSelection.current.index !== captured.index || current === undefined || current.program !== captured.source) {
      const text = "The original interaction changed while the arrival was being picked. Nothing was changed.";
      setMessage(text); navigation?.reportNotice?.(text);
      return;
    }
    const rewritten = rewriteBoardExit(parsed, { x: outcome.x, y: outcome.y, layer: outcome.layer });
    if (!rewritten.ok) { setMessage(rewritten.message); return; }
    setDirty(true);
    setExitText({ source: rewritten.text, destination: parsed.destination, x: String(outcome.x), y: String(outcome.y), layer: String(outcome.layer) });
    update("program", rewritten.text as never);
    setArrival({ text: rewritten.text, target: outcome.target, x: outcome.x, y: outcome.y, layer: outcome.layer });
    setMessage(`Arrival picked: ${arrivalPointText(outcome.target, outcome.x, outcome.y, outcome.layer)}. Apply to keep it, or cancel the picked arrival to discard it.`);
  };
  const referenceCommandState = (row: BoardReferenceRow, role: BoardReferenceRole, field: BoardReferenceObjectField, set: (value: string) => void) => {
    const described = boardReferenceDescriptor(role, referenceValue(field));
    const kind = assetKindOf(role);
    const editable = !props.disabled && !saving;
    const closed = saving ? "Save in progress" : "Board not editable";
    const choose: true | string = !editable ? closed
      : locked ? "Unlock group first"
      : kind === null ? "Use board settings"
        : navigation?.pickAsset === undefined ? "Type reference instead" : true;
    const create: true | string = !editable ? closed
      : kind === null ? "Cannot create here"
        : dirty ? "Resolve draft first"
          : selectedIndex === null ? "Select object first"
            : locked ? "Unlock group first"
              : navigation?.referenceCreation === undefined || !canCreateReference(navigation.referenceCreation, kind)
                ? "Creation unavailable here" : true;
    const open: true | string = !editable ? closed
      : !described.ok ? described.reason === "empty" ? "Choose file first" : "Cannot open here"
        : navigation?.open === undefined ? "Opening unavailable here" : true;
    return {
      choose: { enabled: choose, run: () => { void chooseReference(field, set); } },
      create: { enabled: create, run: () => { void createReference(field); } },
      open: { enabled: open, run: () => { void openReference(field); } },
    };
  };
  const referenceRow = (field: BoardReferenceObjectField, value: string, set: (value: string) => void,
    labels: { input: string; choose: string; create: string; open: string }): preact.JSX.Element => {
    const role = referenceRoleOf(field);
    const described = boardReferenceDescriptor(role, value);
    const kind = assetKindOf(role);
    const text = value.trim() === "" ? `${boardReferenceKindLabel(role)} · none yet`
      : described.ok ? `${described.kindLabel} · ${described.name}` : described.message;
    return <div class="tkr-board-reference" data-reference-role={role}>
      <p class="tkr-reference-kind" data-reference-kind={role} data-reference-name={described.ok ? described.name : ""}>{text}</p>
      <label class="tkr-board-object-field">{labels.input}<input aria-label={labels.input} type="text" value={value} disabled={disabled || saving}
        onInput={(event) => { setDirty(true); set(event.currentTarget.value); }} /></label>
      <span class="tkr-board-reference-actions">
        {kind === null ? null : <CommandButton command={`board.object.choose${commandSuffix(field)}`} aria-label={labels.choose}>{labels.choose}</CommandButton>}
        {kind !== null && navigation?.referenceCreation !== undefined && canCreateReference(navigation.referenceCreation, kind)
          ? <CommandButton command={`board.object.create${commandSuffix(field)}`} aria-label={labels.create}>{labels.create}</CommandButton> : null}
        <CommandButton command={`board.object.open${commandSuffix(field)}`} aria-label={labels.open}>{labels.open}</CommandButton>
      </span>
    </div>;
  };
  const conditional = (record: BoardProgram | BoardSprite) => <fieldset><legend>Conditional activation</legend>{input("Run if variable", record.initialVar, (v) => update("initialVar", v as never))}{input("Run if value", record.initialValue, (v) => update("initialValue", v as never))}{input("Then set variable", record.finalVar, (v) => update("finalVar", v as never))}{input("Then set value", record.finalValue, (v) => update("finalValue", v as never))}{check("Conditional", record.activate !== 0, (on) => update("activate", on ? 1 : 0))}{mode === "programs" && <CommandButton command="board.object.runOnce">Run once</CommandButton>}</fieldset>;
  const arrivalActive = arrival !== null && draft !== null && mode === "programs" && (draft as BoardProgram).program === arrival.text;
  const exitParsed = mode === "programs" && draft !== null ? parseBoardExit((draft as BoardProgram).program) : null;
  const exitDestination = exitParsed?.ok === true ? boardReferenceDescriptor("board", exitParsed.destination) : null;
  const exitBoard = exitDestination?.ok === true && exitDestination.extension === ".brd" ? exitDestination : null;
  const render = () => {
    if (draft === null || draftOwner.kind !== mode || draftOwner.index !== selectedIndex) return null;
    if (mode === "vectors") {
      const v = draft as BoardVector;
      return <>{input("Handle", v.handle, (x) => update("handle", x))}<label>Type<select aria-label="Type" value={v.type} disabled={disabled || saving} onChange={(e) => { setDirty(true); update("type", Number(e.currentTarget.value)); }}><option value="0">None</option><option value="1">Solid</option><option value="2">Under</option><option value="8">Stairs</option><option value="16">Waypoint</option>{v.type === 4 && <option value="4" disabled>Deprecated unidirectional (loaded)</option>}</select></label>{check("Closed", v.closed !== 0, (on) => update("closed", on ? (v.closed || -1) : 0))}{input("Layer", v.layer, (x) => update("layer", asInt(x)), true)}{v.type === 2 && <fieldset><legend>Under options</legend>{([1, 2, 4] as const).map((bit, i) => check(["Include background", "All lower layers", "Frame intersection trigger"][i]!, flag(v.attributes, bit), (on) => update("attributes", withFlag(v.attributes, bit, on))))}</fieldset>}{v.type === 8 && input("Stairs target layer", v.attributes, (x) => update("attributes", asInt(x)), true)}{pointTable(v.points)}</>;
    }
    if (mode === "programs") {
      const p = draft as BoardProgram;
      const inline = !/\.prg$/i.test(p.program);
      const parsed = inline ? parseBoardExit(p.program) : null;
      const exitReady = parsed?.ok === true && navigation?.describeBoard !== undefined;
      return <>
        <section class="tkr-board-inspector-section" data-inspector-section="when">
          <h3 class="tkr-reference-heading">When</h3>
          <label>Trigger<select aria-label="Trigger" value={p.activationType & 1} disabled={disabled || saving} onChange={(e) => { setDirty(true); update("activationType", (p.activationType & ~1) | Number(e.currentTarget.value) as never); }}><option value="0">Step on</option><option value="1">Key press</option></select></label>
          {check("Repeat while inside", flag(p.activationType, 2), (on) => update("activationType", withFlag(p.activationType, 2, on) as never))}
          {check("Stop movement", flag(p.activationType, 4), (on) => update("activationType", withFlag(p.activationType, 4, on) as never))}
          {input("Repeat distance (pixels)", p.repeatDistance, (x) => update("repeatDistance", asInt(x) as never), true)}
        </section>
        <section class="tkr-board-inspector-section" data-inspector-section="then">
          <h3 class="tkr-reference-heading">Then</h3>
          {inline
            ? <details><summary>Inline RPGCode source</summary><label class="tkr-board-object-field">Inline RPGCode<textarea aria-label="Inline RPGCode" value={p.program} disabled={disabled || saving} onInput={(event) => { setDirty(true); update("program", event.currentTarget.value as never); }} /></label></details>
            : <><h3 class="tkr-reference-heading">Shared definition</h3>{referenceRow("program", p.program, (x) => update("program", x as never), { input: "Program file", choose: "Choose program", create: "New program", open: "Open program" })}</>}
          {inline && parsed?.ok === true && exitText !== null && exitReady
            ? <fieldset class="tkr-board-exit" data-board-exit="recognised">
                <legend>Board exit</legend>
                <p class="tkr-board-placement-note">This interaction sends the player to another board. Apply rewrites only the argument you change; every other character stays as written.</p>
                <label class="tkr-board-object-field">Destination board<input aria-label="Exit destination" type="text" value={exitText.destination} disabled={disabled || saving} onInput={(event) => changeExitField("destination", event.currentTarget.value)} /></label>
                <label class="tkr-board-object-field">Arrival X<input aria-label="Exit X" type="number" value={exitText.x} disabled={disabled || saving} onInput={(event) => changeExitField("x", event.currentTarget.value)} /></label>
                <label class="tkr-board-object-field">Arrival Y<input aria-label="Exit Y" type="number" value={exitText.y} disabled={disabled || saving} onInput={(event) => changeExitField("y", event.currentTarget.value)} /></label>
                <label class="tkr-board-object-field">Arrival layer<input aria-label="Exit layer" type="number" min={1} placeholder="1 (default)" value={exitText.layer} disabled={disabled || saving} onInput={(event) => changeExitField("layer", event.currentTarget.value)} /></label>
                <span class="tkr-board-reference-actions">
                  <CommandButton command="board.object.openDestination">Open destination</CommandButton>
                  <CommandButton command="board.object.pickArrival">Pick arrival</CommandButton>
                </span>
                {arrivalActive ? <div data-arrival-picked="true">
                  <p role="status">Picked {arrivalPointText(arrival.target, arrival.x, arrival.y, arrival.layer)}.</p>
                  <CommandButton command="board.object.applyArrival">Apply picked arrival</CommandButton>
                  <CommandButton command="board.object.cancelArrival">Cancel picked arrival</CommandButton>
                </div> : null}
              </fieldset>
            : inline && parsed?.ok === true ? <p class="tkr-board-placement-note">This send(...) call is recognised, but this host cannot read the destination board, so the call stays editable as source and no fields are shown.</p>
            : null}
        </section>
        <section class="tkr-board-inspector-section" data-inspector-section="only-if">
          <h3 class="tkr-reference-heading">Only if</h3>
          {conditional(p)}
        </section>
        <section class="tkr-board-inspector-section" data-inspector-section="placement">
          <h3 class="tkr-reference-heading">Placement on this board</h3>
          {input("Layer", p.layer, (x) => update("layer", asInt(x) as never), true)}
          {pointTable(p.points)}
        </section>
      </>;
    }
    if (mode === "sprites") {
      const s = draft as BoardSprite;
      const layout = coordLayout(snapshot.coordType);
      const tile = pixelToTile(layout, snapshot.sizeX, s.x, s.y);
      const setTilePosition = (column: number, row: number): void => {
        if (!Number.isInteger(column) || !Number.isInteger(row)) {
          setMessage("Tile positions use whole columns and rows. Choose Pixels for free positioning.");
          return;
        }
        const point = tileToPixel(layout, snapshot.sizeX, column, row);
        setDirty(true);
        setDraft({ ...s, x: point.x, y: point.y });
      };
      const positionInputs = positionUnits === "tiles"
        ? <>{input("X tile", tile.x, (x) => setTilePosition(asInt(x), tile.y), true)}{input("Y tile", tile.y, (y) => setTilePosition(tile.x, asInt(y)), true)}</>
        : <>{input("X pixel (bottom-centre)", s.x, (x) => update("x", asInt(x)), true)}{input("Y pixel (bottom-centre)", s.y, (x) => update("y", asInt(x)), true)}</>;
      return <>
        <section class="tkr-board-inspector-section" data-inspector-section="definition">
          <h3 class="tkr-reference-heading">Shared definition</h3>
          {referenceRow("itemFile", s.itemFile, (x) => update("itemFile", x), { input: "Item definition", choose: "Choose item", create: "New item", open: "Open item" })}
        </section>
        <section class="tkr-board-inspector-section" data-inspector-section="when">
          <h3 class="tkr-reference-heading">When</h3>
          <label>Trigger<select aria-label="Trigger" value={s.activationType & 1} disabled={disabled || saving} onChange={(e) => { setDirty(true); update("activationType", (s.activationType & ~1) | Number(e.currentTarget.value)); }}><option value="0">Step on</option><option value="1">Key press</option></select></label>
          {check("Repeat while inside", flag(s.activationType, 2), (on) => update("activationType", withFlag(s.activationType, 2, on)))}
        </section>
        <section class="tkr-board-inspector-section" data-inspector-section="then">
          <h3 class="tkr-reference-heading">Then</h3>
          <fieldset><legend>Placement overrides</legend>
            {referenceRow("activationPrg", s.activationPrg, (x) => update("activationPrg", x), { input: "Activation program override", choose: "Choose activation program", create: "New activation program", open: "Open activation program" })}
            {referenceRow("multitaskPrg", s.multitaskPrg, (x) => update("multitaskPrg", x), { input: "Multitask program override", choose: "Choose parallel program", create: "New parallel program", open: "Open parallel program" })}
          </fieldset>
        </section>
        <section class="tkr-board-inspector-section" data-inspector-section="only-if">
          <h3 class="tkr-reference-heading">Only if</h3>
          {input("Show when board loads if variable", s.loadingVar, (x) => update("loadingVar", x))}
          {input("Show when board loads if value", s.loadingValue, (x) => update("loadingValue", x))}
          {conditional(s)}
        </section>
        <section class="tkr-board-inspector-section" data-inspector-section="placement">
          <h3 class="tkr-reference-heading">Placement on this board</h3>
          <p class="tkr-board-placement-note">Activation and multitask programs, position and conditions are stored on this placement. The item definition is shared.</p>
          <label>Position units<select aria-label="Position units" value={positionUnits} disabled={props.disabled || saving} onChange={(event) => setPositionUnits(event.currentTarget.value as "pixels" | "tiles")}><option value="pixels">Pixels</option><option value="tiles">Tiles</option></select></label>
          {positionInputs}
          {input("Layer", s.layer, (x) => update("layer", asInt(x)), true)}
        </section>
      </>;
    }
    const image = draft as BoardImage;
    return <><h3 class="tkr-reference-heading">Board image</h3>{referenceRow("file", image.file, (x) => update("file", x as never), { input: "Image file", choose: "Choose image", create: "New image", open: "Open image" })}{image.file !== "" && !/\.tbm$/i.test(image.file) ? <p>Only tile-bitmap (.tbm) images can be opened here. Other picture formats can be replaced with Choose image.</p> : null}<h3 class="tkr-reference-heading">Placement on this board</h3>{input("Left (pixels)", image.left, (x) => update("left", asInt(x as never)), true)}{input("Top (pixels)", image.top, (x) => update("top", asInt(x as never)), true)}{input("Layer", image.layer, (x) => update("layer", asInt(x as never)), true)}<fieldset><legend>Transparent RGB</legend>{(["r", "g", "b"] as const).map((channel) => input(channel.toUpperCase(), image.transparent[channel], (x) => update("transparent", { ...image.transparent, [channel]: asInt(x) } as never)))}<CommandButton command="board.object.pickTransparentColour">Pick colour from canvas</CommandButton></fieldset></>;
  };
  const ownerMatches = draftOwner.kind === mode && draftOwner.index === selectedIndex;
  const editable = !disabled && !saving;
  const notEditable = locked && !props.disabled && !saving ? "Unlock group first" : saving ? "Save in progress" : "Board not editable";
  // The refusal stays only while the draft it was about is shown with a point to correct.
  const refusedPoint = pointRefused && ownerMatches && draft !== null && "points" in draft ? pointProblem(draft.points) : null;
  const refusalOver = pointRefused && refusedPoint === null;
  useEffect(() => { if (refusalOver) setPointRefused(false); }, [refusalOver]);
  const canRemove = editable && !dirty && selectedIndex !== null && source !== undefined;
  const commands = useEditorCommands(BOARD_INSPECTOR_OBJECT_COMMANDS, {
    editable: !props.disabled && !saving,
    validDraft: editable && dirty && ownerMatches && source !== undefined,
    hasDraft: dirty && !saving,
    saving,
    canReturn: props.disabled ? "Board not editable" : saving ? "Save in progress" : draftOwner.index === null || !dirty ? "No object draft"
      : ownerMatches ? "Draft already selected" : draftRevision.current === snapshot.revision || "Board has changed",
    locked,
    draftSelected: !ownerMatches ? "Select draft object" : source !== undefined || "Object no longer exists",
    canRemove,
    canMoveUp: canRemove && selectedIndex! > 0,
    canMoveDown: canRemove && selectedIndex! < records.length - 1,
    references: {
      program: referenceCommandState("program", "program", "program", (value) => update("program", value as never)),
      item: referenceCommandState("item", "item", "itemFile", (value) => update("itemFile", value)),
      activationProgram: referenceCommandState("activationProgram", "program", "activationPrg", (value) => update("activationPrg", value)),
      multitaskProgram: referenceCommandState("multitaskProgram", "program", "multitaskPrg", (value) => update("multitaskPrg", value)),
      image: referenceCommandState("image", "image", "file", (value) => update("file", value as never)),
    },
    confirming: confirm,
    exit: {
      openDestination: {
        enabled: !editable ? notEditable : exitBoard === null
          ? "This interaction is not one inline send(...) board exit with a .brd destination."
          : navigation?.open === undefined ? "This host cannot open boards." : true,
        run: () => { void openExitDestination(); },
      },
      pickArrival: {
        enabled: !editable ? notEditable : exitBoard === null
          ? "This interaction is not one inline send(...) board exit with a .brd destination."
          : dirty ? "Apply or discard your changes before picking an arrival."
            : navigation?.pickArrival === undefined || navigation?.describeBoard === undefined
              ? "This host cannot open the destination board to pick an arrival." : true,
        run: () => { void pickArrival(); },
      },
      applyArrival: {
        enabled: !arrivalActive ? "No arrival picked" : editable ? true : notEditable,
        run: () => { void apply(); },
      },
      cancelArrival: {
        enabled: !arrivalActive ? "No arrival picked" : saving ? "Save in progress" : true,
        run: () => { setDirty(false); setDraft(source ?? null); setArrival(null); setMessage(null); },
      },
    },
    runOnceReason: mode !== "programs" || draft === null || !("initialVar" in draft) ? "Select program first" : editable ? true : notEditable,
    pickColourReason: draft === null || !("transparent" in draft) ? "Select image first" : editable ? true : notEditable,
    apply: () => { void apply(); },
    discard: () => { setPointRefused(false); setDirty(false); setArrival(null); setMessage(null); },
    runOnce: () => {
      const id = globalThis.crypto.randomUUID().replaceAll("-", "");
      setDirty(true);
      setDraft((current) => current && "initialVar" in current ? { ...current, initialVar: id, initialValue: "", finalVar: id, finalValue: "_guid", activate: 1 } : current);
    },
    pickTransparentColour: () => onPickTransparent((colour) => { setDirty(true); update("transparent", colour as never); }),
    create: () => { void onCreate(); },
    returnToDraft: () => { if (draftOwner.index !== null) onReturnToDraft({ kind: draftOwner.kind, index: draftOwner.index }); },
    remove: () => {
      if (selectedIndex === null) return;
      confirmTarget.current = { mode, index: selectedIndex, revision: snapshot.revision };
      setConfirm(true);
    },
    moveUp: () => { if (selectedIndex !== null) void onReorder(selectedIndex - 1); },
    moveDown: () => { if (selectedIndex !== null) void onReorder(selectedIndex + 1); },
    confirmRemove: () => {
      setConfirm(false);
      const target = confirmTarget.current;
      if (target === null || target.mode !== mode || target.index !== selectedIndex
        || target.revision !== doc.getSnapshot().revision || props.isLive?.() === false) {
        setMessage("The original board object changed while confirming removal. Nothing was changed.");
        return;
      }
      void onDelete().then((deleted) => { if (deleted) { setDirty(false); setDraft(null); } });
    },
  });
  return (
    <CommandScope commands={commands} as="section" class="tkr-board-objects" aria-label={`${labels[mode]} inspector`}>
      <header data-inspector-section="name">
        <h2>{selectedIndex !== null && source !== undefined ? boardObjectLabel(mode, selectedIndex, source) : "No selection"}</h2>
      </header>
      {dirty && !ownerMatches ? <p role="status">An unapplied {labels[draftOwner.kind].toLowerCase()} draft belongs to stored slot {draftOwner.index}.
        {draftOwner.index === null ? null : <CommandButton command="board.object.returnToDraft">Return to draft</CommandButton>}
        Or discard this draft.</p> : null}
      {selectedIndex !== null && source ? <>
        {locked ? <p role="status">Edits locked in this view. Unlock this group in the scene outline to change the object.</p> : null}
        <div class="tkr-board-object-form">
          {render()}
          <CommandButton command="board.object.apply">Apply</CommandButton>
        </div>
      </> : null}
      {dirty ? <CommandButton command="board.object.discard">Discard draft</CommandButton> : null}
      {message === null ? null : <p role="status">{message}</p>}
      {refusedPoint === null ? null : <p role="status">Fix point {refusedPoint.point} · {refusedPoint.text}</p>}
      <CommandButton command="board.object.add">Add {labels[mode].toLowerCase()}</CommandButton>
      <details>
        <summary>Object storage</summary>
        <label>Stored slot
          <select aria-label="Stored slot" value={selectedIndex ?? ""} disabled={props.disabled || saving || dirty}
            onChange={(event) => onSelect(event.currentTarget.value === "" ? null : Number(event.currentTarget.value))}>
            <option value="">No selection</option>
            {records.map((record, index) => <option key={index} value={index}>{boardObjectLabel(mode, index, record)}</option>)}
          </select>
        </label>
        {selectedIndex !== null && source !== undefined ? <>
          <p>{labels[mode]} slot {selectedIndex} · Layer {source.layer}</p>
          <div class="tkr-board-object-actions">
            <CommandButton command="board.object.moveUp">Move up</CommandButton>
            <CommandButton command="board.object.moveDown">Move down</CommandButton>
            <CommandButton command="board.object.remove">Remove slot</CommandButton>
            <span>Renumbers later slots</span>
          </div>
        </> : null}
      </details>
      <dialog ref={dialog} aria-labelledby={titleId} onClose={() => setConfirm(false)}>
        <h2 id={titleId}>Remove {labels[mode].toLowerCase()} slot?</h2>
        <p>Later slots renumber.</p>
        <p>Undo reverses this.</p>
        <form method="dialog">
          <button type="submit" value="cancel" autofocus>Cancel</button>
          <CommandButton command="board.object.confirmRemove">Remove and renumber</CommandButton>
        </form>
      </dialog>
    </CommandScope>
  );
}
