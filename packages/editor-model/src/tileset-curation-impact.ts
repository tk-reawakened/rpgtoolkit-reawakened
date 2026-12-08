import { BinaryReader, foldPath, readAnimation, readBoard, readTileAnimation, readTileBitmap, readTileset as readLegacyTileset, utf8Decode, classifyImageReference } from "@tk-reawakened/core";
import { documentId, foldId, readScene, readTile, readTileset, type NativeTile, type Scene, type Tileset as NativeTileset } from "@tk-reawakened/native-data";
import { linkFor, referencePath, type ProjectLayout } from "./reserved-folders.ts";
import { sceneTileAnimationNames } from "./scene-tile-slots.ts";


type Snapshot = { readonly path: string; readonly bytes: Uint8Array | null; readonly origin: "saved" | "unsaved"; readonly readProblem: string | null };
type Target = { readonly path: string; readonly before: Uint8Array | null; readonly after: Uint8Array | null };
export type TilesetCurationImpactInput = {
  readonly owner: { readonly mainPath: string; readonly projectFolder: string };
  readonly targets: readonly Target[];
  /** Explicitly reviewed damaged targets whose replacements must pass candidate graph validation. */
  readonly repairPaths: readonly string[];
  /** Caller-authoritative saved and open-document snapshots for exactly this owning game. */
  readonly inventory: { readonly complete: boolean; readonly documents: readonly Snapshot[] };
};
export type CurationUse = { readonly path: string; readonly field: string; readonly index: number | null; readonly reference: string; readonly target: string; readonly tileIndex: number | null; readonly origin: "saved" | "unsaved" };
export type NativeCurationUse = CurationUse & { readonly nativeTile: string | null; readonly ownerTilesets: readonly string[]; readonly generatedSlot: number | null; readonly relation: "tile" | "membership" | "recipe" | "output-slot" };
export type ChangedLegacyIndex = { readonly target: string; readonly index: number; readonly effect: "appearance-changed" | "invalid" };
export type TilesetCurationImpact = {
  readonly knownUses: readonly CurationUse[];
  readonly nativeUses: readonly NativeCurationUse[];
  readonly changedIndices: readonly ChangedLegacyIndex[];
  readonly legacyAppendOnlyTargets: readonly string[];
  readonly generatedOutputs: readonly string[];
  readonly dependentRebuildPaths: readonly string[];
  readonly inventoryProblems: readonly string[];
  readonly documentProblems: readonly { readonly path: string; readonly message: string; readonly origin: "saved" | "unsaved" }[];
  readonly unsupportedFiles: readonly string[];
  readonly nativeGraph: { readonly complete: boolean; readonly problems: readonly string[] };
  readonly dynamicUncertainty: readonly ["RPGCode may construct asset names dynamically; static inventory cannot prove that a tile is unused."];
};

const asciiFold = (path: string): string => foldPath(path.replaceAll("\\", "/"));
const nativeReferencePath = (_layout: ProjectLayout, path: string): string => documentId(path.replaceAll("\\", "/"));
const nativeReferenceFold = (_layout: ProjectLayout, path: string): string => foldId(documentId(path.replaceAll("\\", "/")));
const details = (problems: readonly { readonly message: string }[]): string => problems.map((problem) => problem.message).join("; ");
const pathFor = (layout: ProjectLayout, ref: string): string => referencePath(layout, "tiles", ref);
const insideOwner = (path: string, folder: string): boolean => {
  const base = asciiFold(folder).replace(/^\/+|\/+$/g, "");
  const candidate = asciiFold(path).replace(/^\/+|\/+$/g, "");
  return base === "" || candidate === base || candidate.startsWith(`${base}/`);
};
function decodeLegacyTarget(target: Target): { readonly indices: readonly ChangedLegacyIndex[]; readonly appendedOnly: boolean; readonly problem: string | null } | null {
  if (!/\.(?:tst|iso)$/i.test(target.path)) return null;
  const before = target.before === null ? null : readLegacyTileset(target.before, target.path);
  const after = target.after === null ? null : readLegacyTileset(target.after, target.path);
  if (before !== null && !before.ok) return { indices: [], appendedOnly: false, problem: before.error.message };
  if (after !== null && !after.ok) return { indices: [], appendedOnly: false, problem: after.error.message };
  const oldTiles = before?.ok ? before.value.tiles : [];
  const newTiles = after?.ok ? after.value.tiles : [];
  const indices: ChangedLegacyIndex[] = [];
  for (let index = 1; index <= Math.max(oldTiles.length, newTiles.length); index += 1) {
    const oldTile = oldTiles[index - 1];
    const newTile = newTiles[index - 1];
    if (oldTile === undefined && newTile !== undefined) continue;
    if (newTile === undefined) indices.push({ target: target.path, index, effect: "invalid" });
    else if (oldTile !== undefined && (oldTile.pixels.length !== newTile.pixels.length || oldTile.pixels.some((byte, i) => byte !== newTile.pixels[i]))) indices.push({ target: target.path, index, effect: "appearance-changed" });
  }
  return { indices, appendedOnly: target.before !== null && newTiles.length > oldTiles.length && indices.length === 0, problem: null };
}
function referenceTarget(layout: ProjectLayout, reference: string): { readonly path: string; readonly index: number | null } | null {
  const classified = classifyImageReference(reference);
  if (classified.kind === "tile") return { path: pathFor(layout, classified.tileset), index: classified.index };
  if (classified.kind === "singleTile") return { path: pathFor(layout, classified.path), index: null };
  if (classified.kind === "tileBitmap") return { path: pathFor(layout, classified.path), index: null };
  if (/\.tan$/i.test(reference) || /\.gph$/i.test(reference)) return { path: pathFor(layout, reference), index: null };
  return null;
}

