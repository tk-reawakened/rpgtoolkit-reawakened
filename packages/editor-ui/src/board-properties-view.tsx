import {
  BOARD_PICTURE_EXTENSIONS,
  BOARD_SETTINGS_COMMANDS,
  boardPictureKind,
  boardReferenceDescriptor,
  boardReferenceName,
  boardSettingsAppearance,
  boardSettingsEditable,
  canCreateReference,
  cellOnBoard,
  pixelToCell,
  referencePath,
  sameStoredValue,
  tileBasePoint,
  validateBoardSettings,
  type AssetContent,
  type AssetKind,
  type BoardSettingsAppearance,
  type BoardSettingsProblem,
  type PickOutcome,
  type ProjectLayout,
  type ReferenceCreation,
  type Visits,
} from "@tk-reawakened/editor-model";
import type { BoardDocumentSnapshot, PendingEdits, SetBoardFieldsCommand } from "@tk-reawakened/editor-model";
import type { DocumentEdited } from "@tk-reawakened/platform-services";
import { useEffect, useId, useMemo, useRef, useState } from "preact/hooks";
import type { BoardViewDocument } from "./mount.ts";
import { useDocumentSnapshot } from "./use-document.ts";
import type { AuditionPanel } from "./board-audition.ts";
import { CommandButton, CommandProvider, CommandScope, useEditorCommands } from "./command-scope.tsx";
import { DiscardText, useFieldDrafts } from "./field-drafts.tsx";
import { HelpTip } from "./help-tip.tsx";
import { NumberInput, typedNumber } from "./number-input.tsx";

const EMPTY_VISIT_SNAPSHOT = { stack: [], canReturn: false } as const;
const EMPTY_VISITS: Pick<Visits, "getSnapshot" | "subscribe"> = {
  getSnapshot: () => EMPTY_VISIT_SNAPSHOT,
  subscribe: () => () => {},
};

export interface BoardPropertiesNavigation {
  readonly layout?: ProjectLayout;
  readonly visits?: Pick<Visits, "getSnapshot" | "subscribe">;
  open?(path: string): Promise<string | null>;
  returnFromVisit?(): Promise<string | null>;
  setInitialBoard?(path: string): Promise<string | null>;
  readonly initialBoardPath?: string;
  /** The shared asset picker; without it a reference is typed and the picker commands say so. */
  pickAsset?(request: { readonly kind: AssetKind; readonly extensions: readonly string[]; readonly content?: AssetContent; readonly field: string }): Promise<PickOutcome>;
  /** The host's permitted reference creation; New appears only for a kind it says it can make. */
  readonly referenceCreation?: ReferenceCreation;
  /** Whether the project holds a background image; omitted when the host cannot list `Bitmap/`. */
  imageExists?(reference: string): Promise<boolean>;
  /** A notice for the board's own shelf when the inspector cannot show it. */
  reportNotice?(message: string): void;
}

