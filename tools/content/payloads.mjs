// The deferred content payload: files a released pack is too large to embed in the editor's startup bundle.
// `tools/content/generate.mjs` writes `content/payload-index.json`; every host build copies the named pack files to its
// own payload root with `copyPayloads`, and its runtime reads them on demand through the catalog's `readDeferred`.
//
//   copyPayloads(root, destination, buildRoot)  → asset names, verified against the index before they are written
import { createHash } from "node:crypto";
import { constants, copyFileSync, existsSync, lstatSync, mkdirSync, readFileSync, readdirSync, renameSync, rmSync, statSync } from "node:fs";
import { basename, dirname, isAbsolute, join, relative, resolve, sep } from "node:path";

export const PAYLOAD_INDEX_PATH = "content/payload-index.json";
export const PAYLOAD_SCHEMA = "tkr.content-payload-index";

const sha256 = (bytes) => createHash("sha256").update(bytes).digest("hex");

/** The generated payload index, checked for its shape so a host cannot copy from a stale or hand-edited file. */
export function readPayloadIndex(root) {
  const path = join(root, PAYLOAD_INDEX_PATH);
  const parsed = JSON.parse(readFileSync(path, "utf8"));
  if (parsed?.schema !== PAYLOAD_SCHEMA || parsed.schemaVersion !== 1 || !Array.isArray(parsed.files)) {
    throw new Error(`${PAYLOAD_INDEX_PATH} is not a ${PAYLOAD_SCHEMA} version 1 file; run node tools/content/generate.mjs`);
  }
  for (const entry of parsed.files) {
    if (typeof entry.pack !== "string" || typeof entry.path !== "string" || typeof entry.asset !== "string" || !Number.isSafeInteger(entry.bytes) || !/^[0-9a-f]{64}$/.test(entry.sha256)) {
      throw new Error(`${PAYLOAD_INDEX_PATH} has an invalid entry: ${JSON.stringify(entry)}`);
    }
    const parts = [...entry.pack.split("/"), ...entry.path.split("/")];
    if (entry.pack === "" || entry.path === "" || parts.some((part) => part === "" || part === "." || part === ".." || part.includes("\\")) || entry.path.startsWith("/") || entry.asset !== `${entry.pack}/${entry.path}`) {
      throw new Error(`${PAYLOAD_INDEX_PATH} has an unsafe entry: ${JSON.stringify(entry)}`);
    }
  }
  return parsed;
}

/** The committed directory of a pack id, found from the manifests (a pack id need not match its folder name). */
function packDirectory(root, packId) {
  for (const group of readdirSync(join(root, "content"), { withFileTypes: true })) {
    if (!group.isDirectory()) continue;
    for (const pack of readdirSync(join(root, "content", group.name), { withFileTypes: true })) {
      if (!pack.isDirectory()) continue;
      const manifest = join(root, "content", group.name, pack.name, "pack.json");
      if (!existsSync(manifest)) continue;
      try {
        if (JSON.parse(readFileSync(manifest, "utf8")).id === packId) return join(root, "content", group.name, pack.name);
      } catch {
        // A malformed manifest is the generator's problem; skip it here.
      }
    }
  }
  throw new Error(`the payload index names pack ${packId}, which is not under content/`);
}

/** The committed pack file a payload entry comes from. */
export function payloadSourcePath(root, entry) {
  return join(packDirectory(root, entry.pack), "files", ...entry.path.split("/"));
}

function lstatOrNull(path) {
  try {
    return lstatSync(path);
  } catch (error) {
    if (error?.code === "ENOENT") return null;
    throw error;
  }
}

/**
 * `directory` must be a plain directory (or absent) below a plain `buildRoot`; a symlink in any existing component is
 * refused. Returns false when the directory does not exist yet, so there is nothing to sweep.
 */
function assertPlainDirectory(buildRoot, directory) {
  const rootStat = lstatOrNull(buildRoot);
  if (rootStat === null) return false;
  if (rootStat.isSymbolicLink()) throw new Error(`refusing symlinked build root ${buildRoot}`);
  if (!rootStat.isDirectory()) throw new Error(`refusing ${buildRoot}: the build root is not a plain directory`);
  const rel = relative(buildRoot, directory);
  if (rel === ".." || rel.startsWith(`..${sep}`) || isAbsolute(rel)) throw new Error(`refusing directory outside ${buildRoot}: ${directory}`);
  let current = buildRoot;
  for (const part of rel === "" ? [] : rel.split(sep)) {
    current = join(current, part);
    const stat = lstatOrNull(current);
    if (stat === null) return false;
    if (stat.isSymbolicLink()) throw new Error(`refusing symlinked payload path component ${relative(buildRoot, current)}`);
    if (!stat.isDirectory()) throw new Error(`refusing ${relative(buildRoot, current)}: not a directory`);
  }
  return true;
}

/** Remove temporary payload files below a directory, never descending through a symlinked directory. */
function sweepTemps(directory) {
  for (const entry of readdirSync(directory, { withFileTypes: true })) {
    const path = join(directory, entry.name);
    if (entry.isSymbolicLink()) {
      // Unlink a temporary link itself; never follow it.
      if (entry.name.includes(".tkr-temp-")) rmSync(path, { force: true });
      continue;
    }
    if (entry.isDirectory()) {
      sweepTemps(path);
      continue;
    }
    if (entry.isFile() && entry.name.includes(".tkr-temp-")) rmSync(path, { force: true });
  }
}

