import { foldPath } from "@tk-reawakened/core";
import type { AnyDocument } from "./kinds.ts";
import type { DocumentWorkspace, WorkspaceOpenError } from "./workspace.ts";

/**
 * Linked-document visits (story 11.4): an editor follows a link (a board's link to another board, a character's picture)
 * to the document it names, and can come back. A visit remembers where it started. It never changes either document:
 * coming back to an origin that has been closed reopens it from its file and says so, and coming back to one whose file
 * is gone says that and does nothing else.
 */

export interface VisitEntry {
  /** The project-relative path the visit started from. */
  readonly originPath: string;
  /** The project-relative path visited. */
  readonly targetPath: string;
  /** The exact mounted origin view, or `null` for hosts that do not own view identities. */
  readonly originViewKey: string | null;
}

export interface VisitSnapshot {
  /** The visits in progress, the earliest first; the last is the one `returnFromVisit` undoes. */
  readonly stack: readonly VisitEntry[];
  readonly canReturn: boolean;
}

export type VisitResult =
  | { readonly ok: true; readonly document: AnyDocument }
  | { readonly ok: false; readonly error: WorkspaceOpenError };

export type VisitReturnOpenResult =
  | { readonly ok: true; readonly document: AnyDocument }
  /** `originMissing` is true only when the host has confirmed that the origin's file is gone; any other refusal can be tried again. */
  | { readonly ok: false; readonly message: string; readonly originMissing: boolean };

export type VisitReturnOpener = (originPath: string, openDocument: AnyDocument | null) => Promise<VisitReturnOpenResult>;
/** `visit` is the one being returned from; a newer visit can have been recorded meanwhile. */
export type VisitReturnActivator = (document: AnyDocument, visit: VisitEntry) => void | Promise<void>;

export type ReturnResult =
  /** The origin is open again in front. `reopened` is true when it had been closed and was read from its file. */
  | { readonly ok: true; readonly document: AnyDocument; readonly reopened: boolean; readonly message: string | null; readonly originViewKey: string | null }
  /** `origin-lost` uses up the visit; `origin-unavailable` keeps it, so the same return can be tried again. */
  | { readonly ok: false; readonly reason: "nothing-to-return-to" | "origin-lost" | "origin-unavailable"; readonly message: string };

export interface Visits {
  getSnapshot(): VisitSnapshot;
  subscribe(listener: () => void): () => void;
  /**
   * Open `targetPath` (one model per document, so a document already open is the same one) and remember `origin`. A
   * visit to the origin itself, or to a document that is already the latest visit's target from the same origin, is
   * not recorded twice. Hosts with multiple views pass the view that initiated the visit.
   */
  visit(origin: AnyDocument, targetPath: string, originViewKey?: string): Promise<VisitResult>;
  /** Go back to the origin of the latest visit. Hosts may supply an opener and activate the returned view before another return can start. */
  returnFromVisit(openOrigin?: VisitReturnOpener, activateOrigin?: VisitReturnActivator): Promise<ReturnResult>;
  /**
   * Record a visit without opening anything, for a host that opens documents itself (VS Code's workbench opens its own
   * editors). The same rules as `visit` apply to repeats; a visit to the origin itself is not recorded.
   */
  begin(originPath: string, targetPath: string, originViewKey?: string): void;
  /** Take the latest visit off the stack and give it, without opening anything; `null` when there is none. */
  end(): VisitEntry | null;
}

