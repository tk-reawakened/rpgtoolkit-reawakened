/**
 * Projects kept in the browser's own storage (the origin private file system), for a browser that cannot open a folder
 * (ADR 0048). Each is a folder under one directory of ours, remembered in the same registry as opened folders; the
 * registry holds the name, never the handle, so no browser has to store one or ask permission to use it again.
 */
import { platformError, platformOk, type PlatformResult, type ProjectHandle, type ProjectStoreService, type StoredProjectDraft } from "@tk-reawakened/platform-services";
import { createWebFileSystem } from "./filesystem.ts";
import { reportHostError } from "./host-log.ts";
import { deleteProjectRecord, putBrowserRecord, storedBrowserRecords } from "./projects.ts";

const DIRECTORY = "tkr-editor-browser-projects";
const ID_PREFIX = "browser:";

/** Whether a project identity names one kept in browser storage. */
export function isBrowserProjectId(id: string): boolean {
  return id.startsWith(ID_PREFIX);
}

/** What the store runs over: the page's storage by default, a test's own otherwise. */
export interface BrowserStorageEnvironment {
  /** The directory the stored projects live in. */
  directory(): Promise<FileSystemDirectoryHandle>;
  readonly records: {
    list(): Promise<readonly ProjectHandle[] | null>;
    put(project: ProjectHandle): Promise<boolean>;
    delete(id: string): Promise<boolean>;
  };
  persist(): Promise<boolean>;
  newId(): string;
}

export interface BrowserProjectStore extends ProjectStoreService {
  create(name: string): Promise<PlatformResult<StoredProjectDraft & { readonly root: FileSystemDirectoryHandle }>>;
  /** Look up the stored folder. Recovery must not mark a project as recently opened. */
  open(id: string, intent?: "edit" | "recover"): Promise<{ readonly handle: ProjectHandle; readonly root: FileSystemDirectoryHandle } | null>;
}

const pageEnvironment: BrowserStorageEnvironment = {
  directory: async () => (await navigator.storage.getDirectory()).getDirectoryHandle(DIRECTORY, { create: true }),
  records: { list: storedBrowserRecords, put: putBrowserRecord, delete: deleteProjectRecord },
  persist: async () => (await navigator.storage.persisted?.()) === true || (await navigator.storage.persist?.()) === true,
  newId: () => crypto.randomUUID(),
};

/** Whether this browser has the storage APIs a stored project needs (some can read their storage but not write it). */
export function canStoreBrowserProjects(): boolean {
  return typeof navigator !== "undefined" && typeof navigator.storage?.getDirectory === "function"
    && typeof FileSystemFileHandle !== "undefined" && "createWritable" in FileSystemFileHandle.prototype;
}

const unavailable = (what: string, error: unknown) =>
  platformError("unavailable", `${what}: ${error instanceof Error ? error.message : String(error)}`);
const NO_REGISTRY = "This browser could not read its list of projects.";

export function createBrowserProjectStore(environment: BrowserStorageEnvironment = pageEnvironment): BrowserProjectStore {
  const folderName = (id: string): string => id.slice(ID_PREFIX.length);
  const stored = async (): Promise<readonly ProjectHandle[] | null> =>
    (await environment.records.list())?.filter((project) => isBrowserProjectId(project.id)) ?? null;
  const removeFolder = async (id: string): Promise<void> => {
    try {
      await (await environment.directory()).removeEntry(folderName(id), { recursive: true });
    } catch (error) {
      if (!(error instanceof DOMException && error.name === "NotFoundError")) throw error;
    }
  };
  return {
    async list() {
      const projects = await stored();
      return projects === null ? platformError("unavailable", NO_REGISTRY) : platformOk(projects);
    },
    async create(name) {
      const projects = await stored();
      if (projects === null) return platformError("unavailable", NO_REGISTRY);
      if (projects.some((project) => project.name.toLowerCase() === name.toLowerCase())) {
        return platformError("already-exists", `A project called "${name}" is already kept in this browser.`);
      }
      const project: ProjectHandle = { id: `${ID_PREFIX}${environment.newId()}`, name };
      let root: FileSystemDirectoryHandle;
      try {
        root = await (await environment.directory()).getDirectoryHandle(folderName(project.id), { create: true });
      } catch (error) {
        return unavailable("This browser would not give the editor storage for a project (a private window can cause this)", error);
      }
      return platformOk({
        project,
        root,
        fs: createWebFileSystem(root, project.id),
        commit: async () => await environment.records.put(project)
          ? platformOk(undefined)
          : platformError("io-error", "This browser could not remember the new project, so it was not kept."),
        discard: async () => {
          try { await removeFolder(project.id); }
          catch (error) { reportHostError("browserStorage.discard", error); }
        },
      });
    },
    async remove(id) {
      if (!isBrowserProjectId(id)) return platformError("invalid-request", "That project is not kept in browser storage.");
      try {
        await removeFolder(id);
      } catch (error) {
        return platformError("io-error", `The project's files could not be deleted: ${error instanceof Error ? error.message : String(error)}`);
      }
      return await environment.records.delete(id)
        ? platformOk(undefined)
        : platformError("io-error", "The files were deleted, but this browser could not forget the project's name.");
    },
    async keep() {
      try { return platformOk(await environment.persist()); }
      catch (error) { return unavailable("This browser could not be asked to keep the storage", error); }
    },
    async open(id, intent = "edit") {
      const handle = (await stored())?.find((project) => project.id === id);
      if (handle === undefined) return null;
      try {
        const root = await (await environment.directory()).getDirectoryHandle(folderName(id));
        if (intent === "edit") await environment.records.put(handle);
        return { handle, root };
      } catch (error) {
        reportHostError("browserStorage.open", error);
        return null;
      }
    },
  };
}
