import {
  acceptIgnoreOffer,
  defineCommands,
  diffLines,
  HISTORY_COMMANDS,
  ignoreOffer,
  kindForPath,
  textOf,
  type AnyDocument,
  type CheckpointEntry,
  type CheckpointGroup,
  type DocumentHistoryEntry,
  type DocumentWorkspace,
  type GroupRestoreReport,
  type HistoryCommandContext,
  type HistoryUsage,
  type IgnoreOffer,
  type ThinningCandidate,
  type UncoveredFile,
} from "@tk-reawakened/editor-model";
import type { FileSystemService, ScmCommit, ScmComparison, ScmFileStatus, ScmPreview, ScmService } from "@tk-reawakened/platform-services";
import type { JSX } from "preact";
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "preact/hooks";
import { commandPart } from "./command-id.ts";
import { CommandButton, CommandScope, useEditorCommands } from "./command-scope.tsx";
import type { ViewHandle } from "./mount.ts";
import { originalCurationOwner, type OpenCurationReview } from "./curation-history.ts";

export interface DocumentHistoryViewProps {
  readonly workspace: DocumentWorkspace;
  readonly scm?: ScmService;
  readonly projectName?: string;
  /** The project's files, for the ignore offer. */
  readonly files: Pick<FileSystemService, "list" | "read" | "write">;
  /** The document in front; the Document timeline follows it. */
  readonly activePath: string | null;
  /** Mount the view of a document's kind into an element: the host's own mount, so a preview is the same editor (D12.10 item 13). */
  readonly mountPreview?: (element: HTMLElement, document: AnyDocument) => ViewHandle | Promise<ViewHandle>;
  /** Whether the ignore offer may be shown (the `history.offerIgnore` setting); shown when absent. */
  readonly offerIgnore?: () => Promise<boolean>;
  /** The user chose never to be asked again. */
  readonly onNeverOfferIgnore?: () => void;
  /** Opens the shared curator bound to the original game, not the currently focused one. */
  readonly openCurationReview?: OpenCurationReview | null;
}

type Tab = "document" | "project" | "checkpoints" | "source-control";

const KIB = 1024;
const MIB = KIB * KIB;

function sizeText(bytes: number): string {
  return bytes >= MIB ? `${(bytes / MIB).toFixed(1)} MiB` : bytes >= KIB ? `${(bytes / KIB).toFixed(1)} KiB` : `${bytes} bytes`;
}

const REASON_LABEL: Readonly<Record<DocumentHistoryEntry["reason"], string>> = {
  auto: "autosave",
  manual: "saved",
  "before-run": "before a run",
  "before-restore": "before a restore",
  "before-conflict-resolution": "before resolving a conflict",
  "before-delete": "before a delete",
  "before-wizard": "before a wizard",
  checkpoint: "checkpoint",
};

function entryLabel(entry: DocumentHistoryEntry, withPath: boolean): string {
  const merged = entry.merged !== undefined && entry.merged > 1 ? ` · ${entry.merged} saves merged` : "";
  return `${new Date(entry.savedAt).toLocaleString()} · ${withPath ? `${entry.path} · ` : ""}${REASON_LABEL[entry.reason]} · ${sizeText(entry.size)}${merged}${entry.groupId === null ? "" : " · in a group"}`;
}

/** Whether restoring this group acts on the file. A restore's own group also lists the files it left alone. */
const groupActsOn = (group: CheckpointGroup, file: CheckpointGroup["files"][number]): boolean =>
  group.reason !== "before-restore" || file.status === "written";

/** Whether the file was absent at the moment the group holds, so restoring the group removes it. */
const wasAbsent = (group: CheckpointGroup, file: CheckpointGroup["files"][number]): boolean =>
  groupActsOn(group, file) && (group.reason === "named" ? file.after : file.before) === null;

/** The outcomes that need no word when the report is not shown: the file is as the creator asked. */
const SETTLED: ReadonlySet<GroupRestoreReport["files"][number]["result"]> = new Set(["restored", "already-as-wanted"]);

/** Each distinct reason a file was not restored once, naming the files it applies to. */
function unrestoredTexts(report: GroupRestoreReport): readonly string[] {
  const paths = new Map<string, string[]>();
  for (const file of report.files) {
    if (SETTLED.has(file.result)) continue;
    const message = file.message ?? (file.result === "failed" ? "Restore failed." : `${file.result.replace(/-/g, " ")}.`);
    paths.set(message, [...(paths.get(message) ?? []), ...(file.path === "" || message.includes(file.path) ? [] : [file.path])]);
  }
  return [...paths].map(([message, files]) => files.length === 0 ? message : `${files.join(", ")}: ${message}`);
}

/** What restoring a checkpoint does: it covers every file listed, and a file that did not exist then is removed. */
function groupConsequence(group: CheckpointGroup): string {
  const files = group.files.filter((file) => groupActsOn(group, file));
  const removed = files.filter((file) => wasAbsent(group, file)).length;
  const restored = files.length - removed;
  const count = (files: number): string => `${files} file${files === 1 ? "" : "s"}`;
  const parts = [...(restored > 0 ? [`restores ${count(restored)}`] : []), ...(removed > 0 ? [`removes ${count(removed)}`] : [])];
  return `Whole checkpoint: ${parts.length === 0 ? "no files" : parts.join(", ")}`;
}

