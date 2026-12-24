import { defineCommands, listGame, type GameGroup, type LaunchSetup, type Launcher, type ProjectLayout } from "@tk-reawakened/editor-model";
import type { BoardStart, FileSystemService, Launch, LaunchKind, RunHandle, RunSnapshot, RunStatus } from "@tk-reawakened/platform-services";
import { Fragment, type ComponentChildren } from "preact";
import { useEffect, useMemo, useRef, useState } from "preact/hooks";
import { releaseFocusIntentWhenStarted, watchRunFocusIntent, type RunFocusIntent } from "./run-focus-intent.ts";
import { CommandButton, CommandScope, useEditorCommands } from "./command-scope.tsx";

/** What saving a setup needs from the host: the project's files, and why they cannot be written, if they cannot (ADR 0022 D8.7). */
export interface RunSetupStore {
  readonly fs: Pick<FileSystemService, "read" | "write">;
  /** `null` when setups can be saved; otherwise the sentence that says why not. */
  readonly readOnly: string | null;
}

/** What the form did, for the control that opened it. */
export type RunSetupOutcome =
  | { readonly kind: "launched"; readonly handle: RunHandle; readonly setup: string | null }
  | { readonly kind: "saved"; readonly setup: string }
  | { readonly kind: "deleted"; readonly setup: string }
  | { readonly kind: "cancelled" };

export interface RunViewProps {
  /** Starts runs through the host's `run` service, saving first (ADR 0022 D8.2). */
  readonly launcher: Launcher;
  readonly fs: Pick<FileSystemService, "list">;
  readonly layout: ProjectLayout;
  /** The main file of the game open in the editor; a setup that names none runs it (D8.7). */
  readonly main?: string;
  /** The path of the document in front, offered first as the board or program to test. */
  readonly active?: string | null;
  /** Changes when the project's files may have, so the lists are read again. */
  readonly version?: unknown;
  /** Where setups are saved; without it the form only runs once and has no name or save buttons. */
  readonly store?: RunSetupStore;
  /** The saved setup the form starts from, or `null`/absent for a new one. */
  readonly initial?: LaunchSetup | null;
  /** The persistent control that opened the form, used to decide whether a launched game still owns focus. */
  readonly focusOwner?: unknown;
  /** Saves (and deletes) the setup; the control that owns the setups list gives this, so it can read the file again. */
  readonly onSave?: (setup: LaunchSetup, replacing: string | null) => Promise<string | null>;
  readonly onDelete?: (name: string) => Promise<string | null>;
  /** Told when the form has finished: a run started, a setup was saved or deleted, or it was cancelled. */
  readonly onDone?: (outcome: RunSetupOutcome) => void;
}

type RunFormWork = "saving" | "deleting" | "starting";
/** Why the form's other actions wait, for each thing it can be doing. */
const WORK_REASON: Readonly<Record<RunFormWork, string>> = { saving: "Saving setup", deleting: "Deleting setup", starting: "Game is starting" };

interface RunViewCommandContext {
  readonly launchReason: Readonly<Record<LaunchKind, string | null>>;
  readonly saveAndRunReason: string | null;
  readonly deleteReason: string | null;
  readonly saveReason: string | null;
  launch(kind: LaunchKind): void;
  saveAndRun(): void;
  save(): void;
  deleteSetup(): void;
  cancel(): void;
}

interface RunStatusCommandContext {
  readonly running: boolean;
  stop(): void;
}

const RUN_STATUS_COMMANDS = defineCommands<RunStatusCommandContext>([
  { id: "runStatus.stop", label: "Stop", description: "End the run in progress.", category: "Run", enabled: (context) => context.running || "Nothing is running.", run: (context) => context.stop() },
]);

/** What the view lists from the project: the main files, and the files each test can name. */
interface Choices {
  readonly mains: readonly string[];
  readonly boards: readonly string[];
  readonly programs: readonly string[];
  readonly characters: readonly string[];
  readonly pictures: readonly string[];
  /** Whether every folder could be listed; when one could not, a file that is not in the lists may still exist. */
  readonly complete: boolean;
  /** The same for the main files alone, which are looked for in the whole project and not only in one game's folder. */
  readonly mainsComplete: boolean;
  /** The game folder the other lists come from. */
  readonly folder: string | null;
}

