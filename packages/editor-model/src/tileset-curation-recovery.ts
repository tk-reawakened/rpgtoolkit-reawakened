import { readTileset, writeTileset, utf8Decode, utf8Encode, type Tileset } from "@tk-reawakened/core";
import { openLegacyTilesetDraft, readCurationGph } from "./tileset-curation-legacy.ts";
import { editTilesetSource, readTile as readNativeTile, readTileset as readNativeTileset } from "@tk-reawakened/native-data";
import { curationPathKey, curationSnapshots, sameCurationBytes, type CurationProjectInputs } from "./tileset-curation-project.ts";
import { reviewTilesetCurationImpact } from "./tileset-curation-impact.ts";
import type { CheckpointFile, CheckpointGroup, CheckpointTarget } from "./checkpoint-groups.ts";
import { referencePath } from "./reserved-folders.ts";

/** Captured byte versions are resolved from the checkpoint content store by the caller. */
export type CurationRecoveryVersion = { readonly path: string; readonly before: Uint8Array | null; readonly after: Uint8Array | null };
export type CurationRecoveryNotice = { readonly path: string; readonly status: "retained" | "refused"; readonly message: string };
export type CurationRecoveryPlan = { readonly targets: readonly CheckpointTarget[]; readonly notices: readonly CurationRecoveryNotice[] };
export type PlanCurationRecoveryOptions = {
  readonly source: CheckpointGroup;
  readonly versions: readonly CurationRecoveryVersion[];
  readonly current: CurationProjectInputs;
  readonly mode: "remaining" | "inverse";
  /** Explicit choices are mandatory even when no paths need repair or adoption. */
  readonly repairPaths: readonly string[];
  readonly adoptPaths: readonly string[];
};

export type CurationHistoricalVersion = { readonly path: string; readonly bytes: Uint8Array | null };
export type PlanCurationHistoricalReplacementOptions = {
  readonly owner: { readonly mainPath: string; readonly projectFolder: string };
  readonly versions: readonly CurationHistoricalVersion[];
  readonly current: CurationProjectInputs;
};

type Bytes = Uint8Array | null;
const notice = (path: string, status: CurationRecoveryNotice["status"], message: string): CurationRecoveryNotice => ({ path, status, message });
const versionMap = (versions: readonly CurationRecoveryVersion[]): Map<string, CurationRecoveryVersion> => new Map(versions.map((version) => [curationPathKey(version.path), version]));
const equalTiles = (left: Tileset["tiles"][number], right: Tileset["tiles"][number]): boolean => sameCurationBytes(left.pixels, right.pixels);
const parseLegacy = (path: string, bytes: Bytes): Tileset | null => {
  if (bytes === null) return null;
  const result = readTileset(bytes, path);
  return result.ok ? result.value : null;
};
const isValidCurationFile = (path: string, bytes: Bytes): boolean => {
  if (bytes === null) return false;
  if (/\.(?:tst|iso)$/i.test(path)) return openLegacyTilesetDraft(path, bytes).ok;
  if (/\.gph$/i.test(path)) return readCurationGph(bytes, path).ok;
  if (/\.tkrtst$/i.test(path)) return readNativeTileset(utf8Decode(bytes)).ok;
  if (/\.tkrtle$/i.test(path)) return readNativeTile(utf8Decode(bytes)).ok;
  return false;
};
const serializeLegacy = (value: Tileset): Uint8Array => {
  const result = writeTileset(value);
  if (!result.ok) throw new Error(result.error.message);
  return result.value;
};
const matchesTiles = (a: readonly Tileset["tiles"][number][], b: readonly Tileset["tiles"][number][]): boolean =>
  a.length === b.length && a.every((tile, index) => equalTiles(tile, b[index]!));
