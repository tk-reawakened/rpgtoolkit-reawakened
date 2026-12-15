import { ASSET_FOLDERS, BinaryReader, PACKAGE_ROOT, classifyImageReference, createAssetIndex, decodeTexture, foldPath, readAnimation, readTileAnimation, readTileBitmap, resolveAsset, resolveTileReference, stripTypeFolder, tileBitmapCell, utf8Decode } from "@tk-reawakened/core";
import { readAssetPack } from "@tk-reawakened/native-data";
import { linkFor } from "./reserved-folders.ts";
import { exporterExcludesPath } from "./packaging-exclusions.ts";
import type { StarterContribution, StarterDefinition } from "./new-project.ts";
import { sha256Hex } from "./document-history.ts";

/**
 * The shared content installer (docs/design/basic-demo/release-manifest.md): a pack is a folder of ordinary project files
 * plus a `pack.json` that records each file's size, hash, purpose and provenance. This module reads and checks a manifest,
 * works out the write set of a selection of packs (dependencies first, collisions refused), verifies the bytes against the
 * recorded hashes, and turns the verified write set into a project-creation contribution. It decides nothing about where a
 * project lives or what already exists in it: that stays with project creation, so every host gets the same protections.
 */

export type PackKind = "demo" | "library" | "theme";

export interface PackLicence {
  readonly id: string;
  readonly spdx: string;
  readonly statement: string;
}

export interface PackSource {
  readonly id: string;
  readonly method: "procedural" | "manual" | "ai-assisted" | "imported";
  readonly tool: string | null;
  readonly terms: string | null;
  readonly inputs: readonly string[];
  readonly modifications: string;
  readonly licence: string;
}

export interface PackFile {
  /** Project-relative, `/` separated, starting with a reserved asset folder or `Notices`. */
  readonly path: string;
  readonly bytes: number;
  /** Lower-case hex SHA-256 of the file's bytes. */
  readonly sha256: string;
  readonly purpose: string;
  /** The id of the `sources` record that explains where the file came from. */
  readonly source: string;
}

/** The main-file fields a demo sets; a field it leaves out keeps the project default. */
export interface PackStart {
  readonly startupPrg?: string;
  readonly initBoard?: string;
  readonly initChar?: string;
  readonly menuPlugin?: string;
  readonly fightPlugin?: string;
  readonly gameOverPrg?: string;
  readonly fightingDisabled?: number;
}

export interface PackStateKey {
  readonly key: string;
  readonly type: "number" | "string";
  readonly meaning: string;
}

export interface PackManifest {
  readonly schema: "tkr.content-pack";
  readonly schemaVersion: 1;
  readonly id: string;
  readonly version: string;
  readonly kind: PackKind;
  readonly title: string;
  readonly summary: string;
  readonly dependsOn: readonly { readonly id: string; readonly version: string }[];
  readonly compatibility: { readonly tileSize: number | null; readonly actorCell: string | null; readonly view: string | null; readonly notes: string };
  readonly licences: readonly PackLicence[];
  readonly sources: readonly PackSource[];
  readonly files: readonly PackFile[];
  readonly start?: PackStart;
  readonly state?: readonly PackStateKey[];
  /** Only for `kind: "theme"`: direct dependency id → the exact subset of that dependency's files this theme installs at runtime. */
  readonly selection?: { readonly [dependencyId: string]: readonly string[] };
  /** Only for `kind: "theme"`: dependency files installed for authoring/editor use; may be exporter-stripped stamp docs. */
  readonly authoring?: { readonly [dependencyId: string]: readonly string[] };
}

/** A pack whose manifest is known and whose bytes can be read. Reading is by project-relative path. */
export interface ContentPack {
  readonly manifest: PackManifest;
  /** Embedded bytes, or `undefined` for a deferred file (see `deferred`). */
  read(path: string): Uint8Array | undefined;
  /**
   * Paths whose bytes ship as a host asset instead of startup JavaScript. A deferred file is still verified by size and
   * SHA-256 before any write; only its delivery differs.
   */
  readonly deferred?: ReadonlySet<string>;
  /** Read one deferred file on demand. `undefined` means the host payload or asset is missing. */
  readDeferred?(path: string): Promise<Uint8Array | undefined>;
}

export interface ContentCatalog {
  /** A label for the whole released set. */
  readonly release: string;
  readonly packs: readonly ContentPack[];
}

export type ManifestResult = { readonly ok: true; readonly manifest: PackManifest } | { readonly ok: false; readonly problems: readonly string[] };

const ID = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
const VERSION = /^\d+\.\d+\.\d+$/;
const SHA256 = /^[0-9a-f]{64}$/;
const NOTICE_FOLDER = "Notices";
const ROOT_FOLDERS: ReadonlySet<string> = new Set([...Object.values(ASSET_FOLDERS), NOTICE_FOLDER]);
const START_FIELDS = ["startupPrg", "initBoard", "initChar", "menuPlugin", "fightPlugin", "gameOverPrg", "fightingDisabled"] as const;
const SOURCE_METHODS = ["procedural", "manual", "ai-assisted", "imported"];
const TOP_LEVEL = ["schema", "schemaVersion", "id", "version", "kind", "title", "summary", "dependsOn", "compatibility", "licences", "sources", "files", "start", "state", "selection", "authoring"];

type Json = Record<string, unknown>;
const isObject = (value: unknown): value is Json => typeof value === "object" && value !== null && !Array.isArray(value);
const isText = (value: unknown): value is string => typeof value === "string" && value.trim() !== "";
const isNullableText = (value: unknown): value is string | null => value === null || isText(value);

