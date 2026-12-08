import { decodeTexture, utf8Decode, utf8Encode, type DecodedTexture } from "@tk-reawakened/core";
import { documentId, foldId, readAssetPack, readScene, readTile, readTileset, type NativeTile, type NativeTileSample, type Scene, type Tileset } from "@tk-reawakened/native-data";
import { platformError, type FileSystemService, type ReadSignal } from "@tk-reawakened/platform-services";
import { buildScene, type SceneBuildResult } from "./scene-build.ts";
import { previewBuiltScene, type SceneBuildPreview } from "./scene-build-preview.ts";
import type { BoardPreviewOptions, PreviewStorage } from "./board-preview.ts";
import type { SceneBuildCheck, SceneBuildOutput, SceneBuildProvenance, SceneBuildWriteResult } from "./scene-build-ownership.ts";
import { declaredProjectLayoutOfMainFromBytes, projectLayoutForDocumentPath, projectLayoutOwnerForDocumentPath, type ProjectLayoutOwner } from "./reserved-folders.ts";
import type { TerrainScenePack } from "./scene-pack-placements.ts";
import { sha256Hex } from "./document-history.ts";
import { inspectTerrainRoles, type TerrainRoleReport } from "./terrain-matcher.ts";
import { prepareManagedArtworkSource } from "./artwork-source-preview.ts";
import { createSceneManagedArtwork } from "./scene-managed-artwork.ts";
import type { SceneInputStateCheck } from "./scene-input-state.ts";

type ProjectFs = Pick<FileSystemService, "list" | "read" | "listProject" | "readProjectBounded">;
type Ownership = {
  readonly check: (scene: string, outputs: readonly SceneBuildOutput[]) => Promise<{ readonly ok: true; readonly check: SceneBuildCheck } | { readonly ok: false; readonly message: string }>;
  readonly write: (review: SceneBuildCheck, outputs: readonly SceneBuildOutput[], authorizedPaths?: readonly string[], verifyInputs?: () => Promise<Verification>, checkPublication?: (() => Verification) | null) => Promise<SceneBuildWriteResult>;
};
type Problem = { readonly path: string; readonly message: string };
type Built = Extract<SceneBuildResult, { readonly ok: true }>;
type InventoryWithFiles = {
  readonly ok: true;
  readonly scenePath: string;
  readonly tilesets: ReadonlyMap<string, Tileset>;
  readonly files: ReadonlyMap<string, string>;
  readonly nativeTiles: ReadonlyMap<string, NativeTile>;
  readonly ownsGame: (path: string) => boolean;
  readonly projectFolder: string;
  readonly observedMainPaths: ReadonlySet<string>;
};
type InventoryFailure = Extract<TerrainSceneProjectInventory, { readonly ok: false }>;
type ManagedTileSample = Extract<NativeTileSample, { readonly source: string }>;
type ManagedFileFingerprint = { readonly path: string; readonly sha256: string; readonly byteLength: number };
type ManagedRegionCheck = { readonly ok: true } | { readonly ok: false; readonly message: string };
type ManagedEvidence =
  | { readonly ok: true; readonly path: string; readonly digest: string; readonly regions: ReadonlyMap<string, ManagedRegionCheck> }
  | { readonly ok: false; readonly message: string };
type ManagedDiscovery =
  | { readonly ok: true; readonly sources: ReadonlyMap<string, ManagedEvidence>; readonly files: ReadonlyMap<string, ManagedFileFingerprint> }
  | { readonly ok: false; readonly path: string; readonly message: string };
type ManagedDiscoveryFailure = Extract<ManagedDiscovery, { readonly ok: false }>;

/** The tilesets the scene view offers: each native terrain with the rule coverage its own matcher reports. */
export type TerrainSceneTileset = {
  readonly path: string;
  /**
   * Everything in the tileset document a build reads from it - the tiles, every terrain's full recipe (outside policy, seed,
   * variant weights, rules) and the output binding. Two reads with the same roles but another seed or weight differ here,
   * so a preview built from the earlier one is not shown as current.
   */
  readonly revision: string;
  readonly terrains: readonly { readonly id: string; readonly label: string; readonly roles: TerrainRoleReport }[];
};

/** Describe each tileset's terrains and source content for the scene view's current-preview gate. */
export function terrainSceneTilesets(tilesets: ReadonlyMap<string, Tileset>, contentRevisions?: ReadonlyMap<string, string>): readonly TerrainSceneTileset[] {
  return [...tilesets].map(([path, tileset]) => ({
    path,
    revision: contentRevisions?.get(path) ?? JSON.stringify(tileset),
    terrains: (tileset.terrains ?? []).map((terrain) => ({ id: terrain.id, label: terrain.name, roles: inspectTerrainRoles(terrain) })),
  }));
}

/** What a scene view shows from one inventory read; a failed read shows nothing as current and says why. */
export type TerrainSceneAssetsData = {
  readonly tilesets: readonly TerrainSceneTileset[];
  readonly assetTiles: readonly { readonly label: string; readonly tile: { readonly tile: string } }[];
  readonly packs: readonly TerrainScenePack[];
  readonly problems: readonly string[];
};

