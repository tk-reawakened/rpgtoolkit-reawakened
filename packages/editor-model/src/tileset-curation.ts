import { expandTileToRgba, tilesetDetail, utf8Decode, utf8Encode } from "@tk-reawakened/core";
import { documentId, readTile, readTileset } from "@tk-reawakened/native-data";
import { platformError, platformOk, type PlatformResult, type ReadSignal } from "@tk-reawakened/platform-services";
import { checkpointFilePath, type CheckpointGroup, type CurationPublicationAuthority } from "./checkpoint-groups.ts";
import { inspectSceneBuildOutput, createSceneBuildOwnershipReader } from "./scene-build-ownership.ts";
import { reservedFolder } from "./reserved-folders.ts";
import { encodeSceneTileCrop } from "./scene-tile-encoder.ts";
import { createCurationArtwork } from "./tileset-curation-artwork.ts";
import {
  dedupeLegacyTiles, deleteLegacyTile, exportLegacyGph, importLegacyGphBatch,
  insertLegacyBlankTile, insertLegacyTile, legacyCurationOrder, legacyTilesetTilePreview, matchLegacyGphReferences,
  moveLegacyTile, openLegacyTilesetDraft, writeLegacyTilesetDraft, type LegacyTilesetDraft,
} from "./tileset-curation-legacy.ts";
import { planNativeTilesetCuration } from "./tileset-curation-native.ts";
import { reviewTilesetCurationImpact } from "./tileset-curation-impact.ts";
import { planCurationHistoricalReplacement, planCurationRecovery } from "./tileset-curation-recovery.ts";
import { proposedCurationInputs, validateCurationNativeProposal } from "./tileset-curation-validation.ts";
import {
  captureCurationProject, curationPathKey, curationSnapshots, sameCurationBytes,
  type CurationProjectInputs, type TilesetCurationSessionOptions,
} from "./tileset-curation-project.ts";
import type {
  CurationAssetKind, CurationCandidate, CurationInsertionPreview, CurationOperation, CurationPane, CurationPaneId,
  CurationRecoveryEntry, CurationRequest, CurationReview, CurationSnapshot, CurationTilePicture, CurationTileRow,
  CurationUse, TilesetCurationPort,
} from "./tileset-curation-port.ts";

type PaneDraft = { readonly path: string; readonly kind: CurationAssetKind; readonly legacy: LegacyTilesetDraft | null; readonly members: readonly string[]; readonly baselineBytes: Uint8Array; readonly selected: number | null; readonly pageStart: number };
type Target = { readonly path: string; readonly bytes: Uint8Array | null; readonly expectedBefore: Uint8Array | null; readonly dependsOn: readonly string[] };
type Draft = {
  readonly left: PaneDraft | null;
  readonly right: PaneDraft | null;
  readonly targets: ReadonlyMap<string, Target>;
  readonly readPaths: ReadonlySet<string>;
  readonly footprintChanged: boolean;
  readonly generatedOutputs: readonly { readonly path: string; readonly producer: string }[];
  /** The publication group whose accepted buffer currently authorizes direct discard. */
  readonly retainedPublicationId: string | null;
  /** Related recovery groups captured without accepting a newer buffer. */
  readonly retainedPublicationLineage: ReadonlySet<string>;
};
type Reviewed = { readonly view: CurationReview; readonly targets: readonly Target[]; readonly inputs: CurationProjectInputs; readonly restores: string | null; readonly repairedLegacy: ReadonlySet<string>; readonly generatedOutputs: readonly { readonly path: string; readonly producer: string }[]; readonly durableReceipts: ReadonlySet<string> };
type InsertionPreview = { readonly kind: "gph" | "iso"; readonly candidate: Draft; readonly pane: CurationPaneId; readonly position: number; readonly labels: readonly string[]; pageStart: number; rows: readonly CurationTileRow[] | null };
const PAGE_SIZE = 64;
let sessionSequence = 0;
const sameOwner = (left: { mainPath: string; projectFolder: string }, right: { mainPath: string; projectFolder: string }): boolean =>
  left.mainPath === right.mainPath && left.projectFolder === right.projectFolder;
const emptyDraft = (): Draft => ({ left: null, right: null, targets: new Map(), readPaths: new Set(), footprintChanged: false, generatedOutputs: [], retainedPublicationId: null, retainedPublicationLineage: new Set() });
const messageOf = (error: unknown): string => error instanceof Error ? error.message : String(error);
const use = (path: string, message: string): CurationUse => ({ path, location: "", message });
const count = (pane: PaneDraft): number => pane.legacy?.tileCount ?? pane.members.length;
const pageContains = (pageStart: number, index: number): boolean => index >= pageStart && index < pageStart + PAGE_SIZE;
const pageFor = (pageStart: number, index: number | null): number =>
  index === null || pageContains(pageStart, index) ? pageStart : Math.floor((index - 1) / PAGE_SIZE) * PAGE_SIZE + 1;
const orderOf = (path: string, bytes: Uint8Array | null): readonly string[] => {
  if (bytes === null) return [];
  if (/\.tkrtst$/i.test(path)) {
    const parsed = readTileset(utf8Decode(bytes));
    return parsed.ok ? parsed.tileset.tiles.map((member) => member.tile) : [];
  }
  if (/\.(?:tst|iso)$/i.test(path)) {
    const parsed = openLegacyTilesetDraft(path, bytes);
    return parsed.ok ? Array.from({ length: parsed.value.tileCount }, (_, index) => String(index + 1)) : [];
  }
  return [];
};
function afterOrder(path: string, bytes: Uint8Array | null, legacy: LegacyTilesetDraft | null): readonly string[] {
  if (legacy !== null) return legacyCurationOrder(legacy);
  const order = orderOf(path, bytes);
  // Historical checkpoints store bytes, not per-operation slot provenance.
  return /\.(?:tst|iso)$/i.test(path) ? order.map((slot) => `Former tile identity ambiguous → slot ${slot}`) : order;
}

const recoveryEntry = (group: CheckpointGroup): CurationRecoveryEntry => ({
  id: group.id, name: group.name ?? `${group.curationPurpose ?? "Curation"} — ${group.time}`,
  files: group.files.map((file) => ({ path: file.path, status: file.status === "pending" || file.status === "writing" || file.status === "written" ? file.status : "failed", message: file.message })),
});

function rowMajorPicture(width: number, height: number, pixels: Uint8Array): CurationTilePicture {
  const rgba = new Array<number>(pixels.length);
  for (let x = 0; x < width; x += 1) for (let y = 0; y < height; y += 1) {
    const from = (x * height + y) * 4;
    const to = (y * width + x) * 4;
    for (let channel = 0; channel < 4; channel += 1) rgba[to + channel] = pixels[from + channel]!;
  }
  return { width, height, rgba };
}

function readCancellation(): { readonly signal: ReadSignal; abort(): void } {
  let aborted = false;
  const listeners = new Set<() => void>();
  return {
    signal: {
      get aborted() { return aborted; },
      addEventListener(_type, listener) { listeners.add(listener); },
      removeEventListener(_type, listener) { listeners.delete(listener); },
    },
    abort() {
      if (aborted) return;
      aborted = true;
      for (const listener of listeners) listener();
      listeners.clear();
    },
  };
}

