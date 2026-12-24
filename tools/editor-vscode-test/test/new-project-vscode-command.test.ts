// Story 11.10, the "RPG Toolkit: New project" command as the extension registers it. The real `extension.ts` is bundled
// against a fake `vscode` module (an in-memory `workspace.fs`, scripted input boxes, pick lists and folder dialog, and a
// workspace whose folders the test controls), so the command's own wiring runs: the questions, the folder dialog, the
// writes through the real workspace adapter, and how the created project is opened (inside a folder already open, added
// to the workspace, or opened as the folder of an empty window and its main file opened after the restart).
import { deepEqual, doesNotMatch, equal, match, ok } from "node:assert/strict";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { before, test } from "node:test";
import { build } from "esbuild";

const FAKE_VSCODE = `
import { posix } from "node:path";
const files = new Map();
const folders = new Set(["/"]);
const listeners = new Set();
export const FileType = { File: 1, Directory: 2, SymbolicLink: 64 };
export const UIKind = { Desktop: 1, Web: 2 };
export class FileSystemError extends Error { constructor(message, code) { super(message); this.code = code; } }
export class Uri {
  constructor(scheme, path) { this.scheme = scheme; this.path = path; }
  static file(path) { return new Uri("file", path); }
  static parse(text) { const match = /^([a-z]+):\\/\\/(.*)$/.exec(text); return new Uri(match[1], match[2]); }
  static joinPath(base, ...parts) { return new Uri(base.scheme, posix.join(base.path, ...parts)); }
  with(change) { return new Uri(this.scheme, change.path ?? this.path); }
  toString() { return this.scheme + "://" + this.path; }
  get fsPath() { return this.path; }
}
const parentOf = (path) => path.slice(0, path.lastIndexOf("/")) || "/";
const state = { workspaceFolders: undefined, workspaceFile: "/test.code-workspace", calls: [], errors: [], warnings: [], stallWarnings: false, rejectWarnings: false, statFailure: undefined, answers: { input: [], pick: [], folder: [] }, globalState: new Map(), commands: new Map(), updated: [], restartOnUpdate: false, refuseWorkspaceUpdate: false, onWorkspaceUpdate: undefined };
const missing = (uri) => new FileSystemError(uri.path + " was not found", "FileNotFound");
export const workspace = {
  get workspaceFolders() { return state.workspaceFolders; },
  get workspaceFile() { return state.workspaceFile === undefined ? undefined : Uri.file(state.workspaceFile); },
  getWorkspaceFolder(uri) { return (state.workspaceFolders ?? []).find((folder) => uri.path === folder.uri.path || uri.path.startsWith(folder.uri.path.replace(/\\/$/, "") + "/")); },
  updateWorkspaceFolders(start, remove, ...add) {
    state.updated.push(add.map((item) => item.uri.toString()));
    if (state.refuseWorkspaceUpdate) return false;
    state.workspaceFolders = [...(state.workspaceFolders ?? []), ...add.map((item) => ({ uri: item.uri, name: item.uri.path.split("/").at(-1), index: 0 }))];
    state.onWorkspaceUpdate?.();
    if (!state.restartOnUpdate) for (const listener of [...listeners]) listener({});
    return true;
  },
  onDidChangeWorkspaceFolders(listener) { listeners.add(listener); return { dispose: () => listeners.delete(listener) }; },
  onDidChangeTextDocument() { return { dispose() {} }; },
  getConfiguration() { return { get: (_id, fallback) => fallback, inspect: () => undefined, update: async () => undefined }; },
  fs: {
    async readDirectory(uri) {
      const prefix = uri.path.replace(/\\/$/, "") + "/";
      const found = new Map();
      for (const path of files.keys()) if (path.startsWith(prefix)) { const rest = path.slice(prefix.length); const slash = rest.indexOf("/"); found.set(slash === -1 ? rest : rest.slice(0, slash), slash === -1 ? 1 : 2); }
      for (const path of folders) if (path.startsWith(prefix) && path !== uri.path) { const rest = path.slice(prefix.length); found.set(rest.split("/")[0], 2); }
      if (found.size === 0 && !folders.has(uri.path)) throw missing(uri);
      return [...found];
    },
    async readFile(uri) { const bytes = files.get(uri.path); if (bytes === undefined) throw missing(uri); return bytes.slice(); },
    async createDirectory(uri) {
      if (files.has(uri.path)) throw new FileSystemError("a file exists", "FileExists");
      for (let path = uri.path; path !== "/" && !folders.has(path); path = parentOf(path)) folders.add(path);
    },
    async writeFile(uri, bytes) { if (state.refuseWrites) throw new FileSystemError("read-only", "NoPermissions"); files.set(uri.path, bytes.slice()); },
    async stat(uri) { if (state.statFailure?.path === uri.path) throw new FileSystemError("denied", state.statFailure.code); const bytes = files.get(uri.path); if (bytes !== undefined) return { type: 1, size: bytes.length, mtime: 0 }; if (folders.has(uri.path)) return { type: 2, size: 0, mtime: 0 }; throw missing(uri); },
    async delete(uri) { files.delete(uri.path); },
    async rename() { throw new Error("not used"); },
  },
};
export const ProgressLocation = { Notification: 15 };
export const window = {
  async withProgress(options, create) {
    state.calls.push(["progress", options.location, options.title]);
    return create({ report: ({ message }) => state.calls.push(["progressMessage", message]) });
  },
  async showInputBox(options) { const answer = state.answers.input.shift(); if (typeof answer === "string") { const problem = options.validateInput?.(answer); if (problem) throw new Error("the answer " + JSON.stringify(answer) + " was refused: " + problem); } return answer; },
  async showQuickPick(rows, options) { state.calls.push(["quickPick", options.title, rows.map((row) => row.id + (row.description === "Not available" ? ":unavailable" : "")), rows.map(({ id, description, detail }) => ({ id, description, detail }))]); const wanted = state.answers.pick.shift(); return wanted === undefined ? undefined : rows.filter((row) => wanted.includes(row.id)); },
  async showOpenDialog(options) { state.calls.push(["openDialog", options.title, options.canSelectFolders, options.canSelectFiles]); const answer = state.answers.folder.shift(); return answer === undefined ? undefined : [Uri.file(answer)]; },
  async showErrorMessage(message) { state.errors.push(message); },
  async showWarningMessage(message) { state.warnings.push(message); if (state.rejectWarnings) throw new Error("notification failed"); if (state.stallWarnings) await new Promise(() => {}); },
};
export const commands = {
  registerCommand(id, handler) { state.commands.set(id, handler); return { dispose() {} }; },
  async executeCommand(id, ...args) { state.calls.push(["command", id, ...args.map(String)]); },
};
export const env = { uiKind: 1 };
globalThis.__tkrFakeVscode = { state, files, folders, listeners, Uri };
`;