const paletteMembers = (bytes: Bytes): ReadonlySet<string> => {
  const parsed = bytes === null ? null : readNativeTileset(utf8Decode(bytes));
  return new Set(parsed?.ok ? parsed.tileset.tiles.map(({ tile }) => curationPathKey(tile)) : []);
};
const canIsolateInterveningEdit = (path: string, appliedBytes: Bytes, currentBytes: Bytes): boolean => {
  if (appliedBytes === null || currentBytes === null) return false;
  if (/\.(?:tst|iso)$/i.test(path)) {
    const applied = parseLegacy(path, appliedBytes); const current = parseLegacy(path, currentBytes);
    return applied !== null && current !== null
      && applied.version === current.version && applied.detail.code === current.detail.code
      && matchesTiles(applied.tiles, current.tiles.slice(0, applied.tiles.length));
  }
  if (/\.tkrtst$/i.test(path)) {
    const applied = readNativeTileset(utf8Decode(appliedBytes)); const current = readNativeTileset(utf8Decode(currentBytes));
    if (!applied.ok || !current.ok) return false;
    const expected = applied.tileset.tiles.map((member) => curationPathKey(member.tile));
    const expectedSet = new Set(expected);
    const observed = current.tileset.tiles.map((member) => curationPathKey(member.tile)).filter((member) => expectedSet.has(member));
    return expected.length === observed.length && expected.every((member, index) => member === observed[index]);
  }
  return false;
};

/**
 * Build a fresh, read-only recovery proposal. It never treats byte equality as ownership and never
 * writes project files. All returned targets carry the exact observed before-version.
 */
