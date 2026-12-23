import type { AudioCue, InputRecord } from "@tk-reawakened/core";
import { interactivePackage } from "@tk-reawakened/runner-web";
import { formatTitleBar, type LaunchInfo } from "@tk-reawakened/runner-web";
import type { DesktopHost } from "../src/preload.ts";
import { createFallbackTouchControls, isFallbackTouchControlTarget, shouldSuppressGameplayKey } from "@tk-reawakened/runner-web/touch-controls";
import { attachPointerInput } from "@tk-reawakened/runner-web/pointer";
import { createSessionTextPrompt } from "@tk-reawakened/runner-web/text-prompt";
import { createLiveSession, type LiveSession } from "@tk-reawakened/runner-web/live-session";
import { createDiagnosticsMode, exposeDiagnosticsMode, isDiagnosticsToggle, type DiagnosticsHook, type DiagnosticsMode } from "@tk-reawakened/runner-web/diagnostics-mode";
import { createObservedHostGeometry, observeHostState, reapplyObservedGeometryBeforePointer, reconcileObservedGeometryAfterAdvance, reconcileObservedHostFeaturesAfterAdvance, stampPendingInputs, type HostViewport, type PendingInput } from "@tk-reawakened/runner-web/host-state";

type DesktopStartupTrace = {
  readonly current: string;
  readonly expectedPackageSha256: string | null;
  readonly packageSha256: string | null;
  readonly events: readonly { readonly stage: string; readonly elapsedMs: number; readonly error?: string }[];
};
type DesktopStartupProgress = {
  frameCallbacks: number;
  advanceResolutions: number;
  advanceErrors: number;
  submittedTicks: number;
  lastSubmittedTicks: number;
  lastTick: number;
  lastFrameElapsedMs: number;
  lastAdvanceElapsedMs: number;
  lastAdvanceError: string | null;
};
declare global { interface Window { desktop?: DesktopHost; __live?: { tick: number; readonly stateHash: string; drawHash: string; board: string | null; player: { x: number; y: number } | null; error?: string }; __session?: LiveSession; __tkrDiagnostics?: DiagnosticsHook; __tkrAudioCueObserver?: (cue: AudioCue) => void; __tkrStartupTrace?: DesktopStartupTrace; __tkrStartupProgress?: DesktopStartupProgress } }
const startupTraceEnabled = new URLSearchParams(window.location.search).get("__tkrStartupTrace") === "1";
const startupTraceStartedAt = startupTraceEnabled ? performance.now() : 0;
const expectedPackageSha256Candidate = startupTraceEnabled
  ? new URLSearchParams(window.location.search).get("__tkrExpectedPackageSha256")
  : null;
const startupTraceExpectedPackageSha256 = expectedPackageSha256Candidate !== null && /^[a-f0-9]{64}$/.test(expectedPackageSha256Candidate)
  ? expectedPackageSha256Candidate
  : null;
