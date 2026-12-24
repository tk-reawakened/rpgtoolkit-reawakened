const DATABASE = "tkr-beta-original-identities";
const STORE = "folders";

interface OriginalFolderIdentity {
  readonly id: string;
  readonly root: FileSystemDirectoryHandle;
}

function resultOf<T>(request: IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}

function openDatabase(): Promise<IDBDatabase> {
  const request = indexedDB.open(DATABASE, 1);
  request.onupgradeneeded = () => { request.result.createObjectStore(STORE, { keyPath: "id" }); };
  return resultOf(request);
}

/** Recover a Run preview namespace, never folder access. The picker handle is the only one used for I/O. */
export async function betaOriginalFolderId(root: FileSystemDirectoryHandle): Promise<string> {
  // isSameEntry is asynchronous outside the IndexedDB transaction. Serialize lookup and insertion across beta tabs.
  return navigator.locks.request(DATABASE, async () => {
    const database = await openDatabase();
    try {
      const folders = await resultOf<OriginalFolderIdentity[]>(database.transaction(STORE).objectStore(STORE).getAll());
      for (const stored of folders) {
        if (await root.isSameEntry(stored.root)) return stored.id;
      }
      const id = `beta-original:${crypto.randomUUID()}`;
      await new Promise<void>((resolve, reject) => {
        const transaction = database.transaction(STORE, "readwrite");
        transaction.oncomplete = () => resolve();
        transaction.onabort = () => reject(transaction.error);
        transaction.objectStore(STORE).add({ id, root } satisfies OriginalFolderIdentity);
      });
      return id;
    } finally {
      database.close();
    }
  });
}