interface FakeState {
  workspaceFolders: { uri: { path: string; toString(): string }; name: string }[] | undefined;
  workspaceFile: string | undefined;
  calls: unknown[][];
  errors: string[];
  warnings: string[];
  stallWarnings: boolean;
  rejectWarnings: boolean;
  statFailure?: { path: string; code: string };
  answers: { input: (string | undefined)[]; pick: (string[] | undefined)[]; folder: (string | undefined)[] };
  commands: Map<string, () => Promise<void>>;
  updated: string[][];
  restartOnUpdate: boolean;
  refuseWorkspaceUpdate: boolean;
  onWorkspaceUpdate?: () => void;
  refuseWrites?: boolean;
}
interface Fake { readonly state: FakeState; readonly files: Map<string, Uint8Array>; readonly folders: Set<string>; readonly Uri: { file(path: string): { path: string; toString(): string } } }
interface Extension { registerNewProject(context: unknown): void }
interface Context { subscriptions: unknown[]; extensionUri: unknown; globalState: { get(key: string): unknown; update(key: string, value: unknown): Promise<void> } }

let dir = "";
let extension: Extension;
let fake: Fake;

let extensionSource = "";

before(async () => {
  const buildDirectory = await mkdtemp(join(tmpdir(), "tkr-vscode-command-build-"));
  try {
    const fakePath = join(buildDirectory, "fake-vscode.mjs");
    await writeFile(fakePath, FAKE_VSCODE);
    const bundle = await build({
      // Keep the real registration path, without retaining unrelated extension commands in this fixture.
      stdin: {
        contents: 'export { registerNewProject } from "./packages/host-vscode/src/extension.ts";',
        resolveDir: resolve("."),
        sourcefile: "new-project-command-fixture.ts",
        loader: "ts",
      },
      bundle: true,
      write: false,
      platform: "node",
      format: "esm",
      // The real extension now includes CommonJS YAML, which needs Node's built-in require in this ESM fixture.
      banner: { js: 'import { createRequire as __createRequire } from "node:module"; const require = __createRequire(import.meta.url);' },
      jsx: "automatic",
      jsxImportSource: "preact",
      alias: { vscode: fakePath },
      logLevel: "silent",
    });
    extensionSource = bundle.outputFiles[0]!.text;
  } finally {
    await rm(buildDirectory, { recursive: true, force: true });
  }
});

