import { useEffect, useState } from "preact/hooks";
import { defineCommands, type CheckpointEntry, type CheckpointGroups } from "@tk-reawakened/editor-model";
import { CommandButton, CommandScope, useEditorCommands } from "./command-scope.tsx";
import { originalCurationOwner, type OpenCurationReview } from "./curation-history.ts";

type GroupAction = "retry" | "restore" | "deleteGroup" | "remaining" | "inverse" | "history";
type RecoveryGroups = Pick<CheckpointGroups, "list" | "retry" | "restore" | "ignoreHistory" | "deleteGroup"> & Partial<Pick<CheckpointGroups, "curationProtection">>;

interface GroupCommandContext {
  readonly busy: boolean;
  readonly deletable: boolean;
  readonly retryable: boolean;
  readonly restorable: boolean;
  readonly reviewRemaining: boolean;
  readonly reviewInverse: boolean;
  readonly historyPath: string | null;
  readonly deleting: boolean;
  run(action: GroupAction): Promise<void>;
  setDeleting(deleting: boolean): void;
  leave(): void;
}

const GROUP_COMMANDS = defineCommands<GroupCommandContext>([
  { id: "recovery.retry", label: "Retry remaining", description: "Retry eligible pending files in this operation group.", category: "Edit", enabled: (c) => c.retryable && !c.busy || "There are no eligible files to retry.", run: (c) => c.run("retry") },
  { id: "recovery.restore", label: "Restore group", description: "Restore the saved group, routing protected tilesets to fresh review.", category: "Edit", enabled: (c) => c.restorable && !c.busy || "This group is not available for generic restore.", run: (c) => c.run("restore") },
  { id: "recovery.reviewRemaining", label: "Review remaining", description: "Review a fresh proposal for the remaining files in this tileset curation.", category: "Edit", enabled: (c) => c.reviewRemaining && !c.busy || "No remaining curation changes can be reviewed here.", run: (c) => c.run("remaining") },
  { id: "recovery.reviewInverse", label: "Review restore", description: "Review an inverse of this tileset curation without blindly reverting files.", category: "Edit", enabled: (c) => c.reviewInverse && !c.busy || "This curation checkpoint is not available for inverse review here.", run: (c) => c.run("inverse") },
  { id: "recovery.reviewHistory", label: "Review selected checkpoint file", description: "Review the selected saved file in its original game's Tileset Curator.", category: "Edit", enabled: (c) => c.historyPath !== null && !c.busy || "Choose a protected checkpoint file.", run: (c) => c.run("history") },
  { id: "recovery.leave", label: "Leave as is", description: "Keep the staged recovery record without changing files.", category: "Edit", enabled: (c) => c.restorable && !c.busy || "There is no operation to leave as is.", run: (c) => c.leave() },
  { id: "recovery.delete", label: "Delete recovery group…", description: "Ask before removing this recovery record.", category: "Edit", enabled: (c) => c.deletable && !c.busy || "This group cannot be deleted now.", run: (c) => c.setDeleting(true) },
  { id: "recovery.confirmDelete", label: "Delete permanently", description: "Remove the selected recovery record from history.", category: "Edit", enabled: (c) => c.deleting && !c.busy || "No deletion is awaiting confirmation.", run: (c) => c.run("deleteGroup") },
  { id: "recovery.cancelDelete", label: "Cancel", description: "Keep this recovery record.", category: "Edit", enabled: (c) => c.deleting || "No deletion is awaiting confirmation.", run: (c) => c.setDeleting(false) },
]);

