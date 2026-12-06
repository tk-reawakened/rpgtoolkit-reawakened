// Real-engine, package-file launch path for Epic 33 scenery proofs. It is test support for this private proof package, so
// the public runner-harness surface does not carry it.
// Board movement, trigger scripts and pixels all come from createEngine; the caller supplies authored files.
// docs/spec/engine/movement-and-collision.md#r-63, #e-40 and docs/spec/formats/board.md#programs-triggers
import {
  animationPhaseRegistration,
  assetKey,
  BinaryReader,
  createAssetIndex,
  createEngine,
  createSpriteRuntime,
  fileProgramRef,
  inputPhaseRegistration,
  movementPhaseRegistration,
  PACKAGE_ROOT,
  rasterizePresentation,
  readMainFile,
  resolveProgram,
  triggerPhaseRegistration,
  type AssetKey,
  type DecodedTexture,
  type Engine,
  type GameState,
  type HostDisplayGeometry,
  type InputRecord,
  type RasterSurfaces,
  type SurfaceId,
  type TickReport,
} from "@tk-reawakened/core";
import { decodeAssetTexture } from "@tk-reawakened/runner-harness";

export type SceneryRuntimeOptions = {
  readonly files: ReadonlyMap<AssetKey, Uint8Array>;
  readonly mainFile: string;
  readonly gameIdentity: string;
  readonly width: number;
  readonly height: number;
  readonly ticks: number;
  readonly inputs?: readonly InputRecord[];
  readonly captureScreen?: boolean;
};

export type SceneryRuntimeResult = {
  readonly state: GameState;
  readonly diagnostics: TickReport["diagnostics"];
  readonly engine: Engine;
  readonly screen: { readonly width: number; readonly height: number; readonly rgba: Uint8Array };
};
export type SceneryRuntimeStateResult = Omit<SceneryRuntimeResult, "screen">;

/**
 * Boot and advance a small authored game, answering assets exactly as a host reads its package files.
 *
 * The result has a `screen` exactly when one was captured, and the type only promises it when the options say so: an
 * options type that guarantees `captureScreen: false` returns the state alone, one that guarantees `captureScreen: true`
 * returns the screen too, and anything else (a flag known only to be a boolean, a missing flag, or a wrapper's `Omit` of
 * it, which may still carry `false` at run time) returns the union, so a caller checks `"screen" in result` first.
 */
export function runSceneryLaunch(options: SceneryRuntimeOptions & { readonly captureScreen: false }): SceneryRuntimeStateResult;
export function runSceneryLaunch(options: SceneryRuntimeOptions & { readonly captureScreen: true }): SceneryRuntimeResult;
export function runSceneryLaunch(options: SceneryRuntimeOptions): SceneryRuntimeResult | SceneryRuntimeStateResult;
export function runSceneryLaunch(options: SceneryRuntimeOptions): SceneryRuntimeResult | SceneryRuntimeStateResult {
  const mainBytes = options.files.get(assetKey(options.mainFile));
  if (mainBytes === undefined) throw new Error(`scenery proof package has no ${options.mainFile}`);
  const parsedMain = readMainFile(new BinaryReader(mainBytes));
  if (!parsedMain.ok) throw new Error(`scenery proof main file is invalid: ${parsedMain.error.message}`);
  const assetIndex = createAssetIndex([...options.files.keys()]);
  const loader = { index: assetIndex, root: PACKAGE_ROOT, read: (key: AssetKey) => options.files.get(key) };
  let latest: GameState | null = null;
  const engine = createEngine({
    seed: 33,
    assetIndex,
    assetRoot: PACKAGE_ROOT,
    mainFile: options.mainFile,
    gameIdentity: options.gameIdentity,
    width: options.width,
    height: options.height,
    maxTicks: options.ticks,
    spriteRuntime: createSpriteRuntime(),
    input: { bindings: { keys: { ArrowDown: "down", ArrowRight: "right", ArrowUp: "up" } } },
    startup: {
      presence: { hasPlayer: () => true },
      savedGame: { load: () => ({ kind: "missing" }), restored: () => false },
    },
    phaseRegistrations: [
      inputPhaseRegistration({ pixelMovement: parsedMain.value.pixelMovement }),
      movementPhaseRegistration({ pixelMovement: parsedMain.value.pixelMovement }),
      animationPhaseRegistration(),
      triggerPhaseRegistration({ programRef: (name) => resolveProgram(loader, name) === undefined ? null : fileProgramRef(loader, name) }),
      { phase: "audio", run: (state) => { latest = state; } },
    ],
  });
  const diagnostics: TickReport["diagnostics"][number][] = [];
  let remaining = options.ticks;
  let tick = 0;
  let pendingInputs = [...(options.inputs ?? [])];
  let replies: InputRecord[] = [];
  for (let guard = 0; guard < 10_000 && remaining > 0; guard += 1) {
    const dueInputs = pendingInputs.filter((input) => input.tick === tick);
    pendingInputs = pendingInputs.filter((input) => input.tick > tick);
    const report = engine.advance(1, [...replies, ...dueInputs]);
    replies = [];
    tick = report.tickAfter;
    remaining = Math.max(0, remaining - report.ticksRun);
    diagnostics.push(...report.diagnostics);
    for (const request of report.requests) {
      if (request.kind === "asset") replies.push({ tick: report.tickAfter, event: { kind: "asset", reqId: request.reqId, bytes: options.files.get(request.key) ?? null } });
      else if (request.kind === "playVideo") replies.push({ tick: report.tickAfter, event: { kind: "video.ended", reqId: request.reqId } });
    }
    if (report.ticksRun === 0 && !report.loading && replies.length === 0) break;
  }
  if (latest === null) throw new Error("scenery proof engine did not run a simulation tick");
  if (options.captureScreen === false) return { state: latest, diagnostics, engine };
  const drawList = engine.drawList(0, { shading: true, images: true, sprites: true });
  const textures = new Map<AssetKey, DecodedTexture>();
  for (const [key, bytes] of options.files) {
    const texture = decodeAssetTexture(key, bytes);
    if (texture !== null) textures.set(key, texture);
  }
  const geometry: HostDisplayGeometry = {
    content: { width: drawList.width, height: drawList.height },
    game: { x: 0, y: 0, width: drawList.width, height: drawList.height },
    safeArea: { top: 0, right: 0, bottom: 0, left: 0 },
  };
  const surfaces = new Map<SurfaceId, DecodedTexture>() as RasterSurfaces;
  surfaces.get = (id: SurfaceId, revision: number = 0) => engine.surfacePixels(id, revision) ?? undefined;
  const raster = rasterizePresentation(drawList, geometry, textures, surfaces);
  if (raster.error !== null) throw new Error(`scenery proof rasterization failed: ${raster.error}`);
  const screen = { width: raster.width, height: raster.height, rgba: raster.rgba };
  return { state: latest, diagnostics, engine, screen };
}

export { assetKey };
