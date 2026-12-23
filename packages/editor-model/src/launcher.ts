import { BinaryReader, readBoard, usesPixelCoordinates } from "@tk-reawakened/core";
import { LAUNCH_CAPABILITY, platformError, platformOk, type Launch, type LaunchKind, type PlatformServices, type RunHandle } from "@tk-reawakened/platform-services";
import type { DocumentWorkspace } from "./workspace.ts";

/**
 * Starting a run from the editor (T-07, T-41; ADR 0022 D8). The launcher is the one place the editor's rules for a run
 * live, so every host and every view applies them the same way:
 *
 * 1. A launch the host cannot do is refused with the host's own reason, before anything is saved (D8.6).
 * 2. **Save before run** (D8.2, owner ruling 2026-11-09): every document with unsaved work is saved first. If a save
 *    fails, nothing runs and the refusal names the document; if an edit lands while saving, nothing runs either, because
 *    the run would not be what the creator sees. Nothing is ever run from unsaved memory.
 * 3. The host reads the saved files once and returns a handle with the run's snapshot (D8.3); later edits never reach
 *    that run (D8.4). Running again is a new launch and a new snapshot.
 * 4. The launcher owns its latest run, not the view that asked for it: hiding and reopening a Run view shows the same
 *    run, a new run stops the one before it, and disposing the launcher stops its run, so no player is left without a
 *    Stop control.
 */

/** Why a launch did not start. */
export type LaunchRefusal =
  /** The host cannot do this kind of launch (D8.6). */
  | { readonly reason: "unavailable"; readonly message: string }
  /** A document could not be saved, so the run would read a stale revision (D8.2). */
  | { readonly reason: "save-failed"; readonly document: string; readonly message: string }
  /** A document still has unsaved work after saving (an edit made while it saved). */
  | { readonly reason: "unsaved"; readonly document: string; readonly message: string }
  /** The host refused the launch itself: a file it names is missing, or its arguments are malformed. */
  | { readonly reason: "refused"; readonly message: string };

export type LaunchOutcome = { readonly ok: true; readonly handle: RunHandle } | ({ readonly ok: false } & LaunchRefusal);

export interface Launcher {
  /** `null` when this host can do `kind`, otherwise the sentence that says why not (D8.6). */
  unavailable(kind: LaunchKind): string | null;
  /**
   * Save, then start the launch. The promise never rejects: a refusal is a value with its reason. `isCancelled` is asked
   * only until the launch is accepted. While it answers true no run starts, and a run that was starting is stopped.
   */
  launch(launch: Launch, options?: { readonly focusPlayer?: boolean; readonly focusOwner?: unknown; readonly isFocusIntentCurrent?: () => boolean; readonly isCancelled?: () => boolean }): Promise<LaunchOutcome>;
  /** The latest run this launcher started, kept after it finishes, until a new run replaces it; `null` before the first. */
  current(): RunHandle | null;
  /** Stop the current run; a launch still preparing is stopped as it starts and is refused. Later launches are refused. */
  dispose(): void;
}

export interface LauncherOptions {
  readonly services: Pick<PlatformServices, "capabilities" | "run">;
  /** The documents a run reads: they are saved before it and checked for unsaved work after. */
  readonly workspace: Pick<DocumentWorkspace, "saveAll" | "documents">;
}

const WHAT: Readonly<Record<LaunchKind, string>> = {
  game: "run the game from its start-up",
  board: "start a board test",
  program: "run a program test",
};

/**
 * The coordinate unit of a saved start board, for `prepareRun`: board pixels when its `coordType` sets the "Use pixel
 * coordinates" flag 4, one-based tiles otherwise (`docs/spec/formats/board.md#coordinates`); `null` when the bytes are
 * not a readable board.
 */
export function boardStartUnit(bytes: Uint8Array): "tile" | "pixel" | null {
  const board = readBoard(new BinaryReader(bytes));
  if (!board.ok) return null;
  return usesPixelCoordinates(board.value.coordType) ? "pixel" : "tile";
}

export function createLauncher({ services, workspace }: LauncherOptions): Launcher {
  const unavailable = (kind: LaunchKind): string | null => {
    if (services.run !== undefined && services.capabilities.has(LAUNCH_CAPABILITY[kind])) return null;
    const reason = services.run?.unavailable[kind] ?? "it has no game runner.";
    return `This host cannot ${WHAT[kind]}: ${reason}`;
  };
  let latest: RunHandle | null = null;
  let disposed = false;
  const closed = "The project was closed, so nothing was run.";
  const cancelled = "The run was cancelled before it started.";
  return {
    unavailable,
    current: () => latest,
    dispose() {
      disposed = true;
      latest?.stop();
    },
    async launch(launch, options = {}) {
      if (disposed) return { ok: false, reason: "unavailable", message: closed };
      const refused = unavailable(launch.kind);
      const run = services.run;
      if (refused !== null || run === undefined) return { ok: false, reason: "unavailable", message: refused ?? "" };
      for (const entry of await workspace.saveAll("before-run")) {
        if (!entry.result.ok) {
          return {
            ok: false,
            reason: "save-failed",
            document: entry.document,
            message: `${entry.document} could not be saved (${entry.result.failure.message}), so nothing was run: the run would not use your latest changes.`,
          };
        }
      }
      const dirty = workspace.documents().find((document) => document.getSnapshot().dirty);
      if (dirty !== undefined) {
        const document = dirty.identity.path;
        return { ok: false, reason: "unsaved", document, message: `${document} changed while it was being saved, so nothing was run. Save it and run again.` };
      }
      if (options.isCancelled?.() === true) return { ok: false, reason: "unavailable", message: cancelled };
      const saved = workspace.documents().map((document) => ({ document, snapshot: document.getSnapshot() }));
      let changed: string | null = null;
      // A host may check again after it has answered, while the player loads; the launch is no longer cancellable then.
      let accepted = false;
      const guard = () => {
        if (!accepted && options.isCancelled?.() === true) return platformError("unavailable", cancelled);
        const current = workspace.documents();
        const difference = saved.find(({ document, snapshot }) => !current.includes(document) || document.getSnapshot() !== snapshot);
        const newlyDirty = current.find((document) => document.getSnapshot().dirty);
        changed = difference?.document.identity.path ?? newlyDirty?.identity.path ?? null;
        return changed === null
          ? platformOk(undefined)
          : platformError("unavailable", `${changed} changed while the run was being prepared, so nothing was run. Save it and run again.`);
      };
      const startGuard = {
        check: guard,
        signal: null,
        ...(options.focusPlayer === true ? {
          focusPlayer: true,
          focusOwner: options.focusOwner,
          ...(options.isFocusIntentCurrent === undefined ? {} : { isFocusIntentCurrent: options.isFocusIntentCurrent }),
        } : {}),
      };
      const started = launch.kind === "program" ? await run.startProgram(launch, startGuard) : await run.startGame(launch, startGuard);
      if (!started.ok) {
        if (changed !== null) return { ok: false, reason: "unsaved", document: changed, message: started.error.message };
        return started.error.code === "unavailable"
          ? { ok: false, reason: "unavailable", message: started.error.message }
          : { ok: false, reason: "refused", message: started.error.message };
      }
      if (disposed) {
        started.value.stop();
        return { ok: false, reason: "unavailable", message: closed };
      }
      if (options.isCancelled?.() === true) {
        started.value.stop();
        return { ok: false, reason: "unavailable", message: cancelled };
      }
      accepted = true;
      const previous = latest;
      latest = started.value;
      previous?.stop();
      return { ok: true, handle: started.value };
    },
  };
}