/** One original game owns every draft, review, accepted write and recovery in this session. */
export function createTilesetCurationSession(options: TilesetCurationSessionOptions): TilesetCurationPort {
  const sessionId = ++sessionSequence;
  let reviewSequence = 0;
  let controller = readCancellation();
  let inputs: CurationProjectInputs | null = null;
  let draft = emptyDraft();
  const undo: Draft[] = [];
  const redo: Draft[] = [];
  let activePane: CurationPaneId = "left";
  let columns = 8;
  let reviewed: Reviewed | null = null;
  let candidates: readonly CurationCandidate[] = [];
  let recovery: readonly CurationRecoveryEntry[] = [];
  let message: string | null = null;
  let published = false;
  let closed = false;
  let insertion: InsertionPreview | null = null;
  const recoveryLockRoots = new Map<string, string>();
  const retainRecoveryLock = (groupId: string, restores: string | null): void => {
    const root = restores === null ? groupId : recoveryLockRoots.get(restores) ?? restores;
    if (restores !== null) recoveryLockRoots.set(restores, root);
    recoveryLockRoots.set(groupId, root);
  };
  let staleHistoryLocked = false;
  let needsRecovery = false;
  const clearRecoveryLock = (groupId: string): void => {
    const root = recoveryLockRoots.get(groupId);
    if (root !== undefined) for (const [id, value] of recoveryLockRoots) if (value === root) recoveryLockRoots.delete(id);
    needsRecovery = staleHistoryLocked || recoveryLockRoots.size > 0;
  };
  const clearAllRecoveryLocks = (): void => {
    recoveryLockRoots.clear();
    staleHistoryLocked = false;
    needsRecovery = false;
  };
  let serial: Promise<unknown> = Promise.resolve();
  const previews = new Map<string, CurationTileRow>();
  const ownership = createSceneBuildOwnershipReader(options.fs);

  const currentInputs = (): CurationProjectInputs => {
    if (inputs === null) throw new Error("Open a tileset before curating it.");
    if (!options.isCurrent() || controller.signal.aborted || !inputs.isCurrent()) throw new Error("The project or an open document changed. Discard this draft and review the current files again.");
    return inputs;
  };
  const scope = async (path: string): Promise<void> => {
    const owner = await options.resolveOwner(path);
    if (owner === null || owner.mainPath === null || !sameOwner(options.owner, { mainPath: owner.mainPath, projectFolder: owner.layout.projectFolder })) {
      throw new Error(`${path} no longer belongs to the original game ${options.owner.mainPath}.`);
    }
  };
  const pendingAllowed = (path: string, repairing: boolean): boolean => {
    const pending = options.workspace.curationPending(path);
    const doc = options.workspace.documents().find((entry) => curationPathKey(entry.identity.path) === curationPathKey(path));
    if (pending === null || doc === undefined || doc.editRevision !== pending.acceptedRevision) return false;
    const snapshot = doc.getSnapshot();
    const edits = options.workspace.pendingEdits(doc);
    return snapshot.edits.at(-1)?.editId === pending.acceptedEditId && snapshot.readOnly === null
      && !snapshot.saving && (snapshot.conflict === null || repairing) && !edits.busy() && !edits.holdsDraft();
  };
  const eligible = (captured: CurationProjectInputs, path: string, allowPending: boolean, repairing = false, allowAcceptedSave = false, allowAcceptedConflict = false): string | null => {
    const refusal = captured.savedRefusal(path, allowAcceptedSave, allowAcceptedConflict);
    return refusal !== null && allowPending && pendingAllowed(path, repairing) ? null : refusal;
  };
  const nativeSavedRefusals = (captured: CurationProjectInputs): CurationUse[] =>
    [...captured.files.values()].filter((file) => file.origin === "unsaved" && /\.(?:tkrtst|tkrtle|tkrart)$/i.test(file.path))
      .map((file) => use(file.path, "Save or discard this native source first; curation must validate the persisted ownership, allocations and artwork as well as the visible proposal."));
  const ownsPending = async (path: string): Promise<boolean> => {
    const pending = options.workspace.curationPending(path);
    if (pending === null) return false;
    const protection = await options.workspace.checkpoints.curationProtection(path);
    if (!protection.ok) throw new Error(protection.error.message);
    return protection.value?.groups.some((group) => group.id === pending.groupId && sameOwner(group.owner, options.owner)) === true;
  };
  const stagedInputs = (state = draft): CurationProjectInputs => {
    const captured = currentInputs();
    if (state.targets.size === 0) return captured;
    return proposedCurationInputs(captured, options.projectId, state.targets.values());
  };
  const claimed = async (path: string, captured: CurationProjectInputs): Promise<string | null> => {
    for (const file of captured.files.values()) {
      if (!/\.tkrtst$/i.test(file.path)) continue;
      const versions = file.origin === "unsaved" && file.savedBytes !== null && !sameCurationBytes(file.savedBytes, file.bytes) ? [file.savedBytes, file.bytes] : [file.bytes];
      for (const bytes of versions) {
        if (bytes === null || file.readProblem !== null) return `Cannot verify generated-output claims in ${file.path}.`;
        const parsed = readTileset(utf8Decode(bytes));
        if (!parsed.ok) return `Cannot verify generated-output claims in ${file.path}: ${parsed.problems.map((problem) => problem.message).join("; ")}`;
        const output = [options.owner.projectFolder, parsed.tileset.outputBinding.target].filter(Boolean).join("/");
        if (curationPathKey(output) === curationPathKey(path)) return `${path} is generated by ${file.path}; curate its native palette instead.`;
      }
    }
    const pending = await ownership.isPending(path);
    if (!pending.ok) return pending.error.message;
    if (pending.value) return `${path} has an unresolved generated-output claim.`;
    const receipt = await ownership.readRecord(path);
    if (!receipt.ok) return receipt.error.message;
    return receipt.value === null ? null : `${path} retains generated-output ownership; use its native palette.`;
  };
  const validateGeneratedOutput = async (path: string, producer: string, captured: CurationProjectInputs, proposedPaths: ReadonlySet<string> | null = null): Promise<string | null> => {
    try {
      await scope(path);
      await scope(producer);
      const inspected = await inspectSceneBuildOutput({ fs: options.fs, storage: ownership, projectId: options.projectId, output: path });
      if (!inspected.ok) return inspected.message;
      const claim = inspected.inspection;
      if (claim.path !== path) return `${path} resolves to a different project path (${claim.path}).`;
      if (claim.pending) return `${path} has an unresolved generated-output claim.`;
      if (claim.recordBytes !== null && claim.record === null) return `${path} has an unreadable generated-output ownership record.`;
      if (claim.record !== null && (curationPathKey(claim.record.output) !== curationPathKey(path)
        || curationPathKey(claim.record.producer) !== curationPathKey(producer))) {
        return `${path} is already owned by another generated-output producer.`;
      }
      if (claim.record === null && claim.exists) return `${path} already exists without generated-output ownership.`;
      for (const file of captured.files.values()) {
        if (!/\.tkrtst$/i.test(file.path) || curationPathKey(file.path) === curationPathKey(producer)) continue;
        const versions = file.origin === "unsaved" && file.savedBytes !== null && !sameCurationBytes(file.savedBytes, file.bytes)
          && !proposedPaths?.has(curationPathKey(file.path)) ? [file.savedBytes, file.bytes] : [file.bytes];
        for (const bytes of versions) {
          if (bytes === null || file.readProblem !== null) return `Cannot verify generated-output claims in ${file.path}.`;
          const palette = readTileset(utf8Decode(bytes));
          if (!palette.ok) return `Cannot verify generated-output claims in ${file.path}: ${palette.problems.map((problem) => problem.message).join("; ")}`;
          const output = [options.owner.projectFolder, palette.tileset.outputBinding.target].filter(Boolean).join("/");
          if (curationPathKey(output) === curationPathKey(path)) return `${path} is claimed by ${file.path}.`;
        }
      }
      return null;
    } catch (error) { return messageOf(error); }
  };
  const capture = async (): Promise<CurationProjectInputs> => {
    controller.abort();
    controller = readCancellation();
    await scope(options.owner.mainPath);
    const captured = await captureCurationProject(options, controller.signal);
    inputs = captured;
    const found: CurationCandidate[] = [];
    const exclusions: string[] = [];
    for (const file of captured.files.values()) {
      if (!/\.(?:tst|iso|tkrtst)$/i.test(file.path)) continue;
      await scope(file.path);
      if (/\.tkrtst$/i.test(file.path)) found.push({ path: file.path, kind: "native" });
      else {
        const claim = await claimed(file.path, captured);
        if (claim === null) found.push({ path: file.path, kind: "legacy" });
        else exclusions.push(claim);
      }
    }
    candidates = found.sort((a, b) => a.path < b.path ? -1 : a.path > b.path ? 1 : 0);
    message = captured.problems.length > 0 ? captured.problems.join("; ") : candidates.length === 0 && exclusions.length > 0 ? exclusions.join("; ") : null;
    previews.clear();
    return captured;
  };
  const openPane = (path: string, state = draft): PaneDraft => {
    const captured = currentInputs();
    const candidate = candidates.find((entry) => curationPathKey(entry.path) === curationPathKey(path));
    if (candidate === undefined) throw new Error(`${path} is not a saved, author-owned tileset in this game.`);
    const file = captured.files.get(curationPathKey(candidate.path));
    const refusal = eligible(captured, candidate.path, false);
    if (refusal !== null) throw new Error(refusal);
    const bytes = state.targets.get(curationPathKey(candidate.path))?.bytes ?? file?.bytes;
    if (bytes === undefined || bytes === null || file?.readProblem !== null) throw new Error(file?.readProblem ?? `${path} is unreadable.`);
    if (candidate.kind === "legacy") {
      const opened = openLegacyTilesetDraft(candidate.path, bytes);
      if (!opened.ok) throw new Error(opened.error.message);
      return { path: candidate.path, kind: "legacy", legacy: opened.value, members: [], baselineBytes: bytes, selected: opened.value.tileCount === 0 ? null : 1, pageStart: 1 };
    }
    const parsed = readTileset(utf8Decode(bytes));
    if (!parsed.ok) throw new Error(parsed.problems.map((problem) => problem.message).join("; "));
    const members = parsed.tileset.tiles.map((entry) => entry.tile);
    return { path: candidate.path, kind: "native", legacy: null, members, baselineBytes: bytes, selected: members.length === 0 ? null : 1, pageStart: 1 };
  };
  const setDraft = (next: Draft): void => {
    undo.push(draft);
    redo.length = 0;
    draft = next;
    reviewed = null;
    previews.clear();
    published = false;
    message = null;
  };
  const stage = (state: Draft, path: string, bytes: Uint8Array | null, dependsOn: readonly string[] = []): Draft => {
    const original = currentInputs().files.get(curationPathKey(path));
    const before = original?.bytes ?? null;
    const targets = new Map(state.targets);
    if (sameCurationBytes(before, bytes)) targets.delete(curationPathKey(path));
    else targets.set(curationPathKey(path), { path, bytes, expectedBefore: before, dependsOn });
    return { ...state, targets };
  };
  const destination = async (path: string, extension: RegExp, absent: boolean): Promise<string> => {
    if (!path || path !== documentId(path) || path.includes("\\") || path.startsWith("/") || path.split("/").some((part) => !part || part === "." || part === "..") || !extension.test(path)) {
      throw new Error("Choose a normalized project-relative destination with the required file extension.");
    }
    path = await checkpointFilePath(options.fs.list.bind(options.fs), path);
    await scope(path);
    const present = stagedInputs().files.get(curationPathKey(path));
    if (absent && present !== undefined) throw new Error(`${path} already exists; a copied native tile needs a new identity.`);
    const parent = path.slice(0, Math.max(0, path.lastIndexOf("/")));
    const listed = await options.fs.listProject(options.projectId, parent);
    if (!listed.ok) throw new Error(`Destination folder is unavailable: ${listed.error.message}`);
    return path;
  };
  const selected = (pane: PaneDraft): number => {
    if (pane.selected === null || pane.selected < 1 || pane.selected > count(pane)) throw new Error("Select a tile first.");
    return pane.selected;
  };
  const operate = async (operation: CurationOperation): Promise<void> => {
    const captured = currentInputs();
    const target = draft[activePane];
    if (target === null) throw new Error("Choose the destination pane first.");
    const donor = draft[activePane === "left" ? "right" : "left"];
    if (target.kind === "native") {
      const unsaved = nativeSavedRefusals(captured);
      if (unsaved.length > 0) throw new Error(unsaved.map((entry) => `${entry.path}: ${entry.message}`).join("; "));
      if (operation.kind !== "move" && operation.kind !== "insert" && operation.kind !== "duplicate") throw new Error("Native palettes support reorder and identity-preserving copies, not legacy index operations.");
      const source = operation.kind === "insert" ? donor : target;
      if (source === null || source.kind !== "native") throw new Error("Choose a native donor palette in the other pane.");
      if (!Number.isInteger(operation.position) || operation.position < 1 || operation.position > target.members.length + (operation.kind === "move" ? 0 : 1)) throw new Error("The destination position is outside this palette.");
      const sourceTilePath = source.members[selected(source) - 1]!;
      const overlay = stagedInputs();
      const artwork = createCurationArtwork(overlay, options.projectId);
      try {
        const members = [...target.members];
        if (operation.kind === "move") { members.splice(selected(target) - 1, 1); members.splice(operation.position - 1, 0, sourceTilePath); }
        const newPath = operation.kind === "move" ? null : await destination(operation.newTilePath ?? "", /\.tkrtle$/i, true);
        const result = await planNativeTilesetCuration({
          inventory: overlay, projectId: options.projectId, projectFolder: options.owner.projectFolder, signal: captured.signal,
          operation: operation.kind === "move" ? { kind: "reorder", tilesetPath: target.path, members } : {
            kind: "copy", sourceTilesetPath: source.path, destinationTilesetPath: target.path, sourceTilePath,
            newTilePath: newPath!, insertBeforeTilePath: target.members[operation.position - 1] ?? null,
          },
          ports: { ...artwork, validateGeneratedOutput: (path, producer) => validateGeneratedOutput(path, producer, overlay) },
        });
        if (!result.ok) throw new Error(result.problems.map((problem) => `${problem.path}: ${problem.message}`).join("; "));
        let next = draft;
        for (const change of result.targets) next = stage(next, change.path, change.afterBytes);
        next = { ...next, generatedOutputs: result.outputsAfter.flatMap((entry) => entry.outputs.map((output) => ({ path: output.path, producer: entry.tilesetPath }))) };
        const changed = result.afterMembers.find((entry) => curationPathKey(entry.path) === curationPathKey(target.path));
        if (changed === undefined) throw new Error("The native planner did not return its destination membership.");
        const dependencies = changed.members.filter((path) => next.targets.get(curationPathKey(path))?.expectedBefore === null);
        const palette = next.targets.get(curationPathKey(target.path));
        if (palette !== undefined) next = stage(next, palette.path, palette.bytes, dependencies);
        const footprintChanged = result.brushWitnesses.some(({ before, after }) => before.width !== after.width || before.height !== after.height
          || before.cells.length !== after.cells.length || before.cells.some((cell) => !after.cells.some((other) => cell.x === other.x && cell.y === other.y)));
        setDraft({ ...next, [activePane]: { ...target, members: changed.members, selected: operation.position, pageStart: pageFor(target.pageStart, operation.position) }, footprintChanged: next.footprintChanged || footprintChanged,
          readPaths: new Set([...next.readPaths, source.path, sourceTilePath, target.path]) });
      } finally { artwork.release(); }
      return;
    }
    const legacy = target.legacy!;
    if (operation.kind === "export-gph") {
      const path = await destination(operation.destination, /\.gph$/i, false);
      if ([...draft.readPaths].some((input) => curationPathKey(input) === curationPathKey(path))) throw new Error(`${path} is already an input to this review; export to a different file.`);
      const exported = exportLegacyGph(legacy, selected(target));
      if (!exported.ok) throw new Error(exported.error.message);
      setDraft(stage(draft, path, utf8Encode(exported.value)));
      return;
    }
    if (operation.kind === "duplicate") throw new Error("Use Insert to transfer a legacy tile from the other pane.");
    let result;
    let readPaths = draft.readPaths;
    let insertionLabels: readonly string[] | null = null;
    if (operation.kind === "insert") {
      if (donor === null || donor.legacy === null) throw new Error("Choose a legacy donor set in the other pane.");
      result = insertLegacyTile(legacy, donor.legacy, selected(donor), operation.position);
      readPaths = new Set([...readPaths, donor.path]);
      if (legacy.version === 30 && donor.legacy.version === 20) insertionLabels = [`${donor.path} · tile ${selected(donor)}`];
    } else if (operation.kind === "move") result = moveLegacyTile(legacy, selected(target), operation.position);
    else if (operation.kind === "delete") result = deleteLegacyTile(legacy, selected(target));
    else if (operation.kind === "blank") result = insertLegacyBlankTile(legacy, target.selected ?? legacy.tileCount + 1);
    else if (operation.kind === "dedupe") result = dedupeLegacyTiles(legacy);
    else {
      if (!captured.complete) throw new Error("GPH import requires a complete recursive Tiles inventory.");
      const root = `${reservedFolder({ projectFolder: options.owner.projectFolder }, "tiles")}/`;
      const foldedRoot = `${curationPathKey(root.slice(0, -1))}/`;
      const paths = captured.paths.filter((path) => curationPathKey(path).startsWith(foldedRoot) && /\.gph$/i.test(path));
      const references = matchLegacyGphReferences(paths.map((path) => path.slice(root.length)), operation.wildcard);
      const donors = references.map((reference) => {
        const path = `${root}${reference}`;
        if (draft.targets.has(curationPathKey(path))) throw new Error(`${path} is a staged export destination and cannot also be an import donor.`);
        const file = captured.files.get(curationPathKey(path));
        if (file?.bytes === null || file === undefined || file.readProblem !== null) throw new Error(file?.readProblem ?? `${path} is unreadable.`);
        return { path: file.path, bytes: file.bytes };
      });
      result = importLegacyGphBatch(legacy, donors, operation.position);
      readPaths = new Set([...readPaths, ...donors.map((file) => file.path)]);
      insertionLabels = donors.map((file) => file.path);
    }
    if (!result.ok) throw new Error(`${result.error.path}: ${result.error.message}`);
    const written = writeLegacyTilesetDraft(result.value);
    if (!written.ok) throw new Error(written.error.message);
    const next = stage(draft, target.path, written.value);
    const selection = target.selected === null || result.value.tileCount === 0 ? null : Math.min(target.selected, result.value.tileCount);
    const candidate: Draft = { ...next, readPaths, [activePane]: { ...target, legacy: result.value, selected: selection, pageStart: Math.min(target.pageStart, Math.max(1, result.value.tileCount)) } };
    if (insertionLabels !== null && (operation.kind === "insert" || operation.kind === "import-gph")) {
      insertion = { kind: operation.kind === "import-gph" ? "gph" : "iso", candidate, pane: activePane, position: operation.position, labels: insertionLabels, pageStart: 1, rows: null };
      reviewed = null;
      message = "Inspect the decoded tiles before inserting them. The draft has not changed.";
    } else setDraft(candidate);
  };

  const review = async (targets: readonly Target[], purpose: CurationReview["purpose"], restores: string | null, repairPaths: readonly string[], notices: readonly { path: string; status: "retained" | "refused"; message: string }[] = [], durableReceipts: ReadonlySet<string> = new Set()): Promise<void> => {
    const captured = currentInputs();
    if (targets.length === 0) throw new Error(notices.map((entry) => entry.message).join("; ") || "There are no staged changes to review.");
    const savedBefore = (target: Target): Uint8Array | null => {
      const file = captured.files.get(curationPathKey(target.path));
      return file === undefined ? target.expectedBefore : file.savedBytes;
    };
    const impact = await reviewTilesetCurationImpact({ owner: options.owner, targets: targets.map((target) => ({ path: target.path, before: savedBefore(target), after: target.bytes })), repairPaths, inventory: { complete: captured.complete, documents: curationSnapshots(captured) } });
    const repairedLegacy = new Set<string>();
    const requestedRepairs = new Set(repairPaths.map(curationPathKey));
    for (const target of targets) if (/\.(?:tst|iso)$/i.test(target.path) && target.bytes !== null) {
      const after = openLegacyTilesetDraft(target.path, target.bytes);
      if (!after.ok) throw new Error(`${target.path}: proposed recovery is invalid: ${after.error.message}`);
      const before = savedBefore(target);
      const key = curationPathKey(target.path);
      if (requestedRepairs.has(key) && (before === null || !openLegacyTilesetDraft(target.path, before).ok)) repairedLegacy.add(key);
    }
    const targetKeys = new Set(targets.map((target) => curationPathKey(target.path)));
    const refusals: CurationUse[] = [...captured.problems.map((problem) => use("(inventory)", problem)), ...impact.inventoryProblems.map((problem) => use("(inventory)", problem)), ...impact.documentProblems.filter((problem) => !repairedLegacy.has(curationPathKey(problem.path))).map((problem) => use(problem.path, problem.message)), ...notices.filter((entry) => entry.status === "refused" && (entry.path.startsWith("(") || targetKeys.has(curationPathKey(entry.path)))).map((entry) => use(entry.path, entry.message))];
    for (const target of targets) {
      await scope(target.path);
      const refusal = eligible(captured, target.path, purpose !== "initial", repairedLegacy.has(curationPathKey(target.path)));
      if (refusal !== null) refusals.push(use(target.path, refusal));
      if (/\.(?:tst|iso)$/i.test(target.path)) {
        const claim = await claimed(target.path, captured);
        if (claim !== null) refusals.push(use(target.path, claim));
      }
    }
    if (purpose === "initial") for (const output of draft.generatedOutputs) {
      const refusal = await validateGeneratedOutput(output.path, output.producer, captured);
      if (refusal !== null) refusals.push(use(output.path, refusal));
    }
    if (targets.some((target) => /\.(?:tkrtst|tkrtle)$/i.test(target.path)) && !impact.nativeGraph.complete) refusals.push(...impact.nativeGraph.problems.map((problem) => use("(native ownership)", problem)));
    if (targets.some((target) => /\.(?:tkrtst|tkrtle)$/i.test(target.path))) refusals.push(...nativeSavedRefusals(captured));
    let footprintChanged = draft.footprintChanged;
    let generatedOutputs: readonly { readonly path: string; readonly producer: string }[] = purpose === "initial" ? draft.generatedOutputs : [];
    if (purpose !== "initial" && targets.some((target) => /\.(?:tkrtst|tkrtle)$/i.test(target.path))) {
      const validated = await validateCurationNativeProposal({ current: captured, projectId: options.projectId, projectFolder: options.owner.projectFolder, targets, validateGeneratedOutput });
      refusals.push(...validated.problems.map((problem) => use(problem.path, problem.message)));
      footprintChanged = validated.footprintChanged;
      generatedOutputs = validated.generatedOutputs;
    }
    const reviewFiles = [...targets];
    if (purpose === "initial") for (const path of draft.readPaths) {
      if (targetKeys.has(curationPathKey(path))) continue;
      const file = captured.files.get(curationPathKey(path));
      if (file !== undefined) reviewFiles.push({ path: file.path, bytes: file.bytes, expectedBefore: file.bytes, dependsOn: [] });
    }
    const changedAt = new Map<string, Set<number>>();
    for (const changed of impact.changedIndices) {
      const key = curationPathKey(changed.target);
      const indices = changedAt.get(key) ?? new Set<number>();
      indices.add(changed.index); changedAt.set(key, indices);
    }
    const knownUses: CurationUse[] = [];
    const seenUses = new Set<string>();
    for (const entries of [impact.knownUses, impact.nativeUses]) for (const entry of entries) {
      const key = [entry.path, entry.field, entry.reference, entry.target, entry.tileIndex, entry.origin].join("\0");
      if (seenUses.has(key)) continue;
      seenUses.add(key);
      knownUses.push({ path: entry.path, location: entry.field, message: `${entry.origin}: ${entry.reference} → ${entry.target}${entry.tileIndex === null ? "" : `, tile ${entry.tileIndex}`}` });
    }
    const view: CurationReview = {
      id: `curation-${sessionId}-${++reviewSequence}`, purpose,
      files: reviewFiles.map((target) => {
        const before = savedBefore(target);
        const needsSave = options.workspace.curationPending(target.path) !== null;
        const legacy = purpose === "initial" ? [draft.left, draft.right].find((pane) => pane?.path === target.path)?.legacy ?? null : null;
        return {
          path: target.path,
          action: sameCurationBytes(before, target.bytes) && !needsSave ? "unchanged" : target.bytes === null ? "delete" : before === null ? "create" : "replace",
          beforeOrder: orderOf(target.path, before),
          afterOrder: afterOrder(target.path, target.bytes, legacy).map((label, index) => changedAt.get(curationPathKey(target.path))?.has(index + 1) ? `${label} — changed pixels` : label),
          explanation: [...notices.filter((entry) => entry.path === target.path).map((entry) => entry.message),
            ...(needsSave ? ["The accepted buffer still needs Save; Before shows the persisted version."] : [])].join("; "),
        };
      }),
      knownUses,
      uncertainUses: [...impact.dynamicUncertainty.map((entry) => use("RPGCode", entry)), ...impact.unsupportedFiles.map((path) => use(path, "This file's dynamically constructed references cannot be proven by static review.")), ...notices.filter((entry) => entry.status === "retained" || !targetKeys.has(curationPathKey(entry.path))).map((entry) => use(entry.path, `${entry.status === "refused" ? "Not applied: " : ""}${entry.message}`))],
      rebuildPaths: impact.dependentRebuildPaths, refusals, changedIndices: impact.changedIndices.length > 0 || repairedLegacy.size > 0,
      changedBrushFootprint: footprintChanged, nonAtomicCreation: targets.some((target) => savedBefore(target) === null && target.bytes !== null),
    };
    const stale = await captured.verify(new Map());
    if (stale !== null) throw new Error(stale);
    reviewed = { view, targets, inputs: captured, restores, repairedLegacy, generatedOutputs, durableReceipts };
    message = null;
  };
  const refreshRecovery = async (): Promise<readonly CheckpointGroup[]> => {
    const listed = await options.workspace.checkpoints.list();
    if (!listed.ok) throw new Error(listed.error.message);
    const groups = listed.value.filter((entry): entry is CheckpointGroup => "schema" in entry && entry.schema === 4 && entry.curationOwner !== null && sameOwner(entry.curationOwner, options.owner));
    recovery = groups.map(recoveryEntry);
    return groups;
  };
  const rejectOverlappingHistory = (targets: readonly { readonly path: string }[], restores: string | null): void => {
    if (restores !== null && draft.retainedPublicationLineage.has(restores)) return;
    const affectedPaths = new Set(targets.map((target) => curationPathKey(target.path)));
    const overlaps = (state: Draft): boolean => [...state.targets.keys()].some((path) => affectedPaths.has(path))
      || [state.left, state.right].some((pane) => pane !== null && affectedPaths.has(curationPathKey(pane.path)));
    if ([...undo, ...redo].some(overlaps)) {
      throw new Error("Recovery overlaps Undo or Redo history. Apply or discard the draft before restoring these files.");
    }
  };
  const hasStaleHistory = (captured: CurationProjectInputs): boolean => {
    const isStale = (state: Draft): boolean => [state.left, state.right].some((pane) => {
      if (pane === null) return false;
      const file = captured.files.get(curationPathKey(pane.path));
      return !sameCurationBytes(pane.baselineBytes, file?.savedBytes ?? null);
    });
    return [...undo, ...redo].some(isStale);
  };
  const rejectStaleHistory = (): void => {
    if (recoveryLockRoots.size > 0 || !hasStaleHistory(currentInputs())) return;
    staleHistoryLocked = true;
    needsRecovery = true;
    throw new Error("External changes make Undo or Redo stale. Draft history was retained; explicitly discard it before editing or recovering these files.");
  };
  const recover = async (request: Extract<CurationRequest, { action: "recover" }>): Promise<void> => {
    if (draft.targets.size > 0 && !needsRecovery) throw new Error("Apply or discard the current draft before opening recovery.");
    reviewed = null;
    await capture();
    rejectStaleHistory();
    const group = (await refreshRecovery()).find((entry) => entry.id === request.groupId);
    if (group === undefined) throw new Error("The curation checkpoint is unavailable or belongs to another original game.");
    const versions = await Promise.all(group.files.map(async (file) => {
      const before = await options.workspace.checkpoints.preview(group.id, file.path, "before");
      const after = await options.workspace.checkpoints.preview(group.id, file.path, "after");
      if (!before.ok || !after.ok) throw new Error(!before.ok ? before.error.message : !after.ok ? after.error.message : "Checkpoint preview failed.");
      return { path: file.path, before: before.value?.bytes ?? null, after: after.value?.bytes ?? null };
    }));
    const result = await planCurationRecovery({ source: group, versions, current: currentInputs(), mode: request.mode, repairPaths: request.repairPaths, adoptPaths: request.adoptPaths });
    rejectOverlappingHistory(result.targets, group.id);
    const durableReceipts = new Set(group.files.filter((file) => file.status === "written" && file.writeReceipt === true).map((file) => curationPathKey(file.path)));
    await review(result.targets.map((target) => ({ ...target, expectedBefore: target.expectedBefore ?? null, dependsOn: target.dependsOn ?? [] })), request.mode, group.id, request.mode === "remaining" ? request.repairPaths : [], result.notices, durableReceipts);
  };
  const historyReview = async (request: Extract<CurationRequest, { action: "history-review" }>): Promise<void> => {
    if (draft.targets.size > 0) throw new Error("Apply or discard the current draft before reviewing a historical replacement.");
    reviewed = null;
    await capture();
    rejectStaleHistory();
    const versions: { path: string; bytes: Uint8Array | null }[] = [];
    let restores: string | null = null;
    if (request.source.kind === "timeline") {
      const preview = await options.workspace.history.preview(request.source.entryId);
      if (preview === null) throw new Error("This timeline version is no longer available.");
      versions.push({ path: preview.entry.path, bytes: preview.bytes });
      restores = request.source.entryId;
    } else {
      const source = request.source;
      const listed = await options.workspace.checkpoints.list();
      if (!listed.ok) throw new Error(listed.error.message);
      const group = listed.value.find((entry): entry is CheckpointGroup => "schema" in entry && entry.id === source.groupId);
      if (group === undefined) throw new Error("This checkpoint is no longer available.");
      if (group.schema === 4) throw new Error("Choose Remaining or Inverse for a curation checkpoint.");
      restores = group.id;
      for (const file of group.files) {
        if (source.path !== null && file.path !== source.path) continue;
        const preview = await options.workspace.checkpoints.preview(group.id, file.path, group.reason === "named" ? "after" : "before");
        if (!preview.ok) throw new Error(preview.error.message);
        versions.push({ path: file.path, bytes: preview.value?.bytes ?? null });
      }
    }
    let protectedPaths = 0;
    for (const version of versions) {
      await scope(version.path);
      const protection = await options.workspace.checkpoints.curationProtection(version.path);
      if (!protection.ok) throw new Error(protection.error.message);
      if (protection.value !== null) {
        protectedPaths += 1;
        if (protection.value.groups.some((group) => !sameOwner(group.owner, options.owner))) throw new Error(`${version.path} has a different original owner recorded in curation history.`);
      }
    }
    if (protectedPaths === 0) throw new Error("This selection has no curation protection; use ordinary document history.");
    const result = await planCurationHistoricalReplacement({ owner: options.owner, versions, current: currentInputs() });
    rejectOverlappingHistory(result.targets, restores);
    await review(result.targets.map((target) => ({ ...target, expectedBefore: target.expectedBefore ?? null, dependsOn: target.dependsOn ?? [] })), "inverse", restores, [], result.notices);
  };
  const confirm = async (request: Extract<CurationRequest, { action: "confirm" }>, isReceivingCurrent: () => boolean): Promise<void> => {
    const accepted = reviewed;
    if (accepted === null || request.reviewId !== accepted.view.id) throw new Error("This review is no longer current.");
    if (accepted.view.refusals.length > 0) throw new Error("Resolve the review's refusals before applying it.");
    if (accepted.view.changedIndices && !request.acknowledgeIndices) throw new Error("Acknowledge the changed legacy indices before applying.");
    if (accepted.view.changedBrushFootprint && !request.acknowledgeFootprint) throw new Error("Acknowledge the changed saved-brush footprint before applying.");
    if (accepted.view.nonAtomicCreation && !request.acknowledgeNonAtomic) throw new Error("Acknowledge the single-user, non-atomic file creation boundary before applying.");
    const deletionPrerequisites = new Set(accepted.targets.filter((target) => target.bytes === null)
      .flatMap((target) => target.dependsOn ?? []).map(curationPathKey));
    const unchangedPrerequisites = accepted.targets.filter((target) => (!deletionPrerequisites.has(curationPathKey(target.path))
      || accepted.durableReceipts.has(curationPathKey(target.path)))
      && target.bytes !== null
      && sameCurationBytes(target.expectedBefore, target.bytes)
      && sameCurationBytes(accepted.inputs.files.get(curationPathKey(target.path))?.savedBytes ?? null, target.bytes)
      && options.workspace.curationPending(target.path) === null).map((target) => target.path);
    const authority: CurationPublicationAuthority = {
      reviewId: accepted.view.id, purpose: accepted.view.purpose, restores: accepted.restores,
      unchangedPrerequisites,
      isCurrent: () => isReceivingCurrent() && reviewed === accepted && options.isCurrent() && !controller.signal.aborted && accepted.inputs.isCurrent(),
      async validate(group) {
        const completed = new Map<string, Uint8Array | null>();
        for (const file of group?.files ?? []) if (file.status === "written") {
          const target = accepted.targets.find((entry) => entry.path === file.path);
          if (target === undefined) return "A checkpoint receipt is outside its reviewed target set.";
          completed.set(file.path, target.bytes);
        }
        const stale = await accepted.inputs.verify(completed);
        if (stale !== null) return stale;
        const proposed = proposedCurationInputs(accepted.inputs, options.projectId, accepted.targets);
        const proposedPaths = new Set(accepted.targets.map((target) => curationPathKey(target.path)));
        for (const output of accepted.generatedOutputs) {
          const refusal = await validateGeneratedOutput(output.path, output.producer, proposed, proposedPaths);
          if (refusal !== null) return refusal;
        }
        return null;
      },
      async guard(path, before, after) {
        try { await scope(path); } catch (error) { return messageOf(error); }
        const reviewed = accepted.targets.find((target) => target.path === path);
        const exactAcceptedWrite = reviewed !== undefined
          && sameCurationBytes(before, reviewed.expectedBefore)
          && sameCurationBytes(after, reviewed.bytes);
        const repairing = accepted.repairedLegacy.has(curationPathKey(path));
        const refusal = eligible(accepted.inputs, path, accepted.view.purpose !== "initial", repairing, exactAcceptedWrite, exactAcceptedWrite && repairing);
        if (refusal !== null) return refusal;
        return /\.(?:tst|iso)$/i.test(path) ? claimed(path, accepted.inputs) : null;
      },
      onAccepted(path, before, after, evidence) {
        if (evidence !== null && !accepted.inputs.accepted(path, evidence.instance, evidence.beforeRevision, evidence.acceptedRevision)) throw new Error(`${path} changed during its accepted replacement.`);
        if (evidence === null && !sameCurationBytes(before, after) && options.workspace.documents().some((doc) => curationPathKey(doc.identity.path) === curationPathKey(path))) throw new Error(`${path} was accepted without its open-document revision evidence.`);
      },
    };
    const previous = draft;
    const publicationOwnsDraft = accepted.restores === null || previous.retainedPublicationLineage.has(accepted.restores);
    const prepared = await options.workspace.checkpoints.prepareCuration(accepted.targets.map((target) => ({
      ...target, checkpointBefore: accepted.inputs.files.get(curationPathKey(target.path))?.savedBytes ?? null,
    })), options.owner, authority);
    if (!prepared.ok) {
      const group = prepared.capturedGroup;
      if (group === null) throw new Error(prepared.error.message);
      if (publicationOwnsDraft) draft = { ...previous, retainedPublicationLineage: new Set([...previous.retainedPublicationLineage, group.id]) };
      reviewed = null;
      retainRecoveryLock(group.id, accepted.restores);
      needsRecovery = true;
      recovery = [recoveryEntry(group), ...recovery.filter((entry) => entry.id !== group.id)];
      message = `${prepared.error.message} Review checkpoint ${group.id} before any further writes.`;
      return;
    }
    const result = await options.workspace.checkpoints.publishCuration(prepared.value.id, authority);
    reviewed = null;
    if (!result.ok) {
      retainRecoveryLock(prepared.value.id, accepted.restores);
      needsRecovery = true;
      if (publicationOwnsDraft) draft = { ...previous, retainedPublicationLineage: new Set([...previous.retainedPublicationLineage, prepared.value.id]) };
      recovery = [recoveryEntry(prepared.value), ...recovery.filter((entry) => entry.id !== prepared.value.id)];
      message = `${result.error.message} Review checkpoint ${prepared.value.id} before any further writes.`;
      return;
    }
    const publication = result.value;
    published = publication.files.some((file) => file.writeReceipt);
    recovery = [recoveryEntry(publication), ...recovery.filter((entry) => entry.id !== publication.id)];
    const failed = publication.files.find((file) => file.status !== "written");
    if (failed !== undefined) {
      retainRecoveryLock(publication.id, accepted.restores);
      needsRecovery = true;
      const acceptedInPublication = publication.files.some((file) => file.writeReceipt || options.workspace.curationPending(file.path)?.groupId === publication.id);
      if (publicationOwnsDraft) {
        draft = acceptedInPublication
          ? { ...previous, retainedPublicationId: publication.id, retainedPublicationLineage: new Set([...previous.retainedPublicationLineage, publication.id]) }
          : { ...previous, retainedPublicationLineage: new Set([...previous.retainedPublicationLineage, publication.id]) };
      }
      message = `Publication stopped at ${failed.path}: ${failed.message ?? failed.status}. Review the current remaining changes or inverse; nothing was blindly retried.`;
      return;
    }
    if (publicationOwnsDraft) {
      draft = { ...emptyDraft(), left: previous.left, right: previous.right };
      undo.length = 0; redo.length = 0; previews.clear(); insertion = null;
    }
    let refreshWarning: string | null = null;
    let refreshedInputs: CurationProjectInputs | null = null;
    try {
      refreshedInputs = await capture();
      for (const pane of ["left", "right"] as const) if (previous[pane] !== null) {
        try {
          const opened = openPane(previous[pane]!.path);
          const index = previous[pane]!.selected;
          const selected = index !== null && index <= count(opened) ? index : null;
          draft = { ...draft, [pane]: { ...opened, selected, pageStart: pageFor(opened.pageStart, selected) },
            readPaths: new Set([...draft.readPaths, opened.path]) };
        } catch (error) {
          refreshWarning ??= `Could not refresh ${previous[pane]!.path}: ${messageOf(error)}`;
          const failedPath = curationPathKey(previous[pane]!.path);
          draft = { ...draft, [pane]: null, readPaths: new Set([...draft.readPaths].filter((path) => curationPathKey(path) !== failedPath)) };
        }
      }
    } catch (error) {
      refreshWarning = `Could not refresh the published panes: ${messageOf(error)}`;
      if (publicationOwnsDraft) draft = emptyDraft();
    }
    if (publicationOwnsDraft) { undo.length = 0; redo.length = 0; staleHistoryLocked = false; }
    if (accepted.restores !== null) {
      const resolvedRoot = recoveryLockRoots.get(accepted.restores);
      if (resolvedRoot !== undefined) {
        for (const [groupId, root] of recoveryLockRoots) if (root === resolvedRoot) recoveryLockRoots.delete(groupId);
      }
    }
    if (!publicationOwnsDraft && recoveryLockRoots.size === 0 && refreshedInputs !== null && hasStaleHistory(refreshedInputs)) {
      staleHistoryLocked = true;
    }
    needsRecovery = staleHistoryLocked || recoveryLockRoots.size > 0;
    message = staleHistoryLocked
      ? `Curation saved. Undo or Redo history references an older saved baseline; the history is retained and editing is locked until explicit discard.${refreshWarning === null ? "" : ` ${refreshWarning}`}`
      : refreshWarning === null
        ? "Curation saved. Native generated outputs are rebuilt by the existing preview and play providers when requested."
        : `Curation saved. ${refreshWarning} Reopen the tileset after confirming the original game is available; the saved result is durable, and the prior panes are no longer editable.`;
  };

  const paneSnapshot = async (pane: PaneDraft | null): Promise<CurationPane | null> => {
    if (pane === null) return null;
    const rows: CurationTileRow[] = [];
    const overlay = needsRecovery && inputs !== null ? proposedCurationInputs(inputs, options.projectId, draft.targets.values()) : stagedInputs();
    const artwork = createCurationArtwork(overlay, options.projectId);
    try {
      for (let index = pane.pageStart; index <= Math.min(count(pane), pane.pageStart + PAGE_SIZE - 1); index += 1) {
        const key = `${pane.path}:${index}`;
        let row = previews.get(key);
        if (row === undefined) {
          let picture: CurationTileRow["picture"] = null;
          let problem: string | null = null;
          try {
            if (pane.legacy !== null) {
              const preview = legacyTilesetTilePreview(pane.legacy, index);
              if (!preview.ok) throw new Error(preview.error.message);
              picture = rowMajorPicture(preview.value.width, preview.value.height, preview.value.pixels);
            } else {
              const path = pane.members[index - 1]!;
              const tileBytes = overlay.files.get(curationPathKey(path))?.bytes;
              const paletteBytes = overlay.files.get(curationPathKey(pane.path))?.bytes;
              if (tileBytes === undefined || tileBytes === null || paletteBytes === undefined || paletteBytes === null) throw new Error("Native tile or palette is unreadable.");
              const tile = readTile(utf8Decode(tileBytes));
              const palette = readTileset(utf8Decode(paletteBytes));
              if (!tile.ok || !palette.ok) throw new Error("Native tile or palette is invalid.");
              const visual = tile.tile.visual;
              const firstFrame = visual.timeline?.frames[0];
              const sample = visual.sample ?? visual.cels.find((cel) => cel.id === firstFrame?.cel)?.sample;
              if (sample === undefined) throw new Error("Native tile has no authored sample.");
              const crop = await artwork.resolveCrop(sample);
              const encoded = encodeSceneTileCrop(palette.tileset.outputBinding.detail, crop.image, crop.rect, tile.tile.visual.transparent, tile.tile.kitbash);
              if (!encoded.ok) throw new Error(encoded.error.message);
              const detail = tilesetDetail(palette.tileset.outputBinding.detail)!;
              const expanded = expandTileToRgba({ version: 20, detail, tiles: [encoded.tile], residue: new Uint8Array(0) }, 0);
              if (!expanded.ok) throw new Error(expanded.error.message);
              picture = rowMajorPicture(detail.size, detail.size, expanded.value);
            }
          } catch (error) { problem = messageOf(error); }
          row = { index, label: pane.legacy === null ? pane.members[index - 1]! : `Tile ${index}`, identity: pane.legacy === null ? pane.members[index - 1]! : null, picture, problem };
          if (previews.size >= 128) previews.clear();
          previews.set(key, row);
        }
        rows.push(row);
      }
    } finally { artwork.release(); }
    return { path: pane.path, kind: pane.kind, format: pane.legacy === null ? "Native palette" : `${pane.legacy.version === 30 ? "ISO" : "TST"} · detail ${pane.legacy.detail}`, tileCount: count(pane), selected: pane.selected, pageStart: pane.pageStart, rows, changed: draft.targets.has(curationPathKey(pane.path)) };
  };
  const insertionSnapshot = (): CurationInsertionPreview | null => {
    if (insertion === null) return null;
    const pane = insertion.candidate[insertion.pane]!;
    if (insertion.rows === null) {
      const rows: CurationTileRow[] = [];
      for (let index = insertion.pageStart; index <= Math.min(insertion.labels.length, insertion.pageStart + PAGE_SIZE - 1); index += 1) {
        const position = insertion.position + index - 1;
        const preview = legacyTilesetTilePreview(pane.legacy!, position);
        if (!preview.ok) throw new Error(preview.error.message);
        rows.push({ index: position, label: insertion.labels[index - 1]!, identity: null, picture: rowMajorPicture(preview.value.width, preview.value.height, preview.value.pixels), problem: null });
      }
      insertion.rows = rows;
    }
    return { kind: insertion.kind, targetPath: pane.path, position: insertion.position, total: insertion.labels.length, pageStart: insertion.pageStart, rows: insertion.rows };
  };
  const snapshot = async (): Promise<CurationSnapshot> => ({
    owner: options.owner, candidates, left: await paneSnapshot(draft.left), right: await paneSnapshot(draft.right), activePane, columns,
    canUndo: !needsRecovery && insertion === null && undo.length > 0, canRedo: !needsRecovery && insertion === null && redo.length > 0, staged: draft.targets.size > 0,
    insertionPreview: insertionSnapshot(), needsRecovery, review: reviewed?.view ?? null,
    recovery, acceptedUnsaved: (await Promise.all(options.workspace.documents().map(async (doc) => await ownsPending(doc.identity.path) ? doc.identity.path : null))).filter((path): path is string => path !== null), message, published, closed,
  });
  const dispatch = async (request: CurationRequest, isReceivingCurrent: () => boolean): Promise<PlatformResult<CurationSnapshot>> => {
    try {
      if (!isReceivingCurrent()) throw new Error("This curation view is no longer current.");
      published = false;
      if (!options.isCurrent()) throw new Error("The original project is closed or no longer selected.");
      if (insertion !== null && !["accept-insertion", "cancel-insertion", "insertion-preview-page", "display", "page", "discard", "cancel", "recovery-list"].includes(request.action)) throw new Error("Insert or cancel the decoded preview before changing the draft.");
      if (needsRecovery && ["open", "choose", "operate", "undo", "redo", "review", "history-review"].includes(request.action)) throw new Error("Publication stopped. Inspect the retained draft, then review remaining changes or an inverse, or explicitly discard it.");
      if (request.action === "open") {
        closed = false;
        if (draft.targets.size > 0) throw new Error("Apply or discard the current draft before choosing another tileset.");
        await capture();
        insertion = null; needsRecovery = false;
        const pane = openPane(request.path);
        draft = { ...emptyDraft(), left: pane, readPaths: new Set([pane.path]) }; undo.length = 0; redo.length = 0; reviewed = null; published = false; activePane = "left";
        await refreshRecovery();
      } else if (request.action === "cancel") {
        draft = emptyDraft(); undo.length = 0; redo.length = 0; reviewed = null; insertion = null; clearAllRecoveryLocks(); closed = true; published = false;
      } else if (request.action === "discard") {
        const previous = draft;
        await capture();
        if (!isReceivingCurrent()) throw new Error("This curation view is no longer current.");
        draft = emptyDraft(); undo.length = 0; redo.length = 0; reviewed = null; insertion = null;
        for (const pane of ["left", "right"] as const) if (previous[pane] !== null) draft = { ...draft, [pane]: openPane(previous[pane]!.path) };
        draft = { ...draft, readPaths: new Set([draft.left?.path, draft.right?.path].filter((path): path is string => path !== undefined)) };
        clearAllRecoveryLocks();
      } else if (request.action === "recovery-list") { if (inputs === null) await capture(); await refreshRecovery(); }
      else if (request.action === "recover") { await recover(request); closed = false; }
      else if (request.action === "history-review") { await historyReview(request); closed = false; }
      else if (request.action === "discard-accepted") {
        const previous = draft;
        const pending = options.workspace.curationPending(request.path);
        if (pending === null) throw new Error("There is no accepted-unsaved curation buffer at this path.");
        const hasLaterDraft = draft.targets.size > 0 || undo.length > 0 || redo.length > 0 || insertion !== null;
        if (hasLaterDraft && draft.retainedPublicationId !== pending.groupId) {
          throw new Error("Apply, undo, or discard later staged changes before discarding this accepted curation buffer.");
        }
        await scope(request.path);
        if (!await ownsPending(request.path)) throw new Error("This accepted buffer belongs to a different original game.");
        if (!isReceivingCurrent()) throw new Error("This curation view is no longer current.");
        const discarded = await options.workspace.discardCurationPending(request.path, pending.acceptedEditId, isReceivingCurrent);
        if (!discarded.ok) throw new Error(discarded.reason === "cancelled" ? "Discard was cancelled." : discarded.failure.message);
        clearRecoveryLock(pending.groupId);
        await capture(); reviewed = null;
        draft = emptyDraft();
        for (const pane of ["left", "right"] as const) if (previous[pane] !== null) {
          try { draft = { ...draft, [pane]: openPane(previous[pane]!.path, draft) }; }
          catch (error) { message ??= `Could not refresh ${previous[pane]!.path}: ${messageOf(error)}`; draft = { ...draft, [pane]: null }; }
        }
        draft = { ...draft, readPaths: new Set([draft.left?.path, draft.right?.path].filter((path): path is string => path !== undefined)) };
        undo.length = 0; redo.length = 0; previews.clear(); insertion = null; staleHistoryLocked = false; needsRecovery = recoveryLockRoots.size > 0;
      } else {
        currentInputs();
        if (request.action === "accept-insertion") {
          if (insertion === null) throw new Error("There is no decoded insertion preview.");
          const stale = await currentInputs().verify(new Map());
          if (stale !== null) throw new Error(stale);
          const candidate = insertion.candidate;
          insertion = null;
          setDraft(candidate);
        } else if (request.action === "cancel-insertion") {
          insertion = null; message = null;
        } else if (request.action === "insertion-preview-page") {
          if (insertion === null || !Number.isInteger(request.start) || request.start < 1 || request.start > insertion.labels.length) throw new Error("The requested preview page is outside the matched tiles.");
          insertion.pageStart = request.start; insertion.rows = null;
        } else
        if (request.action === "choose") {
          if (draft.targets.size > 0 && !request.discardDraft) throw new Error("Apply or explicitly discard the staged changes before changing panes.");
          let state = draft;
          if (request.discardDraft) {
            state = emptyDraft();
            const previousOther = draft[request.pane === "left" ? "right" : "left"];
            if (previousOther !== null) state = { ...state, [request.pane === "left" ? "right" : "left"]: openPane(previousOther.path, state) };
          }
          const other = state[request.pane === "left" ? "right" : "left"];
          const pane = request.path === null ? null : openPane(request.path, state);
          if (pane !== null && other !== null && curationPathKey(pane.path) === curationPathKey(other.path)) throw new Error("Both panes cannot name the same file, including case aliases.");
          if (pane !== null && other !== null && pane.kind !== other.kind) throw new Error("Both panes must be legacy sets or both native palettes.");
          draft = { ...state, [request.pane]: pane, readPaths: new Set([...(state.readPaths), ...(pane === null ? [] : [pane.path])]) };
          undo.length = 0; redo.length = 0; reviewed = null; previews.clear(); activePane = request.pane;
        } else if (request.action === "select" || request.action === "page") {
          const pane = draft[request.pane];
          if (pane === null) throw new Error("Choose a tileset for this pane first.");
          if (request.action === "select") {
            if (request.index !== null && (!Number.isInteger(request.index) || request.index < 1 || request.index > count(pane))) throw new Error("The selected tile index is outside this pane.");
            draft = { ...draft, [request.pane]: { ...pane, selected: request.index, pageStart: pageFor(pane.pageStart, request.index) } }; activePane = request.pane;
          } else {
            if (!Number.isInteger(request.start) || request.start < 1 || request.start > Math.max(1, count(pane))) throw new Error("The requested page is outside this pane.");
            const selected = pane.selected !== null && pageContains(request.start, pane.selected) ? pane.selected : null;
            draft = { ...draft, [request.pane]: { ...pane, pageStart: request.start, selected } };
          }
        } else if (request.action === "display") {
          if (!Number.isInteger(request.columns) || request.columns < 1 || request.columns > 32) throw new Error("Display columns must be between 1 and 32.");
          columns = request.columns;
        } else if (request.action === "operate") await operate(request.operation);
        else if (request.action === "undo" || request.action === "redo") {
          const source = request.action === "undo" ? undo : redo;
          const target = request.action === "undo" ? redo : undo;
          const next = source.pop();
          if (next !== undefined) { target.push(draft); draft = next; reviewed = null; previews.clear(); }
        } else if (request.action === "review") await review([...draft.targets.values()], "initial", null, []);
        else if (request.action === "confirm") await confirm(request, isReceivingCurrent);
      }
      return platformOk(await snapshot());
    } catch (error) { return platformError("io-error", messageOf(error)); }
  };
  return {
    dispatch(request, receivesCurrent = null) {
      const isReceivingCurrent = receivesCurrent ?? (() => true);
      if (request.action === "cancel" && options.isCurrent() && isReceivingCurrent()) controller.abort();
      const next = serial.then(() => dispatch(request, isReceivingCurrent));
      serial = next.then(() => undefined, () => undefined);
      return next;
    },
  };
}
