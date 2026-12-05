import { createTilesetCurationSession, declaredProjectLayoutOfMainFromBytes, projectLayoutOwnerForDocumentPath, resolveReservedFolderPath, type CurationExternalDocument, type DocumentWorkspace, type ProjectLayoutOwner, type TilesetCurationPort } from "@tk-reawakened/editor-model";
import { platformError, type FileSystemService } from "@tk-reawakened/platform-services";
const sessions = new WeakMap<DocumentWorkspace, Map<string, { readonly port: TilesetCurationPort; activeLease: symbol | null }>>();
const leaseFork = new WeakMap<TilesetCurationPort, () => TilesetCurationPort>();
const leaseRelease = new WeakMap<TilesetCurationPort, () => void>();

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
  let session = byOwner.get(key);
  if (session === undefined) {
    session = { port: createTilesetCurationSession(options), activeLease: null };
    byOwner.set(key, session);
  }
  const lease = Symbol(key);
  const wrapper: TilesetCurationPort = {
    async dispatch(request, isReceivingCurrent) {
      if (session!.activeLease !== null && session!.activeLease !== lease) {
        return platformError("unavailable", "Another live editor is using this game's Tileset Curator. Close or return from that curator before sending commands here.");
      }
      const acquired = session!.activeLease === null;
      session!.activeLease = lease;
      const receivesCurrent = () => session!.activeLease === lease && (isReceivingCurrent?.() ?? true);
      const result = await session!.port.dispatch(request, receivesCurrent);
      if (result.ok && result.value.closed) {
        if (session!.activeLease === lease) session!.activeLease = null;
      } else if (!result.ok && acquired && session!.activeLease === lease) {
        session!.activeLease = null;
      }
      return result;
    },
  };
  leaseRelease.set(wrapper, () => {
    if (session!.activeLease === lease) session!.activeLease = null;
  });
  leaseFork.set(wrapper, () => createVscodeTilesetCurationPort(options));
  return wrapper;
}

/** Release a receiving view's lease without destroying the shared draft; the next view can resume it. */
export function releaseVscodeTilesetCurationPort(port: TilesetCurationPort | undefined): void {
  if (port !== undefined) leaseRelease.get(port)?.();
}
/** Create an independent receiving-view lease over the same game session. */
export function createVscodeTilesetCurationReceiver(port: TilesetCurationPort | undefined): TilesetCurationPort | undefined {
  return port === undefined ? undefined : leaseFork.get(port)?.() ?? port;
}
