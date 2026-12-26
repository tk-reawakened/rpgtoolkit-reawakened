import { BrowserWindow, Menu, app, ipcMain, type IpcMainEvent, type WebContents } from "electron";

import type { NativeMenuSnapshot } from "@tk-reawakened/platform-services";

import { updateNativeApplicationMenu } from "./application-menu.ts";
import { isNativeMenuPublication, isTrustedNativeMenuSender, NATIVE_MENU_CHANNELS } from "./native-menu-ipc.ts";

interface WindowMenuState {
  readonly window: BrowserWindow;
  readonly webContents: WebContents;
  snapshot: NativeMenuSnapshot;
  revision: number;
  generation: number;
  ready: boolean;
  openProjectPending: boolean;
}

const EMPTY_MENU: NativeMenuSnapshot = { revision: 0, commands: [] };


export type AttachNativeMenu = (window: BrowserWindow) => () => void;

export function installNativeMenu(
  isEditorUrl: (url: string) => boolean,
  ensureWindow: () => BrowserWindow,
): AttachNativeMenu {
  const states = new Map<number, WindowMenuState>();
  let active: WindowMenuState | null = null;

  const windowForCommand = (): BrowserWindow | null => active !== null && active.ready
    && !active.window.isDestroyed() && !active.webContents.isDestroyed()
    ? active.window
    : null;
  const render = (): void => {
    const state = active;
    const generation = state?.generation;
    updateNativeApplicationMenu(
      state?.snapshot ?? EMPTY_MENU,
      windowForCommand,
      (id, revision) => {
        if (state === null || generation === undefined || active !== state || !state.ready || state.window.isDestroyed()
          || state.webContents.isDestroyed() || generation !== state.generation || revision !== state.revision) return;
        state.webContents.send(NATIVE_MENU_CHANNELS.command, { id, revision, generation });
      },
      requestOpenProject,
    );
  };
  const sendOpenProject = (state: WindowMenuState): void => {
    if (!state.ready || state.window.isDestroyed() || state.webContents.isDestroyed()) {
      state.openProjectPending = true;
      return;
    }
    state.openProjectPending = false;
    state.webContents.send(NATIVE_MENU_CHANNELS.command, {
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
    if (state === undefined || !isTrustedNativeMenuSender(event, isEditorUrl)
      || !isNativeMenuPublication(value, state.generation)) return;
    const snapshot = value.snapshot;
    if (snapshot.revision <= state.revision) return;
    state.snapshot = snapshot;
    state.revision = snapshot.revision;
    // The window that owns the menu repaints it whether or not it has focus: a menu left on an older publication has its
    // clicks dropped by the revision check above (#5263).
    if (active === state || state.window.isFocused() || active === null) {
      active = state;
      render();
    }
    if (state.ready && state.openProjectPending) sendOpenProject(state);
  };
  const readGeneration = (event: IpcMainEvent): void => {
    const state = states.get(event.sender.id);
    event.returnValue = state !== undefined && isTrustedNativeMenuSender(event, isEditorUrl) ? state.generation : 0;
  };
  ipcMain.on(NATIVE_MENU_CHANNELS.publish, publishMenu);
  ipcMain.on(NATIVE_MENU_CHANNELS.generation, readGeneration);

  const detachWindow = (window: BrowserWindow): (() => void) => {
    const webContents = window.webContents;
    const webContentsId = webContents.id;
    const state: WindowMenuState = {
      window,
      webContents,
      snapshot: EMPTY_MENU,
      revision: 0,
      generation: 1,
      ready: false,
      openProjectPending: false,
    };
    states.set(webContentsId, state);
    active = state;
    render();

    const onStartNavigation = (_event: Electron.Event, url: string, isInPlace: boolean, isMainFrame: boolean): void => {
      if (!isMainFrame || isInPlace || !isEditorUrl(url)) return;
      state.generation++;
      state.snapshot = EMPTY_MENU;
      state.revision = 0;
      state.ready = false;
      if (active === state) render();
    };
    const onFinishLoad = (): void => {
      state.ready = !webContents.isDestroyed() && isEditorUrl(webContents.mainFrame.url);
      if (active === state) render();
      if (state.ready && state.openProjectPending) sendOpenProject(state);
    };
    const onRendererGone = (): void => {
      state.generation++;
      state.snapshot = EMPTY_MENU;
      state.revision = 0;
      state.ready = false;
      if (active === state) render();
    };
    const onFocus = (): void => {
      if (active !== state) active = state;
      render();
    };
    webContents.on("did-start-navigation", onStartNavigation);
    webContents.on("did-finish-load", onFinishLoad);
    webContents.on("render-process-gone", onRendererGone);
    window.on("focus", onFocus);

    let detached = false;
    return () => {
      if (detached) return;
      detached = true;
      if (!webContents.isDestroyed()) {
        webContents.removeListener("did-start-navigation", onStartNavigation);
        webContents.removeListener("did-finish-load", onFinishLoad);
        webContents.removeListener("render-process-gone", onRendererGone);
      }
      window.removeListener("focus", onFocus);
      states.delete(webContentsId);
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
