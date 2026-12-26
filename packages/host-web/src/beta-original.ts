import {
  animationCodec, battleBackgroundCodec, boardCodec, characterSpriteCodec, createMemoryHistoryStorage, enemySpriteCodec,
  HISTORY_FOLDER, itemSpriteCodec, kindForPath, mainCodec, programCodec, resolveDocumentPath, specialMoveCodec,
  statusEffectCodec, tileAnimationCodec, tileBitmapCodec, tilesetArtCodec, type DocumentCodec,
} from "@tk-reawakened/editor-model";
import { bindProjectFileSystem, platformError, platformOk, type FileSystemService } from "@tk-reawakened/platform-services";
import { createPageDialogs } from "./dialogs.ts";
import { createWebFileSystem, readBoundedWebProjectFile } from "./filesystem.ts";
import { createStoredFolderProject, type WebProject, type WebProjectOptions } from "./index.ts";
import { betaOriginalFolderId } from "./beta-original-identity.ts";
import { PROJECT_SETTINGS_PATH } from "./settings.ts";

type DirectoryPickerWindow = Window & {
  showDirectoryPicker?: (this: Window, options: { readonly mode: "read" }) => Promise<FileSystemDirectoryHandle>;
};
type PermissionHandle = FileSystemDirectoryHandle & {
  requestPermission?: (options: { readonly mode: "readwrite" }) => Promise<PermissionState>;
};

const ZIP_ADVICE = "Download a Project ZIP in stable and import it into beta to edit a separate copy.";
const MAX_DOCUMENT_BYTES = 32 * 1024 * 1024;
// These directories are reserved for non-project content. This session never edits or creates anything in them.
const NON_CONTENT = new Set([HISTORY_FOLDER, ".tkr-exports", "saved", ".git"]);

const errorMessage = (error: unknown): string => error instanceof Error ? error.message : String(error);
const betaError = (message: string): Error => new Error(`${message} ${ZIP_ADVICE}`);
const sameBytes = (a: Uint8Array, b: Uint8Array): boolean => a.length === b.length && a.every((byte, index) => byte === b[index]);

type Inspect = (path: string, bytes: Uint8Array) => string | number;

// Only admit kinds that expose a verifiable version and a lossless writer. Do not infer writability from a reader,
// the file extension alone, or serialize() on a read-only model (which returns its original bytes).
function versioned<Model, Command, Fields extends object>(codec: DocumentCodec<Model, Command, Fields>): [string, Inspect] {
  return [codec.kind, (path, bytes) => {
    const read = codec.read(bytes, path);
    if (!read.ok) throw new Error(read.error.message);
    const refusal = codec.readOnlyReason(read.value, bytes);
    if (refusal !== null) throw new Error(refusal.message);
    const version = codec.formatVersion?.(read.value);
    if (version === undefined) throw new Error("The writer cannot verify this document’s format version.");
    return version;
  }];
}

const WRITERS = new Map<string, Inspect>([
  versioned(mainCodec), versioned(boardCodec), versioned(characterSpriteCodec), versioned(itemSpriteCodec),
  versioned(enemySpriteCodec), versioned(animationCodec), versioned(tileAnimationCodec), versioned(tileBitmapCodec),
  versioned(tilesetArtCodec), versioned(battleBackgroundCodec), versioned(specialMoveCodec), versioned(statusEffectCodec),
  [programCodec.kind, (path, bytes) => {
    const read = programCodec.read(bytes, path);
    if (!read.ok) throw new Error(read.error.message);
    const refusal = programCodec.readOnlyReason(read.value, bytes);
    if (refusal !== null) throw new Error(refusal.message);
    const written = programCodec.write(read.value);
    if (!written.ok) throw new Error(written.error.message);
    if (!sameBytes(written.value, bytes)) throw new Error("The writer cannot reproduce this program’s source bytes.");
    return "RPGCode source";
  }],
]);

interface VerifiedFile {
  readonly inspect: Inspect;
  readonly version: string | number;
}

