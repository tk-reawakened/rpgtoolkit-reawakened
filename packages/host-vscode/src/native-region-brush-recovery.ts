import {
  createSceneBuildOwnershipReader,
  declaredProjectLayoutOfMainFromBytes,
  projectLayoutOwnerForDocumentPath,
  resolveReservedFolderPath,
  revalidateNativeRegionBrushCreation,
  type CheckpointTarget,
  type SceneInputStateCheck,
  type SceneBuildOwnershipReader,
} from "@tk-reawakened/editor-model";
import type { FileSystemService } from "@tk-reawakened/platform-services";
/** Rebuild native brush retry authority from the current saved project, not merely the checkpoint's bytes. */
export async function revalidateVscodeNativeRegionBrushCreation(options: {
  readonly fs: FileSystemService;
  readonly projectId: string;
  readonly targets: readonly CheckpointTarget[];
  readonly checkInputState: SceneInputStateCheck | null;
  readonly isCurrent: () => boolean;
  readonly ownership?: SceneBuildOwnershipReader;
}): Promise<Awaited<ReturnType<typeof revalidateNativeRegionBrushCreation>> | null> {
  const { fs, projectId, targets, checkInputState, isCurrent } = options;
  const tileset = targets.find(({ path }) => /\.tkrtst$/i.test(path));
  if (tileset === undefined) return null;
  const readOwners = async () => {
    const mainFolder = await resolveReservedFolderPath(fs, "Main");
    if (mainFolder.failure !== null) return null;
    const listing = await fs.list(mainFolder.path);
    if (!listing.ok) return null;
    const owners = await Promise.all(listing.value
      .filter((entry) => entry.kind === "file" && /\.gam$/i.test(entry.name))
      .map(async (entry) => {
        const mainPath = `${mainFolder.path}/${entry.name}`;
        const bytes = await fs.readProject(projectId, mainPath);
        if (!bytes.ok) return null;
        const layout = await declaredProjectLayoutOfMainFromBytes(fs, bytes.value, mainPath);
        return layout === null ? null : { mainPath, layout };
      }));
    return owners.filter((owner) => owner !== null);
  };
  const owners = await readOwners();
  if (owners === null) return null;
  const owner = projectLayoutOwnerForDocumentPath(tileset.path, owners);
  if (owner?.mainPath === null || owner?.mainPath === undefined) return null;
  if (!targets.every(({ path }) => projectLayoutOwnerForDocumentPath(path, owners)?.mainPath === owner.mainPath)) return null;
  return revalidateNativeRegionBrushCreation({
    fs,
    projectFolder: owner.layout.projectFolder,
    projectId,
    ownership: options.ownership ?? createSceneBuildOwnershipReader(fs),
    targets,
    signal: new AbortController().signal,
    checkInputState,
    checkScope: async () => {
      const freshOwners = await readOwners();
      const current = freshOwners === null ? null : projectLayoutOwnerForDocumentPath(tileset.path, freshOwners);
      return freshOwners !== null && current?.mainPath === owner.mainPath
        && current.layout.projectFolder === owner.layout.projectFolder
        && targets.every(({ path }) => projectLayoutOwnerForDocumentPath(path, freshOwners)?.mainPath === owner.mainPath)
        ? null : "The native brush's declared game ownership changed before recovery.";
    },
    isCurrent,
  });
}