export async function planCurationRecovery(options: PlanCurationRecoveryOptions): Promise<CurationRecoveryPlan> {
  const { source, current, mode } = options;
  const notices: CurationRecoveryNotice[] = [];
  const targets: CheckpointTarget[] = [];
  const repairs = new Set(options.repairPaths.map(curationPathKey));
  const adoptions = new Set(options.adoptPaths.map(curationPathKey));
  if (source.schema !== 4 || source.reason !== "before-curation" || source.curationOwner === null) {
    return { targets: [], notices: [notice("(group)", "refused", "Reviewed curation recovery requires a schema-4 group with its original game owner.")] };
  }
  const versions = versionMap(options.versions);
  const inventory = current.files;
  if (!current.complete || current.problems.length > 0) {
    notices.push(notice("(inventory)", "refused", `The owning game's complete saved and authoritative-unsaved inventory is required: ${current.problems.join("; ")}`));
    return { targets, notices };
  }
  if (source.uncovered.length > 0 || source.files.some((file) => file.status === "uncovered")) {
    notices.push(notice("(group)", "refused", "The source curation group has uncovered versions and cannot supply safe recovery evidence."));
    return { targets, notices };
  }

  const known: { file: CheckpointFile; current: Bytes; path: string; desired: Bytes; completed: boolean }[] = [];
  const recordedCreations = new Set(source.files.filter((file) => file.before === null && /\.tkrtle$/i.test(file.path)).map((file) => curationPathKey(file.path)));
  for (const file of source.files) {
    const key = curationPathKey(file.path);
    const version = versions.get(key);
    let live = inventory.get(key);
    if (version === undefined) {
      notices.push(notice(file.path, "refused", "A retained checkpoint version needed for recovery is missing; the change cannot be inferred."));
      continue;
    }
    if (live === undefined && !current.paths.some((path) => curationPathKey(path) === key) && (file.before === null || file.after === null && file.status === "written")) {
      live = { path: file.path, bytes: null, savedBytes: null, origin: "saved", readProblem: null };
    }
    if (live === undefined || live.readProblem !== null) {
      notices.push(notice(file.path, "refused", live?.readProblem ?? "The recorded target is absent from the authoritative inventory."));
      continue;
    }
    if (file.before !== null && version.before === null || file.after !== null && version.after === null) {
      notices.push(notice(file.path, "refused", "A required retained version is unavailable; recovery will not infer it from the current file."));
      continue;
    }
    const after = version.after;
    const before = version.before;
    const receipt = file.status === "written" || file.status === "already-as-wanted";
    const creationReceipt = file.status === "written";
    const currentIsAfter = sameCurationBytes(live.bytes, after);
    const currentIsBefore = sameCurationBytes(live.bytes, before);
    const createdUnreceipted = before === null && after !== null && !creationReceipt;
    if (createdUnreceipted && currentIsAfter && !adoptions.has(key)) {
      notices.push(notice(file.path, "refused", "This byte-matching file has no durable creation receipt. Explicitly adopt it as an existing file or refuse recovery; it will never be deleted as a proven creation."));
      continue;
    }
    if (createdUnreceipted && currentIsAfter && adoptions.has(key)) {
      notices.push(notice(file.path, "retained", "Explicitly adopted unreceipted file as existing; recovery will not claim or delete it."));
      if (mode === "remaining") known.push({ file, current: live.bytes, path: live.path, desired: live.bytes, completed: true });
      continue;
    }
    if (mode === "remaining") {
      const merged = !currentIsBefore && !currentIsAfter && sameCurationBytes(live.bytes, live.savedBytes)
        ? mergeLegacyAppend(file.path, before, after, live.bytes) : null;
      if (merged?.kind === "merged") {
        known.push({ file, current: live.bytes, path: live.path, desired: merged.bytes, completed: false });
        notices.push(notice(file.path, "retained", "Applied only the isolatable remaining legacy append; intervening saved tiles were preserved."));
        continue;
      }
      if (/\.(?:tst|iso)$/i.test(file.path)) {
        const saved = parseLegacy(file.path, live.savedBytes) ?? parseLegacy(file.path, before);
        const intended = parseLegacy(file.path, after);
        if (saved !== null && (intended === null || intended.tiles.length < saved.tiles.length)) {
          notices.push(notice(file.path, "refused", `Review remaining cannot remove saved legacy slots (current floor: ${saved.tiles.length}).`));
          continue;
        }
      }
      if (live.origin === "unsaved" && currentIsAfter
        && !sameCurationBytes(live.savedBytes, before) && !sameCurationBytes(live.savedBytes, after)) {
        const validSaved = isValidCurationFile(file.path, live.savedBytes);
        if (validSaved || !repairs.has(key)) {
          notices.push(notice(file.path, "refused", validSaved
            ? "Valid intervening saved content must be preserved; this accepted buffer cannot overwrite it."
            : "The disk contains a partial or missing version; explicitly select repair before saving the accepted buffer."));
          continue;
        }
        notices.push(notice(file.path, "retained", "Explicit repair selected for the partial disk version behind the accepted buffer."));
      }
      if (currentIsAfter) {
        known.push({ file, current: live.bytes, path: live.path, desired: after, completed: receipt });
        if (!receipt) notices.push(notice(file.path, "retained", "The accepted buffer is not a durable receipt; this proposal stages a same-buffer Save through receiving authority."));
        continue;
      }
      if (!currentIsBefore) {
        if (isValidCurationFile(file.path, live.bytes)) {
          notices.push(notice(file.path, "refused", "Valid intervening content cannot be isolated from this remaining change; preserve it rather than replacing it as a repair."));
          continue;
        }
        if (!repairs.has(key)) {
          notices.push(notice(file.path, "refused", `Current bytes differ from both recorded versions; explicit repair review is required. ${merged?.message ?? ""}`));
          continue;
        }
        known.push({ file, current: live.bytes, path: live.path, desired: after, completed: false });
        notices.push(notice(file.path, "retained", "Explicit repair selected; current bytes are the exact reviewed before-version and candidate graph validation is required."));
        continue;
      }
      known.push({ file, current: live.bytes, path: live.path, desired: after, completed: false });
      continue;
    }
    // Inverse requires a durable write receipt. Valid later pixels or source edits are isolated below.
    if (/\.(?:tst|iso)$/i.test(file.path) && live.origin === "unsaved" && !sameCurationBytes(live.bytes, live.savedBytes)) {
      notices.push(notice(file.path, "refused", "Save or discard intervening legacy edits before reviewing the inverse against the saved slots."));
      continue;
    }
    if (!receipt || before === null && !creationReceipt || !currentIsAfter && !canIsolateInterveningEdit(file.path, after, live.bytes)) {
      if (createdUnreceipted && adoptions.has(key)) continue;
      if (repairs.has(key)) notices.push(notice(file.path, "refused", "Repair cannot manufacture a durable creation/write receipt; the recorded operation must first be reviewed and receipted."));
      else notices.push(notice(file.path, "refused", "Inverse requires a durable receipt and an unchanged or safely isolatable current target."));
      continue;
    }
    const inverse = inverseBytes(file.path, before, after, live.bytes, inventory);
    if (inverse.kind === "refused") {
      notices.push(notice(file.path, "refused", inverse.message));
      continue;
    }
    known.push({ file, current: live.bytes, path: live.path, desired: inverse.bytes, completed: false });
    if (inverse.message !== null) notices.push(notice(file.path, "retained", inverse.message));
  }

  const candidates = new Map(known.map((item) => [curationPathKey(item.path), item]));
  const dependencies = new Map<string, string[]>();
  const refuse = (key: string, message: string): void => {
    const item = candidates.get(key);
    if (item === undefined) return;
    candidates.delete(key);
    notices.push(notice(item.path, "refused", message));
  };
  const documents = curationSnapshots(current);
  if (mode === "inverse" && candidates.size > 0) {
    // Check real consumers against the intact graph before tentatively removing any bundle.
    const currentImpact = await reviewTilesetCurationImpact({
      owner: source.curationOwner,
      targets: known.map((item) => ({ path: item.path, before: item.current, after: item.current })),
      repairPaths: [],
      inventory: { complete: current.complete, documents },
    });
    for (const [key, palette] of candidates) {
      if (!/\.tkrtst$/i.test(palette.path) || palette.current === null || palette.desired === null) continue;
      const from = readNativeTileset(utf8Decode(palette.current));
      const to = readNativeTileset(utf8Decode(palette.desired));
      if (!from.ok || !to.ok) continue;
      const members = new Set(to.tileset.tiles.map(({ tile }) => curationPathKey(tile)));
      const removed = new Set(from.tileset.tiles.map(({ tile }) => curationPathKey(tile)).filter((tile) => !members.has(tile)));
      if (removed.size === 0) continue;
      const generated = curationPathKey(referencePath(source.curationOwner, "tiles", from.tileset.outputBinding.target));
      const retainedSlots = new Set(to.tileset.outputBinding.slots.flatMap((slot) => "tile" in slot ? [slot.slot] : []));
      const retired = new Set(from.tileset.outputBinding.slots.flatMap((slot) => "tile" in slot && !retainedSlots.has(slot.slot) ? [slot.slot] : []));
      const legacyUse = currentImpact.knownUses.find((use) => use.tileIndex !== null && retired.has(use.tileIndex) && curationPathKey(use.target) === generated);
      const animationUse = currentImpact.nativeUses.find((use) => use.relation === "tile" && use.generatedSlot !== null && retired.has(use.generatedSlot)
        && use.ownerTilesets.some((owner) => curationPathKey(owner) === key));
      const nativeUse = currentImpact.nativeUses.find((use) => use.nativeTile !== null && removed.has(curationPathKey(use.nativeTile))
        && (curationPathKey(use.path) !== key || use.relation === "recipe"));
      const missingCopy = [...removed].find((tile) => recordedCreations.has(tile) && !candidates.has(tile));
      if (legacyUse !== undefined) refuse(key, `Generated slot ${legacyUse.tileIndex} is still consumed by ${legacyUse.path} (${legacyUse.field}, ${legacyUse.origin}); retain membership and allocated slots.`);
      else if (animationUse !== undefined) refuse(key, `Generated slot ${animationUse.generatedSlot} is still consumed by ${animationUse.path} (${animationUse.field}, ${animationUse.origin}); retain membership and allocated slots.`);
      else if (nativeUse !== undefined) refuse(key, `The ${nativeUse.origin} consumer ${nativeUse.path} (${nativeUse.field}) needs the copied tile; retain tile, membership and allocations together.`);
      else if (missingCopy !== undefined) refuse(key, `Copied tile ${missingCopy} must be retained with its membership and allocations.`);
      else for (const tile of removed) if (recordedCreations.has(tile)) dependencies.set(tile, [palette.path]);
    }
    for (const key of recordedCreations) if (!dependencies.has(key)) {
      refuse(key, "Created native tile deletion requires its own reviewed palette membership and slot tombstones first.");
    }
  } else if (mode === "remaining") {
    const destinationMembers = new Map([...candidates].filter(([, item]) => /\.tkrtst$/i.test(item.path))
      .map(([key, item]) => [key, paletteMembers(item.desired)]));
    const pendingCopies = new Set([...recordedCreations].filter((key) => candidates.get(key)?.current === null));
    // An uncreated copy has no independent publication; both directions of the dependency
    // must survive before candidate validation (including other prerequisites of its palette).
    for (let changed = true; changed;) {
      changed = false;
      for (const [key, item] of candidates) {
        if (item.completed) continue;
        const unavailable = item.file.dependsOn?.find((path) => !candidates.has(curationPathKey(path)));
        if (unavailable === undefined) continue;
        refuse(key, `Prerequisite ${unavailable} is not durably available or part of this proposal.`);
        changed = true;
      }
      for (const key of pendingCopies) if (candidates.has(key)
        && ![...destinationMembers].some(([palette, members]) => candidates.has(palette) && members.has(key))) {
        refuse(key, "The destination palette cannot recover its membership; the absent native copy will not be created independently.");
        changed = true;
      }
    }
    for (const [key, item] of candidates) {
      if (item.completed) continue;
      const required = new Set((item.file.dependsOn ?? []).map((path) => candidates.get(curationPathKey(path))!.path));
      for (const tile of destinationMembers.get(key) ?? []) if (pendingCopies.has(tile)) required.add(candidates.get(tile)!.path);
      if (required.size > 0) dependencies.set(key, [...required]);
    }
  }

  if (candidates.size > 0) {
    const candidateTargets = [...candidates.values()].map((item) => ({
      path: item.path, after: item.desired,
      // Legacy targets are validated as proposed bytes here; the review shows observed damage separately.
      before: /\.(?:tst|iso)$/i.test(item.path) ? item.desired : inventory.get(curationPathKey(item.path))?.savedBytes ?? null,
    }));
    const legacyProblems = documents
      .filter((file) => /\.(?:tst|iso)$/i.test(file.path) && !candidates.has(curationPathKey(file.path)))
      .flatMap((file) => file.bytes === null || parseLegacy(file.path, file.bytes) === null ? [`${file.path} (${file.origin}) is unreadable or malformed.`] : []);
    const impact = await reviewTilesetCurationImpact({
      owner: source.curationOwner, targets: candidateTargets, repairPaths: mode === "remaining" ? options.repairPaths : [],
      inventory: { complete: current.complete, documents },
    });
    const problems = [...impact.inventoryProblems, ...impact.documentProblems.map((problem) => `${problem.path}: ${problem.message}`), ...impact.nativeGraph.problems, ...legacyProblems];
    if (problems.length > 0) {
      for (const key of candidates.keys()) refuse(key, `Candidate recovery graph is blocked by incomplete or invalid current project state: ${problems.join("; ")}`);
    }
  }

  for (const [key, item] of candidates) {
    const dependsOn = dependencies.get(key);
    targets.push({ path: item.path, bytes: item.desired, expectedBefore: item.current, ...(dependsOn === undefined ? {} : { dependsOn }) });
  }
  return { targets, notices };
}

