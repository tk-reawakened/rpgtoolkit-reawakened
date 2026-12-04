// These host proofs read the raw files their hosts produced, independently of the production checkpoint reader.
import { sha256Hex, type CheckpointFile, type CheckpointGroup, type DocumentWorkspace } from "@tk-reawakened/editor-model";
import type { FileSystemService } from "@tk-reawakened/platform-services";

const GROUP_FOLDER = ".tkr-history/groups";
const progressStatuses = new Set<CheckpointFile["status"]>([
  "pending", "writing", "written", "failed", "already-as-wanted", "kept-uncertain", "kept-changed", "uncovered",
]);

function isValidCheckpointPath(path: string): boolean {
  const parts = path.split("/");
  return path.length > 0 && !/[\\\u0000-\u001f:]/.test(path)
    && parts.every((part) => part !== "" && part !== "." && part !== "..")
    && parts[0]!.toLowerCase() !== ".tkr-history";
}

function hasValidOptionalMetadata(file: CheckpointFile, schema: CheckpointGroup["schema"]): boolean {
  if (schema === 1 && "dependsOn" in file) return false;
  if (file.dependsOn !== undefined && (!Array.isArray(file.dependsOn) || file.dependsOn.some((path) => typeof path !== "string" || !isValidCheckpointPath(path)))) return false;
  const slots = file.retainedSlots;
  return slots === undefined || Array.isArray(slots) && slots.length === 2
    && slots.every(Number.isSafeInteger) && slots[0]! >= 1 && slots[1]! >= slots[0]! && slots[1]! <= 32_767;
}

/** Reconstruct the effective destinations without promoting a write from its backing bytes. */
export async function replayWizardProgress(
  manifest: CheckpointGroup,
  names: readonly string[],
  read: (name: string) => Promise<string | null>,
): Promise<readonly CheckpointFile[]> {
  const ordered = names.filter((name) => /^\d+\.json$/.test(name))
    .map((name) => ({ name, sequence: BigInt(name.slice(0, -5)) }))
    .sort((a, b) => a.sequence < b.sequence ? -1 : a.sequence > b.sequence ? 1 : 0);
  const planned = manifest.files;
  const indices = new Map(planned.map((file, index) => [file.path, index]));
  const mode = manifest.schema === 3 ? manifest.writeMode : "replace";
  const policy = manifest.schema === 3 ? manifest.creationPolicy : null;
  const matchesDestination = (file: CheckpointFile, original: CheckpointFile): boolean =>
    file != null && file.path === original.path && file.before === original.before
    && (file.after === null || typeof file.after === "string" && /^[a-f0-9]{64}$/.test(file.after))
    && (mode !== "create-only" || file.after === original.after)
    && progressStatuses.has(file.status) && (file.message === null || typeof file.message === "string")
    && hasValidOptionalMetadata(file, manifest.schema) && hasValidOptionalMetadata(original, manifest.schema)
    && JSON.stringify(file.dependsOn ?? []) === JSON.stringify(original.dependsOn ?? [])
    && JSON.stringify(file.retainedSlots ?? null) === JSON.stringify(original.retainedSlots ?? null);

  let files = planned.slice();
  for (const { name } of ordered) {
    try {
      const text = await read(name);
      if (text === null) continue;
      const update = JSON.parse(text) as Partial<CheckpointGroup> & { recordType?: string; version?: number; file?: CheckpointFile };
      if (update?.id !== manifest.id || update.schema !== manifest.schema) continue;
      if (update.recordType === "file-progress") {
        if (update.version !== 1 || update.writeMode !== mode || update.creationPolicy !== policy || update.file == null) continue;
        const index = indices.get(update.file.path);
        if (index !== undefined && matchesDestination(update.file, planned[index]!)) files[index] = update.file;
      } else if (update.recordType === undefined && (manifest.schema !== 3 || update.writeMode === mode && update.creationPolicy === policy)
        && Array.isArray(update.files) && update.files.length === planned.length
        && update.files.every((file, index) => matchesDestination(file, planned[index]!))) {
        // Older histories have full snapshots; newer receipts overlay their individual destinations.
        files = update.files;
      }
    } catch { /* A torn progress record leaves preceding durable records authoritative. */ }
  }
  return files;
}

/** Read the one group the wizard recorded in the produced project, and check it against the files the wizard wrote. */
export async function proveWizardGroup(
  fs: Pick<FileSystemService, "list" | "read">,
  written: readonly string[],
  expectedName: string,
): Promise<{ readonly ok: boolean; readonly problems: readonly string[] }> {
  const problems: string[] = [];
  const listed = await fs.list(GROUP_FOLDER);
  if (!listed.ok) return { ok: false, problems: [`no history group folder in the produced project: ${listed.error.message}`] };
  const names = listed.value.filter((entry) => entry.kind === "file" && entry.name.endsWith(".json"));
  if (names.length !== 1) problems.push(`expected one group record, found ${names.length}`);
  const read = await fs.read(`${GROUP_FOLDER}/${names[0]?.name ?? ""}`);
  if (!read.ok) return { ok: false, problems: [...problems, `the group record could not be read: ${read.error.message}`] };
  const decoder = new TextDecoder();
  const group = JSON.parse(decoder.decode(read.value)) as CheckpointGroup;
  const progressPath = `.tkr-history/progress/${group.id}`;
  const progress = await fs.list(progressPath);
  const files = await replayWizardProgress(group, progress.ok ? progress.value.filter((entry) => entry.kind === "file").map((entry) => entry.name) : [], async (name) => {
    const bytes = await fs.read(`${progressPath}/${name}`);
    return bytes.ok ? decoder.decode(bytes.value) : null;
  });
  if (group.reason !== "before-wizard" || group.name !== expectedName) problems.push(`group is ${group.reason}/${group.name}, expected before-wizard/${expectedName}`);
  const planned = group.files.map((item) => item.path);
  if (planned.join("\n") !== written.join("\n")) problems.push(`planned ${planned.join(", ")}, wizard wrote ${written.join(", ")}`);
  if (group.files.some((item) => item.before !== null)) problems.push("a destination that did not exist was not recorded as absent (before null)");
  if (group.files.some((item) => item.status !== "pending")) problems.push("the wizard manifest does not start with pending destinations");
  const registered = new Map(files.map((item) => [item.path, item.after] as const));
  for (const path of written) {
    const bytes = await fs.read(path);
    if (!bytes.ok) { problems.push(`${path} was written but cannot be read: ${bytes.error.message}`); continue; }
    const hash = await sha256Hex(bytes.value);
    if (registered.get(path) !== hash) problems.push(`${path} was not registered with the hash of its bytes`);
  }
  if (files.some((item) => item.status !== "written")) problems.push("the wizard group contains a destination that did not finish writing");
  return { ok: problems.length === 0, problems };
}

