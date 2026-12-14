import { createSafeAreaProbe, readHostFeatures, waitForHostDisplay, type HostRestoreSnapshot, type HostStateSnapshot, type HostViewport } from "./host-state.ts";
import { fitCanvas } from "./viewport.ts";
export { fitCanvas } from "./viewport.ts";
import {
  assetKey,
  BinaryReader,
  createAssetIndex,
  createEmptyMainFile,
  createEngine,
  deriveGameId,
  derivePackageIdentity,
  fileProgramRef,
  placeplayerPixel,
  projectScriptDialect,
  resolveProgram,
  DEFAULT_FONT_ASSET,
  inputPhaseRegistration,
  movementPhaseRegistration,
  triggerPhaseRegistration,
  hashDrawList,
  markInternalPhaseRegistration,
  markInternalResetRegistration,
  PACKAGE_ROOT,
  readMainFile,
  writeMainFile,
  type AssetKey,
  type AssetRoot,
  type BattleState,
  type AudioCue,
  type Diagnostic,
  type DrawList,
  type OnRequestEngine,
  type GameState,
  type HostDisplayGeometry,
  type HostFeatures,
  type InputRecord,
  type RunnerRequest,
  type SurfaceId,
  type EnginePhaseRegistration,
  type EngineResetRegistration,
  type InputPhaseOptions,
  type TriggerProgramResolver,
} from "@tk-reawakened/core";
import { catalogueEntry, createInteractiveRuntime, parseClosingPlan, parsePackageManifest, type ClosingFiles } from "@tk-reawakened/runner-harness";
import { createWebgl2Renderer, type RenderStats } from "@tk-reawakened/render-webgl2";
import { BUNDLED_BANK, CuePlayer, describePatchGap } from "@tk-reawakened/synth";
import { connectSinkToGraph, defaultWorkletUrl, PcmSink, type AudioArtifactHost, type ScheduledPlay } from "./audio-sink.ts";
import { decodeHostAudio, isHostDecodedAudio } from "./host-audio.ts";
import { fontProvider, gameFontProvider, liveTextureProvider } from "./index.ts";
import type { DecodeAhead } from "./decode-types.ts";
import type { PackageSource } from "./package-source.ts";
import { createSessionAssets, packageOrigin, type AssetLoadState } from "./session-assets.ts";
import { dispatchRequests } from "./dispatch-requests.ts";
import { createVideoBackdropHost } from "./video-backdrop.ts";

/** Mark the exact runner-owned phase callbacks as safe for deferred presentation state. */
export function markLivePhaseRegistrations<T extends readonly EnginePhaseRegistration[]>(registrations: T): T {
  for (const registration of registrations) markInternalPhaseRegistration(registration);
  return registrations;
}

/** Build the exact trusted phase list installed by the live runner. */
export function livePhaseRegistrations(options: {
  readonly interactive: boolean;
  readonly menuKey: NonNullable<InputPhaseOptions["menuKey"]>;
  readonly pixelMovement: number;
  readonly programRef: TriggerProgramResolver;
  readonly audioRun: EnginePhaseRegistration["run"];
}): readonly EnginePhaseRegistration[] {
  const registrations: EnginePhaseRegistration[] = options.interactive
    ? [
      inputPhaseRegistration({ menuKey: options.menuKey, pixelMovement: options.pixelMovement }),
      movementPhaseRegistration({ pixelMovement: options.pixelMovement }),
      triggerPhaseRegistration({ programRef: options.programRef }),
      { phase: "audio", rank: 0, run: options.audioRun },
    ]
    : [{ phase: "audio", run: options.audioRun }];
  return markLivePhaseRegistrations(registrations);
}

/** Mark the runner-owned input reset callback as safe for deferred presentation state. */
export function markLiveResetRegistrations<T extends readonly EngineResetRegistration[]>(registrations: T): T {
  for (const registration of registrations) markInternalResetRegistration(registration);
  return registrations;
}
/** Resolve the shipped package manifests before boot; core never reads package files (G2). */
function bundledPackageCatalogue(bundled: ReadonlyMap<AssetKey, Uint8Array>) {
  const decoder = new TextDecoder();
  const entries = [];
  for (const [key, bytes] of bundled) {
    if (!/^stock\/[^/]+\/manifest\.json$/.test(key)) continue;
    const parsed = parsePackageManifest(decoder.decode(bytes), key);
    if (!parsed.ok) throw new Error(parsed.message);
    const folder = key.slice(0, key.lastIndexOf("/") + 1);
    const source = bundled.get(assetKey(folder + parsed.manifest.program.replaceAll("\\", "/")));
    if (source === undefined) throw new Error(`${key}: missing startup program ${parsed.manifest.program}`);
    entries.push(catalogueEntry(parsed.manifest, decoder.decode(source)));
  }
  return entries;
}

