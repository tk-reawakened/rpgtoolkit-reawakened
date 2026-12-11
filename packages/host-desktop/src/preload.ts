// The only door between the editor page and the main process: named calls, no channel names of the page's choosing.

import { contextBridge, ipcRenderer } from "electron";

import { CHANNELS, type EditorBridge, type ProjectFileChange } from "./ipc.ts";

const bridge: EditorBridge = {
  initialProject: () => ipcRenderer.invoke(CHANNELS.initialProject),
  openProject: () => ipcRenderer.invoke(CHANNELS.openProject),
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
