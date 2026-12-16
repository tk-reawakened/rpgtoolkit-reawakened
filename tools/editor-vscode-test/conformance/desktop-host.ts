// The desktop editor under the conformance suite (15.3): the real `createDesktopStorage` and its bridge protocol, the
// real request validation of the main process, and the real shared workspace and view. Electron's IPC, the disk and the
// system watcher are played here over the in-memory folder, so the cases stay fast and deterministic; the real file
// service and watcher have their own tests in `host-desktop`, and the real window in `tools/desktop`.
import { createFolderProject, createStoredFolderProject } from "@tk-reawakened/host-web/testing";
import type { FileChange, PlatformResult } from "@tk-reawakened/platform-services";
import { createDesktopStorage, validateFsRequest, validateProjectRequest, type EditorBridge, type FsValue, type ProjectFileChange } from "@tk-reawakened/host-desktop/testing";
import { createPageConformanceHost } from "./web-host.ts";
import type { ConformanceHost } from "./suite.ts";
import type { Act } from "./view.ts";

const ID = "desktop:conformance";

export function createDesktopConformanceHost(fixture: Uint8Array, act: Act): ConformanceHost {
  return createPageConformanceHost(fixture, act, ({ root, dialogs }) => {
    const files = createFolderProject(root, { id: ID, name: "Conformance" }).services.fs;
    const listeners = new Set<(event: ProjectFileChange) => void>();
    const watchIds = new Set<string>();
    let nextWatchId = 0;
    const changed = (path: string, kind: FileChange["kind"] = "changed"): void => {
      queueMicrotask(() => {
        if (watchIds.size === 0) return;
        for (const listener of [...listeners]) listener({ projectId: ID, change: { kind, path } });
      });
    };
    const refused = (code: "invalid-request" | "invalid-path" | "unavailable", message: string) =>
      ({ ok: false, error: { code, message } }) as const;
    const bridge: EditorBridge = {
      windowsPathSemantics: false,
      initialProject: async () => null,
      openProject: async () => refused("unavailable", "No folder was chosen."),
      recentProjects: async () => ({ ok: true, value: [] }),
      reopenProject: async () => refused("unavailable", "No recent project is recorded here."),
      verifyProjectEntry: async () => refused("unavailable", "No project entry is staged."),
      activateProject: async () => refused("unavailable", "No project entry is staged."),
      discardProjectEntry: async () => ({ ok: true, value: undefined }),
      associationGuidance: async () => ({ ok: true, value: { available: false, message: "Unsupported in this test host." } }),
      aboutVersion: async () => ({ ok: true, value: "0.0.0" }),
      openAboutLink: async () => refused("unavailable", "About links are not available in this test host."),
      onProjectEntryNotice: () => () => {},
      async fs(value) {
        const checked = validateFsRequest(structuredClone(value), ID);
        if (!checked.ok) return refused(checked.code, checked.message);
        const request = checked.request;
        switch (request.op) {
          case "list": return files.list(request.path) as Promise<PlatformResult<FsValue>>;
          case "read": return files.read(request.path);
          case "readLink": return files.readLink === undefined
            ? refused("unavailable", "This test filesystem cannot read symbolic links.")
            : files.readLink(request.path);
          case "readBounded": return files.readProjectBounded(ID, request.path, request.maxBytes, new AbortController().signal);
          case "stat": return files.stat(request.path);
          case "createFolder": return files.createFolder(request.path);
          case "write": {
            const written = await files.write(request.path, request.bytes);
            changed(request.path);
            return written;
          }
          case "delete": {
            const deleted = await files.delete(request.path);
            changed(request.path, "deleted");
            return deleted;
          }
          case "rename": return files.rename(request.path, request.to);
        }
      },
      async watch(request) {
        const checked = validateProjectRequest(request, ID, ["projectId"]);
        if (!checked.ok) return refused(checked.code, checked.message);
        const watchId = `desktop-conformance-watch:${++nextWatchId}`;
        watchIds.add(watchId);
        return { ok: true, value: watchId };
      },
      async unwatch(request) {
        if (request.projectId !== ID || !watchIds.delete(request.watchId)) {
          return refused("unavailable", "The desktop conformance watch is no longer active.");
        }
        return { ok: true, value: undefined };
      },
      onFileChange(listener) {
        listeners.add(listener);
        return () => { listeners.delete(listener); };
      },
      pickSavePath: async ({ suggested }) => ({ ok: true, value: await dialogs.pickSavePath({ document: suggested, suggested }) }),
    };
    const handle = { id: ID, name: "Conformance" };
    return {
      name: "desktop host",
      project: createStoredFolderProject(createDesktopStorage(bridge, handle), handle, { dialogs }),
      changed,
    };
  });
}
