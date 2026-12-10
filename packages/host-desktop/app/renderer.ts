// The desktop editor page: host chrome around the shared editor. It opens a project folder, lists its main files and
// mounts the shared view of the chosen one. Documents, saving and the view itself are `editor-model` and `editor-ui`.

import {
  asMainDocument,
  bindCommands,
  createCommandRegistry,
  createDocumentWorkspace,
  createLayoutModel,
  createTabs,
  createWorkbenchCommands,
  defineCommands,
  PROJECT_OPEN_COMMANDS,
  projectLayoutForDocumentPath,
  type DocumentWorkspace,
  type Tabs,
} from "@tk-reawakened/editor-model";
import { mount, WorkbenchCommandBar, type ViewHandle } from "@tk-reawakened/editor-ui";
import type { PlatformServices, ProjectHandle } from "@tk-reawakened/platform-services";
import { createElement, render } from "preact";

import type { EditorBridge } from "../src/ipc.ts";
import { createDesktopServices } from "../src/services.ts";

declare global {
  interface Window {
    readonly tkrEditor: EditorBridge;
  }
}

const bridge = window.tkrEditor;
const documentRoot = document.querySelector<HTMLElement>("#document")!;
const commandBar = document.querySelector<HTMLElement>("#command-bar")!;
const openButton = document.querySelector<HTMLButtonElement>("#open-project")!;
const gameLabel = document.querySelector<HTMLLabelElement>("#game-label")!;
const gameSelect = document.querySelector<HTMLSelectElement>("#game")!;
const status = document.querySelector<HTMLElement>("#host-status")!;

interface OpenProject {
  readonly services: PlatformServices;
  readonly workspace: DocumentWorkspace;
  readonly tabs: Tabs;
  /** The view on screen, and the identity key of the document it shows. */
  view: { readonly key: string; readonly handle: ViewHandle } | null;
  retire(): void;
}

let shown: OpenProject | null = null;

function hasUnsavedWork(): boolean {
  const project = shown;
  if (project === null) return false;
  return project.workspace.documents().some(
    (document) => document.getSnapshot().dirty || project.workspace.pendingEdits(document).holdsDraft(),
  );
}

async function confirmDiscard(project: OpenProject, detail: string): Promise<boolean> {
  const answer = await project.services.dialogs.ask({
    message: "Discard unsaved changes?",
    detail,
    choices: [{ id: "keep", label: "Keep editing" }, { id: "discard", label: "Discard changes" }],
    cancel: "keep",
  });
  return answer === "discard";
}

// One registry for the page (ADR 0038): the open command is always in it, a project adds its own while it is open.
const commands = createCommandRegistry();
commands.registerMany(bindCommands(
  defineCommands(PROJECT_OPEN_COMMANDS.definitions.filter((command) => command.id === "file.openProject")),
  () => ({ canOpenFolder: true as const, canReopen: "Recent projects are not kept yet", openFolder: () => void openFolder(), newProject: () => {}, reopenProject: () => {} }),
));

/** The workbench commands that do something on this host; the others are not listed until their stories land. */
const WORKBENCH_COMMANDS: ReadonlySet<string> = new Set(["file.saveAll", "file.revert", "file.close", "edit.undo", "edit.redo"]);

function activeDocument(project: OpenProject) {
  const key = project.tabs.getSnapshot().active;
  return project.workspace.documents().find((document) => document.identity.key === key);
}

/** Show whichever document's tab is in front, or nothing when the last tab is closed. */
function showActive(project: OpenProject): void {
  if (shown !== project) return;
  const document = activeDocument(project);
  if (project.view !== null && project.view.key === document?.identity.key) return;
  project.view?.handle.dispose();
  project.view = null;
  if (document === undefined) {
    documentRoot.replaceChildren();
    status.textContent = "No document open.";
    gameSelect.value = "";
    return;
  }
  const handle = mount(documentRoot, {
    document: asMainDocument(document),
    services: { document: project.workspace.document, capabilities: project.services.capabilities, fs: project.services.fs },
    pendingEdits: project.workspace.pendingEdits(document),
    nativeRegionBrushAuthoring: null,
  });
  project.view = { key: document.identity.key, handle };
  status.textContent = document.identity.path;
  gameSelect.value = document.identity.path;
}

async function openGame(path: string): Promise<void> {
  const project = shown;
  if (project === null) return;
  // Applied edits stay with their document while another is shown; text typed and not applied lives only in the view.
  const front = activeDocument(project);
  if (front !== undefined && front.identity.path !== path && project.workspace.pendingEdits(front).holdsDraft()
    && !(await confirmDiscard(project, "Text you have not applied will be lost."))) {
    gameSelect.value = front.identity.path;
    return;
  }
  const opened = await project.workspace.open(path);
  if (shown !== project) return;
  if (!opened.ok) {
    status.textContent = "message" in opened.error ? opened.error.message : opened.error.error.message;
    gameSelect.value = front?.identity.path ?? "";
    return;
  }
  project.tabs.open(opened.document);
  showActive(project);
}

