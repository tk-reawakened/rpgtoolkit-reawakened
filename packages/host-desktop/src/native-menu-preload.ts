import { contextBridge, ipcRenderer } from "electron";

import { NATIVE_MENU_CHANNELS, type NativeMenuBridge, type NativeMenuInvocation } from "./native-menu-ipc.ts";

const bridge: NativeMenuBridge = {
  publish: (snapshot) => ipcRenderer.send(NATIVE_MENU_CHANNELS.publish, snapshot),
  onCommand(listener) {
    const wrapped = (_event: Electron.IpcRendererEvent, invocation: NativeMenuInvocation): void => listener(invocation);
    ipcRenderer.on(NATIVE_MENU_CHANNELS.command, wrapped);
    return () => ipcRenderer.removeListener(NATIVE_MENU_CHANNELS.command, wrapped);
  },
};

contextBridge.exposeInMainWorld("tkrNativeMenu", bridge);
