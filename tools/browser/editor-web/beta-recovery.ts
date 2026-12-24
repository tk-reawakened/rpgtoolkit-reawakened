import { archiveSavedProject, createCommandRegistry } from "@tk-reawakened/editor-model";
import { createBrowserProjectStore, createWebFileSystem, webPackageExport } from "@tk-reawakened/host-web";

// The stable release supplies this independent page on the beta origin. No editor, document writer or folder picker.
const recovery = document.getElementById("beta-recovery")!;
const status = document.createElement("p");
status.setAttribute("role", "status");
recovery.append(status);
const store = createBrowserProjectStore();

async function download(id: string): Promise<string> {
  const saved = await store.open(id, "recover");
  if (!saved) return "This saved copy is no longer available in this browser.";
  const archive = await archiveSavedProject({
    fs: createWebFileSystem(saved.root, id), name: saved.handle.name, signal: new AbortController().signal,
  });
  if (!archive.ok) return archive.message;
  const result = await webPackageExport(document).downloadFile(archive.fileName, archive.bytes);
  return result.ok ? `Started downloading ${archive.fileName}.` : result.error.message;
}

async function listCopies(): Promise<void> {
  const copies = await store.list();
  if (!copies.ok) {
    status.textContent = copies.error.message;
    return;
  }
  if (!copies.value.length) {
    status.textContent = "No beta projects found here. Use the browser and profile where you saved your copy.";
    return;
  }
  const commands = createCommandRegistry();
  const list = document.createElement("ul");
  for (const [index, project] of copies.value.entries()) {
    const id = `project.recoverBeta${index}`;
    const item = document.createElement("li");
    const button = document.createElement("button");
    button.type = "button";
    button.textContent = `Download ${project.name} as ZIP`;
    commands.register({ id, category: "File", label: button.textContent, description: "Download the saved copy without opening the beta editor.",
      run: () => {
        button.disabled = true;
        status.textContent = `Preparing ${project.name}…`;
        void download(project.id).then((message) => { status.textContent = message; }, report).finally(() => { button.disabled = false; });
      },
    });
    button.addEventListener("click", () => { commands.execute(id); });
    item.append(button);
    list.append(item);
  }
  recovery.append(list);
}

function report(error: unknown): void {
  status.textContent = `Could not recover the saved project: ${error instanceof Error ? error.message : String(error)}`;
}
void listCopies().catch(report);