function exactKeys(value: Json, allowed: readonly string[], where: string, problems: string[]): void {
  for (const key of Object.keys(value)) if (!allowed.includes(key)) problems.push(`${where}: unknown field "${key}".`);
}

/** Why `path` cannot be a pack file path, or `null` when it can. */
export function packPathProblem(path: string): string | null {
  if (path === "" || path.startsWith("/") || path.includes("\\") || path.endsWith("/")) return `"${path}" is not a project-relative path with "/" separators.`;
  const parts = path.split("/");
  if (parts.some((part) => part === "" || part === "." || part === "..")) return `"${path}" has an empty, "." or ".." part.`;
  if (parts.length < 2) return `"${path}" must be inside a reserved asset folder or ${NOTICE_FOLDER}.`;
  if (!ROOT_FOLDERS.has(parts[0]!)) return `"${path}" does not begin with a reserved asset folder in its canonical spelling or ${NOTICE_FOLDER}.`;
  return null;
}

/** The project path a launch reference resolves to, using the exporter's own type-folder stripping; null when unusable. */
function launchAssetPath(folder: "Prg" | "Boards" | "Chrs", kind: "programs" | "boards" | "characters", reference: string): string | null {
  const stripped = stripTypeFolder(kind, reference).replaceAll("\\", "/");
  if (stripped === "" || stripped.startsWith("/") || stripped.split("/").some((part) => part === "" || part === "." || part === "..")) return null;
  return `${folder}/${stripped}`;
}