export function terrainSceneAssets(inventory: TerrainSceneProjectInventory): TerrainSceneAssetsData {
  if (!inventory.ok) {
    // The older roles are not kept on screen as if they were still the recipe: a failed read clears them.
    return { tilesets: [], assetTiles: [], packs: [], problems: inventory.problems.map(({ path, message }) => `${path}: ${message}`) };
  }
  return {
    tilesets: terrainSceneTilesets(inventory.tilesets, inventory.contentRevisions ?? undefined),
    assetTiles: inventory.tiles.map((tile) => ({ label: tile, tile: { tile } })),
    packs: inventory.packs,
    problems: [],
  };
}

export type TerrainSceneProjectInventory =
  | { readonly ok: true; readonly tilesets: ReadonlyMap<string, Tileset>; readonly tiles: readonly string[]; readonly packs: readonly TerrainScenePack[]; readonly packProblems: readonly Problem[]; readonly contentRevisions: ReadonlyMap<string, string> | null }
  | { readonly ok: false; readonly problems: readonly Problem[] };
export type TerrainSceneProjectPreparation =
  | (CompiledSceneProject & { readonly check: SceneBuildCheck })
  | { readonly ok: false; readonly problems: readonly Problem[] };

const identity = (path: string): string => foldId(documentId(path));
const safePath = (path: string): boolean => path.length > 0 && !path.startsWith("/") && !path.includes("\\") && !/^[A-Za-z]:/.test(path) && !/[\u0000-\u001f\u007f]/.test(path) && path.split("/").every((part) => part !== "" && part !== "." && part !== "..");
const message = (error: unknown): string => error instanceof Error ? error.message : String(error);
const assertActive = (signal: ReadSignal): void => { if (signal.aborted) throw new Error("Scene build was cancelled."); };
const inventoryFailure = (path: string, error: unknown): InventoryFailure => ({ ok: false, problems: [{ path, message: message(error) }] });

type InventoryPaths = { readonly ok: true; readonly files: ReadonlyMap<string, string> };

async function projectFiles(fs: ProjectFs, signal: ReadSignal): Promise<InventoryPaths | InventoryFailure> {
  const files = new Map<string, string>();
  const pending = [""];
  while (pending.length > 0) {
    assertActive(signal);
    const folder = pending.pop()!;
    const listing = await fs.list(folder);
    assertActive(signal);
    if (!listing.ok) return { ok: false, problems: [{ path: folder, message: `Cannot inventory project: ${listing.error.message}` }] };
    for (const entry of listing.value) {
      if (!safePath(entry.name) || entry.name.includes("/")) return { ok: false, problems: [{ path: folder, message: "The project contains an unsafe directory entry." }] };
      const path = folder === "" ? entry.name : `${folder}/${entry.name}`;
      if (entry.kind === "link") return { ok: false, problems: [{ path, message: "Cannot safely inventory a symbolic link." }] };
      if (entry.kind === "directory") pending.push(path);
      else {
        const key = identity(path);
        const previous = files.get(key);
        if (previous !== undefined) return { ok: false, problems: [{ path, message: `Project path collides with ${previous}.` }] };
        files.set(key, path);
      }
    }
  }
  return { ok: true, files };
}