type Properties = BoardDocumentSnapshot["properties"];
type Links = BoardDocumentSnapshot["links"];
/** The start marker as its boxes show it: one-based cell and layer. */
interface StartText { readonly column: string; readonly row: string; readonly layer: string }
/** What the fields can hold: stored properties and links by name, lists as their lines, and the start as typed. */
interface SettingsDrafts extends Omit<Properties, "start">, Links {
  readonly threads: string;
  readonly constants: string;
  readonly layerTitles: string;
  readonly start: StartText;
}
/** What a creator has typed. Of a start or a colour it holds only the boxes typed in, so the others follow the board. */
type HeldSettings = Partial<Omit<SettingsDrafts, "start" | ColourKey> & { readonly start: Partial<StartText> } & Readonly<Record<ColourKey, Partial<Properties["ambient"]>>>>;
type ColourKey = "ambient" | "backgroundColour";
const LINKS = ["north", "south", "east", "west"] as const satisfies readonly (keyof Links)[];
const LISTS = ["threads", "constants", "layerTitles"] as const;
const lines = (text: string): string[] => text === "" ? [] : text.split(/\r?\n/);
function startText(board: BoardDocumentSnapshot): StartText {
  const { start } = board.properties;
  const cell = pixelToCell(board, start.x, start.y);
  // A start that is off the board has no column or row to show.
  return { column: cell === null ? "" : String(cell.x + 1), row: cell === null ? "" : String(cell.y + 1), layer: String(start.layer) };
}
function storedSettings(board: BoardDocumentSnapshot): SettingsDrafts {
  return { ...board.properties, ...board.links, threads: board.threads.join("\n"), constants: board.constants.join("\n"), layerTitles: board.layerTitles.join("\n"), start: startText(board) };
}
/** The drafts that differ from the board. */
function changedSettings(drafts: HeldSettings, board: BoardDocumentSnapshot): HeldSettings {
  const stored = storedSettings(board);
  const shown = shownSettings(drafts, board);
  return Object.fromEntries(Object.entries(drafts).filter(([key]) => !sameStoredValue(shown[key as keyof SettingsDrafts], stored[key as keyof SettingsDrafts]))) as HeldSettings;
}
/** The settings as their fields show them. */
function shownSettings(drafts: HeldSettings, board: BoardDocumentSnapshot): SettingsDrafts {
  const stored = storedSettings(board);
  return { ...stored, ...drafts, start: { ...stored.start, ...drafts.start },
    ambient: { ...stored.ambient, ...drafts.ambient }, backgroundColour: { ...stored.backgroundColour, ...drafts.backgroundColour } };
}
/** The start the typed boxes name, or null when it is no cell and layer of this board. A box nobody typed in keeps what is stored. */
function startPoint(typed: Partial<StartText>, board: BoardDocumentSnapshot): Properties["start"] | null {
  const stored = board.properties.start;
  const layer = typed.layer === undefined ? stored.layer : typedNumber(typed.layer);
  if (typed.layer !== undefined && (!Number.isInteger(layer) || layer < 1 || layer > board.layers)) return null;
  if (typed.column === undefined && typed.row === undefined) return { ...stored, layer };
  const text = { ...startText(board), ...typed };
  const [column, row] = [typedNumber(text.column), typedNumber(text.row)];
  if (!Number.isInteger(column) || !Number.isInteger(row) || !cellOnBoard(board, column - 1, row - 1)) return null;
  const point = tileBasePoint(board, { x: column - 1, y: row - 1 });
  return { x: point.x, y: point.y, layer };
}
const BOARD_APPEARANCE = ["backgroundImage", "backgroundDrawType", "backgroundColour", "backgroundMusic", "ambient"] as const;
const channelFits = (key: ColourKey, value: number): boolean => Number.isInteger(value) && value <= 255 && value >= (key === "ambient" ? -255 : 0);
/** Why the board cannot store a changed field, by field. A stored value nobody changed is left alone, however unusual. */
function settingProblems(changed: HeldSettings, board: BoardDocumentSnapshot): Partial<Record<keyof SettingsDrafts, string>> {
  const problems: Partial<Record<keyof SettingsDrafts, string>> = {};
  const { start } = changed;
  for (const problem of validateBoardSettings({ ...shownSettings(changed, board), start: board.properties.start }, { minor: board.minor })) {
    if (problem.field !== "minor" && problem.field in changed) problems[problem.field] ??= problem.message;
  }
  if (start !== undefined && startPoint(start, board) === null) problems.start = "Start column, row and layer must name a cell and layer on this board.";
  return problems;
}