/** Parse and check a `pack.json` (release-manifest.md): strict fields, linked provenance, consistent start references. */
export function parsePackManifest(text: string): ManifestResult {
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch (error) {
    return { ok: false, problems: [`pack.json is not valid JSON: ${error instanceof Error ? error.message : String(error)}`] };
  }
  if (!isObject(parsed)) return { ok: false, problems: ["pack.json must be a JSON object."] };
  const problems: string[] = [];
  exactKeys(parsed, TOP_LEVEL, "pack.json", problems);
  if (parsed["schema"] !== "tkr.content-pack") problems.push('schema must be "tkr.content-pack".');
  if (parsed["schemaVersion"] !== 1) problems.push("schemaVersion must be 1.");
  const id = parsed["id"];
  if (typeof id !== "string" || !ID.test(id) || id.length > 64) problems.push("id must be lower-case letters, digits and - (at most 64 characters).");
  if (typeof parsed["version"] !== "string" || !VERSION.test(parsed["version"])) problems.push("version must be major.minor.patch.");
  const kind = parsed["kind"];
  if (kind !== "demo" && kind !== "library" && kind !== "theme") problems.push('kind must be "demo", "library" or "theme".');
  if (!isText(parsed["title"])) problems.push("title must be text.");
  if (!isText(parsed["summary"])) problems.push("summary must be text.");

  const dependsOn = parsed["dependsOn"];
  if (!Array.isArray(dependsOn)) problems.push("dependsOn must be a list.");
  else dependsOn.forEach((entry, index) => {
    if (!isObject(entry) || typeof entry["id"] !== "string" || !ID.test(entry["id"]) || typeof entry["version"] !== "string" || !VERSION.test(entry["version"])) problems.push(`dependsOn[${index}] must be { id, version }.`);
    else exactKeys(entry, ["id", "version"], `dependsOn[${index}]`, problems);
  });

  const compatibility = parsed["compatibility"];
  if (!isObject(compatibility)) problems.push("compatibility must be an object.");
  else {
    exactKeys(compatibility, ["tileSize", "actorCell", "view", "notes"], "compatibility", problems);
    const size = compatibility["tileSize"];
    if (size !== null && !(typeof size === "number" && Number.isInteger(size) && size > 0)) problems.push("compatibility.tileSize must be a positive whole number or null.");
    if (!isNullableText(compatibility["actorCell"]) || !isNullableText(compatibility["view"])) problems.push("compatibility.actorCell and compatibility.view must be text or null.");
    if (typeof compatibility["notes"] !== "string") problems.push("compatibility.notes must be text.");
  }

  const licenceIds = new Set<string>();
  const licences = parsed["licences"];
  if (!Array.isArray(licences) || licences.length === 0) problems.push("licences must be a non-empty list.");
  else licences.forEach((entry, index) => {
    if (!isObject(entry) || typeof entry["id"] !== "string" || !ID.test(entry["id"]) || !isText(entry["spdx"]) || !isText(entry["statement"])) problems.push(`licences[${index}] must be { id, spdx, statement }.`);
    else {
      exactKeys(entry, ["id", "spdx", "statement"], `licences[${index}]`, problems);
      if (licenceIds.has(entry["id"])) problems.push(`licence id "${entry["id"]}" is repeated.`);
      licenceIds.add(entry["id"]);
    }
  });

  const sourceIds = new Set<string>();
  const sources = parsed["sources"];
  if (!Array.isArray(sources) || sources.length === 0) problems.push("sources must be a non-empty list.");
  else sources.forEach((entry, index) => {
    const where = `sources[${index}]`;
    if (!isObject(entry) || typeof entry["id"] !== "string" || !ID.test(entry["id"])) {
      problems.push(`${where} must have an id.`);
      return;
    }
    exactKeys(entry, ["id", "method", "tool", "terms", "inputs", "modifications", "licence"], where, problems);
    if (sourceIds.has(entry["id"])) problems.push(`source id "${entry["id"]}" is repeated.`);
    sourceIds.add(entry["id"]);
    if (!SOURCE_METHODS.includes(String(entry["method"]))) problems.push(`${where}.method must be one of ${SOURCE_METHODS.join(", ")}.`);
    if (!isNullableText(entry["tool"]) || !isNullableText(entry["terms"])) problems.push(`${where}.tool and ${where}.terms must be text or null.`);
    if (!Array.isArray(entry["inputs"]) || !entry["inputs"].every((input) => typeof input === "string")) problems.push(`${where}.inputs must be a list of text.`);
    if (typeof entry["modifications"] !== "string") problems.push(`${where}.modifications must be text.`);
    if (typeof entry["licence"] !== "string" || !licenceIds.has(entry["licence"])) problems.push(`${where}.licence must name a licence in licences.`);
  });

  const filePaths = new Set<string>();
  const files = parsed["files"];
  let previous = "";
  if (!Array.isArray(files) || files.length === 0) problems.push("files must be a non-empty list.");
  else files.forEach((entry, index) => {
    const where = `files[${index}]`;
    if (!isObject(entry) || typeof entry["path"] !== "string") {
      problems.push(`${where} must be { path, bytes, sha256, purpose, source }.`);
      return;
    }
    exactKeys(entry, ["path", "bytes", "sha256", "purpose", "source"], where, problems);
    const pathProblem = packPathProblem(entry["path"]);
    if (pathProblem !== null) problems.push(`${where}: ${pathProblem}`);
    const folded = foldPath(entry["path"]);
    if (filePaths.has(folded)) problems.push(`${where}: "${entry["path"]}" is listed twice (paths are compared without regard to case).`);
    filePaths.add(folded);
    if (index > 0 && entry["path"] < previous) problems.push(`${where}: files must be sorted by path.`);
    previous = entry["path"];
    if (typeof entry["bytes"] !== "number" || !Number.isInteger(entry["bytes"]) || entry["bytes"] < 0) problems.push(`${where}.bytes must be a whole number.`);
    if (typeof entry["sha256"] !== "string" || !SHA256.test(entry["sha256"])) problems.push(`${where}.sha256 must be 64 lower-case hex digits.`);
    if (!isText(entry["purpose"])) problems.push(`${where}.purpose must be text.`);
    if (typeof entry["source"] !== "string" || !sourceIds.has(entry["source"])) problems.push(`${where}.source must name a source in sources, so every file has provenance.`);
  });

  if (typeof id === "string" && ID.test(id) && !filePaths.has(foldPath(`Notices/${id}.md`))) problems.push(`files must include the pack's distributable notice at Notices/${id}.md.`);
  const start = parsed["start"];
  if (start !== undefined) {
    if (kind !== "demo") problems.push('start is only for kind "demo".');
    if (!isObject(start)) problems.push("start must be an object.");
    else {
      exactKeys(start, START_FIELDS, "start", problems);
      for (const field of ["startupPrg", "initBoard", "initChar", "menuPlugin", "fightPlugin", "gameOverPrg"] as const) if (start[field] !== undefined && typeof start[field] !== "string") problems.push(`start.${field} must be text.`);
      for (const programField of ["startupPrg", "gameOverPrg"] as const) {
        const value = start[programField];
        if (typeof value !== "string" || value === "") continue;
        const raw = value.replaceAll("\\", "/");
        const base = foldPath(raw).startsWith("prg/") ? raw : `Prg/${raw}`;
        const parts: string[] = [];
        let escaped = false;
        for (const part of base.split("/")) {
          if (part === "" || part === ".") continue;
          if (part === "..") {
            if (parts.length === 0) { escaped = true; break; }
            parts.pop();
          } else parts.push(part);
        }
        const normalized = escaped ? null : foldPath(parts.join("/"));
        const resolvedProgram = launchAssetPath("Prg", "programs", value);
        if (/\.spec\.prg$/i.test(value) || normalized === null || normalized === "prg/script-spec" || normalized.startsWith("prg/script-spec/") || resolvedProgram === null) {
          problems.push(`start.${programField} cannot be a creator test or a Prg/script-spec file: the exporter strips it, so the game would not start.`);
        }
      }
      if (start["fightingDisabled"] !== undefined && start["fightingDisabled"] !== 0 && start["fightingDisabled"] !== 1) problems.push("start.fightingDisabled must be 0 or 1.");
      for (const [field, folder, kind] of [["startupPrg", ASSET_FOLDERS.programs, "programs"], ["gameOverPrg", ASSET_FOLDERS.programs, "programs"], ["initBoard", ASSET_FOLDERS.boards, "boards"], ["initChar", ASSET_FOLDERS.characters, "characters"]] as const) {
        const value = start[field];
        if (typeof value !== "string" || value === "") continue;
        const resolved = launchAssetPath(folder as "Prg" | "Boards" | "Chrs", kind, value);
        if (resolved !== null && filePaths.has(foldPath(resolved)) && exporterExcludesPath(resolved)) {
          problems.push(`start.${field} "${value}" is an editor-only file the exporter strips, so the game would not start.`);
        } else if (resolved === null || !filePaths.has(foldPath(resolved))) {
          problems.push(`start.${field} "${value}" is not a ${folder} file in this pack.`);
        }
      }
    }
  }
  const state = parsed["state"];
  if (state !== undefined) {
    if (kind !== "demo") problems.push('state is only for kind "demo".');
    if (!Array.isArray(state)) problems.push("state must be a list.");
    else state.forEach((entry, index) => {
      if (!isObject(entry) || !isText(entry["key"]) || (entry["type"] !== "number" && entry["type"] !== "string") || !isText(entry["meaning"])) problems.push(`state[${index}] must be { key, type, meaning }.`);
      else exactKeys(entry, ["key", "type", "meaning"], `state[${index}]`, problems);
    });
  }
  const selection = parsed["selection"];
  if (selection !== undefined) {
    if (kind !== "theme") problems.push('selection is only for kind "theme".');
    if (!isObject(selection)) problems.push("selection must be an object mapping dependency ids to file paths.");
    else {
      for (const [dependencyId, paths] of Object.entries(selection)) {
        if (!ID.test(dependencyId)) problems.push(`selection.${dependencyId}: dependency id must be lower-case letters, digits and -.`);
        if (!Array.isArray(paths) || paths.length === 0) {
          problems.push(`selection.${dependencyId} must list at least one file path.`);
          continue;
        }
        const listed = new Set<string>();
        paths.forEach((path, index) => {
          if (typeof path !== "string" || !isText(path)) {
            problems.push(`selection.${dependencyId}[${index}] must be a project path.`);
            return;
          }
          const pathProblem = packPathProblem(path);
          if (pathProblem !== null) problems.push(`selection.${dependencyId}[${index}]: ${pathProblem}`);
          const folded = foldPath(path);
          if (listed.has(folded)) problems.push(`selection.${dependencyId}[${index}]: "${path}" is listed twice.`);
          listed.add(folded);
        });
      }
    }
  }
  const authoring = parsed["authoring"];
  if (authoring !== undefined) {
    if (kind !== "theme") problems.push('authoring is only for kind "theme".');
    if (!isObject(authoring)) problems.push("authoring must be an object mapping dependency ids to file paths.");
    else {
      for (const [dependencyId, paths] of Object.entries(authoring)) {
        if (!ID.test(dependencyId)) problems.push(`authoring.${dependencyId}: dependency id must be lower-case letters, digits and -.`);
        if (!Array.isArray(paths) || paths.length === 0) {
          problems.push(`authoring.${dependencyId} must list at least one file path.`);
          continue;
        }
        const listed = new Set<string>();
        paths.forEach((path, index) => {
          if (typeof path !== "string" || !isText(path)) {
            problems.push(`authoring.${dependencyId}[${index}] must be a project path.`);
            return;
          }
          const pathProblem = packPathProblem(path);
          if (pathProblem !== null) problems.push(`authoring.${dependencyId}[${index}]: ${pathProblem}`);
          const folded = foldPath(path);
          if (listed.has(folded)) problems.push(`authoring.${dependencyId}[${index}]: "${path}" is listed twice.`);
          listed.add(folded);
        });
      }
    }
  }
  if (problems.length > 0) return { ok: false, problems };
  return { ok: true, manifest: parsed as unknown as PackManifest };
}