/** Inventory the build's tileset and standalone tile inputs. Packs are read only when a scene uses them. */
async function inventory(fs: ProjectFs, scenePath: string, readFile: (path: string) => Promise<Uint8Array>, signal: ReadSignal): Promise<InventoryWithFiles | InventoryFailure> {
  const project = await projectFiles(fs, signal);
  if (!project.ok) return project;
  const { files } = project;
  const actualScenePath = files.get(identity(scenePath)) ?? scenePath;
  const mainPaths = new Set<string>();
  const owners: ProjectLayoutOwner[] = [];
  try {
    for (const path of files.values()) {
      if (!/\.gam$/i.test(path)) continue;
      mainPaths.add(identity(path));
      assertActive(signal);
      const layout = await declaredProjectLayoutOfMainFromBytes(fs, await readFile(path), path);
      assertActive(signal);
      if (layout !== null) owners.push({ mainPath: path, layout });
    }
  } catch (error) { return inventoryFailure(scenePath, `Cannot resolve declared game ownership: ${message(error)}`); }
  const sceneOwner = owners.length === 0 ? null : projectLayoutOwnerForDocumentPath(actualScenePath, owners);
  if (owners.length > 0 && sceneOwner === null) return inventoryFailure(scenePath, "Cannot resolve one declared game owner for this scene.");
  const projectFolder = sceneOwner?.layout.projectFolder ?? projectLayoutForDocumentPath(actualScenePath).projectFolder;
  const ownsGame = (path: string): boolean => {
    if (owners.length > 0) return projectLayoutOwnerForDocumentPath(path, owners)?.mainPath === sceneOwner?.mainPath;
    const nativeLayout = projectLayoutForDocumentPath(path).projectFolder;
    if (nativeLayout !== "") return identity(nativeLayout) === identity(projectFolder);
    if (projectFolder !== "") return identity(path).startsWith(`${identity(projectFolder)}/`);
    return !/^Game\/[^/]+(?:\/|$)/i.test(path);
  };
  const tilesets = new Map<string, Tileset>();
  const nativeTiles = new Map<string, NativeTile>();
  const problems: Problem[] = [];
  for (const path of [...files.values()].sort()) {
    assertActive(signal);
    const key = identity(path);
    if (!key.endsWith(".tkrtle") && !key.endsWith(".tkrtst")) continue;
    if (key.endsWith(".tkrtst") && !ownsGame(path)) continue;
    try {
      const text = utf8Decode(await readFile(path));
      assertActive(signal);
      if (key.endsWith(".tkrtle")) {
        const parsed = readTile(text);
        if (parsed.ok) nativeTiles.set(path, parsed.tile);
        else for (const problem of parsed.problems) problems.push({ path, message: `${problem.path}: ${problem.message}` });
        continue;
      }
      const parsed = readTileset(text);
      if (parsed.ok) tilesets.set(path, parsed.tileset);
      else for (const problem of parsed.problems) problems.push({ path, message: `${problem.path}: ${problem.message}` });
    } catch (error) { problems.push({ path, message: `Cannot read native document: ${message(error)}` }); }
  }
  return problems.length > 0 ? { ok: false, problems } : {
    ok: true, scenePath: actualScenePath, tilesets, files, nativeTiles, ownsGame, projectFolder,
    observedMainPaths: mainPaths,
  };
}
function fingerprintedManagedFs(fs: ProjectFs, fingerprints: ReadonlyMap<string, ManagedFileFingerprint>, onFailure: ((failure: ManagedDiscoveryFailure) => void) | null): Pick<ProjectFs, "listProject" | "readProjectBounded"> {
  return {
    listProject: (projectId, path) => fs.listProject(projectId, path),
    async readProjectBounded(projectId, path, requestedLimit, signal) {
      const fingerprint = fingerprints.get(identity(path));
      if (fingerprint !== undefined && requestedLimit < fingerprint.byteLength) return platformError("unavailable", `${fingerprint.path} exceeds the remaining managed artwork read limit.`);
      const limit = fingerprint === undefined ? requestedLimit : fingerprint.byteLength;
      const read = await fs.readProjectBounded(projectId, path, limit, signal);
      if (fingerprint === undefined) return read;
      if (!read.ok) {
        onFailure?.({ ok: false, path: fingerprint.path, message: read.error.message });
        return read;
      }
      if (read.value.byteLength !== fingerprint.byteLength || await sha256Hex(read.value) !== fingerprint.sha256) {
        const message = `${fingerprint.path} changed while preparing managed artwork. Build again.`;
        onFailure?.({ ok: false, path: fingerprint.path, message });
        return platformError("unavailable", message);
      }
      return read;
    },
  };
}

async function discoverManagedEvidence(options: ProjectBuildInputs, project: InventoryWithFiles, requiredSources: ReadonlyMap<string, ReadonlySet<string>>): Promise<ManagedDiscovery> {
  const { fs, projectId, signal } = options;
  const samplesBySource = new Map<string, { path: string; samples: ManagedTileSample[] }>();
  for (const tile of project.nativeTiles.values()) {
    const samples: readonly NativeTileSample[] = tile.visual.sample === undefined ? tile.visual.cels.map(({ sample }) => sample) : [tile.visual.sample];
    for (const sample of samples) {
      if (!("source" in sample)) continue;
      const key = identity(sample.source);
      const record = samplesBySource.get(key) ?? { path: sample.source, samples: [] };
      record.samples.push(sample);
      samplesBySource.set(key, record);
    }
  }
  const sources = new Map<string, ManagedEvidence>();
  const files = new Map<string, ManagedFileFingerprint>();
  const requiredInputs = new Set<string>();
  const requiredState: { failure: ManagedDiscoveryFailure | null } = { failure: null };
  const managedFs = fingerprintedManagedFs(fs, files, (failure) => {
    if (requiredInputs.has(identity(failure.path))) requiredState.failure ??= failure;
  });
  for (const [key, entry] of [...samplesBySource].sort(([left], [right]) => Number(requiredSources.has(right)) - Number(requiredSources.has(left)) || (left < right ? -1 : left > right ? 1 : 0))) {
    assertActive(signal);
    const prepared = await prepareManagedArtworkSource({ fs: managedFs, projectId, signal, sourcePath: entry.path });
    assertActive(signal);
    if (requiredState.failure !== null) return requiredState.failure;
    if (!prepared.ok) {
      sources.set(key, prepared);
      if (requiredSources.has(key)) return { ok: false, path: entry.path, message: prepared.message };
      continue;
    }
    let conflict: string | null = null;
    for (const [path, input] of prepared.inputs) {
      const fileKey = identity(path);
      const previous = files.get(fileKey);
      if (previous !== undefined && (previous.sha256 !== input.sha256 || previous.byteLength !== input.byteLength)) {
        conflict = `${path} changed while discovering managed artwork. Build again.`;
        break;
      }
      if (previous === undefined) files.set(fileKey, { path, sha256: input.sha256, byteLength: input.byteLength });
      if (requiredSources.has(key)) requiredInputs.add(fileKey);
    }
    if (conflict !== null) {
      sources.set(key, { ok: false, message: conflict });
      if (requiredSources.has(key)) return { ok: false, path: entry.path, message: conflict };
      continue;
    }
    const regions = new Map<string, ManagedRegionCheck>();
    for (const sample of entry.samples) {
      const regionKey = `${sample.frame}\0${sample.region}`;
      const resolved = prepared.resolveRegion(sample.frame, sample.region);
      if (!resolved.ok && requiredSources.get(key)?.has(regionKey)) return { ok: false, path: entry.path, message: resolved.message };
      regions.set(regionKey, resolved.ok ? { ok: true } : { ok: false, message: resolved.message });
    }
    sources.set(key, {
      ok: true,
      path: prepared.sourcePath,
      digest: await sha256Hex(utf8Encode(JSON.stringify([...prepared.inputs].map(([path, input]) => [path, input.sha256]).sort(([left], [right]) => left! < right! ? -1 : left! > right! ? 1 : 0)))),
      regions,
    });
  }
  return { ok: true, sources, files };
}

