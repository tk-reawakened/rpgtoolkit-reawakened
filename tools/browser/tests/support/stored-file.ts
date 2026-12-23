// Reading an OPFS file a page just wrote. Two storage outcomes are retryable and neither may escape
// `expect.poll` (which does not retry a thrown error):
// - `NotFoundError`: the handle or file is not written yet (#4872);
// - `NotReadableError`: the `File` snapshot a read acquired went stale while it was read, because the
//   read overlapped the write that committed after the snapshot was taken (#4876, #5042).
// `storedReadAttempt` does one attempt and turns those two names into data, so the retry policy lives in
// Node (`readStoredFile`) where it can be tested without a browser. The function is self-contained
// because Playwright serialises it into the page; its optional `root` exists only so the unit proof can
// supply a fake filesystem, and `rootKey` names a page property holding a project root the spec opened.

import { setTimeout as delay } from "node:timers/promises";
import type { Page } from "@playwright/test";

export type StoredReadResult =
  | { readonly kind: "bytes"; readonly bytes: number[] }
  | { readonly kind: "missing" }
  | { readonly kind: "busy" };

export interface StoredFileRequest {
  /** Name of the project folder under the OPFS root. Omit when `rootKey` names the open project root. */
  readonly folderName?: string;
  /** Name of the page property holding the already-open project root handle. */
  readonly rootKey?: string;
  readonly path: string;
}

/** One read of a project file, mapping "not written yet" and "snapshot stale" to data instead of a throw. */
export async function storedReadAttempt(
  request: StoredFileRequest,
  root?: FileSystemDirectoryHandle,
): Promise<StoredReadResult> {
  try {
    const scope = globalThis as unknown as Record<string, unknown>;
    const base = root ?? (request.rootKey === undefined
      ? await navigator.storage.getDirectory()
      : scope[request.rootKey] as FileSystemDirectoryHandle);
    let dir = request.rootKey === undefined ? await base.getDirectoryHandle(request.folderName!) : base;
    const parts = request.path.split("/");
    for (const part of parts.slice(0, -1)) dir = await dir.getDirectoryHandle(part);
    const snapshot = await (await dir.getFileHandle(parts.at(-1)!)).getFile();
    return { kind: "bytes", bytes: Array.from(new Uint8Array(await snapshot.arrayBuffer())) };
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

/**
 * `page.evaluate` for a function that only reads stored files: when a file was replaced while it was read, the whole
 * function runs again, up to `busyAttempts` times. A function that also writes must not use this. Chromium can also call
 * a file that is being replaced not found (#5360), so a `NotFoundError` is tried again too, but only for the first
 * `missingAttempts` tries: then it is thrown, because the caller decides what an absent file means. Any other error is
 * thrown at once.
 */
export async function evaluateStoredRead<R, Arg = undefined>(
  page: Pick<Page, "evaluate">,
  read: (arg: Arg) => R | Promise<R>,
  arg?: Arg,
  retry: Pick<StoredFileRetry, "missingAttempts" | "busyAttempts" | "delayMs" | "sleep"> = {},
): Promise<R> {
  const missingAttempts = retry.missingAttempts ?? 3;
  const busyAttempts = retry.busyAttempts ?? 6;
  const delayMs = retry.delayMs ?? 50;
  const sleep = retry.sleep ?? ((milliseconds: number) => delay(milliseconds));
  let missing = 0;
  for (let attempt = 1; ; attempt += 1) {
    try {
      return await (page.evaluate as (read: (arg: Arg) => R | Promise<R>, arg?: Arg) => Promise<R>).call(page, read, arg);
    } catch (error) {
      const text = error instanceof Error ? error.message : "";
      if (/\bNotFoundError: /.test(text)) missing += 1;
      else if (!/\bNotReadableError: /.test(text)) throw error;
      if (attempt >= busyAttempts || missing >= missingAttempts) throw error;
    }
    await sleep(delayMs * attempt);
  }
}

/** Read a project file through `readStoredFile`; `null` means still absent after `missingAttempts`. */
export async function readStoredBytes(
  page: Page,
  request: StoredFileRequest,
  retry: StoredFileRetry = {},
): Promise<Uint8Array | null> {
  const bytes = await readStoredFile(() => page.evaluate(storedReadAttempt, request), retry);
  return bytes === null ? null : Uint8Array.from(bytes);
}
