import { documentId, foldId } from "@tk-reawakened/native-data";
import type { FileSystemService, ReadSignal } from "@tk-reawakened/platform-services";
import { RESERVED_NON_CONTENT } from "./document-history.ts";

const fold = (path: string): string => foldId(documentId(path));
export interface ProjectFileInventoryOptions {
  readonly projectId: string;
  readonly projectFolder: string;
  readonly fs: Pick<FileSystemService, "listProject">;
  readonly signal: ReadSignal;
  readonly accept: (path: string) => boolean;
}

/** The native browser's safe traversal, shared with project-wide reference review; never follows symbolic links. */
export async function listProjectAssetFiles(options: ProjectFileInventoryOptions): Promise<
  { readonly ok: true; readonly paths: readonly string[] } | { readonly ok: false; readonly message: string }
> {
  try {
    const assertLive = (): void => { if (options.signal.aborted) throw new Error("Project inventory was cancelled."); };
    if (options.projectFolder.startsWith("/") || options.projectFolder.includes("\\")) throw new Error(`Unsafe project folder ${options.projectFolder}.`);
    const list = async (folder: string) => {
      assertLive();
      const result = await options.fs.listProject(options.projectId, folder);
      assertLive();
      if (!result.ok) throw new Error(`Cannot inventory ${folder || "the project"}: ${result.error.message}`);
      return result.value;
    };
    const findDirectory = async (parent: string, requested: string): Promise<string | null> => {
      const entries = await list(parent);
      const matches = entries.filter((entry) => fold(entry.name) === fold(requested));
      if (matches.length > 1) throw new Error(`${parent || "Project root"} has colliding entries named ${requested}.`);
      const entry = matches[0];
      if (entry === undefined) return null;
      if (entry.kind === "link") throw new Error(`Cannot safely inventory symbolic link ${parent ? `${parent}/` : ""}${entry.name}.`);
      if (entry.kind !== "directory") throw new Error(`${parent ? `${parent}/` : ""}${entry.name} is not a directory.`);
      return parent ? `${parent}/${entry.name}` : entry.name;
    };
    let base = "";
    for (const part of options.projectFolder.split("/").filter(Boolean)) {
      if (part === "." || part === ".." || /[\u0000-\u001f\u007f]/.test(part)) throw new Error(`Unsafe project folder ${options.projectFolder}.`);
      const next = await findDirectory(base, part);
      if (next === null) throw new Error(`Project folder ${options.projectFolder} is missing.`);
      base = next;
    }
    const files: string[] = [];
    const knownPaths = new Map<string, string>();
    const pending = [base];
    while (pending.length > 0) {
      assertLive();
      const folder = pending.pop()!;
      for (const entry of await list(folder)) {
        const path = folder ? `${folder}/${entry.name}` : entry.name;
        const key = fold(path);
        if (folder === base && (RESERVED_NON_CONTENT.some((reserved) => fold(reserved) === fold(entry.name)) || (base === "" && ["game", ".git", "node_modules"].includes(fold(entry.name))))) continue;
        if (!/^[^/\\]+$/.test(entry.name) || entry.name === "." || entry.name === ".." || /[\u0000-\u001f\u007f]/.test(path)) throw new Error(`Unsafe project entry ${path}.`);
        const collision = knownPaths.get(key);
        if (collision !== undefined) throw new Error(`${path} collides with ${collision}.`);
        knownPaths.set(key, path);
        if (entry.kind === "link") throw new Error(`Cannot safely inventory symbolic link ${path}.`);
        if (entry.kind === "directory") pending.push(path);
        else if (entry.kind === "file" && options.accept(path)) files.push(path);
      }
    }
    return { ok: true, paths: files.sort() };
  } catch (error) {
    return { ok: false, message: error instanceof Error ? error.message : String(error) };
  }
}
