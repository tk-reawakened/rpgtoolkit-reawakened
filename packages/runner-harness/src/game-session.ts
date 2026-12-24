/**
 * A small headless player for one game: the production interactive engine profile (`createInteractiveRuntime`, the
 * stock menu and battle packages), the request pump a live host runs (assets, saves, loads), keys in, state and pixels
 * out. It exists so a proof can boot a game's files, play it with real key presses, save and load through the game's
 * own commands, and read what the player would see, without a browser. It adds no rules of its own.
 *
 * The files are a project or package folder by path (`Main/x.gam`, `Boards/start.brd`, `Prg/start.prg`); `bundled` holds
 * the host-supplied files (`stock/*`, fonts, cursors). Time only moves inside `advance`.
 */

import {
  assetKey,
  BinaryReader,
  createAssetIndex,
  createEngine,
  deriveGameId,
  rasterizePresentation,
  readLegacyFont,
  derivePackageIdentity,
  fileProgramRef,
  PACKAGE_ROOT,
  projectScriptDialect,
  readMainFile,
  resolveProgram,
  type AssetKey,
  type DecodedTexture,
  type DrawListInclude,
  type GameState,
  type HostDisplayGeometry,
  type HostFeatures,
  type InputRecord,
  type RasterAsset,
  type RasterSurfaces,
  type RunnerRequest,
  type SurfaceId,
  type VideoBackdrop,
} from "@tk-reawakened/core";
import { decodeAssetTexture } from "./textures.ts";
import { packageCatalogueFromBundled } from "./closing.ts";
import { createInteractiveRuntime } from "./interactive-runtime.ts";
import type { SaveLoadBlobHost } from "./saveload.ts";

const INCLUDE: DrawListInclude = { shading: true, images: true, sprites: true };
const WIDTH = 640;
const HEIGHT = 480;

export type GameSessionOptions = {
  /** The game's files by path, including its main file. */
  readonly files: ReadonlyMap<string, Uint8Array>;
  /** The main file's path in `files`, for example `Main/Game.gam`. */
  readonly mainFile: string;
  /** Host-supplied files: `stock/<package>/*`, `media/fonts/*`, `media/cursors/*`. */
  readonly bundled: ReadonlyMap<string, Uint8Array>;
  /** Where saves go; a fresh in-memory host by default. */
  readonly blobs?: SaveLoadBlobHost;
  readonly seed?: number;
};

export type GameSession = {
  readonly gameId: string;
  /** The save storage the session was given, so a second session can load what the first saved. */
  readonly blobs: SaveLoadBlobHost;
  /** Run `ticks` ticks, answering the engine's requests as a host does. */
  advance(ticks: number): Promise<void>;
  /**
   * Press and release one key; it is delivered at the start of the next `advance`. `char` is the typed character of a
   * key that produces one (a text prompt reads it).
   */
  press(name: string, code: string, char?: string): void;
  /** Hold one key down for `ticks` ticks, then release it: how a person walks. */
  hold(name: string, code: string, ticks: number): Promise<void>;
  /** One pointer record in logical pixels: `down` sets the primary button, `false` releases it. */
  pointer(x: number, y: number, down: boolean): void;
  /** A normalized standard-mapping gamepad button sample. */
  gamepad(buttons: number): void;
  /** The presentation declaration the headless host does not play. */
  videoBackdrop(): VideoBackdrop | null;
  /** How many quit requests the engine has posted for the host (the harness answers none of them). */
  quitRequests(): number;
  tick(): number;
  board(): string | null;
  /** The whole game state as of the last tick; throws before the first tick has run. */
  state(): GameState;
  /** The state hash after the last advance. */
  stateHash(): string;
  /** The hash of the state when the save request was handled, or `null` before a save. */
  savedStateHash(): string | null;
  /**
   * Replace one live script global. Test instrumentation only: it simulates drift between a save and a load so a proof can
   * show Load replaces live text, not merely a fresh opening's equal text.
   */
  setGlobal(name: string, value: string | number): void;
  /** The hash on the tick a load reply was consumed, or `null` before a load. */
  loadedStateHash(): string | null;
  /** How many menu screens are open (0 when the board is free). */
  menuScreens(): number;
  /** Script variables by lower-case name. */
  globals(): Readonly<Record<string, unknown>>;
  /** Every text the current frame draws, in draw order (the message window, labels, menus). */
  drawnText(): readonly string[];
  /** Visible picture blits in the current draw list, including repeated uses of the same asset. */
  drawnPictures(): readonly AssetKey[];
  /** The screen the player sees now. */
  screen(): DecodedTexture;
  /**
   * The frame a player sees now: the whole draw list (board, script drawing, animations, author-surface focus) replayed
   * by the reference rasteriser at the game's own size. `screen()` is only the script drawing layer.
   */
  composed(): DecodedTexture;
  /** Located diagnostics the engine has reported so far, as `code: file:line message`. */
  diagnostics(): readonly string[];
};

