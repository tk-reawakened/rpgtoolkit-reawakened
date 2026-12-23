// Unit proof for #4872's retry helper (`support/stored-file.ts`): the OPFS read classifies "not written yet"
// and "snapshot stale" as data, and the Node retry bounds them. Pure and deterministic: no page, no browser,
// no real timers (the backoff seam is a no-op), so it finishes in milliseconds.
import { expect, test, type Page } from "@playwright/test";
import { evaluateStoredRead, readStoredFile, storedReadAttempt, type StoredReadResult } from "./support/stored-file.ts";

type Failure = "NotFoundError" | "NotReadableError" | null;
const bytes = [1, 2, 3, 4];

/** A fake OPFS root: every directory resolves to itself; `failure` decides what `getFileHandle` does. */
const root = (failure: Failure): FileSystemDirectoryHandle => {
  const dir = {
    getDirectoryHandle: async () => dir,
    getFileHandle: async () => {
      if (failure !== null) throw new DOMException("A requested file or directory could not be found", failure);
      return { getFile: async () => ({ arrayBuffer: async () => Uint8Array.from(bytes).buffer }) };
    },
  };
  return dir as unknown as FileSystemDirectoryHandle;
};

const sequence = (...results: StoredReadResult[]): { read: () => Promise<StoredReadResult>; calls: () => number } => {
  let calls = 0;
  return {
    read: async () => {
      const at = Math.min(calls, results.length - 1);
      calls += 1;
      return results[at]!;
    },
    calls: () => calls,
  };
};

const instant = { sleep: async () => {} };

test("an absent file is 'missing', not a thrown NotFoundError (#4872)", async () => {
  expect(await storedReadAttempt({ folderName: "game", path: ".tkr-history/scene-build/x.json" }, root("NotFoundError")))
    .toEqual({ kind: "missing" });
});

test("a stale snapshot is still 'busy' and other failures still throw (#4876)", async () => {
  expect(await storedReadAttempt({ folderName: "game", path: "a/b.bin" }, root("NotReadableError")))
    .toEqual({ kind: "busy" });
  const denied = { getDirectoryHandle: async () => denied, getFileHandle: async () => { throw new DOMException("denied", "NotAllowedError"); } };
  await expect(storedReadAttempt({ folderName: "game", path: "a/b.bin" }, denied as unknown as FileSystemDirectoryHandle))
    .rejects.toThrow("denied");
});

test("a written file returns its bytes", async () => {
  expect(await storedReadAttempt({ folderName: "game", path: "Tiles/art.tst" }, root(null))).toEqual({ kind: "bytes", bytes });
});

test("a project root held on the page is read directly (#5042)", async () => {
  Reflect.set(globalThis, "__tkrStoredFileRoot", root(null));
  try {
    expect(await storedReadAttempt({ rootKey: "__tkrStoredFileRoot", path: "a/b.bin" })).toEqual({ kind: "bytes", bytes });
  } finally {
    Reflect.deleteProperty(globalThis, "__tkrStoredFileRoot");
  }
});

test("a file written after two attempts is read, retrying within the missing bound", async () => {
  const fake = sequence({ kind: "missing" }, { kind: "missing" }, { kind: "bytes", bytes });
  expect(await readStoredFile(fake.read, { ...instant, missingAttempts: 40 })).toEqual(bytes);
  expect(fake.calls()).toBe(3);
});

test("a file still absent after the bound returns null instead of throwing", async () => {
  const fake = sequence({ kind: "missing" });
  expect(await readStoredFile(fake.read, { ...instant, missingAttempts: 4 })).toBeNull();
  expect(fake.calls()).toBe(4);
});

test("a stale snapshot is retried up to its own, older bound and then surfaces", async () => {
  const recovered = sequence({ kind: "busy" }, { kind: "busy" }, { kind: "bytes", bytes });
  expect(await readStoredFile(recovered.read, instant)).toEqual(bytes);
  expect(recovered.calls()).toBe(3);

  const stuck = sequence({ kind: "busy" });
  await expect(readStoredFile(stuck.read, { ...instant, busyAttempts: 3 }))
    .rejects.toThrow("could not be read after 3 attempts");
  expect(stuck.calls()).toBe(3);
});

test("a page read that met a save runs again within its bound, and no other error is retried (#5345)", async () => {
  const page = (...failures: string[]) => {
    const seen: unknown[] = [];
    return { seen, evaluate: (async (_read: unknown, arg: unknown) => {
      seen.push(arg);
      const failure = failures[seen.length - 1];
      if (failure !== undefined) throw new Error(`page.evaluate: ${failure}`);
      return bytes;
    }) as unknown as Page["evaluate"] };
  };
  const read = async (_path: string): Promise<number[]> => bytes;
  const stale = "NotReadableError: The requested file could not be read";

  const recovered = page(stale, stale);
  expect(await evaluateStoredRead(recovered, read, "a.brd", instant)).toEqual(bytes);
  expect(recovered.seen).toEqual(["a.brd", "a.brd", "a.brd"]);

  const stuck = page(stale, stale, stale, stale);
  await expect(evaluateStoredRead(stuck, read, "a.brd", { ...instant, busyAttempts: 3 })).rejects.toThrow("NotReadableError");
  expect(stuck.seen.length).toBe(3);

  // A file that is being replaced can be called not found for a moment; one that stays absent is reported soon (#5360).
  const gone = "NotFoundError: A requested file could not be found";
  const replaced = page(gone, stale, gone);
  expect(await evaluateStoredRead(replaced, read, "a.brd", instant)).toEqual(bytes);
  const absent = page(gone, gone, gone, gone);
  await expect(evaluateStoredRead(absent, read, "a.brd", instant)).rejects.toThrow("NotFoundError");
  expect(absent.seen.length).toBe(3);

  const broken = page("TypeError: read is not a function");
  await expect(evaluateStoredRead(broken, read, "a.brd", instant)).rejects.toThrow("TypeError");
  expect(broken.seen.length).toBe(1);
});