async function load(): Promise<void> {
  dir = await mkdtemp(join(tmpdir(), "tkr-vscode-command-"));
  const bundled = join(dir, "extension.mjs");
  await writeFile(bundled, extensionSource);
  // Each runtime-selected temporary module owns fresh VS Code state; a static import would share it between cases.
  extension = await import(pathToFileURL(bundled).href) as Extension;
  // The bundle holds its own copy of the fake, which publishes its state here when it loads.
  fake = (globalThis as { __tkrFakeVscode?: Fake }).__tkrFakeVscode!;
}

function context(persisted: Map<string, unknown>): Context {
  return { subscriptions: [], extensionUri: fake.Uri.file("/extension"), globalState: { get: (key) => persisted.get(key), update: async (key, value) => { if (value === undefined) persisted.delete(key); else persisted.set(key, value); } } };
}

function reset(workspace: FakeState["workspaceFolders"]): void {
  const { state } = fake;
  state.workspaceFolders = workspace;
  state.workspaceFile = "/test.code-workspace";
  state.calls.length = 0;
  state.errors.length = 0;
  state.warnings.length = 0;
  state.stallWarnings = false;
  state.rejectWarnings = false;
  delete state.statFailure;
  state.updated.length = 0;
  state.answers.input.length = 0;
  state.answers.pick.length = 0;
  state.answers.folder.length = 0;
  state.refuseWrites = false;
  state.restartOnUpdate = false;
  state.refuseWorkspaceUpdate = false;
  delete state.onWorkspaceUpdate;
  fake.files.clear();
  fake.folders.clear();
  // The folders a person can pick already exist, as they do in a real folder dialog.
  for (const existing of ["/", "/games", "/games/quest", "/elsewhere", "/elsewhere/quest", "/fresh", "/fresh/quest"]) fake.folders.add(existing);
}

const folderOf = (path: string) => ({ uri: { path, toString: () => `file://${path}` }, name: path.split("/").at(-1)! });
const commandCalls = (): unknown[][] => fake.state.calls.filter((call) => call[0] === "command");
/**
 * The inventory sentence the wizard must show for the music pack, computed here from the committed pack manifest with its own
 * size formatting and none of the editor's code, so a wrong count, folder tally or size in the display fails (#4861).
 */
