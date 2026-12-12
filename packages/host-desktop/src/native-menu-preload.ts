import { contextBridge, ipcRenderer } from "electron";

import { NATIVE_MENU_CHANNELS, type NativeMenuBridge, type NativeMenuInvocation } from "./native-menu-ipc.ts";

const generation = ipcRenderer.sendSync(NATIVE_MENU_CHANNELS.generation);
const bridge: NativeMenuBridge = {
  publish: (snapshot) => ipcRenderer.send(NATIVE_MENU_CHANNELS.publish, { generation, snapshot }),
  onCommand(listener) {
    const wrapped = (_event: Electron.IpcRendererEvent, invocation: NativeMenuInvocation & { readonly generation: number }): void => {
      if (invocation.generation === generation) listener({ id: invocation.id, revision: invocation.revision });
    };
    ipcRenderer.on(NATIVE_MENU_CHANNELS.command, wrapped);
    return () => ipcRenderer.removeListener(NATIVE_MENU_CHANNELS.command, wrapped);
  },
};

contextBridge.exposeInMainWorld("tkrNativeMenu", bridge);
