// The only door between the editor page and the main process: named calls, no channel names of the page's choosing.

import { contextBridge, ipcRenderer, webUtils } from "electron";

import type { PlatformResult } from "@tk-reawakened/platform-services";

import { CHANNELS, type EditorBridge, type ProjectEntryCandidate, type ProjectEntryNotice, type ProjectFileChange } from "./ipc.ts";
import { openHelpDocumentLink } from "./help-links.ts";

const entryListeners = new Set<(notice: ProjectEntryNotice) => void>();
let pendingEntryNotices: ProjectEntryNotice[] = [];

function dispatchEntryNotice(notice: ProjectEntryNotice): void {
  if (entryListeners.size === 0) {
    pendingEntryNotices.push(notice);
    return;
  }
  for (const listener of [...entryListeners]) listener(notice);
}

ipcRenderer.on(CHANNELS.projectEntryNotice, (_event: unknown, notice: ProjectEntryNotice) => dispatchEntryNotice(notice));

function isProjectDropTarget(event: Event): boolean {
  return event.isTrusted && event.target instanceof Element && event.target.closest("#open-project") !== null;
}

window.addEventListener("dragover", (event) => {
  if (!isProjectDropTarget(event) || !event.dataTransfer?.types.includes("Files")) return;
  event.preventDefault();
});

window.addEventListener("drop", (event) => {
  if (!isProjectDropTarget(event) || !event.dataTransfer?.types.includes("Files")) return;
  event.preventDefault();
  const files = Array.from(event.dataTransfer.files);
  if (files.length !== 1) {
    dispatchEntryNotice({ kind: "rejected", message: "Drop exactly one project folder or one .gam file." });
    return;
  }

  let hostPath = "";
  try { hostPath = webUtils.getPathForFile(files[0]!); }
  catch { /* The page-created File is not a native file-system entry. */ }
  if (hostPath === "") {
    dispatchEntryNotice({ kind: "rejected", message: "That drop is not a local project folder or file." });
    return;
  }

  void ipcRenderer.invoke(CHANNELS.stageDroppedProject, hostPath).then((result: PlatformResult<ProjectEntryCandidate>) => {
    if (result.ok) dispatchEntryNotice({ kind: "candidate", candidate: result.value });
    else dispatchEntryNotice({ kind: "rejected", message: result.error.message });
  }).catch(() => {
    dispatchEntryNotice({ kind: "rejected", message: "The dropped item could not be opened." });
  });
});
window.addEventListener("click", (event) => {
  openHelpDocumentLink(event, (url) => {
    const alert = document.querySelector(".tkr-help-document[open] .tkr-help-link-error");
    if (alert !== null) alert.textContent = "";
    const failed = (message: string): void => {
      if (alert !== null) alert.textContent = message;
      dispatchEntryNotice({ kind: "rejected", message });
    };
    void ipcRenderer.invoke(CHANNELS.openHelpLink, url).then((result: PlatformResult<void>) => {
      if (!result.ok) failed(result.error.message);
    }).catch(() => failed("The Help link could not be opened."));
  });
});

const bridge: EditorBridge = {
  windowsPathSemantics: process.platform === "win32",
  initialProject: () => ipcRenderer.invoke(CHANNELS.initialProject),
  openProject: () => ipcRenderer.invoke(CHANNELS.openProject),
  recentProjects: () => ipcRenderer.invoke(CHANNELS.recentProjects),
  reopenProject: (request) => ipcRenderer.invoke(CHANNELS.reopenProject, request),
  verifyProjectEntry: (request) => ipcRenderer.invoke(CHANNELS.verifyProjectEntry, request),
  activateProject: (request) => ipcRenderer.invoke(CHANNELS.activateProject, request),
  discardProjectEntry: (request) => ipcRenderer.invoke(CHANNELS.discardProjectEntry, request),
  associationGuidance: () => ipcRenderer.invoke(CHANNELS.associationGuidance),
  aboutVersion: () => ipcRenderer.invoke(CHANNELS.aboutVersion),
  openAboutLink: (url) => ipcRenderer.invoke(CHANNELS.openAboutLink, url),
  onProjectEntryNotice: (listener) => {
    entryListeners.add(listener);
    for (const notice of pendingEntryNotices) listener(notice);
    pendingEntryNotices = [];
    return () => { entryListeners.delete(listener); };
  },
  fs: (request) => ipcRenderer.invoke(CHANNELS.fs, request),
  watch: (request) => ipcRenderer.invoke(CHANNELS.watch, request),
  unwatch: (request) => ipcRenderer.invoke(CHANNELS.unwatch, request),
  onFileChange: (listener) => {
    // The page gets the payload only, never the event object and its sender.
    const heard = (_event: unknown, payload: ProjectFileChange): void => listener(payload);
    ipcRenderer.on(CHANNELS.fileChange, heard);
    return () => { ipcRenderer.removeListener(CHANNELS.fileChange, heard); };
  },
  pickSavePath: (request) => ipcRenderer.invoke(CHANNELS.pickSavePath, request),
};

contextBridge.exposeInMainWorld("tkrEditor", bridge);
