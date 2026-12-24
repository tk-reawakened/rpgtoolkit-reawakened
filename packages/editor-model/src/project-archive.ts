import { ASSET_FOLDERS, PACKAGE_LIMITS, asciiLower, readZip, readZipFolders, writeZipArchive, type PackageFile } from "@tk-reawakened/core";
import type { FileSystemService, ProjectHandle, ProjectStoreService, ReadSignal } from "@tk-reawakened/platform-services";
import { HISTORY_FOLDER } from "./document-history.ts";
import { unsavedWorkProblem } from "./package-export.ts";
import type { DocumentWorkspace } from "./workspace.ts";

/**
 * A whole project as one ZIP, and back (ADR 0048). Unlike a game package this keeps every authoring file: it is the
 * creator's copy, not what players receive. The package size and path limits apply in both directions.
 */

/** Top-level folders the editor makes for itself; they are not part of the project a creator takes away. */
const LEFT_OUT = [HISTORY_FOLDER, ".tkr-exports"];
const leftOut = (path: string): boolean => LEFT_OUT.includes(asciiLower(path.split("/")[0]!));

export type ProjectArchiveOutcome =
  | { readonly ok: true; readonly fileName: string; readonly bytes: Uint8Array }
  | { readonly ok: false; readonly message: string };

export interface PrepareProjectArchiveOptions {
  readonly workspace: DocumentWorkspace;
  readonly fs: Pick<FileSystemService, "list" | "stat" | "read">;
  /** The project's name; the ZIP is called after it. */
  readonly name: string;
  readonly signal: ReadSignal;
}

function failed(message: string): { readonly ok: false; readonly message: string } {
  return { ok: false, message };
}

