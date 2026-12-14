import { Menu, app, type BrowserWindow, type MenuItemConstructorOptions } from "electron";

import type { NativeMenuCommand, NativeMenuSnapshot } from "@tk-reawakened/platform-services";

import { NATIVE_MENU_CATEGORIES } from "./native-menu-ipc.ts";

const FORBIDDEN_NATIVE_COMMANDS = new Set(["file.openProject", "file.associationGuide", "file.cancelProjectOpen"]);

function displayLabel(command: NativeMenuCommand): string {
  const hint = command.shortcut ?? command.keys;
  return hint === null ? command.label : `${command.label} (${hint})`;
}


export function nativeMenuTemplate(
  snapshot: NativeMenuSnapshot,
  windowForCommand: () => BrowserWindow | null,
  invokeCommand: (id: string, revision: number) => void,
  openProject: () => void,
): MenuItemConstructorOptions[] {
  const commands = snapshot.commands.filter((command) => !FORBIDDEN_NATIVE_COMMANDS.has(command.id));
  const menus: MenuItemConstructorOptions[] = NATIVE_MENU_CATEGORIES.map((category) => ({
    label: category,
    submenu: [
      ...(category === "File" ? [{
        id: "tkr:command:file.openProject",
        label: "Open Project Folder…",
        accelerator: "CommandOrControl+O",
        click: openProject,
      }] : []),
      ...commands.filter((command) => command.category === category).map((command) => {
        // Save belongs to the native menu; other editor shortcuts stay with their focused editor.
        const accelerator = command.id === "file.save" && command.shortcut === "Ctrl+S" ? "CommandOrControl+S" : undefined;
        return {
          id: `tkr:command:${command.id}`,
          label: displayLabel(command),
          enabled: command.enabled,
          ...(accelerator === undefined ? {} : { accelerator }),
          click: () => invokeCommand(command.id, snapshot.revision),
        };
      }),
      ...(category === "Edit" ? [
        { type: "separator" as const },
        { id: "tkr:text:cut", label: "Cut", click: () => windowForCommand()?.webContents.cut() },
        { id: "tkr:text:copy", label: "Copy", click: () => windowForCommand()?.webContents.copy() },
        { id: "tkr:text:paste", label: "Paste", click: () => windowForCommand()?.webContents.paste() },
        { id: "tkr:text:selectAll", label: "Select All", click: () => windowForCommand()?.webContents.selectAll() },
      ] : []),
      ...(category === "File" && process.platform !== "darwin" ? [
        { type: "separator" as const },
        { id: "tkr:command:app.quit", label: "Quit", accelerator: "CommandOrControl+Q", click: () => app.quit() },
      ] : []),
    ],
  }));
  if (process.platform === "darwin") {
    menus.unshift({
      label: app.name,
      submenu: [
        { role: "about" },
        { type: "separator" },
        {
          id: "tkr:app:settings",
          label: "Settings…",
          accelerator: "Command+,",
          enabled: commands.some((command) => command.id === "edit.preferences" && command.enabled),
          click: () => invokeCommand("edit.preferences", snapshot.revision),
        },
        { type: "separator" },
        { role: "services" },
        { type: "separator" },
        { role: "hide" },
        { role: "hideOthers" },
        { role: "unhide" },
        { type: "separator" },
        { id: "tkr:command:app.quit", label: `Quit ${app.name}`, accelerator: "CommandOrControl+Q", click: () => app.quit() },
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

export function updateNativeApplicationMenu(
  snapshot: NativeMenuSnapshot,
  windowForCommand: () => BrowserWindow | null,
  invokeCommand: (id: string, revision: number) => void,
  openProject: () => void,
): void {
  Menu.setApplicationMenu(Menu.buildFromTemplate(nativeMenuTemplate(snapshot, windowForCommand, invokeCommand, openProject)));
}