/** A read-only view of the same editor over saved bytes. It is mounted by the host and disposed with this pane. */
function PreviewPane({ workspace, path, bytes, description, mountPreview, label }: {
  readonly workspace: DocumentWorkspace;
  readonly path: string;
  readonly bytes: Uint8Array;
  readonly description: string;
  readonly mountPreview: (element: HTMLElement, document: AnyDocument) => ViewHandle | Promise<ViewHandle>;
  readonly label: string;
}) {
  const element = useRef<HTMLDivElement>(null);
  const [problem, setProblem] = useState<string | null>(null);
  useEffect(() => {
    const target = element.current;
    if (target === null) return undefined;
    const opened = workspace.openHistoryPreview(path, bytes, description);
    if (!opened.ok) { setProblem(opened.message); return undefined; }
    setProblem(null);
    let cancelled = false;
    let handle: ViewHandle | null = null;
    void Promise.resolve().then(() => mountPreview(target, opened.document)).then((mounted) => {
      if (cancelled) mounted.dispose();
      else handle = mounted;
    }).catch((error: unknown) => setProblem(error instanceof Error ? error.message : String(error)));
    return () => {
      cancelled = true;
      handle?.dispose();
    };
  }, [workspace, path, bytes, description, mountPreview]);
  return <section class="tkr-history-preview" aria-label={label}>
    <h3>{label}</h3>
    {problem === null ? null : <p role="alert">{problem}</p>}
    <div ref={element} class="tkr-history-preview-editor" />
  </section>;
}

interface ReportCommandContext {
  deleteUncertain(path: string): void;
}

function ReportList({ report, onDeleteUncertain }: {
  readonly report: GroupRestoreReport;
  readonly onDeleteUncertain: (path: string) => void;
}) {
  const failed = report.files.filter((file) => file.result === "failed").map((file) => file.path);
  // "Delete it anyway" acts on one listed file, so each such file has its own declared command and the row's button
  // dispatches it (ADR 0038).
  const definitions = useMemo(() => report.files
    .filter((file) => file.result === "kept-uncertain")
    .map((file) => ({
      id: `history.deleteUncertain.${commandPart(file.path)}`,
      label: `Delete ${file.path === "" ? "the checkpoint record" : file.path} anyway`,
      description: "Remove this uncertain restore record from history. The file itself is left as it is on disk.",
      category: "Edit" as const,
      run: (context: ReportCommandContext) => context.deleteUncertain(file.path),
    })), [report.files, onDeleteUncertain]);
  const commands = useEditorCommands(useMemo(() => defineCommands(definitions), [definitions]), { deleteUncertain: onDeleteUncertain });
  return <CommandScope commands={commands} as="section" class="tkr-history-report" aria-label="Restore report">
    <h3>Restore report</h3>
    <ul>{report.files.map((file) => <li key={`${file.path}:${file.result}`} data-result={file.result}>
      <strong>{file.path === "" ? "Checkpoint" : file.path}</strong>: {file.result.replace(/-/g, " ")}{file.message === undefined ? "" : ` — ${file.message}`}
      {file.result === "kept-uncertain" && <CommandButton command={`history.deleteUncertain.${commandPart(file.path)}`}>Delete it anyway</CommandButton>}
    </li>)}</ul>
    <p>Each file is restored on its own; nothing here is all-or-nothing.</p>
    {failed.length > 0 && <CommandButton command="history.retryFailed">Retry the files that failed</CommandButton>}
    {report.restoreGroupId !== null && <CommandButton command="history.undoRestore">Undo this restore</CommandButton>}
  </CommandScope>;
}