export type LiveBlobHost = {
  read(area: "saves" | "files", gameId: string, path: string): Promise<Uint8Array | null>;
  write(area: "saves" | "files", gameId: string, path: string, bytes: Uint8Array): Promise<boolean>;
  list?(area: "saves" | "files", gameId: string): Promise<readonly string[]>;
};
export type LiveSession = {
  readonly engine: OnRequestEngine;
  readonly gameId: string;
  readonly close: () => Promise<void>;
  readonly tick: () => number;
  /**
   * The state hash after the last `advance`, or `""` before the first. The engine runs with
   * `stateHashInReports: "on-request"`, so the hash is computed on the first read after each `advance` and cached
   * until the next (docs/spec/engine/runners.md#state-hash-cadence).
   */
  readonly stateHash: () => string;
  /**
   * A reader for the state hash after the `advance` that finished last: it hashes on its first call, and returns `""`
   * once a later `advance` has started, so a report that pairs it with a tick is never wrong
   * (docs/spec/engine/runners.md#diagnostics-mode).
   */
  readonly stateHashReader: () => () => string;
  readonly viewSize: () => { readonly width: number; readonly height: number };
  readonly hostState: HostStateSnapshot | null;
  /** Current measured Plane 2 content, Plane 1 presentation rectangle, and physical safe-area insets. */
  readonly displayGeometry: () => HostDisplayGeometry;
  /** Replay the current frame. `drawHash` is computed on its first read, because hashing every command costs more than drawing them. */
  readonly draw: (alpha: number) => { readonly drawHash: string; readonly commands: number; readonly render: RenderStats };
  readonly playerPosition: () => { readonly x: number; readonly y: number } | null;
  /** The board the session is on, or `null` before board entry — the signal a host needs to tell "booting" from "playing". */
  readonly boardKey: () => string | null;
  /** What the asset tiers are doing: the asset the engine waits on now, every completed stall, hint progress and failures. */
  readonly loadState: () => AssetLoadState;
  /** What the audio sink has scheduled, what it holds open, and where every realised voice is — for a lane to assert on. */
  readonly audioState: () => {
    readonly scheduled: readonly ScheduledPlay[];
    readonly open: readonly { readonly id: number; readonly track: string; readonly asset: AssetKey }[];
    /** Each realised voice with its live position and the tick its last position cue was measured at (the late start). */
    readonly positions: readonly { readonly id: number; readonly position: number; readonly positionTick: number }[];
  };
  readonly cuesSettled: () => Promise<void>;
  /**
   * The window title the project asks for (main-file row 56, `bFpsInTitleBar`): the game title, the current board's
   * vector count and whether a host should append its measured frame rate. `showFps` is the project's own flag.
   */
  readonly titleBar: () => { readonly gameTitle: string; readonly vectors: number; readonly showFps: boolean };
  /** The located diagnostics the engine has reported so far, capped like the effect audit. */
  readonly diagnostics: () => readonly Diagnostic[];
  /** Persistent host audio initialization failure, if one occurred. */
  readonly audioError: () => string | null;
  readonly advance: (ticks: number, inputs?: readonly InputRecord[]) => Promise<void>;
  readonly setGamepadResampler: (resample: () => void) => void;
  readonly setHostRestoreSnapshotProvider: (provider: (() => HostRestoreSnapshot) | null) => void;
};
type LiveSessionBase = {
  readonly bundled: ClosingFiles;
  /** Selects the host-owned AudioWorklet artifact; only the browser lane may use the default. */
  readonly audioArtifactHost?: AudioArtifactHost;
  /** Host-resolved worklet URI where the player runs outside the browser's root URL (for example a VS Code webview). */
  readonly audioWorkletUrl?: string;
  readonly gl: WebGL2RenderingContext;
  readonly blobs?: LiveBlobHost;
  /** Milliseconds, for stall timing. Defaults to `performance.now`; a test injects its own. */
  readonly clock?: () => number;
  /**
   * Makes the decode-ahead worker once the session knows the audio output rate. Its results only ever replace work the
   * host would do itself. A factory that throws fails the session: a page that can live without a worker catches that
   * itself and says so, rather than the session pretending a worker exists.
   */
  readonly decode?: (outputRateHz: number) => DecodeAhead | null;
  /** Called whenever `loadState()` changes, so a page can show a spinner without polling the session. */
  readonly onLoadChange?: () => void;
  /** Browser host surface measured before the engine is created; omitted by deterministic closing sessions. */
  readonly hostViewport?: HostViewport;
  readonly onQuit?: () => void;
  /** Delivers each engine or runner diagnostic when it is reported. */
  readonly onDiagnostic?: (diagnostic: Diagnostic, tick: number) => void;
  /** Reports a new battle or a change to its recorded outcome. */
  readonly onBattleChange?: (battle: Pick<BattleState, "id" | "boardKey" | "outcome"> | null, tick: number) => void;
  /** Observes each raw engine cue synchronously before the runner dispatches it, including boot at tick 0. */
  readonly onAudioCue?: (cue: AudioCue) => void;
};
/** A runner's per-run debug override (E-05); the project's own values stay the default. */
export type LiveSessionDebug = {
  readonly drawVectorsFlags?: number;
  readonly pathColor?: { readonly r: number; readonly g: number; readonly b: number };
};