const startupProgress: DesktopStartupProgress | undefined = startupTraceEnabled ? {
  frameCallbacks: 0,
  advanceResolutions: 0,
  advanceErrors: 0,
  submittedTicks: 0,
  lastSubmittedTicks: 0,
  lastTick: 0,
  lastFrameElapsedMs: 0,
  lastAdvanceElapsedMs: 0,
  lastAdvanceError: null,
} : undefined;
if (startupProgress !== undefined) window.__tkrStartupProgress = startupProgress;
function startupTraceText(value: unknown): string {
  return String(value)
    .replace(/\bfile:\/\/\/[^\s"'<>]*/gi, "file://<path>")
    .replace(/(?<![:/])\/[^\s"'<>]*/g, "<path>")
    .replace(/\b[A-Za-z]:[\\/][^\s"'<>]*/g, "<path>")
    .slice(0, 240);
}
function markStartup(stage: string, error?: unknown, packageSha256?: string): void {
  if (!startupTraceEnabled) return;
  const previous = window.__tkrStartupTrace;
  const event = {
    stage,
    elapsedMs: Math.round(performance.now() - startupTraceStartedAt),
    ...(error === undefined ? {} : { error: startupTraceText(error instanceof Error ? error.message : error) }),
  };
  window.__tkrStartupTrace = {
    current: stage,
    expectedPackageSha256: startupTraceExpectedPackageSha256,
    packageSha256: packageSha256 ?? previous?.packageSha256 ?? null,
    events: [...(previous?.events ?? []).slice(-31), event],
  };
}
async function sha256Hex(bytes: Uint8Array): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", new Uint8Array(bytes).buffer);
  let hex = "";
  for (const byte of new Uint8Array(digest)) hex += byte.toString(16).padStart(2, "0");
  return hex;
}

markStartup("renderer.started");
void start().catch((error: unknown) => {
  markStartup("startup.error", error);
  console.error("player startup failed", error);
  const status = document.querySelector<HTMLElement>("#live-status");
  if (status !== null) {
    status.textContent = `player: ${String(error)}`;
    status.hidden = false;
  }
  window.__live = { tick: 0, stateHash: "", drawHash: "", board: null, player: null, error: String(error) };
});

type Stage = { readonly canvas: HTMLCanvasElement; readonly status: HTMLElement; readonly viewport: HTMLElement };

async function start(): Promise<void> {
  markStartup("host-check");
  const host = window.desktop;
  const canvas = document.querySelector<HTMLCanvasElement>("#screen");
  const status = document.querySelector<HTMLElement>("#live-status");
  const viewport = document.querySelector<HTMLElement>("#viewport");
  if (host === undefined || canvas === null || status === null || viewport === null) throw new Error("desktop player host or attached canvas is absent");
  const stage: Stage = { canvas, status, viewport };
  markStartup("launch-info.pending");
  const info = await host.launchInfo?.();
  markStartup("launch-info.resolved");
  if (info !== undefined && (info.step === "library" || info.step === "none")) {
    offerLibrary(host, info, stage);
    return;
  }
  markStartup("package-open.pending");
  const opened = await host.openPackage();
  markStartup("package-open.resolved");
  if (opened === null) throw new Error("no game was chosen and the library is empty");
  await play(host, opened, stage);
}

/**
 * The fallback the ruled order names: the installed games and the sentence that says why none opened. This is the seam
 * epic 25's Launcher UI replaces (entry 25.4); it is deliberately a list of buttons and nothing else.
 */
function offerLibrary(host: DesktopHost, info: LaunchInfo, stage: Stage): void {
  markStartup("library.ready");
  stage.status.hidden = false;
  stage.status.textContent = info.reason ?? "No game was chosen.";
  window.__live = { tick: 0, stateHash: "", drawHash: "", board: null, player: null };
  const list = document.createElement("div");
  list.id = "library";
  list.style.cssText = "padding: 0 12px 12px; display: flex; flex-wrap: wrap; gap: 8px;";
  const install = document.createElement("button");
  install.type = "button";
  install.textContent = "Install setup ZIP…";
  install.addEventListener("click", () => {
    install.disabled = true;
    stage.status.textContent = "Choose a reviewed setup ZIP to install. No installer code will run.";
    void host.installSetup().then(async (result) => {
      if (result.cancelled) {
        install.disabled = false;
        stage.status.textContent = "Installation cancelled; nothing changed.";
        return;
      }
      if (!result.ok) {
        install.disabled = false;
        stage.status.textContent = result.message ?? "Setup installation failed.";
        return;
      }
      list.remove();
      offerLibrary(host, await host.launchInfo(), stage);
      stage.status.textContent = result.message ?? "Game installed. Saves are preserved.";
    }).catch((error: unknown) => {
      stage.status.textContent = `Setup installation failed: ${error instanceof Error ? error.message : String(error)}`;
      install.disabled = false;
    });
  });
  list.append(install);
  for (const row of info.rows) {
    const button = document.createElement("button");
    button.type = "button";
    button.textContent = `Play ${row.title} (${row.version})`;
    button.addEventListener("click", () => {
      list.remove();
      stage.status.textContent = `opening ${row.title}…`;
      void host.openPackage(row.gameId).then(async (opened) => {
        if (opened === null) throw new Error(`the library no longer offers ${row.gameId}`);
        await play(host, opened, stage);
      }).catch((error: unknown) => {
        console.error("player could not open the library game", error);
        stage.status.textContent = `player: ${error instanceof Error ? error.message : String(error)}`;
        window.__live = { tick: 0, stateHash: "", drawHash: "", board: null, player: null, error: String(error) };
      });
    });
    list.append(button);
    const remove = document.createElement("button");
    remove.type = "button";
    remove.textContent = `Remove ${row.title}`;
    remove.addEventListener("click", () => {
      if (!window.confirm(`Remove ${row.title} from this library? The package copy will be removed; saved games will be kept.`)) return;
      remove.disabled = true;
      void host.removeGame(row.gameId).then(async (result) => {
        if (result.ok) {
          list.remove();
          offerLibrary(host, await host.launchInfo(), stage);
          stage.status.textContent = result.message ?? `${row.title} removed. Saved games were kept.`;
        } else {
          stage.status.textContent = result.message ?? "Could not remove the game.";
          remove.disabled = false;
        }
      }).catch((error: unknown) => {
        stage.status.textContent = `Could not remove ${row.title}: ${error instanceof Error ? error.message : String(error)}`;
        remove.disabled = false;
      });
    });
    list.append(remove);
  }
  stage.viewport.after(list);
}

/** Boot the live session for one resolved game: the bytes arrive already chosen, whatever rule chose them. */
async function play(host: DesktopHost, opened: { readonly name: string; readonly bytes: Uint8Array; readonly descriptor: unknown }, stage: Stage): Promise<void> {
  const { canvas, status, viewport } = stage;
  markStartup("game-package.decode.pending");
  let packageSha256: string | undefined;
  if (startupTraceEnabled) {
    if (startupTraceExpectedPackageSha256 === null) throw new Error("test startup trace is missing the requested package digest");
    packageSha256 = await sha256Hex(opened.bytes);
    markStartup("game-package.identity.checked", undefined, packageSha256);
    if (packageSha256 !== startupTraceExpectedPackageSha256) {
      throw new Error("loaded package bytes did not match the requested package digest");
    }
  }
  const pkg = await interactivePackage(opened.name, new Uint8Array(opened.bytes), opened.descriptor);
  markStartup("game-package.decode.resolved", undefined, packageSha256);
  const files = pkg.files;
  markStartup("bundled-manifest.pending");
  const listed = (await (await fetch("/apps/desktop/bundled.json")).json()) as { readonly files: readonly string[] };
  markStartup("bundled-manifest.resolved");
  markStartup("bundled-assets.pending");
  const bundled = new Map<string, Uint8Array>();
  for (const name of listed.files) {
    const response = await fetch(`/${name}`);
    if (response.ok) bundled.set(name, new Uint8Array(await response.arrayBuffer()));
  }
  markStartup("bundled-assets.resolved");
  markStartup("webgl2-context.pending");
  const gl = canvas.getContext("webgl2", { premultipliedAlpha: false, antialias: false, alpha: true, preserveDrawingBuffer: true });
  if (gl === null) throw new Error("no WebGL2 context for the visible player");
  markStartup("webgl2-context.resolved");
  markStartup("desktop-debug.pending");
  const debug = await host.debug?.();
  markStartup("desktop-debug.resolved");
  let quitRequested = false;
  let stopPlayer: (() => void) | undefined;
  markStartup("live-session.pending");
  const session = await createLiveSession({
    audioArtifactHost: "desktop",
    interactive: true,
    ...(debug === undefined ? {} : { debug: {
      ...(debug.drawVectorsFlags === null ? {} : { drawVectorsFlags: debug.drawVectorsFlags }),
      ...(debug.pathColor === null ? {} : { pathColor: debug.pathColor }),
    } }),
    mainFile: pkg.main,
    gameIdentity: pkg.gameIdentity,
    files,
    bundled,
    gl,
    hostViewport: { canvas, viewport },
    blobs: {
      read: (area, gameId, path) => host.readBlob(area, gameId, path),
      write: (area, gameId, path, bytes) => host.writeBlob(area, gameId, path, bytes),
      list: (area, gameId) => host.listBlobs(area, gameId),
    },
    onQuit: () => {
      quitRequested = true;
      stopPlayer?.();
      void host.quit();
    },
    onDiagnostic: ({ code, file, line, message }, tick) => {
      const location = file === "" ? "" : ` ${file}:${line}`;
      console.warn(`game tick=${tick} ${code}${location}: ${message}`);
    },
    onBattleChange: (battle, tick) => {
      console.info(`game tick=${tick} battle ${battle === null ? "cleared" : JSON.stringify(battle)}`);
    },
    ...(window.__tkrAudioCueObserver === undefined ? {} : { onAudioCue: window.__tkrAudioCueObserver }),
  });
  markStartup("live-session.resolved");
  if (quitRequested) return;
  status.hidden = true;
  window.__session = session;
  // Diagnostics mode is a runner feature, not a project setting: it is off unless this run asked for it with
  // `--diagnostics`, and F3 toggles it (docs/spec/engine/runners.md#diagnostics-mode).
  const mode = createDiagnosticsMode(debug?.diagnostics === true);
  const strip = document.querySelector<HTMLElement>("#diagnostics");
  stopPlayer = run(session, canvas, status, { canvas, viewport }, viewport, mode, strip, debug?.forceFps === true);
}

function run(session: LiveSession, canvas: HTMLCanvasElement, status: HTMLElement, hostViewport: HostViewport, stage: HTMLElement, mode: DiagnosticsMode, diagnostics: HTMLElement | null, forceFps: boolean): () => void {
  const stepMs = 1000 / 60;
  let previous = performance.now();
  let accumulator = 0;
  let titleFrames = 0;
  let titleWindowStart = performance.now();
  let pending: PendingInput[] = [];
  const fallbackControlKeys = new Set<string>();
  let fallbackActionSequence = 0;
  let disposed = false;
  let markStartupAdvancePending: (() => void) | null = startupTraceEnabled
    ? () => {
      markStartup("first-advance.pending");
      markStartupAdvancePending = null;
    }
    : null;
  let markStartupPositiveTick: ((tick: number) => void) | null = startupTraceEnabled
    ? (tick) => {
      if (tick > 0) {
        markStartup("live-status.published");
        markStartupPositiveTick = null;
      }
    }
    : null;
  // Set when the mode turns on, so the next frame fills the overlays at once rather than waiting for the strip's second.
  let refreshDiagnostics = true;
  const showDiagnostics = (on: boolean): void => {
    const audioError = session.audioError();
    status.hidden = !on && audioError === null;
    if (!on) {
      const text = audioError === null ? "" : `audio: ${audioError}`;
      if (status.textContent !== text) status.textContent = text;
    }
    if (diagnostics !== null) diagnostics.hidden = !on || diagnostics.textContent === "";
    refreshDiagnostics = on;
  };
  showDiagnostics(mode.on());
  const stopModeListener = mode.onChange(showDiagnostics);
  const stopModeHook = exposeDiagnosticsMode(mode, window);
  const onKeyDown = (event: KeyboardEvent): void => {
    if (isDiagnosticsToggle(event)) {
      event.preventDefault();
      if (!event.repeat) mode.toggle();
      return;
    }
    if (shouldSuppressGameplayKey(event.code, event.repeat, true, isFallbackTouchControlTarget(event.target), fallbackControlKeys)) return;
    if (["ArrowUp", "ArrowDown", "ArrowLeft", "ArrowRight", "Space"].includes(event.code)) event.preventDefault();
    pending.push({ tick: session.tick(), event: { kind: "key", name: event.key.toUpperCase(), code: event.code, char: event.key.length === 1 ? event.key : null, down: true, ...(event.repeat ? { repeat: true } : {}) }, pointerGeometry: null });
  };
  const onKeyUp = (event: KeyboardEvent): void => {
    if (isDiagnosticsToggle(event)) { event.preventDefault(); return; }
    if (shouldSuppressGameplayKey(event.code, event.repeat, false, isFallbackTouchControlTarget(event.target), fallbackControlKeys)) return;
    pending.push({ tick: session.tick(), event: { kind: "key", name: event.key.toUpperCase(), code: event.code, char: event.key.length === 1 ? event.key : null, down: false }, pointerGeometry: null });
  };
  const focus = (state: "lost" | "gained"): void => {
    pending.push({ tick: session.tick(), event: { kind: "focus", state }, pointerGeometry: null });
  };
  const onBlur = (): void => {
    fallbackControlKeys.clear();
    focus("lost");
  };
  const onFocus = (): void => focus("gained");
  const onVisibility = (): void => focus(document.hidden ? "lost" : "gained");
  const viewSize = session.viewSize();
  const observedGeometry = createObservedHostGeometry(session.displayGeometry());
  const dispatchFallbackAction = (action: "up" | "down" | "left" | "right" | "confirm" | "cancel", down: boolean, modalId: number | null = null): number => {
    let event: InputRecord["event"];
    if (modalId === null) {
      event = { kind: "action", action, down, source: "runner.fallback", modalId: null };
    } else if (action === "confirm" || action === "cancel") {
      event = { kind: "action", action, down, source: "runner.fallback", modalId };
    } else {
      throw new Error("only confirm or cancel may target a modal");
    }
    pending.push({ tick: null, event, pointerGeometry: null });
    fallbackActionSequence += 1;
    return fallbackActionSequence;
  };
  const touchControls = createFallbackTouchControls(stage, observedGeometry.current, dispatchFallbackAction);
  const hostObserver = observeHostState(hostViewport, viewSize, (event) => {
    observedGeometry.observe(event);
    pending.push({ tick: null, event, pointerGeometry: null });
  }, session.hostState ?? undefined);
  session.setGamepadResampler(hostObserver.resampleGamepads);
  session.setHostRestoreSnapshotProvider(() => {
    const snapshot = hostObserver.snapshotForRestore(pending);
    for (const event of snapshot.observations) observedGeometry.observe(event);
    return snapshot;
  });
  const pointerHost = stage;
  const stopPointerInput = attachPointerInput(
    pointerHost,
    viewSize,
    observedGeometry.current,
    ({ x, y }, buttons) => {
      const geometry = observedGeometry.current();
      reapplyObservedGeometryBeforePointer(session.displayGeometry(), observedGeometry, pending);
      pending.push({ tick: session.tick(), event: { kind: "pointer", x, y, buttons }, pointerGeometry: geometry });
    },
    () => {
      reapplyObservedGeometryBeforePointer(session.displayGeometry(), observedGeometry, pending);
      pending.push({ tick: session.tick(), event: { kind: "pointer.cancel" }, pointerGeometry: null });
    },
    ({ x, y }) => session.engine.runnerControlPointerPreemption(x, y),
    dispatchFallbackAction,
    () => session.engine.surfaceCacheEpoch(),
  );
  // A script's `prompt(...)` has no text field in the draw list; the page shows its own (#5318).
  const textPrompt = createSessionTextPrompt(stage, session, (input) => pending.push(input), dispatchFallbackAction, hostObserver);
  window.addEventListener("keydown", onKeyDown);
  window.addEventListener("keyup", onKeyUp);
  window.addEventListener("blur", onBlur);
  window.addEventListener("focus", onFocus);
  document.addEventListener("visibilitychange", onVisibility);
  const dispose = (): void => {
    if (disposed) return;
    disposed = true;
    window.removeEventListener("pagehide", dispose);
    hostObserver.dispose();
    window.removeEventListener("keydown", onKeyDown);
    window.removeEventListener("keyup", onKeyUp);
    window.removeEventListener("blur", onBlur);
    window.removeEventListener("focus", onFocus);
    document.removeEventListener("visibilitychange", onVisibility);
    stopPointerInput();
    touchControls.close();
    textPrompt.close();
    stopModeListener();
    stopModeHook();
    session.close();
  };
  window.addEventListener("pagehide", dispose, { once: true });
  const draw = (now: number): void => {
    if (disposed) return;
    hostObserver.poll();
    touchControls.update(session.engine.hostFeatures().touch && !session.engine.customTouchControlsDeclared() && session.engine.activeTextPrompt() === null);
    textPrompt.update();
    accumulator += Math.max(0, now - previous);
    previous = now;
    const ticks = Math.floor(accumulator / stepMs);
    accumulator -= ticks * stepMs;
    if (startupProgress !== undefined) {
      startupProgress.frameCallbacks += 1;
      startupProgress.lastFrameElapsedMs = Math.round(performance.now() - startupTraceStartedAt);
      startupProgress.lastSubmittedTicks = ticks;
      startupProgress.submittedTicks += ticks;
    }
    const geometryNeedsTick = reapplyObservedGeometryBeforePointer(session.displayGeometry(), observedGeometry, pending);
    if (ticks === 0 && geometryNeedsTick) {
      requestAnimationFrame(draw);
      return;
    }
    const inputs = stampPendingInputs(pending, session.tick());
    const submittedActionSequence = fallbackActionSequence;
    pending = [];
    const tickBeforeAdvance = session.tick();
    markStartupAdvancePending?.();
    void session.advance(ticks, inputs).then(() => {
      if (startupProgress !== undefined) {
        startupProgress.advanceResolutions += 1;
        startupProgress.lastAdvanceElapsedMs = Math.round(performance.now() - startupTraceStartedAt);
        startupProgress.lastTick = session.tick();
      }
      if (disposed) return;
      if (session.tick() !== tickBeforeAdvance) touchControls.acknowledgeSubmittedBatch(submittedActionSequence);
      reconcileObservedHostFeaturesAfterAdvance(session.engine.hostFeatures(), hostObserver, pending);
      const restoredGeometryNeedsTick = reconcileObservedGeometryAfterAdvance(session.displayGeometry(), observedGeometry, pending, session.tick());
      if (restoredGeometryNeedsTick) {
        requestAnimationFrame(draw);
        return;
      }
      const frame = session.draw(accumulator / stepMs);
      const player = session.playerPosition();
      const diagnosing = mode.on();
      // With diagnostics off the whole-state hash is computed only if something reads `__live.stateHash`; with them on
      // it is read on every frame, after the same advance as the tick (docs/spec/engine/runners.md#diagnostics-mode).
      const readStateHash = session.stateHashReader();
      const result = diagnosing
        ? { tick: session.tick(), stateHash: readStateHash(), drawHash: frame.drawHash, board: session.boardKey(), player }
        : { tick: session.tick(), get stateHash(): string { return readStateHash(); }, get drawHash(): string { return frame.drawHash; }, board: session.boardKey(), player };
      window.__live = result;
      if (startupProgress !== undefined) startupProgress.lastTick = result.tick;
      markStartupPositiveTick?.(result.tick);
      const audioError = session.audioError();
      // The project's title (main-file row 56): the game's own title, its board-vector count and the measured frame rate.
      titleFrames += 1;
      const nowMs = performance.now();
      const updateTitle = nowMs - titleWindowStart >= 1_000;
      if (updateTitle) {
        const bar = session.titleBar();
        const fps = titleFrames * 1_000 / (nowMs - titleWindowStart);
        titleFrames = 0;
        titleWindowStart = nowMs;
        if (bar.showFps || forceFps) document.title = formatTitleBar(bar, fps);
      }
      if (!diagnosing) {
        showDiagnostics(false);
        requestAnimationFrame(draw);
        return;
      }
      if (diagnostics !== null && (updateTitle || refreshDiagnostics || diagnostics.textContent === "")) {
        const located = session.diagnostics();
        diagnostics.textContent = [
          `tick ${result.tick} state ${result.stateHash} draw ${result.drawHash}`,
          `commands ${frame.commands} (drawn ${frame.render.drawn}, deferred ${frame.render.deferred})`,
          ...located.map((entry) => `${entry.code}@${entry.file}:${entry.line}: ${entry.message}`),
        ].join("\n");
        diagnostics.hidden = false;
      }
      status.textContent = [`tick ${result.tick}`, `state ${result.stateHash}`, `draw ${result.drawHash}`, player === null ? "player position unavailable" : `player ${player.x}, ${player.y}`, ...(audioError === null ? [] : [`audio: ${audioError}`])].join("\n");
      refreshDiagnostics = false;
      requestAnimationFrame(draw);
    }).catch((error: unknown) => {
      if (startupProgress !== undefined) {
        startupProgress.advanceErrors += 1;
        startupProgress.lastAdvanceElapsedMs = Math.round(performance.now() - startupTraceStartedAt);
        startupProgress.lastAdvanceError = startupTraceText(error instanceof Error ? error.message : error);
      }
      markStartup("runtime.error", error);
      console.error(`player stopped at tick ${session.tick()}`, error);
      window.__live = { tick: session.tick(), stateHash: session.stateHash(), drawHash: "", board: session.boardKey(), player: session.playerPosition(), error: String(error) };
      status.textContent = `player: ${String(error)}`;
      status.hidden = false;
      dispose();
    });
  };
  requestAnimationFrame(draw);
  return dispose;
}
