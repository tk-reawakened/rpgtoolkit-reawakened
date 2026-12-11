// Cross-package integration tests may exercise the real browser adapters through this test-only subpath: the session
// copy, the folder project over a directory handle the test supplies, and the File System Access file system.
export { createFolderProject, createSessionCopy, createStoredFolderProject, createWorkbench, newWebProject, mountDocumentView, mountEditor, mountGameSettings, openEditor, openGameSettings } from "./index.ts";
export type { NewWebProjectOptions, NewWebProjectResult, DocumentView, EditorOpenResult, EditorView, GameSettingsOpenResult, GameSettingsView, WebProject, WebProjectOptions } from "./index.ts";
export { createWebNativeRegionBrushAuthoring } from "./native-region-brush-authoring.ts";
export { declaredProjectLayouts } from "./workbench.ts";
export { createWebFileSystem } from "./filesystem.ts";
export { createBrowserProjectStore, isBrowserProjectId, type BrowserProjectStore, type BrowserStorageEnvironment } from "./browser-storage.ts";