/** Review known legacy and native consumers without changing source bytes, document history, or project state. */
export async function reviewTilesetCurationImpact(input: TilesetCurationImpactInput): Promise<TilesetCurationImpact> {
  const knownUses: CurationUse[] = [];
  const nativeUses: NativeCurationUse[] = [];
  const changedIndices: ChangedLegacyIndex[] = [];
  const legacyAppendOnlyTargets: string[] = [];
  const generatedOutputs = new Set<string>();
  const dependentRebuildPaths = new Set<string>();
  const inventoryProblems: string[] = [];
  const documentProblems: { path: string; message: string; origin: "saved" | "unsaved" }[] = [];
  const unsupportedFiles: string[] = [];
  const nativeGraphProblems: string[] = [];
  const layout: ProjectLayout = { projectFolder: input.owner.projectFolder };
  const inventoryPaths = new Map<string, Snapshot>();
  for (const document of input.inventory.documents) {
    const key = asciiFold(document.path);
    if (!insideOwner(document.path, input.owner.projectFolder) && asciiFold(document.path) !== asciiFold(input.owner.mainPath)) inventoryProblems.push(`${document.path} is outside owning game ${input.owner.projectFolder}.`);
    const previous = inventoryPaths.get(key);
    if (previous !== undefined && previous.path !== document.path) inventoryProblems.push(`${document.path} collides by case/path normalization with ${previous.path}.`);
    else inventoryPaths.set(key, document);
    const ext = document.path.slice(document.path.lastIndexOf(".")).toLowerCase();
    const needsBytes = [".tkrtst", ".tkrtle", ".tkrscn", ".brd", ".tbm", ".anm", ".tan"].includes(ext);
    if (needsBytes && document.readProblem !== null) documentProblems.push({ path: document.path, message: document.readProblem, origin: document.origin });
    else if (needsBytes && document.bytes === null) documentProblems.push({ path: document.path, message: "Snapshot has no bytes and no read failure explanation.", origin: document.origin });
  }
  if (!input.inventory.complete) inventoryProblems.push("The owning game's document inventory is incomplete.");
  const targets = new Map(input.targets.map((target) => [asciiFold(target.path), target]));
  const repairs = new Set(input.repairPaths.map(asciiFold));
  const isRepair = (path: string): boolean => {
    const key = asciiFold(path);
    const target = targets.get(key);
    return repairs.has(key) && target !== undefined && target.after !== null;
  };
  const tilesetsByPath = new Map<string, NativeTileset>();
  const ownerSets = new Map<string, string[]>();
  const tilePaths = new Map<string, NativeTile>();
  const sceneSnapshots: { readonly document: Snapshot; readonly scene: Scene }[] = [];
  const savedTiles = new Map<string, NativeTile>();
  const savedPalettes = new Map<string, { readonly path: string; readonly tileset: NativeTileset }>();
  const savedSnapshotPaths = new Set<string>();
  const repairedSavedTiles = new Set<string>();
  for (const doc of input.inventory.documents) {
    if (doc.bytes === null) continue;
    const ext = doc.path.slice(doc.path.lastIndexOf(".")).toLowerCase();
    if (doc.origin === "saved" && ext === ".tkrtle") {
      const key = nativeReferenceFold(layout, doc.path);
      savedSnapshotPaths.add(key);
      const parsed = readTile(utf8Decode(doc.bytes));
      if (parsed.ok) savedTiles.set(key, parsed.tile);
      else if (isRepair(doc.path)) repairedSavedTiles.add(key);
      else nativeGraphProblems.push(`${doc.path} saved snapshot is invalid.`);
    } else if (doc.origin === "saved" && ext === ".tkrtst") {
      const key = nativeReferenceFold(layout, doc.path);
      savedSnapshotPaths.add(key);
      const parsed = readTileset(utf8Decode(doc.bytes));
      if (parsed.ok) savedPalettes.set(key, { path: doc.path, tileset: parsed.tileset });
      else if (!isRepair(doc.path)) nativeGraphProblems.push(`${doc.path} saved snapshot is invalid.`);
    } else if (ext === ".tkrscn") {
      const parsed = readScene(utf8Decode(doc.bytes));
      if (parsed.ok) sceneSnapshots.push({ document: doc, scene: parsed.scene });
      else { documentProblems.push({ path: doc.path, message: details(parsed.problems), origin: doc.origin }); nativeGraphProblems.push(`${doc.path} is invalid.`); }
    }
  }
  for (const target of input.targets) {
    if (target.before === null) continue;
    const key = nativeReferenceFold(layout, target.path);
    if (/\.tkrtle$/i.test(target.path)) {
      const parsed = readTile(utf8Decode(target.before));
      if (parsed.ok) {
        if (!savedSnapshotPaths.has(key)) savedTiles.set(key, parsed.tile);
      } else if (isRepair(target.path)) repairedSavedTiles.add(key);
      else nativeGraphProblems.push(`${target.path} reviewed before-version is invalid.`);
    } else if (/\.tkrtst$/i.test(target.path)) {
      const parsed = readTileset(utf8Decode(target.before));
      if (parsed.ok) {
        if (!savedSnapshotPaths.has(key)) savedPalettes.set(key, { path: target.path, tileset: parsed.tileset });
      } else if (!isRepair(target.path)) nativeGraphProblems.push(`${target.path} reviewed before-version is invalid.`);
    }
  }
  for (const target of input.targets) {
    if (!/\.tkrscn$/i.test(target.path) || target.after === null) continue;
    const alreadyParsed = sceneSnapshots.some(({ document }) =>
      document.origin === "unsaved" && asciiFold(document.path) === asciiFold(target.path) &&
      document.bytes !== null && document.bytes.length === target.after!.length &&
      document.bytes.every((byte, index) => byte === target.after![index]),
    );
    if (alreadyParsed) continue;
    const parsed = readScene(utf8Decode(target.after));
    const ownerDocument = input.inventory.documents.find((doc) => asciiFold(doc.path) === asciiFold(target.path));
    if (parsed.ok) sceneSnapshots.push({ document: { path: ownerDocument?.path ?? target.path, bytes: target.after, origin: "unsaved", readProblem: null }, scene: parsed.scene });
    else { documentProblems.push({ path: target.path, message: details(parsed.problems), origin: "unsaved" }); nativeGraphProblems.push(`${target.path} is invalid.`); }
  }
  for (const doc of input.inventory.documents) {
    const target = targets.get(asciiFold(doc.path));
    const bytes = target === undefined ? doc.bytes : target.after;
    const ext = doc.path.slice(doc.path.lastIndexOf(".")).toLowerCase();
    if (/\.(?:rnc|prg|txt)$/i.test(doc.path)) unsupportedFiles.push(doc.path);
    if (target !== undefined && bytes === null) {
      if (ext === ".tkrtst") tilesetsByPath.delete(nativeReferenceFold(layout, doc.path));
      else if (ext === ".tkrtle") tilePaths.delete(nativeReferenceFold(layout, doc.path));
      else if (ext === ".tkrscn") { /* Saved scene snapshots remain part of the ownership review. */ }
      continue;
    }
    if ((target === undefined && doc.readProblem !== null) || bytes === null) {
      if ([".tkrtst", ".tkrtle", ".tkrscn"].includes(ext)) nativeGraphProblems.push(`${doc.path} is unreadable or absent from the authoritative native snapshot.`);
      continue;
    }
    try {
      if (ext === ".tkrtst") {
        const parsed = readTileset(utf8Decode(bytes));
        if (!parsed.ok) { documentProblems.push({ path: doc.path, message: details(parsed.problems), origin: target === undefined ? doc.origin : "unsaved" }); nativeGraphProblems.push(`${doc.path} is invalid.`); }
        else tilesetsByPath.set(nativeReferenceFold(layout, doc.path), parsed.tileset);
      } else if (ext === ".tkrtle") {
        const parsed = readTile(utf8Decode(bytes));
        if (!parsed.ok) { documentProblems.push({ path: doc.path, message: details(parsed.problems), origin: target === undefined ? doc.origin : "unsaved" }); nativeGraphProblems.push(`${doc.path} is invalid.`); }
        else tilePaths.set(nativeReferenceFold(layout, doc.path), parsed.tile);
      } else if (ext === ".tkrscn") {
        // Scene snapshots are parsed independently to preserve their saved or unsaved origin.
      } else if ([".brd", ".tbm", ".anm", ".tan"].includes(ext)) {
        // Parsed below with their format-specific reader.
      } else if (/\.(?:rnc|prg|txt)$/i.test(doc.path)) {
        unsupportedFiles.push(doc.path);
      }
    } catch (error) {
      documentProblems.push({ path: doc.path, message: error instanceof Error ? error.message : String(error), origin: target === undefined ? doc.origin : "unsaved" });
    }
  }
  for (const target of input.targets) {
    const key = nativeReferenceFold(layout, target.path);
    if (!/\.tkrtle$/i.test(target.path) || target.after === null || tilePaths.has(key)) continue;
    const parsed = readTile(utf8Decode(target.after));
    if (!parsed.ok) { documentProblems.push({ path: target.path, message: details(parsed.problems), origin: "unsaved" }); nativeGraphProblems.push(`${target.path} is invalid.`); }
    else tilePaths.set(key, parsed.tile);
  }
  for (const target of input.targets) {
    const key = nativeReferenceFold(layout, target.path);
    if (!/\.tkrtst$/i.test(target.path) || target.after === null || tilesetsByPath.has(key)) continue;
    const parsed = readTileset(utf8Decode(target.after));
    if (!parsed.ok) { documentProblems.push({ path: target.path, message: details(parsed.problems), origin: "unsaved" }); nativeGraphProblems.push(`${target.path} is invalid.`); }
    else tilesetsByPath.set(key, parsed.tileset);
  }
  for (const [setKey, tileset] of tilesetsByPath) {
    const members = new Set(tileset.tiles.map((member) => nativeReferenceFold(layout, member.tile)));
    for (const member of tileset.tiles) {
      const memberKey = nativeReferenceFold(layout, member.tile);
      const owners = ownerSets.get(memberKey) ?? [];
      owners.push(setKey);
      ownerSets.set(memberKey, owners);
      if (!tilePaths.has(memberKey)) { const message = `Native tileset member ${member.tile} is missing or unreadable.`; inventoryProblems.push(message); nativeGraphProblems.push(message); }
      if (owners.length > 1) nativeGraphProblems.push(`${member.tile} has multiple native palette owners.`);
    }
    for (const [index, slot] of tileset.outputBinding.slots.entries()) {
      if ("tile" in slot && !members.has(nativeReferenceFold(layout, slot.tile))) nativeGraphProblems.push(`${setKey}.outputBinding.slots[${index}] references tile ${slot.tile} outside this palette.`);
    }
    for (const [terrainIndex, terrain] of (tileset.terrains ?? []).entries()) for (const [ruleIndex, rule] of terrain.rules.entries()) {
      const refs = "use" in rule && rule.use !== undefined
        ? [rule.use.tile]
        : "variants" in rule && rule.variants !== undefined ? rule.variants.map((variant) => variant.tile) : [];
      for (const tile of refs) if (!members.has(nativeReferenceFold(layout, tile))) {
        nativeGraphProblems.push(`${setKey}.terrains[${terrainIndex}].rules[${ruleIndex}] references tile ${tile} outside this palette.`);
      }
    }
  }
  const savedOwners = new Map<string, Set<string>>();
  for (const [setKey, { path, tileset }] of savedPalettes) {
    const members = new Set(tileset.tiles.map((member) => nativeReferenceFold(layout, member.tile)));
    for (const member of tileset.tiles) {
      const memberKey = nativeReferenceFold(layout, member.tile);
      const owners = savedOwners.get(memberKey) ?? new Set<string>();
      owners.add(setKey);
      savedOwners.set(memberKey, owners);
      if (!savedTiles.has(memberKey) && !(repairedSavedTiles.has(memberKey) && tilePaths.has(memberKey))) nativeGraphProblems.push(`${path} saved tileset member ${member.tile} is missing from the saved native snapshot.`);
    }
    for (const [index, slot] of tileset.outputBinding.slots.entries()) {
      if ("tile" in slot && !members.has(nativeReferenceFold(layout, slot.tile))) nativeGraphProblems.push(`${path} saved outputBinding.slots[${index}] references tile ${slot.tile} outside its palette.`);
    }
    for (const [terrainIndex, terrain] of (tileset.terrains ?? []).entries()) for (const [ruleIndex, rule] of terrain.rules.entries()) {
      const refs = "use" in rule && rule.use !== undefined
        ? [rule.use.tile]
        : "variants" in rule && rule.variants !== undefined ? rule.variants.map((variant) => variant.tile) : [];
      for (const tile of refs) if (!members.has(nativeReferenceFold(layout, tile))) {
        nativeGraphProblems.push(`${path} saved terrains[${terrainIndex}].rules[${ruleIndex}] references tile ${tile} outside its palette.`);
      }
    }
  }
  for (const [tile, owners] of savedOwners) if (owners.size > 1) nativeGraphProblems.push(`${tile} has multiple saved native palette owners.`);
  for (const { document, scene } of sceneSnapshots) {
    const references = [
      ...(scene.tilePalette ?? []).map((entry) => ("tile" in entry ? entry.tile : undefined)),
      ...(scene.tileOverrides ?? []).map((entry) => entry.tile.tile),
      ...scene.floors.flatMap((floor) => floor.boundarySources?.walkableTiles?.map((entry) => ("tile" in entry ? entry.tile : undefined)) ?? []),
    ];
    references.forEach((reference, index) => {
      if (reference === undefined) return;
      const tileKey = nativeReferenceFold(layout, reference);
      if (!(ownerSets.get(tileKey)?.length)) nativeGraphProblems.push(`${document.path} references unowned native tile ${reference} at tile reference ${index}.`);
    });
    for (const [index, region] of (scene.terrainRegions ?? []).entries()) {
      const setKey = nativeReferenceFold(layout, region.terrain.tileset);
      const palette = tilesetsByPath.get(setKey);
      if (palette === undefined) nativeGraphProblems.push(`${document.path} terrainRegions[${index}] references missing native tileset ${region.terrain.tileset}.`);
      else if (!palette.terrains?.some((terrain) => terrain.id === region.terrain.terrain)) nativeGraphProblems.push(`${document.path} terrainRegions[${index}] references missing terrain ${region.terrain.terrain} in ${region.terrain.tileset}.`);
    }
  }
  const affectedSetKeys = new Set<string>();
  const affectedTileKeys = new Set<string>();
  const affectedTileOwners = new Map<string, Set<string>>();
  for (const target of input.targets) {
    if (/\.tkrtle$/i.test(target.path)) affectedTileKeys.add(nativeReferenceFold(layout, target.path));
    if (!/\.tkrtst$/i.test(target.path)) continue;
    const ownerKey = nativeReferenceFold(layout, target.path);
    affectedSetKeys.add(ownerKey);
    for (const bytes of [target.before, target.after]) {
      if (bytes === null) continue;
      const parsed = readTileset(utf8Decode(bytes));
      if (!parsed.ok) continue;
      for (const member of parsed.tileset.tiles) {
        const tileKey = nativeReferenceFold(layout, member.tile);
        affectedTileKeys.add(tileKey);
        const owners = affectedTileOwners.get(tileKey) ?? new Set<string>();
        owners.add(ownerKey);
        affectedTileOwners.set(tileKey, owners);
        if (input.targets.some((candidate) => /\.tkrtle$/i.test(candidate.path) && nativeReferenceFold(layout, candidate.path) === tileKey)) affectedSetKeys.add(ownerKey);
      }
    }
  }
  for (const target of input.targets) if (/\.tkrtle$/i.test(target.path)) {
    for (const setKey of ownerSets.get(nativeReferenceFold(layout, target.path)) ?? []) affectedSetKeys.add(setKey);
    for (const palette of input.targets) if (/\.tkrtst$/i.test(palette.path)) {
      for (const bytes of [palette.before, palette.after]) {
        if (bytes === null) continue;
        const parsed = readTileset(utf8Decode(bytes));
        if (parsed.ok && parsed.tileset.tiles.some((member) => nativeReferenceFold(layout, member.tile) === nativeReferenceFold(layout, target.path))) affectedSetKeys.add(nativeReferenceFold(layout, palette.path));
      }
    }
  }
  for (const target of input.targets) if (/\.tkrtst$/i.test(target.path)) {
    const ownerPath = input.inventory.documents.find((doc) => nativeReferenceFold(layout, doc.path) === nativeReferenceFold(layout, target.path))?.path ?? target.path;
    for (const [bytes, origin] of [[target.before, input.inventory.documents.find((doc) => nativeReferenceFold(layout, doc.path) === nativeReferenceFold(layout, target.path))?.origin ?? "unsaved"], [target.after, "unsaved"]] as const) {
      if (bytes === null) continue;
      const parsed = readTileset(utf8Decode(bytes));
      if (!parsed.ok) continue;
      for (const [index, member] of parsed.tileset.tiles.entries()) {
        nativeUses.push({ path: ownerPath, field: `tiles[${index}].tile`, index, reference: member.tile, target: nativeReferencePath(layout, member.tile), tileIndex: null, origin, nativeTile: member.tile, ownerTilesets: [ownerPath], generatedSlot: null, relation: "membership" });
      }
    }
  }
  if (!input.inventory.complete) nativeGraphProblems.push("The native ownership inventory is incomplete.");
  for (const target of input.targets) {
    const decoded = decodeLegacyTarget(target);
    if (decoded === null) continue;
    if (decoded.problem !== null) documentProblems.push({ path: target.path, message: decoded.problem, origin: "unsaved" });
    changedIndices.push(...decoded.indices);
    if (decoded.appendedOnly) legacyAppendOnlyTargets.push(target.path);
  }
  for (const [setKey, tileset] of tilesetsByPath) if (targets.has(asciiFold(pathFor(layout, tileset.outputBinding.target)))) affectedSetKeys.add(setKey);
  const generatedOutputToOwner = new Map<string, string[]>();
  const generatedAnimationByPath = new Map<string, { readonly ownerPath: string; readonly slots: readonly number[] }>();
  const derivedTanPaths = new Set<string>();
  const inventoriedTanPaths = new Set([...inventoryPaths.keys()].filter((path) => /\.tan$/i.test(path)));
  const animationProvenance = async (tileset: NativeTileset, tiles: ReadonlyMap<string, NativeTile>, output: string, ownerPath: string | null): Promise<void> => {
    const tilesLink = linkFor(layout, "tiles", output);
    if (!tilesLink.inside) return;
    const relativeToTiles = tilesLink.reference.replaceAll("\\", "/");
    for (const member of tileset.tiles) {
      const timeline = tiles.get(nativeReferenceFold(layout, member.tile))?.visual.timeline;
      if (timeline === undefined) continue;
      const names = await sceneTileAnimationNames(output, relativeToTiles, member.tile);
      const generatedKey = asciiFold(names.path);
      if (ownerPath === null && !inventoriedTanPaths.has(generatedKey)) continue;
      derivedTanPaths.add(generatedKey);
      if (ownerPath === null) continue;
      const slots = timeline.frames.map(({ cel }) => tileset.outputBinding.slots.find((slot) =>
        "tile" in slot && nativeReferenceFold(layout, slot.tile) === nativeReferenceFold(layout, member.tile) && (slot.cel ?? "") === cel,
      )?.slot);
      if (slots.some((slot) => slot === undefined)) {
        nativeGraphProblems.push(`${ownerPath} has no output slot for an animated tile frame of ${member.tile}.`);
        continue;
      }
      generatedOutputs.add(names.path);
      generatedAnimationByPath.set(generatedKey, { ownerPath, slots: slots.filter((slot): slot is number => slot !== undefined) });
      const producers = generatedOutputToOwner.get(generatedKey) ?? [];
      producers.push(ownerPath);
      generatedOutputToOwner.set(generatedKey, producers);
    }
  };
  const addLegacyUse = (doc: Snapshot, field: string, index: number | null, reference: string): void => {
    const resolved = referenceTarget(layout, reference);
    if (resolved === null) return;
    const key = asciiFold(resolved.path);
    const target = targets.get(key);
    const producers = generatedOutputToOwner.get(key);
    if (target === undefined && producers === undefined) return;
    knownUses.push({ path: doc.path, field, index, reference, target: target?.path ?? resolved.path, tileIndex: resolved.index, origin: doc.origin });
    if (producers !== undefined) dependentRebuildPaths.add(doc.path);
    const animation = generatedAnimationByPath.get(key);
    if (animation !== undefined) {
      animation.slots.forEach((generatedSlot) => nativeUses.push({
        path: doc.path, field, index, reference,
        target: resolved.path, tileIndex: null, origin: doc.origin, nativeTile: null,
        ownerTilesets: [animation.ownerPath], generatedSlot, relation: "tile",
      }));
    }
  };
  for (const [setKey, tileset] of tilesetsByPath) {
    if (!affectedSetKeys.has(setKey)) {
      if (inventoriedTanPaths.size > 0) await animationProvenance(tileset, tilePaths, pathFor(layout, tileset.outputBinding.target), null);
      continue;
    }
    const owner = input.inventory.documents.find((doc) => nativeReferenceFold(layout, doc.path) === setKey);
    const ownerTarget = input.targets.find((target) => nativeReferenceFold(layout, target.path) === setKey);
    const ownerPath = owner?.path ?? ownerTarget?.path;
    if (ownerPath === undefined) continue;
    const origin = ownerTarget === undefined ? owner?.origin ?? "unsaved" : "unsaved";
    const output = pathFor(layout, tileset.outputBinding.target);
    generatedOutputs.add(output);
    const key = asciiFold(output);
    const owners = generatedOutputToOwner.get(key) ?? [];
    owners.push(ownerPath);
    generatedOutputToOwner.set(key, owners);
    await animationProvenance(tileset, tilePaths, output, ownerPath);
    for (const [index, slot] of tileset.outputBinding.slots.entries()) {
      if ("tile" in slot) nativeUses.push({ path: ownerPath, field: `outputBinding.slots[${index}]`, index, reference: slot.tile, target: output, tileIndex: null, origin, nativeTile: slot.tile, ownerTilesets: [ownerPath], generatedSlot: slot.slot, relation: "output-slot" });
    }
    for (const [terrainIndex, terrain] of (tileset.terrains ?? []).entries()) for (const [ruleIndex, rule] of terrain.rules.entries()) {
      if ("use" in rule && rule.use !== undefined) nativeUses.push({ path: ownerPath, field: `terrains[${terrainIndex}].rules[${ruleIndex}].use.tile`, index: ruleIndex, reference: rule.use.tile, target: nativeReferencePath(layout, rule.use.tile), tileIndex: null, origin, nativeTile: rule.use.tile, ownerTilesets: [ownerPath], generatedSlot: null, relation: "recipe" });
      else if ("variants" in rule && rule.variants !== undefined) for (const [variantIndex, variant] of rule.variants.entries()) nativeUses.push({ path: ownerPath, field: `terrains[${terrainIndex}].rules[${ruleIndex}].variants[${variantIndex}].tile`, index: variantIndex, reference: variant.tile, target: nativeReferencePath(layout, variant.tile), tileIndex: null, origin, nativeTile: variant.tile, ownerTilesets: [ownerPath], generatedSlot: null, relation: "recipe" });
    }
  }
  // A saved output may still exist when its producer or timeline differs in the candidate.
  if (inventoriedTanPaths.size > 0) for (const { tileset } of savedPalettes.values()) {
    await animationProvenance(tileset, savedTiles, pathFor(layout, tileset.outputBinding.target), null);
  }
  for (const target of input.targets) if (/\.tkrtst$/i.test(target.path) && target.before !== null) {
    const parsed = readTileset(utf8Decode(target.before));
    if (!parsed.ok) continue;
    const owner = input.inventory.documents.find((doc) => nativeReferenceFold(layout, doc.path) === nativeReferenceFold(layout, target.path));
    const ownerPath = owner?.path ?? target.path;
    const output = pathFor(layout, parsed.tileset.outputBinding.target);
    for (const [index, slot] of parsed.tileset.outputBinding.slots.entries()) {
      if ("tile" in slot) nativeUses.push({ path: ownerPath, field: `outputBinding.slots[${index}]`, index, reference: slot.tile, target: output, tileIndex: null, origin: owner?.origin ?? "unsaved", nativeTile: slot.tile, ownerTilesets: [ownerPath], generatedSlot: slot.slot, relation: "output-slot" });
    }
  }
  for (const doc of input.inventory.documents) {
    if (doc.readProblem !== null || doc.bytes === null) continue;
    const ext = doc.path.slice(doc.path.lastIndexOf(".")).toLowerCase();
    if (ext === ".brd") {
      const parsed = readBoard(new BinaryReader(doc.bytes, doc.path));
      if (!parsed.ok) { documentProblems.push({ path: doc.path, message: parsed.error.message, origin: doc.origin }); continue; }
      parsed.value.lut.forEach((reference, index) => { if (reference !== "") addLegacyUse(doc, `lut[${index}]`, index, reference); });
    } else if (ext === ".tbm") {
      const parsed = readTileBitmap(new BinaryReader(doc.bytes, doc.path));
      if (!parsed.ok) { documentProblems.push({ path: doc.path, message: parsed.error.message, origin: doc.origin }); continue; }
      parsed.value.cells.forEach((cell, index) => { if (cell.tile !== "") addLegacyUse(doc, `cells[${index}].tile`, index, cell.tile); });
    } else if (ext === ".anm") {
      const parsed = readAnimation(new BinaryReader(doc.bytes, doc.path));
      if (!parsed.ok) { documentProblems.push({ path: doc.path, message: parsed.error.message, origin: doc.origin }); continue; }
      parsed.value.frames.forEach((frame, index) => addLegacyUse(doc, `frames[${index}].image`, index, frame.image));
    } else if (ext === ".tan") {
      if (derivedTanPaths.has(asciiFold(doc.path))) continue;
      const parsed = readTileAnimation(new BinaryReader(doc.bytes, doc.path));
      if (!parsed.ok) { documentProblems.push({ path: doc.path, message: parsed.error.message, origin: doc.origin }); continue; }
      parsed.value.frames.forEach((reference, index) => addLegacyUse(doc, `frames[${index}]`, index, reference));
    }
  }
  for (const { document: doc, scene } of sceneSnapshots) {
    const refs = [
      ...(scene.tilePalette ?? []).map((entry, index) => ({ field: `tilePalette[${index}]`, index, entry })),
      ...(scene.tileOverrides ?? []).map((entry, index) => ({ field: `tileOverrides[${index}].tile`, index, entry: entry.tile })),
      ...scene.floors.flatMap((floor, fi) => (floor.boundarySources?.walkableTiles ?? []).map((entry, wi) => ({ field: `floors[${fi}].boundarySources.walkableTiles[${wi}]`, index: wi, entry }))),
    ];
    for (const { field, index, entry } of refs) {
      if (entry === undefined) continue;
      if ("legacy" in entry && entry.legacy !== undefined) {
        addLegacyUse(doc, field, index, entry.legacy);
        const resolved = referenceTarget(layout, entry.legacy);
        if (resolved !== null) {
          const target = targets.get(asciiFold(resolved.path));
          const producers = generatedOutputToOwner.get(asciiFold(resolved.path));
          if (target !== undefined || producers !== undefined) nativeUses.push({ path: doc.path, field, index, reference: entry.legacy, target: target?.path ?? resolved.path, tileIndex: resolved.index, origin: doc.origin, nativeTile: null, ownerTilesets: producers ?? [], generatedSlot: null, relation: "tile" });
        }
      } else if ("tile" in entry && entry.tile !== undefined) {
        const tileKey = nativeReferenceFold(layout, entry.tile);
        const ownerKeys = new Set([...(ownerSets.get(tileKey) ?? []), ...(affectedTileOwners.get(tileKey) ?? [])]);
        if (!affectedTileKeys.has(tileKey) && ![...ownerKeys].some((owner) => affectedSetKeys.has(owner))) continue;
        const owners = [...ownerKeys].map((owner) => input.inventory.documents.find((candidate) => nativeReferenceFold(layout, candidate.path) === owner)?.path ?? owner);
        nativeUses.push({ path: doc.path, field, index, reference: entry.tile, target: nativeReferencePath(layout, entry.tile), tileIndex: null, origin: doc.origin, nativeTile: entry.tile, ownerTilesets: owners, generatedSlot: null, relation: "membership" });
        dependentRebuildPaths.add(doc.path);
        owners.forEach((owner) => dependentRebuildPaths.add(owner));
      }
    }
    for (const [index, region] of (scene.terrainRegions ?? []).entries()) {
      const tilesetPath = region.terrain.tileset;
      const ownerKey = nativeReferenceFold(layout, tilesetPath);
      const owner = input.inventory.documents.find((candidate) => nativeReferenceFold(layout, candidate.path) === ownerKey);
      if (owner !== undefined && affectedSetKeys.has(ownerKey)) {
        nativeUses.push({ path: doc.path, field: `terrainRegions[${index}].terrain.tileset`, index, reference: tilesetPath, target: owner.path, tileIndex: null, origin: doc.origin, nativeTile: null, ownerTilesets: [owner.path], generatedSlot: null, relation: "recipe" });
        dependentRebuildPaths.add(doc.path);
      }
    }
  }
  for (const target of input.targets) {
    const key = asciiFold(target.path);
    for (const [generated, producers] of generatedOutputToOwner) if (generated === key) {
      for (const producer of producers) dependentRebuildPaths.add(producer);
    }
  }
  const sorted = <T extends string>(set: Set<T>): T[] => [...set].sort((a, b) => asciiFold(a).localeCompare(asciiFold(b)));
  return {
    knownUses: knownUses.sort((a, b) => asciiFold(a.path).localeCompare(asciiFold(b.path)) || a.field.localeCompare(b.field)),
    nativeUses: nativeUses.sort((a, b) => asciiFold(a.path).localeCompare(asciiFold(b.path)) || a.field.localeCompare(b.field)),
    changedIndices: changedIndices.sort((a, b) => asciiFold(a.target).localeCompare(asciiFold(b.target)) || a.index - b.index),
    legacyAppendOnlyTargets,
    generatedOutputs: sorted(generatedOutputs), dependentRebuildPaths: sorted(dependentRebuildPaths),
    inventoryProblems: [...new Set(inventoryProblems)], documentProblems, unsupportedFiles: sorted(new Set(unsupportedFiles)),
    nativeGraph: { complete: nativeGraphProblems.length === 0, problems: [...new Set(nativeGraphProblems)] },
    dynamicUncertainty: ["RPGCode may construct asset names dynamically; static inventory cannot prove that a tile is unused."],
  };
}
