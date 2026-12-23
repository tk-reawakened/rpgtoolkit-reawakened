import {
  BinaryReader,
  deriveGameId,
  derivePackageIdentity,
  foldPath,
  PACKAGE_LIMITS,
  readMainFile,
  readZip,
  stripTypeFolder,
  utf8Decode,
  utf8Encode,
  type PackageFile,
  writeDistributionPackage,
} from "@tk-reawakened/core";
import type { FileSystemService, PackageExportService, PlatformServices, ReadSignal } from "@tk-reawakened/platform-services";
import { compileSceneProject } from "./terrain-scene-project.ts";
import type { DocumentWorkspace } from "./workspace.ts";
import { sha256Hex } from "./document-history.ts";
import { createSceneBuildOwnershipReader, verifySceneBuildFreshness, type SceneBuildOutput } from "./scene-build-ownership.ts";
import { createWorkspaceSceneInputCheck, type SceneInputStateCheck } from "./scene-input-state.ts";
import { EDITOR_ONLY_EXTENSIONS, exporterExcludesPath } from "./packaging-exclusions.ts";

const RESERVED_HISTORY_FOLDER = ".tkr-history";
const RESERVED_EXPORT_FOLDER = ".tkr-exports";
const EDITOR_SETTINGS_FOLDER = ".tkr";
const RESERVED_TESTS_FOLDER = ".tkr-tests";
const RESERVED_SCRIPT_SPEC_PATH = "prg/script-spec";

/**
 * Every entry of a produced archive that the packaging rules exclude (`packaging-and-paths.md`): under `Saved/`, the
 * reserved editor-settings, history, export or creator-test folders, the root-relative script-spec helper library, a `Main/` file other
 * than the selected main file, a creator test, or an editor-only file. This is separate from the inventory filter.
 */
export function producedArchiveViolations(paths: readonly string[], selectedMain: string): readonly string[] {
  const selected = foldPath(selectedMain);
  return paths.filter((path) => {
    const folded = foldPath(path.replaceAll(String.fromCharCode(92), "/"));
    const parts = folded.split("/");
    const name = parts.at(-1) ?? "";
    if (["saved", ".tkr", ".tkr-history", ".tkr-exports", ".tkr-tests"].includes(parts[0] ?? "") && parts.length > 1) return true;
    if (parts[0] === "prg" && parts[1] === "script-spec") return true;
    if (parts[0] === "main" && parts.length > 1 && folded !== selected) return true;
    if (name.endsWith(".spec.prg")) return true;
    return [...EDITOR_ONLY_EXTENSIONS].some((extension) => name.endsWith(extension));
  });
}

/** The writer still enforces package limits; inventory also stops before it accumulates an oversized project. */
interface CollectedFiles {
  readonly ok: true;
  readonly files: readonly PackageFile[];
  readonly excludedFiles: readonly string[];
}

type FileCollectionOutcome = CollectedFiles | { readonly ok: false; readonly message: string };

interface FileInventory {
  readonly ok: true;
  readonly files: readonly string[];
  readonly excludedFiles: readonly string[];
}

async function packageFileSize(fs: FileSystemService, path: string, signal: ReadSignal): Promise<{ readonly ok: true; readonly size: number } | { readonly ok: false; readonly message: string }> {
  if (signal.aborted) return failure("Packaging was cancelled.");
  const stat = await fs.stat(path);
  if (signal.aborted) return failure("Packaging was cancelled.");
  if (!stat.ok) return failure(`Could not check ${path} before reading it: ${stat.error.message}`);
  if (stat.value.kind === "link") return failure(`The project contains a symbolic link at ${path}. This host cannot follow symbolic links safely, so the game was not packaged (L23).`);
  if (stat.value.kind !== "file") return failure(`${path} changed from a file while the package inventory was being read.`);
  if (!Number.isSafeInteger(stat.value.size) || stat.value.size < 0) return failure(`The host returned an invalid size for ${path}.`);
  if (stat.value.size > PACKAGE_LIMITS.maxEntryUncompressedBytes) return failure(`${path} exceeds the per-file package limit (${PACKAGE_LIMITS.maxEntryUncompressedBytes} bytes, L3).`);
  return { ok: true, size: stat.value.size };
}

