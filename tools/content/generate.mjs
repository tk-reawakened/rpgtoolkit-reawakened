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
import { existsSync, lstatSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { dirname, join, relative, resolve, sep } from "node:path";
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

function main(argv) {
  const { catalogText, moduleText } = generate();
  if (argv.includes("--check")) {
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
  writeFileSync(catalogPath, catalogText);
  writeFileSync(modulePath, moduleText);
  console.log(`content:generate wrote ${relative(root, catalogPath)} and ${relative(root, modulePath)}`);
  return 0;
}

if (process.argv[1] !== undefined && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) process.exitCode = main(process.argv.slice(2));
