import { createDocumentIdentity } from "@tk-reawakened/editor-model";

/** Immutable recovery records. A record supersedes only the exact parent it observed; concurrent forks remain leaves. */
export interface RecoveryBranchFiles {
  mkdir(path: string): Promise<void>;
  list(path: string): Promise<readonly string[]>;
  read(path: string): Promise<Uint8Array>;
  write(path: string, bytes: Uint8Array): Promise<void>;
  rename(from: string, to: string): Promise<void>;
}

export interface RecoveryBranch {
  readonly id: string;
  readonly parent: string | null;
  readonly bytes: Uint8Array | null;
}

/** Use the same workspace-scoped, ASCII-folded identity as document ownership. */
export function recoveryBranchIdentity(projectId: string, relativePath: string): string {
  return createDocumentIdentity(projectId, relativePath).key;
}

/** Notify only when VS Code resolves the registered document, never while its open RPC is still pending. */
export function createRecoveryOpenNotifications() {
  const pending = new WeakMap<object, () => void>();
  return {
    schedule(document: object, callback: () => void): void { pending.set(document, callback); },
    resolve(document: object): void {
      const callback = pending.get(document);
      pending.delete(document);
      callback?.();
    },
  };
}

/** Heads belong to a document instance, not to its URI: a disposed document can still finish an append. */
export function createRecoveryBranchHeads() {
  const heads = new WeakMap<object, string | null>();
  return {
    select(document: object, id: string | null): void { heads.set(document, id); },
    async write(document: object, append: (parent: string | null) => Promise<string>): Promise<void> {
      const id = await append(heads.get(document) ?? null);
      heads.set(document, id);
    },
  };
}


/** Publish the payload before its immutable metadata; interrupted writes never replace a previous snapshot. */
export async function writeRecoveryBranch(files: RecoveryBranchFiles, directory: string, id: string, parent: string | null, bytes: Uint8Array | null, beforePublication?: () => Promise<void>): Promise<void> {
  if (!/^[a-zA-Z0-9-]+$/.test(id)) throw new Error("Invalid recovery record ID");
  await files.mkdir(directory);
  if (bytes !== null) {
    await files.write(`${directory}/${id}.payload-partial`, bytes);
    await files.rename(`${directory}/${id}.payload-partial`, `${directory}/${id}.payload`);
  }
  const metadata = new TextEncoder().encode(JSON.stringify({ parent, retired: bytes === null, length: bytes?.length ?? 0 }));
  await files.write(`${directory}/${id}.meta-partial`, metadata);
  await beforePublication?.();
  await files.rename(`${directory}/${id}.meta-partial`, `${directory}/${id}.meta`);
}

/** Read metadata first and load payloads only for live leaves. */
export async function readRecoveryBranches(files: RecoveryBranchFiles, directory: string): Promise<readonly RecoveryBranch[]> {
  const names = await files.list(directory);
  const metadata: { id: string; parent: string | null; retired: boolean; length: number }[] = [];
  for (const name of names) {
    if (/^[a-zA-Z0-9-]+\.meta$/.test(name)) {
      const id = name.slice(0, -5);
      const value: unknown = JSON.parse(new TextDecoder().decode(await files.read(`${directory}/${name}`)));
      if (typeof value !== "object" || value === null || !("parent" in value) || !("retired" in value) || !("length" in value)
        || !(value.parent === null || (typeof value.parent === "string" && /^[a-zA-Z0-9-]+$/.test(value.parent)))
        || typeof value.retired !== "boolean" || typeof value.length !== "number" || !Number.isSafeInteger(value.length) || value.length < 0
        || (value.retired && value.length !== 0)) throw new Error(`Invalid recovery metadata ${id}`);
      metadata.push({ id, parent: value.parent, retired: value.retired, length: value.length });
    }
  }
  const superseded = new Set(metadata.flatMap((record) => record.parent === null ? [] : [record.parent]));
  const live: RecoveryBranch[] = [];
  for (const record of metadata) {
    if (record.retired || superseded.has(record.id)) continue;
    const bytes = await files.read(`${directory}/${record.id}.payload`);
    if (bytes.length !== record.length) throw new Error(`Incomplete recovery payload ${record.id}`);
    live.push({ id: record.id, parent: record.parent, bytes });
  }
  return live;
}
