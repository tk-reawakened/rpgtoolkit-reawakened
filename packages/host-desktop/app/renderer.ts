// The desktop editor page: host chrome around the shared workbench. It opens a project folder and hands it to the same
// workbench the browser editor runs, so the panels, tabs, editors and commands are one implementation.

import {
  bindCommands,
  createCommandRegistry,
  createDocumentIdentity,
  defineCommands,
  PAGE_COMMANDS,
  PROJECT_OPEN_COMMANDS,
  projectLayoutOfMain,
} from "@tk-reawakened/editor-model";
import { createDocumentActions, createStoredFolderProject, createWorkbench, type WebProject, type Workbench } from "@tk-reawakened/host-web";
import type { ProjectHandle } from "@tk-reawakened/platform-services";

import type { EditorBridge } from "../src/ipc.ts";
import { createDesktopStorage } from "../src/services.ts";

declare global {
  interface Window {
    readonly tkrEditor: EditorBridge;
  }
}

const bridge = window.tkrEditor;
const workbenchRoot = document.querySelector<HTMLElement>("#settings")!;
const openButton = document.querySelector<HTMLButtonElement>("#open-project")!;
const gameLabel = document.querySelector<HTMLLabelElement>("#project-game-label")!;
const gameSelect = document.querySelector<HTMLSelectElement>("#project-game")!;
const openGameButton = document.querySelector<HTMLButtonElement>("#open-selected-game")!;
const status = document.querySelector<HTMLElement>("#host-status")!;

interface Shown {
  readonly project: WebProject;
  readonly workbench: Workbench;
  readonly element: HTMLElement;
}

let shown: Shown | null = null;
let request = 0;

function hasUnsavedWork(): boolean {
  const workspace = shown?.project.workspace;
  if (workspace === undefined) return false;
  // Text a field holds and its document does not is unsaved work too, even when the document itself is clean.
  return workspace.documents().some((document) => document.getSnapshot().dirty || workspace.pendingEdits(document).holdsDraft());
}

const report = (error: unknown): void => { status.textContent = error instanceof Error ? error.message : String(error); };

// The document actions are the browser editor's own: they follow the focused pane and say what happened.
const documentActions = createDocumentActions({
  current: () => shown,
  report: (message) => { status.textContent = message; },
  failed: report,
});

// Host actions live in the palette and menu beside the workbench's own, and replace its generic ones (ADR 0038).
const commands = createCommandRegistry();
const HOST_COMMANDS: ReadonlySet<string> = new Set(["file.openProject", "file.reopenProject"]);
commands.registerMany(bindCommands(
  defineCommands(PROJECT_OPEN_COMMANDS.definitions.filter((command) => HOST_COMMANDS.has(command.id))),
  () => ({ canOpenFolder: true as const, canReopen: "Recent projects are not kept yet", openFolder: () => { openFolder().catch(report); }, newProject: () => {}, reopenProject: () => {} }),
));
const DOCUMENT_COMMANDS: ReadonlySet<string> = new Set(["file.saveAll", "file.saveAs", "file.revert", "file.close", "edit.undo", "edit.redo"]);
commands.registerMany(bindCommands(
  defineCommands(PAGE_COMMANDS.definitions.filter((command) => DOCUMENT_COMMANDS.has(command.id))),
  () => ({
    canSaveAll: true as const, canSaveAs: true as const, canRevert: true as const, canClose: true as const, canUndo: true as const, canRedo: true as const, canOpenSelectedGame: "Choose the game before it opens",
    saveAll: documentActions.saveAll, saveAs: documentActions.saveAs, revert: documentActions.revert, close: documentActions.close,
    undo: documentActions.undo, redo: documentActions.redo, toggleSecondView: () => {}, openSelectedGame: () => {},
  }),
));
documentActions.bindKeyboard(window, (id) => { commands.execute(id); });

