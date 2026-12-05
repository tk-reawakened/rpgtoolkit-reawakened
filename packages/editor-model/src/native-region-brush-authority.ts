import { utf8Decode } from "@tk-reawakened/core";
import { documentId, foldId, readTileset } from "@tk-reawakened/native-data";
import { platformError, type FileSystemService, type ReadSignal } from "@tk-reawakened/platform-services";
import type { ArtworkSourceInput } from "./artwork-source-preview.ts";
import { checkpointFilePath } from "./checkpoint-groups.ts";
import { sha256Hex } from "./document-history.ts";
import { listNativeBrushFiles } from "./native-region-brush.ts";
import { declaredProjectLayoutOfMainFromBytes, projectLayoutOwnerForDocumentPath, type ProjectLayoutOwner } from "./reserved-folders.ts";
import type { SceneBuildOwnershipReader } from "./scene-build-ownership.ts";
import type { SceneInputStateCheck } from "./scene-input-state.ts";

const identity = (path: string): string => foldId(documentId(path));
export function nativeBrushCreationAuthority(options: {
  readonly fs: Pick<FileSystemService, "listProject" | "readProjectBounded">;
  readonly projectId: string;
  readonly projectFolder: string;
  readonly ownership: SceneBuildOwnershipReader;
  readonly signal: ReadSignal;
  readonly checkInputState: SceneInputStateCheck | null;
  readonly isCurrent: () => boolean;
  readonly checkScope: (() => Promise<string | null>) | null;
}) {
  const { fs: storage, projectId, projectFolder, ownership, signal, checkInputState, isCurrent, checkScope } = options;
  const active = (): boolean => !signal.aborted && isCurrent();
  const stopped = (): string | null => active() ? null : "The artwork, selected region or project changed. Try again.";
  const requireActive = (): void => { const refusal = stopped(); if (refusal !== null) throw new Error(refusal); };
  const scopeRefusal = async (): Promise<string | null> => {
    const refusal = stopped();
    if (refusal !== null) return refusal;
    const changed = await checkScope?.();
    return stopped() ?? changed ?? null;
  };
  const fs: Pick<FileSystemService, "listProject" | "readProjectBounded"> = {
    async listProject(requested, path) {
      if (requested !== projectId || !active()) return platformError("unavailable", stopped() ?? "The brush's project is unavailable.");
      const result = await storage.listProject(projectId, path);
      return active() ? result : platformError("unavailable", stopped()!);
    },
    async readProjectBounded(requested, path, maxBytes, readSignal) {
      if (requested !== projectId || !active() || readSignal.aborted) return platformError("unavailable", stopped() ?? "The brush read was cancelled.");
      const result = await storage.readProjectBounded(projectId, path, maxBytes, readSignal);
      return active() && !readSignal.aborted ? result : platformError("unavailable", stopped() ?? "The brush read was cancelled.");
    },
  };
  const declaredOwners = async (): Promise<ProjectLayoutOwner[]> => {
    const mains: string[] = [];
    const pending = [""];
    while (pending.length > 0) {
      const folder = pending.pop()!;
      const listed = await fs.listProject(projectId, folder);
      requireActive();
      if (!listed.ok) {
        if (listed.error.code === "not-found") continue;
        throw new Error(`Cannot resolve declared game ownership in ${folder || "the project"}: ${listed.error.message}`);
      }
      for (const entry of listed.value) {
        const path = folder === "" ? entry.name : `${folder}/${entry.name}`;
        if (entry.kind === "directory") pending.push(path);
        else if (entry.kind === "file" && /\.gam$/i.test(entry.name)) mains.push(path);
      }
    }
    const owners: ProjectLayoutOwner[] = [];
    for (const mainPath of mains) {
      const bytes = await fs.readProjectBounded(projectId, mainPath, 4 * 1024 * 1024, signal);
      requireActive();
      if (!bytes.ok) throw new Error(`Cannot resolve game ownership from ${mainPath}: ${bytes.error.message}`);
      const layout = await declaredProjectLayoutOfMainFromBytes({ list: (path) => fs.listProject(projectId, path) }, bytes.value, mainPath);
      requireActive();
      if (layout !== null) owners.push({ mainPath, layout });
    }
    return owners;
  };
  const canonical = (path: string): Promise<string> => checkpointFilePath((folder) => fs.listProject(projectId, folder), path);
  const absence = async (path: string): Promise<string | null> => {
    const resolved = await canonical(path);
    requireActive();
    if (resolved !== path) return `${path} has a differently-cased existing path; choose another brush name.`;
    const slash = path.lastIndexOf("/");
    const listed = await fs.listProject(projectId, slash < 0 ? "" : path.slice(0, slash));
    requireActive();
    if (!listed.ok) return listed.error.code === "not-found" ? null : listed.error.message;
    return listed.value.some((entry) => identity(entry.name) === identity(path.slice(slash + 1))) ? `${path} already exists; choose another brush name.` : null;
  };
  const inputRefusal = (paths: Iterable<string>): string | null => {
    const stoppedMessage = stopped();
    if (stoppedMessage !== null) return stoppedMessage;
    const checked = checkInputState?.(paths);
    return checked !== undefined && !checked.ok ? checked.message : null;
  };
  const verifyInputs = async (inputs: ReadonlyMap<string, ArtworkSourceInput>): Promise<string | null> => {
    const refused = inputRefusal(inputs.keys());
    if (refused !== null) return refused;
    for (const [path, expected] of inputs) {
      if (await canonical(path) !== path) return `${path} changed while creating the brush.`;
      const bytes = await fs.readProjectBounded(projectId, path, expected.byteLength, signal);
      if (!bytes.ok) return bytes.error.message;
      if (bytes.value.byteLength !== expected.byteLength || await sha256Hex(bytes.value) !== expected.sha256) return `${path} changed while creating the brush.`;
      requireActive();
    }
    return inputRefusal(inputs.keys());
  };
  const claimRefusal = async (output: string, owner: string, reservedTiles: ReadonlySet<string>): Promise<string | null> => {
    const occupied = await absence(output);
    if (occupied !== null) return occupied;
    const paths = await listNativeBrushFiles({ projectId, projectFolder, fs, signal });
    if (!paths.ok) return paths.message;
    const owners = await declaredOwners();
    const scope = await scopeRefusal();
    if (scope !== null) return scope;
    const outputOwner = projectLayoutOwnerForDocumentPath(output, owners);
    if (outputOwner === null) return `Cannot resolve declared owner for ${output}.`;
    if (identity(outputOwner.layout.projectFolder) !== identity(projectFolder)) return `The declared owner for ${output} no longer matches the selected game.`;
    for (const path of paths.paths) {
      if (!/\.tkrtst$/i.test(path) || identity(path) === identity(owner)) continue;
      const bytes = await fs.readProjectBounded(projectId, path, 4 * 1024 * 1024, signal);
      if (!bytes.ok) return bytes.error.message;
      const parsed = readTileset(utf8Decode(bytes.value));
      if (!parsed.ok) return `${path}: cannot verify generated-output claims: ${parsed.problems.map(({ message }) => message).join("; ")}`;
      const candidateOwner = projectLayoutOwnerForDocumentPath(path, owners);
      if (candidateOwner === null) return `Cannot resolve declared owner for ${path}.`;
      const target = [candidateOwner.layout.projectFolder, parsed.tileset.outputBinding.target].filter(Boolean).join("/");
      if (identity(target) === identity(output)) return `${output} is already claimed by ${path}; choose another brush name.`;
      const shared = parsed.tileset.tiles.find(({ tile }) => reservedTiles.has(identity(tile)));
      if (shared !== undefined) return `${shared.tile} is already claimed by ${path}; choose another brush name.`;
    }
    requireActive();
    const pending = await ownership.isPending(output);
    requireActive();
    if (!pending.ok) return pending.error.message;
    if (pending.value) return `${output} has an unresolved generated-output claim. Choose another brush name.`;
    const receipt = await ownership.readRecord(output);
    requireActive();
    if (!receipt.ok) return receipt.error.message;
    return receipt.value === null ? null : `${output} has retained generated-output ownership. Choose another brush name.`;
  };
  return { fs, active, requireActive, scopeRefusal, canonical, absence, inputRefusal, verifyInputs, claimRefusal };
}