export interface BoardPropertiesViewProps {
  readonly doc: BoardViewDocument;
  readonly disabled: boolean;
  /** The view has not caught up with the board's last change yet. Fields stay usable; what they hold goes in after. */
  readonly waiting?: boolean;
  readonly onEdited: (event: DocumentEdited) => void;
  readonly navigation?: BoardPropertiesNavigation;
  readonly onChooseStart: () => void;
  readonly pendingEdits: PendingEdits;
  /** The board's background-music audition; without it the properties panel offers no audition. */
  readonly audition?: AuditionPanel;
  readonly isLive?: () => boolean;
  readonly open?: boolean;
  readonly onOpen?: (open: boolean) => void;
  /** The appearance being typed, to preview on the board canvas, or `null` when the stored values should show. */
  readonly onPreview?: (appearance: BoardSettingsAppearance | null) => void;
}

/** Why this board cannot be made the game's first one now, or `true`. */
export function setInitialReason(state: { readonly disabled: boolean; readonly hasGame: boolean; readonly open: boolean }): true | string {
  return !state.hasGame ? "No editable game" : state.disabled ? "Board not editable" : state.open || "Open settings first";
}

export function BoardPropertiesView({ doc, disabled, waiting = false, onEdited, navigation, onChooseStart, pendingEdits, audition, isLive, open, onOpen, onPreview }: BoardPropertiesViewProps) {
  const snapshot = doc.getSnapshot();
  const visitSnapshot = useDocumentSnapshot(navigation?.visits ?? EMPTY_VISITS);
  const properties = snapshot.properties;
  const canReturn = navigation?.returnFromVisit === undefined
    ? "This host does not offer linked returns here"
    : visitSnapshot.canReturn ? true : "No linked visit";
  const gate = boardSettingsEditable(snapshot.minor);
  const gated = gate !== true;
  const initialCell = pixelToCell(snapshot, properties.start.x, properties.start.y);
  /** The board link or thread the Open command acts on; set by focus or pointer-down before its button runs. */
  const openTarget = useRef<{ readonly role: "board" | "thread"; readonly get: () => string } | null>(null);
  const settingsRef = useRef<SettingsDrafts | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  const [confirmInitial, setConfirmInitial] = useState(false);
  const form = useRef<HTMLDetailsElement>(null);
  const initialDialog = useRef<HTMLDialogElement>(null);
  const initialTitle = useId();
  const ids = useId();
  const fields = useFieldDrafts<Required<HeldSettings>>({
    pendingEdits,
    readOnly: disabled || waiting || gated,
    changed: (drafts) => changedSettings(drafts, doc.getSnapshot()),
    storable: (changed) => {
      const problems = settingProblems(changed, doc.getSnapshot());
      return Object.fromEntries(Object.entries(changed).filter(([key]) => !(key in problems))) as HeldSettings;
    },
    send: (values) => send(values),
    refusals: {
      explicit: "a board setting holds a value the board cannot store; correct it or discard it",
      guard: "a board setting holds a value that is not on the board yet; correct it or discard it",
      "package-preflight": "a board setting has an error. Fix it or discard it before packaging",
    },
    reverted: () => setMessage(null),
  });
  const { stage } = fields;
  /** Hold a value that was chosen, not typed, so it goes in at once. */
  const choose = <Key extends keyof HeldSettings>(key: Key, value: Required<HeldSettings>[Key]): void => { fields.choose(); stage(key, value); };
  const changed = changedSettings(fields.drafts, snapshot);
  const problems = settingProblems(changed, snapshot);
  const settings = shownSettings(fields.drafts, snapshot);
  settingsRef.current = settings;
  useEffect(() => {
    const dialog = initialDialog.current;
    if (dialog === null) return;
    if (confirmInitial && !dialog.open) dialog.showModal();
    else if (!confirmInitial && dialog.open) dialog.close();
  }, [confirmInitial]);
  // What the appearance fields hold shows on the canvas at once, through the board compositor, before it is an edit.
  const previewing = BOARD_APPEARANCE.some((key) => key in changed && !(key in problems));
  const shown = shownSettings(Object.fromEntries(Object.entries(changed).filter(([key]) => !(key in problems))) as HeldSettings, snapshot);
  const appearance = useMemo(() => boardSettingsAppearance({ ...shown, start: snapshot.properties.start }),
    [shown.backgroundImage, shown.backgroundDrawType, JSON.stringify(shown.backgroundColour), shown.backgroundMusic, JSON.stringify(shown.ambient)]);
  useEffect(() => {
    onPreview?.(previewing ? appearance : null);
  }, [appearance, previewing, onPreview]);
  useEffect(() => () => { onPreview?.(null); }, [onPreview]);
  const send = async (values: HeldSettings): Promise<string | null> => {
    const reference = values.backgroundImage?.trim();
    if (reference !== undefined && boardPictureKind(reference) === "picture" && navigation?.imageExists !== undefined) {
      const present = await navigation.imageExists(reference);
      const { properties, minor } = doc.getSnapshot();
      const missing = validateBoardSettings({ ...properties, backgroundImage: reference }, { minor, imageExists: () => present }).find((found) => found.code === "missing-image");
      if (missing !== undefined) return missing.message;
    }
    if (isLive?.() === false) return "This board view was closed. Nothing was changed.";
    const latest = doc.getSnapshot();
    const whole = shownSettings(values, latest);
    const pick = (keys: readonly string[]) => Object.fromEntries(Object.entries(whole).filter(([key]) => key in values && keys.includes(key)));
    const links = pick(LINKS);
    const { start: typedStart, ...others } = values;
    const properties: Partial<Properties> = { ...pick(Object.keys(others).filter((key) => key in latest.properties)), ...(reference === undefined ? {} : { backgroundImage: reference }) };
    const start = typedStart === undefined ? null : startPoint(typedStart, latest);
    if (typedStart !== undefined && start === null) return "Start column, row and layer must name a cell and layer on this board.";
    const change: SetBoardFieldsCommand["fields"] = {
      ...(Object.keys(links).length === 0 ? {} : { links: { ...latest.links, ...links } }),
      ...(Object.keys(properties).length === 0 && start === null ? {} : { properties: { ...latest.properties, ...properties, ...(start === null ? {} : { start }) } }),
      ...Object.fromEntries(LISTS.flatMap((key) => values[key] === undefined ? [] : [[key, lines(values[key])]])),
    };
    const result = await doc.apply({ type: "set-board-fields", fields: change }, { expectedRevision: latest.revision });
    if (!result.ok) return result.rejection.message;
    setMessage(null);
    const edit = doc.getSnapshot().edits.find((entry) => entry.editId === result.editId);
    onEdited({ document: doc.identity.key, editId: result.editId, label: edit?.label ?? "Edit board properties" });
    return null;
  };
  /** Put fields back to the board's values. The button goes with the text, so the keyboard returns to where it was typed. */
  const discard = (keys: readonly (keyof SettingsDrafts)[], keep: HeldSettings = {}): void => {
    const boxes = [...form.current?.querySelectorAll<HTMLElement>("[data-draft-field]") ?? []].filter((box) => keys.includes(box.dataset["draftField"] as keyof SettingsDrafts));
    const box = boxes.find((candidate) => candidate.getAttribute("aria-invalid") === "true") ?? boxes[0];
    setMessage(null);
    fields.discard(keys, () => box?.focus(), keep);
  };
  /** Put back only what is wrong: a colour's other channels go in. */
  const discardWrong = (key: keyof SettingsDrafts): void => {
    if (key !== "ambient" && key !== "backgroundColour") { discard([key]); return; }
    discard([key], { [key]: Object.fromEntries(Object.entries(fields.drafts[key] ?? {}).filter(([, value]) => channelFits(key, value))) });
  };
  const stuck = [...new Set([...Object.keys(problems) as (keyof SettingsDrafts)[], ...fields.refusal?.fields ?? []])];
  const refused = (key: keyof SettingsDrafts): boolean => key in problems || fields.refusal?.fields.includes(key) === true;
  const problemId = (key: keyof SettingsDrafts): string => `${ids}-${key}-problem`;
  const describedBy = (key: keyof SettingsDrafts): string | undefined => problems[key] === undefined ? undefined : problemId(key);
  const problem = (key: keyof SettingsDrafts): preact.JSX.Element | null => problems[key] === undefined ? null : <p class="tkr-board-object-problem">
    <span id={problemId(key)} role="alert">{problems[key]}</span>{" "}
    <DiscardText disabled={disabled} describedBy={problemId(key)} discard={() => discardWrong(key)} />
  </p>;
  const colour = (label: string, key: "ambient" | "backgroundColour"): preact.JSX.Element => (
    <><fieldset class="tkr-board-color"><legend>{label}</legend>{(["r", "g", "b"] as const).map((channel) => {
      const name = channel === "r" ? "Red" : channel === "g" ? "Green" : "Blue";
      const value = settings[key][channel];
      const wrong = problems[key] !== undefined && !channelFits(key, value);
      return <label key={channel}>{name}<NumberInput label={`${label} ${name}`} field={key} value={value} disabled={disabled} invalid={wrong}
        describedBy={describedBy(key)} onText={(text) => stage(key, { ...fields.drafts[key], [channel]: typedNumber(text) })} /></label>;
    })}</fieldset>{problem(key)}</>
  );
  const text = (label: string, key: "backgroundMusic" | "enterPrg" | "battleBackground" | keyof Links): preact.JSX.Element => (
    <label class="tkr-board-property">{label}<input aria-label={label} data-draft-field={key} type="text" value={settings[key]} disabled={disabled}
      onInput={(event) => stage(key, event.currentTarget.value)} /></label>
  );
  const start = (label: string, part: keyof StartText): preact.JSX.Element => (
    <label class="tkr-board-property">{label}<NumberInput label={label} field="start" value={settings.start[part]} disabled={disabled}
      invalid={problems.start !== undefined} describedBy={describedBy("start")} onText={(typed) => stage("start", { ...fields.drafts.start, [part]: typed })} /></label>
  );
  const openReference = async (): Promise<void> => {
    const target = openTarget.current;
    if (target === null) { setMessage("Focus a board link or thread program first."); return; }
    const described = boardReferenceDescriptor(target.role, target.get());
    if (!described.ok) { setMessage(described.message); return; }
    if (navigation?.open === undefined) { setMessage("This host cannot open referenced files."); return; }
    try { setMessage(await navigation.open(described.path)); }
    catch (error) { setMessage(error instanceof Error ? error.message : String(error)); }
  };
  const link = (direction: keyof BoardDocumentSnapshot["links"], label: string): preact.JSX.Element => {
    const focus = (): void => { openTarget.current = { role: "board", get: () => settingsRef.current?.[direction] ?? "" }; };
    return <div class="tkr-board-link" key={direction}>
      {text(label, direction)}
      <CommandButton command="board.settings.openReference" aria-label={`Open ${label}`} onPointerDown={focus} onFocus={focus}>Open</CommandButton>
    </div>;
  };
  const list = (label: string, key: typeof LISTS[number]): preact.JSX.Element => (
    <label>{label}<textarea aria-label={label} data-draft-field={key} value={settings[key]} disabled={disabled} onInput={(event) => stage(key, event.currentTarget.value)} /></label>
  );
  const picture = settings.backgroundImage.trim();
  const pictureKind = boardPictureKind(picture);
  const chooseBackground = async (): Promise<void> => {
    if (navigation?.pickAsset === undefined) { setMessage("This host has no picture picker; type the reference instead."); return; }
    try {
      const picked = await navigation.pickAsset({ kind: "bitmaps", extensions: BOARD_PICTURE_EXTENSIONS, field: "background image" });
      if (picked.chosen) choose("backgroundImage", picked.reference);
    } catch (error) { setMessage(error instanceof Error ? error.message : String(error)); }
  };
  const createBackground = async (): Promise<void> => {
    const creation = navigation?.referenceCreation;
    if (creation === undefined || !canCreateReference(creation, "bitmaps")) { setMessage("This host cannot create a new bitmap."); return; }
    try {
      const outcome = await creation.create({ kind: "bitmaps", extensions: BOARD_PICTURE_EXTENSIONS, field: "background image" });
      if (!outcome.created) { if (outcome.message !== undefined) setMessage(outcome.message); return; }
      choose("backgroundImage", outcome.reference);
    } catch (error) { setMessage(error instanceof Error ? error.message : String(error)); }
  };
  const openBackground = async (): Promise<void> => {
    if (pictureKind === "empty") { setMessage("This board has no background image."); return; }
    if (pictureKind !== "picture") { setMessage("Only an image (.png, .bmp, .gif, .jpg, .jpeg or .tbm) can be opened as a background image."); return; }
    if (navigation?.open === undefined) { setMessage("This host cannot open referenced files."); return; }
    try { setMessage(await navigation.open(referencePath(navigation.layout ?? { projectFolder: "" }, "bitmaps", picture))); }
    catch (error) { setMessage(error instanceof Error ? error.message : String(error)); }
  };
  const commands = useEditorCommands(BOARD_SETTINGS_COMMANDS, {
    editable: !disabled && open !== false && !gated,
    canDiscard: stuck.length > 0 && !disabled,
    canReturn,
    canSetInitial: setInitialReason({ disabled, hasGame: navigation?.setInitialBoard !== undefined, open: open !== false }),
    confirming: confirmInitial,
    openReferenceEnabled: navigation?.open === undefined ? "This host cannot open referenced files." : true,
    backgroundPicker: navigation?.pickAsset === undefined ? "This host has no picture picker; type the reference instead."
      : disabled || open === false || gated ? "Board not editable" : true,
    backgroundCreator: disabled || open === false || gated ? "Board not editable"
      : navigation?.referenceCreation === undefined || !canCreateReference(navigation.referenceCreation, "bitmaps")
        ? "This host cannot create a new bitmap." : true,
    backgroundOpen: navigation?.open === undefined ? "This host cannot open referenced files."
      : pictureKind === "empty" ? "This board has no background image."
        : pictureKind !== "picture" ? "Only an image can be opened as a background image." : true,
    openReference: () => { void openReference(); },
    chooseBackground: () => { void chooseBackground(); },
    createBackground: () => { void createBackground(); },
    openBackground: () => { void openBackground(); },
    discard: () => discard(stuck),
    pickStart: onChooseStart,
    returnToOrigin: () => {
      if (navigation?.visits?.getSnapshot().canReturn === true) void navigation.returnFromVisit?.().then(setMessage);
    },
    confirmInitial: () => setConfirmInitial(true),
    cancelInitial: () => setConfirmInitial(false),
    setInitial: () => {
      setConfirmInitial(false);
      if (isLive?.() === false) { setMessage("This board view was closed. Nothing was changed."); return; }
      void navigation?.setInitialBoard?.(doc.identity.path).then(setMessage);
    },
  });
  return (
    <CommandScope commands={commands}>
    <details ref={form} class="tkr-board-properties" {...fields.events} open={open} onToggle={(event) => { if (open !== undefined && event.currentTarget.open !== open) onOpen?.(event.currentTarget.open); }}>
      <summary>Board settings</summary>
      {gated ? <p class="tkr-board-settings-gate" role="status">{gate}</p> : null}
      <fieldset disabled={gated}><legend>Board</legend>
        <p role="status">{snapshot.sizeX} × {snapshot.sizeY} tiles · {snapshot.grid.width} × {snapshot.grid.height} stored cells · {snapshot.layers} {snapshot.layers === 1 ? "layer" : "layers"}{snapshot.coordType & 2 ? " · isometric (rotated)" : snapshot.coordType & 1 ? " · isometric (stacked)" : " · top-down"}{snapshot.coordType & 4 ? " · pixel coordinates" : ""}</p>
        <div class="tkr-help-line"><p class="tkr-board-help">Board size fixed</p><HelpTip label="Board size"><p class="tkr-board-help">Size and coordinate layout are read-only here. This editor has no board-resize operation: create a new board at the wanted size, or use the reviewed coordinate or legacy upgrade. Resizing and conversions are never silent.</p></HelpTip></div>
        {list("Layer titles", "layerTitles")}
      </fieldset>
      <fieldset disabled={disabled || gated}><legend>Appearance</legend>
        <div class="tkr-board-reference" data-reference-role="image">
          <label class="tkr-board-property">Background image
            <input aria-label="Background image" type="text" value={settings.backgroundImage}
              data-draft-field="backgroundImage" aria-invalid={refused("backgroundImage") ? true : undefined} aria-describedby={describedBy("backgroundImage")}
              onInput={(event) => stage("backgroundImage", event.currentTarget.value)} />
          </label>
          <span class="tkr-board-reference-actions">
            <CommandButton command="board.settings.chooseBackground">Choose image</CommandButton>
            {navigation?.referenceCreation !== undefined && canCreateReference(navigation.referenceCreation, "bitmaps")
              ? <CommandButton command="board.settings.createBackground">New image</CommandButton> : null}
            <CommandButton command="board.settings.openBackground">Open image</CommandButton>
          </span>
          <p class="tkr-reference-kind" data-reference-kind="picture">{pictureKind === "empty"
            ? "No background image"
            : pictureKind === "picture" ? `Image · ${boardReferenceName(picture)}` : "Not an image"}</p>
          {problem("backgroundImage")}
        </div>
        <label class="tkr-board-property">Background image type
          <select aria-label="Background image type" value={String(settings.backgroundDrawType)}
            disabled={pictureKind === "empty"}
            data-draft-field="backgroundDrawType" aria-invalid={refused("backgroundDrawType") ? true : undefined}
            onChange={(event) => stage("backgroundDrawType", Number(event.currentTarget.value))}>
            <option value="0">0 · Normal</option>
            <option value="1">1 · Parallax</option>
            <option value="2">2 · Stretch</option>
          </select>
        </label>
        {problem("backgroundDrawType")}
        <div class="tkr-help-line"><p class="tkr-board-help">Starts top-left</p><HelpTip label="Background image"><p class="tkr-board-help">The image is drawn from the board's top-left (0, 0), and its own size sets its extent. It keeps no position, layer or transparent colour of its own.</p></HelpTip></div>
        {colour("Background colour", "backgroundColour")}
        {text("Background music", "backgroundMusic")}
        {colour("Ambient RGB", "ambient")}
        <div class="tkr-help-line"><p class="tkr-board-help">Tints every tile</p><HelpTip label="Ambient colour"><p class="tkr-board-help">Ambient adds the same three values to every tile's colour, each from −255 to 255. It is not a light and not painted shading; lights and shading stay in their own section and preview through this same canvas.</p></HelpTip></div>
      </fieldset>
      {audition === undefined ? <p>Audio audition is unavailable in this host.</p> : <BackgroundMusicAudition audition={audition} reference={settings.backgroundMusic.trim()} />}
      <fieldset disabled={disabled || gated}><legend>Start and connections</legend>
        <p role="status">{initialCell === null ? "Player start marker is outside this board." : `Player start marker: column ${initialCell.x + 1}, row ${initialCell.y + 1}, layer ${properties.start.layer}`}</p>
        {start("Start column", "column")}
        {start("Start row", "row")}
        {start("Start layer", "layer")}
        {problem("start")}
        <CommandButton command="board.settings.pickStart">Set player start</CommandButton>
        {link("north", "North link")}{link("south", "South link")}{link("east", "East link")}{link("west", "West link")}
        {navigation?.setInitialBoard && <CommandButton command="board.settings.setInitial">Set as initial board</CommandButton>}
        {canReturn === true ? <CommandButton command="board.settings.return">Return to board</CommandButton> : null}
      </fieldset>
      <fieldset disabled={disabled || gated}><legend>Programs and data</legend>
        <div class="tkr-help-line"><p class="tkr-board-help">Runs every entry</p><HelpTip label="Board programs"><p class="tkr-board-help">The entry program runs every time the board is entered. Background threads start when the board becomes active. They are separate stored fields.</p></HelpTip></div>
        {text("Enter program", "enterPrg")}
        {list("Board threads", "threads")}
        {settings.threads.split(/\r?\n/).map((thread, index) => thread.trim().length === 0 ? null : (
          <CommandButton key={index} command="board.settings.openReference" aria-label={`Open thread ${index + 1}`}
            onPointerDown={() => { openTarget.current = { role: "thread", get: () => thread }; }}
            onFocus={() => { openTarget.current = { role: "thread", get: () => thread }; }}>Open thread {index + 1}</CommandButton>
        ))}
        {list("Board constants", "constants")}
      </fieldset>
      <fieldset disabled={disabled || gated}><legend>Encounters and rules</legend>
        {text("Battle background", "battleBackground")}
        <label class="tkr-board-property">Battle skill<NumberInput label="Battle skill" field="battleSkill" value={settings.battleSkill} disabled={disabled}
          invalid={problems.battleSkill !== undefined} describedBy={describedBy("battleSkill")} onText={(typed) => stage("battleSkill", typedNumber(typed))} /></label>
        {problem("battleSkill")}
        <label><input aria-label="Random battles enabled" type="checkbox" checked={settings.allowBattles !== 0} onChange={(event) => stage("allowBattles", event.currentTarget.checked ? 1 : 0)} />Random battles enabled</label>
        <label><input aria-label="Disable saving" type="checkbox" checked={settings.disableSaving !== 0} onChange={(event) => stage("disableSaving", event.currentTarget.checked ? 1 : 0)} />Disable saving</label>
      </fieldset>
      {fields.refusal === null ? null : <p class="tkr-board-object-problem">
        <span key={fields.refusal.key} role="alert">The change was not made: {fields.refusal.message}</span>{" "}
        <DiscardText disabled={disabled} discard={() => discard(fields.refusal?.fields ?? [])} />
      </p>}
      {confirmInitial && (
        <dialog ref={initialDialog} aria-labelledby={initialTitle} onClose={() => setConfirmInitial(false)}
          onCancel={(event) => { event.preventDefault(); commands.execute("board.settings.cancelInitial"); }}>
          <h2 id={initialTitle}>Set initial board</h2>
          <p>Change the owning game file's initial board to {doc.identity.path}? This edits the game file separately from this board.</p>
          <CommandButton command="board.settings.confirmInitial">Set initial board</CommandButton>
          <CommandButton command="board.settings.cancelInitial">Cancel</CommandButton>
        </dialog>
      )}
      {message && <p role="alert">{message}</p>}
    </details>
    </CommandScope>
  );
}

/**
 * Plays the background music file the way the board's music would sound, so a designer can hear it. Playback never
 * changes the board or the file, so it stays available while the properties are saving.
 */
function BackgroundMusicAudition({ audition, reference }: { readonly audition: AuditionPanel; readonly reference: string }) {
  const state = useDocumentSnapshot(audition.controls);
  useEffect(() => {
    audition.controls.setReference(reference);
  }, [audition.controls, reference]);
  return (
    <CommandProvider commands={audition.commands}>
      <div class="tkr-board-audition" role="group" aria-label="Background music audition">
        <CommandButton command="board.audition.play">Play background music</CommandButton>
        <CommandButton command="board.audition.stop">Stop</CommandButton>
        <label><input type="checkbox" checked={state.loop} onChange={() => audition.commands.execute("board.audition.loop")} />Loop playback</label>
        {state.note === null ? null : <p role="alert">{state.note}</p>}
      </div>
    </CommandProvider>
  );
}