export interface PackageArtifact {
  readonly fileName: string;
  readonly bytes: Uint8Array;
}

export interface PreparedGamePackage {
  readonly package: PackageArtifact;
  readonly descriptor: PackageArtifact;
  readonly includedFiles: readonly string[];
  readonly excludedFiles: readonly string[];
}

export type PackageExportOutcome =
  | { readonly ok: true; readonly value: PreparedGamePackage }
  | { readonly ok: false; readonly message: string };

export interface PrepareGamePackageOptions {
  readonly workspace: DocumentWorkspace;
  readonly services: Pick<PlatformServices, "fs" | "packageExport">;
  readonly projectId: string;
  readonly signal: ReadSignal;
  /** Extra live host documents outside this workspace; null when the workspace owns them all. */
  readonly checkInputState: SceneInputStateCheck | null;
  readonly mainPath: string;
  /** The release version is author-entered; the legacy `.gam` format has no version field. */
  readonly version: string;
  /**
   * The inventory predicate, when a caller must supply its own (a fault-injection test proving the produced-archive check
   * on its own, or a future host with a stricter rule). The produced-archive check below runs whatever this says, so the
   * exclusions are still verified on the bytes that would be handed to the author.
   */
  readonly inventoryFilter?: (path: string, mainPath: string, kind: "file" | "directory") => boolean;
}

function failure(message: string): { readonly ok: false; readonly message: string } {
  return { ok: false, message };
}

function isExcluded(path: string, mainPath: string, kind: "file" | "directory"): boolean {
  const folded = foldPath(path);
  const segments = folded.split("/");
  if (segments[0] === EDITOR_SETTINGS_FOLDER || segments[0] === RESERVED_HISTORY_FOLDER || segments[0] === RESERVED_EXPORT_FOLDER || segments[0] === RESERVED_TESTS_FOLDER) return true;
  if (folded === RESERVED_SCRIPT_SPEC_PATH || folded.startsWith(`${RESERVED_SCRIPT_SPEC_PATH}/`)) return true;
  if (segments[0] === "saved") return true;
  if (segments[0] === "main" && segments.length > 1 && folded !== foldPath(mainPath)) return true;
  if (kind === "directory") return false;
  return exporterExcludesPath(path);
}

function folderKindFailure(path: string): string {
  return `The project folder ${path || "root"} changed while the package inventory was being read; retry preflight.`;
}

function safeEntryName(name: string): boolean {
  return name.length > 0 && name !== "." && name !== ".." && !name.includes("/") && !name.includes("\\");
}

