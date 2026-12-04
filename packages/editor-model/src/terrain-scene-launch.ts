import { BinaryReader, coordLayout, foldPath, pixelToTile, readMainFile, stripTypeFolder, toSlashes, usesPixelCoordinates } from "@tk-reawakened/core";
import { platformError, platformOk, prepareBoardLaunch, type BoardLaunch, type FileSystemService, type PlatformResult, type ReadSignal, type RunExpectedFile } from "@tk-reawakened/platform-services";
import { resolveDocumentPath } from "./workspace.ts";
import { sha256Hex } from "./document-history.ts";
import { compileSceneProject, sameSceneBuildBytes } from "./terrain-scene-project.ts";
import { createSceneBuildOwnershipReader, verifySceneBuildFreshness } from "./scene-build-ownership.ts";
import type { SceneInputStateCheck } from "./scene-input-state.ts";

const safePath = (path: string): boolean => path.length > 0 && !path.startsWith("/") && !path.includes("\\") && !/^[A-Za-z]:/.test(path)
  && !/[\u0000-\u001f\u007f]/.test(path) && path.split("/").every((part) => part !== "" && part !== "." && part !== "..");

/** Launch the saved scene's compiled board, not the main file's configured startup board.
 * Board starts are stored in pixels; board tests use the destination board's coordinate mode
 * (docs/spec/engine/main-loop-and-startup.md#reawakened-board-test-startup).
 */