/** One path the install writes and the packs that supply it. */
export interface InstallFile {
  readonly path: string;
  readonly bytes: number;
  readonly sha256: string;
  readonly packs: readonly string[];
  read(): Uint8Array | undefined;
  /** True when the bytes are not embedded and `readDeferred` supplies them. */
  readonly deferred?: boolean;
  readonly readDeferred?: () => Promise<Uint8Array | undefined>;
  /** True when every supplier of a deferred file can actually read it (a host payload reader is present). */
  readonly readDeferredAvailable?: boolean;
}

export interface ContentInstallPlan {
  /** The selection and its dependencies, dependencies first. */
  readonly packs: readonly PackManifest[];
  /** The complete write set, sorted by path, each path once. */
  readonly files: readonly InstallFile[];
  readonly totalBytes: number;
  /** The main-file fields the selected demo sets. */
  readonly start: PackStart;
}

export type ContentInstallResult = { readonly ok: true; readonly plan: ContentInstallPlan } | { readonly ok: false; readonly problems: readonly string[] };

/**
 * The write set for `selection`, before any byte is read: dependency closure, the union of the files and the totals. An
 * unknown pack, a missing or mismatched dependency, a path two packs fill with different bytes, or two packs that both set
 * the main file refuses the selection and names what to change.
 */
