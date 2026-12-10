import { BOARD_SETTINGS_COMMANDS, boardReferenceDescriptor, cellOnBoard, createEditTracker, pixelToCell, type ProjectLayout } from "@tk-reawakened/editor-model";
import type { BoardDocumentSnapshot, PendingEdits, SetBoardFieldsCommand } from "@tk-reawakened/editor-model";
import type { DocumentEdited } from "@tk-reawakened/platform-services";
import { useEffect, useId, useLayoutEffect, useRef, useState } from "preact/hooks";
import type { BoardViewDocument } from "./mount.ts";
import { useDocumentSnapshot } from "./use-document.ts";
import type { AuditionPanel } from "./board-audition.ts";
import { CommandButton, CommandScope, useEditorCommands } from "./command-scope.tsx";

export interface BoardPropertiesNavigation {
  readonly layout?: ProjectLayout;
  open?(path: string): Promise<string | null>;
  returnFromVisit?(): Promise<string | null>;
  setInitialBoard?(path: string): Promise<string | null>;
  readonly initialBoardPath?: string;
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
}

export function BoardPropertiesView({ doc, disabled, onEdited, navigation, onChooseStart, onSetStart, pendingEdits, audition, isLive, open, onOpen }: BoardPropertiesViewProps) {
  const submitted = useRef(createEditTracker());
  useEffect(() => pendingEdits.register(submitted.current), [pendingEdits]);
  const snapshot = doc.getSnapshot();
  const properties = snapshot.properties;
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
  const colour = (label: string, value: BoardDocumentSnapshot["properties"]["ambient"], apply: (next: BoardDocumentSnapshot["properties"]["ambient"]) => void): preact.JSX.Element => (
    <fieldset class="tkr-board-color"><legend>{label}</legend>{(["r", "g", "b"] as const).map((channel) => (
      <label key={channel}>{channel === "r" ? "Red" : channel === "g" ? "Green" : "Blue"}<input aria-label={`${label} ${channel === "r" ? "Red" : channel === "g" ? "Green" : "Blue"}`} type="number" min={-255} max={255} value={value[channel]} disabled={disabled || saving} onInput={(event) => {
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
  const applyAll = (): void => {
    const lines = (value: string): string[] => value === "" ? [] : value.split(/\r?\n/);
    const fields = {
      links,
      properties: { ...settings, start: doc.getSnapshot().properties.start },
      threads: threads === snapshot.threads.join("\n") ? snapshot.threads : lines(threads),
      constants: constants === snapshot.constants.join("\n") ? snapshot.constants : lines(constants),
      layerTitles: layerTitles === snapshot.layerTitles.join("\n") ? snapshot.layerTitles : lines(layerTitles),
    };
    if ([settings.battleSkill, settings.backgroundDrawType, properties.start.x, properties.start.y, properties.start.layer, settings.ambient.r, settings.ambient.g, settings.ambient.b, settings.backgroundColour.r, settings.backgroundColour.g, settings.backgroundColour.b].some((value) => !Number.isFinite(value))) {
      setMessage("Every numeric property must contain a finite number.");
      return;
    }
    void submit(fields).then((applied) => {
      if (applied) setDirtyDraft(false);
    });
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
    editable: !disabled && !saving && open !== false,
    canDiscard: dirtyDraft && !saving,
    canReturn: navigation?.returnFromVisit !== undefined,
    canSetInitial: !disabled && !saving && navigation?.setInitialBoard !== undefined && open !== false,
    confirming: confirmInitial,
    openReferenceEnabled: navigation?.open === undefined ? "This host cannot open referenced files." : true,
    openReference: () => { void openReference(); },
    apply: applyAll,
    discard: () => { setMessage(null); setDirtyDraft(false); },
    pickStart: onChooseStart,
    applyStart: () => { void applyStart(); },
    returnToOrigin: () => { void navigation?.returnFromVisit?.().then(setMessage); },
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
      <fieldset disabled={disabled || saving}><legend>General</legend>
        {text("Background image", settings.backgroundImage, (value) => setProperty("backgroundImage", value))}
        {input("Background image mode", settings.backgroundDrawType, (value) => setProperty("backgroundDrawType", Number(value)), true)}
        {colour("Background colour", settings.backgroundColour, (value) => setProperty("backgroundColour", value))}
        {text("Background music", settings.backgroundMusic, (value) => setProperty("backgroundMusic", value))}
        {text("Enter program", settings.enterPrg, (value) => setProperty("enterPrg", value))}
        {text("Battle background", settings.battleBackground, (value) => setProperty("battleBackground", value))}
        {input("Battle skill", settings.battleSkill, (value) => setProperty("battleSkill", Number(value)), true)}
        <label><input aria-label="Random battles enabled" type="checkbox" checked={settings.allowBattles !== 0} onChange={(event) => setProperty("allowBattles", event.currentTarget.checked ? 1 : 0)} />Random battles enabled</label>
        <label><input aria-label="Disable saving" type="checkbox" checked={settings.disableSaving !== 0} onChange={(event) => setProperty("disableSaving", event.currentTarget.checked ? 1 : 0)} />Disable saving</label>
        {colour("Ambient RGB", settings.ambient, (value) => setProperty("ambient", value))}
      </fieldset>
      {audition === undefined ? <p>Audio audition is unavailable in this host.</p> : <BackgroundMusicAudition audition={audition} reference={settings.backgroundMusic.trim()} />}
      <fieldset disabled={disabled || saving}><legend>Player start</legend>
        <p role="status">{initialCell === null ? "Player start marker is outside this board." : `Player start marker: column ${initialCell.x + 1}, row ${initialCell.y + 1}, layer ${properties.start.layer}`}</p>
        {input("Start column", column, setColumn, true, false)}
        {input("Start row", row, setRow, true, false)}
        {input("Start layer", layer, setLayer, true, false)}
        <CommandButton command="board.settings.pickStart">Set player start</CommandButton>
        <CommandButton command="board.settings.applyStart">Apply player start</CommandButton>
      </fieldset>
      <fieldset><legend>Board links</legend>
        {link("north", "North link")}{link("south", "South link")}{link("east", "East link")}{link("west", "West link")}
        <CommandButton command="board.settings.return">Return to board</CommandButton>
      </fieldset>
      <fieldset><legend>Background threads</legend>
        {list("Board threads", threads, setThreads)}
        {threads.split(/\r?\n/).map((thread, index) => thread.trim().length === 0 ? null : (
          <CommandButton key={index} command="board.settings.openReference" aria-label={`Open thread ${index + 1}`}
            onPointerDown={() => { openTarget.current = { role: "thread", get: () => thread }; }}
            onFocus={() => { openTarget.current = { role: "thread", get: () => thread }; }}>Open thread {index + 1}</CommandButton>
        ))}
      </fieldset>
      <fieldset disabled={disabled || saving}><legend>Board constants</legend>{list("Board constants", constants, setConstants)}</fieldset>
      <fieldset disabled={disabled || saving}><legend>Layer titles</legend>{list("Layer titles", layerTitles, setLayerTitles)}</fieldset>
      <CommandButton command="board.settings.apply">Apply</CommandButton>
      {dirtyDraft ? <CommandButton command="board.settings.discard">Discard properties draft</CommandButton> : null}
      {navigation?.setInitialBoard && <CommandButton command="board.settings.setInitial">Set as initial board</CommandButton>}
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
    <div class="tkr-board-audition" role="group" aria-label="Background music audition" data-editor-commands="exclude">
      <button type="button" onClick={() => audition.commands.execute("board.audition.play")}>Play background music</button>
      <button type="button" onClick={() => audition.commands.execute("board.audition.stop")}>Stop</button>
      <label><input type="checkbox" checked={state.loop} onChange={() => audition.commands.execute("board.audition.loop")} />Loop playback</label>
      {state.note === null ? null : <p role="alert">{state.note}</p>}
    </div>
  );
}