async function expectedMusicWrites(): Promise<string> {
  const manifest = JSON.parse(await readFile(join(resolve(dirname(fileURLToPath(import.meta.url)), "../../.."), "content", "library", "starter-audio", "pack.json"), "utf8")) as { files: readonly { path: string; bytes: number }[] };
  const total = manifest.files.reduce((sum, file) => sum + file.bytes, 0);
  const shown = total < 1024 ? `${total} bytes` : total < 1024 * 1024 ? `${Math.round(total / 1024)} KB` : `${(total / (1024 * 1024)).toFixed(1)} MB`;
  const folders = new Map<string, number>();
  for (const file of manifest.files) folders.set(file.path.split("/")[0]!, (folders.get(file.path.split("/")[0]!) ?? 0) + 1);
  return `${manifest.files.length} files (${shown}) in ${[...folders].map(([folder, count]) => `${folder} (${count})`).join(", ")}.`;
}
const FOLDERS = ["Bitmap", "Bkrounds", "Boards", "Chrs", "Enemy", "Font", "Item", "Main", "Media", "Misc", "Plugin", "Prg", "SpcMove", "StatusE", "Tiles"];

async function run(persisted: Map<string, unknown>): Promise<void> {
  extension.registerNewProject(context(persisted));
  await fake.state.commands.get("tkr.newProject")!();
}

