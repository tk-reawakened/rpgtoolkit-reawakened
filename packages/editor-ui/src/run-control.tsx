import { defineCommands, deleteLaunchSetup, launchOfSetup, readLaunchSetups, saveLaunchSetup, type LaunchSetup, type LaunchSetupEntry, type LaunchSetupsWrite, type Launcher, type ProjectLayout } from "@tk-reawakened/editor-model";
import type { FileSystemService, RunHandle, RunStatus } from "@tk-reawakened/platform-services";
import { useEffect, useRef, useState } from "preact/hooks";
import { trapTab } from "./focus-trap.ts";
import { CommandButton, CommandScope, useEditorCommands } from "./command-scope.tsx";
import { releaseFocusIntentWhenStarted, watchRunFocusIntent, type RunFocusIntent } from "./run-focus-intent.ts";
import { RunView, type RunSetupOutcome, type RunSetupStore } from "./run-view.tsx";

/** Remembers which setup the Run button runs, per user (ADR 0022 D8.7: the user settings layer, never the project file). */
export interface RunSetupMemory {
  get(): Promise<string | null>;
  set(name: string | null): void;
}

export interface RunControlProps {
  readonly launcher: Launcher;
  readonly fs: Pick<FileSystemService, "list">;
  readonly layout: ProjectLayout;
  /** The main file of the game open in the editor; a setup without its own `main` runs it (D8.7). */
  readonly main?: string;
  readonly active?: string | null;
  readonly version?: unknown;
  /** Where setups are read and saved; without it the control only runs the game and one-off launches. */
  readonly store?: RunSetupStore;
  readonly memory?: RunSetupMemory;
  /** Told about each run this control starts, so the host can show it. */
  readonly onRun?: (handle: RunHandle) => void;
}

interface RunControlCommandContext {
  readonly canRun: boolean;
  readonly runReason: string | null;
  readonly running: boolean;
  run(): void;
  editSetup(): void;
  stop(): void;
}

const RUN_CONTROL_COMMANDS = defineCommands<RunControlCommandContext>([
  { id: "runControl.run", label: "Run", description: "Save accepted edits, then start what the chooser names: the game from its start-up, or the chosen run setup.", category: "Run",
    enabled: (context) => context.runReason ?? (context.canRun || "Run in progress"), run: (context) => context.run() },
  { id: "runControl.editSetup", label: "Edit run setup…", description: "Open the run-setup form for the chosen setup, or for a new one when the game start-up is chosen.", category: "Run",
    run: (context) => context.editSetup() },
  { id: "runControl.stop", label: "Stop", description: "End the run in progress.", category: "Run",
    enabled: (context) => context.running || "Nothing is running.", run: (context) => context.stop() },
]);

/** The value of the chooser's built-in entry, the normal game launch, and of its last entry, which opens a new setup. */
const GAME = "";
const ADD = "\u0000add";

/** Every `.gam` file in the project, first by path; used when the host does not say which game is open. */
async function firstMain(fs: Pick<FileSystemService, "list">): Promise<string | null> {
  const pending = [""];
  const found: string[] = [];
  while (pending.length > 0) {
    const folder = pending.pop()!;
    const listed = await fs.list(folder);
    if (!listed.ok) continue;
    for (const entry of listed.value) {
      const path = folder === "" ? entry.name : `${folder}/${entry.name}`;
      if (entry.kind === "directory") pending.push(path);
      else if (entry.name.toLowerCase().endsWith(".gam")) found.push(path);
    }
  }
  return found.sort()[0] ?? null;
}

/**
 * The Run button in the workbench header (T-07, T-41; ADR 0022 D8.7). ▶ Run runs what the chooser beside it names — the
 * game from its start-up or one of the project's saved setups (story 11.30 puts the chooser after Run, as its menu): it
 * saves first and starts a new snapshot. "Add
 * setup…" and the edit button open the setup form over the workbench, where a launch can be run once or named and saved
 * in `.tkr/launch.json`. Stop ends the run in progress.
 */