function RecoveryGroup({ group, groups, openCurationReview, busy, setBusy, refresh, setMessage }: {
  readonly group: CheckpointEntry;
  readonly groups: RecoveryGroups;
  readonly openCurationReview: OpenCurationReview | null;
  readonly busy: boolean;
  readonly setBusy: (busy: boolean) => void;
  readonly refresh: () => Promise<void>;
  readonly setMessage: (message: string | null) => void;
}) {
  const [deleting, setDeleting] = useState(false);
  const [protectedFiles, setProtectedFiles] = useState<readonly string[]>([]);
  const [historyPath, setHistoryPath] = useState<string | null>(null);
  const readable = "files" in group;
  const curation = readable && group.schema === 4;
  const older = readable && !curation;
  const hasRemaining = readable && group.files.some((file) => file.status === "pending" || file.status === "writing" || file.status === "failed");
  const reviewHistory = async (path: string): Promise<void> => {
    const protection = await groups.curationProtection?.(path);
    if (protection !== undefined && !protection.ok) throw new Error(protection.error.message);
    if (protection?.value == null || openCurationReview === null) throw new Error(`${path} cannot be reviewed here; refresh and select the action again.`);
    setMessage(await openCurationReview(originalCurationOwner(path, protection.value.groups), { action: "history-review", source: { kind: "checkpoint", groupId: group.id, path } }));
    await refresh();
  };
  const run = async (action: GroupAction): Promise<void> => {
    setBusy(true);
    try {
      if (action === "remaining" || action === "inverse") {
        if (!curation || group.curationOwner === null || openCurationReview === null) return;
        setMessage(await openCurationReview(group.curationOwner, { action: "recover", groupId: group.id, mode: action, repairPaths: [], adoptPaths: [] }));
        await refresh();
        return;
      }
      if (action === "history") {
        if (historyPath !== null) await reviewHistory(historyPath);
        return;
      }
      if (action !== "deleteGroup") {
        if (!older) return;
        const paths: string[] = [];
        if (groups.curationProtection !== undefined) for (const file of group.files) {
          const protection = await groups.curationProtection(file.path);
          if (!protection.ok) throw new Error(protection.error.message);
          if (protection.value !== null) paths.push(file.path);
        }
        if (paths.length > 0) {
          if (openCurationReview === null) throw new Error("This group contains files that require the original game's Tileset Curator.");
          if (action === "restore" && paths.length === 1) await reviewHistory(paths[0]!);
          else {
            setProtectedFiles(paths);
            setHistoryPath(paths.length === 1 ? paths[0]! : null);
            setMessage("This group cannot be replayed. Choose a protected file to review its saved version.");
          }
          return;
        }
      }
      const result = await groups[action](group.id);
      setMessage(result.ok ? action === "deleteGroup" ? "Recovery group deleted." : "Operation finished; review each file below." : result.error.message);
      await refresh();
    } catch (error) { setMessage(error instanceof Error ? error.message : String(error)); }
    finally { setBusy(false); setDeleting(false); }
  };
  const commands = useEditorCommands(GROUP_COMMANDS, {
    busy,
    deletable: readable || group.deletable,
    retryable: older && group.reason !== "before-script" && group.files.some((file) => file.status !== "written") && protectedFiles.length === 0,
    restorable: older && protectedFiles.length === 0,
    reviewRemaining: curation && openCurationReview !== null && hasRemaining,
    reviewInverse: curation && openCurationReview !== null,
    historyPath,
    deleting,
    run,
    setDeleting,
    leave: () => setMessage("Files left as they are. This recovery group remains available after reopening the project."),
  });
  return <CommandScope commands={commands} as="article" aria-label={`Recovery ${group.id}`}>
    {!readable ? <><h3>Unavailable recovery group: {group.id}</h3><p role="alert">{group.path}: {group.error} Retry and restore are unavailable.</p></> : <>
      <h3>{group.name ?? group.reason} — {group.time}</h3>
      <ol>{group.files.map((file) => <li key={file.path}>{file.path}: {file.status} {file.message ?? ""}</li>)}</ol>
      {curation ? openCurationReview === null ? <p>Use Tileset Curator to review this recovery group.</p> : <>
        {hasRemaining && <CommandButton command="recovery.reviewRemaining" />}
        <CommandButton command="recovery.reviewInverse" />
      </> : protectedFiles.length > 0 ? <>
        <label>Protected file <select value={historyPath ?? ""} onChange={(event) => setHistoryPath(event.currentTarget.value || null)}>
          <option value="">Choose a file</option>
          {protectedFiles.map((path) => <option key={path} value={path}>{path}</option>)}
        </select></label>
        <CommandButton command="recovery.reviewHistory" />
      </> : <>
        {group.reason === "before-script" ? <p>Restore only. Review the current programs to apply again.</p> : <CommandButton command="recovery.retry" />}
        <CommandButton command="recovery.leave" />
        <CommandButton command="recovery.restore" />
      </>}
    </>}
    <CommandButton command="recovery.delete" />
    {deleting && <div role="group" aria-label="Confirm recovery deletion"><p>Delete this recovery group permanently?</p><CommandButton command="recovery.confirmDelete" /><CommandButton command="recovery.cancelDelete" /></div>}
  </CommandScope>;
}