async function tilesetContentRevisions(options: ProjectBuildInputs, project: InventoryWithFiles, usedTilesets: ReadonlySet<string>, discovery: Extract<ManagedDiscovery, { readonly ok: true }>): Promise<{ readonly ok: true; readonly revisions: ReadonlyMap<string, string> } | InventoryFailure> {
  const { fs, signal } = options;
  const { sources: managedRevisions, files: managedFiles } = discovery;
  const sampleHashes = new Map<string, string>();
  const revisions = new Map<string, string>();
  for (const [tilesetPath, tileset] of project.tilesets) {
    const usedByScene = usedTilesets.has(identity(tilesetPath));
    const tileInputs: unknown[] = [];
    for (const { tile: reference } of tileset.tiles) {
      const tilePath = project.files.get(identity(reference));
      const nativeTile = tilePath === undefined ? null : project.nativeTiles.get(tilePath) ?? null;
      const samples: readonly NativeTileSample[] = nativeTile === null ? []
        : nativeTile.visual.sample !== undefined ? [nativeTile.visual.sample]
          : nativeTile.visual.cels.map(({ sample }) => sample);
      const sampleFiles: [string, string][] = [];
      for (const sample of samples) {
        assertActive(signal);
        if ("source" in sample) {
          const revision = managedRevisions.get(identity(sample.source)) ?? { ok: false as const, message: "Managed artwork was not discovered." };
          if (!revision.ok) {
            if (usedByScene) return inventoryFailure(sample.source, revision.message);
            sampleFiles.push([sample.source, `unreadable:${revision.message}`]);
            continue;
          }
          const selected = revision.regions.get(`${sample.frame}\0${sample.region}`) ?? { ok: false as const, message: "Artwork region is unavailable." };
          if (!selected.ok) {
            if (usedByScene) return inventoryFailure(sample.source, selected.message);
            sampleFiles.push([sample.source, `unreadable:${selected.message}`]);
          } else sampleFiles.push([revision.path, revision.digest]);
          continue;
        }
        const referencePath = sample.file;
        const samplePath = project.files.get(identity(referencePath));
        if (samplePath === undefined) {
          if (usedByScene) return inventoryFailure(referencePath, "Tile sample source does not exist in the project.");
          sampleFiles.push([referencePath, "missing"]);
          continue;
        }
        let digest = sampleHashes.get(samplePath);
        if (digest?.startsWith("unreadable:") && usedByScene) return inventoryFailure(samplePath, `Cannot read tile sample source: ${digest.slice("unreadable:".length)}`);
        if (digest === undefined) {
          try {
            const managed = managedFiles.get(identity(samplePath));
            if (managed === undefined) digest = await sha256Hex(await readProjectFile(fs, samplePath));
            else {
              const read = await fs.readProjectBounded(options.projectId, managed.path, managed.byteLength, signal);
              assertActive(signal);
              if (!read.ok) throw new Error(read.error.message);
              if (read.value.byteLength !== managed.byteLength || await sha256Hex(read.value) !== managed.sha256) throw new Error(`${managed.path} changed while reading managed artwork.`);
              digest = managed.sha256;
            }
          } catch (error) {
            if (usedByScene) return inventoryFailure(samplePath, `Cannot read tile sample source: ${message(error)}`);
            digest = `unreadable:${message(error)}`;
          }
          sampleHashes.set(samplePath, digest);
        }
        sampleFiles.push([samplePath, digest]);
      }
      tileInputs.push([reference, nativeTile, sampleFiles]);
    }
    revisions.set(tilesetPath, await sha256Hex(utf8Encode(JSON.stringify([tileset, tileInputs]))));
  }
  return { ok: true, revisions };
}


/**
 * Browse the packs this scene can use without turning a broken pack into a build dependency: the
 * packs in this game, plus any pack the saved or current scene already names, even in another game.
 * A pack that is only reachable through a placement is marked `external`, so the picker can resolve
 * and open it without offering it as a new authoring choice.
 */
export async function loadTerrainSceneProjectInventory(options: ProjectBuildInputs): Promise<TerrainSceneProjectInventory> {
  const request = captureBuildInputs(options);
  try {
    assertActive(request.signal);
    const result = await inventoryForScene(request);
    assertActive(request.signal);
    return result;
  } catch (error) { return inventoryFailure(request.scenePath, error); }
}