/** Discover scenes and enforce inventory limits before capturing any archive body. */
async function collectFiles(fs: FileSystemService, mainPath: string, signal: ReadSignal, exclude: (path: string, mainPath: string, kind: "file" | "directory") => boolean): Promise<FileInventory | { readonly ok: false; readonly message: string }> {
  const pending: { readonly path: string; readonly excluded: boolean }[] = [{ path: "", excluded: false }];
  const files: string[] = [];
  const excludedFiles: string[] = [];
  let entriesSeen = 0;
  let totalBytes = 0;
  while (pending.length > 0) {
    if (signal.aborted) return failure("Packaging was cancelled.");
    const folder = pending.pop()!;
    const before = await fs.stat(folder.path);
    if (signal.aborted) return failure("Packaging was cancelled.");
    if (!before.ok) return failure(`Could not check ${folder.path || "the project root"} before listing it: ${before.error.message}`);
    if (before.value.kind === "link") return failure(`The project contains a symbolic link at ${folder.path || "the project root"}. This host cannot follow symbolic links safely, so the game was not packaged (L23).`);
    if (before.value.kind !== "directory") return failure(folderKindFailure(folder.path));
    const listing = await fs.list(folder.path);
    if (signal.aborted) return failure("Packaging was cancelled.");
    if (!listing.ok) return failure(`Could not inventory ${folder.path || "the project root"}: ${listing.error.message}`);
    const after = await fs.stat(folder.path);
    if (signal.aborted) return failure("Packaging was cancelled.");
    if (!after.ok) return failure(`Could not check ${folder.path || "the project root"} after listing it: ${after.error.message}`);
    if (after.value.kind === "link") return failure(`The project contains a symbolic link at ${folder.path || "the project root"}. This host cannot follow symbolic links safely, so the game was not packaged (L23).`);
    if (after.value.kind !== "directory") return failure(folderKindFailure(folder.path));
    for (const entry of listing.value) {
      if (signal.aborted) return failure("Packaging was cancelled.");
      entriesSeen += 1;
      if (entriesSeen > PACKAGE_LIMITS.maxEntries) return failure(`The project exceeds the package entry limit (${PACKAGE_LIMITS.maxEntries}, L2).`);
      if (!safeEntryName(entry.name)) return failure(`The project contains an unsafe path entry in ${folder.path || "the project root"}.`);
      const path = folder.path === "" ? entry.name : `${folder.path}/${entry.name}`;
      if (entry.kind === "link") return failure(`The project contains a symbolic link at ${path}. This host cannot follow symbolic links safely, so the game was not packaged (L23).`);
      const excluded = folder.excluded || exclude(path, mainPath, entry.kind);
      if (entry.kind === "directory") pending.push({ path, excluded });
      else if (excluded) excludedFiles.push(path);
      else {
        const size = await packageFileSize(fs, path, signal);
        if (!size.ok) return size;
        totalBytes += size.size;
        if (totalBytes > PACKAGE_LIMITS.maxTotalUncompressedBytes) return failure(`The project exceeds the total package size limit (${PACKAGE_LIMITS.maxTotalUncompressedBytes} bytes, L4).`);
        files.push(path);
      }
    }
  }
  files.sort();
  excludedFiles.sort();
  return { ok: true, files, excludedFiles };
}

async function captureFiles(fs: FileSystemService, projectId: string, signal: ReadSignal, inventory: FileInventory, readBounds: ReadonlyMap<string, number>): Promise<FileCollectionOutcome> {
  const files: PackageFile[] = [];
  let totalBytes = 0;
  for (const path of inventory.files) {
    const size = await packageFileSize(fs, path, signal);
    if (!size.ok) return size;
    if (signal.aborted) return failure("Packaging was cancelled.");
    if (totalBytes + size.size > PACKAGE_LIMITS.maxTotalUncompressedBytes) return failure(`The project exceeds the total package size limit (${PACKAGE_LIMITS.maxTotalUncompressedBytes} bytes, L4).`);
    const bound = readBounds.get(foldPath(path));
    const read = bound === undefined ? await fs.read(path) : await fs.readProjectBounded(projectId, path, bound, signal);
    if (signal.aborted) return failure("Packaging was cancelled.");
    if (!read.ok) return failure(`Could not read ${path}: ${read.error.message}`);
    if (bound !== undefined && read.value.byteLength !== bound) return failure(`${path} changed during package preflight. Try again.`);
    if (read.value.byteLength > PACKAGE_LIMITS.maxEntryUncompressedBytes) return failure(`${path} exceeds the per-file package limit (${PACKAGE_LIMITS.maxEntryUncompressedBytes} bytes, L3).`);
    totalBytes += read.value.byteLength;
    if (totalBytes > PACKAGE_LIMITS.maxTotalUncompressedBytes) return failure(`The project exceeds the total package size limit (${PACKAGE_LIMITS.maxTotalUncompressedBytes} bytes, L4).`);
    files.push({ path, bytes: read.value });
  }
  return { ok: true, files, excludedFiles: inventory.excludedFiles };
}