export type LiveSessionOptions = LiveSessionBase & { readonly debug?: LiveSessionDebug } & (
  /** An interactive session over a validated package source: assets arrive on demand through the tiered source. */
  | { readonly interactive: true; readonly source: PackageSource }
  /** An interactive session over a fully populated file map (the desktop and mobile players). */
  | { readonly interactive: true; readonly files: ClosingFiles; readonly mainFile: string; readonly gameIdentity: string; readonly assetRoot?: AssetRoot; readonly seed?: number; readonly scene?: { readonly board: string; readonly program: string } }
  | { readonly interactive?: false; readonly files: ClosingFiles; readonly planText: string; readonly gameName: string }
  /**
   * The closing-plan recipe over a package source: the plan supplies the seed, size and tick cap, the package supplies
   * the game (its own main file, not a synthesised one). This is how the lane proves the tiered source reaches the
   * committed baseline.
   */
  | { readonly interactive?: false; readonly source: PackageSource; readonly planText: string; readonly gameName: string }
);

/** The window resolution a main file asks for: 640×480, 800×600, 1024×768, or its custom `resX`×`resY`. */
function mainResolution(bytes: Uint8Array, path: AssetKey): { readonly width: number; readonly height: number } {
  const parsed = readMainFile(new BinaryReader(bytes, path));
  if (!parsed.ok) return { width: 640, height: 480 };
  const main = parsed.value;
  if (main.resolution === 0) return { width: 640, height: 480 };
  if (main.resolution === 1) return { width: 800, height: 600 };
  if (main.resolution === 2) return { width: 1024, height: 768 };
  return main.resX > 0 && main.resY > 0 ? { width: main.resX, height: main.resY } : { width: 640, height: 480 };
}


/** Keep presentation in sync with a content area's size (docs/spec/engine/runners.md#draw-list). */
export function observeViewport(
  canvas: HTMLCanvasElement,
  viewport: HTMLElement,
  view: { readonly width: number; readonly height: number },
): () => void {
  const fit = (): void => {
    const rect = viewport.getBoundingClientRect();
    fitCanvas(canvas, view.width, view.height, { width: rect.width, height: rect.height });
  };
  fit();
  const observer = new ResizeObserver(fit);
  observer.observe(viewport);
  return () => observer.disconnect();
}