test("the extension's New project command asks and writes through the workspace adapter", async () => {
  await load();
  try {
    reset([folderOf("/games/quest")]);
    fake.state.answers.input.push("Quest", "Quest.gam");
    fake.state.answers.pick.push(["start-program", "start-board", "tiles"]);
    fake.state.answers.folder.push("/games/quest");
    await run(new Map());
    const pick = fake.state.calls.find((call) => call[0] === "quickPick")!;
    match(String(pick[1]), /nothing is copied unless you tick it/);
    deepEqual(pick[2], ["start-program", "start-board", "start-character", "builtin-menu-battle", "tiles", "system-programs:unavailable", "music", "basic-demo", "people-creatures-extras"]);
    // What the picker says about each row matters as much as the list: the music row promises its files and warns about
    // the unrecorded terms before the creator chooses it, and an unavailable row says why.
    const rows = pick[3] as { id: string; description: string; detail: string }[];
    const musicRow = rows.find((row) => row.id === "music");
    ok(musicRow !== undefined);
    equal(musicRow!.description, await expectedMusicWrites(), "the picker states the pack's real inventory");
    match(musicRow!.detail, /Some source terms were not recorded, so the dedication holds only to the extent the project holds rights/);
    doesNotMatch(musicRow!.detail, /Draft content|not for release/, "finished audio is not called a draft");
    const programsRow = rows.find((row) => row.id === "system-programs");
    ok(programsRow !== undefined);
    match(programsRow!.detail, /^No rights-cleared system programs are shipped beyond the built-in menu and battle/);
    deepEqual(fake.state.calls.find((call) => call[0] === "openDialog"), ["openDialog", "New project: choose the destination folder", true, false]);
    deepEqual(fake.state.calls.find(([id]) => id === "progress"), ["progress", 15, "New project"]);
    const messages = fake.state.calls.filter(([id]) => id === "progressMessage").map(([, message]) => message);
    ok(messages.includes("Creating project folders… 1 of 15"));
    ok(messages.includes("Importing starter content… 2 of 3"));
    equal(messages.at(-1), "Saving the main file…");
    for (const name of FOLDERS) ok(fake.folders.has(`/games/quest/${name}`), `${name} exists`);
    ok(fake.files.has("/games/quest/Main/Quest.gam") && fake.files.has("/games/quest/Prg/start.prg") && fake.files.has("/games/quest/Boards/start.brd"));
    ok(fake.files.has("/games/quest/Tiles/starter.tst"), "the checked tile choice writes the starter tileset");
    equal(fake.files.has("/games/quest/Chrs/start.tem"), false);
    deepEqual(commandCalls(), [["command", "vscode.open", "file:///games/quest/Main/Quest.gam"]]);
    deepEqual(fake.state.errors, []);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test("a nested project gets its own workspace folder and opens its main file there", async () => {
  await load();
  try {
    reset([folderOf("/games")]);
    fake.state.answers.input.push("Quest", "Quest.gam");
    fake.state.answers.pick.push([]);
    fake.state.answers.folder.push("/games/quest");
    await run(new Map());
    deepEqual(fake.state.updated, [["file:///games/quest"]]);
    ok(fake.state.workspaceFolders?.some((folder) => folder.uri.path === "/games/quest"), "the destination is a workspace folder, not only covered by its parent");
    deepEqual(commandCalls(), [["command", "vscode.open", "file:///games/quest/Main/Quest.gam"]]);
    ok(fake.files.has("/games/quest/Main/Quest.gam"));
    deepEqual(fake.state.errors, []);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test("a project at an exact existing workspace folder opens without adding a duplicate", async () => {
  await load();
  try {
    reset([folderOf("/games")]);
    fake.state.answers.input.push("Quest", "Quest.gam");
    fake.state.answers.pick.push([]);
    fake.state.answers.folder.push("/games");
    await run(new Map());
    deepEqual(fake.state.updated, []);
    deepEqual(commandCalls(), [["command", "vscode.open", "file:///games/Main/Quest.gam"]]);
    ok(fake.state.workspaceFolders?.some((folder) => folder.uri.path === "/games"));
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test("single-folder conversion leaves the main file for reactivation, even if a folder event arrives before restart", async () => {
  for (const deliverFolderEvent of [true, false]) {
    await load();
    try {
      reset([folderOf("/work")]);
      fake.state.workspaceFile = undefined;
      const persisted = new Map<string, unknown>();
      fake.state.answers.input.push("Quest", "Quest.gam");
      fake.state.answers.pick.push([]);
      fake.state.answers.folder.push("/elsewhere/quest");
      fake.state.restartOnUpdate = !deliverFolderEvent;
      await run(persisted);
      deepEqual(commandCalls(), [], "the old extension host must not consume the new project's open");
      deepEqual([...persisted.values()], [{ folder: "file:///elsewhere/quest", main: "file:///elsewhere/quest/Main/Quest.gam" }]);

      fake.state.workspaceFile = "/converted.code-workspace";
      extension.registerNewProject(context(persisted));
      deepEqual(commandCalls(), [["command", "vscode.open", "file:///elsewhere/quest/Main/Quest.gam"]]);
      equal(persisted.size, 0, "the restarted activation consumes the pending open");
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  }
});

test("a refused workspace-folder update clears the pending open and reports the failure", async () => {
  await load();
  try {
    reset([folderOf("/work")]);
    const persisted = new Map<string, unknown>();
    fake.state.refuseWorkspaceUpdate = true;
    fake.state.answers.input.push("Quest", "Quest.gam");
    fake.state.answers.pick.push([]);
    fake.state.answers.folder.push("/elsewhere/quest");
    await run(persisted);
    equal(persisted.size, 0, "a failed folder update must not leave a stale open request");
    deepEqual(commandCalls(), []);
    match(fake.state.errors[0]!, /could not add it to the workspace/);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test("a project outside the open folders is added to the workspace and its main file opens once it is there", async () => {
  await load();
  try {
    reset([folderOf("/work")]);
    const persisted = new Map<string, unknown>();
    fake.state.answers.input.push("Quest", "Quest.gam");
    fake.state.answers.pick.push([]);
    fake.state.answers.folder.push("/elsewhere/quest");
    await run(persisted);
    deepEqual(fake.state.updated, [["file:///elsewhere/quest"]]);
    deepEqual(commandCalls(), [["command", "vscode.open", "file:///elsewhere/quest/Main/Quest.gam"]]);
    equal(persisted.size, 0, "the no-restart path consumes the request before opening the file");
    ok(fake.files.has("/elsewhere/quest/Main/Quest.gam"));
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test("in an empty window the folder is opened and the main file is opened by the next activation, once, and only for that folder", async () => {
  await load();
  try {
    reset(undefined);
    const persisted = new Map<string, unknown>();
    fake.state.answers.input.push("Quest", "Quest.gam");
    fake.state.answers.pick.push(["start-program"]);
    fake.state.answers.folder.push("/fresh/quest");
    await run(persisted);
    deepEqual(commandCalls(), [["command", "vscode.openFolder", "file:///fresh/quest"]]);
    deepEqual([...persisted.values()], [{ folder: "file:///fresh/quest", main: "file:///fresh/quest/Main/Quest.gam" }]);

    // An unrelated window activation must leave the request for the newly created folder intact.
    fake.state.calls.length = 0;
    fake.state.workspaceFolders = [folderOf("/other")];
    extension.registerNewProject(context(persisted));
    deepEqual(commandCalls(), []);
    deepEqual([...persisted.values()], [{ folder: "file:///fresh/quest", main: "file:///fresh/quest/Main/Quest.gam" }]);

    // The target window consumes and opens the main file exactly once.
    fake.state.workspaceFolders = [folderOf("/fresh/quest")];
    extension.registerNewProject(context(persisted));
    deepEqual(commandCalls(), [["command", "vscode.open", "file:///fresh/quest/Main/Quest.gam"]]);
    equal(persisted.size, 0);
    extension.registerNewProject(context(persisted));
    equal(commandCalls().length, 1, "it is not opened again");
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test("dismissing a question or the folder dialog writes and opens nothing, and a refused creation is reported and changes nothing", async () => {
  await load();
  try {
    reset([folderOf("/games")]);
    for (const answers of [{ input: [undefined], pick: [], folder: [] }, { input: ["Quest", undefined], pick: [], folder: [] }, { input: ["Quest", "Quest.gam"], pick: [undefined], folder: [] }, { input: ["Quest", "Quest.gam"], pick: [[]], folder: [] }]) {
      reset([folderOf("/games")]);
      fake.state.answers.input.push(...answers.input as (string | undefined)[]);
      fake.state.answers.pick.push(...answers.pick as (string[] | undefined)[]);
      await run(new Map());
      equal(fake.files.size, 0);
      equal(fake.folders.size, 7, "no folder was made");
      deepEqual(commandCalls(), []);
      deepEqual(fake.state.errors, []);
    }

    reset([folderOf("/games")]);
    fake.files.set("/games/quest/Main/Quest.gam", new Uint8Array([1, 2, 3]));
    fake.state.answers.input.push("Quest", "Quest.gam");
    fake.state.answers.pick.push([]);
    fake.state.answers.folder.push("/games/quest");
    await run(new Map());
    equal(fake.state.errors.length, 1);
    match(fake.state.errors[0]!, /Main\/Quest\.gam already exists; the editor refuses existing files.*Nothing was written/);
    deepEqual([...fake.files.get("/games/quest/Main/Quest.gam")!], [1, 2, 3]);
    deepEqual(commandCalls(), []);
    equal(fake.folders.has("/games/quest/Boards"), false, "no folder was made");

    reset([folderOf("/games")]);
    fake.state.refuseWrites = true;
    fake.state.answers.input.push("Quest", "Quest.gam");
    fake.state.answers.pick.push([]);
    fake.state.answers.folder.push("/games/quest");
    await run(new Map());
    // The group is recorded before the first write (D12.10 item 6), so a host that refuses writes at all is refused there and nothing is written.
    match(fake.state.errors[0]!, /history checkpoint could not be recorded.*Nothing was written/);
    deepEqual(commandCalls(), [], "a failed creation opens nothing");
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test("a selected folder's trailing separator does not change its existing workspace identity", async () => {
  await load();
  try {
    reset([folderOf("/games/quest")]);
    fake.state.answers.input.push("Quest", "Quest.gam");
    fake.state.answers.pick.push([]);
    fake.state.answers.folder.push("/games/quest/");
    await run(new Map());
    deepEqual(fake.state.updated, [], "the selected directory is already the workspace folder");
    deepEqual(commandCalls(), [["command", "vscode.open", "file:///games/quest/Main/Quest.gam"]]);
    ok(fake.files.has("/games/quest/Main/Quest.gam"));
    deepEqual(fake.state.errors, []);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test("a conflicting Demo choice reopens the picker and keeps the other answers", async () => {
  await load();
  try {
    reset([folderOf("/games/demo-conflict")]);
    fake.folders.add("/games/demo-conflict");
    fake.state.answers.input.push("Demo", "Demo.gam");
    fake.state.answers.pick.push(["basic-demo", "start-board"], ["basic-demo"]);
    fake.state.answers.folder.push("/games/demo-conflict");
    await run(new Map());
    const picks = fake.state.calls.filter((call) => call[0] === "quickPick");
    equal(picks.length, 2, "the picker is asked once more");
    ok((picks[1]![2] as string[]).includes("start-board"), `both sides stay offered: ${JSON.stringify(picks[1]![2])}`);
    equal(fake.files.has("/games/demo-conflict/Boards/home.brd"), true, `the kept Demo choice is created: errors=${JSON.stringify(fake.state.errors)} files=${[...fake.files.keys()].filter((k) => k.includes("demo-conflict")).slice(0, 5).join(",")}`);
    equal(fake.files.has("/games/demo-conflict/Boards/start.brd"), false);
  } finally { await rm(dir, { recursive: true, force: true }); }
});

test("a creator can keep the plain start board instead of Demo in the reopened picker", async () => {
  await load();
  try {
    reset([folderOf("/games/plain-conflict")]);
    fake.folders.add("/games/plain-conflict");
    fake.state.answers.input.push("Plain", "Plain.gam");
    fake.state.answers.pick.push(["basic-demo", "start-board"], ["start-board"]);
    fake.state.answers.folder.push("/games/plain-conflict");
    await run(new Map());
    equal(fake.files.has("/games/plain-conflict/Boards/start.brd"), true, "the plain board is created");
    equal(fake.files.has("/games/plain-conflict/Boards/home.brd"), false, "the Demo is not created");
  } finally { await rm(dir, { recursive: true, force: true }); }
});

test("a missing title payload keeps the plain Demo and says why", async () => {
  await load();
  try {
    reset([folderOf("/games/warn")]);
    fake.folders.add("/games/warn");
    fake.state.answers.input.push("Warn", "Warn.gam");
    fake.state.answers.pick.push(["basic-demo"]);
    fake.state.answers.folder.push("/games/warn");
    await run(new Map());
    ok(fake.state.warnings.some((warning) => /title screen is not offered/.test(warning)), `the missing payload is reported: ${JSON.stringify(fake.state.warnings)}`);
    equal(fake.files.has("/games/warn/Boards/home.brd"), true, "the plain Demo still creates a project");
  } finally { await rm(dir, { recursive: true, force: true }); }
});

test("the title is offered and installed when the packaged payload is present", async () => {
  await load();
  try {
    reset([folderOf("/games/title")]);
    fake.folders.add("/games/title");
    const repoRoot = resolve(dirname(fileURLToPath(import.meta.url)), "../../..");
    const mp4 = new Uint8Array(await readFile(join(repoRoot, "content", "basic-demo", "title", "files", "Media", "movies", "basic-demo-classic.mp4")));
    fake.files.set("/extension/dist/content/basic-demo-title/Media/movies/basic-demo-classic.mp4", mp4);
    fake.state.answers.input.push("Title", "Title.gam");
    fake.state.answers.pick.push(["basic-demo"]);
    fake.state.answers.folder.push("/games/title");
    await run(new Map());
    equal(fake.state.warnings.length, 0, `no missing-payload warning: ${JSON.stringify(fake.state.warnings)}`);
    equal(fake.files.has("/games/title/Prg/title.prg"), true, "the title program is installed");
    equal(fake.files.has("/games/title/Media/movies/basic-demo-classic.mp4"), true, "the deferred MP4 is installed");
    const main = fake.files.get("/games/title/Main/Title.gam");
    ok(main !== undefined && Buffer.from(main).includes("title.prg"), "the main file starts the title");
  } finally { await rm(dir, { recursive: true, force: true }); }
});

test("an incomplete title payload is reported and the plain Demo is offered immediately", async () => {
  await load();
  try {
    reset([folderOf("/games/incomplete")]);
    fake.folders.add("/games/incomplete");
    // A directory and a wrong-sized file both fail the recorded size/type check.
    fake.folders.add("/extension/dist/content/basic-demo-title/Media/movies/basic-demo-classic.mp4");
    fake.state.answers.input.push("Incomplete", "Incomplete.gam");
    fake.state.answers.pick.push(["basic-demo"]);
    fake.state.answers.folder.push("/games/incomplete");
    await run(new Map());
    ok(fake.state.warnings.some((warning) => /missing or incomplete/.test(warning)), `the incomplete payload is reported: ${JSON.stringify(fake.state.warnings)}`);
    equal(fake.files.has("/games/incomplete/Boards/home.brd"), true, "the plain Demo still creates a project");
  } finally { await rm(dir, { recursive: true, force: true }); }
});

test("a pending warning does not stall the New project picker", async () => {
  await load();
  try {
    reset([folderOf("/games/stalled")]);
    fake.folders.add("/games/stalled");
    fake.state.stallWarnings = true;
    fake.state.answers.input.push("Stalled", "Stalled.gam");
    fake.state.answers.pick.push(["basic-demo"]);
    fake.state.answers.folder.push("/games/stalled");
    await run(new Map());
    equal(fake.files.has("/games/stalled/Boards/home.brd"), true, "the command proceeded while the warning was still open");
  } finally { await rm(dir, { recursive: true, force: true }); }
});

test("a wrong-sized title payload is reported and the plain Demo is offered", async () => {
  await load();
  try {
    reset([folderOf("/games/short")]);
    fake.folders.add("/games/short");
    fake.files.set("/extension/dist/content/basic-demo-title/Media/movies/basic-demo-classic.mp4", new Uint8Array(3));
    fake.state.answers.input.push("Short", "Short.gam");
    fake.state.answers.pick.push(["basic-demo"]);
    fake.state.answers.folder.push("/games/short");
    await run(new Map());
    ok(fake.state.warnings.some((warning) => /missing or incomplete/.test(warning)), `the wrong-sized payload is reported: ${JSON.stringify(fake.state.warnings)}`);
    equal(fake.files.has("/games/short/Boards/home.brd"), true, "the plain Demo still creates a project");
  } finally { await rm(dir, { recursive: true, force: true }); }
});

test("a rejected warning does not become an unhandled failure", async () => {
  await load();
  try {
    reset([folderOf("/games/reject")]);
    fake.folders.add("/games/reject");
    fake.state.rejectWarnings = true;
    fake.state.answers.input.push("Reject", "Reject.gam");
    fake.state.answers.pick.push(["basic-demo"]);
    fake.state.answers.folder.push("/games/reject");
    await run(new Map());
    equal(fake.files.has("/games/reject/Boards/home.brd"), true, "the command proceeds when the warning notification fails");
  } finally { await rm(dir, { recursive: true, force: true }); }
});

test("an unreadable payload is reported as unreadable, not missing", async () => {
  await load();
  try {
    reset([folderOf("/games/denied")]);
    fake.folders.add("/games/denied");
    fake.state.statFailure = { path: "/extension/dist/content/basic-demo-title/Media/movies/basic-demo-classic.mp4", code: "NoPermissions" };
    fake.state.answers.input.push("Denied", "Denied.gam");
    fake.state.answers.pick.push(["basic-demo"]);
    fake.state.answers.folder.push("/games/denied");
    await run(new Map());
    ok(fake.state.warnings.some((warning) => /payload is unreadable/.test(warning) && /Retry, and reinstall/.test(warning)), `the permission failure is reported accurately: ${JSON.stringify(fake.state.warnings)}`);
    equal(fake.files.has("/games/denied/Boards/home.brd"), true, "the plain Demo still creates a project");
  } finally { await rm(dir, { recursive: true, force: true }); }
});
