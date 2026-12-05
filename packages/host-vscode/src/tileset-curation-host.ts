import { createTilesetCurationSession, declaredProjectLayoutOfMainFromBytes, projectLayoutOwnerForDocumentPath, resolveReservedFolderPath, type CurationExternalDocument, type DocumentWorkspace, type ProjectLayoutOwner, type TilesetCurationPort } from "@tk-reawakened/editor-model";
import type { FileSystemService } from "@tk-reawakened/platform-services";
const sessions = new WeakMap<DocumentWorkspace, Map<string, TilesetCurationPort>>();

/** Unlike navigation's loose-layout fallback, curation requires a readable declared Main. */
export async function resolveVscodeCurationOwner(fs: FileSystemService, projectId: string, path: string): Promise<ProjectLayoutOwner | null> {
  const mainFolder = await resolveReservedFolderPath(fs, "Main");
  if (mainFolder.failure !== null) return null;
  const listing = await fs.list(mainFolder.path);
  if (!listing.ok) return null;
  const owners = await Promise.all(listing.value.filter(({ kind, name }) => kind === "file" && /\.gam$/i.test(name)).map(async ({ name }) => {
    const mainPath = `${mainFolder.path}/${name}`;
    const bytes = await fs.readProject(projectId, mainPath);
    const layout = bytes.ok ? await declaredProjectLayoutOfMainFromBytes(fs, bytes.value, mainPath) : null;
    return layout === null ? null : { mainPath, layout };
  }));
  const owner = projectLayoutOwnerForDocumentPath(path, owners.filter((item) => item !== null));
  return owner === null || owner.mainPath === null ? null : owner;
}

/** Cache the draft under the canonical workspace and game; call with workspace-lifetime authority only. */
export function createVscodeTilesetCurationPort(options: {
  readonly fs: FileSystemService;
  readonly projectId: string;
  readonly workspace: DocumentWorkspace;
  readonly owner: { readonly mainPath: string; readonly projectFolder: string };
  readonly resolveOwner: (path: string) => Promise<ProjectLayoutOwner | null>;
  readonly isCurrent: () => boolean;
  readonly externalDocuments: () => readonly CurationExternalDocument[];
}): TilesetCurationPort {
  let byOwner = sessions.get(options.workspace);
  if (byOwner === undefined) {
    byOwner = new Map();
    sessions.set(options.workspace, byOwner);
  }
  const key = `${options.projectId}\u0000${options.owner.mainPath}\u0000${options.owner.projectFolder}`;
  let port = byOwner.get(key);
  if (port === undefined) {
    port = createTilesetCurationSession(options);
    byOwner.set(key, port);
  }
  return port;
}