/** Persistent engine and host request pump shared by browser and desktop players. */
export async function createLiveSession(options: LiveSessionOptions): Promise<LiveSession> {
  const interactive = options.interactive === true;
  const plan = interactive ? null : parseClosingPlan(options.planText);
  const game = plan?.games.find((entry) => entry.name === (!interactive ? options.gameName : ""));
  if (!interactive && game === undefined) throw new Error(`runner-web: the plan does not list ${options.gameName}`);
  const eagerFiles = "source" in options ? null : options.files;
  const source = "source" in options ? options.source : null;
  // The session's synchronous byte cache. An eager package arrives in it whole; a source fills it as assets are needed.
  const files = new Map<AssetKey, Uint8Array>();
  if (eagerFiles !== null) for (const [path, bytes] of eagerFiles) files.set(assetKey(path), bytes);
  const synthesised = !interactive && game !== undefined && !("file" in game.main);
  let mainFile: string;
  if (synthesised) {
    mainFile = "main.gam";
    const data = { ...createEmptyMainFile(), major: 2, minor: 9, ...game.main.synthesised };
    const encoded = writeMainFile(data);
    if (!encoded.ok) throw new Error(`runner-web: ${encoded.error.message}`);
    files.set(assetKey(mainFile), encoded.value);
  } else if (source !== null) mainFile = source.main;
  else if ("mainFile" in options) mainFile = options.mainFile;
  else {
    if (game === undefined || !("file" in game.main)) throw new Error(`runner-web: the plan does not list ${"gameName" in options ? options.gameName : "this game"}`);
    mainFile = game.main.file;
  }
  const index = source !== null
    ? createAssetIndex([...source.entries.map((entry) => entry.path), ...(synthesised ? [mainFile] : [])])
    : createAssetIndex([...(eagerFiles?.keys() ?? []), ...(synthesised ? [mainFile] : [])]);
  const bundled = new Map<AssetKey, Uint8Array>();
  for (const [path, bytes] of options.bundled) bundled.set(assetKey(path), bytes);
  const gameIdentity = source !== null
    ? source.gameIdentity
    : "gameIdentity" in options
      ? options.gameIdentity
      : derivePackageIdentity([...files].map(([path, bytes]) => ({ path, bytes })));
  const mainBytes = source !== null ? source.peek(source.main) ?? undefined : files.get(assetKey(mainFile));
  if (mainBytes === undefined) throw new Error(`runner-web: main file ${mainFile} is absent`);
  if (source !== null && !synthesised) files.set(assetKey(mainFile), mainBytes);
  const mainInput = readMainFile(new BinaryReader(mainBytes, assetKey(mainFile)));
  if ("scene" in options && options.scene !== undefined && (!mainInput.ok || projectScriptDialect(mainInput.value) !== "tk3")) {
    throw new Error("The isolated fixture runner currently requires a readable Toolkit 3 main file; Toolkit 2 fixture setup is not supported.");
  }
  const gameId = deriveGameId(mainBytes, gameIdentity);
  if (source !== null && gameId !== source.gameId) throw new Error(`runner-web: the package source's GameId ${source.gameId} is not the session's ${gameId}`);
  const clock = options.clock ?? ((): number => performance.now());
  const audioContext = new AudioContext();
  const decode = options.decode?.(audioContext.sampleRate) ?? null;
  const origin = source === null ? null : packageOrigin(source);
  const assets = createSessionAssets({
    cache: files,
    origin,
    clock,
    decode: decode ?? null,
    ...(options.onLoadChange === undefined ? {} : { onChange: options.onLoadChange }),
  });
  const assetRoot = "assetRoot" in options ? options.assetRoot ?? PACKAGE_ROOT : PACKAGE_ROOT;
  let hasPlayer = false;
  let cameraPosition: { x: number; y: number } | null = null;
  let latest: GameState | null = null;
  let lastBattle: GameState["battle"] = null;
  const triggerProgramLoader = {
    index,
    root: assetRoot,
    dialect: mainInput.ok ? projectScriptDialect(mainInput.value) : "tk3" as const,
    read: (key: AssetKey) => files.get(key),
  };
  const audioRun: EnginePhaseRegistration["run"] = (state) => {
    latest = state;
    if (!interactive) return;
    const battle = state.battle;
    if (battle?.id !== lastBattle?.id || battle?.outcome !== lastBattle?.outcome) {
      lastBattle = battle;
      options.onBattleChange?.(battle === null ? null : {
        id: battle.id, boardKey: battle.boardKey, outcome: battle.outcome,
      }, state.time.tick);
    }
  };
  const interactiveRuntime = interactive ? createInteractiveRuntime({
    menuKey: mainInput.ok ? mainInput.value.menuKey : 0,
    pixelMovement: mainInput.ok ? mainInput.value.pixelMovement : 0,
    programRef: (name) => resolveProgram(triggerProgramLoader, name) === undefined
      ? null
      : fileProgramRef(triggerProgramLoader, name),
    audioRun,
  }) : null;
  const phaseRegistrations = interactiveRuntime?.phaseRegistrations ?? markLivePhaseRegistrations([{ phase: "audio", run: audioRun }]);
  // The window and its resolution are the runner's job (`docs/spec/engine/main-loop-and-startup.md` steps 4-5): a
  // packaged game plays at the resolution its main file asks for, never at a fixed 640×480 of the runner's choosing.
  const viewport = interactive
    ? mainResolution(mainBytes, assetKey(mainFile))
    : { width: plan?.width ?? 640, height: plan?.height ?? 480 };
  const hostFeatures = options.hostViewport === undefined ? null : readHostFeatures();
  let displayGeometry: HostDisplayGeometry = {
    content: { width: viewport.width, height: viewport.height },
    game: { x: 0, y: 0, width: viewport.width, height: viewport.height },
    safeArea: { top: 0, right: 0, bottom: 0, left: 0 },
  };
  if (options.hostViewport !== undefined) {
    const safeArea = createSafeAreaProbe();
    try {
      displayGeometry = await waitForHostDisplay(options.hostViewport, viewport, safeArea.read());
    } finally {
      safeArea.dispose();
    }
  }
  const initialGeometry = displayGeometry;
  // Scene programs use only the bytes held at launch, never the asset cache filled by later requests.
  const sceneProgramFiles = "scene" in options && options.scene !== undefined ? new Map(files) : null;
  const initialFeatures: HostFeatures = hostFeatures ?? { touch: false, pointer: "none", keyboard: false, gamepad: false, haptics: false, orientation: null };
  const engine = createEngine({
    stateHashInReports: "on-request",
    seed: "seed" in options ? options.seed ?? 0 : plan?.seed ?? 0,
    assetIndex: index,
    assetRoot,
    ...("scene" in options && options.scene !== undefined ? {
      initialBoard: options.scene.board,
      program: options.scene.program,
      programLoader: { index, root: assetRoot, read: (key) => sceneProgramFiles?.get(key) },
    } : {
      mainFile,
      gameIdentity,
      startup: interactiveRuntime?.startup ?? {
        presence: { hasPlayer: () => hasPlayer },
        savedGame: { load: () => ({ kind: "missing" as const }), restored: () => false },
      },
    }),
    width: viewport.width,
    height: viewport.height,
    features: initialFeatures,
    displayGeometry: initialGeometry,
    maxTicks: plan?.maxTicks ?? Number.MAX_SAFE_INTEGER,
    include: { shading: true, images: true, sprites: true },
    packageCatalogue: bundledPackageCatalogue(bundled),
    bundled,
    cameraTarget: interactiveRuntime?.cameraTarget ?? {
      getPlayerPosition: () => cameraPosition,
      getEntityPosition: () => null,
    },
    ...(interactiveRuntime === null ? {} : {
      input: interactiveRuntime.input,
      resetRegistrations: interactiveRuntime.resetRegistrations,
      spriteRuntime: interactiveRuntime.spriteRuntime,
    }),
    ...(options.debug === undefined ? {} : { debug: options.debug }),
    phaseRegistrations,
    effectAppliers: interactive ? [] : [
      {
        section: "sprites",
        applier(effect) {
          if (effect.name === "createplayer") hasPlayer = true;
          if (effect.name === "placeplayer") {
            const [x, y, , unit, coordType, sizeX] = effect.args as [number, number, number, string, number, number];
            cameraPosition = placeplayerPixel(x, y, unit, coordType, sizeX);
          }
        },
      },
      { section: "triggers", applier: () => undefined },
      { section: "audio", applier: () => undefined },
    ],
  });
  const renderer = createWebgl2Renderer(options.gl);

  const textures = liveTextureProvider(
    (key) => assets.peek(key) ?? bundled.get(key) ?? null,
    decode === null ? undefined : (key) => decode.image(key),
    // A composed tile bitmap is the core's picture, not something the host can decode from bytes (#1269).
    (key) => engine.picturePixels(key),
  );
  // Project faces the engine installed (`boot.fonts`) are decoded for the renderer too: the draw list names their TrueType
  // glyph IDs, which only that face can draw (#1938).
  const fonts = gameFontProvider(
    fontProvider(options.bundled),
    (key) => latest?.engine.boot?.fonts.includes(key) === true ? assets.peek(key) : null,
  );
  let renderedSurfaceEpoch = engine.surfaceCacheEpoch();
  let currentTick = 0;
  // `null` once an `advance` has run and nothing has read the hash since.
  let currentStateHash: string | null = "";
  // Counts `advance` calls, so a `stateHashReader` can tell that a later advance has started.
  let advanceGeneration = 0;
  let pendingAdvances = 0;
  const sessionDiagnostics: Diagnostic[] = [];
  const reportDiagnostic = (diagnostic: Diagnostic): void => {
    sessionDiagnostics.push(diagnostic);
    if (sessionDiagnostics.length > 256) sessionDiagnostics.shift();
    options.onDiagnostic?.(diagnostic, currentTick);
  };
  const backdrop = createVideoBackdropHost(
    options.gl.getContextAttributes()?.alpha === true ? options.hostViewport : undefined,
    audioContext,
    // The host owns the encoded video until it releases the Blob URL. Do not pin a streamed movie in the engine's
    // asset cache as well; an eager game's read still reuses its existing bytes.
    async (key) => assets.peek(key) ?? (origin?.has(key) === true ? origin.read(key) : null),
    reportDiagnostic,
  );
  let audioError: string | null = null;
  let closed = false;
  let closePromise: Promise<void> | null = null;
  let quitNotified = false;
  let cueChain: Promise<void> = Promise.resolve();
  let processing: Promise<void> = Promise.resolve();

  const audioEvents: InputRecord[] = [];
  let player: CuePlayer;
  const sink = new PcmSink({
    outputRateHz: audioContext.sampleRate,
    readAsset: (key) => assets.peek(key) ?? bundled.get(key) ?? null,
    readBank: (bank) => assets.peek(assetKey(bank.id)) ?? bundled.get(assetKey(bank.id)) ?? null,
    ...(decode === null ? {} : { readPrepared: (key: AssetKey) => decode.audio(key) }),
    onEvent(event) {
      if (event.kind === "ready") queueMicrotask(() => player.ready(event.voice, event.lengthTicks));
      else if (event.kind === "ended") player.ended(event.voice);
      else if (event.kind === "error") {
        if (event.code === "audio.decoder-unavailable" || event.code === "format.malformed" || event.code === "format.unsupported") {
          const asset = event.voice === null ? "" : player.realised.find((voice) => voice.id === event.voice)?.asset ?? "";
          audioError = `${event.code}: ${event.detail}`;
          reportDiagnostic({ code: event.code, file: asset, line: 0, message: event.detail });
        }
        if (event.voice !== null) queueMicrotask(() => player.failed(event.voice!));
        else console.warn(`audio: ${event.code}: ${event.detail}`); // a bank failure belongs to no voice
      } else if (event.kind === "bank.substitution") console.warn(describePatchGap(event)); // playback continues; not game state
    },
  });
  const graph = await connectSinkToGraph(audioContext, sink, {
    workletUrl: options.audioWorkletUrl ?? defaultWorkletUrl(options.audioArtifactHost),
    hostAudio: { isCandidate: isHostDecodedAudio, decode: decodeHostAudio },
  });
  player = new CuePlayer({
    send: (message) => graph.send(message),
    readAsset: (key) => assets.peek(key) ?? bundled.get(key) ?? null,
    bankLayers: { player: null, runner: null, bundled: bundled.has(assetKey(BUNDLED_BANK.id)) ? BUNDLED_BANK : null },
    onEnded: (cueId) => audioEvents.push({ tick: currentTick, event: { kind: "audio.ended", cueId } }),
  });
  if (audioContext.state !== "running") player.lock();
  const onAudioStateChange = (): void => {
    if (audioContext.state === "running") player.unlock(currentTick);
  };
  audioContext.addEventListener("statechange", onAudioStateChange);
  const noteGesture = (): void => {
    backdrop.gesture();
    void audioContext.resume().then(() => { if (audioContext.state === "running") player.unlock(currentTick); });
  };
  const unlockAudio = (event: Event): void => {
    if (event.isTrusted) noteGesture();
    else void audioContext.resume().then(() => { if (audioContext.state === "running") player.unlock(currentTick); });
  };
  window.addEventListener("pointerdown", unlockAudio, true);
  window.addEventListener("pointerup", unlockAudio, true);
  window.addEventListener("keydown", unlockAudio);
  // A host page's start screen reports its visitor's first key press or click here, from inside that event's own
  // handling, when it must keep the key from the game (docs/design/basic-demo/title-contract.md). The event is a plain
  // `Event`, so its trust cannot be checked; it does only what a real gesture does, and only the page can send it.
  const hostGesture = (): void => noteGesture();
  window.addEventListener("tkr-host-gesture", hostGesture);

  function close(): Promise<void> {
    if (closePromise !== null) return closePromise;
    closed = true;
    assets.close();
    decode?.close();
    window.removeEventListener("pointerdown", unlockAudio, true);
    backdrop.dispose();
    window.removeEventListener("pointerup", unlockAudio, true);
    window.removeEventListener("keydown", unlockAudio);
    window.removeEventListener("tkr-host-gesture", hostGesture);
    audioContext.removeEventListener("statechange", onAudioStateChange);
    graph.disconnect();
    renderer.dispose();
    closePromise = audioContext.state === "closed" ? Promise.resolve() : audioContext.close();
    return closePromise;
  }


  const hostReply = async (request: RunnerRequest, tick: number): Promise<InputRecord | null> => {
    if (closed) return null;
    switch (request.kind) {
      case "asset": {
        // A font the origin cannot deliver is optional: the engine reports `font.rejected` and starts without it (a package
        // may name a face it does not ship). Any other asset is required — its failure still stops the load, as before.
        const optional = /\.(fnt|ttf)$/i.test(request.key);
        try {
          return { tick, event: { kind: "asset", reqId: request.reqId, bytes: await assets.request(request.key) } };
        } catch (cause) {
          if (!optional) throw cause;
          return { tick, event: { kind: "asset", reqId: request.reqId, bytes: null } };
        }
      }
      case "playVideo": return { tick, event: { kind: "video.ended", reqId: request.reqId } };
      case "loadBlob": {
        const prefix = `${gameId}/`;
        const relative = request.blob.path.startsWith(prefix) ? request.blob.path.slice(prefix.length) : request.blob.path;
        let bytes: Uint8Array | null = null;
        try { bytes = await options.blobs?.read(request.blob.area, gameId, relative) ?? null; } catch { bytes = null; }
        return { tick, event: { kind: "blob.loaded", reqId: request.reqId, bytes } };
      }
      case "saveBlob": {
        const prefix = `${gameId}/`;
        const relative = request.blob.path.startsWith(prefix) ? request.blob.path.slice(prefix.length) : request.blob.path;
        let ok = false;
        try { ok = await options.blobs?.write(request.blob.area, gameId, relative, request.bytes) ?? false; } catch { ok = false; }
        return { tick, event: { kind: "blob.saved", reqId: request.reqId, ok } };
      }
      case "listBlobs": {
        let names: readonly string[] = [];
        try { names = await options.blobs?.list?.(request.area, gameId) ?? []; } catch { names = []; }
        return { tick, event: { kind: "blob.listed", reqId: request.reqId, names } };
      }
      case "extension.call": return { tick, event: { kind: "extension.result", reqId: request.reqId, result: null } };
      case "prefetch": assets.hint(request.hints); return null;
      case "quit":
        await close();
        quitNotified = true;
        return null;
      case "openUrl": return null;
    }
  };

  let resampleGamepads: (() => void) | null = null;
  let resampledControllerRevision = 0;
  const missingGamepadApiReported = new Set<string>();
  function reconcileControllerPolicy(): void {
    if (!interactive || options.hostViewport === undefined) return;
    const policy = engine.gamepadPolicy();
    if (policy?.enabled !== true) return;
    if (policy.revision !== resampledControllerRevision) {
      resampledControllerRevision = policy.revision;
      resampleGamepads?.();
    }
    if (typeof navigator.getGamepads !== "function" && !missingGamepadApiReported.has(policy.file)) {
      missingGamepadApiReported.add(policy.file);
      reportDiagnostic({
        code: "input.gamepad-api-unavailable", file: policy.file, line: 0,
        message: "the active game enables controllers, but this player cannot observe gamepads",
      });
    }
  }
  let hostRestoreSnapshotProvider: (() => HostRestoreSnapshot) | null = null;
  const pump = async (initialTicks: number, initialInputs: readonly InputRecord[]): Promise<void> => {
    let ticks = initialTicks;
    let inputs = [...initialInputs];
    for (let guard = 0; guard < 10_000 && !closed; guard += 1) {
      for (const input of inputs) {
        if (input.event.kind === "focus") {
          if (input.event.state === "lost") player.focusLost();
          else player.focusGained();
        }
      }
      inputs.push(...audioEvents.splice(0));
      advanceGeneration += 1;
      currentStateHash = null;
      const report = engine.advance(ticks, inputs);
      ticks = Math.max(0, ticks - report.ticksRun);
      inputs = [];
      currentTick = report.tickAfter;
      currentStateHash = null;
      for (const diagnostic of report.diagnostics) reportDiagnostic(diagnostic);
      reconcileControllerPolicy();
      const video = engine.videoBackdrop();
      const volumes = video?.audio === true ? latest?.audio.settings : undefined;
      backdrop.reconcile(video, volumes === undefined ? 1
        : (volumes.masterVolume / 100) * ((volumes.trackVolumes.find((track) => track.name === "music")?.volume ?? 100) / 100),
      latest?.ui.preferences?.reduceMotion === true);
      // Cues are handed to the player on their own chain, in report order, once the assets they name are cached (the
      // player and the sink read assets synchronously). The simulation never waits on this chain, and a stall in the
      // chain cannot reorder cues, because each report's cues run only after the previous report's.
      const cues = report.audioCues;
      for (const cue of cues) {
        if (options.onAudioCue === undefined) continue;
        try {
          options.onAudioCue({ ...cue });
        } catch (error) {
          console.error("live audio cue observer failed", error);
        }
      }
      const reachedTick = report.tickAfter;
      cueChain = cueChain.then(async () => {
        if (closed) return;
        await assets.ensure(cues.flatMap((cue) => (cue.asset === null ? [] : [cue.asset])));
        if (closed) return;
        player.reach(reachedTick);
        player.advance(cues);
      });
      // Complete pre-quit writes without letting unrelated pending requests (notably assets) delay closure
      // (docs/spec/engine/runners.md#quit-request-order). Requests after quit are intentionally not dispatched.
      const quitIndex = report.requests.findIndex((request) => request.kind === "quit");
      if (quitIndex >= 0) {
        const writesBeforeQuit = report.requests.slice(0, quitIndex).filter((request) => request.kind === "saveBlob");
        await dispatchRequests(writesBeforeQuit, report.tickAfter, hostReply);
        await hostReply(report.requests[quitIndex]!, report.tickAfter);
        if (quitNotified) {
          quitNotified = false;
          options.onQuit?.();
        }
        return;
      }
      // Prefetch hints go out before blocking asset requests so a hint for the same key starts its origin read first
      // and the later blocking request joins it. Asset requests still go out together (the engine is blocked on all
      // of them); replies are awaited in report order so input records stay in the order the engine expects.
      const replies = await dispatchRequests(report.requests, report.tickAfter, hostReply);
      if (closed) return;
      inputs = [];
      for (const reply of replies) {
        if (reply.event.kind === "blob.loaded" && hostRestoreSnapshotProvider !== null) {
          const snapshot = hostRestoreSnapshotProvider();
          // Inputs observed while the reply was pending predate its timeline boundary.
          for (const event of snapshot.pending) inputs.push({ tick: reply.tick, event });
          inputs.push(reply);
          for (const event of snapshot.observations) inputs.push({ tick: reply.tick, event });
        } else inputs.push(reply);
      }
      if (report.loading || replies.length > 0) continue;
      if (ticks > 0 && report.ticksRun > 0) continue;
      return;
    }
    if (!closed) throw new Error("runner-web: live engine request loop did not settle");
  };
  const queue = (ticks: number, inputs: readonly InputRecord[] = []): Promise<void> => {
    const queuedInputs = [...inputs];
    advanceGeneration += 1;
    pendingAdvances += 1;
    processing = processing.then(() => pump(ticks, queuedInputs)).finally(() => { pendingAdvances -= 1; });
    return processing;
  };
  void queue(0);
  return {
    loadState: () => assets.state(),
    audioState: () => ({
      scheduled: [...sink.scheduled],
      open: sink.open,
      positions: player.realised.map((voice) => ({ id: voice.id, position: voice.position, positionTick: voice.positionTick })),
    }),
    cuesSettled: () => cueChain,
    diagnostics: () => [...sessionDiagnostics],
    titleBar: () => ({
      gameTitle: mainInput.ok && mainInput.value.gameTitle !== "" ? mainInput.value.gameTitle : "TK Reawakened",
      vectors: latest === null ? 0 : latest.world.board?.vectors?.length ?? 0,
      showFps: mainInput.ok && mainInput.value.showFpsInTitle !== 0,
    }),
    audioError: () => audioError,
    engine,
    gameId,
    close,
    tick: () => currentTick,
    stateHash: () => currentStateHash ??= engine.stateHash(),
    stateHashReader() {
      // No completed-report reader can be created while a queued pump may still change the state.
      const generation = pendingAdvances === 0 ? advanceGeneration : -1;
      let hash: string | undefined;
      return () => {
        if (hash === undefined && generation === advanceGeneration) hash = currentStateHash ??= engine.stateHash();
        return hash ?? "";
      };
    },
    setGamepadResampler(resample) {
      resampleGamepads = resample;
      if (engine.gamepadPolicy()?.enabled === true) resample();
    },
    setHostRestoreSnapshotProvider(provider) { hostRestoreSnapshotProvider = provider; },
    viewSize: () => ({ width: viewport.width, height: viewport.height }),
    hostState: hostFeatures === null ? null : { features: hostFeatures, geometry: initialGeometry },
    displayGeometry: () => engine.hostDisplayGeometry(),
    boardKey: () => latest?.world.board?.key ?? null,
    playerPosition: () => {
      const actor = latest?.sprites.players.find((player) => player.id === latest?.sprites.selectedPlayer)
        ?? latest?.sprites.players.find((player) => player.controlled)
        ?? latest?.sprites.players[0];
      return actor === undefined ? null : { x: actor.x, y: actor.y };
    },
    async advance(ticks, inputs = []) {
      await queue(ticks, inputs);
    },
    draw(alpha) {
      const surfaceEpoch = engine.surfaceCacheEpoch();
      if (surfaceEpoch !== renderedSurfaceEpoch) {
        renderer.flush();
        renderedSurfaceEpoch = surfaceEpoch;
      }
      const list: DrawList = engine.drawList(alpha, { shading: true, images: true, sprites: true });
      const geometry = engine.hostDisplayGeometry();
      backdrop.layout(geometry, list.width, list.height);
      const render = renderer.render(list, geometry, {
        textures,
        surfaces: (id: SurfaceId, rev: number) => {
          const pixels = engine.surfacePixels(id, rev);
          return pixels === null ? null : { w: pixels.w, h: pixels.h, rgba: pixels.rgba };
        },
        fonts,
        ...(fonts(DEFAULT_FONT_ASSET) === undefined ? {} : { fallbackFont: fonts(DEFAULT_FONT_ASSET) }),
      });
      let drawHash: string | undefined;
      return { get drawHash() { return drawHash ??= hashDrawList(list); }, commands: list.commands.length + list.marginCommands.length, render };
    },
  };
}

/**
 * The window title a project asks for (main-file row 56, `bFpsInTitleBar`): `"title N vectors, F FPS"`, with the frame
 * count the host measured. A document title collapses whitespace, so the separator is one space.
 */
export function formatTitleBar(bar: { readonly gameTitle: string; readonly vectors: number }, fps: number): string {
  return `${bar.gameTitle} ${bar.vectors} vectors, ${Math.round(fps)} FPS`;
}