type MergeResult = { readonly kind: "merged"; readonly bytes: Uint8Array } | { readonly kind: "refused"; readonly message: string };

/** Preserve valid intervening appended pixels only when the original operation itself was append-only. */
function mergeLegacyAppend(path: string, before: Bytes, after: Bytes, current: Bytes): MergeResult {
  const base = parseLegacy(path, before); const intended = parseLegacy(path, after); const live = parseLegacy(path, current);
  if (base === null || intended === null || live === null) return { kind: "refused", message: "At least one legacy version is malformed." };
  if (base.version !== intended.version || base.detail.code !== intended.detail.code || base.version !== live.version || base.detail.code !== live.detail.code) return { kind: "refused", message: "Legacy storage tuple changed." };
  if (intended.tiles.length < base.tiles.length || !matchesTiles(base.tiles, intended.tiles.slice(0, base.tiles.length))) return { kind: "refused", message: "Original change is not an append-only creation." };
  if (live.tiles.length < base.tiles.length || !matchesTiles(base.tiles, live.tiles.slice(0, base.tiles.length))) return { kind: "refused", message: "Pre-existing tile order or pixels changed." };
  if (intended.tiles.length === base.tiles.length) return { kind: "refused", message: "This target requires operation-aware review; no append can be inferred." };
  const added = intended.tiles.slice(base.tiles.length);
  const currentTail = live.tiles.slice(base.tiles.length);
  if (currentTail.length < added.length || !matchesTiles(added, currentTail.slice(0, added.length))) return { kind: "refused", message: "The intended appended tiles are not an unchanged prefix of current trailing tiles." };
  return { kind: "merged", bytes: serializeLegacy({ ...live, tiles: [...live.tiles.slice(0, base.tiles.length), ...added, ...currentTail.slice(added.length)] }) };
}