function requiredAssetPath(folder: "Prg" | "Boards" | "Chrs", reference: string): string | null {
  const kind = folder === "Prg" ? "programs" : folder === "Boards" ? "boards" : "characters";
  const stripped = stripTypeFolder(kind, reference).replaceAll(String.fromCharCode(92), "/");
  if (stripped.length === 0 || stripped.startsWith("/") || stripped.split("/").some((part) => part === ".." || part === "")) return null;
  return `${folder}/${stripped}`;
}

/**
 * Why an export of the saved files cannot start, or `null`. An export reads saved bytes and never saves for the author:
 * a save would commit edits the author may have cancelled the export to keep unsaved. A document's snapshot alone is not
 * enough — a view can hold accepted edits the model has not received yet, or text typed but not applied — so this settles
 * each view's submitted work into the model (never to disk) and refuses on anything it still finds.
 */
export async function unsavedWorkProblem(
  workspace: DocumentWorkspace,
  signal: ReadSignal,
  words: { readonly doing: string; readonly Doing: string; readonly again: string },
): Promise<string | null> {
  const unsaved: string[] = [];
  const buffered: string[] = [];
  const unsettled: string[] = [];
  for (const document of workspace.documents()) {
    if (signal.aborted) return `${words.Doing} was cancelled.`;
    const pending = workspace.pendingEdits(document);
    let handedOver: { readonly ok: true } | { readonly ok: false; readonly message: string } | undefined;
    if (pending.busy()) {
      const settled = await pending.settle("query");
      if (signal.aborted) return `${words.Doing} was cancelled.`;
      handedOver = settled.ok ? { ok: true } : { ok: false, message: settled.message };
    }
    const snapshot = document.getSnapshot();
    if (snapshot.dirty || snapshot.conflict !== null) {
      unsaved.push(document.identity.path);
    } else if (pending.busy() || pending.holdsDraft()) {
      buffered.push(document.identity.path);
    }
    if (handedOver !== undefined && !handedOver.ok) unsettled.push(`${document.identity.path} (${handedOver.message})`);
  }
  if (unsaved.length > 0) {
    return `Save these open documents before ${words.doing}: ${unsaved.join(", ")}. ${words.Doing} does not save them for you.`;
  }
  if (buffered.length > 0 || unsettled.length > 0) {
    const names = [...buffered, ...unsettled].join("; ");
    return `The editor still holds edits for ${names} that are not on disk. Finish or save them, then ${words.again}; ${words.doing} does not save them for you.`;
  }
  return null;
}

/**
 * Preflight saved project bytes without saving open documents, then use the core's distribution writer. Exclusions and format
 * limits follow docs/spec/formats/packaging-and-paths.md; test-only programs follow ADR 0022 D9 / TOOL-5.
 */
