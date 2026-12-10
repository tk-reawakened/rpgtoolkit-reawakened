import { ASSET_FOLDERS, foldPath } from "@tk-reawakened/core";
import type { FileSystemService } from "@tk-reawakened/platform-services";
import { reservedFolder, unusableName, type ProjectLayout } from "./reserved-folders.ts";
import { newTileAnimationBytes } from "./tile-animation-document.ts";
import { resolveDocumentPath } from "./workspace.ts";

/** What both hosts need to make an animated tile (T-39): the first free path in `Tiles` and the write that makes it. */

export type CreateTileAnimationResult =
  | { readonly ok: true; readonly path: string }
  | { readonly ok: false; readonly reason: "invalid" | "exists" | "failed"; readonly message: string };

/** The first of `new-animation.tan`, `new-animation 2.tan`, … that the game's `Tiles` folder does not hold. */
export async function suggestTileAnimationPath(fs: Pick<FileSystemService, "list">, layout: ProjectLayout): Promise<string> {
  const folder = reservedFolder(layout, "tiles");
  const listed = await fs.list(folder);
  const taken = new Set(listed.ok ? listed.value.map((entry) => foldPath(entry.name)) : []);
  for (let counter = 1; ; counter += 1) {
    const name = counter === 1 ? "new-animation.tan" : `new-animation ${counter}.tan`;
    if (!taken.has(foldPath(name))) return `${folder}/${name}`;
  }
}

/** Why `path` cannot hold a new animated tile in the game's reserved `Tiles` folder, or `null`. */
export function tileAnimationDestinationProblem(path: string, layout: ProjectLayout): string | null {
  const fileName = path.split("/").at(-1) ?? "";
  const target = reservedFolder(layout, "tiles");
  const slash = path.lastIndexOf("/");
  if (slash < 0 || foldPath(path.slice(0, slash)) !== foldPath(target)) {
    return `An animated tile goes in the ${ASSET_FOLDERS.tiles} folder, such as ${target}/${fileName || "new-animation.tan"}.`;
  }
  const unusable = unusableName(fileName);
  if (unusable !== null) return unusable;
  return /\.tan$/i.test(fileName) && fileName.length > 4 ? null : "An animated tile's name ends in .tan.";
}

/** Create the animated tile at `path` with no frames, refusing a path that already exists. */
export async function createTileAnimationFile(
  fs: Pick<FileSystemService, "list" | "write">,
  path: string,
  layout: ProjectLayout,
): Promise<CreateTileAnimationResult> {
  const invalid = tileAnimationDestinationProblem(path, layout);
  if (invalid !== null) return { ok: false, reason: "invalid", message: invalid };
  const resolved = await resolveDocumentPath(fs, path);
  const exists = (): CreateTileAnimationResult => ({ ok: false, reason: "exists", message: `${path} already exists (names are compared without regard to A-Z case). Nothing was created; choose another name.` });
  if (!resolved.ok) {
    if (resolved.kind === "case-conflict") return exists();
    return { ok: false, reason: "failed", message: `Could not read the Tiles folder: ${resolved.error.message}` };
  }
  if (resolved.exists) return exists();
  const written = await fs.write(resolved.path, newTileAnimationBytes());
  if (!written.ok) return { ok: false, reason: "failed", message: `Could not create ${resolved.path}: ${written.error.message}` };
  return { ok: true, path: resolved.path };
}