/** Document and project timelines, checkpoint groups, read-only previews of the same editor, compare, restore, usage and thinning (ADR 0022 D12). */
export function DocumentHistoryView({ workspace, files, activePath, mountPreview, offerIgnore, onNeverOfferIgnore, openCurationReview = null, scm, projectName }: DocumentHistoryViewProps) {
  const store = workspace.history;
  const [tab, setTab] = useState<Tab>("document");
  const [version, setVersion] = useState(0);
  const [entries, setEntries] = useState<readonly DocumentHistoryEntry[]>([]);
  const [loadedTimeline, setLoadedTimeline] = useState<{ readonly store: typeof store; readonly tab: Tab; readonly path: typeof activePath; readonly version: number } | null>(null);
  const [groups, setGroups] = useState<readonly CheckpointEntry[]>([]);
  const [usage, setUsage] = useState<HistoryUsage | null>(null);
  const [uncovered, setUncovered] = useState<readonly UncoveredFile[]>([]);
  const [plan, setPlan] = useState<readonly ThinningCandidate[] | null>(null);
  const [selected, setSelected] = useState<string | null>(null);
  const [groupPath, setGroupPath] = useState<string | null>(null);
  const [compareWith, setCompareWith] = useState<string>("none");
  const [shown, setShown] = useState<{ readonly path: string; readonly bytes: Uint8Array; readonly description: string } | null>(null);
  const [other, setOther] = useState<{ readonly path: string; readonly bytes: Uint8Array; readonly description: string } | null>(null);
  const [armed, setArmed] = useState<"restore" | "delete" | null>(null);
  const [report, setReport] = useState<GroupRestoreReport | null>(null);
  const [{ text: status }, setStatusLine] = useState<{ readonly text: string; readonly problem: boolean }>({ text: "", problem: false });
  const [checkpointName, setCheckpointName] = useState("");
  const [offer, setOffer] = useState<IgnoreOffer>({ offer: false });
  const [problems, setProblems] = useState(store.problems());
  const reload = (): void => setVersion((current) => current + 1);
  /** An instruction or a result: it stays until something newer is said. */
  const setStatus = (text: string): void => setStatusLine({ text, problem: false });
  /** Something that went wrong with what is chosen now: it goes when something else is chosen. */
  const sayProblem = (text: string): void => setStatusLine({ text, problem: true });
  const say = (error: unknown): void => sayProblem(error instanceof Error ? error.message : String(error));
  const clearProblem = (): void => setStatusLine((line) => line.problem ? { text: "", problem: false } : line);
  // Each selection, or clearing of one, starts a new turn. Work that finishes in a later turn must not show or arm
  // anything, because the version it was started for is no longer the one on screen.
  const turn = useRef(0);
  /** The same for the pictures alone: another file or comparison of the same selection replaces the last one asked for. */
  const previewTurn = useRef(0);
  /** Report a problem of work begun in `started`; once something else is chosen, it says what it is about. */
  const sayAbout = (started: number, subject: string, error: unknown): void => {
    const text = error instanceof Error ? error.message : String(error);
    sayProblem(started === turn.current || text.includes(subject) ? text : `${subject}: ${text}`);
  };
  const actions = useRef<HTMLDivElement>(null);
  const clearSelection = (): void => {
    turn.current += 1;
    previewTurn.current += 1;
    setSelected(null);
    setShown(null);
    setOther(null);
    setCompareWith("none");
    setGroupPath(null);
    setArmed(null);
    setReport(null);
  };
  // The Document timeline follows the document in front, so a version chosen for the last document goes with it. The
  // Project and Checkpoints lists do not change, so their selection stays, but a confirmation never carries over.
  // It runs before paint, so no action can reach the old version from the new document.
  const previousPath = useRef(activePath);
  useLayoutEffect(() => {
    if (previousPath.current === activePath) return;
    previousPath.current = activePath;
    if (tab === "document") { clearSelection(); setStatus(""); }
    else setArmed(null);
  }, [activePath, tab]);

  useEffect(() => store.subscribe(() => { setProblems(store.problems()); reload(); }), [store]);
  useEffect(() => {
    let live = true;
    void (async () => {
      try {
        await store.reload();
        const [timeline, groupResult, used, notKept] = await Promise.all([
          tab === "project" ? store.projectTimeline() : activePath === null ? Promise.resolve([]) : store.documentTimeline(activePath),
          workspace.checkpoints.list(),
          store.usage(),
          store.uncovered(),
        ]);
        if (!groupResult.ok) throw new Error(groupResult.error.message);
        const groupList = groupResult.value;
        if (!live) return;
        setEntries([...timeline].reverse());
        setGroups([...groupList].reverse());
        setUsage(used);
        setUncovered(notKept);
        setProblems(store.problems());
        setLoadedTimeline({ store, tab, path: activePath, version });
      } catch (error) { if (live) say(error); }
    })();
    return () => { live = false; };
  }, [store, tab, activePath, version]);
  useEffect(() => {
    let live = true;
    void (async () => {
      const allowed = offerIgnore === undefined ? true : await offerIgnore();
      const result = allowed ? await ignoreOffer(files) : { offer: false as const };
      if (live) setOffer(result);
    })();
    return () => { live = false; };
  }, [files, offerIgnore, version]);

  const choose = async (id: string): Promise<void> => {
    clearSelection();
    setSelected(id);
    // Cleared now, not when the preview arrives: by then the line can hold the result of an earlier restore. In
    // Checkpoints it can hold the instruction to choose this very checkpoint, so it stays.
    if (tab !== "checkpoints") setStatus("");
    else clearProblem();
    const started = turn.current;
    try {
      if (tab === "checkpoints") {
        const entry = groups.find((candidate) => candidate.id === id);
        const group = entry !== undefined && "files" in entry ? entry : undefined;
        if (group === undefined) { sayProblem(entry !== undefined && "error" in entry ? entry.error : "That checkpoint is unavailable."); return; }
        const first = group.files.find((file) => (group.reason === "named" ? file.after : file.before) !== null)?.path ?? null;
        setGroupPath(first);
        if (first !== null) await showGroupFile(group, first);
        return;
      }
      const preview = await store.preview(id);
      if (started !== turn.current) return;
      if (preview === null) { sayProblem("That history entry no longer exists."); return; }
      setShown({ path: preview.entry.path, bytes: preview.bytes, description: new Date(preview.entry.savedAt).toLocaleString() });
    } catch (error) { if (started === turn.current) say(error); }
  };
  const showGroupFile = async (group: CheckpointGroup, path: string): Promise<void> => {
    const started = ++previewTurn.current;
    setGroupPath(path);
    setArmed(null);
    setShown(null);
    clearProblem();
    try {
      const result = await workspace.checkpoints.preview(group.id, path, group.reason === "named" ? "after" : "before");
      if (started !== previewTurn.current) return;
      if (!result.ok) throw new Error(result.error.message);
      const preview = result.value;
      setShown(preview === null ? null : { path, bytes: preview.bytes, description: `${group.name ?? group.reason}, ${new Date(group.time).toLocaleString()}` });
    } catch (error) { if (started === previewTurn.current) say(error); }
  };
  const compare = async (target: string): Promise<void> => {
    const started = ++previewTurn.current;
    setCompareWith(target);
    setOther(null);
    clearProblem();
    if (target === "none" || shown === null) return;
    try {
      if (target === "current") {
        const read = await files.read(shown.path);
        if (started !== previewTurn.current) return;
        if (!read.ok) { sayProblem(`The current file could not be read: ${read.error.message}`); return; }
        setOther({ path: shown.path, bytes: read.value, description: "the file as it is now" });
        return;
      }
      const preview = await store.preview(target);
      if (started !== previewTurn.current) return;
      if (preview !== null) setOther({ path: preview.entry.path, bytes: preview.bytes, description: new Date(preview.entry.savedAt).toLocaleString() });
    } catch (error) { if (started === previewTurn.current) say(error); }
  };

  const openReview = async (started: number, subject: string, ...[owner, request]: Parameters<OpenCurationReview>): Promise<void> => {
    if (openCurationReview === null) throw new Error("This history replacement requires the original game's Tileset Curator.");
    const problem = await openCurationReview(owner, request);
    if (problem === null) {
      // A review opened for an earlier selection leaves this selection's own report and status alone.
      if (started === turn.current) { setStatus(""); setReport(null); }
      reload();
    } else sayAbout(started, subject, problem);
  };
  const finishRestore = async (result: Promise<GroupRestoreReport>, timelineId: string | null, subject: string, started = turn.current): Promise<void> => {
    try {
      const outcome = await result;
      // The report's Undo and Retry act on this restore, so it is not shown beside another selection. The restore is
      // still in Checkpoints, where it can be undone.
      if (started === turn.current) setReport(outcome);
      const protection = outcome.files.find((file) => file.result === "curation-review-required");
      if (protection?.result === "curation-review-required" && openCurationReview !== null) {
        if (timelineId !== null) {
          await openReview(started, protection.path, originalCurationOwner(protection.path, protection.curationGroups), { action: "history-review", source: { kind: "timeline", entryId: timelineId } });
        } else {
          setStatus(`Nothing was restored. Select ${protection.path} in the checkpoint and confirm Restore to review that path in the curator.`);
        }
        return;
      }
      const finished = outcome.restoreGroupId === null ? "Nothing was restored." : "Restore finished. It was recorded as its own group, so it can be undone.";
      // Without the report on screen, the status is the only place a failure can be read.
      const failures = started === turn.current ? [] : unrestoredTexts(outcome);
      setStatus([finished, ...failures].join(" "));
      reload();
    } catch (error) { sayAbout(started, subject, error); }
    finally { if (started === turn.current) setArmed(null); }
  };
  /** What a problem with this checkpoint is about, in words the list shows. */
  const checkpointLabel = (id: string): string => {
    const group = groups.find((entry) => entry.id === id);
    if (group === undefined || !("files" in group)) return "Checkpoint";
    if (group.name !== null) return `Checkpoint ${group.name}`;
    return `${group.restores === null ? "Checkpoint" : "Restore"} ${new Date(group.time).toLocaleString()}`;
  };
  const restoreGroup = async (id: string, path: string | null, only: readonly string[] | null = null, deletePaths: readonly string[] | null = null): Promise<void> => {
    const started = turn.current;
    const subject = checkpointLabel(id);
    try {
      if (openCurationReview !== null) {
        const listed = await workspace.checkpoints.list();
        if (!listed.ok) throw new Error(listed.error.message);
        const group = listed.value.find((entry): entry is CheckpointGroup => entry.id === id && "files" in entry);
        if (group?.schema === 4 && group.curationOwner !== null) {
          await openReview(started, subject, group.curationOwner, { action: "recover", groupId: id, mode: "inverse", repairPaths: [], adoptPaths: [] });
          return;
        }
        if (path !== null && group?.files.some((file) => file.path === path) === true) {
          const protection = await workspace.checkpoints.curationProtection(path);
          if (!protection.ok) throw new Error(protection.error.message);
          if (protection.value !== null) {
            await openReview(started, path, originalCurationOwner(path, protection.value.groups), { action: "history-review", source: { kind: "checkpoint", groupId: id, path } });
            return;
          }
        }
      }
      await finishRestore(workspace.restoreHistoryGroup(id, {
        ...(only === null ? {} : { only }),
        ...(deletePaths === null ? {} : { deleteUncertain: deletePaths }),
      }), null, subject, started);
    } catch (error) { sayAbout(started, subject, error); }
    finally { if (started === turn.current) setArmed(null); }
  };
  const entryPath = (id: string): string => entries.find((entry) => entry.id === id)?.path ?? "History entry";
  const restore = (): void => {
    if (selected === null) return;
    if (armed !== "restore") { setArmed("restore"); return; }
    if (tab === "checkpoints") void restoreGroup(selected, groupPath);
    else void finishRestore(workspace.restoreHistoryEntry(selected), selected, entryPath(selected));
  };
  const retryFailed = (): void => retry(report?.files.filter((file) => file.result === "failed").map((file) => file.path) ?? []);
  const retry = (paths: readonly string[]): void => {
    if (selected === null) return;
    if (tab === "checkpoints") void restoreGroup(selected, paths.length === 1 ? paths[0]! : null, paths);
    else void finishRestore(workspace.restoreHistoryEntry(selected), selected, entryPath(selected));
  };
  const deleteUncertain = (path: string): void => { if (selected !== null) void restoreGroup(selected, path, [path], [path]); };
  const undoRestore = (): void => { if (report?.restoreGroupId != null) void restoreGroup(report.restoreGroupId, null); };

  const createCheckpoint = async (): Promise<void> => {
    try {
      const group = await workspace.createNamedCheckpoint(checkpointName);
      const skipped = group.uncovered.length;
      setStatus(`Checkpoint “${group.name ?? "Checkpoint"}” saved: ${group.files.length} file${group.files.length === 1 ? "" : "s"} kept${skipped === 0 ? "" : `, ${skipped} not kept by history (listed under the checkpoint)`}.`);
      setCheckpointName("");
      showTimeline("checkpoints");
      reload();
    } catch (error) { say(error); }
  };
  const remove = async (): Promise<void> => {
    if (selected === null) return;
    if (armed !== "delete") { setArmed("delete"); return; }
    const started = turn.current;
    const subject = tab === "checkpoints" ? checkpointLabel(selected) : entryPath(selected);
    try {
      if (tab === "checkpoints") {
        const removed = await workspace.checkpoints.deleteGroup(selected);
        if (!removed.ok) throw new Error(removed.error.message);
      } else await store.deleteEntry(selected);
      if (started === turn.current) clearSelection();
      setStatus("Deleted from history."); reload();
    } catch (error) { sayAbout(started, subject, error); }
  };
  const thin = async (): Promise<void> => {
    if (plan === null) return;
    try {
      const freed = await store.thin(plan.map((candidate) => candidate.entry.id));
      setStatus(`Thinned ${plan.length} autosave entr${plan.length === 1 ? "y" : "ies"}; ${sizeText(freed)} freed.`);
      setPlan(null);
      reload();
    } catch (error) { say(error); }
  };
  const acceptOffer = async (): Promise<void> => {
    const result = await acceptIgnoreOffer(files);
    if (result.ok) setStatus("Added .tkr-history/ to .gitignore.");
    else sayProblem(result.message);
    reload();
  };

  const showTimeline = (next: Tab): void => { setTab(next); clearSelection(); clearProblem(); };
  // Cancel removes its own button, so focus goes back to the action that asked.
  const cancelConfirmation = (): void => {
    const asked = armed === "delete" ? "history.deleteSelected" : "history.restoreSelected";
    const focused = document.activeElement;
    setArmed(null);
    if (focused === null || focused === document.body || actions.current?.contains(focused) === true) {
      actions.current?.querySelector<HTMLElement>(`[data-command="${asked}"]`)?.focus();
    }
  };
  const commands = useEditorCommands<HistoryCommandContext>(HISTORY_COMMANDS, {
    timeline: tab === "source-control" ? "document" : tab,
    hasSelection: selected !== null,
    armed,
    overWarning: usage?.overWarning === true,
    thinningCount: plan === null ? null : plan.length,
    ignoreOffered: offer.offer,
    canNeverOfferIgnore: onNeverOfferIgnore !== undefined,
    failedInReport: report === null ? null : report.files.filter((file) => file.result === "failed").length,
    canUndoRestore: report?.restoreGroupId != null,
    showTimeline,
    restoreSelected: restore,
    deleteSelected: () => void remove(),
    cancelConfirmation,
    createCheckpoint: () => void createCheckpoint(),
    showThinning: () => void store.thinningPlan().then(setPlan, say),
    thin: () => void thin(),
    keepEverything: () => setPlan(null),
    acceptIgnore: () => void acceptOffer(),
    dismissIgnore: () => setOffer({ offer: false }),
    neverOfferIgnore: () => { onNeverOfferIgnore?.(); setOffer({ offer: false }); },
    retryFailed,
    undoRestore,
  });

  const selectedEntry = tab === "checkpoints" ? groups.find((group) => group.id === selected) : undefined;
  const selectedGroup = selectedEntry !== undefined && "files" in selectedEntry ? selectedEntry : undefined;
  // The last timeline stays in `entries` until the next one loads. The Document list must not offer its rows meanwhile,
  // because they can belong to another document; the Project list holds every document, so any row is right there.
  const entriesCurrent = tab !== "document" || (loadedTimeline?.store === store && loadedTimeline.tab !== "project" && loadedTimeline.path === activePath);
  const rows = tab === "checkpoints" ? groups : entriesCurrent ? entries : [];
  const groupCount = groups.filter((entry) => "files" in entry).length;
  // A line diff is offered only for a registered text kind; a binary board or tileset is compared as pictures (D12.10 item 13).
  const isText = (path: string): boolean => {
    const storage = kindForPath(path)?.storage;
    return storage === "program-text" || storage === "native-text";
  };
  const textKinds = shown !== null && other !== null && isText(shown.path) && isText(other.path);
  const sameText = textKinds ? [textOf(shown!.bytes), textOf(other!.bytes)] as const : null;
  const diff = sameText !== null && sameText[0] !== null && sameText[1] !== null ? diffLines(sameText[0], sameText[1]) : null;
  const lineDiff = diff;
  const tooLarge = sameText !== null && sameText[0] !== null && sameText[1] !== null && diff === null;
  const comparable = tab === "checkpoints" || tab === "source-control" ? [] : entries.filter((entry) => entry.id !== selected && shown !== null && entry.path === shown.path);

  return <CommandScope commands={commands} as="section" class="tkr-history" aria-label="Document history">
    <h2>Document history</h2>
    {store.location.kind === "session-memory" && <p role="status">Session-only history</p>}
    {problems.length > 0 && <ul role="alert" aria-label="History problems">{problems.map((problem, position) => <li key={position}>{problem.message}</li>)}</ul>}
    {usage?.overWarning === true && <div role="alert" class="tkr-history-warning">
      <p>This project's history is larger than {sizeText(usage.warnBytes)}. Nothing has been removed.</p>
      {plan === null
        ? <CommandButton command="history.showThinning">Show what could be thinned</CommandButton>
        : <div>
          <p>{plan.length === 0 ? "No autosave entry is old enough to thin yet." : `${plan.length} autosave entr${plan.length === 1 ? "y" : "ies"} older than the floor can be removed, freeing ${sizeText(plan.reduce((total, candidate) => total + candidate.frees, 0))}. Saves you made yourself, group records and checkpoints are never in this list.`}</p>
          {plan.length > 0 && <CommandButton command="history.thin">Remove these {plan.length} entries</CommandButton>}
          <CommandButton command="history.keepEverything">Keep everything</CommandButton>
        </div>}
    </div>}
    {offer.offer && <div role="region" aria-label="Git ignore offer">
      <p>This project is a Git repository. Add <code>{offer.line}</code> to <code>{offer.file}</code> so history is not committed? Nothing is written unless you accept.</p>
      <CommandButton command="history.acceptIgnore">Add the line</CommandButton>
      <CommandButton command="history.dismissIgnore">Not now</CommandButton>
      {onNeverOfferIgnore !== undefined && <CommandButton command="history.neverOfferIgnore">Don't ask again</CommandButton>}
    </div>}
    <nav aria-label="History timelines">
      <CommandButton command="history.showDocumentTimeline" aria-pressed={tab === "document"}>Document</CommandButton>
      <CommandButton command="history.showProjectTimeline" aria-pressed={tab === "project"}>Project</CommandButton>
      <CommandButton command="history.showCheckpoints" aria-pressed={tab === "checkpoints"}>Checkpoints</CommandButton>
      {scm === undefined ? null : <button type="button" data-editor-commands="exclude" aria-pressed={tab === "source-control"} onClick={() => showTimeline("source-control")}>Source Control</button>}
    </nav>
    {tab !== "source-control" && <form onSubmit={(event) => { event.preventDefault(); commands.execute("history.createCheckpoint"); }}>
      <label>Checkpoint name <input type="text" value={checkpointName} onInput={(event) => setCheckpointName((event.currentTarget as HTMLInputElement).value)} /></label>
      <CommandButton command="history.createCheckpoint">Create project checkpoint</CommandButton>
    </form>}
    {tab === "source-control" && scm !== undefined
      ? <SourceControlPanel scm={scm} projectName={projectName ?? "selected folder"} workspace={workspace} activePath={activePath} {...(mountPreview === undefined ? {} : { mountPreview })} />
      : <>
    {tab === "document" && activePath === null ? <p>No document open</p>
      : rows.length === 0 && problems.length === 0 && loadedTimeline?.store === store && loadedTimeline.tab === tab
        && loadedTimeline.path === activePath && loadedTimeline.version === version && <p>No versions yet</p>}
    <ol aria-label="History entries">{rows.map((row) => <li key={row.id}>
      <button type="button" data-editor-commands="exclude" aria-pressed={selected === row.id} onClick={() => void choose(row.id)}>
        {"files" in row
          ? `${new Date(row.time).toLocaleString()} · ${row.name ?? "Checkpoint"} · ${row.reason === "named" ? "named checkpoint" : row.restores === null ? "operation group" : "restore"} · ${row.files.length} files${row.uncovered.length === 0 ? "" : ` · ${row.uncovered.length} not kept`}`
          : "error" in row ? `Unavailable checkpoint ${row.id}: ${row.error}` : entryLabel(row, tab === "project")}
      </button>
    </li>)}</ol>
    {selectedGroup !== undefined && <section aria-label="Checkpoint contents">
      <h3>{selectedGroup.name ?? selectedGroup.reason}</h3>
      <ul>{selectedGroup.files.map((file) => <li key={file.path}>
        <button type="button" data-editor-commands="exclude" aria-pressed={groupPath === file.path} onClick={() => void showGroupFile(selectedGroup, file.path)}>{file.path}{wasAbsent(selectedGroup, file) ? " (did not exist)" : ""}</button>
        {` · ${file.status.replace(/-/g, " ")}`}
      </li>)}</ul>
      {selectedGroup.uncovered.length > 0 && <div><p>History does not keep these files, so they cannot be restored:</p>
        <ul>{selectedGroup.uncovered.map((item) => <li key={item.path}>{item.path} ({item.reason === "size" ? `larger than history keeps, ${sizeText(item.size)}` : "a type history does not keep"})</li>)}</ul></div>}
    </section>}
    {selected !== null && <div ref={actions} class="tkr-history-actions">
      <CommandButton command="history.restoreSelected">{armed === "restore" ? "Confirm restore" : tab === "checkpoints" ? "Restore this group" : "Restore this version"}</CommandButton>
      <CommandButton command="history.deleteSelected">{armed === "delete" ? "Confirm delete" : "Delete from history"}</CommandButton>
      {armed !== null && <CommandButton command="history.cancelConfirmation">Cancel</CommandButton>}
      {selectedGroup !== undefined && <span data-history-consequence>{groupConsequence(selectedGroup)}</span>}
    </div>}
    {shown !== null && mountPreview !== undefined && <div class="tkr-history-compare">
      <PreviewPane workspace={workspace} path={shown.path} bytes={shown.bytes} description={shown.description} mountPreview={mountPreview} label={`Saved version of ${shown.path}`} />
      {other !== null && <PreviewPane workspace={workspace} path={other.path} bytes={other.bytes} description={other.description} mountPreview={mountPreview} label={`Compared with ${other.description}`} />}
    </div>}
    {shown !== null && mountPreview === undefined && <p>This host cannot show a saved version in the editor, so only restore is available.</p>}
    {shown !== null && tab !== "checkpoints" && <label>Compare with{" "}
      <select aria-label="Compare with" value={compareWith} onChange={(event) => void compare((event.currentTarget as HTMLSelectElement).value)}>
        <option value="none">Nothing</option>
        <option value="current">The file as it is now</option>
        {comparable.map((entry) => <option key={entry.id} value={entry.id}>{entryLabel(entry, false)}</option>)}
      </select>
    </label>}
    {tooLarge && <p role="status">These two versions are too large to compare line by line. Each is shown in the editor above.</p>}
    {lineDiff !== null && <pre aria-label="Line comparison">{lineDiff.map((line, position) => <div key={position} data-change={line.kind}>{line.kind === "added" ? "+ " : line.kind === "removed" ? "- " : "  "}{line.text}</div>)}</pre>}
    {report !== null && <ReportList report={report} onDeleteUncertain={deleteUncertain} />}
    {uncovered.length > 0 && <details><summary>{uncovered.length} saved file{uncovered.length === 1 ? "" : "s"} history does not keep</summary>
      <ul>{uncovered.map((item) => <li key={item.path}>{item.path} — {item.reason === "size" ? `larger than history keeps (${sizeText(item.size)})` : "a type history does not keep"}</li>)}</ul></details>}
    {status !== "" && <p role="status">{status}</p>}
    </>}
    <details>
      <summary>Storage details</summary>
      <p data-history-location={store.location.kind}>{store.location.description}</p>
      {usage !== null && <p data-history-usage>{usage.entries} entries, {groupCount} groups, {usage.distinctContents} distinct timeline versions, {sizeText(usage.bytes)} used; the warning is at {sizeText(usage.warnBytes)}.</p>}
    </details>
  </CommandScope>;
}

interface SourceControlCommandContext {
  readonly files: readonly ScmFileStatus[];
  readonly message: string;
  readonly refreshing: boolean;
  readonly refresh: () => Promise<void>;
  readonly showPreview: (path: string) => Promise<void>;
  readonly stage: (path: string) => Promise<void>;
  readonly commit: () => Promise<void>;
}

function SourceControlPanel({ scm, projectName, workspace, activePath, mountPreview }: {
  readonly scm: ScmService;
  readonly projectName: string;
  readonly workspace: DocumentWorkspace;
  readonly activePath: string | null;
  readonly mountPreview?: (element: HTMLElement, document: AnyDocument) => ViewHandle | Promise<ViewHandle>;
}) {
  const [files, setFiles] = useState<readonly ScmFileStatus[]>([]);
  const [commits, setCommits] = useState<readonly ScmCommit[]>([]);
  const [preview, setPreview] = useState<ScmPreview | null>(null);
  const [message, setMessage] = useState("");
  const [problem, setProblem] = useState<string | null>(null);
  const selectedPreview = useRef<string | null>(null);
  const previewVersion = useRef(0);
  const refreshVersion = useRef(0);
  const refreshingRef = useRef(false);
  const operationBusyRef = useRef(false);
  const [refreshing, setRefreshing] = useState(false);
  const refresh = useCallback(async (): Promise<void> => {
    const version = ++refreshVersion.current;
    previewVersion.current += 1;
    refreshingRef.current = true;
    setRefreshing(true);
    setPreview(null);
    try {
      const status = await scm.status();
      if (version !== refreshVersion.current) return;
      if (!status.ok) { setProblem(status.error.message); setFiles([]); setCommits([]); return; }
      setProblem(null);
      setFiles(status.value);
      const log = await scm.log();
      if (version !== refreshVersion.current) return;
      if (log.ok) setCommits(log.value);
      else { setProblem(log.error.message); setCommits([]); }
      const path = selectedPreview.current;
      if (path === null) return;
      const diff = await scm.diff(path);
      if (version !== refreshVersion.current || operationBusyRef.current) return;
      if (!diff.ok) { setProblem(diff.error.message); return; }
      setPreview(diff.value);
    } finally {
      if (version === refreshVersion.current) {
        refreshingRef.current = false;
        setRefreshing(operationBusyRef.current);
      }
    }
  }, [scm]);
  useEffect(() => { void refresh(); }, [refresh]);
  useEffect(() => {
    const subscriptions = workspace.documents().map((document) => {
      let saving = document.getSnapshot().saving;
      return document.subscribe(() => {
        const next = document.getSnapshot().saving;
        if (saving && !next) void refresh();
        saving = next;
      });
    });
    return () => subscriptions.forEach((unsubscribe) => unsubscribe());
  }, [activePath, refresh, workspace]);
  const stage = async (path: string): Promise<void> => {
    if (refreshingRef.current || operationBusyRef.current) return;
    operationBusyRef.current = true;
    setRefreshing(true);
    previewVersion.current += 1;
    setPreview(null);
    let failure: string | null = null;
    try {
      const result = await scm.stage(path);
      if (!result.ok) failure = result.error.message;
    } finally {
      operationBusyRef.current = false;
      setRefreshing(refreshingRef.current);
    }
    await refresh();
    if (failure !== null) setProblem(failure);
  };
  const showPreview = async (path: string): Promise<void> => {
    if (refreshingRef.current || operationBusyRef.current) return;
    selectedPreview.current = path;
    const version = ++previewVersion.current;
    const result = await scm.diff(path);
    if (version !== previewVersion.current) return;
    if (!result.ok) { setProblem(result.error.message); setPreview(null); return; }
    setPreview(result.value);
  };
  const commit = async (): Promise<void> => {
    if (refreshingRef.current || operationBusyRef.current) return;
    operationBusyRef.current = true;
    setRefreshing(true);
    let failure: string | null = null;
    try {
      const result = await scm.commit(message);
      if (!result.ok) failure = result.error.message;
      else setMessage("");
    } finally {
      operationBusyRef.current = false;
      setRefreshing(refreshingRef.current);
    }
    if (failure !== null) { setProblem(failure); return; }
    await refresh();
  };
  const definitions = useMemo(() => [
    {
      id: "scm.refresh",
      label: "Refresh source control",
      description: "Reload Git status and recent commits for the selected project folder.",
      category: "View" as const,
      run: (context: SourceControlCommandContext) => context.refresh(),
    },
    ...files.flatMap((file) => [
      {
        id: `scm.preview.${commandPart(file.path)}`,
        label: `Preview ${file.path}`,
        description: `Show the staged and unstaged content changes for ${file.path}.`,
        category: "View" as const,
        run: (context: SourceControlCommandContext) => context.showPreview(file.path),
      },
      ...(file.unstaged && !file.conflicted ? [{
        id: `scm.stage.${commandPart(file.path)}`,
        label: `Stage ${file.path}`,
        description: `Add the current selected-folder bytes of ${file.path} to Git's index.`,
        category: "Edit" as const,
        enabled: (context: SourceControlCommandContext) => context.refreshing
          ? "Wait for source control to finish refreshing."
          : true,
        run: (context: SourceControlCommandContext) => context.stage(file.path),
      }] : []),
    ]),
    {
      id: "scm.commit",
      label: "Commit staged changes",
      description: "Commit only the Git index in the selected project folder using its configured identity.",
      category: "Edit" as const,
      enabled: (context: SourceControlCommandContext) => context.refreshing
        ? "Wait for source control to finish refreshing."
        : context.message.trim() !== ""
          ? context.files.some((file) => file.staged) ? true : "Stage at least one changed file first."
          : "Enter a commit message.",
      run: (context: SourceControlCommandContext) => context.commit(),
    },
  ], [files, refreshing]);
  const set = useMemo(() => defineCommands(definitions), [definitions]);
  const commands = useEditorCommands(set, { files, message, refreshing, refresh, showPreview, stage, commit });
  const renderComparison = (label: string, comparison: ScmComparison | null): JSX.Element | null => {
    if (comparison === null) return null;
    const before = textOf(comparison.before ?? new Uint8Array());
    const after = textOf(comparison.after ?? new Uint8Array());
    const binary = comparison.binary || before === null || after === null;
    const changes = before === null || after === null ? null : diffLines(before, after);
    return <section aria-label={`${label} preview for ${preview!.path}`}>
      <h4>{label}</h4>
      {comparison.mode !== null && <p>{label} file mode change: {comparison.mode.before?.toString(8) ?? "absent"} → {comparison.mode.after?.toString(8) ?? "absent"}</p>}
      {binary && mountPreview !== undefined
        ? <div class="tkr-history-compare">
          {comparison.before === null ? <p>No {label.toLowerCase()} previous version.</p> : <PreviewPane workspace={workspace} path={preview!.path} bytes={comparison.before} description={`${label} previous content`} mountPreview={mountPreview} label={`${label} previous content`} />}
          {comparison.after === null ? <p>No {label.toLowerCase()} selected-folder version.</p> : <PreviewPane workspace={workspace} path={preview!.path} bytes={comparison.after} description={`${label} next content`} mountPreview={mountPreview} label={`${label} next content`} />}
        </div>
        : binary ? <p>This host cannot preview this binary document.</p>
          : <pre aria-label={`${label} text diff for ${preview!.path}`}>{changes?.map((line, position) => <div key={position} data-change={line.kind}>{line.kind === "added" ? "+ " : line.kind === "removed" ? "- " : "  "}{line.text}</div>)}</pre>}
    </section>;
  };
  return <CommandScope commands={commands} as="section" aria-label="Source control">
    <h3>Git for {projectName}</h3>
    <p>Only the explicitly selected project folder is read. Push and remote operations are not available here.</p>
    <CommandButton command="scm.refresh">Refresh source control</CommandButton>
    {problem === null ? null : <p role="status">{problem}</p>}
    {files.length === 0 && problem === null ? <p>No changed files.</p> : null}
    <ul aria-label="Changed project files">{files.map((file) => <li key={file.path}>
      <CommandButton command={`scm.preview.${commandPart(file.path)}`}>{file.path}</CommandButton>
      <span>{file.staged ? " · staged" : ""}{file.unstaged ? " · unstaged" : ""}{file.conflicted ? " · conflicted" : ""}</span>
      {file.unstaged && !file.conflicted && <CommandButton command={`scm.stage.${commandPart(file.path)}`} aria-label={`Stage ${file.path}`}>Stage</CommandButton>}
    </li>)}</ul>
    {preview !== null && <section aria-label={`Diff preview for ${preview.path}`}>
      {renderComparison("Staged", preview.staged)}
      {renderComparison("Unstaged", preview.unstaged)}
    </section>}
    <label>Commit message <input required value={message} onInput={(event) => setMessage((event.currentTarget as HTMLInputElement).value)} /></label>
    <CommandButton command="scm.commit">Commit staged changes</CommandButton>
    <h4>Recent commits</h4>
    {commits.length === 0 ? <p>No commits yet.</p> : <ol>{commits.map((item) => <li key={item.oid}>{new Date(item.timestamp * 1000).toLocaleString()} · {item.author.name} · {item.message}</li>)}</ol>}
  </CommandScope>;
}