interface ProjectRecoveryContext {
  readonly busy: boolean;
  readonly close: (() => void) | null;
  ignore(): Promise<void>;
  refresh(): Promise<void>;
}

const PROJECT_RECOVERY_COMMANDS = defineCommands<ProjectRecoveryContext>([
  { id: "recovery.ignoreHistory", label: "Add history to .gitignore", description: "Keep the history folder out of Git while recording the previous ignore file.", category: "Edit", enabled: (c) => !c.busy || "Wait for the current recovery action.", run: (c) => c.ignore() },
  { id: "recovery.refresh", label: "Refresh recovery groups", description: "Reload the project's saved recovery groups.", category: "View", enabled: (c) => !c.busy || "Wait for the current recovery action.", run: (c) => c.refresh() },
  { id: "recovery.close", label: "Close recovery", description: "Return to the workbench without changing any file.", category: "View", enabled: (c) => c.close !== null && !c.busy || "Wait for review to finish.", run: (c) => c.close?.() },
]);

export function CheckpointView({ groups, version = 0, openCurationReview = null, onClose = null }: { readonly groups: RecoveryGroups; readonly version?: number; readonly openCurationReview?: OpenCurationReview | null; readonly onClose?: (() => void) | null }) {
  const [items, setItems] = useState<readonly CheckpointEntry[]>([]);
  const [message, setMessage] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const refresh = async (): Promise<void> => {
    const result = await groups.list();
    if (result.ok) setItems(result.value); else setMessage(result.error.message);
  };
  useEffect(() => { void refresh(); }, [groups, version]);
  const commands = useEditorCommands(PROJECT_RECOVERY_COMMANDS, {
    busy,
    close: onClose,
    refresh,
    async ignore() {
      setBusy(true);
      try {
        const result = await groups.ignoreHistory();
        setMessage(result.ok ? "History ignored in Git; the previous ignore file is recoverable." : result.error.message);
        await refresh();
      } finally {
        setBusy(false);
      }
    },
  });
  return <CommandScope commands={commands} as="section" aria-label="Animation recovery">
    <h2>Project recovery</h2>
    <p>Groups remain in .tkr-history until you delete them. Restore makes a separate recoverable group. Close affected documents if recovery asks you to preserve their open work.</p>
    <p>Keep history out of Git by adding <code>/.tkr-history/</code> to your project’s .gitignore. The editor does not change ignore files automatically.</p>
    <CommandButton command="recovery.ignoreHistory" />
    <CommandButton command="recovery.refresh" />
    {items.map((group) => <RecoveryGroup key={"error" in group ? group.path : group.id} group={group} groups={groups} openCurationReview={openCurationReview} busy={busy} setBusy={setBusy} refresh={refresh} setMessage={setMessage} />)}
    {items.length === 0 && <p>No recovery groups.</p>}
    {message !== null && <p role="status">{message}</p>}
    {onClose !== null && <CommandButton command="recovery.close" />}
  </CommandScope>;
}
