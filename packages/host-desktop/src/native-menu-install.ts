import { BrowserWindow, Menu, app, ipcMain, type IpcMainEvent } from "electron";

import type { NativeMenuSnapshot } from "@tk-reawakened/platform-services";

import { updateNativeApplicationMenu } from "./application-menu.ts";
import { isNativeMenuPublication, NATIVE_MENU_CHANNELS } from "./native-menu-ipc.ts";

interface WindowMenuState {
  readonly window: BrowserWindow;
  snapshot: NativeMenuSnapshot;
  revision: number;
  generation: number;
  ready: boolean;
  openProjectPending: boolean;
}

const EMPTY_MENU: NativeMenuSnapshot = { revision: 0, commands: [] };

function trustedTopFrame(event: IpcMainEvent, isEditorUrl: (url: string) => boolean): boolean {
  const frame = event.senderFrame;
  return frame !== null && frame === event.sender.mainFrame && frame.parent === null && isEditorUrl(frame.url);
}

export type AttachNativeMenu = (window: BrowserWindow) => () => void;

export function installNativeMenu(
  isEditorUrl: (url: string) => boolean,
  ensureWindow: () => BrowserWindow,
): AttachNativeMenu {
  const states = new Map<number, WindowMenuState>();
  let active: WindowMenuState | null = null;

  const windowForCommand = (): BrowserWindow | null => active !== null && !active.window.isDestroyed() ? active.window : null;
  const render = (): void => {
    const state = active;
    updateNativeApplicationMenu(
      state?.snapshot ?? EMPTY_MENU,
      windowForCommand,
      (id, revision) => {
        if (state === null || active !== state || !state.ready || state.window.isDestroyed() || revision !== state.revision) return;
        state.window.webContents.send(NATIVE_MENU_CHANNELS.command, { id, revision, generation: state.generation });
      },
      requestOpenProject,
    );
  };
  const sendOpenProject = (state: WindowMenuState): void => {
    if (!state.ready || state.revision === 0 || state.window.isDestroyed()) {
      state.openProjectPending = true;
      return;
    }
    state.openProjectPending = false;
    state.window.webContents.send(NATIVE_MENU_CHANNELS.command, {
      id: "file.openProject",
      revision: 0,
      generation: state.generation,
    });
  };
  const requestOpenProject = (): void => {
    let state = active;
    if (state === null || state.window.isDestroyed()) {
      const window = ensureWindow();
      state = states.get(window.webContents.id) ?? null;
    }
    if (state !== null) sendOpenProject(state);
  };

  const publishMenu = (event: IpcMainEvent, value: unknown): void => {
    const state = states.get(event.sender.id);
    if (state === undefined || !trustedTopFrame(event, isEditorUrl)
      || !isNativeMenuPublication(value, state.generation)) return;
    const snapshot = value.snapshot;
    if (snapshot.revision <= state.revision) return;
    state.snapshot = snapshot;
    state.revision = snapshot.revision;
    if (state.window.isFocused() || active === null) {
      active = state;
      render();
    }
    if (state.ready && state.openProjectPending) sendOpenProject(state);
  };
  const readGeneration = (event: IpcMainEvent): void => {
    const state = states.get(event.sender.id);
    event.returnValue = state !== undefined && trustedTopFrame(event, isEditorUrl) ? state.generation : 0;
  };
  ipcMain.on(NATIVE_MENU_CHANNELS.publish, publishMenu);
  ipcMain.on(NATIVE_MENU_CHANNELS.generation, readGeneration);

  const detachWindow = (window: BrowserWindow): (() => void) => {
    const state: WindowMenuState = {
      window,
      snapshot: EMPTY_MENU,
      revision: 0,
      generation: 1,
      ready: false,
      openProjectPending: false,
    };
    states.set(window.webContents.id, state);
    active = state;
    render();

    const onStartNavigation = (_event: Electron.Event, _url: string, isInPlace: boolean, isMainFrame: boolean): void => {
      if (!isMainFrame || isInPlace) return;
      state.generation++;
      state.snapshot = EMPTY_MENU;
      state.revision = 0;
      state.ready = false;
      if (active === state) render();
    };
    const onFinishLoad = (): void => {
      state.ready = isEditorUrl(window.webContents.mainFrame.url);
      if (active === state) render();
      if (state.ready && state.openProjectPending) sendOpenProject(state);
    };
    const onFocus = (): void => {
      if (active !== state) {
        active = state;
        render();
      }
    };
    window.webContents.on("did-start-navigation", onStartNavigation);
    window.webContents.on("did-finish-load", onFinishLoad);
    window.on("focus", onFocus);

    let detached = false;
    return () => {
      if (detached) return;
      detached = true;
      window.webContents.removeListener("did-start-navigation", onStartNavigation);
      window.webContents.removeListener("did-finish-load", onFinishLoad);
      window.removeListener("focus", onFocus);
      states.delete(window.webContents.id);
      if (active === state) {
        active = [...states.values()].find((other) => other.window.isFocused() && !other.window.isDestroyed())
          ?? [...states.values()].find((other) => !other.window.isDestroyed()) ?? null;
        render();
      }
    };
  };

  updateNativeApplicationMenu(EMPTY_MENU, windowForCommand, () => {}, requestOpenProject);
  app.on("will-quit", () => {
    ipcMain.removeListener(NATIVE_MENU_CHANNELS.publish, publishMenu);
    ipcMain.removeListener(NATIVE_MENU_CHANNELS.generation, readGeneration);
    Menu.setApplicationMenu(null);
  });
  return detachWindow;
}