const NO_CHOICES: Choices = { mains: [], boards: [], programs: [], characters: [], pictures: [], complete: false, mainsComplete: false, folder: null };

/** The three launches' names, the same in every host (ADR 0022 D8.1). */
const LAUNCH_LABEL: Readonly<Record<LaunchKind, string>> = {
  game: "Run game",
  board: "Test board",
  program: "Test program",
};


/** The launches the form offers, in tab order; saved tests (D9) are not run setups and live in their own panel. */
const RUN_MODES = ["game", "board", "program"] as const;
const STATE_LABEL: Readonly<Record<RunStatus["state"], string>> = {
  starting: "Starting",
  running: "Running",
  paused: "Paused · Click the game",
  stalled: "Waiting for a file",
  ended: "Ended",
  failed: "Failed",
};

function filesOf(groups: readonly GameGroup[], kind: GameGroup["kind"], extension: string): string[] {
  return (groups.find((group) => group.kind === kind)?.files ?? []).map((file) => file.path).filter((path) => path.toLowerCase().endsWith(extension));
}

/**
 * Every saved main (`.gam`) file in the project, sorted, and whether every folder could be listed; `null` when the
 * project folder itself could not.
 */
async function listMains(fs: Pick<FileSystemService, "list">): Promise<{ readonly mains: string[]; readonly complete: boolean } | null> {
  const mains: string[] = [];
  let complete = true;
  const pending = [""];
  while (pending.length > 0) {
    const folder = pending.pop()!;
    const listed = await fs.list(folder);
    if (!listed.ok) {
      if (folder === "") return null;
      if (listed.error.code !== "not-found") complete = false;
      continue;
    }
    for (const entry of listed.value) {
      const path = folder === "" ? entry.name : `${folder}/${entry.name}`;
      if (entry.kind === "directory") pending.push(path);
      else if (entry.name.toLowerCase().endsWith(".gam")) mains.push(path);
    }
  }
  return { mains: mains.sort(), complete };
}

/** The first 12 hex digits of a hash: enough to tell two snapshots apart at a glance; the full value is in the title. */
function short(hash: string): string {
  return hash.slice(0, 12);
}

function describeLaunch(snapshot: RunSnapshot): string {
  const at = snapshot.start === null ? "" : ` at ${snapshot.start.board} (${snapshot.start.x}, ${snapshot.start.y}, layer ${snapshot.start.layer})`;
  if (snapshot.kind === "game") return "Game from its start-up";
  if (snapshot.kind === "board") return `Board test${at}`;
  return `Program test of ${snapshot.targets[1]?.path ?? "the program"} with fixture "${snapshot.fixture ?? ""}"${at}`;
}

export function Snapshot({ snapshot }: { readonly snapshot: RunSnapshot }) {
  return (
    <dl class="tkr-run-snapshot" aria-label="Run snapshot">
      <dt>Launch</dt>
      <dd>{describeLaunch(snapshot)}</dd>
      {snapshot.targets.map((target) => (
        <Fragment key={target.path}>
          <dt>{target.path}</dt>
          <dd title={target.sha256}>SHA-256 {short(target.sha256)}</dd>
        </Fragment>
      ))}
      <dt>Other files</dt>
      <dd title={snapshot.manifest}>{snapshot.manifestFiles} files, manifest {short(snapshot.manifest)}</dd>
      {snapshot.party.length === 0 ? null : (
        <>
          <dt>Party</dt>
          <dd>{snapshot.party.join(", ")}</dd>
        </>
      )}
      {snapshot.fixtureSettings === null ? null : (
        <>
          <dt>Fixture font</dt>
          <dd>{snapshot.fixtureSettings.font ?? "not specified"}</dd>
          <dt>Fixture font size</dt>
          <dd>{snapshot.fixtureSettings.fontSize ?? "not specified"}</dd>
          <dt>Fixture window graphic</dt>
          <dd>{snapshot.fixtureSettings.windowGraphic ?? "not specified"}</dd>
        </>
      )}
      <dt>Seed</dt>
      <dd>{snapshot.seed}</dd>
      <dt>Runner</dt>
      <dd>{snapshot.runner}</dd>
      <dt>State hash</dt>
      <dd>{snapshot.stateHash ?? "Not reported yet"}</dd>
    </dl>
  );
}

