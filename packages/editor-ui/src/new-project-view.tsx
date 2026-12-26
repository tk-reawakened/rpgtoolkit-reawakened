import {
  defineCommands,
  NEW_PROJECT_MAX_NAME,
  STARTER_DEFINITIONS,
  suggestedMainFile,
  validateNewProject,
  type NewProjectProgress,
  type NewProjectSettings,
  type StarterDefinition,
} from "@tk-reawakened/editor-model";
import { useLayoutEffect, useRef, useState } from "preact/hooks";
import { CommandButton, CommandScope, useEditorCommands } from "./command-scope.tsx";

interface NewProjectCommandContext {
  readonly canChoose: boolean;
  readonly canCancel: boolean;
  choose(): void;
  cancel(): void;
}

const NEW_PROJECT_COMMANDS = defineCommands<NewProjectCommandContext>([
  { id: "newProject.chooseFolder", label: "Choose folder…", description: "Ask this computer for the folder the project is made in. Nothing is written until the project is created.", category: "File",
    enabled: (context) => context.canChoose ? true : "A folder cannot be chosen while the project is being made or another folder is being chosen.", run: (context) => context.choose() },
  { id: "newProject.cancel", label: "Cancel", description: "Close this new-project wizard without making anything. It is unavailable while the project is being made.", category: "File",
    enabled: (context) => context.canCancel ? true : "The project is being made, so it cannot be cancelled now.", run: (context) => context.cancel() },
]);

/** How many wizards have been given ids (ids must be unique in the page; see `SettingsView`). */
let wizardsMade = 0;

export interface NewProjectViewProps {
  /** The catalogue the host can actually build, including each item's contribution. */
  readonly starters?: readonly StarterDefinition[];
  /**
   * Ask the host for the folder the project is made in; its name, or `null` when the person cancels. `null` instead of the
   * function when the host keeps the project itself, under the game name (ADR 0048).
   */
  readonly chooseDestination: (() => Promise<string | null>) | null;
  /**
   * Make the project in the chosen folder. A failure is shown here and the wizard stays open with what was typed; `details`
   * lists each path or item the message is about.
   */
  readonly onCreate: (settings: NewProjectSettings, report: (progress: NewProjectProgress) => void) => Promise<{ readonly ok: true } | { readonly ok: false; readonly message: string; readonly details?: readonly string[] }>;
  readonly onCancel: () => void;
}


/**
 * The new-project wizard (T-04): the game's name, its main file, the starter contents to copy in and the destination
 * folder. Nothing is ticked at first, so a blank project is what Create makes unless the person asks for more; each item
 * says what it writes and where it came from, and an unavailable item is shown with its reason and cannot be ticked.
 * Every field has a visible label, a problem is said beside its field, and Cancel (or Escape) creates nothing. Only
 * classes and ARIA attributes are used (ADR 0025 decision 6).
 */