/** `name` as a download file name every platform accepts. */
function archiveName(name: string): string {
  const safe = name.replace(/[\u0000-\u001f\u007f<>:"/\\|?*]/g, "-").replace(/^[. ]+|[. ]+$/g, "");
  return `${safe === "" ? "project" : safe}.zip`;
}

/** Read the project's saved files into a ZIP. Open documents are never saved for the creator, and nothing is written. */
export async function prepareProjectArchive(options: PrepareProjectArchiveOptions): Promise<ProjectArchiveOutcome> {
  const unsaved = await unsavedWorkProblem(options.workspace, options.signal, { doing: "downloading", Doing: "Downloading", again: "download again" });
  return unsaved === null ? archiveSavedProject(options) : failed(unsaved);
}

/** A recovery page has no workspace. Export saved files without loading any document or running a writer. */
export async function archiveSavedProject(options: Omit<PrepareProjectArchiveOptions, "workspace">): Promise<ProjectArchiveOutcome> {
  const { fs, signal } = options;
  const folders = [""];
  const files: PackageFile[] = [];
  let entries = 0;
  let total = 0;
  while (folders.length > 0) {
    const folder = folders.pop()!;
    const listed = await fs.list(folder);
    if (signal.aborted) return failed("Downloading was cancelled.");
    if (!listed.ok) return failed(`Could not read ${folder || "the project"}: ${listed.error.message}`);
    // Empty folders are part of the project: a new one is mostly its empty type folders.
    if (folder !== "" && listed.value.length === 0) files.push({ path: `${folder}/`, bytes: new Uint8Array(0) });
    for (const entry of listed.value) {
      const path = folder === "" ? entry.name : `${folder}/${entry.name}`;
      if (leftOut(path)) continue;
      if (entry.kind === "link") return failed(`The project contains a symbolic link at ${path}, so it was not downloaded.`);
      entries += 1;
      if (entries > PACKAGE_LIMITS.maxEntries) return failed(`The project has more than ${PACKAGE_LIMITS.maxEntries} files and folders, the most a ZIP can take.`);
      if (entry.kind === "directory") {
        folders.push(path);
        continue;
      }
      const stat = await fs.stat(path);
      if (!stat.ok) return failed(`Could not check ${path}: ${stat.error.message}`);
      if (stat.value.size > PACKAGE_LIMITS.maxEntryUncompressedBytes) return failed(`${path} is larger than ${PACKAGE_LIMITS.maxEntryUncompressedBytes} bytes, the most one file in a ZIP can be.`);
      total += stat.value.size;
      if (total > PACKAGE_LIMITS.maxTotalUncompressedBytes) return failed(`The project is larger than ${PACKAGE_LIMITS.maxTotalUncompressedBytes} bytes, the most a ZIP can take.`);
      const read = await fs.read(path);
      if (signal.aborted) return failed("Downloading was cancelled.");
      if (!read.ok) return failed(`Could not read ${path}: ${read.error.message}`);
      files.push({ path, bytes: read.value });
    }
  }
  if (files.length === 0) return failed("The project has no files to download.");
  const archive = writeZipArchive(files);
  return archive.ok ? { ok: true, fileName: archiveName(options.name), bytes: archive.value } : failed(archive.error.message);
}

/** Files that file managers add to a ZIP and no project holds. */
const isLitter = (path: string): boolean => /(^|\/)(__macosx\/|\.ds_store$|thumbs\.db$)/i.test(path);

/** The folders a project's own files start with, so one of them is never mistaken for an enclosing folder. */
const PROJECT_TOP_FOLDERS = new Set(["main", "game", ...Object.values(ASSET_FOLDERS).map(asciiLower)]);

/** Zipping a folder usually keeps the folder itself; the project is what is inside it. Returns the prefix to remove. */
function enclosingFolder(files: readonly PackageFile[]): string {
  const top = files[0]?.path.split("/")[0];
  if (top === undefined || PROJECT_TOP_FOLDERS.has(asciiLower(top)) || !files.every((file) => file.path.startsWith(`${top}/`))) return "";
  return `${top}/`;
}

export type ProjectImportOutcome =
  | { readonly ok: true; readonly project: ProjectHandle }
  | { readonly ok: false; readonly message: string };

export interface ImportProjectArchiveOptions {
  readonly store: Pick<ProjectStoreService, "create">;
  /** The chosen file's name; the project is called after it. */
  readonly fileName: string;
  readonly bytes: Uint8Array;
}

/**
 * Make a new stored project from a project ZIP. The whole archive is checked before anything is written; a name already
 * in use gets a number, and a failed import leaves nothing behind.
 */
export async function importProjectArchive(options: ImportProjectArchiveOptions): Promise<ProjectImportOutcome> {
  const read = readZip(options.bytes, options.fileName);
  if (!read.ok) return failed(`${options.fileName} could not be imported: ${read.error.message}`);
  const listedFolders = readZipFolders(options.bytes, options.fileName);
  if (!listedFolders.ok) return failed(`${options.fileName} could not be imported: ${listedFolders.error.message}`);
  const kept = read.value.filter((file) => !isLitter(file.path));
  const prefix = enclosingFolder(kept);
  const inside = (path: string): string | null => path.startsWith(prefix) && !leftOut(path.slice(prefix.length)) ? path.slice(prefix.length) : null;
  const files = kept.flatMap((file) => { const path = inside(file.path); return path === null ? [] : [{ path, bytes: file.bytes }]; });
  const folders = listedFolders.value.flatMap((folder) => {
    const path = isLitter(folder) ? null : inside(folder)?.replace(/\/$/, "") ?? null;
    return path === null || path === "" ? [] : [path];
  });
  if (!files.some((file) => /\.gam$/i.test(file.path))) return failed(`${options.fileName} holds no .gam game file, so it is not a project ZIP.`);

  const base = options.fileName.replace(/\.zip$/i, "").trim() || "Imported project";
  let draft = await options.store.create(base);
  for (let number = 2; !draft.ok && draft.error.code === "already-exists" && number <= 100; number += 1) {
    draft = await options.store.create(`${base} (${number})`);
  }
  if (!draft.ok) return failed(draft.error.message);
  const { project, fs, commit, discard } = draft.value;
  try {
    for (const folder of folders) {
      const made = await fs.createFolder(folder);
      if (!made.ok && made.error.code !== "already-exists") {
        await discard();
        return failed(`${options.fileName} could not be imported: ${made.error.message}`);
      }
    }
    for (const file of files) {
      const written = await fs.write(file.path, file.bytes);
      if (!written.ok) {
        await discard();
        return failed(`${options.fileName} could not be imported: ${written.error.message}`);
      }
    }
    const committed = await commit();
    if (!committed.ok) {
      await discard();
      return failed(committed.error.message);
    }
  } catch (error) {
    await discard();
    throw error;
  }
  return { ok: true, project };
}