export function StatusLine({ status }: { readonly status: RunStatus }) {
  const detail = status.state === "stalled" && status.stalledOn !== null
    ? `: ${status.stalledOn}`
    : status.message === null ? "" : `: ${status.message}`;
  const where = status.board === null ? "" : `, on ${status.board}`;
  return (
    <>
      <p class="tkr-run-state">{`${STATE_LABEL[status.state]}${detail} (tick ${status.tick}${where})`}</p>
      {status.diagnostics.length === 0 ? null : (
        <ul class="tkr-run-diagnostics" aria-label="Run problems">
          {status.diagnostics.map((diagnostic, index) => (
            <li key={index}>{`${diagnostic.file === "" ? "" : `${diagnostic.file}${diagnostic.line > 0 ? `:${diagnostic.line}` : ""}: `}${diagnostic.message} (${diagnostic.code})`}</li>
          ))}
        </ul>
      )}
    </>
  );
}

function Select({ label, value, options, onChange, none }: {
  readonly label: string;
  readonly value: string;
  readonly options: readonly string[];
  readonly onChange: (value: string) => void;
  readonly none?: string;
}) {
  return (
    <label class="tkr-run-field">
      {label}
      <select value={value} onChange={(event) => onChange(event.currentTarget.value)}>
        {none === undefined ? null : <option value="">{none}</option>}
        {options.map((option) => <option key={option} value={option}>{option}</option>)}
      </select>
    </label>
  );
}

/** The party, in the order the characters are selected; the first chosen leads. */
function PartySelect({ value, options, onChange }: { readonly value: readonly string[]; readonly options: readonly string[]; readonly onChange: (value: string[]) => void }) {
  return (
    <label class="tkr-run-field">
      Party
      <select multiple onChange={(event) => {
        const selected = [...event.currentTarget.selectedOptions].map((option) => option.value);
        const selectedSet = new Set(selected);
        const ordered = value.filter((option) => selectedSet.has(option));
        for (const option of selected) if (!value.includes(option)) ordered.push(option);
        onChange(ordered);
      }}>
        {options.map((option) => <option key={option} value={option}>{option}</option>)}
      </select>
    </label>
  );
}

function Position({ value, onChange }: { readonly value: Omit<BoardStart, "board">; readonly onChange: (value: Omit<BoardStart, "board">) => void }) {
  const field = (name: "x" | "y" | "layer", label: string) => (
    <label class="tkr-run-field">
      {label}
      <input type="number" min={name === "layer" ? 1 : 0} step={1} value={value[name]} onInput={(event) => onChange({ ...value, [name]: Number(event.currentTarget.value) })} />
    </label>
  );
  return (
    <>
      {field("x", "Column")}
      {field("y", "Row")}
      {field("layer", "Layer")}
    </>
  );
}


/** The fixture id of a program test that is run once without being saved. */
const UNSAVED_FIXTURE = "Unsaved test settings";

const startOf = (start: BoardStart | undefined) => start === undefined ? { x: 1, y: 1, layer: 1 } : { x: start.x, y: start.y, layer: start.layer };

/**
 * The run setup form (T-07, T-41; ADR 0022 D8, D8.7): three launches that stay distinct — run the game from its start-up,
 * test one board at a chosen position with a chosen party, and test one program under a fixture. Each launch the host
 * cannot do is disabled with the host's reason. A launch saves the documents first. With a store, the setup can also be
 * named and saved in the project's `.tkr/launch.json`, run again later from the Run button.
 */