export function planContentInstall(catalog: ContentCatalog, selection: readonly string[]): ContentInstallResult {
  const problems: string[] = [];
  const byId = new Map(catalog.packs.map((pack) => [pack.manifest.id, pack]));
  const ordered: ContentPack[] = [];
  const state = new Map<string, "visiting" | "done">();
  const visit = (id: string, via: string | null): void => {
    const pack = byId.get(id);
    if (pack === undefined) {
      problems.push(via === null ? `"${id}" is not in this release.` : `${via} needs "${id}", which is not in this release.`);
      return;
    }
    const seen = state.get(id);
    if (seen === "done") return;
    if (seen === "visiting") {
      problems.push(`${id} depends on itself through ${via ?? id}.`);
      return;
    }
    state.set(id, "visiting");
    for (const dependency of pack.manifest.dependsOn) {
      const found = byId.get(dependency.id);
      if (found !== undefined && found.manifest.version !== dependency.version) problems.push(`${id} needs ${dependency.id} ${dependency.version}, but this release has ${found.manifest.version}.`);
      visit(dependency.id, id);
    }
    state.set(id, "done");
    ordered.push(pack);
  };
  for (const id of selection) visit(id, null);
  if (problems.length > 0) return { ok: false, problems };

  // Theme selection: collect the dependency subsets named by every selected theme, and every route that needs a
  // dependency in full. A full request from any route wins; otherwise the subsets union. A selection key must be a
  // direct dependency and every path must exist in that dependency's manifest; the notice always travels.
  const subsets = new Map<string, Set<string>>();
  const full = new Set<string>(selection);
  for (const pack of ordered) {
    if (pack.manifest.kind === "theme") {
      const roots = new Set(selection);
      const seen = new Set<string>();
      const pending = pack.manifest.dependsOn.map((dependency) => dependency.id);
      while (pending.length > 0) {
        const id = pending.pop()!;
        if (seen.has(id)) continue;
        seen.add(id);
        const found = byId.get(id);
        if (found === undefined) continue;
        const explicitDemo = roots.has(id) && found.manifest.kind === "demo";
        if (found.manifest.kind !== "library" && !explicitDemo) problems.push(`${pack.manifest.id} reaches ${id} (${found.manifest.kind}); a theme may depend only on library packs.`);
        pending.push(...found.manifest.dependsOn.map((dependency) => dependency.id));
      }
    }
    const direct = new Set(pack.manifest.dependsOn.map((dependency) => dependency.id));
    const collect = (chosen: { readonly [dependencyId: string]: readonly string[] } | undefined, label: "selection" | "authoring", allowStripped: boolean): Set<string> => {
      const keys = new Set<string>();
      if (chosen === undefined) return keys;
      for (const [dependencyId, paths] of Object.entries(chosen)) {
        keys.add(dependencyId);
        if (!direct.has(dependencyId)) {
          problems.push(`${pack.manifest.id} ${label} names ${dependencyId}, which is not one of its direct dependencies.`);
          continue;
        }
        const dependency = byId.get(dependencyId);
        if (dependency === undefined) continue;
        let subset = subsets.get(dependencyId);
        if (subset === undefined) {
          subset = new Set<string>();
          subsets.set(dependencyId, subset);
        }
        for (const path of paths) {
          const file = dependency.manifest.files.find((entry) => entry.path === path);
          if (file === undefined) {
            problems.push(`${pack.manifest.id} ${label} names ${path}, which ${dependencyId} does not contain.`);
            continue;
          }
          if (!allowStripped && exporterExcludesPath(file.path)) {
            problems.push(`${pack.manifest.id} ${label} names ${path}, which the exporter strips; a runtime selection must stay playable.`);
            continue;
          }
          if (allowStripped && !foldPath(file.path).endsWith(".tkrpack")) {
            problems.push(`${pack.manifest.id} ${label} names ${path}; only .tkrpack stamp documents are supported for authoring.`);
            continue;
          }
          subset.add(file.path);
        }
      }
      return keys;
    };
    const selectedKeys = collect(pack.manifest.selection, "selection", false);
    const authoringKeys = collect(pack.manifest.authoring, "authoring", true);
    // An edge the owning theme does not restrict in either map asks for the whole dependency.
    for (const dependency of pack.manifest.dependsOn) if (!selectedKeys.has(dependency.id) && !authoringKeys.has(dependency.id)) full.add(dependency.id);
  }
  if (problems.length > 0) return { ok: false, problems };

  const subsetFor = (id: string): Set<string> | undefined => (full.has(id) ? undefined : subsets.get(id));
  const merged = new Map<string, { file: PackFile; packs: string[]; suppliers: ContentPack[] }>();
  for (const pack of ordered) {
    const subset = subsetFor(pack.manifest.id);
    const notice = foldPath(`${NOTICE_FOLDER}/${pack.manifest.id}.md`);
    const files = subset === undefined ? pack.manifest.files : pack.manifest.files.filter((file) => subset.has(file.path) || foldPath(file.path) === notice);
    for (const file of files) {
      const key = foldPath(file.path);
      const existing = merged.get(key);
      if (existing === undefined) merged.set(key, { file, packs: [pack.manifest.id], suppliers: [pack] });
      else if (existing.file.path === file.path && existing.file.sha256 === file.sha256) {
        existing.packs.push(pack.manifest.id);
        existing.suppliers.push(pack);
      }
      else problems.push(`${existing.packs[0]} and ${pack.manifest.id} both write ${file.path} with different contents. Remove one of them from the selection.`);
    }
  }

  const starts = ordered.filter((pack) => pack.manifest.start !== undefined);
  if (starts.length > 1) problems.push(`${starts.map((pack) => pack.manifest.id).join(" and ")} both set the game's start. Choose one.`);
  if (problems.length > 0) return { ok: false, problems };

  const files: InstallFile[] = [...merged.values()].sort((a, b) => (a.file.path < b.file.path ? -1 : a.file.path > b.file.path ? 1 : 0)).map(({ file, packs, suppliers }) => {
    // Planning never reads bytes: an embedded supplier is one that does not mark the path deferred.
    const read = () => suppliers.filter((pack) => pack.deferred?.has(file.path) !== true).map((pack) => pack.read(file.path)).find((bytes) => bytes !== undefined);
    const deferred = suppliers.every((pack) => pack.deferred?.has(file.path) === true);
    const readDeferred = async () => {
      for (const pack of suppliers) if (pack.deferred?.has(file.path) === true) {
        const bytes = await pack.readDeferred?.(file.path);
        if (bytes !== undefined) return bytes;
      }
      return undefined;
    };
    const readDeferredAvailable = suppliers.some((pack) => pack.deferred?.has(file.path) === true && pack.readDeferred !== undefined);
    return { path: file.path, bytes: file.bytes, sha256: file.sha256, packs, read, ...(deferred ? { deferred: true, readDeferred, readDeferredAvailable } : {}) };
  });
  return { ok: true, plan: { packs: ordered.map((pack) => pack.manifest), files, totalBytes: files.reduce((sum, file) => sum + file.bytes, 0), start: starts[0]?.manifest.start ?? {} } };
}

