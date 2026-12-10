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
import { basename, extname, join, resolve, sep } from "node:path";

import { platformError, platformOk, type PlatformResult, type ProjectHandle } from "@tk-reawakened/platform-services";

import { CHANNELS, type AskRequest, type FsRequest, type FsValue } from "./ipc.ts";
import { createProjectFiles, type ProjectFiles } from "./project-files.ts";

const ORIGIN = "app://editor";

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
  return event.senderFrame?.url.startsWith(`${ORIGIN}/`) === true;
}

function refused(): PlatformResult<never> {
  return platformError("permission-denied", "The request did not come from the editor.");
}

async function fsRequest(request: FsRequest): Promise<PlatformResult<FsValue>> {
  const malformed = () => platformError("invalid-request", "Malformed file request.");
  if (typeof request !== "object" || request === null || typeof request.projectId !== "string" || typeof request.path !== "string") {
    return malformed();
  }
  // Bound once: a project switch cannot redirect a request that is already running.
  const project = current;
  if (project === null || project.handle.id !== request.projectId) {
    return platformError("unavailable", "The document's project is unavailable.");
  }
  const { files } = project;
  switch (request.op) {
    case "list": return files.list(request.path);
    case "read": return files.read(request.path);
    case "readBounded": return files.readBounded(request.path, request.maxBytes);
    case "write": return request.bytes instanceof Uint8Array ? files.write(request.path, request.bytes) : malformed();
    case "createFolder": return files.createFolder(request.path);
    case "stat": return files.stat(request.path);
    case "delete": return files.delete(request.path);
    case "rename": return typeof request.to === "string" ? files.rename(request.path, request.to) : malformed();
    default: return malformed();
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
  ipcMain.handle(CHANNELS.fs, async (event, request: FsRequest) => (fromEditor(event) ? fsRequest(request) : refused()));
  ipcMain.handle(CHANNELS.ask, async (event, request: AskRequest) => {
    const window = BrowserWindow.fromWebContents(event.sender);
    if (!fromEditor(event) || window === null || !isAskRequest(request)) return -1;
    const answer = await dialog.showMessageBox(window, {
      type: "question",
      message: request.message,
      detail: request.detail,
      buttons: [...request.labels],
      cancelId: request.cancel,
      defaultId: request.cancel,
    });
    return answer.response;
  });
}

function isAskRequest(request: unknown): request is AskRequest {
  if (typeof request !== "object" || request === null) return false;
  const { message, detail, labels, cancel } = request as Partial<Record<keyof AskRequest, unknown>>;
  const text = (value: unknown): boolean => typeof value === "string" && value.length <= 2000;
  return text(message) && text(detail) && Array.isArray(labels) && labels.length > 0 && labels.length <= 5 && labels.every(text)
    && typeof cancel === "number" && Number.isInteger(cancel) && cancel >= 0 && cancel < labels.length;
}

function serve(): void {
  const root = resolve(__dirname, "renderer");
  protocol.handle("app", (request) => {
    const url = new URL(request.url);
    const file = resolve(join(root, url.pathname === "/" ? "index.html" : url.pathname));
    if (url.host !== "editor" || !file.startsWith(`${root}${sep}`)) return new Response("Forbidden", { status: 403 });
    try {
      return new Response(new Uint8Array(readFileSync(file)), {
        headers: { "content-type": TYPES[extname(file)] ?? "application/octet-stream" },
      });
    } catch {
      return new Response("Not found", { status: 404 });
    }
  });
}

function createWindow(): void {
  const window = new BrowserWindow({
    width: 1100,
    height: 800,
    title: "TK Reawakened Editor",
    webPreferences: {
      preload: join(__dirname, "preload.js"),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
    },
  });
  window.webContents.setWindowOpenHandler(() => ({ action: "deny" }));
  window.webContents.on("will-navigate", (event, url) => {
    if (!url.startsWith(`${ORIGIN}/`)) event.preventDefault();
  });
  window.webContents.session.setPermissionRequestHandler((_contents, _permission, callback) => callback(false));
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
  void window.loadURL(`${ORIGIN}/index.html`);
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
