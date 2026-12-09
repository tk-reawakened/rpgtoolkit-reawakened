// Reading an OPFS file a page just wrote. Two storage outcomes are retryable and neither may escape
// `expect.poll` (which does not retry a thrown error):
// - `NotFoundError`: the handle or file is not written yet (#4872);
// - `NotReadableError`: the File snapshot went stale while it was read (#4876).
// `storedReadAttempt` does one attempt and turns those two names into data, so the retry policy lives in Node
// (`readStoredFile`) where it can be tested without a browser. The function is self-contained because Playwright
// serialises it into the page; its optional `root` exists only so the unit proof can supply a fake filesystem.

import { setTimeout as delay } from "node:timers/promises";

export type StoredReadResult =
  | { readonly kind: "bytes"; readonly bytes: number[] }
  | { readonly kind: "missing" }
  | { readonly kind: "busy" };

export interface StoredFileRequest {
  readonly folderName: string;
  readonly path: string;
}

/** One read of a project file, mapping "not written yet" and "snapshot stale" to data instead of a throw. */
export async function storedReadAttempt(
  { folderName, path }: StoredFileRequest,
  root?: FileSystemDirectoryHandle,
): Promise<StoredReadResult> {
  try {
    const base = root ?? await navigator.storage.getDirectory();
    let dir = await base.getDirectoryHandle(folderName);
    const parts = path.split("/");
    for (const part of parts.slice(0, -1)) dir = await dir.getDirectoryHandle(part);
    const file = await dir.getFileHandle(parts.at(-1)!);
    return { kind: "bytes", bytes: Array.from(new Uint8Array(await (await file.getFile()).arrayBuffer())) };
  } catch (error) {
    const name = error instanceof DOMException ? error.name : "";
    if (name === "NotFoundError") return { kind: "missing" };
    if (name === "NotReadableError") return { kind: "busy" };
    throw error;
  }
}

export interface StoredFileRetry {
  /** Attempts allowed while the file has not been written yet. Default 40. */
  readonly missingAttempts?: number;
  /** Attempts allowed while a stale File snapshot is retried. Default 6, as before #4872. */
  readonly busyAttempts?: number;
  /** Base backoff in milliseconds; attempt `n` waits `delayMs * n`. Default 50. */
  readonly delayMs?: number;
  /** Test seam: replace the backoff wait. */
  readonly sleep?: (milliseconds: number) => Promise<void>;
}

/**
 * Retry a read until it returns bytes. Still missing after `missingAttempts` → `null` ("not written yet");
 * still stale after `busyAttempts` → throw (the old #4876 bound). Any other error propagates unretried.
 */
export async function readStoredFile(
  read: () => Promise<StoredReadResult>,
  retry: StoredFileRetry = {},
): Promise<number[] | null> {
  const missingAttempts = retry.missingAttempts ?? 40;
  const busyAttempts = retry.busyAttempts ?? 6;
  const delayMs = retry.delayMs ?? 50;
  const sleep = retry.sleep ?? ((milliseconds: number) => delay(milliseconds));
  let missing = 0;
  let busy = 0;
  for (let attempt = 1; ; attempt += 1) {
    const result = await read();
    if (result.kind === "bytes") return result.bytes;
    if (result.kind === "missing") {
      missing += 1;
      if (missing >= missingAttempts) return null;
    } else {
      busy += 1;
      if (busy >= busyAttempts) throw new Error(`The stored file could not be read after ${busyAttempts} attempts.`);
    }
    await sleep(delayMs * attempt);
  }
}
