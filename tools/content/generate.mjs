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
import { accessSync, chmodSync, closeSync, constants, copyFileSync, existsSync, fstatSync, lstatSync, openSync, readFileSync, readdirSync, renameSync, rmSync, statSync, unlinkSync, writeFileSync } from "node:fs";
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

/** The label of the whole released set; raised when the released set changes. */
export const RELEASE = "basic-demo-0.1.0";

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
  const entries = packs.map((pack) => {
    const files = Object.fromEntries([...pack.files].map(([path, bytes]) => [path, Buffer.from(bytes).toString("base64")]));
    return `  { manifest: ${JSON.stringify(pack.manifestText)}, files: ${JSON.stringify(files)} },`;
  });
  const module = [
    "// GENERATED by tools/content/generate.mjs from the packs under content/. Do not edit; run `node tools/content/generate.mjs`.",
    "",
    "/** One embedded pack: its `pack.json` text and each file's bytes as base64, by project-relative path. */",
    "export interface BundledPack {",
    "  readonly manifest: string;",
    "  readonly files: Readonly<Record<string, string>>;",
    "}",
    "",
    `export const BUNDLED_RELEASE = ${JSON.stringify(RELEASE)};`,
    "",
    "export const BUNDLED_PACKS: readonly BundledPack[] = [",
    ...entries,
    "];",
    "",
  ].join("\n");
  return { catalogText: `${JSON.stringify(catalog, null, 2)}\n`, moduleText: module };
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
 * Replace every output file, or none of them. Each destination is checked first; every new file is written beside its
 * destination and every existing destination is copied aside before anything is replaced, so a failure while staging
 * leaves every destination as it was, and a failure while replacing puts the earlier ones back. The temporary names are
 * created exclusively, so a planted file or link at one of them is an error and never written through.
 * `ops` replaces the file operations so a test can fail one step.
 */
/**
 * Refuse to replace or roll back a destination another writer changed after staging. The lock serializes generator
 * invocations; identity checks also protect files changed by other processes while this generator is running.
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

function stagedIdentity(path) {
  const stat = lstatSync(path, { bigint: true });
  if (stat.isSymbolicLink() || !stat.isFile()) throw new Error(`refusing staged output changed: ${path}`);
  return { dev: stat.dev, ino: stat.ino, mode: Number(stat.mode & 0o7777n) };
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


export function writeOutputs(root, outputs, ops = { writeFileSync, copyFileSync, renameSync, rmSync, chmodSync }) {
  for (const { file } of outputs) assertOutputSafe(root, file, { write: true });
  const staged = [];
  const cleanup = () => { for (const path of staged) ops.rmSync(path, { force: true }); };
  const stage = (path, create) => {
    try {
      create();
    } catch (error) {
      if (error?.code !== "EEXIST") staged.push(path);
      throw error;
    }
    staged.push(path);
  };
  const plan = outputs.map(({ file, text }) => {
    const previous = outputIdentity(file);
    const mode = previous === null ? 0o666 & ~process.umask() : previous.mode;
    return {
      file, text, expectedHash: sha256(Buffer.from(text)), fresh: join(dirname(file), `.${basename(file)}.new.${process.pid}`),
      backup: join(dirname(file), `.${basename(file)}.old.${process.pid}`),
      previous, mode, existed: previous !== null, identity: null, backupIdentity: null, backupHash: null,
    };
  });
  try {
    for (const entry of plan) {
      stage(entry.fresh, () => ops.writeFileSync(entry.fresh, entry.text, { flag: "wx", mode: 0o600 }));
      ops.chmodSync(entry.fresh, entry.mode);
      entry.identity = stagedIdentity(entry.fresh);
      if (entry.existed) {
        stage(entry.backup, () => ops.copyFileSync(entry.file, entry.backup, constants.COPYFILE_EXCL));
        ops.chmodSync(entry.backup, entry.mode);
        entry.backupIdentity = stagedIdentity(entry.backup);
        entry.backupHash = sha256(readFileSync(entry.backup));
      }
    }
  } catch (error) {
    cleanup();
    throw error;
  }
  const replaced = [];
  try {
    for (const entry of plan) {
      const current = outputIdentity(entry.file);
      if (entry.existed) {
        const backup = outputIdentity(entry.backup);
        if (current === null || current.dev !== entry.previous.dev || current.ino !== entry.previous.ino
          || current.mode !== entry.previous.mode
          || backup === null || backup.dev !== entry.backupIdentity.dev || backup.ino !== entry.backupIdentity.ino
          || backup.mode !== entry.backupIdentity.mode
          || sha256(readFileSync(entry.file)) !== entry.backupHash
          || sha256(readFileSync(entry.backup)) !== entry.backupHash) {
          throw new Error(`refusing output changed during generation: ${relative(root, entry.file)}`);
        }
      } else if (current !== null) {
        throw new Error(`refusing output changed during generation: ${relative(root, entry.file)}`);
      }
      ops.renameSync(entry.fresh, entry.file);
      replaced.push(entry);
    }
  } catch (error) {
    for (const entry of replaced.reverse()) {
      try {
        if (!sameFile(entry.file, entry.identity, entry.expectedHash)) {
          throw new Error(`destination changed; leaving it untouched and preserving the prior bytes at ${entry.backup}`);
        }
        if (entry.existed) ops.renameSync(entry.backup, entry.file);
        else ops.rmSync(entry.file, { force: true });
      } catch (restore) {
        throw new Error(`${error.message}; also could not restore ${relative(root, entry.file)} (${restore.message}); its previous bytes are in ${entry.backup}`, { cause: error });
      }
    }
    cleanup();
    throw error;
  }
  cleanup();
}

function main(argv) {
  const checking = argv.includes("--check");
  // Refuse unsafe output paths before generate() traverses contentRoot (which may itself be linked).
  assertOutputSafe(root, catalogPath, { write: !checking });
  assertOutputSafe(root, modulePath, { write: !checking });
  const releaseLock = checking ? null : acquireOutputLock();
  try {
    if (!checking) {
      assertOutputSafe(root, catalogPath, { write: true });
      assertOutputSafe(root, modulePath, { write: true });
    }
    const { catalogText, moduleText } = generate();
    if (checking) {
      const problems = [];
      if (!existsSync(catalogPath) || readFileSync(catalogPath, "utf8") !== catalogText) problems.push(relative(root, catalogPath));
      if (!existsSync(modulePath) || readFileSync(modulePath, "utf8") !== moduleText) problems.push(relative(root, modulePath));
      if (problems.length > 0) {
        console.error(`content:generate is out of date (run node tools/content/generate.mjs): ${problems.join(", ")}`);
        return 1;
      }
      console.log("content:generate ok");
      return 0;
    }
    writeOutputs(root, [{ file: catalogPath, text: catalogText }, { file: modulePath, text: moduleText }]);
    console.log(`content:generate wrote ${relative(root, catalogPath)} and ${relative(root, modulePath)}`);
    return 0;
  } finally {
    releaseLock?.();
  }
}

if (process.argv[1] !== undefined && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) process.exitCode = main(process.argv.slice(2));
