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
  createEditTracker,
  pixelToCell,
  referencePath,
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
import { useEffect, useId, useLayoutEffect, useMemo, useRef, useState } from "preact/hooks";
import type { BoardViewDocument } from "./mount.ts";
import { useDocumentSnapshot } from "./use-document.ts";
import type { AuditionPanel } from "./board-audition.ts";
import { CommandButton, CommandProvider, CommandScope, useEditorCommands } from "./command-scope.tsx";
import { HelpTip } from "./help-tip.tsx";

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

export interface BoardPropertiesViewProps {
  readonly doc: BoardViewDocument;
  readonly disabled: boolean;
  readonly onEdited: (event: DocumentEdited) => void;
  readonly navigation?: BoardPropertiesNavigation;
  readonly onChooseStart: () => void;
  readonly onSetStart: (column: number, row: number, layer: number) => Promise<boolean>;
  readonly pendingEdits: PendingEdits;
  /** The board's background-music audition; without it the properties panel offers no audition. */
  readonly audition?: AuditionPanel;
  readonly isLive?: () => boolean;
  readonly open?: boolean;
  readonly onOpen?: (open: boolean) => void;
  /** The appearance draft to preview on the board canvas, or `null` when the stored values should show. */
  readonly onPreview?: (appearance: BoardSettingsAppearance | null) => void;
}

/** Why this board cannot be made the game's first one now, or `true`. */
export function setInitialReason(state: { readonly disabled: boolean; readonly saving: boolean; readonly hasGame: boolean; readonly open: boolean }): true | string {
  return !state.hasGame ? "No editable game" : state.disabled ? "Board not editable" : state.saving ? "Save in progress" : state.open || "Open settings first";
}