type InverseResult = { readonly kind: "ok"; readonly bytes: Bytes; readonly message: string | null } | { readonly kind: "refused"; readonly message: string };
function inverseBytes(path: string, before: Bytes, after: Bytes, current: Bytes, inventory: CurationProjectInputs["files"]): InverseResult {
  if (/\.(?:tst|iso)$/i.test(path)) {
    const original = parseLegacy(path, before); const applied = parseLegacy(path, after); const live = parseLegacy(path, current);
    if (original === null || applied === null || live === null) return { kind: "refused", message: "Legacy source version is missing or malformed; safe inversion cannot be inferred." };
    if (original.version !== live.version || original.detail.code !== live.detail.code) return { kind: "refused", message: "Current legacy storage tuple differs from the recorded source." };
    if (live.tiles.length < applied.tiles.length) return { kind: "refused", message: "Current legacy set is below the recorded after-version floor." };
    if (!matchesTiles(applied.tiles, live.tiles.slice(0, applied.tiles.length))) return { kind: "refused", message: "Current legacy order changed; inverse cannot safely identify the curated region." };
    // Slots saved after the original change must keep both their number and their pixels.
    for (let index = applied.tiles.length; index < Math.min(original.tiles.length, live.tiles.length); index += 1) {
      if (!equalTiles(original.tiles[index]!, live.tiles[index]!)) {
        return { kind: "refused", message: `Historical pixels conflict with later saved legacy slot ${index + 1}; recovery cannot replace or move that slot.` };
      }
    }
    const extra = live.tiles.slice(original.tiles.length);
    const serialized = writeTileset({ ...live, tiles: [...original.tiles, ...extra] });
    if (!serialized.ok) return { kind: "refused", message: serialized.error.message };
    const firstRetained = Math.min(original.tiles.length, applied.tiles.length);
    const retained = live.tiles.length - firstRetained;
    return { kind: "ok", bytes: serialized.value, message: retained === 0 ? null : `Retained later saved legacy slots ${Array.from({ length: retained }, (_, index) => firstRetained + index + 1).join(", ")}.` };
  }
  if (/\.tkrtst$/i.test(path)) {
    if (before === null || after === null || current === null) return { kind: "refused", message: "Native palette versions required for inverse are missing." };
    const originalText = utf8Decode(before); const afterText = utf8Decode(after); const currentText = utf8Decode(current);
    const original = readNativeTileset(originalText); const applied = readNativeTileset(afterText); const live = readNativeTileset(currentText);
    if (!original.ok || !applied.ok || !live.ok) return { kind: "refused", message: "A native palette version is malformed; safe inverse cannot be inferred." };
    const oldMembers = original.tileset.tiles.map((entry) => entry.tile);
    const oldSet = new Set(oldMembers.map(curationPathKey));
    const newMembers = applied.tileset.tiles.map((entry) => entry.tile);
    const newSet = new Set(newMembers.map(curationPathKey));
    const liveMembers = live.tileset.tiles.map((entry) => entry.tile);
    const appliedSequence = liveMembers.filter((member) => newSet.has(curationPathKey(member)));
    if (appliedSequence.length !== newMembers.length || appliedSequence.some((member, index) => curationPathKey(member) !== curationPathKey(newMembers[index]!))) {
      return { kind: "refused", message: "Current native order changed within the recorded sequence; the inverse cannot be isolated without replacing intervening edits." };
    }
    const removed = newMembers.filter((member) => !oldSet.has(curationPathKey(member)));
    const retained = liveMembers.filter((member) => !newSet.has(curationPathKey(member)));
    const members = liveMembers.filter((member) => !removed.some((entry) => curationPathKey(entry) === curationPathKey(member)));
    const historicalPositions = members.flatMap((member, index) => oldSet.has(curationPathKey(member)) ? [index] : []);
    if (historicalPositions.length !== oldMembers.length) return { kind: "refused", message: "Historical native membership cannot be restored without changing unrelated member positions." };
    historicalPositions.forEach((position, index) => { members[position] = oldMembers[index]!; });
    for (const member of oldMembers) {
      if (!inventory.has(curationPathKey(member))) return { kind: "refused", message: `Historical native member ${member} is missing; safe membership restoration is impossible.` };
    }
    for (const member of removed) {
      const tile = inventory.get(curationPathKey(member));
      if (tile === undefined || tile.bytes === null || tile.readProblem !== null) return { kind: "refused", message: `Copied tile ${member} is missing or unreadable; its membership cannot be safely retired.` };
    }
    const edit = editTilesetSource(currentText, { members, appendSlots: [], retireTilePaths: removed });
    if (!edit.ok) return { kind: "refused", message: edit.problems.map((problem) => problem.message).join("; ") };
    const retainedMessage = retained.length > 0 ? ` Preserved intervening members: ${retained.join(", ")}.` : "";
    return { kind: "ok", bytes: utf8Encode(edit.text), message: `Restored the earlier membership order; retired copied allocations without lowering the high-water mark.${retainedMessage}` };
  }
  if (/\.tkrtle$/i.test(path) && before === null && current !== null) {
    if (!readNativeTile(utf8Decode(current)).ok) return { kind: "refused", message: "Created native tile is malformed; safe deletion cannot be reviewed." };
    return { kind: "ok", bytes: null, message: "Delete only after the palette membership and allocation tombstones are durably receipted." };
  }
  if (before === null) return { kind: "refused", message: "This created target has no recorded prior source version." };
  return { kind: "ok", bytes: before, message: null };
}
/** Propose a protected timeline/named replacement as fresh review, never as generic rollback. */
export async function planCurationHistoricalReplacement(options: PlanCurationHistoricalReplacementOptions): Promise<CurationRecoveryPlan> {
  const { owner, current } = options;
  const notices: CurationRecoveryNotice[] = [];
  const targets: CheckpointTarget[] = [];
  if (!current.complete || current.problems.length > 0) {
    return { targets, notices: [notice("(inventory)", "refused", `Historical replacement requires a complete current inventory: ${current.problems.join("; ")}`)] };
  }
  for (const historical of options.versions) {
    const live = current.files.get(curationPathKey(historical.path));
    if (live === undefined || live.bytes === null || live.readProblem !== null) {
      notices.push(notice(historical.path, "refused", live?.readProblem ?? "Historical target is missing from the authoritative current inventory."));
      continue;
    }
    if (sameCurationBytes(historical.bytes, live.bytes)) {
      targets.push({ path: live.path, bytes: live.bytes, expectedBefore: live.bytes });
      continue;
    }
    if (/\.(?:tst|iso)$/i.test(historical.path)) {
      const wanted = parseLegacy(historical.path, historical.bytes);
      const now = parseLegacy(live.path, live.bytes);
      if (wanted === null || now === null || wanted.version !== now.version || wanted.detail.code !== now.detail.code) {
        notices.push(notice(historical.path, "refused", "Historical legacy version is missing, malformed, or has an incompatible storage tuple."));
        continue;
      }
      const kept = now.tiles.slice(wanted.tiles.length);
      targets.push({ path: live.path, bytes: serializeLegacy({ ...wanted, tiles: [...wanted.tiles, ...kept], residue: now.residue }), expectedBefore: live.bytes });
      if (kept.length > 0) notices.push(notice(historical.path, "retained", `Historical replacement retained later saved slots ${Array.from({ length: kept.length }, (_, index) => wanted.tiles.length + index + 1).join(", ")}.`));
      continue;
    }
    if (/\.tkrtst$/i.test(historical.path)) {
      if (historical.bytes === null) {
        notices.push(notice(historical.path, "refused", "Deleting a native palette through history is not a curation replacement."));
        continue;
      }
      const wanted = readNativeTileset(utf8Decode(historical.bytes));
      const now = readNativeTileset(utf8Decode(live.bytes));
      if (!wanted.ok || !now.ok) {
        notices.push(notice(historical.path, "refused", "Historical or current native palette is malformed."));
        continue;
      }
      const wantedMembers = wanted.tileset.tiles.map((entry) => entry.tile);
      const currentMembers = now.tileset.tiles.map((entry) => entry.tile);
      const inventoryPaths = new Set([...current.files.values()].map((file) => curationPathKey(file.path)));
      const missing = wantedMembers.filter((member) => !inventoryPaths.has(curationPathKey(member)));
      if (missing.length > 0) {
        notices.push(notice(historical.path, "refused", `Historical members cannot be restored because their standalone documents are absent: ${missing.join(", ")}.`));
        continue;
      }
      const retained = currentMembers.filter((member) => !wantedMembers.some((prior) => curationPathKey(prior) === curationPathKey(member)));
      const edit = editTilesetSource(utf8Decode(live.bytes), { members: [...wantedMembers, ...retained], appendSlots: [], retireTilePaths: [] });
      if (!edit.ok) {
        notices.push(notice(historical.path, "refused", edit.problems.map((problem) => problem.message).join("; ")));
        continue;
      }
      targets.push({ path: live.path, bytes: utf8Encode(edit.text), expectedBefore: live.bytes });
      if (retained.length > 0) notices.push(notice(historical.path, "retained", `Retained newer native identities after the historical membership sequence: ${retained.join(", ")}. Slot high-water and newer allocation rows remain unchanged.`));
      continue;
    }
    if (historical.bytes === null) {
      notices.push(notice(historical.path, "refused", "Historical deletion of a standalone or non-palette target requires a durable original curation creation receipt."));
      continue;
    }
    targets.push({ path: live.path, bytes: historical.bytes, expectedBefore: live.bytes });
  }
  const documents = curationSnapshots(current);
  const candidateKeys = new Set(targets.map((target) => curationPathKey(target.path)));
  const legacyProblems = documents
    .filter((file) => /\.(?:tst|iso)$/i.test(file.path) && !candidateKeys.has(curationPathKey(file.path)))
    .flatMap((file) => file.bytes === null || parseLegacy(file.path, file.bytes) === null ? [`${file.path} (${file.origin}) is unreadable or malformed.`] : []);
  const impact = await reviewTilesetCurationImpact({
    owner,
    targets: targets.map((target) => ({ path: target.path, before: target.expectedBefore ?? null, after: target.bytes })),
    repairPaths: [],
    inventory: { complete: current.complete, documents },
  });
  if (impact.inventoryProblems.length > 0 || impact.nativeGraph.problems.length > 0 || legacyProblems.length > 0) {
    const problems = [...impact.inventoryProblems, ...impact.nativeGraph.problems, ...legacyProblems];
    for (const target of targets) notices.push(notice(target.path, "refused", `Historical candidate graph is invalid or ambiguous: ${problems.join("; ")}`));
    targets.length = 0;
  }
  return { targets, notices };
}