function sceneUsedTilesets(scene: Scene | null, project: InventoryWithFiles): Set<string> {
  const usedTilesets = new Set<string>();
  if (scene === null) return usedTilesets;
  const owners = new Map<string, string[]>();
  const tilesetsByIdentity = new Map<string, Tileset>();
  for (const [path, tileset] of project.tilesets) {
    const pathKey = identity(path);
    if (!tilesetsByIdentity.has(pathKey)) tilesetsByIdentity.set(pathKey, tileset);
    for (const member of tileset.tiles) {
      const key = identity(member.tile);
      const matches = owners.get(key) ?? [];
      if (!matches.includes(path)) matches.push(path);
      owners.set(key, matches);
    }
  }
  const useOwnedTile = (reference: { readonly tile?: string }): void => {
    if (reference.tile === undefined) return;
    const matches = owners.get(identity(reference.tile)) ?? [];
    if (matches.length === 1) usedTilesets.add(identity(matches[0]!));
  };
  for (const entry of scene.tilePalette ?? []) useOwnedTile(entry);
  for (const override of scene.tileOverrides ?? []) useOwnedTile(override.tile);
  for (const floor of scene.floors) for (const reference of floor.boundarySources?.walkableTiles ?? []) useOwnedTile(reference);
  for (const region of scene.terrainRegions ?? []) {
    const key = identity(region.terrain.tileset);
    const recipe = tilesetsByIdentity.get(key)?.terrains?.find((candidate) => candidate.id === region.terrain.terrain);
    if (recipe?.resolver.provider === "builtin" && recipe.resolver.id === "neighbour-match" && (recipe.resolver.version === "1.0.0" || recipe.resolver.version === "1.1.0") && (recipe.neighbours !== "blob-8-exact" || recipe.resolver.version === "1.1.0")) usedTilesets.add(key);
  }
  return usedTilesets;
}
function managedSourcesInTilesets(project: InventoryWithFiles, usedTilesets: ReadonlySet<string>): Map<string, Set<string>> {
  const sources = new Map<string, Set<string>>();
  for (const [path, tileset] of project.tilesets) {
    if (!usedTilesets.has(identity(path))) continue;
    for (const member of tileset.tiles) {
      const tilePath = project.files.get(identity(member.tile));
      const tile = tilePath === undefined ? null : project.nativeTiles.get(tilePath) ?? null;
      const samples: readonly NativeTileSample[] = tile === null ? [] : tile.visual.sample === undefined ? tile.visual.cels.map(({ sample }) => sample) : [tile.visual.sample];
      for (const sample of samples) {
        if (!("source" in sample)) continue;
        const key = identity(sample.source);
        let regions = sources.get(key);
        if (regions === undefined) { regions = new Set(); sources.set(key, regions); }
        regions.add(`${sample.frame}\0${sample.region}`);
      }
    }
  }
  return sources;
}

async function inventoryForScene(options: ProjectBuildInputs): Promise<TerrainSceneProjectInventory> {
  const { fs, signal, scenePath, sceneText } = options;
  const result = await inventory(fs, scenePath, (path) => readProjectFile(fs, path), signal);
  if (!result.ok) return result;
  let text = sceneText;
  if (text === undefined) {
    try { text = utf8Decode(await readProjectFile(fs, result.scenePath)); }
    catch { text = undefined; }
  }
  assertActive(signal);
  const parsedScene = text === undefined ? null : readScene(text);
  const usedTilesets = sceneUsedTilesets(parsedScene?.ok ? parsedScene.scene : null, result);
  const discovery = await discoverManagedEvidence(options, result, managedSourcesInTilesets(result, usedTilesets));
  if (!discovery.ok) return inventoryFailure(discovery.path, discovery.message);
  const content = await tilesetContentRevisions(options, result, usedTilesets, discovery);
  if (!content.ok) return content;
  const members = new Set([...result.tilesets.values()].flatMap(({ tiles }) => tiles.map(({ tile }) => identity(tile))));
  const references = new Set<string>();
  if (parsedScene?.ok) for (const placement of parsedScene.scene.placedPacks ?? []) references.add(identity(placement.pack));
  const packs: TerrainScenePack[] = [];
  const packProblems: Problem[] = [];
  const sourceHashes = new Map<string, string>();
  for (const path of [...result.files.values()].sort()) {
    const key = identity(path);
    if (!key.endsWith(".tkrpack")) continue;
    const ownGame = result.ownsGame(path);
    if (!ownGame && !references.has(key)) continue;
    try {
      const bytes = await readProjectFile(fs, path);
      const parsed = readAssetPack(utf8Decode(bytes));
      if (parsed.ok) {
        const { name, projection, assets, sources } = parsed.assetPack;
        const sourceRevisions: [string, string][] = [];
        for (const source of sources) {
          const sourcePath = result.files.get(identity(source.file));
          if (sourcePath === undefined) {
            sourceRevisions.push([source.file, "missing"]);
            continue;
          }
          let digest = sourceHashes.get(sourcePath);
          if (digest === undefined) {
            try {
              const managed = discovery.files.get(identity(sourcePath));
              if (managed === undefined) digest = await sha256Hex(await readProjectFile(fs, sourcePath));
              else {
                const read = await fs.readProjectBounded(options.projectId, managed.path, managed.byteLength, signal);
                assertActive(signal);
                if (!read.ok) throw new Error(read.error.message);
                if (read.value.byteLength !== managed.byteLength || await sha256Hex(read.value) !== managed.sha256) throw new Error(`${managed.path} changed while reading managed artwork.`);
                digest = managed.sha256;
              }
            } catch (error) { assertActive(signal); digest = `unreadable:${message(error)}`; }
            sourceHashes.set(sourcePath, digest);
          }
          sourceRevisions.push([sourcePath, digest]);
        }
        const revision = await sha256Hex(utf8Encode(JSON.stringify([await sha256Hex(bytes), sourceRevisions])));
        packs.push({ path, name, projection, revision, ...(ownGame ? {} : { external: true }), assets: assets.map(({ id, name, kind, anchor }) => ({ id, name, kind, anchor })) });
      } else {
        for (const problem of parsed.problems) packProblems.push({ path, message: `${problem.path}: ${problem.message}` });
      }
    } catch (error) { packProblems.push({ path, message: `Cannot read native document: ${message(error)}` }); }
  }
  return { ok: true, tilesets: result.tilesets, tiles: [...result.nativeTiles.keys()].filter((path) => members.has(identity(path))), packs, packProblems, contentRevisions: content.revisions };
}