function memoryBlobs(): SaveLoadBlobHost {
  const store = new Map<string, Uint8Array>();
  const id = (area: string, gameId: string, path: string): string => JSON.stringify([area, gameId, path]);
  return {
    async read(area, gameId, path) {
      const found = store.get(id(area, gameId, path));
      return found === undefined ? null : new Uint8Array(found);
    },
    async write(area, gameId, path, bytes) {
      store.set(id(area, gameId, path), new Uint8Array(bytes));
      return true;
    },
    async list(area, gameId) {
      return [...store.keys()].map((key) => JSON.parse(key) as [string, string, string]).filter(([a, g]) => a === area && g === gameId).map(([, , path]) => path).sort();
    },
  };
}

const FEATURES: HostFeatures = { touch: false, pointer: "none", keyboard: true, gamepad: false, haptics: false, orientation: null };
const GEOMETRY: HostDisplayGeometry = { content: { width: WIDTH, height: HEIGHT }, game: { x: 0, y: 0, width: WIDTH, height: HEIGHT }, safeArea: { top: 0, right: 0, bottom: 0, left: 0 } };

export async function startGameSession(options: GameSessionOptions): Promise<GameSession> {
  const files = new Map<AssetKey, Uint8Array>();
  for (const [path, bytes] of options.files) files.set(assetKey(path), bytes);
  const bundled = new Map<AssetKey, Uint8Array>();
  for (const [path, bytes] of options.bundled) bundled.set(assetKey(path), bytes);
  const mainKey = assetKey(options.mainFile);
  const mainBytes = files.get(mainKey);
  if (mainBytes === undefined) throw new Error(`game session: the files have no ${options.mainFile}`);
  const main = readMainFile(new BinaryReader(mainBytes, mainKey));
  if (!main.ok) throw new Error(`game session: ${main.error.message}`);
  const index = createAssetIndex([...files.keys()]);
  const gameIdentity = derivePackageIdentity([...files].map(([path, bytes]) => ({ path, bytes })));
  const gameId = deriveGameId(mainBytes, gameIdentity);
  const blobs = options.blobs ?? memoryBlobs();

  const loader = { index, root: PACKAGE_ROOT, dialect: projectScriptDialect(main.value), read: (key: AssetKey) => files.get(key) };
  const runtime = createInteractiveRuntime({
    menuKey: main.value.menuKey,
    pixelMovement: main.value.pixelMovement,
    programRef: (name) => resolveProgram(loader, name) === undefined ? null : fileProgramRef(loader, name),
  });
  const engine = createEngine({
    seed: options.seed ?? 3,
    assetIndex: index,
    assetRoot: PACKAGE_ROOT,
    mainFile: mainKey,
    gameIdentity,
    startup: runtime.startup,
    width: WIDTH,
    height: HEIGHT,
    maxTicks: Number.MAX_SAFE_INTEGER,
    include: INCLUDE,
    bundled,
    packageCatalogue: packageCatalogueFromBundled(bundled),
    input: runtime.input,
    resetRegistrations: runtime.resetRegistrations,
    spriteRuntime: runtime.spriteRuntime,
    cameraTarget: runtime.cameraTarget,
    effectAppliers: [],
    features: FEATURES,
    displayGeometry: GEOMETRY,
    phaseRegistrations: [...runtime.phaseRegistrations],
  });

  const diagnostics: string[] = [];
  const queued: InputRecord[] = [];
  let tick = 0;
  let lastSavedHash: string | null = null;
  let lastLoadedHash: string | null = null;
  let quitRequests = 0;
  const prefix = `${gameId}/`;
  const relative = (path: string): string => (path.startsWith(prefix) ? path.slice(prefix.length) : path);

  const reply = async (request: RunnerRequest, at: number): Promise<InputRecord | null> => {
    switch (request.kind) {
      case "asset": return { tick: at, event: { kind: "asset", reqId: request.reqId, bytes: files.get(request.key) ?? bundled.get(request.key) ?? null } };
      case "playVideo": return { tick: at, event: { kind: "video.ended", reqId: request.reqId } };
      case "loadBlob": return { tick: at, event: { kind: "blob.loaded", reqId: request.reqId, bytes: await blobs.read(request.blob.area, gameId, relative(request.blob.path)) } };
      case "saveBlob": {
        const ok = await blobs.write(request.blob.area, gameId, relative(request.blob.path), request.bytes);
        return { tick: at, event: { kind: "blob.saved", reqId: request.reqId, ok } };
      }
      case "listBlobs": return { tick: at, event: { kind: "blob.listed", reqId: request.reqId, names: await blobs.list?.(request.area, gameId) ?? [] } };
      case "extension.call": return { tick: at, event: { kind: "extension.result", reqId: request.reqId, result: null } };
      case "quit": quitRequests += 1; return null;
      case "openUrl": case "prefetch": return null;
    }
  };

  const advance = async (count: number): Promise<void> => {
    let remaining = count;
    let replies: InputRecord[] = queued.splice(0);
    for (let guard = 0; guard < 100_000; guard += 1) {
      const report = engine.advance(remaining, replies);
      replies = [];
      remaining -= report.ticksRun;
      tick = report.tickAfter;
      for (const diagnostic of report.diagnostics) diagnostics.push(`${diagnostic.code}: ${diagnostic.file}:${diagnostic.line} ${diagnostic.message}`);
      if (report.requests.some((request) => request.kind === "saveBlob")) lastSavedHash = report.stateHash;
      if (report.consumed.some((record) => record.event.kind === "blob.loaded")) lastLoadedHash = report.stateHash;
      const answers: InputRecord[] = [];
      for (const request of report.requests) {
        const answered = await reply(request, report.tickAfter);
        if (answered !== null) answers.push(answered);
      }
      if (report.loading || answers.length > 0) {
        replies = answers;
        continue;
      }
      if (remaining <= 0) return;
      if (report.ticksRun === 0) throw new Error("game session: the engine stopped advancing");
    }
    throw new Error("game session: the host loop did not settle");
  };
  // Boot first: time stays at 0 until the main file, programs and board have been answered.
  await advance(0);

  const state = (): GameState => {
    const latest = runtime.observed();
    if (latest === null) throw new Error("game session: no tick has run yet");
    return latest;
  };

  return {
    gameId,
    blobs,
    advance,
    press(name, code, char) {
      for (const down of [true, false]) queued.push({ tick, event: { kind: "key", name, code, char: char ?? null, down } });
    },
    async hold(name, code, ticks) {
      queued.push({ tick, event: { kind: "key", name, code, char: null, down: true } });
      await advance(ticks);
      queued.push({ tick, event: { kind: "key", name, code, char: null, down: false } });
      await advance(1);
    },
    pointer(x, y, down) {
      queued.push({ tick, event: { kind: "pointer", x: Math.trunc(x), y: Math.trunc(y), buttons: down ? 1 : 0 } });
    },
    gamepad(buttons) {
      queued.push({ tick, event: { kind: "gamepad", device: 0, connected: true, axes: { x: 0, y: 0 }, buttons } });
    },
    videoBackdrop: () => engine.videoBackdrop(),
    quitRequests: () => quitRequests,
    tick: () => tick,
    board: () => runtime.observed()?.world.board?.key ?? null,
    state,
    setGlobal(name, value) {
      const globals = state().vm.globals as Record<string, string | number>;
      globals[name] = value;
    },
    stateHash: () => engine.stateHash(),
    savedStateHash: () => lastSavedHash,
    loadedStateHash: () => lastLoadedHash,
    menuScreens: () => state().menu.screens.length,
    globals: () => state().vm.globals as Readonly<Record<string, unknown>>,
    drawnText: () => engine.drawList(0, INCLUDE).commands.flatMap((command) => (command.kind === "text" ? [command.text] : [])),
    drawnPictures: () => engine.drawList(0, INCLUDE).commands.flatMap((command) =>
      command.kind === "blit" && "asset" in command.source ? [command.source.asset] : []),
    screen: () => {
      for (let rev = 0; rev < 4096; rev += 1) {
        const surface = engine.surfacePixels(0 as SurfaceId, rev);
        if (surface !== null) return { w: surface.w, h: surface.h, rgba: surface.rgba };
      }
      throw new Error("game session: the screen surface has no readable revision");
    },
    composed: () => {
      const list = engine.drawList(0, INCLUDE);
      const textures = new Map<AssetKey, RasterAsset>();
      for (const command of list.commands) {
        if (command.kind === "text") {
          const bytes = files.get(command.font.asset) ?? bundled.get(command.font.asset);
          if (bytes !== undefined && !textures.has(command.font.asset)) {
            const legacy = command.font.asset.endsWith(".fnt") ? readLegacyFont(bytes, command.font.asset) : null;
            textures.set(command.font.asset, legacy !== null && legacy.ok ? legacy.value : bytes);
          }
          continue;
        }
        if (!("source" in command) || command.source === undefined || !("asset" in command.source) || textures.has(command.source.asset)) continue;
        const bytes = files.get(command.source.asset) ?? bundled.get(command.source.asset);
        const texture = bytes === undefined ? null : decodeAssetTexture(command.source.asset, bytes);
        if (texture !== null) textures.set(command.source.asset, texture);
      }
      const geometry: HostDisplayGeometry = { content: { width: list.width, height: list.height }, game: { x: 0, y: 0, width: list.width, height: list.height }, safeArea: { top: 0, right: 0, bottom: 0, left: 0 } };
      const surfaces = new Map<SurfaceId, DecodedTexture>() as RasterSurfaces;
      surfaces.get = (id: SurfaceId, revision: number = 0) => engine.surfacePixels(id, revision) ?? undefined;
      const raster = rasterizePresentation(list, geometry, textures, surfaces);
      if (raster.error !== null) throw new Error(`game session: rasterization failed: ${raster.error}`);
      return { w: raster.width, h: raster.height, rgba: raster.rgba };
    },
    diagnostics: () => diagnostics,
  };
}
