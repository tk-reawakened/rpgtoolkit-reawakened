import { createTilesetCurationSession, declaredProjectLayoutOfMainFromBytes, projectLayoutOwnerForDocumentPath, resolveReservedFolderPath, type CurationExternalDocument, type DocumentWorkspace, type ProjectLayoutOwner, type TilesetCurationPort } from "@tk-reawakened/editor-model";
import { platformError, type FileSystemService } from "@tk-reawakened/platform-services";
const sessions = new WeakMap<DocumentWorkspace, Map<string, { readonly port: TilesetCurationPort; activeLease: symbol | null }>>();
const leaseFork = new WeakMap<TilesetCurationPort, () => TilesetCurationPort>();
const leaseRelease = new WeakMap<TilesetCurationPort, () => void>();

type MainEvidence = { readonly path: string; readonly bytes: Uint8Array | null; readonly error: string | null; readonly layout: ProjectLayoutOwner["layout"] | null };
type OwnerEvidence = { readonly mainFolder: string; readonly files: readonly MainEvidence[] };

/** Capture the declared-game inventory once; never cache it across validations. */
async function readOwnerEvidence(fs: FileSystemService, projectId: string): Promise<OwnerEvidence | null> {
  const mainFolder = await resolveReservedFolderPath(fs, "Main");
  if (mainFolder.failure !== null) return null;
  const listing = await fs.list(mainFolder.path);
  if (!listing.ok) return null;
  const files = await Promise.all(listing.value.filter(({ kind, name }) => kind === "file" && /\.gam$/i.test(name)).map(async ({ name }) => {
    const path = `${mainFolder.path}/${name}`;
    const bytes = await fs.readProject(projectId, path);
    const layout = bytes.ok ? await declaredProjectLayoutOfMainFromBytes(fs, bytes.value, path) : null;
    return { path, bytes: bytes.ok ? bytes.value : null, error: bytes.ok ? null : bytes.error.code, layout };
  }));
  return { mainFolder: mainFolder.path, files };
}

function sameOwnerEvidence(left: OwnerEvidence | null, right: OwnerEvidence | null): boolean {
  if (left === null || right === null) return left === right;
  if (left.mainFolder !== right.mainFolder || left.files.length !== right.files.length) return false;
  const current = new Map(right.files.map((file) => [file.path, file]));
  return left.files.every((file) => {
    const other = current.get(file.path);
    if (other === undefined || file.error !== other.error || file.layout?.projectFolder !== other.layout?.projectFolder) return false;
    if (file.bytes === null || other.bytes === null) return file.bytes === other.bytes;
    return file.bytes.length === other.bytes.length && file.bytes.every((byte, index) => byte === other.bytes![index]);
  });
}

/** Pin ownership evidence for this pass and revalidate it at the receiving boundary. */
export async function resolveVscodeCurationOwners(fs: FileSystemService, projectId: string, paths: readonly string[]): Promise<{
  readonly owners: ReadonlyMap<string, ProjectLayoutOwner | null>;
  readonly verify: () => Promise<string | null>;
}> {
  const evidence = paths.length === 0 ? null : await readOwnerEvidence(fs, projectId);
  const declared = evidence?.files.flatMap((file) => file.layout === null ? [] : [{ mainPath: file.path, layout: file.layout }]) ?? [];
  const owners = new Map<string, ProjectLayoutOwner | null>();
  for (const path of paths) {
    const owner = projectLayoutOwnerForDocumentPath(path, declared);
    owners.set(path, owner === null || owner.mainPath === null ? null : owner);
  }
  return {
    owners,
    verify: async () => paths.length === 0 || sameOwnerEvidence(evidence, await readOwnerEvidence(fs, projectId))
      ? null : "The declared game ownership inventory changed during curation. Review again.",
  };
}

/** Unlike navigation's loose-layout fallback, curation requires a readable declared Main. */
export async function resolveVscodeCurationOwner(fs: FileSystemService, projectId: string, path: string): Promise<ProjectLayoutOwner | null> {
  return (await resolveVscodeCurationOwners(fs, projectId, [path])).owners.get(path) ?? null;
}

/** Cache the draft under the canonical workspace and game; call with workspace-lifetime authority only. */
export function createVscodeTilesetCurationPort(options: {
  readonly fs: FileSystemService;
  readonly projectId: string;
  readonly workspace: DocumentWorkspace;
  readonly owner: { readonly mainPath: string; readonly projectFolder: string };
  readonly resolveOwner: (path: string) => Promise<ProjectLayoutOwner | null>;
  readonly resolveOwners?: (paths: readonly string[]) => Promise<{ readonly owners: ReadonlyMap<string, ProjectLayoutOwner | null>; readonly verify: () => Promise<string | null> }>;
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