export async function buildTerrainSceneLaunch(options: {
  readonly fs: Pick<FileSystemService, "list" | "read" | "listProject" | "readProjectBounded">;
  readonly projectId: string;
  readonly signal: ReadSignal;
  readonly checkInputState: SceneInputStateCheck | null;
  readonly main: string;
  readonly projectFolder: string;
  readonly scenePath: string;
}): Promise<PlatformResult<{ readonly launch: BoardLaunch; readonly authoringInputs: ReadonlySet<string> }>> {
  const { fs, projectId, signal, checkInputState, main, projectFolder, scenePath } = options;
  const active = (): boolean => !signal.aborted;
  const cancelled = (): PlatformResult<never> => platformError("unavailable", "Scene Play was cancelled.");
  const guarded = async <T>(operation: () => Promise<PlatformResult<T>>): Promise<PlatformResult<T>> => {
    if (!active()) return cancelled();
    const result = await operation();
    return active() ? result : cancelled();
  };
  const guardedFs = {
    ...fs,
    list: (path: string) => guarded(() => fs.list(path)),
    read: (path: string) => guarded(() => fs.read(path)),
    listProject: (project: string, path: string) => guarded(() => fs.listProject(project, path)),
    readProjectBounded: (project: string, path: string, maxBytes: number, readSignal: ReadSignal) =>
      guarded(() => fs.readProjectBounded(project, path, maxBytes, readSignal)),
  };
  if (signal.aborted) return cancelled();
  if (!safePath(main) || (projectFolder !== "" && !safePath(projectFolder)) || !safePath(scenePath) || !/\.tkrscn$/i.test(scenePath)) {
    return platformError("invalid-path", "The main, project folder and scene must use project-relative paths.");
  }
  const boardPath = `${scenePath.slice(0, -7)}.brd`;
  const boardRoot = projectFolder === "" ? "Boards/" : `${projectFolder}/Boards/`;
  if (!foldPath(boardPath).startsWith(foldPath(boardRoot))) {
    return platformError("invalid-path", `Play requires the scene to be under ${boardRoot}.`);
  }
  const resolve = async (path: string): Promise<PlatformResult<string>> => {
    if (!safePath(path)) return platformError("invalid-path", `Invalid project path ${path}.`);
    const result = await resolveDocumentPath(guardedFs, path);
    if (!result.ok) return result.kind === "read" ? { ok: false, error: result.error } : platformError("invalid-path", result.message);
    return result.exists ? platformOk(result.path) : platformError("not-found", `File ${path} was not found in the project.`);
  };
  const mainPath = await resolve(main);
  if (!mainPath.ok) return mainPath;
  const mainBytes = await guardedFs.read(mainPath.value);
  if (!mainBytes.ok) return mainBytes;
  const parsedMain = readMainFile(new BinaryReader(mainBytes.value, mainPath.value));
  if (!parsedMain.ok) return platformError("invalid-request", `Cannot read ${mainPath.value}: ${parsedMain.error.message}`);
  const reference = toSlashes(parsedMain.value.initChar);
  if (!safePath(reference)) return platformError("invalid-path", "The main file must name a valid initial character.");
  const character = stripTypeFolder("characters", reference);
  if (!safePath(character) || !/\.tem$/i.test(character)) return platformError("invalid-path", "The initial character must name a .tem file.");
  const prefix = projectFolder === "" ? "" : `${projectFolder}/`;
  const party = await resolve(`${prefix}Chrs/${character}`);
  if (!party.ok) return party;
  const build = await compileSceneProject({ fs: guardedFs, projectId, signal, checkInputState, scenePath });
  if (!build.ok) return platformError("invalid-request", build.problems.map(({ path, message }) => `${path}: ${message}`).join("; "));
  const fresh = await verifySceneBuildFreshness({ fs: guardedFs, projectId, signal, storage: createSceneBuildOwnershipReader(guardedFs) }, build.scenePath, build.built.outputs);
  if (!fresh.ok) return platformError("invalid-request", fresh.message);

  // Use the computed board for start coordinates and bind the host's entire frozen copy to these exact bytes.
  const expected = new Map<string, RunExpectedFile>([...build.inputs].map(([path, input]) => [foldPath(path), { path, sha256: input.sha256, readLimit: input.readLimit }]));
  let savedBoard: string | undefined;
  try {
    expected.set(foldPath(mainPath.value), { path: mainPath.value, sha256: await sha256Hex(mainBytes.value), readLimit: null });
    for (const { path, bytes, provenance } of build.built.outputs) {
      const actual = build.files.get(foldPath(path));
      const stale = () => platformError("invalid-request", `${path} is not current. Save the scene and try Play again.`);
      if (actual === undefined) return stale();
      const read = await guardedFs.read(actual);
      if (!read.ok) return read;
      if (!sameSceneBuildBytes(bytes, read.value)) return stale();
      expected.set(foldPath(actual), { path: actual, sha256: await sha256Hex(bytes), readLimit: provenance === null ? null : bytes.byteLength });
      if (foldPath(path) === foldPath(boardPath)) savedBoard = actual;
    }
  } catch (error) {
    return platformError("unavailable", `Cannot verify the scene build for Play: ${String(error)}`);
  }
  if (savedBoard === undefined) return platformError("invalid-request", `The scene build did not produce ${boardPath}.`);
  const compiled = build.built.board;
  const start = compiled.properties.start;
  const position = usesPixelCoordinates(compiled.coordType) ? start : pixelToTile(coordLayout(compiled.coordType), compiled.sizeX, start.x, start.y);
  const verified = await build.verifyInputs();
  if (!verified.ok) return platformError("unavailable", verified.message);
  for (const evidence of fresh.expectedFiles) {
    const key = foldPath(evidence.path);
    const previous = expected.get(key);
    if (previous !== undefined && (previous.path !== evidence.path || previous.sha256 !== evidence.sha256)) {
      return platformError("invalid-request", `${evidence.path} changed while Play was preparing. Save the scene and try Play again.`);
    }
    expected.set(key, evidence);
  }
  const expectedFiles = [...expected.values()];
  const launch: BoardLaunch = { kind: "board", main: mainPath.value, projectFolder, start: { board: savedBoard, x: position.x, y: position.y, layer: start.layer }, party: [party.value], expectedFiles };
  const checked = prepareBoardLaunch(launch);
  return checked.ok ? platformOk({ launch, authoringInputs: build.authoringInputs }) : checked;
}
