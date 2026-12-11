/**
 * `host-desktop` — the **editor's** Electron main process (15.1; ADR 0013 decisions 1 to 3). It is its own application,
 * with its own name and data directory, and shares no code with the player.
 *
 * It serves only the bundled editor page over `app://` (never `loadFile`, no service worker), and it alone holds file
 * authority: one project folder, chosen by the user through the picker or the `--project` argument. The page can ask for
 * files inside it through the preload's named calls and can never name a folder itself.
 *
 * `guardrail-exception: G6 ADR-0013` — the Electron binary embeds a Chromium inventory with two licences our gate blocks;
 * the exception and its inventory check are recorded once for both applications in ADR 0013.
 */

import { app, BrowserWindow, dialog, ipcMain, protocol, type IpcMainInvokeEvent } from "electron";

import { createHash } from "node:crypto";
import { readFileSync, statSync } from "node:fs";
import { basename, extname, join, resolve } from "node:path";

import { platformError, platformOk, type PlatformResult, type ProjectHandle } from "@tk-reawakened/platform-services";

import { CHANNELS, type FsValue } from "./ipc.ts";
import { createProjectFiles, type ProjectFiles } from "./project-files.ts";
import {
  EDITOR_DOCUMENT_URL,
  SECURITY_HEADERS,
  appAssetPath,
  isAllowedPermission,
  isEditorDocumentUrl,
  validateFsRequest,
} from "./security.ts";

protocol.registerSchemesAsPrivileged([
  { scheme: "app", privileges: { standard: true, secure: true, supportFetchAPI: true, corsEnabled: true } },
]);

function argument(name: string): string | null {
  const at = process.argv.indexOf(name);
  return at >= 0 ? process.argv[at + 1] ?? null : null;
}

app.setName("TK Reawakened Editor");
const userData = argument("--user-data-dir");
if (userData !== null) app.setPath("userData", resolve(userData));

const TYPES: Readonly<Record<string, string>> = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".png": "image/png",
};

/** The one project this window may touch. A request for any other id is refused. */
let current: { readonly handle: ProjectHandle; readonly files: ProjectFiles } | null = null;

async function useProject(folder: string): Promise<PlatformResult<ProjectHandle>> {
  try {
    if (!statSync(folder).isDirectory()) return platformError("not-a-directory", "The chosen project is not a folder.");
    const files = await createProjectFiles(folder);
    const id = `desktop:${createHash("sha256").update(files.root).digest("hex").slice(0, 32)}`;
    current = { handle: { id, name: basename(files.root) }, files };
    return platformOk(current.handle);
  } catch {
    return platformError("not-found", "The project folder could not be opened.");
  }
}

function fromEditor(event: IpcMainInvokeEvent): boolean {
  const frame = event.senderFrame;
  // Only the top frame of the editor document itself may call. A child frame gets no Node access and no request here;
  // the policy refuses frames as well, so this is the second lock on the same door.
  return frame !== null && frame.parent === null && isEditorDocumentUrl(frame.url);
}

function refused(): PlatformResult<never> {
  return platformError("permission-denied", "The request did not come from the editor.");
}

async function fsRequest(value: unknown): Promise<PlatformResult<FsValue>> {
  // Bound once: a project switch cannot redirect a request that is already running.
  const project = current;
  if (project === null) return platformError("unavailable", "The document's project is unavailable.");
  const checked = validateFsRequest(value, project.handle.id);
  if (!checked.ok) return platformError(checked.code, checked.message);
  const { files } = project;
  const request = checked.request;
  switch (request.op) {
    case "list": return files.list(request.path);
    case "read": return files.read(request.path);
    case "readBounded": return files.readBounded(request.path, request.maxBytes);
    case "write": return files.write(request.path, request.bytes);
    case "createFolder": return files.createFolder(request.path);
    case "stat": return files.stat(request.path);
    case "delete": return files.delete(request.path);
    case "rename": return files.rename(request.path, request.to);
    default: return platformError("invalid-request", "Malformed file request.");
  }
}

