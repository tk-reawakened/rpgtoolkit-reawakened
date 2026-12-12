import { Menu, app, type BrowserWindow, type MenuItemConstructorOptions } from "electron";

import type { NativeMenuCommand, NativeMenuSnapshot } from "@tk-reawakened/platform-services";

import { NATIVE_MENU_ACCELERATORS, NATIVE_MENU_CATEGORIES, NATIVE_MENU_CHANNELS } from "./native-menu-ipc.ts";

const FORBIDDEN_NATIVE_COMMANDS = new Set(["file.openProject", "file.associationGuide", "file.cancelProjectOpen"]);

function accelerator(command: NativeMenuCommand): string | undefined {
  // `shortcut` is display-only, and editor-local `keys` belong to their DOM scopes. Only these workbench-wide
  // bindings own native accelerators; Electron routes their commands back through the checked registry bridge.
  return NATIVE_MENU_ACCELERATORS[command.id];
}

export function nativeMenuTemplate(snapshot: NativeMenuSnapshot, windowForCommand: () => BrowserWindow | null): MenuItemConstructorOptions[] {
  const commands = snapshot.commands.filter((command) => !FORBIDDEN_NATIVE_COMMANDS.has(command.id));
  const menus: MenuItemConstructorOptions[] = NATIVE_MENU_CATEGORIES.map((category) => ({
    label: category,
    submenu: [
      ...(category === "File" ? [{
        id: "tkr:command:file.openProject",
        label: "Open Project Folder…",
        accelerator: "CommandOrControl+O",
        click: () => {
          const window = windowForCommand();
          if (window !== null && !window.isDestroyed()) {
            window.webContents.send(NATIVE_MENU_CHANNELS.command, { id: "file.openProject", revision: 0 });
          }
        },
      }] : []),
      ...commands.filter((command) => command.category === category).map((command) => {
        const shortcut = accelerator(command);
        return {
          id: `tkr:command:${command.id}`,
          label: command.label,
          enabled: command.enabled,
          ...(shortcut === undefined ? {} : { accelerator: shortcut }),
          click: () => {
            const window = windowForCommand();
            if (window !== null && !window.isDestroyed()) {
              window.webContents.send(NATIVE_MENU_CHANNELS.command, { id: command.id, revision: snapshot.revision });
            }
          },
        };
      }),
      ...(category === "Edit" ? [
        { type: "separator" as const },
        { role: "cut" as const },
        { role: "copy" as const },
        { role: "paste" as const },
        { role: "selectAll" as const },
      ] : []),
      ...(category === "File" && process.platform !== "darwin" ? [
        { type: "separator" as const },
        { role: "quit" as const, accelerator: "CommandOrControl+Q" },
      ] : []),
    ],
  }));
  if (process.platform === "darwin") {
    menus.unshift({
      label: app.name,
      submenu: [
        { role: "about" },
        { type: "separator" },
        { label: "Settings…", accelerator: "Command+,", click: () => windowForCommand()?.webContents.send(NATIVE_MENU_CHANNELS.command, { id: "edit.preferences", revision: snapshot.revision }) },
        { type: "separator" },
        { role: "services" },
        { type: "separator" },
        { role: "hide" },
        { role: "hideOthers" },
        { role: "unhide" },
        { type: "separator" },
        { role: "quit" },
      ],
    });
  }
  menus.push({
    label: "Window",
    submenu: process.platform === "darwin"
      ? [{ role: "minimize" }, { role: "zoom" }, { type: "separator" }, { role: "front" }]
      : [{ role: "minimize" }, { role: "zoom" }],
  });
  return menus;
}

export function updateNativeApplicationMenu(snapshot: NativeMenuSnapshot, windowForCommand: () => BrowserWindow | null): void {
  Menu.setApplicationMenu(Menu.buildFromTemplate(nativeMenuTemplate(snapshot, windowForCommand)));
}
