import type { ProjectHandle } from "@tk-reawakened/platform-services";
import { reportHostError } from "./host-log.ts";

const DATABASE = "tkr-editor-projects";
const STORE = "projects";
const VERSION = 1;

type DirectoryHandle = FileSystemDirectoryHandle & {
  isSameEntry(other: FileSystemHandle): Promise<boolean>;
  requestPermission(options: { readonly mode: "readwrite" }): Promise<PermissionState>;
};

interface StoredProject {
  readonly id: string;
  readonly name: string;
  /** `null` for a project kept in browser storage, which is found by its identity (ADR 0048). */
  readonly root: DirectoryHandle | null;
  readonly lastOpened: number;
}

export interface RestoredWebProject {
  readonly handle: ProjectHandle;
  readonly root: FileSystemDirectoryHandle;
}

let recentRecords: readonly StoredProject[] | null = null;
let projectsDatabase: IDBDatabase | null = null;
let projectsDatabaseOpening: Promise<IDBDatabase | null> | null = null;
function openDatabase(): Promise<IDBDatabase | null> {
  if (projectsDatabase !== null) return Promise.resolve(projectsDatabase);
  if (projectsDatabaseOpening !== null) return projectsDatabaseOpening;
  const opening = new Promise<IDBDatabase | null>((resolve) => {
    try {
      if (typeof indexedDB === "undefined") {
        reportHostError("projects.open", new Error("IndexedDB is not available in this document"));
        resolve(null);
        return;
      }
      const request = indexedDB.open(DATABASE, VERSION);
      request.onupgradeneeded = () => {
        if (!request.result.objectStoreNames.contains(STORE)) request.result.createObjectStore(STORE, { keyPath: "id" });
      };
      request.onsuccess = () => {
        projectsDatabase = request.result;
        request.result.onversionchange = () => {
          request.result.close();
          if (projectsDatabase === request.result) projectsDatabase = null;
        };
        resolve(request.result);
      };
      request.onerror = () => {
        reportHostError("projects.open", request.error);
        resolve(null);
      };
      request.onblocked = () => {
        reportHostError("projects.open", new Error("another connection to the projects database blocks the upgrade"));
        resolve(null);
      };
    } catch (error) {
      reportHostError("projects.open", error);
      resolve(null);
    }
  });
  projectsDatabaseOpening = opening;
  void opening.then(() => { if (projectsDatabaseOpening === opening) projectsDatabaseOpening = null; });
  return opening;
}

async function readProjects(): Promise<readonly StoredProject[] | null> {
  const database = await openDatabase();
  if (!database) return null;
  return new Promise((resolve) => {
    let request: IDBRequest<StoredProject[]>;
    try {
      request = database.transaction(STORE, "readonly").objectStore(STORE).getAll();
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => {
        reportHostError("projects.read", request.error);
        resolve(null);
      };
    } catch (error) {
      reportHostError("projects.read", error);
      resolve(null);
    }
  });
}

async function writeProject(project: StoredProject): Promise<boolean> {
  const database = await openDatabase();
  if (!database) return false;
  return new Promise((resolve) => {
    let transaction: IDBTransaction;
    try {
      transaction = database.transaction(STORE, "readwrite");
      transaction.objectStore(STORE).put(project);
      transaction.oncomplete = () => resolve(true);
      transaction.onabort = transaction.onerror = () => {
        reportHostError("projects.write", transaction.error);
        resolve(false);
      };
    } catch (error) {
      reportHostError("projects.write", error);
      resolve(false);
    }
  });
}

async function sameEntry(left: DirectoryHandle, right: DirectoryHandle): Promise<boolean> {
  try { return await left.isSameEntry(right); }
  catch (error) { reportHostError("projects.sameEntry", error); return false; }
}

export function createUniqueWebProjectId(existing: ReadonlySet<string>, nextId: () => string = () => crypto.randomUUID()): string {
  for (;;) {
    const id = `web:${nextId()}`;
    if (!existing.has(id)) return id;
  }
}

/** Persist a selected handle before it is advertised as a stable project. */
export async function registerWebProject(root: FileSystemDirectoryHandle): Promise<ProjectHandle | null> {
  const projects = await readProjects();
  if (!projects) return null;
  const typedRoot = root as DirectoryHandle;
  for (const stored of projects) {
    if (stored.root !== null && await sameEntry(stored.root, typedRoot)) {
      const refreshed = { ...stored, name: root.name, root: typedRoot, lastOpened: Date.now() };
      if (!await writeProject(refreshed)) return null;
      recentRecords = projects.map((project) => project.id === stored.id ? refreshed : project);
      return { id: stored.id, name: root.name };
    }
  }
  const project = { id: createUniqueWebProjectId(new Set(projects.map(({ id }) => id))), name: root.name, root: typedRoot, lastOpened: Date.now() };
  if (!await writeProject(project)) return null;
  recentRecords = [...projects, project];
  return { id: project.id, name: project.name };
}

/** The remembered projects that have no folder handle, which are the ones kept in browser storage. */
export async function storedBrowserRecords(): Promise<readonly ProjectHandle[] | null> {
  return (await readProjects())?.filter((project) => project.root === null).map(({ id, name }) => ({ id, name })) ?? null;
}

/** Remember a browser storage project, or mark it as the most recently opened. */
export async function putBrowserRecord(project: ProjectHandle): Promise<boolean> {
  return writeProject({ id: project.id, name: project.name, root: null, lastOpened: Date.now() });
}

export async function deleteProjectRecord(id: string): Promise<boolean> {
  const database = await openDatabase();
  if (!database) return false;
  return new Promise((resolve) => {
    try {
      const transaction = database.transaction(STORE, "readwrite");
      transaction.objectStore(STORE).delete(id);
      transaction.oncomplete = () => {
        recentRecords = recentRecords?.filter((project) => project.id !== id) ?? null;
        resolve(true);
      };
      transaction.onabort = transaction.onerror = () => {
        reportHostError("projects.delete", transaction.error);
        resolve(false);
      };
    } catch (error) {
      reportHostError("projects.delete", error);
      resolve(false);
    }
  });
}

/** List remembered identities in most-recently-opened order without prompting for permission. */
export async function recentWebProjects(): Promise<readonly ProjectHandle[] | null> {
  const projects = await readProjects();
  if (!projects) return null;
  recentRecords = projects;
  return [...projects].sort((left, right) => right.lastOpened - left.lastOpened).map(({ id, name }) => ({ id, name }));
}

/** Restore a warmed recent handle from a direct user action, requesting permission before crossing an async boundary. */
export async function restoreWebProject(id: string): Promise<RestoredWebProject | null> {
  const stored = recentRecords?.find((project) => project.id === id);
  if (!stored?.root) return null;
  try {
    const permission = await stored.root.requestPermission({ mode: "readwrite" });
    if (permission !== "granted") return null;
    const refreshed = { ...stored, lastOpened: Date.now() };
    if (await writeProject(refreshed)) {
      recentRecords = recentRecords?.map((project) => project.id === stored.id ? refreshed : project) ?? [refreshed];
    }
    return { handle: { id: stored.id, name: stored.name }, root: stored.root };
  } catch (error) {
    reportHostError("projects.restore", error);
    return null;
  }
}