/** Parse every installed `.tkrpack` on the verified snapshots and require every source image it names. */
export function authoringClosureProblems(paths: readonly string[], read: (path: string) => Uint8Array | undefined): string[] {
  const problems: string[] = [];
  const actualPath = new Map(paths.map((path) => [foldPath(path), path]));
  for (const path of paths) {
    if (!foldPath(path).endsWith(".tkrpack")) continue;
    const bytes = read(path);
    if (bytes === undefined) {
      problems.push(`${path}: its bytes are missing.`);
      continue;
    }
    const parsed = readAssetPack(utf8Decode(bytes));
    if (!parsed.ok) {
      problems.push(`${path}: not a readable native asset-pack stamp: ${parsed.problems.map((problem) => problem.message).join("; ")}`);
      continue;
    }
    for (const source of parsed.assetPack.sources) {
      const sourceLink = linkFor({ projectFolder: "" }, "bitmaps", source.file);
      if (!sourceLink.inside || source.file.startsWith("/") || source.file.includes("\\") || source.file.split("/").some((part) => part === "..")) {
        problems.push(`${path}: source ${source.file} is not inside the project's Bitmap/ folder.`);
        continue;
      }
      const sourcePath = actualPath.get(foldPath(source.file));
      if (sourcePath === undefined) {
        problems.push(`${path}: source ${source.file} is not in the installed assets.`);
        continue;
      }
      const sourceBytes = read(sourcePath);
      if (sourceBytes === undefined) {
        problems.push(`${path}: source ${source.file} has no readable bytes.`);
        continue;
      }
      const decoded = decodeTexture(sourceBytes, source.file);
      if (!decoded.ok) {
        problems.push(`${path}: source ${source.file} is not a decodable image: ${decoded.error.message}`);
        continue;
      }
      const jpeg = sourceBytes[0] === 0xff && sourceBytes[1] === 0xd8 && sourceBytes[2] === 0xff;
      for (const asset of parsed.assetPack.assets) {
        for (const visual of asset.visuals) {
          if (visual.source !== source.id) continue;
          const [x, y, width, height] = visual.rect;
          if (jpeg && (x !== 0 || y !== 0 || width !== decoded.value.w || height !== decoded.value.h || source.transparent?.mode === "colorKey")) {
            problems.push(`${path}: asset ${asset.id} uses a JPEG crop or colour-key conversion, which scene placement does not support.`);
            continue;
          }
          if (![x, y, width, height].every(Number.isSafeInteger) || x < 0 || y < 0 || width <= 0 || height <= 0 || x + width > decoded.value.w || y + height > decoded.value.h) {
            problems.push(`${path}: asset ${asset.id} crop is outside source ${source.file}.`);
          }
        }
      }
    }
  }
  return problems;
}

export type VerifiedWriteSet = { readonly ok: true; readonly files: ReadonlyMap<string, Uint8Array> } | { readonly ok: false; readonly message: string };

/**
 * Check every installed `.anm` against the same typed resolver playback uses (`resolveAsset`/`resolveTileReference`),
 * over the final write set. Runs on the verified immutable snapshots the writer receives, never on a planner read.
 */
export function animationClosureProblems(paths: readonly string[], read: (path: string) => Uint8Array | undefined): string[] {
  const problems: string[] = [];
  const index = createAssetIndex(paths);
  const actualPath = new Map(paths.map((path) => [foldPath(path), path]));
  const bytesFor = (asset: string): Uint8Array | undefined => {
    const path = actualPath.get(asset);
    return path === undefined ? undefined : read(path);
  };
  const checkedBitmaps = new Set<string>();
  const checkTileBitmap = (asset: string, source: string): void => {
    if (checkedBitmaps.has(asset)) return;
    checkedBitmaps.add(asset);
    const bytes = bytesFor(asset);
    if (bytes === undefined) {
      problems.push(`${source}: tile bitmap ${asset} is missing.`);
      return;
    }
    const bitmap = readTileBitmap(new BinaryReader(bytes, asset));
    if (!bitmap.ok) {
      problems.push(`${source}: tile bitmap ${asset} is not readable: ${bitmap.error.message}`);
      return;
    }
    const references = new Set<string>();
    const columns = Math.max(0, bitmap.value.width);
    const rows = Math.max(0, bitmap.value.height);
    for (let x = 0; x < columns; x += 1) {
      for (let y = 0; y < rows; y += 1) {
      const cell = tileBitmapCell(bitmap.value, x, y);
      if (cell === undefined || cell.tile === "" || references.has(cell.tile)) continue;
      references.add(cell.tile);
      const tile = resolveTileReference(index, PACKAGE_ROOT, cell.tile);
      if (!tile.ok || tile.value.kind === "empty") {
        problems.push(`${source}: tile bitmap ${asset} cell "${cell.tile}" does not resolve against the installed assets.`);
        continue;
      }
      if (tile.value.kind !== "animatedTile") continue;
      const animationBytes = bytesFor(tile.value.asset);
      if (animationBytes === undefined) {
        problems.push(`${source}: tile bitmap ${asset} cell "${cell.tile}" needs its animated tile ${tile.value.asset}, which is missing.`);
        continue;
      }
      const animation = readTileAnimation(new BinaryReader(animationBytes, tile.value.asset));
      if (!animation.ok) {
        problems.push(`${source}: animated tile ${tile.value.asset} is not readable: ${animation.error.message}`);
        continue;
      }
      const first = resolveTileReference(index, PACKAGE_ROOT, animation.value.frames[0] ?? "");
      if (!first.ok || (first.value.kind !== "tileset" && first.value.kind !== "isometric" && first.value.kind !== "singleTile")) {
        problems.push(`${source}: tile bitmap ${asset} cell "${cell.tile}" has an animated first frame that does not resolve to a drawable tile.`);
      }
      }
    }
  };
  for (const path of paths) {
    if (!foldPath(path).endsWith(".anm")) continue;
    const bytes = read(path);
    if (bytes === undefined) {
      problems.push(`${path}: its bytes are missing.`);
      continue;
    }
    const parsed = readAnimation(new BinaryReader(bytes, path));
    if (!parsed.ok) {
      problems.push(`${path}: it is not a readable animation: ${parsed.error.message}`);
      continue;
    }
    let playable = 0;
    for (const frame of parsed.value.frames) {
      const reference = classifyImageReference(frame.image);
      if (reference.kind === "empty") continue;
      playable += 1;
      if (reference.kind === "tile") {
        if (!resolveAsset(index, PACKAGE_ROOT, "tiles", reference.tileset).ok) problems.push(`${path}: frame "${frame.image}" does not resolve against the installed assets.`);
      } else if (reference.kind === "singleTile") {
        const single = resolveTileReference(index, PACKAGE_ROOT, reference.path);
        if (!single.ok || single.value.kind !== "singleTile") problems.push(`${path}: frame "${frame.image}" does not resolve against the installed assets.`);
      } else {
        const picture = resolveAsset(index, PACKAGE_ROOT, "bitmaps", reference.path);
        if (!picture.ok) problems.push(`${path}: frame "${frame.image}" does not resolve against the installed assets.`);
        else if (reference.kind === "tileBitmap") checkTileBitmap(picture.value, path);
      }
    }
    if (playable === 0) problems.push(`${path}: it has no playable frames.`);
  }
  for (const path of paths) if (foldPath(path).endsWith(".tbm")) checkTileBitmap(foldPath(path), path);
  return problems;
}