type ProjectBuildInputs = {
  readonly fs: ProjectFs;
  readonly projectId: string;
  readonly signal: ReadSignal;
  readonly checkInputState: SceneInputStateCheck | null;
  readonly scenePath: string;
  readonly sceneText?: string;
};
function captureBuildInputs(options: ProjectBuildInputs): ProjectBuildInputs {
  const { fs, projectId, signal, checkInputState, scenePath, sceneText } = options;
  return { fs, projectId, signal, checkInputState, scenePath, ...(sceneText === undefined ? {} : { sceneText }) };
}
type SceneBuildInput = { readonly sha256: string; readonly byteLength: number; readonly readLimit: number | null };
type Verification = { readonly ok: true } | { readonly ok: false; readonly message: string };
type CompiledSceneProject = {
  readonly ok: true;
  readonly scenePath: string;
  readonly scene: Scene;
  readonly projectFolder: string;
  readonly authoringInputs: ReadonlySet<string>;
  readonly built: Built;
  readonly inputs: ReadonlyMap<string, SceneBuildInput>;
  readonly files: ReadonlyMap<string, string>;
  readonly verifyInputs: () => Promise<Verification>;
  readonly checkPublication: () => Verification;
};

export function sameSceneBuildBytes(left: Uint8Array, right: Uint8Array): boolean {
  return left.byteLength === right.byteLength && left.every((byte, index) => byte === right[index]);
}

async function readProjectFile(fs: ProjectFs, path: string): Promise<Uint8Array> {
  const read = await fs.read(path);
  if (!read.ok) throw new Error(read.error.message);
  return read.value;
}

export async function compileSceneProject(options: ProjectBuildInputs): Promise<CompiledSceneProject | InventoryFailure> {
  const request = captureBuildInputs(options);
  try {
    assertActive(request.signal);
    const result = await compileSceneRequest(request);
    assertActive(request.signal);
    return result;
  } catch (error) { return inventoryFailure(request.scenePath, error); }
}

