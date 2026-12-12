// What cross-package tests need to run the desktop host without Electron (15.3): the page's file service, the bridge
// it speaks, and the main process's request checks.
export type { EditorBridge, FsValue, ProjectFileChange } from "./ipc.ts";
export { validateFsRequest, validateProjectRequest } from "./security.ts";
export { createDesktopStorage } from "./services.ts";
export { createProjectFiles } from "./project-files.ts";