function handle(): void {
  ipcMain.handle(CHANNELS.initialProject, async (event) => {
    if (!fromEditor(event)) return refused();
    const named = argument("--project");
    if (current !== null) return platformOk(current.handle);
    return named === null ? null : useProject(resolve(named));
  });
  ipcMain.handle(CHANNELS.openProject, async (event) => {
    const window = BrowserWindow.fromWebContents(event.sender);
    if (!fromEditor(event) || window === null) return refused();
    const picked = await dialog.showOpenDialog(window, { title: "Open project folder", properties: ["openDirectory"] });
    const folder = picked.filePaths[0];
    return picked.canceled || folder === undefined ? platformError("unavailable", "No folder was chosen.") : useProject(folder);
  });
  ipcMain.handle(CHANNELS.fs, async (event, request: unknown) => (fromEditor(event) ? fsRequest(request) : refused()));
}

function serve(): void {
  const root = resolve(__dirname, "renderer");
  protocol.handle("app", (request) => {
    // A service worker script is refused at the door as well as by the policy, so no worker can be installed even if a
    // future edit relaxed `worker-src`.
    if (String(request.destination) === "serviceworker") {
      return new Response("Forbidden", { status: 403, headers: SECURITY_HEADERS });
    }
    const asset = appAssetPath(root, request.url);
    if (!asset.ok) return new Response("Forbidden", { status: 403, headers: SECURITY_HEADERS });
    try {
      return new Response(new Uint8Array(readFileSync(asset.file)), {
        headers: { ...SECURITY_HEADERS, "content-type": TYPES[extname(asset.file)] ?? "application/octet-stream" },
      });
    } catch {
      return new Response("Not found", { status: 404, headers: SECURITY_HEADERS });
    }
  });
}

function createWindow(): void {
  const window = new BrowserWindow({
    width: 1440,
    height: 900,
    title: "TK Reawakened Editor",
    webPreferences: {
      preload: join(__dirname, "preload.js"),
      contextIsolation: true,
      nodeIntegration: false,
      nodeIntegrationInWorker: false,
      nodeIntegrationInSubFrames: false,
      sandbox: true,
      webSecurity: true,
      allowRunningInsecureContent: false,
      experimentalFeatures: false,
      webviewTag: false,
    },
  });
  // The window opens nothing, navigates nowhere else and carries no webview; the policy refuses frames and workers too.
  window.webContents.setWindowOpenHandler(() => ({ action: "deny" }));
  const stay = (event: Electron.Event, url: string): void => {
    if (!isEditorDocumentUrl(url)) event.preventDefault();
  };
  window.webContents.on("will-navigate", stay);
  window.webContents.on("will-redirect", stay);
  window.webContents.on("will-attach-webview", (event) => event.preventDefault());
  // The editor's own page may use the clipboard, for copy and paste on boards and in forms; nothing else is granted.
  window.webContents.session.setPermissionRequestHandler((_contents, permission, callback, details) => {
    callback(isAllowedPermission(permission, details.requestingUrl));
  });
  window.webContents.session.setPermissionCheckHandler((_contents, permission, origin, details) => {
    return isAllowedPermission(permission, details.requestingUrl ?? origin);
  });
  // The page asks to stay while it holds unsaved work. Closing or quitting then needs the user's word.
  window.webContents.on("will-prevent-unload", (event) => {
    const answer = dialog.showMessageBoxSync(window, {
      type: "warning",
      message: "Discard unsaved changes?",
      detail: "Changes you have not saved will be lost.",
      buttons: ["Keep editing", "Discard changes"],
      cancelId: 0,
      defaultId: 0,
    });
    if (answer === 1) event.preventDefault();
  });
  void window.loadURL(EDITOR_DOCUMENT_URL);
}

void app.whenReady().then(() => {
  serve();
  handle();
  createWindow();
  app.on("activate", () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow();
  });
});

app.on("window-all-closed", () => {
  if (process.platform !== "darwin") app.quit();
});
