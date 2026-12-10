// One open project's files in the page, for the shared workbench. It holds no file authority: every call goes to the main process
// over the named bridge, carrying the project it was made for.

import {
  bindProjectFileSystem,
  platformError,
  type FileSystemService,
  type PlatformResult,
  type ProjectHandle,
  type ReadSignal,
} from "@tk-reawakened/platform-services";

import type { ProjectFolderStorage } from "@tk-reawakened/host-web";

import type { EditorBridge, FsRequest, FsValue } from "./ipc.ts";

// No watching yet (15.3): a change another program makes is found when the document is saved.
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
  return bindProjectFileSystem(projectId, {
    list: (path) => call({ op: "list", projectId, path }),
    read: (path) => call({ op: "read", projectId, path }),
    readBounded,
    write: (path, bytes) => call({ op: "write", projectId, path, bytes }),
    createFolder: (path) => call({ op: "createFolder", projectId, path }),
    stat: (path) => call({ op: "stat", projectId, path }),
    delete: (path) => call({ op: "delete", projectId, path }),
    rename: (from, to) => call({ op: "rename", projectId, path: from, to }),
    watch: () => Promise.resolve(platformError("unavailable", "This editor does not watch project changes yet.")),
  }, isActive);
}

/** The open folder as the shared workbench takes it: the same calls a browser folder handle answers. */
export function createDesktopStorage(bridge: EditorBridge, project: ProjectHandle, isActive: () => boolean = () => true): ProjectFolderStorage {
  const files = desktopFileSystem(bridge, project.id, isActive);
  return {
    files,
    async readBytes(path, maxBytes) {
      const read = await files.readProjectBounded(project.id, path, maxBytes, new AbortController().signal);
      if (!read.ok) throw new Error(read.error.message);
      return read.value;
    },
    recent: () => Promise.resolve({ ok: true, value: [project] }),
  };
}
