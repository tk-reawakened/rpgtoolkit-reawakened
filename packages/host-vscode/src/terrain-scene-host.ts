import * as vscode from "vscode";
import { buildTerrainSceneLaunch, resolveDocumentPath, type ProjectLayoutOwner } from "@tk-reawakened/editor-model";
import { platformError, platformOk, type RunService } from "@tk-reawakened/platform-services";
import { createVscodeFileSystem } from "./filesystem.ts";
import { discoverVscodeTerrainSceneOwner } from "./terrain-scene-owner.ts";
import { projectFolderChoices, relativeToWorkspace } from "./launch-prompts.ts";
import { vscodeSceneInputCheck, vscodeSceneRead } from "./scene-input-state.ts";


export async function playVscodeTerrainScene(document: vscode.TextDocument, runForProject: (root: vscode.Uri) => RunService, report: (message: string) => void): Promise<void> {
  const folder = vscode.workspace.getWorkspaceFolder(document.uri);
  if (folder === undefined) { report("Open the scene inside a workspace folder before playing it."); return; }
  const revision = document.version;
  const fs = createVscodeFileSystem(folder.uri);
  const scenePath = relativeToWorkspace(folder.uri, document.uri);
  if (scenePath === undefined) { report("The scene is outside the workspace folder."); return; }
  let declaredOwner: ProjectLayoutOwner | null = null;
  try {
    declaredOwner = await discoverVscodeTerrainSceneOwner(fs, folder.uri.toString(), scenePath);
  } catch (error) { report(`Could not inspect workspace game declarations: ${error instanceof Error ? error.message : String(error)}`); return; }
  const ownedMain = declaredOwner?.mainPath ?? null;
  let main: string;
  let projectFolder: string;
  const ownsNonGameLooseRoot = declaredOwner !== null && declaredOwner.layout.projectFolder !== ""
    && !declaredOwner.layout.projectFolder.toLowerCase().startsWith("game/");
  if (ownedMain !== null && ownsNonGameLooseRoot) {
    main = ownedMain;
    projectFolder = declaredOwner!.layout.projectFolder;
  } else {
    const mainDirectory = await resolveDocumentPath(fs, "Main");
    if (!mainDirectory.ok) {
      report(mainDirectory.kind === "read" ? mainDirectory.error.message : mainDirectory.message);
      return;
    }
    if (!mainDirectory.exists) { report("No Main folder was found in this workspace."); return; }
    const entries = await fs.list(mainDirectory.path);
    if (!entries.ok) { report(entries.error.message); return; }
    const mains = entries.value.filter(({ kind, name }) => kind === "file" && /\.gam$/i.test(name))
      .map(({ name }) => `${mainDirectory.path}/${name}`).sort();
    if (mains.length === 0) { report("No game .gam file was found in Main."); return; }
    const selected = mains.length === 1 ? mains[0] : await vscode.window.showQuickPick(mains, { title: "Choose the game's main file" });
    if (selected === undefined) return;
    main = selected;
    const selectedFolder = await vscode.window.showQuickPick(await projectFolderChoices(folder.uri), { title: "Choose the game's asset folder" });
    if (selectedFolder === undefined) return;
    projectFolder = selectedFolder.folder;
  }
  const read = vscodeSceneRead(folder.uri, () => document.version === revision && !document.isDirty);
  const checkInputState = vscodeSceneInputCheck(folder.uri, null);
  try {
    const prepared = await buildTerrainSceneLaunch({
      fs, main, projectFolder, scenePath, projectId: folder.uri.toString(),
      signal: read.signal, checkInputState,
    });
    if (!prepared.ok) { report(prepared.error.message); return; }
    const started = await runForProject(folder.uri).startGame(prepared.value.launch, {
      signal: read.signal,
      check: () => {
        if (read.signal.aborted || vscode.workspace.getWorkspaceFolder(document.uri)?.uri.toString() !== folder.uri.toString() || document.version !== revision || document.isDirty) {
          return platformError("unavailable", "The scene or workspace changed while Play was preparing. Play again.");
        }
        const state = checkInputState(prepared.value.authoringInputs);
        return state.ok ? platformOk(undefined) : platformError("unavailable", state.message);
      },
    });
    if (!started.ok) report(started.error.message);
  } finally { read.dispose(); }
}
