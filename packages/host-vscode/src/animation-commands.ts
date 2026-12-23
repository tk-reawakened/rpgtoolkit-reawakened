import * as vscode from "vscode";
import { animationDestination, createAnimationFile, createCheckpointGroups, type CheckpointEnvironment, type CurationOwner, type CurationRequest } from "@tk-reawakened/editor-model";
import { vscodeSceneInputCheck } from "./scene-input-state.ts";
import { createVscodeServices } from "./services.ts";
import { revalidateVscodeNativeRegionBrushCreation } from "./native-region-brush-recovery.ts";
import { checkpointCurationPaths, checkpointCurationRoute } from "./history-command.ts";
import { openCreated } from "./open-created.ts";

export function registerAnimationCommands(
  context: vscode.ExtensionContext,
  generation: () => number,
  openCuration?: (folder: vscode.WorkspaceFolder, owner: CurationOwner, request: CurationRequest) => void,
): void {
  const environment = async (): Promise<{ env: CheckpointEnvironment; root: vscode.Uri; folder: vscode.WorkspaceFolder } | null> => {
    const folders = vscode.workspace.workspaceFolders ?? [];
    const folder = folders.length === 1 ? folders[0] : await vscode.window.showWorkspaceFolderPick();
    if (folder === undefined) { await vscode.window.showErrorMessage("Open a project folder first."); return null; }
    const services = createVscodeServices(folder.uri, context, generation);
    const env: CheckpointEnvironment = {
      fs: services.fs, projectId: folder.uri.toString(),
      hash: async (bytes) => [...new Uint8Array(await crypto.subtle.digest("SHA-256", bytes.slice().buffer))].map((byte) => byte.toString(16).padStart(2, "0")).join(""),
      newId: () => crypto.randomUUID(), time: () => new Date().toISOString(),
      guard: async (path) => {
        const uri = vscode.Uri.joinPath(folder.uri, ...path.split("/")).toString();
        const open = vscode.window.tabGroups.all.some((group) => group.tabs.some((tab) => {
          const input = tab.input;
          return (input instanceof vscode.TabInputCustom || input instanceof vscode.TabInputText) && input.uri.toString().toLowerCase() === uri.toLowerCase();
        }));
        return open ? `Save or resolve your work and close ${path} before replacing or removing it.` : null;
      },
      consent: async (paths) => await services.dialogs.ask({ message: "Replace these files?", detail: `${paths.join(", ")}. Original contents remain in project recovery history.`, choices: [{ id: "replace", label: "Replace" }, { id: "cancel", label: "Cancel" }], cancel: "cancel" }) === "replace",
      revalidateCreation: async (policy, targets) => policy === "native-region-brush"
        ? await revalidateVscodeNativeRegionBrushCreation({
          fs: services.fs,
          projectId: folder.uri.toString(),
          targets,
          checkInputState: vscodeSceneInputCheck(folder.uri, null),
          isCurrent: () => vscode.workspace.workspaceFolders?.some(({ uri }) => uri.toString() === folder.uri.toString()) === true,
        })
        : null,
    };
    return { env, root: folder.uri, folder };
  };
  context.subscriptions.push(vscode.commands.registerCommand("tkr.newAnimation", async () => {
    const selected = await environment(); if (selected === null) return;
    const path = await vscode.window.showInputBox({ title: "New animation", prompt: "Project-relative .anm destination in Misc", value: "Misc/new-animation.anm", validateInput: (value) => animationDestination(value) ?? undefined });
    if (path === undefined) return;
    const result = await createAnimationFile(selected.env, path);
    if (!result.ok) { await vscode.window.showErrorMessage(result.error.message); return; }
    if (result.value.files.some((file) => file.status !== "written")) { await vscode.window.showErrorMessage("Creation stopped. Run TK Reawakened: Project recovery to retry."); return; }
    const created = result.value.files[0]!.path;
    await openCreated(created, () => vscode.commands.executeCommand("vscode.open", vscode.Uri.joinPath(selected.root, ...created.split("/"))), (message) => vscode.window.showErrorMessage(message));
  }));
  context.subscriptions.push(vscode.commands.registerCommand("tkr.animationRecovery", async () => {
    const selected = await environment(); if (selected === null) return;
    const groups = createCheckpointGroups(selected.env);
    const listed = await groups.list();
    if (!listed.ok) { await vscode.window.showErrorMessage(listed.error.message); return; }
    const choices = listed.value.map((group) => ("error" in group
      ? { id: group.id, label: `Unavailable: ${group.id}`, description: `${group.path}: ${group.error}` }
      : { id: group.id, label: `${group.reason}: ${group.time}`, description: group.files.map((file) => `${file.path}: ${file.status}`).join(", ") }));
    const selectionLabels = choices.map(({ id, label, description }) => `${label} — ${description} [${id}]`);
    const selection = await vscode.window.showQuickPick(selectionLabels, { title: "Project recovery", placeHolder: "Choose a persistent recovery group" });
    if (selection === undefined) return;
    const group = listed.value[selectionLabels.indexOf(selection)];
    if (group === undefined) return;
    if (!("error" in group)) {
      try {
        let curation = await checkpointCurationRoute(groups, group);
        if (curation !== null) {
          if (curation.restore.action === "history-review") {
            const protectedPaths = await checkpointCurationPaths(groups, group);
            if (protectedPaths.length > 1) {
              const selectedPath = await vscode.window.showQuickPick(protectedPaths, { title: "Protected file", placeHolder: "Choose the protected file to review" });
              if (selectedPath === undefined) return;
              curation = await checkpointCurationRoute(groups, group, selectedPath);
              if (curation === null) throw new Error(`${selectedPath} is no longer protected.`);
            }
          }
          const restore = "Restore original with Tileset Curator";
          const remaining = "Review remaining with Tileset Curator";
          const actions = [...(curation.remaining === null ? [] : [remaining]), restore, "Delete recovery group", "Leave as is"];
          const action = await vscode.window.showQuickPick(actions, { title: "Tileset recovery", placeHolder: "Choose a reviewed curation recovery action" });
          if (action === undefined || action === "Leave as is") return;
          if (action === "Delete recovery group") {
            if (await vscode.window.showWarningMessage("Permanently delete this recovery group?", { modal: true }, "Delete") !== "Delete") return;
            const deleted = await groups.deleteGroup(group.id);
            if (!deleted.ok) await vscode.window.showErrorMessage(deleted.error.message);
            return;
          }
          const request = action === restore ? curation.restore : curation.remaining;
          if (request === null) return;
          if (openCuration === undefined) { await vscode.window.showErrorMessage("The Tileset Curator recovery panel is unavailable."); return; }
          openCuration(selected.folder, curation.owner, request);
          return;
        }
      } catch (error) {
        await vscode.window.showErrorMessage(error instanceof Error ? error.message : String(error));
        return;
      }
    }
    const actions = "error" in group ? [...(group.deletable ? ["Delete recovery group"] : []), "Leave as is"]
      : ["Restore group", ...(group.reason === "before-script" ? [] : ["Retry remaining"]), "Leave as is", "Delete recovery group"];
    const action = await vscode.window.showQuickPick(actions, { title: "Project recovery", placeHolder: "Restore creates its own recoverable group" });
    if (action === undefined || action === "Leave as is") return;
    if (action === "Delete recovery group" && await vscode.window.showWarningMessage("Permanently delete this recovery group?", { modal: true }, "Delete") !== "Delete") return;
    const result = action === "Restore group" ? await groups.restore(group.id) : action === "Retry remaining" ? await groups.retry(group.id) : await groups.deleteGroup(group.id);
    if (!result.ok) await vscode.window.showErrorMessage(result.error.message);
    else if (result.value !== undefined) await vscode.window.showInformationMessage(result.value.files.map((file) => `${file.path}: ${file.status} ${file.message ?? ""}`).join("; "), { modal: true });
  }));
}
