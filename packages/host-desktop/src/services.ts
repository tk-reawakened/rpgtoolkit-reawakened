// The desktop `platform-services` for one open project. It holds no file authority: every call goes to the main process
// over the named bridge, carrying the project it was made for.

import {
  bindProjectFileSystem,
  platformError,
  type Capability,
  type FileSystemService,
  type PlatformResult,
  type PlatformServices,
  type ProjectHandle,
  type ReadSignal,
} from "@tk-reawakened/platform-services";

import type { EditorBridge, FsRequest, FsValue } from "./ipc.ts";

/** No `fileWatch` yet (15.3): a change another program makes is found when the document is saved. */
const CAPABILITIES: readonly Capability[] = ["folderWrite", "stableProjectHandle", "conflictReload", "conflictAutoSave"];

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

export function createDesktopServices(bridge: EditorBridge, project: ProjectHandle, isActive: () => boolean = () => true): PlatformServices {
  return {
    capabilities: new Set(CAPABILITIES),
    fs: desktopFileSystem(bridge, project.id, isActive),
    project: {
      open: () => bridge.openProject(),
      recent: () => Promise.resolve({ ok: true, value: [project] }),
    },
    settings: {
      get: () => Promise.resolve({ ok: true, value: null }),
      set: () => Promise.resolve(platformError("unavailable", "This editor does not store preferences yet.")),
    },
    // The workspace supplies its own `document` service to views; a view mounted without one records nothing here.
    document: { edited: () => {} },
    dialogs: {
      async ask(question) {
        const cancel = question.choices.findIndex((choice) => choice.id === question.cancel);
        const chosen = await bridge.ask({
          message: question.message,
          detail: question.detail,
          labels: question.choices.map((choice) => choice.label),
          cancel,
        });
        return question.choices[chosen]?.id ?? question.cancel;
      },
      // Save As arrives with the desktop document lifecycle (15.3); until then it is a cancelled choice.
      pickSavePath: () => Promise.resolve(null),
    },
  };
}