export async function prepareGamePackage(options: PrepareGamePackageOptions): Promise<PackageExportOutcome> {
  const { projectId, signal, checkInputState: hostInputCheck } = options;
  if (signal.aborted) return failure("Packaging was cancelled.");
  const workspaceInputCheck = createWorkspaceSceneInputCheck(options.workspace, null);
  const checkInputState: SceneInputStateCheck = hostInputCheck === null ? workspaceInputCheck : (paths) => {
    const inputs = [...paths];
    const checked = workspaceInputCheck(inputs);
    return checked.ok ? hostInputCheck(inputs) : checked;
  };
  const version = options.version.trim();
  if (version.length === 0) return failure("Enter a release version before packaging the game.");
  if (version.length > 128) return failure("The release version must be 128 characters or fewer.");
  if (!foldPath(options.mainPath).startsWith("main/") || !foldPath(options.mainPath).endsWith(".gam")) {
    return failure("Choose a .gam main file from the project's Main folder.");
  }
  const exportService: PackageExportService | undefined = options.services.packageExport;
  if (exportService === undefined) return failure("This host does not provide package export support.");

  const unsavedWork = await unsavedWorkProblem(options.workspace, signal, { doing: "packaging", Doing: "Packaging", again: "package again" });
  if (unsavedWork !== null) return failure(unsavedWork);

  const inventory = await collectFiles(options.services.fs, options.mainPath, signal, options.inventoryFilter ?? isExcluded);
  if (!inventory.ok) return inventory;
  const managedInputPaths = new Set<string>();
  const readBounds = new Map<string, number>();
  type Compiled = Extract<Awaited<ReturnType<typeof compileSceneProject>>, { readonly ok: true }>;
  const builds: {
    readonly scenePath: string;
    readonly inputs: Compiled["inputs"];
    readonly verifyInputs: Compiled["verifyInputs"];
    readonly outputs: readonly (Omit<SceneBuildOutput, "bytes"> & { readonly sha256: string })[];
  }[] = [];
  for (const scenePath of inventory.excludedFiles) {
    const key = foldPath(scenePath);
    if (!key.endsWith(".tkrscn") || !/^(?:game\/[^/]+\/)?boards\//.test(key)) continue;
    if (signal.aborted) return failure("Packaging was cancelled.");
    const build = await compileSceneProject({ fs: options.services.fs, projectId, signal, checkInputState, scenePath });
    if (!build.ok) return failure(`Cannot verify the build for ${scenePath}: ${build.problems.map(({ path, message }) => `${path}: ${message}`).join("; ")}`);
    if (build.built.outputs.some(({ provenance }) => provenance !== null)) for (const path of build.authoringInputs) managedInputPaths.add(path);
    for (const [path, input] of build.inputs) {
      if (input.readLimit === null) continue;
      const previous = readBounds.get(foldPath(path));
      if (previous !== undefined && previous !== input.readLimit) return failure(`${path} changed during package preflight. Try again.`);
      readBounds.set(foldPath(path), input.readLimit);
    }
    const outputs: (Omit<SceneBuildOutput, "bytes"> & { readonly sha256: string })[] = [];
    for (const { bytes, ...output } of build.built.outputs) {
      if (signal.aborted) return failure("Packaging was cancelled.");
      outputs.push({ ...output, sha256: await sha256Hex(bytes) });
      if (output.provenance !== null) readBounds.set(foldPath(output.path), bytes.byteLength);
    }
    builds.push({ scenePath: build.scenePath, inputs: build.inputs, verifyInputs: build.verifyInputs, outputs });
  }
  const collected = await captureFiles(options.services.fs, projectId, signal, inventory, readBounds);
  if (!collected.ok) return collected;
  const archiveFiles = new Map(collected.files.map(({ path, bytes }) => [foldPath(path), bytes]));
  const archiveHashes = new Map<string, string>();
  const capturedHash = async (path: string): Promise<string | null> => {
    const key = foldPath(path);
    const cached = archiveHashes.get(key);
    if (cached !== undefined) return cached;
    const bytes = archiveFiles.get(key);
    if (bytes === undefined) return null;
    const digest = await sha256Hex(bytes);
    archiveHashes.set(key, digest);
    return digest;
  };
  for (const build of builds) {
    const current = await build.verifyInputs();
    if (!current.ok) return failure(`Cannot verify the build for ${build.scenePath}: ${current.message}`);
    const fresh = await verifySceneBuildFreshness({ fs: options.services.fs, projectId, signal, storage: createSceneBuildOwnershipReader(options.services.fs) }, build.scenePath, build.outputs);
    if (!fresh.ok) return failure(`Cannot verify the build for ${build.scenePath}: ${fresh.message}`);
    for (const [path, input] of build.inputs) {
      if (signal.aborted) return failure("Packaging was cancelled.");
      const captured = await capturedHash(path);
      if (captured !== null && captured !== input.sha256) return failure(`${path} changed during package preflight. Try again.`);
    }
    for (const output of build.outputs) {
      if (signal.aborted) return failure("Packaging was cancelled.");
      if (await capturedHash(output.path) !== output.sha256) return failure(`${output.path} is missing or out of date in the package inventory. Build ${build.scenePath} before packaging.`);
    }
  }
  if (signal.aborted) return failure("Packaging was cancelled.");
  const mainFile = collected.files.find(({ path }) => foldPath(path) === foldPath(options.mainPath));
  if (mainFile === undefined) return failure(`The selected main file ${options.mainPath} is missing or excluded.`);
  const mainResult = readMainFile(new BinaryReader(mainFile.bytes, options.mainPath));
  if (!mainResult.ok) return failure(`Could not read ${options.mainPath}: ${mainResult.error.message}`);
  const main = mainResult.value;
  if (main.gameTitle.trim().length === 0) return failure("Set a game title in the main file before packaging.");
  if (main.initBoard.trim().length === 0) return failure("Set an initial board in the main file before packaging.");

  const available = new Set(collected.files.map(({ path }) => foldPath(path)));
  const requiredAssets: readonly (readonly [string, "Prg" | "Boards" | "Chrs", string])[] = [
    ...(main.startupPrg === "" ? [] : [["startup program", "Prg", main.startupPrg] as const]),
    ["initial board", "Boards", main.initBoard],
    ...(main.initChar.trim().length === 0 ? [] : [["initial character", "Chrs", main.initChar] as const]),
  ];
  for (const [label, folder, reference] of requiredAssets) {
    const expected = requiredAssetPath(folder, reference);
    if (expected === null || !available.has(foldPath(expected))) {
      return failure(`The ${label} “${reference}” is missing from the package inventory.`);
    }
  }

  const packageBase = main.gameTitle.trim().replace(/[^A-Za-z0-9._-]+/g, "-").replace(/^-+|-+$/g, "") || "game";
  const packageName = `${packageBase}.tpk`;
  const manifest = {
    schema: 1,
    main: mainFile.path,
    index: collected.files.map(({ path }) => path),
  };
  const archive = writeDistributionPackage({ files: collected.files, manifest });
  if (!archive.ok) return failure(`Package preflight failed: ${archive.error.message}`);
  // The exclusions are verified on the bytes just produced, not assumed from the inventory filter (ADR 0022 D12.10 item 12).
  const produced = readZip(archive.value, packageName);
  if (!produced.ok) return failure(`The produced package could not be read back to verify it: ${produced.error.message}`);
  const violations = producedArchiveViolations(produced.value.map(({ path }) => path), mainFile.path);
  if (violations.length > 0) return failure(`The package was not offered because the archive it produced holds files that must never be packaged: ${violations.join(", ")}.`);

  const digest = await exportService.sha256(archive.value);
  if (!digest.ok) return failure(`Could not calculate the install descriptor's SHA-256: ${digest.error.message}`);
  if (!/^[0-9a-f]{64}$/.test(digest.value)) return failure("The host returned an invalid SHA-256 digest for the package.");
  if (signal.aborted) return failure("Packaging was cancelled.");
  const inputState = checkInputState(managedInputPaths);
  if (!inputState.ok) return failure(inputState.message);

  const gameId = deriveGameId(mainFile.bytes, derivePackageIdentity(collected.files));
  const descriptor = {
    schema: 1,
    file: packageName,
    sha256: digest.value,
    size: archive.value.byteLength,
    gameId,
    title: main.gameTitle.trim(),
    version,
  };
  const descriptorBytes = utf8Encode(`${JSON.stringify(descriptor, null, 2)}\n`);
  const decodedDescriptor: unknown = JSON.parse(utf8Decode(descriptorBytes));
  const descriptorFields = ["schema", "file", "sha256", "size", "gameId", "title", "version"];
  if (
    typeof decodedDescriptor !== "object" ||
    decodedDescriptor === null ||
    Object.keys(decodedDescriptor).length !== descriptorFields.length ||
    !descriptorFields.every((field) => Object.hasOwn(decodedDescriptor, field))
  ) {
    return failure("The generated install descriptor did not match the seven-field contract.");
  }
  return {
    ok: true,
    value: {
      package: { fileName: packageName, bytes: archive.value },
      descriptor: { fileName: `${packageName}.json`, bytes: descriptorBytes },
      includedFiles: collected.files.map(({ path }) => path),
      excludedFiles: collected.excludedFiles,
    },
  };
}