/** Read every file, copy it, and compare the copy's size and hash with the manifest; the returned bytes belong to this verification. */
export async function verifyContentInstall(plan: ContentInstallPlan): Promise<VerifiedWriteSet> {
  const kept = new Map<string, Uint8Array>();
  for (const file of plan.files) {
    const bytes = file.deferred === true ? await file.readDeferred?.() : file.read();
    if (bytes === undefined) {
      return { ok: false, message: file.deferred === true ? `${file.path} (from ${file.packs.join(", ")}) is missing from the content payload.` : `${file.path} (from ${file.packs.join(", ")}) is missing from the content bundle.` };
    }
    // Copy before awaiting the digest: a reader may mutate the buffer it returned while hashing is pending.
    const copy = new Uint8Array(bytes);
    if (copy.byteLength !== file.bytes) return { ok: false, message: `${file.path} is ${copy.byteLength} bytes but its pack records ${file.bytes}.` };
    if (await sha256Hex(copy) !== file.sha256) return { ok: false, message: `${file.path} does not match the SHA-256 its pack records.` };
    kept.set(file.path, copy);
  }
  const closure = animationClosureProblems([...kept.keys()], (path) => kept.get(path));
  if (closure.length > 0) return { ok: false, message: closure[0]! };
  const authoring = authoringClosureProblems([...kept.keys()], (path) => kept.get(path));
  if (authoring.length > 0) return { ok: false, message: authoring[0]! };
  return { ok: true, files: kept };
}

/** A planning preview: read the files afresh for a plan's file list. Never the installation boundary. */
export function previewContentContribution(plan: ContentInstallPlan): StarterContribution {
  return {
    files: plan.files.map((file) => {
      // A deferred file is only trustworthy after verification; never hand out unverified bytes from a payload.
      if (file.deferred === true) throw new Error(`${file.path} is a deferred content payload; verify the install before contributing it.`);
      const bytes = file.read();
      if (bytes === undefined) throw new Error(`${file.path} is missing from the content bundle.`);
      return { path: file.path, bytes: new Uint8Array(bytes) };
    }),
    main: plan.start,
  };
}

/**
 * The installation contribution: mandatory verified bytes from this plan's own verification, handed out as fresh copies.
 * There is deliberately no unverified overload, so an existing-project install cannot reuse this helper without verifying.
 */
export function contentContribution(plan: ContentInstallPlan, verified: ReadonlyMap<string, Uint8Array>): StarterContribution {
  return {
    files: plan.files.map((file) => {
      const bytes = verified.get(file.path);
      if (bytes === undefined) throw new Error(`${file.path} must be verified before it can be installed.`);
      return { path: file.path, bytes: new Uint8Array(bytes) };
    }),
    main: plan.start,
  };
}