async function compileSceneRequest(options: ProjectBuildInputs): Promise<CompiledSceneProject | InventoryFailure> {
  const { fs, projectId, signal, checkInputState, scenePath, sceneText } = options;
  if (!safePath(scenePath)) return inventoryFailure(scenePath, "Scene path must be project-relative.");
  const inputs = new Map<string, SceneBuildInput>();
  const readCache = new Map<string, Uint8Array>();
  const managedBounds = new Map<string, { readonly path: string; readonly sha256: string; readonly byteLength: number }>();
  const observe = async (path: string): Promise<Uint8Array> => {
    assertActive(signal);
    const managed = managedBounds.get(identity(path));
    if (managed !== undefined) {
      const read = await fs.readProjectBounded(projectId, managed.path, managed.byteLength, signal);
      assertActive(signal);
      if (!read.ok) throw new Error(read.error.message);
      if (read.value.byteLength !== managed.byteLength || await sha256Hex(read.value) !== managed.sha256) {
        throw new Error(`${managed.path} changed while resolving managed artwork. Build again.`);
      }
      inputs.set(managed.path, { sha256: managed.sha256, byteLength: managed.byteLength, readLimit: managed.byteLength });
      return read.value;
    }
    const present = readCache.get(path);
    if (present !== undefined) return present;
    const bytes = await readProjectFile(fs, path);
    assertActive(signal);
    const sha256 = await sha256Hex(bytes);
    assertActive(signal);
    inputs.set(path, { sha256, byteLength: bytes.byteLength, readLimit: null });
    readCache.set(path, bytes);
    return bytes;
  };
  const project = await inventory(fs, scenePath, observe, signal);
  if (!project.ok) return project;
  const { scenePath: actualScenePath, projectFolder } = project;
  const text = sceneText ?? utf8Decode(await observe(actualScenePath));
  if (sceneText !== undefined) {
    const bytes = utf8Encode(sceneText);
    inputs.set(actualScenePath, { sha256: await sha256Hex(bytes), byteLength: bytes.byteLength, readLimit: null });
  }
  assertActive(signal);
  const parsed = readScene(text);
  if (!parsed.ok) return { ok: false, problems: parsed.problems.map((problem) => ({ path: scenePath, message: `${problem.path}: ${problem.message}` })) };
  if ((parsed.scene.placedPacks?.length ?? 0) > 0) {
    const usedTilesets = sceneUsedTilesets(parsed.scene, project);
    const discovery = await discoverManagedEvidence(options, project, managedSourcesInTilesets(project, usedTilesets));
    assertActive(signal);
    if (!discovery.ok) return inventoryFailure(discovery.path, discovery.message);
    for (const [key, input] of discovery.files) {
      if (!managedBounds.has(key)) managedBounds.set(key, input);
    }
  }
  const images = new Map<string, DecodedTexture>();
  const managed = createSceneManagedArtwork({ fs: fingerprintedManagedFs(fs, managedBounds, null), projectId, signal, checkInputState });
  const sceneDependencies = new Set<string>([actualScenePath]);
  const readFile = async (path: string): Promise<Uint8Array> => {
    const canonical = documentId(path);
    if (!safePath(canonical)) throw new Error(`Invalid project path ${path}.`);
    const actual = project.files.get(identity(canonical));
    if (actual === undefined) throw new Error(`File ${path} was not found in the project.`);
    return observe(actual);
  };
  const readSceneDependency = async (path: string): Promise<Uint8Array> => {
    const bytes = await readFile(path);
    sceneDependencies.add(project.files.get(identity(path))!);
    return bytes;
  };
  const built = await buildScene({
    scene: parsed.scene,
    scenePath: actualScenePath,
    projectFolder,
    async resolvePack(path) {
      const result = readAssetPack(utf8Decode(await readSceneDependency(path)));
      if (!result.ok) throw new Error(`${path}: ${result.problems.map((problem) => `${problem.path}: ${problem.message}`).join("; ")}`);
      return result.assetPack;
    },
    readSource: async (path) => project.files.has(identity(path)) ? readSceneDependency(path) : null,
    terrain: {
      tilesets: project.tilesets,
      loadTile: async (path) => project.nativeTiles.get(project.files.get(identity(path)) ?? "") ?? null,
      async resolveCrop(sample) {
        assertActive(signal);
        if ("source" in sample) {
          const crop = await managed.crop(sample);
          for (const [path, input] of managed.inputs) {
            const key = identity(path);
            const discovered = managedBounds.get(key);
            if (discovered !== undefined && (discovered.sha256 !== input.sha256 || discovered.byteLength !== input.byteLength)) {
              throw new Error(`${path} changed while resolving managed artwork. Build again.`);
            }
            if (discovered === undefined) managedBounds.set(key, { path, sha256: input.sha256, byteLength: input.byteLength });
          }
          return crop;
        }
        const key = identity(sample.file);
        let image = images.get(key);
        if (image === undefined) {
          const actual = project.files.get(key);
          if (actual === undefined) throw new Error(`File ${sample.file} was not found in the project.`);
          const bytes = await readFile(sample.file);
          if (bytes.length >= 4 && bytes[0] === 71 && bytes[1] === 73 && bytes[2] === 70 && bytes[3] === 56) throw new Error(`GIF frame selection is not specified for ${sample.file}.`);
          const decoded = decodeTexture(bytes, sample.file);
          if (!decoded.ok) throw new Error(`Cannot decode ${sample.file}: ${decoded.error.message}`);
          if (decoded.warnings.length > 0) throw new Error(`Cannot decode ${sample.file} without warnings: ${decoded.warnings.join("; ")}`);
          image = decoded.value;
          images.set(key, image);
        }
        return { image, rect: sample.rect };
      },
    },
  });
  managed.release();
  images.clear();
  readCache.clear();
  if (!built.ok) return built;
  for (const [path, input] of managed.inputs) {
    const discovered = managedBounds.get(identity(path));
    if (discovered !== undefined && (discovered.sha256 !== input.sha256 || discovered.byteLength !== input.byteLength)) {
      return inventoryFailure(path, "Input changed while resolving managed artwork. Build again.");
    }
    const previous = inputs.get(path);
    if (previous !== undefined && previous.sha256 !== input.sha256) return inventoryFailure(path, "Input changed while resolving scene artwork. Build again.");
    inputs.set(path, { sha256: input.sha256, byteLength: input.byteLength, readLimit: input.byteLength });
  }
  const observedInputIdentities = new Set([...inputs.keys()].map(identity));
  for (const output of built.outputs) {
    if (observedInputIdentities.has(identity(output.path))) return inventoryFailure(output.path, "A generated output would overwrite a build input.");
  }

  const provenance = (binding: string, dependencies: ReadonlySet<string>): SceneBuildProvenance => ({
    generator: "native-scene", version: "1", binding,
    inputs: [...dependencies].sort().map((path) => {
      const input = inputs.get(path)!;
      return { path, sha256: input.sha256, byteLength: input.byteLength };
    }),
  });
  const producerProvenance = new Map<string, SceneBuildProvenance | null>();
  for (const output of built.outputs) {
    const producer = output.producer;
    if (producer === undefined || producerProvenance.has(producer)) continue;
    const tileset = project.tilesets.get(producer)!;
    const dependencies = new Set<string>([producer]);
    let hasManagedInput = false;
    for (const member of tileset.tiles) {
      const path = project.files.get(identity(member.tile))!;
      dependencies.add(path);
      const tile = project.nativeTiles.get(path)!;
      const samples = tile.visual.sample === undefined ? tile.visual.cels.map(({ sample }) => sample) : [tile.visual.sample];
      for (const sample of samples) {
        if ("source" in sample) {
          hasManagedInput = true;
          for (const input of managed.sources.get(identity(sample.source))!.keys()) dependencies.add(input);
        } else dependencies.add(project.files.get(identity(sample.file))!);
      }
    }
    for (const path of dependencies) sceneDependencies.add(path);
    producerProvenance.set(producer, hasManagedInput ? provenance(JSON.stringify(tileset.outputBinding), dependencies) : null);
  }
  const sceneProvenance = managed.sources.size === 0 ? null : provenance(JSON.stringify({
    scene: actualScenePath, outputs: built.outputs.filter((output) => output.producer === undefined).map(({ path }) => path).sort(),
  }), sceneDependencies);
  const checkPublication = (): Verification => {
    if (signal.aborted) return { ok: false, message: "Scene build was cancelled." };
    return checkInputState === null ? { ok: true } : checkInputState(sceneDependencies);
  };
  const authoring = checkPublication();
  if (!authoring.ok) return inventoryFailure(scenePath, authoring.message);
  const preparedBuild: Built = {
    ...built,
    outputs: built.outputs.map((output) => {
      const inputProvenance = output.producer === undefined ? sceneProvenance : producerProvenance.get(output.producer)!;
      return inputProvenance === null ? output : { ...output, provenance: inputProvenance };
    }),
  };
  return { ok: true, scene: parsed.scene, scenePath: actualScenePath, projectFolder, authoringInputs: sceneDependencies, built: preparedBuild, inputs, files: project.files, checkPublication, async verifyInputs() {
    try {
      assertActive(signal);
      const authoring = checkPublication();
      if (!authoring.ok) return authoring;
      const current = await projectFiles(fs, signal);
      if (!current.ok) return { ok: false, message: current.problems.map((problem) => `${problem.path}: ${problem.message}`).join("; ") };
      const currentMainPaths = new Set([...current.files.keys()].filter((key) => key.endsWith(".gam")));
      if (currentMainPaths.size !== project.observedMainPaths.size ||
          [...currentMainPaths].some((path) => !project.observedMainPaths.has(path))) {
        return { ok: false, message: "Game declarations changed during the build. Save again." };
      }
      for (const [key, path] of current.files) {
        if (key.endsWith(".tkrtst") && project.ownsGame(path) && !project.tilesets.has(path)) {
          return { ok: false, message: `Tileset ${path} was added or renamed during the build. Save again.` };
        }
      }
      for (const [path, expected] of inputs) {
        assertActive(signal);
        const read = expected.readLimit === null ? await fs.read(path) : await fs.readProjectBounded(projectId, path, expected.readLimit, signal);
        assertActive(signal);
        if (current.files.get(identity(path)) !== path || !read.ok || (expected.readLimit !== null && read.value.byteLength !== expected.readLimit) || await sha256Hex(read.value) !== expected.sha256) {
          return { ok: false, message: `${path} changed on disk during the build. Save again.` };
        }
      }
      assertActive(signal);
      return checkPublication();
    } catch (error) { return { ok: false, message: message(error) }; }
  } };
}

