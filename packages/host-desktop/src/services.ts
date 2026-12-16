// One open project's files in the page, for the shared workbench. It holds no file authority: every call goes to the main process
// over the named bridge, carrying the project it was made for.

import {
  bindProjectFileSystem,
  platformError,
  type DialogService,
  type FileSystemService,
  platformOk,
  type PlatformResult,
  type ProjectHandle,
  type ReadSignal,
} from "@tk-reawakened/platform-services";

import type { ProjectFolderStorage } from "@tk-reawakened/host-web";

import type { EditorBridge, FsRequest, FsValue, ProjectFileChange } from "./ipc.ts";
import { createNativeMenuService } from "./native-menu-client.ts";

/** Whether a change at `changed` can matter to a watch on `watched`: inside it, or a folder above it. */
function concerns(watched: string, changed: string): boolean {
  return watched === "" || changed === "" || watched === changed
    || changed.startsWith(`${watched}/`) || watched.startsWith(`${changed}/`);
}

interface DesktopFileSystem {
  readonly files: FileSystemService;
  readonly activateWatches: () => Promise<string | null>;
}

function desktopFileSystem(
  bridge: EditorBridge,
  projectId: string,
  isActive: () => boolean,
  deferWatches: boolean,
): DesktopFileSystem {
  const call = async <T extends FsValue>(request: FsRequest): Promise<PlatformResult<T>> => {
    try {
      return (await bridge.fs(request)) as PlatformResult<T>;
    } catch {
      return platformError("io-error", `${request.path}: the editor could not reach its file service.`);
    }
  };
  const readBounded = async (path: string, maxBytes: number, signal: ReadSignal): Promise<PlatformResult<Uint8Array>> => {
    const cancelled = () => platformError("io-error", `Project read was cancelled: ${path}.`);
    if (signal.aborted) return cancelled();
    const result = await call<Uint8Array>({ op: "readBounded", projectId, path, maxBytes });
    return signal.aborted ? cancelled() : result;
  };
  let watchesDeferred = deferWatches;
  const pendingWatches = new Set<() => Promise<PlatformResult<void>>>();
  const watch: FileSystemService["watch"] = async (path, onChange) => {
    let live = true;
    let registered = false;
    let watchId: string | null = null;
    const stop = bridge.onFileChange((event: ProjectFileChange) => {
      if (live && isActive() && event.projectId === projectId && concerns(path, event.change.path)) onChange(event.change);
    });
    const start = async (): Promise<PlatformResult<void>> => {
      if (!live || registered) return platformOk(undefined);
      const started = await bridge.watch({ projectId });
      if (!started.ok) return started;
      pendingWatches.delete(start);
      if (!live) {
        await bridge.unwatch({ projectId, watchId: started.value }).catch(() => undefined);
        return platformOk(undefined);
      }
      registered = true;
      watchId = started.value;
      return platformOk(undefined);
    };
    const dispose = (): void => {
      if (!live) return;
      live = false;
      pendingWatches.delete(start);
      stop();
      if (!registered || watchId === null) return;
      registered = false;
      const endedWatchId = watchId;
      watchId = null;
      // A project that is gone from the main process answers `unavailable`, which needs nothing more here.
      void bridge.unwatch({ projectId, watchId: endedWatchId }).catch(() => undefined);
    };
    if (watchesDeferred) {
      pendingWatches.add(start);
    } else {
      const started = await start();
      if (!started.ok) {
        dispose();
        return started;
      }
    }
    return platformOk({ dispose });
  };
  const activateWatches = async (): Promise<string | null> => {
    watchesDeferred = false;
    for (const start of pendingWatches) {
      const started = await start();
      if (!started.ok) return started.error.message;
    }
    return null;
  };
  const files = bindProjectFileSystem(projectId, {
    list: (path) => call({ op: "list", projectId, path }),
    read: (path) => call({ op: "read", projectId, path }),
    readLink: (path) => call<string>({ op: "readLink", projectId, path }),
    readBounded,
    write: (path, bytes) => call({ op: "write", projectId, path, bytes }),
    createFolder: (path) => call({ op: "createFolder", projectId, path }),
    stat: (path) => call({ op: "stat", projectId, path }),
    delete: (path) => call({ op: "delete", projectId, path }),
    rename: (from, to) => call({ op: "rename", projectId, path: from, to }),
    watch,
  }, isActive);
  return { files, activateWatches };
}

/** The open folder as the shared workbench takes it: the same calls a browser folder handle answers. */
export interface DesktopProjectFolderStorage extends ProjectFolderStorage {
  /** Start deferred watchers after the main process grants this candidate active file authority. */
  activateWatches(): Promise<string | null>;
  /** Publish this project's staged menu only after the project becomes active. */
  activateNativeMenu(): void;
  /** Stop this project publishing menu snapshots before its workbench is retired. */
  deactivateNativeMenu(): void;
}

export function createDesktopStorage(
  bridge: EditorBridge,
  project: ProjectHandle,
  isActive: () => boolean = () => true,
  deferWatches = false,
  deferNativeMenu = false,
): DesktopProjectFolderStorage {
  const desktop = desktopFileSystem(bridge, project.id, isActive, deferWatches);
  const files = desktop.files;
  const nativeMenu = createNativeMenuService(window.tkrNativeMenu, !deferNativeMenu);
  return {
    files,
    capabilities: ["fileWatch"],
    symlinkTargetStyle: bridge.windowsPathSemantics ? "windows" : "posix",
    // The question stays the page's own; the save destination is the system's window.
    dialogs: (page: DialogService): DialogService => ({
      ask: (question) => page.ask(question),
      ...(page.pickFile === undefined ? {} : { pickFile: (request) => page.pickFile!(request) }),
      async pickSavePath({ suggested }) {
        const picked = await bridge.pickSavePath({ projectId: project.id, suggested });
        if (!picked.ok) throw new Error(picked.error.message);
        return picked.value;
      },
    }),
    async readBytes(path, maxBytes) {
      const read = await files.readProjectBounded(project.id, path, maxBytes, new AbortController().signal);
      if (!read.ok) throw new Error(read.error.message);
      return read.value;
    },
    recent: async () => {
      const recent = await bridge.recentProjects();
      return recent.ok ? platformOk(recent.value.map(({ project }) => project)) : recent;
    },
    activateWatches: desktop.activateWatches,
    nativeMenu,
    activateNativeMenu: () => nativeMenu.activate(),
    deactivateNativeMenu: () => nativeMenu.deactivate(),
  };
}
