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

function desktopFileSystem(bridge: EditorBridge, projectId: string, isActive: () => boolean): FileSystemService {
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
  let watches = 0;
  const watch: FileSystemService["watch"] = async (path, onChange) => {
    const stop = bridge.onFileChange((event: ProjectFileChange) => {
      if (isActive() && event.projectId === projectId && concerns(path, event.change.path)) onChange(event.change);
    });
    const started = await bridge.watch({ projectId });
    if (!started.ok) {
      stop();
      return started;
    }
    watches += 1;
    let live = true;
    return platformOk({
      dispose: () => {
        if (!live) return;
        live = false;
        stop();
        watches -= 1;
        // A project that is gone from the main process answers `unavailable`, which needs nothing more here.
        if (watches === 0) void bridge.unwatch({ projectId }).catch(() => undefined);
      },
    });
  };
  return bindProjectFileSystem(projectId, {
    list: (path) => call({ op: "list", projectId, path }),
    read: (path) => call({ op: "read", projectId, path }),
    readBounded,
    write: (path, bytes) => call({ op: "write", projectId, path, bytes }),
    createFolder: (path) => call({ op: "createFolder", projectId, path }),
    stat: (path) => call({ op: "stat", projectId, path }),
    delete: (path) => call({ op: "delete", projectId, path }),
    rename: (from, to) => call({ op: "rename", projectId, path: from, to }),
    watch,
  }, isActive);
}

/** The open folder as the shared workbench takes it: the same calls a browser folder handle answers. */
export function createDesktopStorage(bridge: EditorBridge, project: ProjectHandle, isActive: () => boolean = () => true): ProjectFolderStorage {
  const files = desktopFileSystem(bridge, project.id, isActive);
  return {
    files,
    capabilities: ["fileWatch"],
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
    recent: () => Promise.resolve({ ok: true, value: [project] }),
    nativeMenu: createNativeMenuService(window.tkrNativeMenu),
  };
}