async function verifyFolder(root: FileSystemDirectoryHandle, projectId: string): Promise<Map<string, VerifiedFile>> {
  const fs = createWebFileSystem(root, projectId);
  const folders = [""];
  const verified = new Map<string, VerifiedFile>();
  let hasMain = false;
  while (folders.length > 0) {
    const folder = folders.pop()!;
    const listed = await fs.list(folder);
    if (!listed.ok) throw new Error(listed.error.message);
    const names = new Set<string>();
    for (const entry of listed.value) {
      const path = folder === "" ? entry.name : `${folder}/${entry.name}`;
      const folded = entry.name.toLowerCase();
      if (names.has(folded)) throw new Error(`${path} has a case-ambiguous name.`);
      names.add(folded);
      if (entry.kind === "directory") {
        if (folder !== "" || !NON_CONTENT.has(folded)) folders.push(path);
        continue;
      }
      if (entry.kind !== "file") throw new Error(`${path}: this entry type cannot be checked.`);
      if (path.toLowerCase() === PROJECT_SETTINGS_PATH) continue;
      const kind = kindForPath(path);
      const inspect = kind === null ? undefined : WRITERS.get(kind.id);
      if (inspect === undefined) throw new Error(`${path}: beta cannot verify a compatible writer for this format.`);
      try {
        const bytes = await readBoundedWebProjectFile(root, path, MAX_DOCUMENT_BYTES);
        verified.set(path, { inspect, version: inspect(path, bytes) });
      } catch (error) {
        throw new Error(`${path}: ${errorMessage(error)}`);
      }
      if (kind?.id === "main") hasMain = true;
    }
  }
  if (!hasMain) throw new Error("The folder does not contain a compatible game main (.gam) file.");
  return verified;
}

async function exactTarget(root: FileSystemDirectoryHandle, projectId: string, path: string): Promise<void> {
  // Use new handles for each check rather than relying on the workbench’s view of the folder or learned spellings.
  const current = await resolveDocumentPath(createWebFileSystem(root, projectId), path);
  if (!current.ok) throw new Error(current.kind === "read" ? current.error.message : current.message);
  if (!current.exists || current.path !== path) throw new Error("The verified destination was removed or renamed.");
}

function originalFiles(root: FileSystemDirectoryHandle, projectId: string, verified: ReadonlyMap<string, VerifiedFile>, isCurrent: () => boolean): FileSystemService {
  const files = createWebFileSystem(root, projectId);
  const structuralWriteRefused = () => Promise.resolve(platformError("unavailable", `Beta original-folder access allows editing verified existing files only. ${ZIP_ADVICE}`));
  return bindProjectFileSystem(projectId, {
    ...files,
    createFolder: structuralWriteRefused,
    delete: structuralWriteRefused,
    rename: structuralWriteRefused,
    readBounded: (path, maxBytes, signal) => files.readProjectBounded(projectId, path, maxBytes, signal),
    async write(path, bytes, expected) {
      const target = verified.get(path);
      // A new file could be an upgrade copy; bytes alone do not tell it apart from ordinary creation.
      if (target === undefined) return structuralWriteRefused();
      let writable: FileSystemWritableFileStream | undefined;
      try {
        const requireVersion = (content: Uint8Array): void => {
          const version = target.inspect(path, content);
          if (version !== target.version) throw new Error(`Format version ${version} differs from the verified version ${target.version}.`);
        };
        const requireCurrent = () => { if (!isCurrent()) throw new Error("The beta folder is no longer open."); };
        requireCurrent();
        if (bytes.length > MAX_DOCUMENT_BYTES) throw new Error("The new document is too large to verify.");
        await exactTarget(root, projectId, path);
        const previous = await readBoundedWebProjectFile(root, path, MAX_DOCUMENT_BYTES);
        requireVersion(previous);
        requireVersion(bytes);
        const changed = "The destination changed while this edit was being saved.";
        // Another writer can replace the file between the editor's own check and this first read (#5404).
        if (expected !== undefined && !sameBytes(previous, expected)) throw new Error(changed);
        let parent = root;
        const parts = path.split("/");
        for (const segment of parts.slice(0, -1)) parent = await parent.getDirectoryHandle(segment);
        const file = await parent.getFileHandle(parts.at(-1)!); // Never use create: true, even if the file disappears.
        requireCurrent();
        const options = { keepExistingData: false, mode: "exclusive" as const };
        writable = await file.createWritable(options);
        const payload = bytes.buffer instanceof ArrayBuffer ? new Uint8Array(bytes.buffer, bytes.byteOffset, bytes.byteLength) : bytes.slice();
        await writable.write(payload);
        // Bytes are staged, not committed. Catch replacement during the permission/writable/stream steps too.
        await exactTarget(root, projectId, path);
        const current = await readBoundedWebProjectFile(root, path, MAX_DOCUMENT_BYTES);
        if (!sameBytes(current, previous)) throw new Error(changed);
        requireCurrent();
        await writable.close();
        return platformOk(undefined);
      } catch (error) {
        try { await writable?.abort(); } catch { /* Keep the original refusal. */ }
        return platformError("io-error", `Beta did not save ${path}: ${errorMessage(error)} ${ZIP_ADVICE}`);
      }
    },
  }, isCurrent);
}