/** The main files of a project, looking at its root and then in the folders below it. */
async function mainFiles(project: WebProject): Promise<{ readonly paths: readonly string[] } | { readonly message: string }> {
  const pending = [""];
  const found: string[] = [];
  while (pending.length > 0) {
    const folder = pending.pop()!;
    const listed = await project.services.fs.list(folder);
    if (!listed.ok) return { message: listed.error.message };
    for (const entry of listed.value) {
      const path = folder === "" ? entry.name : `${folder}/${entry.name}`;
      // Links are listed but never followed, so a folder cannot be visited twice.
      if (entry.kind === "directory") pending.push(path);
      else if (entry.kind === "file" && /\.gam$/i.test(entry.name)) found.push(path);
    }
  }
  return { paths: found.sort() };
}

/** With several games the creator says which one this is; nothing is guessed from their names. */
let chooseGame: ((path: string) => void) | null = null;
function offerGames(paths: readonly string[], choose: ((path: string) => void) | null): void {
  chooseGame = choose;
  gameSelect.replaceChildren(...paths.map((path) => new Option(path, path)));
  gameLabel.hidden = gameSelect.hidden = openGameButton.hidden = paths.length === 0;
}

function retire(): void {
  if (shown === null) return;
  shown.workbench.dispose();
  shown.project.deactivate();
  shown.element.remove();
  shown = null;
}

async function showProject(handle: ProjectHandle): Promise<void> {
  const mine = ++request;
  // The main process has already moved to this folder, so the previous project can no longer be saved.
  retire();
  offerGames([], null);
  status.textContent = `Opening ${handle.name}…`;
  let current = true;
  const project = createStoredFolderProject(createDesktopStorage(bridge, handle, () => current), handle);
  const abandon = (message: string | null): void => {
    current = false;
    project.deactivate();
    if (message !== null) status.textContent = message;
  };
  const found = await mainFiles(project);
  if (mine !== request) return abandon(null);
  if ("message" in found) return abandon(found.message);
  if (found.paths.length === 0) return abandon(`${handle.name} has no main (.gam) file.`);

  const open = async (main: string): Promise<void> => {
    offerGames([], null);
    const projectLayout = await projectLayoutOfMain(project.services.fs, handle.id, main);
    if (mine !== request) return abandon(null);
    const element = document.createElement("section");
    workbenchRoot.append(element);
    const workbench = createWorkbench(project, element, { projectLayout, main, helpCommands: commands });
    const opening = { project, workbench, element };
    shown = opening;
    status.textContent = handle.name;
    await workbench.openPath(main);
    const key = createDocumentIdentity(handle.id, main).key;
    if (shown !== opening || workbench.tabs.getSnapshot().tabs.some((tab) => tab.key === key)) return;
    // The workbench opens nothing for a file it cannot read; ask the workspace why, and keep the reason on screen.
    const failed = await project.workspace.open(main);
    if (shown !== opening) return;
    retire();
    current = false;
    status.textContent = failed.ok ? `Could not open ${main}.` : `${main}: ${"message" in failed.error ? failed.error.message : failed.error.error.message}`;
  };

  if (found.paths.length === 1) return open(found.paths[0]!);
  status.textContent = `${handle.name} has ${found.paths.length} games. Choose one to open.`;
  offerGames(found.paths, (main) => { open(main).catch(report); });
}

async function openFolder(): Promise<void> {
  // The main process switches project as soon as a folder is chosen, so the question comes first.
  if (shown !== null && hasUnsavedWork()) {
    const answer = await shown.project.services.dialogs.ask({
      message: "Discard unsaved changes?",
      detail: "Keep editing to save them first, or discard them and open another project.",
      choices: [{ id: "keep", label: "Keep editing" }, { id: "discard", label: "Discard changes" }],
      cancel: "keep",
    });
    if (answer !== "discard") return;
  }
  const chosen = await bridge.openProject();
  if (chosen.ok) await showProject(chosen.value);
  else if (chosen.error.code !== "unavailable") status.textContent = chosen.error.message;
}

openButton.addEventListener("click", () => { commands.execute("file.openProject"); });
openGameButton.addEventListener("click", () => { chooseGame?.(gameSelect.value); });

window.addEventListener("beforeunload", (event) => {
  if (hasUnsavedWork()) event.preventDefault();
});

void bridge.initialProject().then(async (named) => {
  if (named === null) return;
  if (named.ok) await showProject(named.value);
  else status.textContent = named.error.message;
}).catch(report);