function size(bytes: number): string {
  return bytes < 1024 ? `${bytes} bytes` : bytes < 1024 * 1024 ? `${(bytes / 1024).toFixed(0)} KB` : `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

/** A plain-language list of what installing `plan` writes: counts, size, the main-file fields and any dependencies. */
export function describeContentInstall(plan: ContentInstallPlan): string {
  const folders = new Map<string, number>();
  for (const file of plan.files) folders.set(file.path.split("/")[0]!, (folders.get(file.path.split("/")[0]!) ?? 0) + 1);
  const parts = [`${plan.files.length} files (${size(plan.totalBytes)}) in ${[...folders].map(([folder, count]) => `${folder} (${count})`).join(", ")}.`];
  const start = plan.start;
  const settings = [
    start.initBoard === undefined ? null : `first board ${start.initBoard}`,
    start.initChar === undefined ? null : `first character ${start.initChar}`,
    start.startupPrg === undefined ? null : start.startupPrg === "" ? "no start-up program" : `start-up program ${start.startupPrg}`,
    start.gameOverPrg === undefined || start.gameOverPrg === "" ? null : `game-over program ${start.gameOverPrg}`,
    start.menuPlugin === undefined ? null : "the built-in menu and battle",
    start.fightingDisabled === 1 ? "random battles disabled" : null,
  ].filter((setting): setting is string => setting !== null);
  if (settings.length > 0) parts.push(`The main file is set to: ${settings.join(", ")}.`);
  if (plan.packs.length > 1) parts.push(`Includes ${plan.packs.map((pack) => pack.id).join(", ")}.`);
  return parts.join(" ");
}

/**
 * A planning-only contribution: embedded files only, because a deferred file has no bytes before verification. The
 * deferred paths are named instead, so a preview does not pretend to be the complete write set.
 */
function planPreview(plan: ContentInstallPlan): StarterContribution {
  return {
    files: plan.files.filter((file) => file.deferred !== true).map((file) => {
      const bytes = file.read();
      if (bytes === undefined) throw new Error(`${file.path} is missing from the content bundle.`);
      return { path: file.path, bytes: new Uint8Array(bytes) };
    }),
    deferred: plan.files.filter((file) => file.deferred === true).map((file) => file.path),
    main: plan.start,
  };
}

/**
 * A wizard item for one pack of a catalog. Its text is generated from the pack's own manifest, so the contents summary,
 * provenance and sizes shown to the creator are the recorded ones; an unplannable selection is listed as unavailable with
 * the reason rather than hidden.
 */
export function packStarter(catalog: ContentCatalog, id: string, item: { readonly id: string; readonly excludes: readonly string[]; readonly main?: PackStart }): StarterDefinition {
  const planned = planContentInstall(catalog, [id]);
  const pack = catalog.packs.find((candidate) => candidate.manifest.id === id);
  const label = pack?.manifest.title ?? id;
  if (!planned.ok || pack === undefined) {
    return { id: item.id, label, description: pack?.manifest.summary ?? "A content pack.", writes: "Nothing.", provenance: "None.", unavailable: planned.ok ? `${id} is not in this release.` : planned.problems.join(" "), contribute: null, excludes: item.excludes };
  }
  // A deferred file in the plan (the pack's own or a dependency's) needs a host payload reader; without one the item says
  // so instead of being offered and failing at creation.
  if (planned.plan.files.some((file) => file.deferred === true && file.readDeferredAvailable !== true)) {
    return { id: item.id, label, description: pack.manifest.summary, writes: "Nothing.", provenance: "None.", unavailable: `${label} ships as a content payload that this host does not provide.`, contribute: null, excludes: item.excludes };
  }
  const { plan } = planned;
  const main: PackStart = { ...plan.start, ...item.main };
  let verifiedFiles: ReadonlyMap<string, Uint8Array> | null = null;
  const manifest = pack.manifest;
  const spdx = [...new Set(manifest.licences.map((licence) => licence.spdx))].join(" and ");
  const draft = manifest.sources.some((source) => /placeholder|not verified|unverified/i.test(`${source.modifications} ${source.terms ?? ""}`));
  // Terms that were simply never written down are not a draft: the material is finished, and its notice says what is unknown.
  const unrecorded = manifest.sources.some((source) => /not recorded/i.test(`${source.modifications} ${source.terms ?? ""}`));
  // A licence that records its own rights as not cleared is a warning the creator must see before choosing the pack, whatever
  // wording its sources use.
  const uncleared = manifest.licences.some((licence) => licence.spdx === "NOASSERTION" && /not (?:represented as )?cleared/i.test(licence.statement));
  const warning = draft ? " Draft content: some art is a placeholder study and some source terms are not verified; not for release." : uncleared ? " Rights are not cleared for this pack; not for release." : unrecorded ? " Some source terms were not recorded, so the dedication holds only to the extent the project holds rights in this material; the copied notice says which." : "";
  const provenance = `${spdx}, as recorded per file in the pack and copied to Notices/${manifest.id}.md.${warning}`;
  return {
    id: item.id,
    label,
    description: manifest.summary,
    writes: describeContentInstall({ ...plan, start: main }),
    provenance,
    unavailable: null,
    excludes: item.excludes,
    verify: async () => {
      const checked = await verifyContentInstall(plan);
      if (!checked.ok) return checked.message;
      verifiedFiles = checked.files;
      return null;
    },
    // Planning before verification can carry only embedded bytes; a deferred file is added by the verified contribution.
    contribute: () => ({ ...(verifiedFiles === null ? planPreview(plan) : contentContribution(plan, verifiedFiles)), main }),
  };
}

const BASE64 = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
const BASE64_VALUE = new Map([...BASE64].map((character, index) => [character, index]));

/** Standard base64 to bytes, without a host global (`atob`) so every host decodes the same way. */
export function decodeBase64(text: string): Uint8Array {
  const clean = text.replace(/=+$/, "");
  const out = new Uint8Array(Math.floor((clean.length * 3) / 4));
  let written = 0;
  let accumulator = 0;
  let bits = 0;
  for (const character of clean) {
    const value = BASE64_VALUE.get(character);
    if (value === undefined) throw new Error("The content bundle holds invalid base64.");
    accumulator = (accumulator << 6) | value;
    bits += 6;
    if (bits >= 8) {
      bits -= 8;
      out[written] = (accumulator >> bits) & 255;
      written += 1;
      accumulator &= (1 << bits) - 1;
    }
  }
  return out;
}
