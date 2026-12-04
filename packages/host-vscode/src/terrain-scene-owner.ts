import { declaredProjectLayoutOfMainFromBytes, projectLayoutOwnerForDocumentPath, type ProjectLayoutOwner } from "@tk-reawakened/editor-model";
import type { FileSystemService } from "@tk-reawakened/platform-services";

function absentDirectory(code: string): boolean {
  return code === "not-found" || code === "not-a-directory";
}

/** Find the nearest declared game whose project folder contains this scene. */
export async function discoverVscodeTerrainSceneOwner(
  fs: Pick<FileSystemService, "list" | "readProject">,
  projectId: string,
  scenePath: string,
): Promise<ProjectLayoutOwner | null> {
  const owners: ProjectLayoutOwner[] = [];
  const folders = [""];
  const segments = scenePath.split("/").slice(0, -1);
  for (let length = 1; length <= segments.length; length++) folders.push(segments.slice(0, length).join("/"));

  for (const folder of folders) {
    const parentEntries = await fs.list(folder);
    if (!parentEntries.ok) {
      if (absentDirectory(parentEntries.error.code)) continue;
      throw new Error(parentEntries.error.message);
    }
    const mainEntriesByCase = parentEntries.value.filter((entry) => entry.name.toLowerCase() === "main");
    if (mainEntriesByCase.length > 1) {
      throw new Error(`Conflicting case-insensitive Main entries in ${folder || "the workspace root"}.`);
    }
    const mainDirectory = mainEntriesByCase[0];
    if (mainDirectory === undefined || mainDirectory.kind !== "directory") continue;

    const mainFolderPath = folder === "" ? mainDirectory.name : `${folder}/${mainDirectory.name}`;
    const mainEntries = await fs.list(mainFolderPath);
    if (!mainEntries.ok) {
      if (absentDirectory(mainEntries.error.code)) continue;
      throw new Error(mainEntries.error.message);
    }
    for (const entry of mainEntries.value) {
      if (entry.kind !== "file" || !/\.gam$/i.test(entry.name)) continue;
      const mainPath = `${mainFolderPath}/${entry.name}`;
      const bytes = await fs.readProject(projectId, mainPath);
      if (!bytes.ok) {
        if (bytes.error.code === "not-found") continue;
        throw new Error(bytes.error.message);
      }
      const layout = await declaredProjectLayoutOfMainFromBytes(fs, bytes.value, mainPath);
      if (layout !== null) owners.push({ mainPath, layout });
    }
  }
  return projectLayoutOwnerForDocumentPath(scenePath, owners);
}