/**
 * The destination must be a plain directory tree and the target a plain file or absent. A symlink anywhere in it is
 * refused rather than followed, so a build cannot write outside its own output (the title author's `destinationFile` rule).
 */
function assertPlainDestination(buildRoot, target) {
  const rootStat = lstatOrNull(buildRoot);
  if (rootStat === null) mkdirSync(buildRoot, { recursive: true });
  else if (rootStat.isSymbolicLink()) throw new Error(`refusing symlinked build root ${buildRoot}`);
  else if (!rootStat.isDirectory()) throw new Error(`refusing ${buildRoot}: the build root is not a directory`);
  const parts = relative(buildRoot, target).split(sep);
  if (parts.length === 0 || parts[0] === "..") throw new Error(`refusing payload target outside ${buildRoot}: ${target}`);
  let current = buildRoot;
  for (let index = 0; index < parts.length; index += 1) {
    current = join(current, parts[index]);
    const stat = lstatOrNull(current);
    if (stat === null) continue;
    if (stat.isSymbolicLink()) throw new Error(`refusing symlinked payload path component ${relative(buildRoot, current)}`);
    if (index === parts.length - 1) {
      if (!stat.isFile()) throw new Error(`refusing ${relative(buildRoot, current)}: the payload destination is not a file`);
    } else if (!stat.isDirectory()) {
      throw new Error(`refusing ${relative(buildRoot, current)}: the payload destination is not a directory`);
    }
  }
}

/**
 * Copy every deferred file to `destination/<asset>`, checking size and SHA-256 first. A missing, short or changed source
 * stops the build rather than shipping a payload that would fail installation later. `buildRoot` is required: it is the
 * directory whose whole tree must be plain (for example `editor-web/dist` while `destination` is its `content` folder), so a
 * caller cannot silently check only the nested payload folder. Returns the copied asset names.
 *
 * The copy goes to a fresh temporary name in the target's folder and is renamed into place, so an existing hard link at the
 * target is replaced rather than written through. Parent components are checked before and after creating folders; a link
 * planted between the check and the rename by a concurrent local writer is outside this build-time guard, as with the
 * generator's own output checks.
 */
export function copyPayloads(root, destination, buildRoot, options = {}) {
  if (typeof buildRoot !== "string" || buildRoot === "") throw new Error("copyPayloads needs the build root whose tree it may write into");
  // Guard, sweep and copy must all name the same places. A literal path with "." or ".." can resolve elsewhere through a
  // symlink before the guard, so require both arguments already normalized by the caller.
  if (resolve(buildRoot) !== buildRoot) throw new Error(`copyPayloads needs a normalized build root: ${buildRoot}`);
  if (resolve(destination) !== destination) throw new Error(`copyPayloads needs a normalized destination: ${destination}`);
  const index = readPayloadIndex(root);
  const copied = [];
  let tempCounter = 0;
  // Validate the build root before anything is deleted. Clearing removes a target the index no longer names; otherwise only
  // temporary files below a plain tree are swept, and the walk never descends through a symlinked directory.
  if (assertPlainDirectory(buildRoot, destination)) {
    if (options.clear === true) rmSync(destination, { recursive: true, force: true });
    else sweepTemps(destination);
  }
  for (const entry of index.files) {
    const source = payloadSourcePath(root, entry);
    const stat = statSync(source);
    if (!stat.isFile() || stat.size !== entry.bytes) throw new Error(`${entry.pack}/${entry.path} is not the ${entry.bytes}-byte file the payload index records`);
    if (sha256(readFileSync(source)) !== entry.sha256) throw new Error(`${entry.pack}/${entry.path} does not match the SHA-256 the payload index records`);
    const target = join(destination, ...entry.asset.split("/"));
    assertPlainDestination(buildRoot, target);
    mkdirSync(dirname(target), { recursive: true });
    // Re-check after creating folders, in case an existing link appeared in the tree.
    assertPlainDestination(buildRoot, target);
    // A killed build can leave a temp beside this target; single-writer build dirs make its prefix safe to clear.
    const folder = dirname(target);
    const prefix = `${basename(target)}.tkr-temp-`;
    for (const name of readdirSync(folder)) if (name.startsWith(prefix)) rmSync(join(folder, name), { force: true });
    // Copy beside the target and rename into place: an existing hard link is replaced, not written through.
    const temp = `${target}.tkr-temp-${process.pid}-${tempCounter++}`;
    copyFileSync(source, temp, constants.COPYFILE_EXCL);
    try {
      // Read the copy back: a source that changed between the hash and the copy must not ship.
      const written = readFileSync(temp);
      if (written.byteLength !== entry.bytes || sha256(written) !== entry.sha256) {
        throw new Error(`${entry.pack}/${entry.path} changed while it was copied; remove it and run the build again`);
      }
      renameSync(temp, target);
    } catch (error) {
      rmSync(temp, { force: true });
      throw error;
    }
    copied.push(entry.asset);
  }
  return copied;
}
