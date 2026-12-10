// The only door between the editor page and the main process: four named calls, no channel names of the page's choosing.

import { contextBridge, ipcRenderer } from "electron";

import { CHANNELS, type EditorBridge } from "./ipc.ts";

const bridge: EditorBridge = {
  initialProject: () => ipcRenderer.invoke(CHANNELS.initialProject),
  openProject: () => ipcRenderer.invoke(CHANNELS.openProject),
  fs: (request) => ipcRenderer.invoke(CHANNELS.fs, request),
  ask: (request) => ipcRenderer.invoke(CHANNELS.ask, request),
};

contextBridge.exposeInMainWorld("tkrEditor", bridge);