function renderCommandBar(project: OpenProject, path: string): void {
  render(createElement(WorkbenchCommandBar, {
    key: project.workspace,
    layout: createLayoutModel([]),
    fs: project.services.fs,
    projectLayout: projectLayoutForDocumentPath(path),
    onOpenPath: (next: string) => {
      if (/\.gam$/i.test(next)) void openGame(next);
      else status.textContent = `${next}: this editor opens only main (.gam) files so far.`;
    },
    tabs: project.tabs,
    workspace: project.workspace,
    commands,
  }), commandBar);
}

/** The main files of a project: at its root, or in its `Main` folder. */
async function mainFiles(services: PlatformServices): Promise<readonly string[] | string> {
  const root = await services.fs.list("");
  if (!root.ok) return root.error.message;
  const found: string[] = [];
  const add = (folder: string, names: readonly { readonly name: string; readonly kind: string }[]): void => {
    for (const entry of names) if (entry.kind === "file" && /\.gam$/i.test(entry.name)) found.push(`${folder}${entry.name}`);
  };
  add("", root.value);
  for (const entry of root.value) {
    if (entry.kind !== "directory" || entry.name.toLowerCase() !== "main") continue;
    const inner = await services.fs.list(entry.name);
    if (!inner.ok) return inner.error.message;
    add(`${entry.name}/`, inner.value);
  }
  return found.sort();
}

async function showProject(handle: ProjectHandle): Promise<void> {
  let active = true;
  const services = createDesktopServices(bridge, handle, () => active);
  const workspace = createDocumentWorkspace({ projectId: handle.id, services });
  const tabs = createTabs(workspace);
  shown?.retire();
  const layout = createLayoutModel([]);
  const own: (() => void)[] = [];
  const project: OpenProject = {
    services,
    workspace,
    tabs,
    view: null,
    retire() {
      active = false;
      for (const stop of own) stop();
      this.view?.handle.dispose();
      this.tabs.dispose();
      this.workspace.dispose();
    },
  };
  shown = project;
  own.push(commands.registerMany(createWorkbenchCommands({
    layout,
    tabs,
    workspace,
    onUndo: () => {
      const document = activeDocument(project);
      if (document !== undefined) workspace.undo(document);
    },
    onRedo: () => {
      const document = activeDocument(project);
      if (document !== undefined) workspace.redo(document);
    },
  }).filter((command) => WORKBENCH_COMMANDS.has(command.id))));
  own.push(tabs.subscribe(() => showActive(project)));
  render(null, commandBar);
  documentRoot.replaceChildren();
  gameSelect.hidden = gameLabel.hidden = true;
  gameSelect.replaceChildren();
  status.textContent = `Opening ${handle.name}…`;
  const found = await mainFiles(services);
  if (shown !== project) return;
  if (typeof found === "string" || found.length === 0) {
    status.textContent = typeof found === "string" ? found : `${handle.name} has no main (.gam) file.`;
    return;
  }
  gameSelect.replaceChildren(...found.map((path) => new Option(path, path)));
  gameSelect.hidden = gameLabel.hidden = found.length === 1;
  if (found.length > 1) {
    own.push(commands.registerMany(found.map((path, index) => ({
      id: `file.openGame${index + 1}`,
      category: "File" as const,
      label: `Open Game: ${path}`,
      description: "Shows this game's settings. Edits applied to other games stay unsaved until you save them.",
      run: () => void openGame(path),
    }))));
  }
  renderCommandBar(project, found[0]!);
  await openGame(found[0]!);
}

async function openFolder(): Promise<void> {
  // The main process switches project as soon as a folder is chosen, so the question comes first.
  if (shown !== null && hasUnsavedWork() && !(await confirmDiscard(shown, "Keep editing to save them first, or discard them and open another project."))) return;
  const chosen = await bridge.openProject();
  if (chosen.ok) await showProject(chosen.value);
  else if (chosen.error.code !== "unavailable") status.textContent = chosen.error.message;
}

openButton.addEventListener("click", () => { commands.execute("file.openProject"); });

gameSelect.addEventListener("change", () => {
  commands.execute(`file.openGame${gameSelect.selectedIndex + 1}`);
});

window.addEventListener("beforeunload", (event) => {
  if (hasUnsavedWork()) event.preventDefault();
});

void bridge.initialProject().then(async (named) => {
  if (named === null) return;
  if (named.ok) await showProject(named.value);
  else status.textContent = named.error.message;
});