/** Prepare the same build as Play and preview, checking destinations before a save can write. */
export async function prepareTerrainSceneProject(options: ProjectBuildInputs & { readonly ownership: Ownership }): Promise<TerrainSceneProjectPreparation> {
  const request = captureBuildInputs(options);
  const { ownership } = options;
  const compiled = await compileSceneProject(request);
  if (!compiled.ok) return compiled;
  const checked = await ownership.check(compiled.scenePath, compiled.built.outputs);
  return checked.ok ? { ...compiled, check: checked.check } : inventoryFailure(request.scenePath, checked.message);
}

/** Render the project build in memory; no ownership check or persistence is needed to verify its picture. */
export async function previewTerrainSceneProject(
  options: ProjectBuildInputs & { readonly fs: ProjectFs & PreviewStorage; readonly projectId: string },
  previewOptions: Omit<BoardPreviewOptions, "root"> = {},
): Promise<SceneBuildPreview> {
  const request = captureBuildInputs(options);
  const { fs } = options;
  const compiled = await compileSceneProject(request);
  if (!compiled.ok) return compiled;
  const preview = await previewBuiltScene(fs, request.projectId, request.scenePath, compiled.built, { projectFolder: compiled.projectFolder }, previewOptions);
  return request.signal.aborted ? inventoryFailure(request.scenePath, "Scene preview was cancelled.") : preview;
}

/** Write only the exact reviewed outputs; conflicts require explicit path authorization. */
export function writePreparedTerrainSceneProject(prepared: Extract<TerrainSceneProjectPreparation, { readonly ok: true }>, ownership: Ownership, authorizedPaths: readonly string[] = []): Promise<SceneBuildWriteResult> {
  return ownership.write(prepared.check, prepared.built.outputs, authorizedPaths, prepared.verifyInputs, prepared.checkPublication);
}