export function NewProjectView({ starters = STARTER_DEFINITIONS, chooseDestination, onCreate, onCancel }: NewProjectViewProps) {
  const [ids] = useState(() => {
    wizardsMade += 1;
    return `tkr-new-project-${wizardsMade}`;
  });
  const [name, setName] = useState("");
  const [mainFile, setMainFile] = useState("");
  /** The main file follows the name until the person types in it. */
  const [mainTyped, setMainTyped] = useState(false);
  const [chosen, setChosen] = useState<readonly string[]>([]);
  const [destination, setDestination] = useState<string | null>(null);
  const [choosing, setChoosing] = useState(false);
  const [attempted, setAttempted] = useState(false);
  const [progress, setProgress] = useState<NewProjectProgress | null>(null);
  const busy = progress !== null;
  /** `alert` is for a failure that leaves the keyboard where it is, so only a live region announces it. */
  const [failure, setFailure] = useState<{ readonly message: string; readonly details: readonly string[]; readonly alert?: boolean } | null>(null);
  const first = useRef<HTMLInputElement>(null);
  const progressBox = useRef<HTMLDivElement>(null);
  const failureBox = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    if (busy) {
      progressBox.current?.focus();
      return;
    }
    const failed = failureBox.current;
    if (failed === null) {
      first.current?.focus();
      return;
    }
    // A failed creation takes the keyboard to its explanation, so a short window keeps the message and its paths in view;
    // focusing the name again would scroll them away (#5408). Create is the next Tab stop.
    failed.focus({ preventScroll: true });
    failed.scrollIntoView({ block: "start" });
  }, [busy]);

  const settings: NewProjectSettings = { gameName: name, mainFile, starters: chosen };
  const problems = validateNewProject(settings, starters);
  const problemOf = (field: keyof NewProjectSettings): string | undefined => problems.find((problem) => problem.field === field)?.message;
  // A field that is still empty is not scolded before the person has tried to create.
  const shown = (field: keyof NewProjectSettings): string | undefined => (!attempted && (field === "gameName" ? name === "" : field === "mainFile" && mainFile === "") ? undefined : problemOf(field));

  const rename = (value: string): void => {
    setName(value);
    if (!mainTyped) setMainFile(suggestedMainFile(value));
  };
  const toggle = (id: string, on: boolean): void => setChosen((current) => (on ? [...current.filter((item) => item !== id), id] : current.filter((item) => item !== id)));

  const choose = (): void => {
    if (choosing || busy || chooseDestination === null) return;
    setChoosing(true);
    setFailure(null);
    void chooseDestination()
      .then((picked) => { if (picked !== null) setDestination(picked); })
      .catch((error: unknown) => setFailure({ message: error instanceof Error ? error.message : String(error), details: [], alert: true }))
      .finally(() => setChoosing(false));
  };

  /** Cancelling is closed while the project is being made: it could report "cancelled" and still write. */
  const cancel = (): void => {
    if (!busy) onCancel();
  };

  const submit = (event: Event): void => {
    event.preventDefault();
    setAttempted(true);
    if (problems.length > 0 || (chooseDestination !== null && destination === null) || busy || choosing) return;
    setProgress({ label: "Preparing the project folder…" });
    setFailure(null);
    void onCreate(settings, setProgress)
      .then((result) => { if (!result.ok) setFailure({ message: result.message, details: result.details ?? [] }); })
      .catch((error: unknown) => setFailure({ message: error instanceof Error ? error.message : String(error), details: [] }))
      .finally(() => setProgress(null));
  };

  const error = (id: string, field: keyof NewProjectSettings) => (shown(field) === undefined ? null : <p id={`${ids}-${id}-error`} class="tkr-new-project-error" role="alert">{shown(field)}</p>);
  const described = (id: string, field: keyof NewProjectSettings): string | undefined => (shown(field) === undefined ? undefined : `${ids}-${id}-error`);

  const commands = useEditorCommands(NEW_PROJECT_COMMANDS, {
    canChoose: chooseDestination !== null && !busy && !choosing,
    canCancel: !busy,
    choose,
    cancel,
  });

  return (
    <CommandScope commands={commands} as="form" class="tkr-new-project" aria-label="New project" onSubmit={submit} onKeyDown={(event) => { if (event.key === "Escape") { event.preventDefault(); cancel(); } }}>
      <h2 class="tkr-new-project-heading">New project</h2>
      <div class="tkr-new-project-row">
        <label for={`${ids}-name`}>Game name</label>
        <input id={`${ids}-name`} disabled={busy} ref={first} type="text" maxLength={NEW_PROJECT_MAX_NAME + 20} value={name} aria-invalid={shown("gameName") === undefined ? undefined : true} aria-describedby={described("name", "gameName")} onInput={(event) => rename(event.currentTarget.value)} />
        {error("name", "gameName")}
      </div>
      <div class="tkr-new-project-row">
        <label for={`${ids}-main`}>Main file</label>
        <input id={`${ids}-main`} disabled={busy} type="text" value={mainFile} aria-invalid={shown("mainFile") === undefined ? undefined : true} aria-describedby={described("main", "mainFile")} onInput={(event) => { setMainTyped(true); setMainFile(event.currentTarget.value); }} />
        {error("main", "mainFile")}
      </div>
      <fieldset class="tkr-new-project-starters" disabled={busy} inert={busy}>
        <legend>Starter contents</legend>
        <p class="tkr-new-project-note" role="status">{chosen.length === 0 ? "Blank project" : `${chosen.length} selected`}</p>
        {starters.map((item) => {
          const unavailable = item.unavailable !== null || item.contribute === null;
          const on = chosen.includes(item.id);
          // An item that sets the same main-file fields as a ticked one cannot be ticked with it, and the checkbox says why.
          const blocker = on ? undefined : starters.find((other) => chosen.includes(other.id) && (other.excludes?.includes(item.id) === true || item.excludes?.includes(other.id) === true));
          return (
            <div key={item.id} class={unavailable ? "tkr-new-project-starter tkr-new-project-starter-unavailable" : "tkr-new-project-starter"}>
              <input id={`${ids}-starter-${item.id}`} type="checkbox" checked={on} disabled={unavailable || blocker !== undefined} aria-describedby={unavailable || blocker !== undefined ? `${ids}-starter-${item.id}-reason` : undefined} onChange={(event) => toggle(item.id, event.currentTarget.checked)} />
              <label id={`${ids}-starter-${item.id}-label`} for={`${ids}-starter-${item.id}`}>{item.label}</label>
              {unavailable || blocker !== undefined ? <span class="tkr-new-project-note" id={`${ids}-starter-${item.id}-reason`}>{unavailable ? "Not available" : <>Conflicts with: {blocker?.label}</>}</span> : null}
              <details class="tkr-new-project-detail">
                <summary aria-describedby={`${ids}-starter-${item.id}-label`}>Details</summary>
                <p id={`${ids}-starter-${item.id}-detail`}>
                  {unavailable ? `Not available: ${item.unavailable}` : item.description}
                  {unavailable ? null : ` Writes: ${item.writes} Provenance: ${item.provenance}`}
                  {blocker === undefined ? null : ` Cannot be ticked together with ${blocker.label}: both set the game's start. Untick ${blocker.label} first.`}
                </p>
              </details>
            </div>
          );
        })}
        {error("starters", "starters")}
      </fieldset>
      {chooseDestination === null ? (
        <div class="tkr-new-project-note">
          <p>Browser storage</p>
          <p>Storage may clear</p>
          <p>Backup: Download ZIP</p>
        </div>
      ) : (
        <div class="tkr-new-project-row">
          <span id={`${ids}-destination-label`}>Destination folder</span>
          <CommandButton command="newProject.chooseFolder" class="tkr-new-project-choose" aria-describedby={`${ids}-destination-label ${ids}-destination`}>Choose folder…</CommandButton>
          <span id={`${ids}-destination`} class="tkr-new-project-destination" role="status">{destination === null ? "No folder chosen. Choose an empty folder, or one that holds none of the project's files; nothing in it is ever replaced." : destination}</span>
          {attempted && destination === null ? <p class="tkr-new-project-error" role="alert">Choose the folder to make the project in.</p> : null}
        </div>
      )}
      {failure === null ? null : (
        // A failed creation takes the keyboard here, which reads the message; a live region would read it twice (#5420).
        <div class="tkr-new-project-failure" tabIndex={-1} ref={failureBox}
          {...(failure.alert === true ? { role: "alert" } : { role: "group", "aria-labelledby": `${ids}-failure`, "aria-describedby": failure.details.length === 0 ? undefined : `${ids}-failure-paths` })}>
          <p id={`${ids}-failure`}>{failure.message}</p>
          {failure.details.length === 0 ? null : <ul id={`${ids}-failure-paths`}>{failure.details.map((detail) => <li key={detail}>{detail}</li>)}</ul>}
        </div>
      )}
      <div class="tkr-new-project-actions">
        <div class="tkr-new-project-progress" role="status" aria-atomic="true" ref={progressBox} tabIndex={busy ? 0 : -1}>
          <span id={`${ids}-progress`}>{progress?.label}</span>
          {progress?.total !== undefined && <span>{progress.completed} of {progress.total}</span>}
          {progress !== null && <progress key={progress.label} aria-labelledby={`${ids}-progress`} max={progress.total} value={progress.completed} />}
        </div>
        <button type="submit" class="tkr-new-project-create" disabled={busy || choosing}>Create project</button>
        <CommandButton command="newProject.cancel" class="tkr-new-project-cancel">Cancel</CommandButton>
      </div>
    </CommandScope>
  );
}
