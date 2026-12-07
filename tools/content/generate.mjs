// Embed the released content packs in the editor build (docs/design/basic-demo/release-manifest.md).
//
//   node tools/content/generate.mjs [--check]
//
// Reads every `content/<group>/<pack>/pack.json`, verifies each file against the size and SHA-256 the manifest records,
// and writes `content/catalog.json` plus `packages/editor-model/src/bundled-content.generated.ts`, the one module every
// editor host copies content from. `--check` fails when either differs from what the committed packs would produce.
// Manifests are checked with the editor model's own validator, loaded from its source through the private
// `@tk-reawakened/editor-model/content-validator` entry (it needs the core and native-data builds only).

import { createHash } from "node:crypto";
import { accessSync, closeSync, constants, existsSync, fchmodSync, fstatSync, lstatSync, openSync, readFileSync, readdirSync, renameSync, rmSync, statSync, unlinkSync, writeFileSync } from "node:fs";
import { basename, dirname, join, relative, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";
// The validator is the model's own source, so it can never be an older build than the browser bundle that ships it (the
// browser bundles the model from source), and it needs no `tsc -b` of the editor model. Its import closure holds no
// generated content: the generator must be able to replace a generated bundle that the current validator rejects, so the
// bundle is never loaded here (tools/content/test/content-validator.test.mjs). Only the core and native-data builds are
// read, as before; `pnpm build` orders `tsc -b` first and the standalone builds already need that output.
let validator;
try {
  validator = await import("@tk-reawakened/editor-model/content-validator");
} catch (error) {
  if (error?.code !== "ERR_MODULE_NOT_FOUND") throw error;
  throw new Error(`content:generate needs the core build; run \`tsc -b\` (\`pnpm build\` does) first.\n${error.message}`);
}
const { animationClosureProblems, authoringClosureProblems, parsePackManifest, planContentInstall } = validator;

const checkOnly = process.argv.includes("--check");
const rootFlag = process.argv.indexOf("--root");
const rootValue = rootFlag === -1 ? undefined : process.argv[rootFlag + 1];
if (rootFlag !== -1 && (rootValue === undefined || rootValue.trim() === "" || rootValue.startsWith("--"))) {
  console.error("content:generate: --root requires a directory path");
  process.exit(2);
}
const root = rootValue === undefined
  ? resolve(dirname(fileURLToPath(import.meta.url)), "..", "..")
  : resolve(rootValue);
const contentRoot = join(root, "content");
const catalogPath = join(contentRoot, "catalog.json");
const modulePath = join(root, "packages", "editor-model", "src", "bundled-content.generated.ts");
/** A small machine-readable index of the deferred payload files, for host build scripts that copy them. */
const payloadIndexPath = join(contentRoot, "payload-index.json");

/** The label of the whole released set; raised when the released set changes. */
export const RELEASE = "basic-demo-0.2.0";

/**
 * A pack file at or above this size ships as a host asset instead of startup JavaScript. The crossing must stay
 * deliberate: a big file costs every editor host at startup, so only content that a host loads on demand belongs there.
 * Nothing in the released set is near it except the title screen's 44 MB MP4.
 */
export const DEFERRED_BYTES = 2 * 1024 * 1024;

const sha256 = (bytes) => createHash("sha256").update(bytes).digest("hex");

/** Refuse a file whose ancestors under `root` include a symlink, so embedding cannot follow one outside the pack. */
function safeFile(root, path) {
  if (lstatSync(root).isSymbolicLink()) throw new Error(`refusing symlinked pack root ${root}`);
  let current = root;
  for (const part of path.split(sep)) {
    current = join(current, part);
    if (lstatSync(current).isSymbolicLink()) throw new Error(`refusing symlinked pack path component ${relative(root, current)}`);
  }
  return current;
}

function packDirectories() {
  const found = [];
  for (const group of readdirSync(contentRoot, { withFileTypes: true })) {
    if (!group.isDirectory()) continue;
    for (const pack of readdirSync(join(contentRoot, group.name), { withFileTypes: true })) {
      if (pack.isDirectory() && existsSync(join(contentRoot, group.name, pack.name, "pack.json"))) found.push(join(contentRoot, group.name, pack.name));
    }
  }
  return found.sort();
}

/** Every pack, checked: `{ manifestText, manifest, files: Map<path, bytes> }`. Throws on the first inconsistency. */
export function loadPacks() {
  return packDirectories().map((directory) => {
    const label = relative(root, directory);
    const manifestText = readFileSync(safeFile(directory, "pack.json"), "utf8");
    const parsed = parsePackManifest(manifestText);
    if (!parsed.ok) throw new Error(`${label}/pack.json: ${parsed.problems.join(" ")}`);
    const files = new Map();
    for (const file of parsed.manifest.files) {
      const bytes = new Uint8Array(readFileSync(safeFile(directory, join("files", ...file.path.split("/")))));
      if (bytes.byteLength !== file.bytes) throw new Error(`${label}: ${file.path} is ${bytes.byteLength} bytes, the manifest records ${file.bytes}`);
      if (sha256(bytes) !== file.sha256) throw new Error(`${label}: ${file.path} does not match its recorded SHA-256`);
      files.set(file.path, bytes);
    }
    const onDisk = readdirSync(join(directory, "files"), { recursive: true, withFileTypes: true }).filter((entry) => entry.isFile()).map((entry) => relative(join(directory, "files"), join(entry.parentPath, entry.name)).split("\\").join("/")).sort();
    const listed = new Set(files.keys());
    const extra = onDisk.filter((entry) => !listed.has(entry));
    if (extra.length > 0) throw new Error(`${label}: files not listed in pack.json: ${extra.join(", ")}`);
    return { manifestText, manifest: parsed.manifest, files };
  });
}

/** Check every theme selection against the complete set of loaded packs before anything is written. */
export function validateSelections(packs) {
  const catalog = { release: RELEASE, packs: packs.map((pack) => ({ manifest: pack.manifest, read: (path) => pack.files.get(path) })) };
  for (const pack of packs) {
    const planned = planContentInstall(catalog, [pack.manifest.id]);
    const label = pack.manifest.kind === "theme" ? `theme ${pack.manifest.id} selection is invalid` : `pack ${pack.manifest.id} install is invalid`;
    if (!planned.ok) throw new Error(`${label}: ${planned.problems.join(" ")}`);
    const plannedByPath = new Map(planned.plan.files.map((file) => [file.path, file]));
    const closure = animationClosureProblems(planned.plan.files.map((file) => file.path), (path) => plannedByPath.get(path)?.read());
    if (closure.length > 0) throw new Error(`${label.replace(" selection", "").replace(" install", "")} animation closure is invalid: ${closure.join(" ")}`);
    const authoring = authoringClosureProblems(planned.plan.files.map((file) => file.path), (path) => plannedByPath.get(path)?.read());
    if (authoring.length > 0) throw new Error(`${label.replace(" selection", "").replace(" install", "")} authoring closure is invalid: ${authoring.join(" ")}`);
  }
}

export function generate() {
  const packs = loadPacks();
  const ids = new Set();
  for (const pack of packs) {
    if (ids.has(pack.manifest.id)) throw new Error(`pack id ${pack.manifest.id} is used by two packs`);
    ids.add(pack.manifest.id);
  }
  packs.sort((a, b) => (a.manifest.id < b.manifest.id ? -1 : 1));
  validateSelections(packs);
  const catalog = { schema: "tkr.content-catalog", schemaVersion: 1, release: RELEASE, packs: packs.map((pack) => ({ id: pack.manifest.id, version: pack.manifest.version, manifestSha256: sha256(Buffer.from(pack.manifestText)) })) };
  const deferredEntries = [];
  const entries = packs.map((pack) => {
    const files = {};
    const deferred = {};
    for (const [path, bytes] of pack.files) {
      if (bytes.byteLength >= DEFERRED_BYTES) {
        const entry = { bytes: bytes.byteLength, sha256: sha256(Buffer.from(bytes)) };
        deferred[path] = entry;
        deferredEntries.push({ pack: pack.manifest.id, path, asset: `${pack.manifest.id}/${path}`, ...entry });
      } else {
        files[path] = Buffer.from(bytes).toString("base64");
      }
    }
    const embedded = `files: ${JSON.stringify(files)}`;
    return Object.keys(deferred).length === 0
      ? `  { manifest: ${JSON.stringify(pack.manifestText)}, ${embedded} },`
      : `  { manifest: ${JSON.stringify(pack.manifestText)}, ${embedded}, deferred: ${JSON.stringify(deferred)} },`;
  });
  const module = [
    "// GENERATED by tools/content/generate.mjs from the packs under content/. Do not edit; run `node tools/content/generate.mjs`.",
    "",
    "/** One embedded pack: its `pack.json` text, small files as base64, and large files as a deferred index by path. */",
    "export interface BundledPack {",
    "  readonly manifest: string;",
    "  readonly files: Readonly<Record<string, string>>;",
    "  /** Large files that ship as host assets instead of startup JavaScript: path → recorded size and SHA-256. */",
    "  readonly deferred?: Readonly<Record<string, { readonly bytes: number; readonly sha256: string }>>;",
    "}",
    "",
    "/** One deferred file a host must ship and read on demand, at `<asset>` under its content payload root. */",
    "export interface BundledDeferred {",
    "  readonly pack: string;",
    "  readonly path: string;",
    "  readonly asset: string;",
    "  readonly bytes: number;",
    "  readonly sha256: string;",
    "}",
    "",
    `export const BUNDLED_RELEASE = ${JSON.stringify(RELEASE)};`,
    "",
    "export const BUNDLED_PACKS: readonly BundledPack[] = [",
    ...entries,
    "];",
    "",
    "/** Every file left out of the startup bundle; a host copies `content/<pack>/files/<path>` to its payload root as `asset`. */",
    "export const BUNDLED_DEFERRED: readonly BundledDeferred[] = [",
    ...deferredEntries.map((entry) => `  ${JSON.stringify(entry)},`),
    "];",
    "",
  ].join("\n");
  const payloadIndex = {
    schema: "tkr.content-payload-index",
    schemaVersion: 1,
    release: RELEASE,
    files: [...deferredEntries].sort((a, b) => (a.asset < b.asset ? -1 : a.asset > b.asset ? 1 : 0)),
  };
  return { catalogText: `${JSON.stringify(catalog, null, 2)}\n`, moduleText: module, payloadIndexText: `${JSON.stringify(payloadIndex, null, 2)}\n` };
}

/**
 * Refuse an output whose path under `root` crosses a symlink, whose existing ancestor is not a directory, or whose
 * destination exists and is not a regular file. Writing also needs the destination directory to exist and be writable,
 * so a bad destination is found before any output is replaced. Checking only reads, so a missing output is not an error
 * there (it is reported as out of date). `root` itself is the trust anchor and may be reached through a link.
 */
export function assertOutputSafe(root, file, { write }) {
  const label = relative(root, file);
  const parts = label.split(sep);
  if (label === "" || parts[0] === ".." || resolve(root, label) !== file) throw new Error(`refusing output outside ${root}: ${file}`);
  let current = root;
  for (let index = 0; index < parts.length; index += 1) {
    current = join(current, parts[index]);
    const here = relative(root, current);
    let stat;
    try {
      stat = lstatSync(current);
    } catch (error) {
      if (error?.code !== "ENOENT") throw error;
      if (index === parts.length - 1) break;
      if (write) throw new Error(`refusing output ${label}: ${here} does not exist`);
      return;
    }
    if (stat.isSymbolicLink()) throw new Error(`refusing symlinked output path component ${here}`);
    if (index === parts.length - 1) {
      if (!stat.isFile()) throw new Error(`refusing output ${label}: the destination is not a regular file`);
    } else if (!stat.isDirectory()) {
      throw new Error(`refusing output ${label}: ${here} is not a directory`);
    }
  }
  if (write) {
    try {
      accessSync(dirname(file), constants.W_OK | constants.X_OK);
    } catch {
      throw new Error(`refusing output ${label}: its directory is not writable`);
    }
  }
}

/**
 * Refuse to use a destination or staged file another writer changed after it was recorded. The lock serializes
 * generator invocations, and identity checks catch ordinary concurrent writers. They are best-effort, not an atomic
 * guarantee: a path-based check cannot stop a process able to rename a directory between the check and the system
 * call that follows it. Only temporary-file creation, same-directory renames and the generator lock are atomic.
 */
function sameFile(path, identity, expectedHash) {
  if (identity === null) return false;
  try {
    const current = lstatSync(path, { bigint: true });
    return !current.isSymbolicLink()
      && current.isFile()
      && current.ino === identity.ino
      && current.dev === identity.dev
      && Number(current.mode & 0o7777n) === identity.mode
      && sha256(readFileSync(path)) === expectedHash;
  } catch (error) {
    if (error?.code === "ENOENT") return false;
    throw error;
  }
}

function outputIdentity(path) {
  try {
    const stat = lstatSync(path, { bigint: true });
    if (stat.isSymbolicLink() || !stat.isFile()) throw new Error(`refusing output changed during generation: ${path}`);
    return { dev: stat.dev, ino: stat.ino, mode: Number(stat.mode & 0o7777n) };
  } catch (error) {
    if (error?.code === "ENOENT") return null;
    throw error;
  }
}

/** The identity of an open descriptor; a descriptor cannot name a link or a directory entry that was swapped. */
function fdIdentity(descriptor, ops) {
  const stat = ops.fstatSync(descriptor, { bigint: true });
  if (!stat.isFile()) throw new Error(`refusing staged output changed: descriptor ${descriptor}`);
  return { dev: stat.dev, ino: stat.ino, mode: Number(stat.mode & 0o7777n) };
}

/** The SHA-256 of a file's current bytes. */
function digestOf(path) {
  return sha256(readFileSync(path));
}

/** Acquire an exclusive lock; if initialization fails, remove only the lock file created by this attempt. */
export function acquireOutputLock(path = `${catalogPath}.generate.lock`, ops = { openSync, writeFileSync, closeSync, fstatSync, lstatSync, unlinkSync, readFileSync }) {
  let descriptor;
  let identity;
  try {
    descriptor = ops.openSync(path, constants.O_CREAT | constants.O_EXCL | constants.O_WRONLY, 0o600);
    const stat = ops.fstatSync(descriptor, { bigint: true });
    identity = { dev: stat.dev, ino: stat.ino };
    ops.writeFileSync(descriptor, String(process.pid));
    ops.closeSync(descriptor);
    descriptor = undefined;
  } catch (error) {
    if (descriptor !== undefined) {
      try { ops.closeSync(descriptor); } catch { /* preserve initialization failure */ }
      try {
        const current = ops.lstatSync(path, { bigint: true });
        if (identity && current.dev === identity.dev && current.ino === identity.ino) ops.unlinkSync(path);
      } catch { /* initialization failure is primary; do not remove an unidentified path */ }
    }
    if (error?.code === "EEXIST") throw new Error(`content:generate is already running or left a lock at ${path}`);
    throw error;
  }
  return () => {
    try {
      const current = ops.lstatSync(path, { bigint: true });
      if (current.dev === identity.dev && current.ino === identity.ino && ops.readFileSync(path, "utf8") === String(process.pid)) ops.unlinkSync(path);
    } catch (error) {
      if (error?.code !== "ENOENT") throw error;
    }
  };
}

/**
 * Replace every output file, or none of them. Every destination, staged file and backup is recorded with its device,
 * inode, mode and byte digest, and each is rechecked at the point it is published or restored. Every output's directory
 * chain is revalidated before staging, replacement, rollback and cleanup, so a directory swapped for a link is refused
 * rather than written through. The temporary names are created exclusively, so a planted file or link at one of them is
 * an error and never written through.
 *
 * These checks are best-effort against a concurrent writer, not an atomic guarantee: a process able to rename a
 * directory between a check and the following system call can still race the path walk. Atomicity comes from exclusive
 * temporary-file creation, the same-directory rename, and the lock that serializes generator invocations.
 * `ops` replaces the file operations (it is merged over the defaults) and may provide `afterStage(path)` to observe a
 * file once it is staged; a test can fail or swap one step.
 */
export function writeOutputs(root, outputs, ops = {}) {
  const fs = { openSync, fstatSync, fchmodSync, closeSync, readFileSync, writeFileSync, renameSync, rmSync, ...ops };
  for (const { file } of outputs) assertOutputSafe(root, file, { write: true });
  /** Staged files this run created, by path. Only a path that still names the recorded inode may be deleted. */
  const owned = new Map();
  /**
   * Remove only files this run staged, and only while the path still names the inode it created. A path another writer
   * replaced, a link, or an unsafe directory chain is left in place and reported. `keep` holds files deliberately
   * retained for recovery; returns the paths it did not remove.
   */
  const cleanup = (keep = new Set(), { strict = false } = {}) => {
    const retained = [];
    for (const [path, identity] of owned) {
      if (keep.has(path)) continue;
      let stat;
      try {
        stat = lstatSync(path, { bigint: true });
      } catch (error) {
        if (error?.code === "ENOENT") continue;
        retained.push(path);
        continue;
      }
      if (stat.isSymbolicLink() || !stat.isFile() || stat.dev !== identity.dev || stat.ino !== identity.ino) {
        retained.push(path);
        continue;
      }
      try {
        assertOutputSafe(root, path, { write: true });
        fs.rmSync(path, { force: true });
      } catch {
        retained.push(path);
      }
    }
    if (strict && retained.length > 0) {
      throw new Error(`could not safely remove staged files: ${retained.map((path) => relative(root, path)).join(", ")}`);
    }
    return retained;
  };
  /**
   * Create a staged file exclusively and record the descriptor's identity before any content is written, so ownership
   * never depends on the path after creation. A write failure can then remove its own partial file, and a path swapped
   * afterwards is never mistaken for this run's file. Returns the final identity after the mode is applied.
   */
  const stageFile = (path, mode, write) => {
    let descriptor = fs.openSync(path, constants.O_CREAT | constants.O_EXCL | constants.O_WRONLY, 0o600);
    try {
      owned.set(path, fdIdentity(descriptor, fs));
      write(descriptor);
      fs.fchmodSync(descriptor, mode);
      const identity = fdIdentity(descriptor, fs);
      fs.closeSync(descriptor);
      descriptor = null;
      ops.afterStage?.(path);
      return identity;
    } finally {
      if (descriptor !== null) {
        try { fs.closeSync(descriptor); } catch { /* keep the original failure */ }
      }
    }
  };
  const plan = outputs.map(({ file, text }) => {
    let bytes = null;
    try {
      bytes = readFileSync(file);
    } catch (error) {
      if (error?.code !== "ENOENT") throw error;
    }
    const previous = bytes === null ? null : outputIdentity(file);
    // A destination that vanished between the read and the stat is treated as absent; anything that reappears is refused.
    if (previous === null) bytes = null;
    const mode = previous === null ? 0o666 & ~process.umask() : previous.mode;
    return {
      file, text, expectedHash: sha256(Buffer.from(text)), previous, previousHash: bytes === null ? null : sha256(bytes),
      fresh: join(dirname(file), `.${basename(file)}.new.${process.pid}`),
      backup: join(dirname(file), `.${basename(file)}.old.${process.pid}`),
      mode, existed: previous !== null, identity: null, backupIdentity: null,
    };
  });
  try {
    for (const entry of plan) {
      assertOutputSafe(root, entry.fresh, { write: true });
      entry.identity = stageFile(entry.fresh, entry.mode, (descriptor) => fs.writeFileSync(descriptor, entry.text));
      if (entry.existed) {
        assertOutputSafe(root, entry.backup, { write: true });
        entry.backupIdentity = stageFile(entry.backup, entry.mode, (descriptor) => {
          // The digest recorded with the plan, not the copy's own bytes: an edit made before the copy is not accepted.
          const bytes = fs.readFileSync(entry.file);
          if (sha256(bytes) !== entry.previousHash) {
            throw new Error(`refusing output changed before its backup: ${relative(root, entry.file)}`);
          }
          fs.writeFileSync(descriptor, bytes);
        });
      }
    }
  } catch (error) {
    const retained = cleanup();
    if (retained.length > 0) {
      throw new Error(`${error.message}; left files at ${retained.map((path) => relative(root, path)).join(", ")}`, { cause: error });
    }
    throw error;
  }
  const replaced = [];
  const keep = new Set();
  const restoreFailures = [];
  try {
    for (const entry of plan) {
      assertOutputSafe(root, entry.file, { write: true });
      assertOutputSafe(root, entry.fresh, { write: true });
      const current = outputIdentity(entry.file);
      if (entry.existed) {
        if (current === null || current.dev !== entry.previous.dev || current.ino !== entry.previous.ino
          || current.mode !== entry.previous.mode || digestOf(entry.file) !== entry.previousHash) {
          throw new Error(`refusing output changed during generation: ${relative(root, entry.file)}`);
        }
        assertOutputSafe(root, entry.backup, { write: true });
        if (!sameFile(entry.backup, entry.backupIdentity, entry.previousHash)) {
          throw new Error(`refusing output changed during generation: ${relative(root, entry.file)} (its backup changed)`);
        }
      } else if (current !== null) {
        throw new Error(`refusing output changed during generation: ${relative(root, entry.file)}`);
      }
      if (!sameFile(entry.fresh, entry.identity, entry.expectedHash)) {
        throw new Error(`refusing staged output changed during generation: ${relative(root, entry.fresh)}`);
      }
      fs.renameSync(entry.fresh, entry.file);
      owned.delete(entry.fresh);
      replaced.push(entry);
    }
  } catch (error) {
    for (const entry of replaced.reverse()) {
      try {
        assertOutputSafe(root, entry.file, { write: true });
        if (!sameFile(entry.file, entry.identity, entry.expectedHash)) {
          throw new Error(`destination changed during generation; left ${relative(root, entry.file)} untouched${entry.existed ? ` and preserving the prior bytes at ${relative(root, entry.backup)}` : ""}`);
        }
        if (entry.existed) {
          assertOutputSafe(root, entry.backup, { write: true });
          if (!sameFile(entry.backup, entry.backupIdentity, entry.previousHash)) {
            throw new Error(`backup changed during generation; left ${relative(root, entry.file)} untouched and kept the changed backup at ${relative(root, entry.backup)}`);
          }
          fs.renameSync(entry.backup, entry.file);
          owned.delete(entry.backup);
        } else {
          fs.rmSync(entry.file, { force: true });
        }
      } catch (restore) {
        restoreFailures.push(restore);
        if (entry.existed) keep.add(entry.backup);
      }
    }
    const retained = cleanup(keep);
    const suffix = retained.length > 0 ? `; left files at ${retained.map((path) => relative(root, path)).join(", ")}` : "";
    if (restoreFailures.length > 0) {
      throw new Error(`${error.message}; also could not restore every output (${restoreFailures.map((failure) => failure.message).join("; ")})${suffix}`, { cause: error });
    }
    if (retained.length > 0) throw new Error(`${error.message}${suffix}`, { cause: error });
    throw error;
  }
  cleanup(new Set(), { strict: true });
}

function main(argv) {
  const checking = argv.includes("--check");
  // Refuse unsafe output paths before generate() traverses contentRoot (which may itself be linked).
  assertOutputSafe(root, catalogPath, { write: !checking });
  assertOutputSafe(root, modulePath, { write: !checking });
  assertOutputSafe(root, payloadIndexPath, { write: !checking });
  const releaseLock = checking ? null : acquireOutputLock();
  try {
    if (!checking) {
      assertOutputSafe(root, catalogPath, { write: true });
      assertOutputSafe(root, modulePath, { write: true });
      assertOutputSafe(root, payloadIndexPath, { write: true });
    }
    const { catalogText, moduleText, payloadIndexText } = generate();
    if (checking) {
      const problems = [];
      if (!existsSync(catalogPath) || readFileSync(catalogPath, "utf8") !== catalogText) problems.push(relative(root, catalogPath));
      if (!existsSync(modulePath) || readFileSync(modulePath, "utf8") !== moduleText) problems.push(relative(root, modulePath));
      if (!existsSync(payloadIndexPath) || readFileSync(payloadIndexPath, "utf8") !== payloadIndexText) problems.push(relative(root, payloadIndexPath));
      if (problems.length > 0) {
        console.error(`content:generate is out of date (run node tools/content/generate.mjs): ${problems.join(", ")}`);
        return 1;
      }
      console.log("content:generate ok");
      return 0;
    }
    writeOutputs(root, [{ file: catalogPath, text: catalogText }, { file: modulePath, text: moduleText }, { file: payloadIndexPath, text: payloadIndexText }]);
    console.log(`content:generate wrote ${relative(root, catalogPath)}, ${relative(root, payloadIndexPath)} and ${relative(root, modulePath)}`);
    return 0;
  } finally {
    releaseLock?.();
  }
}

if (process.argv[1] !== undefined && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) process.exitCode = main(process.argv.slice(2));