export function createVisits(workspace: DocumentWorkspace): Visits {
  const listeners = new Set<() => void>();
  let stack: readonly VisitEntry[] = [];
  let returning = false;
  let snapshot: VisitSnapshot = { stack, canReturn: false };

  const publish = (next: readonly VisitEntry[]): void => {
    stack = next;
    snapshot = { stack, canReturn: stack.length > 0 && !returning };
    for (const listener of [...listeners]) {
      try {
        listener();
      } catch {
        // A view that cannot update is that view's fault; the snapshot it missed is still current.
      }
    }
  };

  const record = (entry: VisitEntry): void => {
    const last = stack.at(-1);
    const sameOriginAndTarget = last !== undefined
      && foldPath(last.originPath) === foldPath(entry.originPath)
      && foldPath(last.targetPath) === foldPath(entry.targetPath)
      && last.originViewKey === entry.originViewKey;
    if (foldPath(entry.originPath) !== foldPath(entry.targetPath) && !sameOriginAndTarget) publish([...stack, entry]);
  };
  const consume = (entry: VisitEntry): boolean => {
    const index = stack.indexOf(entry);
    if (index < 0) return false;
    publish(index === stack.length - 1
      ? stack.slice(0, -1)
      : [...stack.slice(0, index), ...stack.slice(index + 1)]);
    return true;
  };

  return {
    getSnapshot: () => snapshot,
    subscribe(listener) {
      listeners.add(listener);
      return () => void listeners.delete(listener);
    },
    async visit(origin, targetPath, originViewKey) {
      const opened = await workspace.open(targetPath);
      if (!opened.ok) return opened;
      record({ originPath: origin.identity.path, targetPath: opened.document.identity.path, originViewKey: originViewKey ?? null });
      return { ok: true, document: opened.document };
    },
    begin(originPath, targetPath, originViewKey) {
      record({ originPath, targetPath, originViewKey: originViewKey ?? null });
    },
    end() {
      if (returning) return null;
      const entry = stack.at(-1);
      if (entry === undefined) return null;
      publish(stack.slice(0, -1));
      return entry;
    },
    async returnFromVisit(openOrigin, activateOrigin) {
      if (returning) return { ok: false, reason: "nothing-to-return-to", message: "A linked-board return is already in progress." };
      const entry = stack.at(-1);
      if (entry === undefined) return { ok: false, reason: "nothing-to-return-to", message: "There is no visit to return from." };
      returning = true;
      publish(stack);
      try {
        const open = workspace.documents().find((document) => foldPath(document.identity.path) === foldPath(entry.originPath));
        if (openOrigin !== undefined) {
          let result: VisitReturnOpenResult;
          try {
            result = await openOrigin(entry.originPath, open ?? null);
          } catch (error) {
            result = { ok: false, message: error instanceof Error ? error.message : String(error), originMissing: false };
          }
          if (!result.ok) {
            if (!result.originMissing) {
              return { ok: false, reason: "origin-unavailable", message: `${entry.originPath} could not be returned to (${result.message}). Nothing was changed; you can try again.` };
            }
            consume(entry);
            return { ok: false, reason: "origin-lost", message: `${entry.originPath} could not be returned to (${result.message}). Nothing was changed.` };
          }
          await activateOrigin?.(result.document, entry);
          consume(entry);
          const reopened = open === undefined;
          return {
            ok: true,
            document: result.document,
            reopened,
            message: reopened
              ? `${entry.originPath} had been closed, so it was opened again from its file. Edits that were not saved before it closed are not in it.`
              : null,
            originViewKey: entry.originViewKey,
          };
        }
        if (open !== undefined) {
          await activateOrigin?.(open, entry);
          consume(entry);
          return { ok: true, document: open, reopened: false, message: null, originViewKey: entry.originViewKey };
        }
        // The origin was closed while the visit was open. Reopen it from its file: this reads, and changes nothing.
        const reopened = await workspace.open(entry.originPath);
        if (!reopened.ok) {
          consume(entry);
          const why = reopened.error.kind === "read" ? reopened.error.error.message : reopened.error.kind === "format" ? reopened.error.error.message : reopened.error.message;
          return {
            ok: false,
            reason: "origin-lost",
            message: `${entry.originPath} is no longer open and could not be opened again (${why}). Nothing was changed.`,
          };
        }
        await activateOrigin?.(reopened.document, entry);
        consume(entry);
        return {
          ok: true,
          document: reopened.document,
          reopened: true,
          message: `${entry.originPath} had been closed, so it was opened again from its file. Edits that were not saved before it closed are not in it.`,
          originViewKey: entry.originViewKey,
        };
      } finally {
        returning = false;
        publish(stack);
      }
    },
  };
}