export function RunView({ launcher, fs, layout, main: openMain, active = null, version, store, initial = null, focusOwner, onSave, onDelete, onDone }: RunViewProps) {
  const [activeTab, setActiveTab] = useState<LaunchKind>(initial?.kind ?? "game");
  const [choices, setChoices] = useState<Choices>(NO_CHOICES);
  const [name, setName] = useState(initial?.name ?? "");
  const [main, setMain] = useState(initial?.main ?? "");
  /** Whether another game was chosen in this form, so what was picked may belong to the one before. */
  const [switched, setSwitched] = useState(false);
  const [board, setBoard] = useState(initial?.kind === "board" ? initial.start.board : "");
  const [boardAt, setBoardAt] = useState(startOf(initial?.kind === "board" ? initial.start : undefined));
  const [boardParty, setBoardParty] = useState<string[]>(initial?.kind === "board" ? [...initial.party] : []);
  const [boardSeed, setBoardSeed] = useState(initial?.seed === undefined ? "" : String(initial.seed));
  const [program, setProgram] = useState(initial?.kind === "program" ? initial.program : "");
  const fixture = initial?.kind === "program" ? initial.fixture : null;
  const [fixtureBoard, setFixtureBoard] = useState(fixture?.start?.board ?? "");
  const [fixtureAt, setFixtureAt] = useState(startOf(fixture?.start));
  const [fixtureParty, setFixtureParty] = useState<string[]>(fixture === null ? [] : [...fixture.party]);
  const [font, setFont] = useState(fixture?.font ?? "");
  const [fontSize, setFontSize] = useState(fixture?.fontSize === undefined ? "" : String(fixture.fontSize));
  const [windowGraphic, setWindowGraphic] = useState(fixture?.windowGraphic ?? "");
  const [busy, setBusy] = useState<RunFormWork | null>(null);
  const [listFailed, setListFailed] = useState(false);
  const [refusal, setRefusal] = useState<string | null>(null);
  const mounted = useRef(true);
  /** The name this form's setup has in the file now; a save that is followed by a refused run changes it while the form stays open. */
  const savedName = useRef(initial?.name ?? null);
  const focusIntent = useRef<RunFocusIntent | null>(null);
  const focusIntentHandedOff = useRef(false);
  useEffect(() => () => {
    mounted.current = false;
    if (!focusIntentHandedOff.current) focusIntent.current?.dispose();
  }, []);

  // A choice that is gone from the project falls back to the first that is there; the document in front is offered first.
  // While a folder cannot be listed, nothing shows that the choice is gone, so it stays.
  const withChosen = (value: string, options: readonly string[], complete = choices.complete): readonly string[] =>
    value === "" || complete || choices === NO_CHOICES || options.includes(value) ? options : [...options, value];
  const pick = (value: string, options: readonly string[]): string => options.includes(value) ? value : options[0] ?? "";
  const mains = withChosen(main, choices.mains, choices.mainsComplete);
  const chosenMain = main === "" && openMain !== undefined && mains.includes(openMain) ? openMain : pick(main, mains);
  // What a setup says that the form does not show is kept. Its folder belongs to its game, so another game drops it.
  const gameReplaced = main !== (initial?.main ?? "") || (main !== "" && chosenMain !== "" && chosenMain !== main);
  const keptFolder = gameReplaced ? undefined : initial?.projectFolder;
  const folder = keptFolder ?? layout.projectFolder;
  /** The lists are still those of the game chosen before, so nothing may be saved or started from them. */
  const relisting = choices !== NO_CHOICES && choices.folder !== folder;

  useEffect(() => {
    let current = true;
    void Promise.all([listMains(fs), listGame(fs, { ...layout, projectFolder: folder })]).then(([found, listed]) => {
      if (!current) return;
      setListFailed(found === null);
      if (found === null) return;
      setChoices({
        mains: found.mains,
        complete: found.complete && listed.failures.length === 0,
        mainsComplete: found.complete,
        folder,
        boards: filesOf(listed.groups, "boards", ".brd"),
        programs: filesOf(listed.groups, "programs", ".prg"),
        characters: filesOf(listed.groups, "characters", ".tem"),
        pictures: filesOf(listed.groups, "bitmaps", ""),
      });
    }).catch(() => { if (current) setListFailed(true); });
    return () => { current = false; };
  }, [fs, layout, folder, version]);

  // Once the game has changed, a file counts only when the chosen game lists it, or when the setup itself names it for that game.
  const leftFolder = initial?.projectFolder !== undefined && keptFolder === undefined;
  const ownBoard = initial?.kind === "board" ? initial.start.board : fixture?.start?.board;
  const ownParty = initial?.kind === "board" ? initial.party : fixture?.party ?? [];
  const ofThisGame = (value: string, options: readonly string[], own: readonly (string | undefined)[]): string =>
    !(switched || leftFolder) || options.includes(value) || (!leftFolder && own.includes(value)) ? value : "";
  const partyOfThisGame = (party: readonly string[]): string[] => party.filter((path) => ofThisGame(path, choices.characters, ownParty) !== "");
  const boardNow = ofThisGame(board, choices.boards, [ownBoard]);
  const programNow = ofThisGame(program, choices.programs, [initial?.kind === "program" ? initial.program : undefined]);
  const fixtureBoardNow = ofThisGame(fixtureBoard, choices.boards, [ownBoard]);
  const pictureNow = ofThisGame(windowGraphic, choices.pictures, [fixture?.windowGraphic]);
  const partyNow = partyOfThisGame(boardParty);
  const fixturePartyNow = partyOfThisGame(fixtureParty);
  const boards = withChosen(boardNow, choices.boards);
  const programs = withChosen(programNow, choices.programs);
  const fixtureBoards = withChosen(fixtureBoardNow, choices.boards);
  const activeBoard = active !== null && choices.boards.includes(active) ? active : null;
  const activeProgram = active !== null && choices.programs.includes(active) ? active : null;
  const chosenBoard = boardNow === "" && activeBoard !== null ? activeBoard : pick(boardNow, boards);
  const chosenProgram = programNow === "" && activeProgram !== null ? activeProgram : pick(programNow, programs);

  const beginFocusIntent = (): RunFocusIntent => {
    focusIntent.current?.dispose();
    const owner = focusOwner instanceof Element ? focusOwner : document.activeElement;
    const intent = watchRunFocusIntent(owner);
    focusIntent.current = intent;
    focusIntentHandedOff.current = false;
    return intent;
  };
  const launch = (request: Launch, setup: string | null, intent = beginFocusIntent()): void => {
    setBusy("starting");
    setRefusal(null);
    void launcher.launch(request, {
      focusPlayer: true,
      focusOwner: intent.owner,
      isFocusIntentCurrent: intent.isCurrent,
      // Closing the form is Cancel. A Run view without a form to close keeps its run while it is hidden.
      isCancelled: () => onDone !== undefined && !mounted.current,
    }).then((outcome) => {
      if (!mounted.current) { intent.dispose(); return; }
      setBusy(null);
      if (!outcome.ok) {
        intent.dispose();
        setRefusal(outcome.message);
        return;
      }
      focusIntentHandedOff.current = true;
      releaseFocusIntentWhenStarted(outcome.handle, intent);
      onDone?.({ kind: "launched", handle: outcome.handle, setup });
    }).catch((error: unknown) => {
      intent.dispose();
      if (!mounted.current) return;
      setBusy(null);
      setRefusal(error instanceof Error ? error.message : String(error));
    });
  };
  const keptFixtureId = fixture?.id;
  const base = { main: chosenMain, projectFolder: folder };
  /** Why a list is empty: a folder that could not be listed may hold what is missing. */
  const unlisted = listFailed ? "Project files unavailable" : "Loading project files…";
  const noneOf = (reason: string): string => choices.complete ? reason : "Project files unavailable";
  // Until the project is listed, nothing is known to be missing.
  const noMain = listFailed || relisting || choices === NO_CHOICES ? unlisted : chosenMain === "" ? choices.mainsComplete ? "No main file" : "Project files unavailable" : null;

  const missing: Readonly<Record<LaunchKind, string | null>> = {
    game: null,
    board: chosenBoard === "" ? noneOf("No boards") : partyNow.length === 0 ? "Choose party members"
      : partyNow.length > 5 ? "Five members maximum" : null,
    program: chosenProgram === "" ? noneOf("No programs") : fixtureBoardNow === "" ? "Choose start board" : null,
  };
  const reasonFor = (kind: LaunchKind): string | null => launcher.unavailable(kind) ?? noMain ?? missing[kind];

  const fixtureFields = () => ({
    party: fixturePartyNow,
    ...(font === "" ? {} : { font }),
    ...(fontSize === "" ? {} : { fontSize: Number(fontSize) }),
    ...(pictureNow === "" ? {} : { windowGraphic: pictureNow }),
    ...(fixtureBoardNow === "" ? {} : { start: { board: fixtureBoardNow, ...fixtureAt } }),
  });
  // Only the board tab shows the seed, which starts as the setup's own; the other tabs keep it.
  const seed = boardSeed === "" ? {} : { seed: Number(boardSeed) };
  const request = (kind: LaunchKind, fixtureId: string): Launch =>
    kind === "game" ? { kind: "game", ...base, ...seed }
      : kind === "board" ? { kind: "board", ...base, start: { board: chosenBoard, ...boardAt }, party: partyNow, expectedFiles: null, ...seed }
        : { kind: "program", ...base, ...seed, program: chosenProgram, fixture: { id: keptFixtureId ?? fixtureId, ...fixtureFields() } };
  /** The setup as saved: the main file only when the project has a choice of them, so the setup follows the open game (D8.7). */
  const setupOf = (setupName: string): LaunchSetup => {
    // With no game to choose, such as before the project is listed, the setup keeps the one it already names.
    const keptMain = chosenMain === "" ? initial?.main : main === "" && chosenMain === openMain ? undefined
      : mains.length > 1 || (main !== "" && !choices.mainsComplete) ? chosenMain : undefined;
    const own = { name: setupName, ...(keptMain === undefined ? {} : { main: keptMain }), ...(keptFolder === undefined ? {} : { projectFolder: keptFolder }), ...seed };
    if (activeTab === "board") return { ...own, kind: "board", start: { board: chosenBoard, ...boardAt }, party: [...partyNow] };
    if (activeTab === "program") return { ...own, kind: "program", program: chosenProgram, fixture: { ...(keptFixtureId === undefined ? {} : { id: keptFixtureId }), ...fixtureFields() } };
    return { ...own, kind: "game" };
  };

  const save = async (andRun: boolean): Promise<void> => {
    if (onSave === undefined) return;
    const trimmed = name.trim();
    const intent = andRun ? beginFocusIntent() : null;
    setBusy("saving");
    setRefusal(null);
    let problem: string | null;
    try {
      problem = await onSave(setupOf(trimmed), savedName.current);
      if (problem === null) savedName.current = trimmed;
    } catch (error) {
      intent?.dispose();
      if (mounted.current) {
        setBusy(null);
        setRefusal(error instanceof Error ? error.message : String(error));
      }
      return;
    }
    if (!mounted.current) { intent?.dispose(); return; }
    setBusy(null);
    if (problem !== null) {
      intent?.dispose();
      setRefusal(problem);
      return;
    }
    if (andRun) launch(request(activeTab, trimmed), trimmed, intent ?? undefined);
    else onDone?.({ kind: "saved", setup: trimmed });
  };
  const remove = async (): Promise<void> => {
    if (onDelete === undefined || initial === null) return;
    setBusy("deleting");
    setRefusal(null);
    const removed = savedName.current ?? initial.name;
    let problem: string | null;
    try {
      problem = await onDelete(removed);
    } catch (error) {
      problem = error instanceof Error ? error.message : String(error);
    }
    if (!mounted.current) return;
    setBusy(null);
    if (problem !== null) setRefusal(problem);
    else onDone?.({ kind: "deleted", setup: removed });
  };

  const section = (kind: LaunchKind, facts: readonly string[], body: ComponentChildren) => {
    const reason = reasonFor(kind);
    const id = `tkr-run-${kind}-reason`;
    return (
      <div id={`tkr-run-${kind}-panel`} class="tkr-run-tabpanel" role="tabpanel" aria-labelledby={`tkr-run-${kind}-tab`} hidden={activeTab !== kind}>
        <fieldset class="tkr-run-launch">
          <legend>{kind === "game" ? "Launch target" : LAUNCH_LABEL[kind]}</legend>
          {facts.length === 0 ? null : <ul class="tkr-run-facts">{facts.map((fact) => <li key={fact}>{fact}</li>)}</ul>}
          {body}
          <CommandButton command={`runView.launch.${kind}`} aria-describedby={reason === null ? undefined : id}>
            {kind === "game" ? "Run once" : LAUNCH_LABEL[kind]}
          </CommandButton>
          {reason === null ? null : <p id={id} class="tkr-run-unavailable">{reason}</p>}
        </fieldset>
      </div>
    );
  };

  const saveReason = store === undefined ? null
    : store.readOnly ?? (name.trim() === "" ? "Name setup first" : relisting ? unlisted : null);
  const runReason = reasonFor(activeTab);
  const working = busy === null ? null : WORK_REASON[busy];
  const definitions = useMemo(() => [
    ...RUN_MODES.map((kind) => ({
      id: `runView.launch.${kind}`,
      label: kind === "game" ? "Run once" : LAUNCH_LABEL[kind],
      description: `Start a one-off ${LAUNCH_LABEL[kind].toLowerCase()} launch with the settings on this tab. Nothing is saved as a setup.`,
      category: "Run" as const,
      enabled: (context: RunViewCommandContext) => context.launchReason[kind] ?? true,
      run: (context: RunViewCommandContext) => context.launch(kind),
    })),
    { id: "runView.saveAndRun", label: "Save and run", description: "Save the named setup, then start it. A refused save starts nothing.", category: "Run" as const,
      enabled: (context: RunViewCommandContext) => context.saveAndRunReason ?? true, run: (context: RunViewCommandContext) => context.saveAndRun() },
    { id: "runView.save", label: "Save Run Setup", description: "Save the named setup without starting it.", category: "Run" as const,
      enabled: (context: RunViewCommandContext) => context.saveReason ?? true, run: (context: RunViewCommandContext) => context.save() },
    { id: "runView.delete", label: "Delete", description: "Delete this saved run setup. The form closes when it is gone.", category: "Run" as const,
      enabled: (context: RunViewCommandContext) => context.deleteReason ?? true, run: (context: RunViewCommandContext) => context.deleteSetup() },
    { id: "runView.cancel", label: "Cancel", description: "Close the run setup. A save or deletion that has already begun still finishes; a game that has not started yet does not start.", category: "Run" as const,
      run: (context: RunViewCommandContext) => context.cancel() },
  ], []);
  const commands = useEditorCommands(useMemo(() => defineCommands(definitions), [definitions]), {
    launchReason: { game: reasonFor("game") ?? working, board: reasonFor("board") ?? working, program: reasonFor("program") ?? working },
    saveAndRunReason: saveReason ?? working ?? runReason,
    deleteReason: store === undefined || initial === null ? "No saved setup" : store.readOnly ?? working,
    saveReason: saveReason ?? working,
    launch: (kind) => launch(request(kind, UNSAVED_FIXTURE), null),
    saveAndRun: () => { void save(true); },
    save: () => { void save(false); },
    deleteSetup: () => { void remove(); },
    cancel: () => onDone?.({ kind: "cancelled" }),
  });
  return (
    <CommandScope commands={commands} as="section" class="tkr-run" aria-label="Run setup">
      <div class="tkr-run-tabs" role="tablist" aria-label="Run modes">
        {RUN_MODES.map((kind) => (
          <button
            key={kind}
            id={`tkr-run-${kind}-tab`}
            type="button"
            role="tab"
            class="tkr-run-tab"
            aria-controls={`tkr-run-${kind}-panel`}
            aria-selected={activeTab === kind}
            tabIndex={activeTab === kind ? 0 : -1}
            data-editor-commands="exclude"
            onClick={() => setActiveTab(kind)}
            onKeyDown={(event) => {
              if (event.altKey || event.ctrlKey || event.metaKey) return;
              const count = RUN_MODES.length;
              const index = RUN_MODES.indexOf(kind);
              const next = event.key === "ArrowRight" ? (index + 1) % count
                : event.key === "ArrowLeft" ? (index + count - 1) % count
                : event.key === "Home" ? 0 : event.key === "End" ? count - 1 : null;
              if (next === null) return;
              event.preventDefault();
              setActiveTab(RUN_MODES[next]!);
              event.currentTarget.parentElement?.querySelectorAll<HTMLButtonElement>('[role="tab"]')[next]?.focus();
            }}
          >
            {LAUNCH_LABEL[kind]}
          </button>
        ))}
      </div>
      {mains.length > 1 ? <Select label="Game" value={chosenMain} options={mains} onChange={(value) => { setMain(value); setSwitched(true); }} /> : null}
      {section("game", [], mains.length === 1 ? <p>{chosenMain}</p> : null)}
      {section(
        "board",
        ["Starts fresh", "1–5 party members", "First member leads"],
        <>
          <Select label="Board" value={chosenBoard} options={boards} onChange={setBoard} />
          <Position value={boardAt} onChange={setBoardAt} />
          <PartySelect value={partyNow} options={choices.characters} onChange={setBoardParty} />
          <label class="tkr-run-field">Seed
            <input type="number" step={1} value={boardSeed} onInput={(event) => setBoardSeed(event.currentTarget.value)} />
          </label>
        </>,
      )}
      {section(
        "program",
        ["Isolated scene", "No saved games"],
        <>
          <Select label="Program" value={chosenProgram} options={programs} onChange={setProgram} />
          <Select label="Start board" value={fixtureBoardNow} options={fixtureBoards} onChange={setFixtureBoard} none="No board" />
          {fixtureBoardNow === "" ? null : <Position value={fixtureAt} onChange={setFixtureAt} />}
          <PartySelect value={fixturePartyNow} options={choices.characters} onChange={setFixtureParty} />
          <label class="tkr-run-field">
            Font
            <input type="text" value={font} onInput={(event) => setFont(event.currentTarget.value)} />
          </label>
          <label class="tkr-run-field">
            Font size
            <input type="number" min={1} step={1} value={fontSize} onInput={(event) => setFontSize(event.currentTarget.value)} />
          </label>
          <Select label="Message window picture" value={pictureNow} options={choices.pictures} onChange={setWindowGraphic} none="None" />
        </>,
      )}
      {store === undefined && onDone === undefined ? null : (
        <div class="tkr-run-save">
          {store === undefined ? null : (
            <label class="tkr-run-field">
              Setup name
              <input type="text" value={name} onInput={(event) => setName(event.currentTarget.value)} />
            </label>
          )}
          <div class="tkr-run-save-actions">
            {store === undefined ? null : (
              <>
                <CommandButton command="runView.saveAndRun">Save and run</CommandButton>
                <CommandButton command="runView.save">Save Run Setup</CommandButton>
                {initial === null ? null : <CommandButton command="runView.delete">Delete</CommandButton>}
              </>
            )}
            {onDone === undefined ? null : <CommandButton command="runView.cancel">Cancel</CommandButton>}
          </div>
          {saveReason === null ? null : <p class="tkr-run-unavailable">{saveReason}</p>}
        </div>
      )}
      {busy === null ? null : <p role="status">{busy === "starting" ? "Saving and starting…" : `${WORK_REASON[busy]}…`}</p>}
      {refusal === null ? null : <p class="tkr-run-refusal" role="alert">{refusal}</p>}
    </CommandScope>
  );
}

/**
 * A run's status, problems and snapshot, with Stop while it runs (ADR 0022 D8.3). It follows the run until it ends and
 * keeps showing how it ended.
 */
export function RunStatusView({ run }: { readonly run: RunHandle }) {
  const [status, setStatus] = useState<RunStatus>(() => run.status());
  useEffect(() => {
    setStatus(run.status());
    const listener = run.onStatus(setStatus);
    return () => listener.dispose();
  }, [run]);
  const finished = status.state === "ended" || status.state === "failed";
  const commands = useEditorCommands(RUN_STATUS_COMMANDS, { running: !finished, stop: () => run.stop() });
  return (
    <CommandScope commands={commands} as="div" class="tkr-run-current" role="status" aria-label="Current run">
      <StatusLine status={status} />
      <details class="tkr-run-details">
        <summary>Run snapshot</summary>
        <Snapshot snapshot={run.snapshot} />
      </details>
      {finished ? null : <CommandButton command="runStatus.stop">Stop</CommandButton>}
    </CommandScope>
  );
}
