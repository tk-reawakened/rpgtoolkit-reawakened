import type { FileSystemService, ReadSignal } from "@tk-reawakened/platform-services";
import type { SaveResult } from "./binary-document.ts";
import type { DocumentHistoryStore } from "./document-history.ts";
import { createSceneBuildOwnership, createSceneBuildOwnershipStorage, type SceneBuildCheck } from "./scene-build-ownership.ts";
import type { TerrainSceneDocument } from "./terrain-scene-document.ts";
import { prepareTerrainSceneProject, writePreparedTerrainSceneProject } from "./terrain-scene-project.ts";
import type { SceneInputStateCheck } from "./scene-input-state.ts";

type ConflictReview = (check: SceneBuildCheck) => Promise<readonly string[] | null>;
const reviews = new WeakMap<TerrainSceneDocument, ConflictReview[]>();
/** Adapt the model's subscription to the DOM-free platform read signal. */
function readSavedRevision(document: TerrainSceneDocument, text: string): { readonly signal: ReadSignal; readonly dispose: () => void } {
  let aborted = false;
  const listeners = new Set<() => void>();
  const abort = (): void => {
    if (aborted) return;
    aborted = true;
    for (const listener of listeners) listener();
    listeners.clear();
  };
  const stop = document.subscribe(() => { if (document.getSnapshot().text !== text) abort(); });
  const signal: ReadSignal = {
    get aborted() { return aborted; },
    addEventListener(_type, listener) { listeners.add(listener); },
    removeEventListener(_type, listener) { listeners.delete(listener); },
  };
  return { signal, dispose() { stop(); abort(); } };
}

/** The attached editor presents generated conflicts; a detached document keeps its safe refusal. */
export function registerTerrainSceneConflictReview(document: TerrainSceneDocument, review: ConflictReview): () => void {
  const mounted = reviews.get(document) ?? [];
  mounted.push(review);
  reviews.set(document, mounted);
  return () => {
    const index = mounted.indexOf(review);
    if (index >= 0) mounted.splice(index, 1);
    if (mounted.length === 0 && reviews.get(document) === mounted) reviews.delete(document);
  };
}

/**
 * Called after a build tried to write its outputs, with every output path it planned, whether or not each write
 * succeeded. The workspace uses it to check open documents at those paths, because a host without a file watch (the
 * browser) would otherwise keep showing the bytes it read before the build (#3773).
 */
export type SceneOutputsWritten = (paths: readonly string[]) => Promise<void>;

/** Use the same build for toolbar, shortcut, Save All, close-with-save, and Play. */
export function connectTerrainSceneSave(document: TerrainSceneDocument, fs: FileSystemService, history: DocumentHistoryStore, projectId: string, checkInputState: SceneInputStateCheck, outputsWritten?: SceneOutputsWritten): void {
  const saveSource = document.save.bind(document);
  const ownership = createSceneBuildOwnership({ fs, history, storage: createSceneBuildOwnershipStorage(fs), projectId });
  const path = document.identity.path;
  const failure = (message: string, kind: "write" | "conflict" = "write"): SaveResult => ({ ok: false, failure: { document: path, kind, code: null, message } });
  let pending = Promise.resolve();
  document.save = (reason, options) => {
    const requested = document.getSnapshot();
    const retry = () => failure(`${path} changed during the build. Save again.`);
    const save = pending.then(async (): Promise<SaveResult> => {
      let read: ReturnType<typeof readSavedRevision> | null = null;
      try {
        if (requested.readOnly !== null) return saveSource(reason, options);
        if (document.getSnapshot().text !== requested.text) return retry();
        let text = requested.text;
        if (!requested.dirty) {
          const check = await document.checkExternal();
          if (check === "unknown") return failure(`Could not check ${path} before building.`);
          if (check === "conflict") return failure(`${path} changed on disk. Resolve the source conflict before building.`, "conflict");
          if (check === "reloaded" && !document.getSnapshot().dirty) text = document.getSnapshot().text;
        }
        read = readSavedRevision(document, text);
        const prepared = await prepareTerrainSceneProject({ fs, projectId, signal: read.signal, checkInputState, scenePath: path, sceneText: text, ownership });
        if (!prepared.ok) return failure(prepared.problems.map((problem) => `${problem.path}: ${problem.message}`).join("; "));
        let authorized: readonly string[] = [];
        if (prepared.check.conflicts.length > 0) {
          const approved = await reviews.get(document)?.at(-1)?.(prepared.check);
          if (approved == null) return failure(prepared.check.conflicts.map((conflict) => conflict.message).join("; "), "conflict");
          authorized = approved;
        }
        if (document.getSnapshot().text !== text) return retry();
        const saved = await saveSource(reason, options);
        if (!saved.ok) return saved;
        const written = await writePreparedTerrainSceneProject(prepared, ownership, authorized);
        // The save's result does not depend on this: a document that cannot be checked keeps its own state.
        try { await outputsWritten?.(prepared.built.outputs.map((output) => output.path)); } catch { /* reported by the document's own check */ }
        if (written.ok) return saved;
        const outcomes = written.outcomes.map(({ path: output, message }) => `${output}: ${message}`);
        return failure(`${path} was saved, but its generated outputs are not current: ${[written.message, ...outcomes].join("; ")}`);
      } catch (error) {
        return failure(`Could not build ${path}: ${error instanceof Error ? error.message : String(error)}`);
      }
      finally { read?.dispose(); }
    });
    pending = save.then(() => undefined);
    return save;
  };
}