export function BoardPropertiesView({ doc, disabled, onEdited, navigation, onChooseStart, onSetStart, pendingEdits, audition, isLive, open, onOpen, onPreview }: BoardPropertiesViewProps) {
  const submitted = useRef(createEditTracker());
  useEffect(() => pendingEdits.register(submitted.current), [pendingEdits]);
  const snapshot = doc.getSnapshot();
  const visitSnapshot = useDocumentSnapshot(navigation?.visits ?? EMPTY_VISITS);
  const properties = snapshot.properties;
  const canReturn = navigation?.returnFromVisit === undefined
    ? "This host does not offer linked returns here"
    : visitSnapshot.canReturn ? true : "No linked visit";
  const gate = boardSettingsEditable(snapshot.minor);
  const gated = gate !== true;
  const initialCell = pixelToCell(snapshot, properties.start.x, properties.start.y);
  const initialColumn = String(initialCell === null ? 1 : initialCell.x + 1);
  const initialRow = String(initialCell === null ? 1 : initialCell.y + 1);
  const [links, setLinks] = useState<BoardDocumentSnapshot["links"]>(snapshot.links);
  /** The board link or thread the Open command acts on; set by focus or pointer-down before its button runs. */
  const openTarget = useRef<{ readonly role: "board" | "thread"; readonly get: () => string } | null>(null);
  const linksRef = useRef(links);
  linksRef.current = links;
  const [settings, setSettings] = useState<BoardDocumentSnapshot["properties"]>(properties);
  const [threads, setThreads] = useState(snapshot.threads.join("\n"));
  const [constants, setConstants] = useState(snapshot.constants.join("\n"));
  const [layerTitles, setLayerTitles] = useState(snapshot.layerTitles.join("\n"));
  const [column, setColumn] = useState(initialColumn);
  const [row, setRow] = useState(initialRow);
  const [layer, setLayer] = useState(String(Math.max(1, properties.start.layer)));
  const [message, setMessage] = useState<string | null>(null);
  const [problems, setProblems] = useState<readonly BoardSettingsProblem[]>([]);
  const [saving, setSaving] = useState(false);
  const [confirmInitial, setConfirmInitial] = useState(false);
  const [dirtyDraft, setDirtyDraft] = useState(false);
  const baseline = useRef(snapshot.revision);
  const initialDialog = useRef<HTMLDialogElement>(null);
  const initialTitle = useId();
  // Sync a clean draft in the same commit as the board update. A passive reset can still be queued when the next
  // input marks the draft dirty, and would overwrite that input using the previous render's clean state.
  useLayoutEffect(() => {
    if (dirtyDraft) {
      setSettings((current) => ({ ...current, start: snapshot.properties.start }));
      return;
    }
    baseline.current = snapshot.revision;
    setLinks(snapshot.links);
    setSettings(snapshot.properties);
    setThreads(snapshot.threads.join("\n"));
    setConstants(snapshot.constants.join("\n"));
    setLayerTitles(snapshot.layerTitles.join("\n"));
    setColumn(initialColumn);
    setRow(initialRow);
    setLayer(String(Math.max(1, snapshot.properties.start.layer)));
  }, [snapshot, dirtyDraft, initialColumn, initialRow]);
  useEffect(() => {
    const dialog = initialDialog.current;
    if (dialog === null) return;
    if (confirmInitial && !dialog.open) dialog.showModal();
    else if (!confirmInitial && dialog.open) dialog.close();
  }, [confirmInitial]);
  // The appearance draft previews on the canvas through the board compositor; every other setting waits for Apply.
  const appearance = useMemo(
    () => boardSettingsAppearance(settings),
    [settings.backgroundImage, settings.backgroundDrawType, settings.backgroundColour, settings.backgroundMusic, settings.ambient],
  );
  useEffect(() => {
    onPreview?.(dirtyDraft ? appearance : null);
  }, [appearance, dirtyDraft, onPreview]);
  useEffect(() => () => { onPreview?.(null); }, [onPreview]);
  const setProperty = <K extends keyof BoardDocumentSnapshot["properties"]>(key: K, value: BoardDocumentSnapshot["properties"][K]): void => {
    setDirtyDraft(true);
    setSettings((current) => ({ ...current, [key]: value }));
  };
  const submit = async (fields: SetBoardFieldsCommand["fields"]): Promise<boolean> => {
    if (isLive?.() === false) { setMessage("This board view was closed. Nothing was changed."); return false; }
    const finish = submitted.current.begin();
    setSaving(true);
    setMessage(null);
    try {
      const result = await doc.apply({ type: "set-board-fields", fields }, { expectedRevision: baseline.current });
      if (!result.ok) {
        setMessage(result.rejection.message);
        return false;
      }
      const edit = doc.getSnapshot().edits.find((entry) => entry.editId === result.editId);
      onEdited({ document: doc.identity.key, editId: result.editId, label: edit?.label ?? "Edit board properties" });
      return true;
    } catch (error) {
      setMessage(error instanceof Error ? error.message : String(error));
      return false;
    } finally {
      finish();
      setSaving(false);
    }
  };
  const input = (label: string, value: string | number, change: (value: string) => void, numeric = false, markDirtyDraft = true): preact.JSX.Element => (
    <label class="tkr-board-property">{label}{numeric
      ? <input aria-label={label} type="number" value={String(value)} disabled={disabled || saving} onInput={(event) => { if (markDirtyDraft) setDirtyDraft(true); change(event.currentTarget.value === "" ? String(Number.NaN) : event.currentTarget.value); }} />
      : <input aria-label={label} type="text" value={String(value)} disabled={disabled || saving} onInput={(event) => { if (markDirtyDraft) setDirtyDraft(true); change(event.currentTarget.value); }} />}</label>
  );
  const colour = (label: string, value: BoardDocumentSnapshot["properties"]["ambient"], apply: (next: BoardDocumentSnapshot["properties"]["ambient"]) => void, invalid = false): preact.JSX.Element => (
    <fieldset class="tkr-board-color"><legend>{label}</legend>{(["r", "g", "b"] as const).map((channel) => (
      <label key={channel}>{channel === "r" ? "Red" : channel === "g" ? "Green" : "Blue"}<input aria-label={`${label} ${channel === "r" ? "Red" : channel === "g" ? "Green" : "Blue"}`} type="number" min={-255} max={255} value={value[channel]} aria-invalid={invalid ? true : undefined} disabled={disabled || saving} onInput={(event) => {
        const next = event.currentTarget.valueAsNumber;
        if (Number.isInteger(next)) apply({ ...value, [channel]: next });
      }} /></label>
    ))}</fieldset>
  );
  const text = (label: string, value: string, update: (next: string) => void): preact.JSX.Element => input(label, value, update);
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
    const focus = (): void => { openTarget.current = { role: "board", get: () => linksRef.current[direction] }; };
    return <div class="tkr-board-link" key={direction}>
      {text(label, links[direction], (value) => { setDirtyDraft(true); setLinks((current) => ({ ...current, [direction]: value })); })}
      <CommandButton command="board.settings.openReference" aria-label={`Open ${label}`} onPointerDown={focus} onFocus={focus}>Open</CommandButton>
    </div>;
  };
  const list = (label: string, value: string, update: (value: string) => void): preact.JSX.Element => (
    <label>{label}<textarea aria-label={label} value={value} disabled={disabled || saving} onInput={(event) => { setDirtyDraft(true); update(event.currentTarget.value); }} /></label>
  );
  const picture = settings.backgroundImage.trim();
  const pictureKind = boardPictureKind(picture);
  const problemFor = (field: BoardSettingsProblem["field"]): BoardSettingsProblem | null =>
    problems.find((problem) => problem.field === field) ?? null;
  const chooseBackground = async (): Promise<void> => {
    if (navigation?.pickAsset === undefined) { setMessage("This host has no picture picker; type the reference instead."); return; }
    try {
      const picked = await navigation.pickAsset({ kind: "bitmaps", extensions: BOARD_PICTURE_EXTENSIONS, field: "background image" });
      if (picked.chosen) setProperty("backgroundImage", picked.reference);
    } catch (error) { setMessage(error instanceof Error ? error.message : String(error)); }
  };
  const createBackground = async (): Promise<void> => {
    const creation = navigation?.referenceCreation;
    if (creation === undefined || !canCreateReference(creation, "bitmaps")) { setMessage("This host cannot create a new bitmap."); return; }
    try {
      const outcome = await creation.create({ kind: "bitmaps", extensions: BOARD_PICTURE_EXTENSIONS, field: "background image" });
      if (!outcome.created) { if (outcome.message !== undefined) setMessage(outcome.message); return; }
      setProperty("backgroundImage", outcome.reference);
    } catch (error) { setMessage(error instanceof Error ? error.message : String(error)); }
  };
  const openBackground = async (): Promise<void> => {
    if (pictureKind === "empty") { setMessage("This board has no background image."); return; }
    if (pictureKind !== "picture") { setMessage("Only an image (.png, .bmp, .gif, .jpg, .jpeg or .tbm) can be opened as a background image."); return; }
    if (navigation?.open === undefined) { setMessage("This host cannot open referenced files."); return; }
    try { setMessage(await navigation.open(referencePath(navigation.layout ?? { projectFolder: "" }, "bitmaps", picture))); }
    catch (error) { setMessage(error instanceof Error ? error.message : String(error)); }
  };
  const applyAll = (): void => {
    const lines = (value: string): string[] => value === "" ? [] : value.split(/\r?\n/);
    void (async () => {
      const reference = settings.backgroundImage.trim();
      const exists = navigation?.imageExists;
      const present = exists !== undefined && boardPictureKind(reference) === "picture" ? await exists(reference) : undefined;
      const next = validateBoardSettings(
        { ...settings, backgroundImage: reference, start: doc.getSnapshot().properties.start },
        { minor: snapshot.minor, ...(present === undefined ? {} : { imageExists: () => present === true }) },
      );
      setProblems(next);
      if (next.length > 0) { setMessage(next[0]!.message); return; }
      if ([settings.start.x, settings.start.y, settings.start.layer].some((value) => !Number.isFinite(value))) {
        setMessage("The player start must contain a finite number.");
        return;
      }
      const applied = await submit({
        links,
        properties: { ...settings, backgroundImage: reference, start: doc.getSnapshot().properties.start },
        threads: threads === snapshot.threads.join("\n") ? snapshot.threads : lines(threads),
        constants: constants === snapshot.constants.join("\n") ? snapshot.constants : lines(constants),
        layerTitles: layerTitles === snapshot.layerTitles.join("\n") ? snapshot.layerTitles : lines(layerTitles),
      });
      if (applied) setDirtyDraft(false);
    })();
  };
  const applyStart = async (): Promise<void> => {
    const x = Number(column);
    const y = Number(row);
    const l = Number(layer);
    if (!Number.isInteger(x) || !Number.isInteger(y) || !Number.isInteger(l) || x < 1 || y < 1 || l < 1 || l > snapshot.layers || !cellOnBoard(snapshot, x - 1, y - 1)) {
      setMessage("Start column, row and layer must name a cell and layer on this board.");
      return;
    }
    if (await onSetStart(x, y, l)) {
      setColumn(String(x));
      setRow(String(y));
      setLayer(String(l));
    }
  };
  const commands = useEditorCommands(BOARD_SETTINGS_COMMANDS, {
    editable: !disabled && !saving && open !== false && !gated,
    canDiscard: dirtyDraft && !saving,
    canReturn,
    canSetInitial: setInitialReason({ disabled, saving, hasGame: navigation?.setInitialBoard !== undefined, open: open !== false }),
    confirming: confirmInitial,
    openReferenceEnabled: navigation?.open === undefined ? "This host cannot open referenced files." : true,
    backgroundPicker: navigation?.pickAsset === undefined ? "This host has no picture picker; type the reference instead."
      : disabled || saving || open === false || gated ? "Board not editable" : true,
    backgroundCreator: disabled || saving || open === false || gated ? "Board not editable"
      : navigation?.referenceCreation === undefined || !canCreateReference(navigation.referenceCreation, "bitmaps")
        ? "This host cannot create a new bitmap." : true,
    backgroundOpen: navigation?.open === undefined ? "This host cannot open referenced files."
      : pictureKind === "empty" ? "This board has no background image."
        : pictureKind !== "picture" ? "Only an image can be opened as a background image." : true,
    openReference: () => { void openReference(); },
    chooseBackground: () => { void chooseBackground(); },
    createBackground: () => { void createBackground(); },
    openBackground: () => { void openBackground(); },
    apply: applyAll,
    discard: () => { setMessage(null); setDirtyDraft(false); },
    pickStart: onChooseStart,
    applyStart: () => { void applyStart(); },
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
    <details class="tkr-board-properties" open={open} onToggle={(event) => { if (open !== undefined && event.currentTarget.open !== open) onOpen?.(event.currentTarget.open); }}>
      <summary>Board settings</summary>
      {gated ? <p class="tkr-board-settings-gate" role="status">{gate}</p> : null}
      <fieldset disabled={gated}><legend>Board</legend>
        <p role="status">{snapshot.sizeX} × {snapshot.sizeY} tiles · {snapshot.grid.width} × {snapshot.grid.height} stored cells · {snapshot.layers} {snapshot.layers === 1 ? "layer" : "layers"}{snapshot.coordType & 2 ? " · isometric (rotated)" : snapshot.coordType & 1 ? " · isometric (stacked)" : " · top-down"}{snapshot.coordType & 4 ? " · pixel coordinates" : ""}</p>
        <div class="tkr-help-line"><p class="tkr-board-help">Board size fixed</p><HelpTip label="Board size"><p class="tkr-board-help">Size and coordinate layout are read-only here. This editor has no board-resize operation: create a new board at the wanted size, or use the reviewed coordinate or legacy upgrade. Resizing and conversions are never silent.</p></HelpTip></div>
        {list("Layer titles", layerTitles, setLayerTitles)}
      </fieldset>
      <fieldset disabled={disabled || saving || gated}><legend>Appearance</legend>
        <div class="tkr-board-reference" data-reference-role="image">
          <label class="tkr-board-property">Background image
            <input aria-label="Background image" type="text" value={settings.backgroundImage}
              aria-invalid={problemFor("backgroundImage") === null ? undefined : true}
              onInput={(event) => setProperty("backgroundImage", event.currentTarget.value)} />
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
          {problemFor("backgroundImage") === null ? null : <p role="alert">{problemFor("backgroundImage")!.message}</p>}
        </div>
        <label class="tkr-board-property">Background image type
          <select aria-label="Background image type" value={String(settings.backgroundDrawType)}
            disabled={pictureKind === "empty"}
            aria-invalid={problemFor("backgroundDrawType") === null ? undefined : true}
            onChange={(event) => setProperty("backgroundDrawType", Number(event.currentTarget.value))}>
            <option value="0">0 · Normal</option>
            <option value="1">1 · Parallax</option>
            <option value="2">2 · Stretch</option>
          </select>
        </label>
        {problemFor("backgroundDrawType") === null ? null : <p role="alert">{problemFor("backgroundDrawType")!.message}</p>}
        <div class="tkr-help-line"><p class="tkr-board-help">Starts top-left</p><HelpTip label="Background image"><p class="tkr-board-help">The image is drawn from the board's top-left (0, 0), and its own size sets its extent. It keeps no position, layer or transparent colour of its own.</p></HelpTip></div>
        {colour("Background colour", settings.backgroundColour, (value) => setProperty("backgroundColour", value), problemFor("backgroundColour") !== null)}
        {problemFor("backgroundColour") === null ? null : <p role="alert">{problemFor("backgroundColour")!.message}</p>}
        {text("Background music", settings.backgroundMusic, (value) => setProperty("backgroundMusic", value))}
        {colour("Ambient RGB", settings.ambient, (value) => setProperty("ambient", value), problemFor("ambient") !== null)}
        {problemFor("ambient") === null ? null : <p role="alert">{problemFor("ambient")!.message}</p>}
        <div class="tkr-help-line"><p class="tkr-board-help">Tints every tile</p><HelpTip label="Ambient colour"><p class="tkr-board-help">Ambient adds the same three values to every tile's colour, each from −255 to 255. It is not a light and not painted shading; lights and shading stay in their own section and preview through this same canvas.</p></HelpTip></div>
      </fieldset>
      {audition === undefined ? <p>Audio audition is unavailable in this host.</p> : <BackgroundMusicAudition audition={audition} reference={settings.backgroundMusic.trim()} />}
      <fieldset disabled={disabled || saving || gated}><legend>Start and connections</legend>
        <p role="status">{initialCell === null ? "Player start marker is outside this board." : `Player start marker: column ${initialCell.x + 1}, row ${initialCell.y + 1}, layer ${properties.start.layer}`}</p>
        {input("Start column", column, setColumn, true, false)}
        {input("Start row", row, setRow, true, false)}
        {input("Start layer", layer, setLayer, true, false)}
        <CommandButton command="board.settings.pickStart">Set player start</CommandButton>
        <CommandButton command="board.settings.applyStart">Apply player start</CommandButton>
        {link("north", "North link")}{link("south", "South link")}{link("east", "East link")}{link("west", "West link")}
        {navigation?.setInitialBoard && <CommandButton command="board.settings.setInitial">Set as initial board</CommandButton>}
        {canReturn === true ? <CommandButton command="board.settings.return">Return to board</CommandButton> : null}
      </fieldset>
      <fieldset disabled={disabled || saving || gated}><legend>Programs and data</legend>
        <div class="tkr-help-line"><p class="tkr-board-help">Runs every entry</p><HelpTip label="Board programs"><p class="tkr-board-help">The entry program runs every time the board is entered. Background threads start when the board becomes active. They are separate stored fields.</p></HelpTip></div>
        {text("Enter program", settings.enterPrg, (value) => setProperty("enterPrg", value))}
        {list("Board threads", threads, setThreads)}
        {threads.split(/\r?\n/).map((thread, index) => thread.trim().length === 0 ? null : (
          <CommandButton key={index} command="board.settings.openReference" aria-label={`Open thread ${index + 1}`}
            onPointerDown={() => { openTarget.current = { role: "thread", get: () => thread }; }}
            onFocus={() => { openTarget.current = { role: "thread", get: () => thread }; }}>Open thread {index + 1}</CommandButton>
        ))}
        {list("Board constants", constants, setConstants)}
      </fieldset>
      <fieldset disabled={disabled || saving || gated}><legend>Encounters and rules</legend>
        {text("Battle background", settings.battleBackground, (value) => setProperty("battleBackground", value))}
        {input("Battle skill", settings.battleSkill, (value) => setProperty("battleSkill", Number(value)), true)}
        {problemFor("battleSkill") === null ? null : <p role="alert">{problemFor("battleSkill")!.message}</p>}
        <label><input aria-label="Random battles enabled" type="checkbox" checked={settings.allowBattles !== 0} onChange={(event) => setProperty("allowBattles", event.currentTarget.checked ? 1 : 0)} />Random battles enabled</label>
        <label><input aria-label="Disable saving" type="checkbox" checked={settings.disableSaving !== 0} onChange={(event) => setProperty("disableSaving", event.currentTarget.checked ? 1 : 0)} />Disable saving</label>
      </fieldset>
      <CommandButton command="board.settings.apply">Apply</CommandButton>
      {dirtyDraft ? <CommandButton command="board.settings.discard">Discard properties draft</CommandButton> : null}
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
