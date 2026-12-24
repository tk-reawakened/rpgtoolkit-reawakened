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
import { DiscardText, useFieldDrafts } from "./field-drafts.tsx";
import { NumberInput, typedNumber } from "./number-input.tsx";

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
  /** The view has not caught up with the board's last change yet. Fields stay usable; what they hold goes in after. */
  readonly waiting?: boolean;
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
interface ExitText { readonly destination: string; readonly x: string; readonly y: string; readonly layer: string }
/** What the fields can hold: the record's own values, and two that are typed in other terms than they are stored. */
interface ObjectDrafts extends RecordFields {
  /** A sprite's position in tiles; stored as `x` and `y`. */
  readonly tile: { readonly column: number; readonly row: number };
  /** The arguments of a recognised inline exit; stored inside `program`. */
  readonly exit: ExitText;
}
interface DraftOwner { readonly kind: BoardObjectKind; readonly index: number; readonly record: RecordValue }
const arrays = (snapshot: BoardDocumentSnapshot, mode: BoardObjectKind): readonly RecordValue[] => snapshot[mode];
const FIX_BEFORE_PICKING = "Correct or discard the unapplied text before picking an arrival.";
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
const numberProblem = (value: number): string | null => pointProblem([{ x: value, y: 0 }])?.text ?? null;
const exitTextOf = (program: string): ExitText | null => {
  const parsed = parseBoardExit(program);
  return parsed.ok ? { destination: parsed.destination, x: String(parsed.x), y: String(parsed.y), layer: parsed.layer === null ? "" : String(parsed.layer) } : null;
};
const channelFits = (channel: number): boolean => Number.isInteger(channel) && channel >= 0 && channel <= 255;
const wholeNumber = (value: string): boolean => /^[+-]?[0-9]+$/.test(value.trim());
const exitValues = (text: ExitText): BoardExitValues | null => {
  if (!wholeNumber(text.x) || !wholeNumber(text.y)) return null;
  if (text.layer.trim() !== "" && !wholeNumber(text.layer)) return null;
  return { destination: text.destination, x: Number(text.x), y: Number(text.y), layer: text.layer.trim() === "" ? null : Number(text.layer) };
};
/** The drafts that differ from the stored record. */
function changedFields(drafts: Partial<ObjectDrafts>, record: RecordValue, board: BoardDocumentSnapshot): Partial<ObjectDrafts> {
  const stored = record as unknown as Readonly<Record<string, unknown>>;
  return Object.fromEntries(Object.entries(drafts).filter(([key, value]) => {
    if (key === "exit") return !sameStoredValue(value, exitTextOf((record as BoardProgram).program));
    if (key === "tile") {
      const sprite = record as BoardSprite;
      const at = pixelToTile(coordLayout(board.coordType), board.sizeX, sprite.x, sprite.y);
      return !sameStoredValue(value, { column: at.x, row: at.y });
    }
    return !sameStoredValue(value, stored[key]);
  })) as Partial<ObjectDrafts>;
}
/** Why the board cannot store a changed field, by field. */
function fieldProblems(changed: Partial<ObjectDrafts>, record: RecordValue, board: BoardDocumentSnapshot): Partial<Record<keyof ObjectDrafts, string>> {
  const problems: Partial<Record<keyof ObjectDrafts, string>> = {};
  const layer = (value: number): string | null => Number.isInteger(value) && value >= 1 && value <= board.layers ? null : `Use a layer from 1 to ${board.layers}`;
  const note = (key: keyof ObjectDrafts, text: string | null): void => { if (text !== null) problems[key] = text; };
  for (const key of ["x", "y", "left", "top", "repeatDistance"] as const) if (changed[key] !== undefined) note(key, numberProblem(changed[key]));
  if (changed.layer !== undefined) note("layer", layer(changed.layer));
  if (changed.points !== undefined) {
    const bad = pointProblem(changed.points);
    if (bad !== null) problems.points = `Fix point ${bad.point} · ${bad.text}`;
  }
  // A stairs vector keeps its target layer where the other types keep options, so choosing Stairs needs a layer too.
  if ("type" in record && (changed.type ?? record.type) === 8 && (changed.type !== undefined || changed.attributes !== undefined)) note("attributes", layer(changed.attributes ?? record.attributes));
  if (changed.transparent !== undefined && !Object.values(changed.transparent).every(channelFits)) problems.transparent = "Use whole numbers from 0 to 255";
  if (changed.tile !== undefined) note("tile", numberProblem(changed.tile.column) ?? numberProblem(changed.tile.row));
  if (changed.exit !== undefined && exitValues(changed.exit) === null) problems.exit = "Whole numbers only";
  return problems;
}
/** The fields that must wait: a stairs type waits for its target layer. */
const heldFields = (problems: Partial<Record<keyof ObjectDrafts, string>>): readonly string[] =>
  "attributes" in problems ? [...Object.keys(problems), "type"] : Object.keys(problems);

