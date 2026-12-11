import { createTilesetCurationSession, type ProjectLayoutOwner, type TilesetCurationPort, type TilesetCurationSessionOptions } from "@tk-reawakened/editor-model";
import type { WebProject } from "./index.ts";

const sessions = new WeakMap<WebProject, Map<string, TilesetCurationPort>>();

/**
 * One host-owned curation session per declared game, shared by the artwork and native-scene entries.
 * `resolveOwners` resolves a whole capture's ownership inventory once; without it every path repeats the
 * declared-layout walk, which costs thousands of directory listings per save (#5041).
 */
export function webTilesetCurationPort(
  project: WebProject,
  owner: ProjectLayoutOwner | null,
  resolveOwner: ((path: string) => Promise<ProjectLayoutOwner | null>) | undefined,
  resolveOwners?: TilesetCurationSessionOptions["resolveOwners"],
): TilesetCurationPort | null {
  if (owner?.mainPath === null || owner === null || resolveOwner === undefined) return null;
  const key = `${owner.mainPath}\u0000${owner.layout.projectFolder}`;
  let projectSessions = sessions.get(project);
  if (projectSessions === undefined) {
    projectSessions = new Map();
    sessions.set(project, projectSessions);
  }
  let port = projectSessions.get(key);
  if (port === undefined) {
    const boundOwner = { mainPath: owner.mainPath, projectFolder: owner.layout.projectFolder };
    port = createTilesetCurationSession({
      fs: project.services.fs,
      projectId: project.project.id,
      workspace: project.workspace,
      owner: boundOwner,
      resolveOwner,
      ...(resolveOwners === undefined ? {} : { resolveOwners }),
      isCurrent: () => project.isCurrent(),
      externalDocuments: () => [],
    });
    projectSessions.set(key, port);
  }
  return port;
}
