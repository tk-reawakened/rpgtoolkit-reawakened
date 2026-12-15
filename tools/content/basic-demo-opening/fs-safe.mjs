// Path confinement and symlink-safe reading helpers for BASIC DEMO pack authoring.
import { createHash } from "node:crypto";
import { existsSync, lstatSync, readFileSync } from "node:fs";
import { isAbsolute, join, relative, resolve, sep } from "node:path";

export const sha256 = (bytes) => createHash("sha256").update(bytes).digest("hex");

export const unwrap = (result, label) => {
  if (!result.ok) throw new Error(`${label}: ${result.error.message}`);
  return result.value;
};

/** A path under `root`, refusing an absolute path, a backslash or a `..` escape (#4584). */
export function contained(root, path) {
  if (isAbsolute(path) || path.includes("\\")) throw new Error(`refusing non-relative path ${JSON.stringify(path)}`);
  const resolved = resolve(root, path);
  const rel = relative(root, resolved);
  if (rel === "" || rel.startsWith("..") || isAbsolute(rel)) throw new Error(`refusing path outside ${root}: ${path}`);
  return resolved;
}

/** Refuse any symlinked component of `path` under `root`, not only the final one (#4584). */
export function assertNoSymlinkComponents(root, path) {
  if (existsSync(root) && lstatSync(root).isSymbolicLink()) throw new Error(`refusing symlinked root ${root}`);
  const file = contained(root, path);
  let current = root;
  for (const part of relative(root, file).split(sep)) {
    current = join(current, part);
    if (existsSync(current) && lstatSync(current).isSymbolicLink()) throw new Error(`refusing symlinked path component ${relative(root, current)}`);
  }
  return file;
}

/** Refuse a destination that is not a file, or whose existing ancestor is not a directory, before any write (#4581). */
export function assertDestinationShape(root, path) {
  const file = contained(root, path);
  let current = root;
  const parts = relative(root, file).split(sep);
  for (let index = 0; index < parts.length; index += 1) {
    current = join(current, parts[index]);
    if (!existsSync(current)) continue;
    const stat = lstatSync(current);
    if (stat.isSymbolicLink()) throw new Error(`refusing symlinked path component ${relative(root, current)}`);
    if (index === parts.length - 1) {
      if (!stat.isFile()) throw new Error(`refusing ${path}: the destination is not a file`);
    } else if (!stat.isDirectory()) {
      throw new Error(`refusing ${path}: ${relative(root, current)} is not a directory`);
    }
  }
  return file;
}

/** Read a file under `root` after refusing symlinks on the file or any parent, so a link cannot redirect the read (#4584). */
export function readContained(root, path) {
  return new Uint8Array(readFileSync(assertNoSymlinkComponents(root, path)));
}