export function RunControl({ launcher, fs, layout, main, active = null, version, store, memory, onRun }: RunControlProps) {
  const [entries, setEntries] = useState<readonly LaunchSetupEntry[]>([]);
  const [fileProblem, setFileProblem] = useState<string | null>(null);
  const [selected, setSelected] = useState(GAME);
  const [editing, setEditing] = useState<{ readonly initial: LaunchSetup | null } | null>(null);
  const openForms = useRef(editing);
  openForms.current = editing;
  const selectedNow = useRef(selected);
  selectedNow.current = selected;
  const [run, setRun] = useState<RunHandle | null>(() => launcher.current());
  const [status, setStatus] = useState<RunStatus | null>(null);
  const [busy, setBusy] = useState(false);
  const [refusal, setRefusal] = useState<string | null>(null);
  /** Why a setup was not saved or deleted after its form closed. Kept apart from a run's refusal, which no write answers. */
  const [setupRefusal, setSetupRefusal] = useState<string | null>(null);
  const [reads, setReads] = useState(0);
  const mounted = useRef(true);
  const opener = useRef<HTMLElement | null>(null);
  const setupDialog = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (editing !== null) setupDialog.current?.querySelector<HTMLElement>('[role="tab"][aria-selected="true"]')?.focus();
  }, [editing]);
  const focusIntent = useRef<RunFocusIntent | null>(null);
  useEffect(() => () => {
    mounted.current = false;
    focusIntent.current?.dispose();
  }, []);

  useEffect(() => {
    if (store === undefined) return undefined;
    let current = true;
    void readLaunchSetups(store.fs).then((read) => {
      if (!current) return;
      setEntries(read.ok ? read.entries : []);
      setFileProblem(read.ok ? null : read.problem);
    });
    return () => { current = false; };
  }, [store, version, reads]);

  useEffect(() => {
    let current = true;
    void memory?.get().then((name) => { if (current && name !== null) setSelected(name); });
    return () => { current = false; };
  }, [memory]);

  useEffect(() => {
    if (run === null) return undefined;
    setStatus(run.status());
    const listener = run.onStatus(setStatus);
    return () => listener.dispose();
  }, [run]);

  /** A save or deletion can finish after its form was cancelled, so the write itself refreshes the list, not the form. */
  const written = async (form: typeof editing, writing: Promise<LaunchSetupsWrite>): Promise<string | null> => {
    const result = await writing.catch((error: unknown) => ({ ok: false as const, message: error instanceof Error ? error.message : String(error) }));
    if (!result.ok) {
      // The form shows its own refusal; once it is closed, the header has to.
      if (mounted.current && openForms.current !== form) setSetupRefusal(result.message);
      return result.message;
    }
    if (mounted.current) {
      setSetupRefusal(null);
      setReads((count) => count + 1);
    }
    return null;
  };
  const choose = (name: string): void => {
    setSelected(name);
    memory?.set(name === GAME ? null : name);
  };
  const chosen = entries.find((entry) => entry.name === selected) ?? null;
  // A remembered setup that is gone or unusable falls back to the game, so ▶ always does something sensible.
  const setup = chosen?.setup ?? null;
  const runName = setup === null ? "Game start-up" : setup.name;

  const started = (handle: RunHandle): void => {
    setRun(handle);
    // A game is running now, so why an earlier run was refused no longer matters.
    setRefusal(null);
    onRun?.(handle);
  };
  const runChosen = async (): Promise<void> => {
    focusIntent.current?.dispose();
    const intent = watchRunFocusIntent(document.activeElement);
    focusIntent.current = intent;
    setBusy(true);
    setRefusal(null);
    try {
      const open = main ?? await firstMain(fs);
      if (open === null) {
        intent.dispose();
        if (mounted.current) { setBusy(false); setRefusal("No main file"); }
        return;
      }
      const outcome = await launcher.launch(setup === null
        ? { kind: "game", main: open, projectFolder: layout.projectFolder }
        : launchOfSetup(setup, { main: open, projectFolder: layout.projectFolder }), {
        focusPlayer: true,
        focusOwner: intent.owner,
        isFocusIntentCurrent: intent.isCurrent,
      });
      if (!mounted.current) { intent.dispose(); return; }
      setBusy(false);
      if (outcome.ok) {
        releaseFocusIntentWhenStarted(outcome.handle, intent);
        started(outcome.handle);
      } else {
        intent.dispose();
        setRefusal(outcome.message);
      }
    } catch (error) {
      intent.dispose();
      if (mounted.current) {
        setBusy(false);
        setRefusal(error instanceof Error ? error.message : String(error));
      }
    }
  };

  const openForm = (initial: LaunchSetup | null): void => {
    opener.current = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    setRefusal(null);
    setSetupRefusal(null);
    setEditing({ initial });
  };
  const closeForm = (outcome: RunSetupOutcome): void => {
    setEditing(null);
    opener.current?.focus();
    if (outcome.kind === "saved") choose(outcome.setup);
    if (outcome.kind === "deleted") choose(GAME);
    if (outcome.kind === "launched") {
      if (outcome.setup !== null) choose(outcome.setup);
      started(outcome.handle);
    }
  };

  const running = run !== null && status !== null && status.state !== "ended" && status.state !== "failed";
  const gameReason = launcher.unavailable(setup?.kind ?? "game");
  const commands = useEditorCommands(RUN_CONTROL_COMMANDS, {
    canRun: !busy,
    runReason: gameReason,
    running,
    run: () => { void runChosen(); },
    editSetup: () => openForm(setup),
    stop: () => run?.stop(),
  });
  return (
    <CommandScope commands={commands} as="div" class="tkr-run-control" role="group" aria-label="Run">
      <CommandButton
        command="runControl.run"
        class="tkr-run-start"
        aria-label="Run"
        title={gameReason ?? `Run ${runName}`}
      >
        <svg width="12" height="12" viewBox="0 0 12 12" aria-hidden="true"><path d="M3 1.5v9l7.5-4.5z" fill="currentColor" /></svg>
        Run
      </CommandButton>
      <select
        class="tkr-run-choice"
        aria-label="Run setup"
        value={setup === null ? GAME : selected}
        onChange={(event) => {
          const value = event.currentTarget.value;
          if (value === ADD) {
            event.currentTarget.value = setup === null ? GAME : selected;
            openForm(null);
          } else choose(value);
        }}
      >
        <option value={GAME}>Game start-up</option>
        {entries.map((entry, index) => (
          <option key={`${index}:${entry.name}`} value={entry.name} disabled={entry.setup === null} title={entry.problem ?? undefined}>
            {entry.setup === null ? `${entry.name} (unavailable: ${entry.problem})` : entry.name}
          </option>
        ))}
        <option value={ADD}>Add setup…</option>
      </select>
      <CommandButton command="runControl.editSetup" class="tkr-run-edit" aria-label={setup === null ? "New run setup" : `Edit ${setup.name}`} title={setup === null ? "New run setup…" : `Edit ${setup.name}…`}>
        <svg width="14" height="14" viewBox="0 0 16 16" aria-hidden="true"><path d="M2 11.5V14h2.5l7.4-7.4-2.5-2.5zM13.7 4.8a.7.7 0 0 0 0-1l-1.5-1.5a.7.7 0 0 0-1 0l-1.1 1.1 2.5 2.5z" fill="currentColor" /></svg>
      </CommandButton>
      {running ? <CommandButton command="runControl.stop" class="tkr-run-stop">Stop</CommandButton> : null}
      {busy ? <span class="tkr-run-busy" role="status">Saving and starting…</span> : null}
      {refusal === null ? null : <span class="tkr-run-refusal" role="alert">{refusal}</span>}
      {setupRefusal === null ? null : <span class="tkr-run-refusal" role="alert">{setupRefusal}</span>}
      {fileProblem === null ? null : <span class="tkr-run-refusal" role="alert">{fileProblem}</span>}
      {editing === null ? null : (
        <div
          class="tkr-picker-overlay"
          ref={setupDialog}
          role="dialog"
          aria-modal="true"
          aria-label={editing.initial === null ? "New run setup" : `Run setup ${editing.initial.name}`}
          onKeyDown={(event) => {
            if (event.key === "Escape") {
              event.stopPropagation();
              closeForm({ kind: "cancelled" });
            } else trapTab(event, event.currentTarget);
          }}
        >
          <div class="tkr-run-dialog">
            <RunView
              launcher={launcher}
              fs={fs}
              layout={layout}
              {...(main === undefined ? {} : { main })}
              active={active}
              version={version}
              initial={editing.initial}
              focusOwner={opener.current}
              {...(store === undefined ? {} : {
                store,
                onSave: async (saved: LaunchSetup, replacing: string | null) => {
                  const problem = await written(editing, saveLaunchSetup(store.fs, saved, replacing ?? undefined));
                  // The chosen setup keeps being the chosen one under its new name, also when the form was cancelled.
                  if (problem === null && mounted.current && replacing !== null && selectedNow.current === replacing) choose(saved.name);
                  return problem;
                },
                onDelete: async (name: string) => {
                  return written(editing, deleteLaunchSetup(store.fs, name));
                },
              })}
              onDone={closeForm}
            />
          </div>
        </div>
      )}
    </CommandScope>
  );
}