/** The restore lifecycle on a project the host produced: save, restore an older version, then restore that restore. */
export async function proveRestoreLifecycle(
  workspace: DocumentWorkspace,
  path: string,
  setTitle: (document: { apply(command: never): { ok: boolean } }, title: string) => void,
): Promise<{ readonly ok: boolean; readonly problems: readonly string[] }> {
  const problems: string[] = [];
  const opened = await workspace.open(path);
  if (!opened.ok) return { ok: false, problems: [`${path} did not open: ${JSON.stringify(opened.error)}`] };
  const document = opened.document;
  const readBacking = async (stage: string): Promise<Uint8Array | null> => {
    try {
      const read = await workspace.storage.readProject(document.identity.projectId, path);
      if (read.ok) return read.value.slice();
      problems.push(`${stage}: could not read ${path}: ${read.error.message}`);
    } catch (error) {
      problems.push(`${stage}: could not read ${path}: ${error instanceof Error ? error.message : String(error)}`);
    }
    return null;
  };
  const assertBacking = async (stage: string, expected: Uint8Array): Promise<void> => {
    const actual = await readBacking(stage);
    if (actual === null) return;
    if (actual.length !== expected.length || !actual.every((byte, index) => byte === expected[index])) {
      problems.push(`${stage}: persisted SHA-256 ${await sha256Hex(actual)} did not match expected ${await sha256Hex(expected)}`);
    }
    const modelBytes = document.serialize();
    if (modelBytes.length !== actual.length || !modelBytes.every((byte, index) => byte === actual[index])) {
      problems.push(`${stage}: the open document model serialized to ${await sha256Hex(modelBytes)}, but backing bytes were ${await sha256Hex(actual)}`);
    }
  };
  const originalBytes = await readBacking("before saving");
  if (originalBytes === null) return { ok: false, problems };
  // Two saved versions first: the proof is about restoring, not about what the host's first save does.
  for (const title of ["Proof A", "Restored by the proof"]) {
    setTitle(document as never, title);
    const saved = await document.save("manual");
    if (!saved.ok) problems.push(`the proof save failed: ${saved.failure.message}`);
  }
  const latestSavedBytes = await readBacking("after the proof saves");
  if (latestSavedBytes === null) return { ok: false, problems };
  await assertBacking("after the proof saves", latestSavedBytes);
  const timeline = await workspace.history.documentTimeline(path);
  if (timeline.length === 0) return { ok: false, problems: [...problems, `${path} has no history after saving`] };
  if (await sha256Hex(originalBytes) === await sha256Hex(latestSavedBytes)) problems.push("the proof saves did not change the persisted document bytes");
  const oldest = timeline[0]!;
  const preview = await workspace.history.preview(oldest.id);
  if (preview === null) problems.push(`${path} did not produce a preview for its saved history entry`);
  else {
    if (preview.entry.path !== path) problems.push(`the preview returned ${preview.entry.path}, expected ${path}`);
    if (preview.bytes.length !== originalBytes.length || !preview.bytes.every((byte, index) => byte === originalBytes[index])) {
      problems.push(`the readonly preview bytes ${await sha256Hex(preview.bytes)} did not match the original ${await sha256Hex(originalBytes)}`);
    }
    await assertBacking("after previewing the older version", latestSavedBytes);
  }
  const restored = await workspace.restoreHistoryEntry(oldest.id);
  if (restored.restoreGroupId === null) problems.push(`restore reported no restore group: ${restored.files.map((file) => `${file.path}:${file.result}`).join(", ")}`);
  if (restored.files.some((file) => file.result !== "restored" && file.result !== "already-as-wanted")) problems.push(`restore file results: ${restored.files.map((file) => `${file.path}:${file.result}`).join(", ")}`);
  else await assertBacking("after restoring the older version", originalBytes);
  if (restored.restoreGroupId !== null) {
    const undone = await workspace.restoreHistoryGroup(restored.restoreGroupId);
    if (undone.files.some((file) => file.result !== "restored" && file.result !== "already-as-wanted")) problems.push(`undoing the restore failed: ${undone.files.map((file) => `${file.path}:${file.result}`).join(", ")}`);
    else await assertBacking("after restoring the restore", latestSavedBytes);
  }
  return { ok: problems.length === 0, problems };
}
