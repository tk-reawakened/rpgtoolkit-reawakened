import { BrowserWindow, Menu, app, ipcMain, type IpcMainEvent } from "electron";

import type { NativeMenuSnapshot } from "@tk-reawakened/platform-services";

import { updateNativeApplicationMenu } from "./application-menu.ts";
import { isNativeMenuSnapshot, NATIVE_MENU_CHANNELS } from "./native-menu-ipc.ts";

function trustedTopFrame(event: IpcMainEvent, isEditorUrl: (url: string) => boolean): boolean {
  const frame = event.senderFrame;
  return frame !== null && frame.parent === null && isEditorUrl(frame.url);
}

export function installNativeMenu(isEditorUrl: (url: string) => boolean): () => void {
  let current: NativeMenuSnapshot = { revision: 0, commands: [] };
  const windowForCommand = () => BrowserWindow.getFocusedWindow();
  updateNativeApplicationMenu(current, windowForCommand);

  const publishMenu = (event: IpcMainEvent, value: unknown) => {
    if (!trustedTopFrame(event, isEditorUrl) || !isNativeMenuSnapshot(value)) return;
    if (value.revision <= current.revision) return;
    current = value;
    updateNativeApplicationMenu(current, windowForCommand);
  };
  ipcMain.on(NATIVE_MENU_CHANNELS.publish, publishMenu);

  app.on("will-quit", () => {
    ipcMain.removeListener(NATIVE_MENU_CHANNELS.publish, publishMenu);
    Menu.setApplicationMenu(null);
  });
  return () => {
    current = { revision: 0, commands: [] };
    updateNativeApplicationMenu(current, windowForCommand);
  };
}