/** The picked arrival in the destination's own words, for the inspector's status line. */
function arrivalPointText(target: BoardExitTarget, x: number, y: number, layer: number): string {
  return usesPixelCoordinates(target.coordType)
    ? `${target.path}, pixel ${x} across by ${y} down, layer ${layer}`
    : `${target.path}, column ${x}, row ${y}, layer ${layer}`;
}

export function BoardObjectsView(props: BoardObjectsViewProps) {
  const { doc, snapshot, mode, selection, pointSelection, lockedGuides = NO_LOCKS, pendingEdits, onEdited, onSelect, onReturnToDraft, onSelectPoints, onCreate, onDelete, onReorder, onPickTransparent, navigation } = props;
  const records = arrays(snapshot, mode);
  const selectedIndex = selection?.kind === mode ? selection.index : null;
  const source = selectedIndex === null ? undefined : records[selectedIndex];
  const locked = source !== undefined && lockedGuides.includes(boardObjectGuide(mode, source));
  const disabled = props.disabled || locked;
  const [titleId] = useState(() => `tkr-board-object-remove-${++inspectorsMade}`);
  const currentSelection = useRef({ mode, index: selectedIndex, locked });
  currentSelection.current = { mode, index: selectedIndex, locked };
  const [positionUnits, setPositionUnits] = useState<"pixels" | "tiles">("pixels");
  /** The point a pick returned: a proposal, applied or cancelled as one, and only while the call it was picked for stands. */
  const [arrival, setArrival] = useState<{ index: number; from: string; text: string; target: BoardExitTarget; x: number; y: number; layer: number } | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  const [confirm, setConfirm] = useState(false);
  const confirmTarget = useRef<{ readonly mode: BoardObjectKind; readonly index: number; readonly revision: number } | null>(null);
  /** The value each reference row shows now, so a command's enabled state and run read the same text the author sees. */
  const referenceValues = useRef(new Map<string, string>());
  const dialog = useRef<HTMLDialogElement>(null);
  const form = useRef<HTMLDivElement>(null);
  const [verticesOpen, setVerticesOpen] = useState(false);
  /** The object the drafts were typed for, and its record as it was then. */
  const owner = useRef<DraftOwner | null>(null);
  const fields = useFieldDrafts<ObjectDrafts>({
    pendingEdits,
    readOnly: props.disabled || props.waiting === true,
    changed: (drafts) => {
      const board = doc.getSnapshot();
      const record = owner.current === null ? undefined : arrays(board, owner.current.kind)[owner.current.index];
      return record === undefined ? drafts : changedFields(drafts, record, board);
    },
    storable: (changed) => {
      const board = doc.getSnapshot();
      const record = owner.current === null ? undefined : arrays(board, owner.current.kind)[owner.current.index];
      if (record === undefined) return {};
      const held = heldFields(fieldProblems(changed, record, board));
      return Object.fromEntries(Object.entries(changed).filter(([key]) => !held.includes(key))) as Partial<ObjectDrafts>;
    },
    send: (values) => send(values),
    refusals: {
      explicit: "a board object field holds a value the board cannot store; correct it or discard it",
      guard: "a board object field holds a value that is not on the board yet; correct it or discard it",
      "package-preflight": "a board object field has an error. Fix it or discard it before packaging",
    },
    reverted: () => { setArrival(null); setMessage(null); },
  });
  const holding = Object.keys(fields.drafts).length > 0;
  const holdingNow = useRef(holding);
  holdingNow.current = holding;
  const draftsNow = useRef(fields.drafts);
  draftsNow.current = fields.drafts;
  const ownerMatches = !holding || (owner.current?.kind === mode && owner.current.index === selectedIndex);
  /** Hold a value for the selected object. The first one held fixes whose they are. */
  const stage = <Key extends keyof ObjectDrafts>(key: Key, value: ObjectDrafts[Key]): void => {
    const { mode: kind, index } = currentSelection.current;
    const record = index === null ? undefined : arrays(doc.getSnapshot(), kind)[index];
    if (index === null || record === undefined) return;
    if (!holdingNow.current) owner.current = { kind, index, record };
    else if (owner.current?.kind !== kind || owner.current.index !== index) return;
    holdingNow.current = true;
    fields.stage(key, value);
  };
  /** Hold a value that was chosen, not typed, so it goes in at once. */
  const choose = <Key extends keyof ObjectDrafts>(key: Key, value: ObjectDrafts[Key]): void => { fields.choose(); stage(key, value); };
  const changed = source === undefined || !ownerMatches ? {} : changedFields(fields.drafts, source, snapshot);
  const problems = source === undefined ? {} : fieldProblems(changed, source, snapshot);
  /** Text that does not go in by itself: the board cannot store it, refused it, or its object is not the one selected. */
  const stuck = fields.refusal !== null || (holding && !ownerMatches) || Object.keys(problems).length > 0;
  /** The selected object as its fields show it. */
  const draft: RecordValue | null = source === undefined || !ownerMatches ? null
    : { ...source, ...Object.fromEntries(Object.entries(fields.drafts).filter(([key]) => key !== "tile" && key !== "exit")) } as RecordValue;
  useEffect(() => {
    const element = dialog.current;
    if (!element) return;
    if (confirm && !element.open) element.showModal();
    else if (!confirm && element.open) element.close();
  }, [confirm]);
  /** Send values for the object they were typed for, whatever is selected now. Resolves with why the board did not take them. */
  const send = async (values: Partial<ObjectDrafts>): Promise<string | null> => {
    const target = owner.current;
    if (target === null) return "Select the object again. Nothing was changed.";
    const { kind, index } = target;
    const { exit, tile, ...plain } = values;
    let program = kind === "programs" ? plain.program ?? (target.record as BoardProgram).program : null;
    if (exit !== undefined && program !== null) {
      const parsed = parseBoardExit(program);
      const typed = exitValues(exit);
      if (!parsed.ok || typed === null) return "This interaction is no longer a single inline send(...) board exit.";
      const rewritten = rewriteBoardExit(parsed, typed);
      if (!rewritten.ok) return rewritten.message;
      program = rewritten.text;
    }
    const programChanged = program !== null && program !== (target.record as BoardProgram).program;
    if (programChanged && navigation?.describeBoard !== undefined) {
      const parsed = parseBoardExit(program!);
      if (parsed.ok) {
        const described = await navigation.describeBoard(parsed.destination);
        if (!described.ok) return described.message;
        const validation = validateBoardExit(parsed, described.target);
        if (!validation.ok) return validation.message;
      }
    }
    if (props.isLive?.() === false) return "This board view was closed. Nothing was changed.";
    // The destination check takes time: the text may have been discarded meanwhile, and another object typed for.
    if (owner.current !== target || !Object.keys(values).some((key) => key in draftsNow.current)) return "The text was discarded. Nothing was changed.";
    const latest = doc.getSnapshot();
    const current = arrays(latest, kind)[index];
    if (current === undefined || !sameStoredValue(current, target.record)) return "This object changed while the text was being typed. Discard the text and try again.";
    const position = tile === undefined ? {} : tileToPixel(coordLayout(latest.coordType), latest.sizeX, tile.column, tile.row);
    const record = { ...current, ...plain, ...(tile === undefined ? {} : { x: (position as BoardPoint).x, y: (position as BoardPoint).y }), ...(programChanged ? { program: program! } : {}) } as RecordValue;
    const next = arrays(latest, kind).map((was, at) => at === index ? record : was);
    if (lockedBoardGuideEdit(kind, arrays(latest, kind), next, lockedGuides) !== null) return "This change would edit a locked guide. Unlock its group in the scene outline first.";
    let command: SetBoardFieldsCommand = { type: "set-board-fields", fields: { [kind]: next } as SetBoardFieldsCommand["fields"] };
    // An exit that only changes its arguments is named as that in the history.
    if (programChanged && Object.keys(values).every((key) => key === "exit" || key === "program")
      && parseBoardExit((current as BoardProgram).program).ok && parseBoardExit(program!).ok) {
      const exitEdit = boardExitEdit(latest, index, program!);
      if (!exitEdit.ok) return exitEdit.message;
      command = exitEdit.command;
    }
    const result = await doc.apply(command, { expectedRevision: latest.revision });
    if (!result.ok) return result.rejection.message;
    if (owner.current === target) owner.current = { kind, index, record };
    setMessage(null);
    if (programChanged) setArrival(null);
    const edit = doc.getSnapshot().edits.find((entry) => entry.editId === result.editId);
    onEdited({ document: doc.identity.key, editId: result.editId, label: edit?.label ?? `Edit ${labels[kind].toLowerCase()}` });
    return null;
  };
  /** Put fields back to the board's values. The buttons go with the text, so the keyboard returns to where it was typed. */
  const discard = (keys: readonly (keyof ObjectDrafts)[], keep: Partial<ObjectDrafts> = {}): void => {
    const boxes = [...form.current?.querySelectorAll<HTMLElement>("[data-draft-field]") ?? []].filter((box) => keys.includes(box.dataset["draftField"] as keyof ObjectDrafts));
    const box = boxes.find((candidate) => candidate.getAttribute("aria-invalid") === "true") ?? boxes[0];
    setMessage(null);
    fields.discard(keys, () => box?.focus(), keep);
  };
  const allDrafts = (): (keyof ObjectDrafts)[] => Object.keys(fields.drafts) as (keyof ObjectDrafts)[];
  const problemId = (key: keyof ObjectDrafts): string => `${titleId}-${key}-problem`;
  const describedBy = (key: keyof ObjectDrafts): string | undefined => problems[key] === undefined ? undefined : problemId(key);
  /** Put back only what is wrong in a field: the other values it holds go in. */
  const discardWrong = (key: keyof ObjectDrafts): void => {
    if (source === undefined || key === "attributes") { discard(["attributes", "type"]); return; }
    const { points, transparent, exit } = changed;
    const stored = source as unknown as BoardVector & BoardImage;
    if (key === "points" && points !== undefined && points.length === stored.points.length) {
      discard([key], { points: points.map((point, at) => ({
        x: numberProblem(point.x) === null ? point.x : stored.points[at]!.x,
        y: numberProblem(point.y) === null ? point.y : stored.points[at]!.y,
      })) });
    } else if (key === "transparent" && transparent !== undefined) {
      const channel = (name: "r" | "g" | "b"): number => channelFits(transparent[name]) ? transparent[name] : stored.transparent[name];
      discard([key], { transparent: { r: channel("r"), g: channel("g"), b: channel("b") } });
    } else if (key === "exit" && exit !== undefined) {
      const was = exitTextOf((source as BoardProgram).program);
      discard([key], was === null ? {} : { exit: {
        destination: exit.destination,
        x: wholeNumber(exit.x) ? exit.x : was.x,
        y: wholeNumber(exit.y) ? exit.y : was.y,
        layer: exit.layer.trim() === "" || wholeNumber(exit.layer) ? exit.layer : was.layer,
      } });
    } else discard([key]);
  };
  const problem = (key: keyof ObjectDrafts) => problems[key] === undefined ? null : <p class="tkr-board-object-problem">
    <span id={problemId(key)} role="status">{problems[key]}</span>{" "}
    <DiscardText disabled={disabled} describedBy={problemId(key)} discard={() => discardWrong(key)} />
  </p>;
  const field = (label: string, key: keyof ObjectDrafts, value: string | number, change: (value: string) => void, numeric = false, reason = true) => <><label class="tkr-board-object-field">{label}{numeric
    ? <NumberInput label={label} field={key} value={value} disabled={disabled} invalid={problems[key] !== undefined} describedBy={describedBy(key)} onText={change} />
    : <input aria-label={label} data-draft-field={key} type="text" value={String(value)} disabled={disabled} onInput={(event) => change(event.currentTarget.value)} />}</label>{reason ? problem(key) : null}</>;
  const pointTable = (points: readonly BoardPoint[]) => <><details open={verticesOpen} onToggle={(event) => setVerticesOpen(event.currentTarget.open)}><summary>Vertices (board pixels){points.map((point, index) => storable(point.x) && storable(point.y) ? null : <strong key={index} class="tkr-board-object-vertex-error"> Fix point {index + 1} · {pointProblem([point])?.text}</strong>)}</summary><fieldset class="tkr-board-object-points"><legend>Exact vertices</legend>{points.map((point, index) => <fieldset key={index}><legend>Point {index + 1}</legend><label><input type="checkbox" aria-label={`Select point ${index + 1}`} checked={pointSelection.includes(index)} disabled={disabled} onChange={(event) => onSelectPoints(event.currentTarget.checked ? [...pointSelection, index] : pointSelection.filter((selected) => selected !== index))} />Select</label>{(["x", "y"] as const).map((axis) => <label>{axis.toUpperCase()}<NumberInput label={`Point ${index + 1} ${axis.toUpperCase()}`} field="points" value={point[axis]} invalid={!storable(point[axis])} disabled={disabled} onText={(text) => stage("points", points.map((p, i) => i === index ? { ...p, [axis]: typedNumber(text) } : p))} /></label>)}</fieldset>)}</fieldset></details>{problem("points")}</>;
  const check = (label: string, checked: boolean, change: (checked: boolean) => void) => <label><input type="checkbox" aria-label={label} checked={checked} disabled={disabled} onChange={(event) => change(event.currentTarget.checked)} />{label}</label>;
  /** Text typed just before a button was pressed is on its way to the board; what follows must see it there. */
  const settleTyped = async (): Promise<void> => { if (holdingNow.current) await pendingEdits.settle("query"); };
  const linkedInput = async (kind: "program" | "sprite" | "image", value: string, set: (value: string) => void) => {
    await settleTyped();
    const revision = doc.getSnapshot().revision;
    const picked = await navigation?.pickAsset(kind, value);
    if (picked === null || picked === undefined) return;
    if (props.isLive?.() === false || doc.getSnapshot().revision !== revision
      || currentSelection.current.mode !== mode || currentSelection.current.index !== selectedIndex || currentSelection.current.locked) {
      const message = props.isLive?.() === false
        ? "The original board view closed before the asset was chosen. Nothing was changed."
        : "The original board selection changed before the asset was chosen. Nothing was changed.";
      setMessage(message);
      navigation?.reportNotice?.(message);
      return;
    }
    fields.choose();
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
    if (selectedIndex === null || source === undefined || stuck) {
      setMessage(stuck ? "Correct or discard the unapplied text before creating a new file." : "Select a placement first.");
      return;
    }
    await settleTyped();
    const capturedMode = mode;
    const capturedIndex = selectedIndex;
    const capturedRecord = doc.getSnapshot()[capturedMode][capturedIndex];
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
  const exitNow: ExitText | null = mode !== "programs" || draft === null ? null : fields.drafts.exit ?? exitTextOf((draft as BoardProgram).program);
  const openExitDestination = async (): Promise<void> => {
    // The destination as its field shows it: it may be typed and not stored yet, or name a board that does not exist.
    if (exitNow === null) { setMessage("This interaction is not a single inline send(...) board exit."); return; }
    const described = boardReferenceDescriptor("board", exitNow.destination);
    if (!described.ok) { setMessage(described.message); return; }
    if (described.extension !== ".brd") { setMessage(`An exit destination must be a board (.brd). “${exitNow.destination}” is not a board.`); return; }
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
    if (stuck) { setMessage(FIX_BEFORE_PICKING); return; }
    await settleTyped();
    const parsed = parseBoardExit(doc.getSnapshot().programs[selectedIndex]?.program ?? "");
    if (!parsed.ok) { setMessage("This interaction is not a single inline send(...) board exit."); return; }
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
    setArrival({ index: captured.index, from: captured.source, text: rewritten.text, target: outcome.target, x: outcome.x, y: outcome.y, layer: outcome.layer });
    setMessage(`Arrival picked: ${arrivalPointText(outcome.target, outcome.x, outcome.y, outcome.layer)}. It is not in this interaction until you apply it.`);
  };
  const referenceCommandState = (row: BoardReferenceRow, role: BoardReferenceRole, field: BoardReferenceObjectField, set: (value: string) => void) => {
    const described = boardReferenceDescriptor(role, referenceValue(field));
    const kind = assetKindOf(role);
    const editable = !props.disabled;
    const closed = "Board not editable";
    const choose: true | string = !editable ? closed
      : locked ? "Unlock group first"
      : kind === null ? "Use board settings"
        : navigation?.pickAsset === undefined ? "Type reference instead" : true;
    const create: true | string = !editable ? closed
      : kind === null ? "Cannot create here"
        : stuck ? "Fix text first"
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
      <label class="tkr-board-object-field">{labels.input}<input aria-label={labels.input} data-draft-field={field} type="text" value={value} disabled={disabled}
        onInput={(event) => set(event.currentTarget.value)} /></label>
      <span class="tkr-board-reference-actions">
        {kind === null ? null : <CommandButton command={`board.object.choose${commandSuffix(field)}`} aria-label={labels.choose}>{labels.choose}</CommandButton>}
        {kind !== null && navigation?.referenceCreation !== undefined && canCreateReference(navigation.referenceCreation, kind)
          ? <CommandButton command={`board.object.create${commandSuffix(field)}`} aria-label={labels.create}>{labels.create}</CommandButton> : null}
        <CommandButton command={`board.object.open${commandSuffix(field)}`} aria-label={labels.open}>{labels.open}</CommandButton>
      </span>
    </div>;
  };
  const conditional = (record: BoardProgram | BoardSprite) => <fieldset><legend>Conditional activation</legend>{field("Run if variable", "initialVar", record.initialVar, (v) => stage("initialVar", v as never))}{field("Run if value", "initialValue", record.initialValue, (v) => stage("initialValue", v as never))}{field("Then set variable", "finalVar", record.finalVar, (v) => stage("finalVar", v as never))}{field("Then set value", "finalValue", record.finalValue, (v) => stage("finalValue", v as never))}{check("Conditional", record.activate !== 0, (on) => stage("activate", on ? 1 : 0))}{mode === "programs" && <CommandButton command="board.object.runOnce">Run once</CommandButton>}</fieldset>;
  const arrivalActive = arrival !== null && draft !== null && mode === "programs" && arrival.index === selectedIndex && (draft as BoardProgram).program === arrival.from;
  const exitParsed = mode === "programs" && draft !== null ? parseBoardExit((draft as BoardProgram).program) : null;
  const exitDestination = exitParsed?.ok === true && exitNow !== null ? boardReferenceDescriptor("board", exitNow.destination) : null;
  const exitBoard = exitDestination?.ok === true && exitDestination.extension === ".brd" ? exitDestination : null;
  /** Fields that hold wrong text but are not drawn now, so the text can still be seen and discarded. */
  const hiddenProblems = (Object.keys(problems) as (keyof ObjectDrafts)[]).filter((key) =>
    (key === "tile" && positionUnits !== "tiles") || (key === "exit" && (exitParsed?.ok !== true || navigation?.describeBoard === undefined)));
  const render = () => {
    if (draft === null) return null;
    if (mode === "vectors") {
      const v = draft as BoardVector;
      return <>{field("Handle", "handle", v.handle, (x) => stage("handle", x))}<label>Type<select aria-label="Type" value={v.type} disabled={disabled} onChange={(e) => {
        // A wrong stairs layer means something else to every other type, so it does not go along.
        if (problems.attributes !== undefined) fields.discard(["attributes"]);
        choose("type", Number(e.currentTarget.value));
      }}><option value="0">None</option><option value="1">Solid</option><option value="2">Under</option><option value="8">Stairs</option><option value="16">Waypoint</option>{v.type === 4 && <option value="4" disabled>Deprecated unidirectional (loaded)</option>}</select></label>{check("Closed", v.closed !== 0, (on) => stage("closed", on ? (v.closed || -1) : 0))}{field("Layer", "layer", v.layer, (x) => stage("layer", typedNumber(x)), true)}{v.type === 2 && <fieldset><legend>Under options</legend>{([1, 2, 4] as const).map((bit, i) => check(["Include background", "All lower layers", "Frame intersection trigger"][i]!, flag(v.attributes, bit), (on) => stage("attributes", withFlag(v.attributes, bit, on))))}</fieldset>}{v.type === 8 && field("Stairs target layer", "attributes", v.attributes, (x) => stage("attributes", typedNumber(x)), true)}{pointTable(v.points)}</>;
    }
    if (mode === "programs") {
      const p = draft as BoardProgram;
      const inline = !/\.prg$/i.test(p.program);
      const parsed = inline ? parseBoardExit(p.program) : null;
      const exitReady = parsed?.ok === true && navigation?.describeBoard !== undefined;
      return <>
        <section class="tkr-board-inspector-section" data-inspector-section="when">
          <h3 class="tkr-reference-heading">When</h3>
          <label>Trigger<select aria-label="Trigger" value={p.activationType & 1} disabled={disabled} onChange={(e) => { stage("activationType", (p.activationType & ~1) | Number(e.currentTarget.value) as never); }}><option value="0">Step on</option><option value="1">Key press</option></select></label>
          {check("Repeat while inside", flag(p.activationType, 2), (on) => stage("activationType", withFlag(p.activationType, 2, on) as never))}
          {check("Stop movement", flag(p.activationType, 4), (on) => stage("activationType", withFlag(p.activationType, 4, on) as never))}
          {field("Repeat distance (pixels)", "repeatDistance", p.repeatDistance, (x) => stage("repeatDistance", typedNumber(x) as never), true)}
        </section>
        <section class="tkr-board-inspector-section" data-inspector-section="then">
          <h3 class="tkr-reference-heading">Then</h3>
          {inline
            ? <details><summary>Inline RPGCode source</summary><label class="tkr-board-object-field">Inline RPGCode<textarea aria-label="Inline RPGCode" value={p.program} data-draft-field="program" disabled={disabled} onInput={(event) => { stage("program", event.currentTarget.value as never); }} /></label></details>
            : <><h3 class="tkr-reference-heading">Shared definition</h3>{referenceRow("program", p.program, (x) => stage("program", x as never), { input: "Program file", choose: "Choose program", create: "New program", open: "Open program" })}</>}
          {inline && parsed?.ok === true && exitNow !== null && exitReady
            ? <fieldset class="tkr-board-exit" data-board-exit="recognised">
                <legend>Board exit</legend>
                <p class="tkr-board-placement-note">This interaction sends the player to another board. Changing a field rewrites only that argument; every other character stays as written.</p>
                <label class="tkr-board-object-field">Destination board<input aria-label="Exit destination" type="text" value={exitNow.destination} data-draft-field="exit" aria-describedby={describedBy("exit")} disabled={disabled} onInput={(event) => stage("exit", { ...exitNow, destination: event.currentTarget.value })} /></label>
                <label class="tkr-board-object-field">Arrival X<input aria-label="Exit X" type="number" value={exitNow.x} aria-invalid={!wholeNumber(exitNow.x) ? true : undefined} data-draft-field="exit" aria-describedby={describedBy("exit")} disabled={disabled} onInput={(event) => stage("exit", { ...exitNow, x: event.currentTarget.value })} /></label>
                <label class="tkr-board-object-field">Arrival Y<input aria-label="Exit Y" type="number" value={exitNow.y} aria-invalid={!wholeNumber(exitNow.y) ? true : undefined} data-draft-field="exit" aria-describedby={describedBy("exit")} disabled={disabled} onInput={(event) => stage("exit", { ...exitNow, y: event.currentTarget.value })} /></label>
                <label class="tkr-board-object-field">Arrival layer<input aria-label="Exit layer" type="number" min={1} placeholder="1 (default)" value={exitNow.layer} aria-invalid={exitNow.layer.trim() !== "" && !wholeNumber(exitNow.layer) ? true : undefined} data-draft-field="exit" aria-describedby={describedBy("exit")} disabled={disabled} onInput={(event) => stage("exit", { ...exitNow, layer: event.currentTarget.value })} /></label>
                {problem("exit")}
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
          {field("Layer", "layer", p.layer, (x) => stage("layer", typedNumber(x) as never), true)}
          {pointTable(p.points)}
        </section>
      </>;
    }
    if (mode === "sprites") {
      const s = draft as BoardSprite;
      const layout = coordLayout(snapshot.coordType);
      const at = pixelToTile(layout, snapshot.sizeX, s.x, s.y);
      const tile = fields.drafts.tile ?? { column: at.x, row: at.y };
      const positionInputs = positionUnits === "tiles"
        ? <>{field("X tile", "tile", tile.column, (x) => stage("tile", { ...tile, column: typedNumber(x) }), true, false)}{field("Y tile", "tile", tile.row, (y) => stage("tile", { ...tile, row: typedNumber(y) }), true)}</>
        : <>{field("X pixel (bottom-centre)", "x", s.x, (x) => stage("x", typedNumber(x)), true)}{field("Y pixel (bottom-centre)", "y", s.y, (x) => stage("y", typedNumber(x)), true)}</>;
      return <>
        <section class="tkr-board-inspector-section" data-inspector-section="definition">
          <h3 class="tkr-reference-heading">Shared definition</h3>
          {referenceRow("itemFile", s.itemFile, (x) => stage("itemFile", x), { input: "Item definition", choose: "Choose item", create: "New item", open: "Open item" })}
        </section>
        <section class="tkr-board-inspector-section" data-inspector-section="when">
          <h3 class="tkr-reference-heading">When</h3>
          <label>Trigger<select aria-label="Trigger" value={s.activationType & 1} disabled={disabled} onChange={(e) => { stage("activationType", (s.activationType & ~1) | Number(e.currentTarget.value)); }}><option value="0">Step on</option><option value="1">Key press</option></select></label>
          {check("Repeat while inside", flag(s.activationType, 2), (on) => stage("activationType", withFlag(s.activationType, 2, on)))}
        </section>
        <section class="tkr-board-inspector-section" data-inspector-section="then">
          <h3 class="tkr-reference-heading">Then</h3>
          <fieldset><legend>Placement overrides</legend>
            {referenceRow("activationPrg", s.activationPrg, (x) => stage("activationPrg", x), { input: "Activation program override", choose: "Choose activation program", create: "New activation program", open: "Open activation program" })}
            {referenceRow("multitaskPrg", s.multitaskPrg, (x) => stage("multitaskPrg", x), { input: "Multitask program override", choose: "Choose parallel program", create: "New parallel program", open: "Open parallel program" })}
          </fieldset>
        </section>
        <section class="tkr-board-inspector-section" data-inspector-section="only-if">
          <h3 class="tkr-reference-heading">Only if</h3>
          {field("Show when board loads if variable", "loadingVar", s.loadingVar, (x) => stage("loadingVar", x))}
          {field("Show when board loads if value", "loadingValue", s.loadingValue, (x) => stage("loadingValue", x))}
          {conditional(s)}
        </section>
        <section class="tkr-board-inspector-section" data-inspector-section="placement">
          <h3 class="tkr-reference-heading">Placement on this board</h3>
          <p class="tkr-board-placement-note">Activation and multitask programs, position and conditions are stored on this placement. The item definition is shared.</p>
          <label>Position units<select aria-label="Position units" value={positionUnits} disabled={props.disabled} onChange={(event) => setPositionUnits(event.currentTarget.value as "pixels" | "tiles")}><option value="pixels">Pixels</option><option value="tiles">Tiles</option></select></label>
          {positionInputs}
          {field("Layer", "layer", s.layer, (x) => stage("layer", typedNumber(x)), true)}
        </section>
      </>;
    }
    const image = draft as BoardImage;
    return <><h3 class="tkr-reference-heading">Board image</h3>{referenceRow("file", image.file, (x) => stage("file", x as never), { input: "Image file", choose: "Choose image", create: "New image", open: "Open image" })}{image.file !== "" && !/\.tbm$/i.test(image.file) ? <p>Only tile-bitmap (.tbm) images can be opened here. Other picture formats can be replaced with Choose image.</p> : null}<h3 class="tkr-reference-heading">Placement on this board</h3>{field("Left (pixels)", "left", image.left, (x) => stage("left", typedNumber(x as never)), true)}{field("Top (pixels)", "top", image.top, (x) => stage("top", typedNumber(x as never)), true)}{field("Layer", "layer", image.layer, (x) => stage("layer", typedNumber(x as never)), true)}<fieldset><legend>Transparent RGB</legend>{(["r", "g", "b"] as const).map((channel) => <label class="tkr-board-object-field" key={channel}>{channel.toUpperCase()}<NumberInput label={channel.toUpperCase()} field="transparent" value={image.transparent[channel]} disabled={disabled} invalid={problems.transparent !== undefined && !(Number.isInteger(image.transparent[channel]) && image.transparent[channel] >= 0 && image.transparent[channel] <= 255)} describedBy={describedBy("transparent")} onText={(text) => stage("transparent", { ...image.transparent, [channel]: typedNumber(text) })} /></label>)}{problem("transparent")}<CommandButton command="board.object.pickTransparentColour">Pick colour from canvas</CommandButton></fieldset></>;
  };
  const editable = !disabled;
  const notEditable = locked && !props.disabled ? "Unlock group first" : "Board not editable";
  const canRemove = editable && !stuck && selectedIndex !== null && source !== undefined;
  const commands = useEditorCommands(BOARD_INSPECTOR_OBJECT_COMMANDS, {
    editable: !props.disabled,
    hasDraft: stuck,
    canReturn: props.disabled ? "Board not editable" : !holding || owner.current === null ? "No unapplied text"
      : ownerMatches ? "Object already selected" : arrays(snapshot, owner.current.kind)[owner.current.index] !== undefined || "Object no longer exists",
    locked,
    canRemove,
    canMoveUp: canRemove && selectedIndex! > 0,
    canMoveDown: canRemove && selectedIndex! < records.length - 1,
    references: {
      program: referenceCommandState("program", "program", "program", (value) => stage("program", value as never)),
      item: referenceCommandState("item", "item", "itemFile", (value) => stage("itemFile", value)),
      activationProgram: referenceCommandState("activationProgram", "program", "activationPrg", (value) => stage("activationPrg", value)),
      multitaskProgram: referenceCommandState("multitaskProgram", "program", "multitaskPrg", (value) => stage("multitaskPrg", value)),
      image: referenceCommandState("image", "image", "file", (value) => stage("file", value as never)),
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
          : stuck ? FIX_BEFORE_PICKING
            : navigation?.pickArrival === undefined || navigation?.describeBoard === undefined
              ? "This host cannot open the destination board to pick an arrival." : true,
        run: () => { void pickArrival(); },
      },
      applyArrival: {
        enabled: !arrivalActive ? "No arrival picked" : !editable ? notEditable : stuck ? "Fix text first" : true,
        run: () => { if (arrival !== null) choose("program", arrival.text); },
      },
      cancelArrival: {
        enabled: arrivalActive || "No arrival picked",
        run: () => { setArrival(null); setMessage(null); },
      },
    },
    runOnceReason: mode !== "programs" || draft === null || !("initialVar" in draft) ? "Select program first" : editable ? true : notEditable,
    pickColourReason: draft === null || !("transparent" in draft) ? "Select image first" : editable ? true : notEditable,
    discard: () => discard(allDrafts()),
    runOnce: () => {
      const id = globalThis.crypto.randomUUID().replaceAll("-", "");
      fields.choose();
      stage("initialVar", id);
      stage("initialValue", "");
      stage("finalVar", id);
      stage("finalValue", "_guid");
      stage("activate", 1);
    },
    pickTransparentColour: () => onPickTransparent((colour) => {
      if (currentSelection.current.mode === mode && currentSelection.current.index === selectedIndex) choose("transparent", colour);
      else setMessage("The selection changed before the colour was picked. Nothing was changed.");
    }),
    create: () => { void onCreate(); },
    returnToDraft: () => { if (owner.current !== null) onReturnToDraft({ kind: owner.current.kind, index: owner.current.index }); },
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
      void onDelete();
    },
  });
  return (
    <CommandScope commands={commands} as="section" class="tkr-board-objects" aria-label={`${labels[mode]} inspector`}>
      <header data-inspector-section="name">
        <h2>{selectedIndex !== null && source !== undefined ? boardObjectLabel(mode, selectedIndex, source) : "No selection"}</h2>
      </header>
      {ownerMatches || owner.current === null ? null : <p role="status">{labels[owner.current.kind]} slot {owner.current.index} has text that is not on the board yet.{" "}
        <CommandButton command="board.object.returnToDraft">Return to it</CommandButton>{" "}
        <CommandButton command="board.object.discard">Discard unapplied text</CommandButton></p>}
      {selectedIndex !== null && source ? <>
        {locked ? <p role="status">Edits locked in this view. Unlock this group in the scene outline to change the object.</p> : null}
        <div ref={form} class="tkr-board-object-form" {...fields.events}>{render()}</div>
      </> : null}
      {hiddenProblems.map((key) => <div key={key}>{problem(key)}</div>)}
      {fields.refusal === null ? null : <p class="tkr-board-object-problem">
        <span key={fields.refusal.key} role="status">The change was not made: {fields.refusal.message}</span>{" "}
        {ownerMatches ? <DiscardText disabled={props.disabled} discard={() => discard(fields.refusal?.fields ?? [])} /> : null}
      </p>}
      {message === null ? null : <p role="status">{message}</p>}
      <CommandButton command="board.object.add">Add {labels[mode].toLowerCase()}</CommandButton>
      <details>
        <summary>Object storage</summary>
        <label>Stored slot
          <select aria-label="Stored slot" value={selectedIndex ?? ""} disabled={props.disabled || stuck}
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