/** Pick and verify an original folder without write access, then allow compatible edits in this session only. */
export async function openBetaOriginal(options: WebProjectOptions): Promise<WebProject | null> {
  const page = typeof window === "undefined" ? undefined : window as DirectoryPickerWindow;
  if (page?.showDirectoryPicker === undefined) throw betaError("This browser cannot select an original folder.");
  let root: PermissionHandle;
  try {
    root = await page.showDirectoryPicker({ mode: "read" });
  } catch (error) {
    if (error instanceof DOMException && error.name === "AbortError") return null;
    throw betaError(`Could not select an original folder: ${errorMessage(error)}`);
  }

  let id: string;
  try { id = await betaOriginalFolderId(root); }
  catch (error) { throw betaError(`Could not identify the selected folder: ${errorMessage(error)}`); }
  const project = { id, name: root.name };
  const verify = async () => {
    try { return await verifyFolder(root, project.id); }
    catch (error) { throw betaError(`Could not verify “${root.name}”: ${errorMessage(error)}`); }
  };
  await verify();
  if (root.requestPermission === undefined) throw betaError("This browser cannot request write access to the original folder.");
  const choice = await (options.dialogs ?? createPageDialogs(page.document)).ask({
    message: `Edit the original folder “${root.name}” in beta?`,
    detail: "Saving here changes the original files, not a copy. Beta may contain bugs. Use a ZIP copy for upgrades or new files. If you continue, the browser will ask for write access for this open.",
    choices: [{ id: "cancel", label: "Cancel" }, { id: "edit", label: "Edit Original Folder" }],
    cancel: "cancel",
  });
  if (choice !== "edit") return null;
  // The confirmation click provides user activation. Do not perform any asynchronous work before asking permission.
  let permission: PermissionState;
  try { permission = await root.requestPermission({ mode: "readwrite" }); }
  catch (error) { throw betaError(`Could not get write access to “${root.name}”: ${errorMessage(error)}`); }
  if (permission !== "granted") throw betaError(`Write access to “${root.name}” was not granted.`);

  const verified = await verify(); // The folder may have changed while either prompt was open.
  let activeProject: WebProject;
  activeProject = createStoredFolderProject({
    files: originalFiles(root, project.id, verified, () => activeProject.isCurrent()),
    readBytes: (path, maxBytes) => readBoundedWebProjectFile(root, path, maxBytes),
    recent: async () => platformOk([]),
    historyStorage: {
      fs: createMemoryHistoryStorage(),
      description: "Kept only in beta editor memory for this original-folder session.",
    },
  }, project, options);
  return activeProject;
}
