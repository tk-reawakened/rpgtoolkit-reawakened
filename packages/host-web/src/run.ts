import { createRunHandle, platformError, platformOk, prepareBoardLaunch, prepareRun, prepareSceneLaunch, type FileSystemService, type Launch, type RunDiagnostic, type RunHandle, type RunService, type RunStartGuard, type RunStatus } from "@tk-reawakened/platform-services";
import { boardStartUnit } from "@tk-reawakened/editor-model";
const PLAYER_START_TIMEOUT_MS = 15_000;

function isDiagnostic(value: unknown): value is RunDiagnostic {
  return typeof value === "object" && value !== null
    && "code" in value && typeof value.code === "string"
    && "file" in value && typeof value.file === "string"
    && "line" in value && typeof value.line === "number"
    && "message" in value && typeof value.message === "string";
}

/**
 * Where a host puts a running game's player frame. `show` receives the frame and the run's handle (its status and
 * `stop`), and returns the function that takes the frame away again when the run is over. The frame must stay attached
 * while it is shown: moving an iframe in the page reloads it, which would restart the game.
 */
export interface RunPresenter {
  show(frame: HTMLIFrameElement, run: RunHandle): () => void;
}

/** With no workbench to show it in, the frame floats over the page so it is still seen. */
const floatingPresenter: RunPresenter = {
  show(frame) {
    frame.classList.add("tkr-run-frame-floating");
    document.body.append(frame);
    return () => frame.remove();
  },
};

/**
 * Launch saved project bytes in the same-origin live player. The frame is host chrome; it owns no editor state.
 * `presenter` is asked at each launch, so a workbench mounted later can show runs in its own tab.
 */
export function createWebRunService(
  fs: FileSystemService,
  projectId: string,
  playerUrl: string,
  presenter: () => RunPresenter | null = () => null,
  playerOrigin?: string,
): RunService {
  const start = async (launch: Launch, guard?: RunStartGuard) => {
      const focusOwner = guard?.focusPlayer === true ? guard.focusOwner ?? null : null;
      let focusHandedOff = false;
      let focusAbandoned = false;
      let latestState: RunStatus["state"] = "starting";
      let explicitRunTabActivation: Element | null = null;
      let activationFrame: number | null = null;
      let focusFrameIfVisible: (() => boolean) | null = null;
      const abandonFocus = (): void => {
        focusAbandoned = true;
        explicitRunTabActivation = null;
        if (activationFrame !== null) {
          window.cancelAnimationFrame(activationFrame);
          activationFrame = null;
        }
      };
      const runTabFor = (target: EventTarget | null): Element | null =>
        target instanceof Element ? target.closest('[data-run-tab="true"]') : null;
      const onPointerDown = (event: PointerEvent): void => {
        if (runTabFor(event.target) === null) abandonFocus();
      };
      const onFocusIn = (event: FocusEvent): void => {
        if (event.target !== focusOwner && event.target !== document.body && event.target !== document.documentElement
          && !(event.target instanceof Element && event.target.closest('[data-run-tab="true"]') !== null)) abandonFocus();
      };
      const onKeyDown = (event: KeyboardEvent): void => {
        if (event.key === "Escape" || (event.target instanceof Element && event.target.closest('[role="tab"]') !== null
          && ["ArrowLeft", "ArrowRight", "ArrowUp", "ArrowDown", "Home", "End"].includes(event.key))) abandonFocus();
      };
      const onVisibilityChange = (): void => {
        if (document.visibilityState !== "visible") abandonFocus();
      };
      const onWindowBlur = (): void => { abandonFocus(); };
      const onRunTabClick = (event: MouseEvent): void => {
        const tab = runTabFor(event.target);
        if (tab === null) return;
        explicitRunTabActivation = tab;
        if (activationFrame !== null) window.cancelAnimationFrame(activationFrame);
        activationFrame = window.requestAnimationFrame(() => {
          activationFrame = null;
          if (explicitRunTabActivation !== tab || document.visibilityState !== "visible" || !document.hasFocus()
            || tab.getAttribute("aria-selected") !== "true") return;
          if (!(tab instanceof HTMLElement)) return;
          tab.focus({ preventScroll: true });
          if (document.activeElement !== tab || (latestState !== "running" && latestState !== "paused" && latestState !== "stalled")) return;
          if (focusFrameIfVisible?.()) {
            focusHandedOff = true;
            explicitRunTabActivation = null;
          }
        });
      };
      const stopObservingFocus = (): void => {
        document.removeEventListener("pointerdown", onPointerDown, true);
        document.removeEventListener("focusin", onFocusIn, true);
        document.removeEventListener("keydown", onKeyDown, true);
        document.removeEventListener("visibilitychange", onVisibilityChange);
        document.removeEventListener("click", onRunTabClick, true);
        window.removeEventListener("blur", onWindowBlur);
        if (activationFrame !== null) {
          window.cancelAnimationFrame(activationFrame);
          activationFrame = null;
        }
      };
      document.addEventListener("click", onRunTabClick, true);
      document.addEventListener("pointerdown", onPointerDown, true);
      document.addEventListener("focusin", onFocusIn, true);
      document.addEventListener("keydown", onKeyDown, true);
      document.addEventListener("visibilitychange", onVisibilityChange);
      window.addEventListener("blur", onWindowBlur);
      const prepared = await prepareRun(fs, launch, { projectId, runner: "runner-web", startUnit: boardStartUnit, guard: guard ?? null }).catch((error: unknown) => {
        stopObservingFocus();
        throw error;
      });
      if (!prepared.ok) {
        stopObservingFocus();
        return prepared;
      }
      const scene = launch.kind === "game" ? null : launch.kind === "board"
        ? prepareBoardLaunch({ ...launch, start: { ...launch.start, board: prepared.value.snapshot.start!.board }, party: prepared.value.snapshot.party })
        : prepareSceneLaunch(launch, prepared.value.files);
      if (scene !== null && !scene.ok) {
        stopObservingFocus();
        return scene;
      }
      const url = new URL(playerUrl, window.location.href);
      const expectedOrigin = playerOrigin ?? window.location.origin;
      if (url.origin !== expectedOrigin) {
        stopObservingFocus();
        return platformError("unavailable", "The game player must be hosted on its configured origin.");
      }
      url.searchParams.set("editor", "1");
      if (url.origin !== window.location.origin) url.searchParams.set("editorOrigin", window.location.origin);
      const allowed = guard === undefined ? undefined
        : guard.signal?.aborted ? platformError("io-error", "Project read was cancelled.")
          : guard.check();
      if (allowed !== undefined && !allowed.ok) {
        stopObservingFocus();
        return allowed;
      }
      const frame = document.createElement("iframe");
      focusFrameIfVisible = () => {
        if (document.visibilityState !== "visible" || !document.hasFocus() || !frame.isConnected || frame.getClientRects().length === 0) return false;
        frame.focus({ preventScroll: true });
        return true;
      };
      frame.title = "Running game";
      frame.className = "tkr-run-frame";
      frame.src = url.href;
      const channel = new MessageChannel();
      let hide: (() => void) | null = null;
      let startTimeout: number | null = null;
      const clearStartTimeout = (): void => {
        if (startTimeout === null) return;
        window.clearTimeout(startTimeout);
        startTimeout = null;
      };
      const remove = (): void => {
        stopObservingFocus();
        const hiding = hide;
        hide = null;
        hiding?.();
      };
      const { handle, report } = createRunHandle(prepared.value.snapshot, () => {
        channel.port1.postMessage("stop");
        channel.port1.close();
        window.removeEventListener("message", onReady);
        clearStartTimeout();
        remove();
      });
      const onReady = (event: MessageEvent<unknown>): void => {
        if (event.origin !== expectedOrigin || event.source !== frame.contentWindow) return;
        if (typeof event.data === "object" && event.data !== null && "type" in event.data && event.data.type === "tkr-player-error"
          && "message" in event.data && typeof event.data.message === "string") {
          report({ state: "failed", message: event.data.message });
          window.removeEventListener("message", onReady);
          channel.port1.close();
          clearStartTimeout();
          remove();
          return;
        }
        if (event.data !== "tkr-player-ready") return;
        window.removeEventListener("message", onReady);
        const stillAllowed = guard === undefined ? undefined
          : guard.signal?.aborted ? platformError("io-error", "Project read was cancelled.")
            : guard.check();
        if (stillAllowed !== undefined && !stillAllowed.ok) {
          clearStartTimeout();
          report({ state: "failed", message: stillAllowed.error.message });
          channel.port1.close();
          remove();
          return;
        }
        frame.contentWindow?.postMessage("tkr-editor-connect", expectedOrigin, [channel.port2]);
        channel.port1.postMessage({ main: launch.main, project: projectId, projectFolder: launch.projectFolder, seed: launch.seed ?? 0, files: prepared.value.files, ...(scene === null ? {} : { scene: scene.value }) });
      };
      channel.port1.onmessage = (event: MessageEvent<unknown>) => {
        const value = event.data;
        if (typeof value !== "object" || value === null || !("state" in value)) return;
        const state = value.state;
        if (state !== "running" && state !== "paused" && state !== "stalled" && state !== "ended" && state !== "failed") return;
        clearStartTimeout();
        const next: Partial<RunStatus> = {
          state,
          ...("tick" in value && typeof value.tick === "number" ? { tick: value.tick } : {}),
          ...("board" in value && (typeof value.board === "string" || value.board === null) ? { board: value.board } : {}),
          ...("stateHash" in value && typeof value.stateHash === "string" ? { stateHash: value.stateHash } : {}),
          ...("stalledOn" in value && (typeof value.stalledOn === "string" || value.stalledOn === null) ? { stalledOn: value.stalledOn } : {}),
          ...("message" in value && (typeof value.message === "string" || value.message === null) ? { message: value.message } : {}),
          ...("diagnostics" in value && Array.isArray(value.diagnostics) ? { diagnostics: value.diagnostics.filter(isDiagnostic) } : {}),
        };
        latestState = state;
        const explicitTabIsCurrent = explicitRunTabActivation !== null && document.activeElement === explicitRunTabActivation;
        const focusIntentIsCurrent = guard?.isFocusIntentCurrent?.() !== false;
        const ownerLostToNeutralBody = focusOwner !== null && document.activeElement === document.body
          && guard?.isFocusIntentCurrent?.() === true;
        const ownerLostByRunTransition = ownerLostToNeutralBody
          || (focusOwner instanceof HTMLElement
            && (!focusOwner.isConnected || focusOwner.matches(":disabled") || focusOwner.getClientRects().length === 0)
            && runTabFor(document.activeElement) !== null);
        if ((state === "running" || state === "paused" || state === "stalled") && !focusHandedOff && focusOwner !== null
          && ((!focusAbandoned && focusIntentIsCurrent
              && (document.activeElement === focusOwner || ownerLostByRunTransition))
            || explicitTabIsCurrent)
          && document.visibilityState === "visible" && document.hasFocus() && frame.isConnected && frame.getClientRects().length > 0) {
          focusHandedOff = focusFrameIfVisible?.() ?? false;
          if (focusHandedOff) explicitRunTabActivation = null;
        }
        report(next);
        if (state === "ended" || state === "failed") {
          channel.port1.close();
          remove();
        }
      };
      window.addEventListener("message", onReady);
      startTimeout = window.setTimeout(() => {
        report({ state: "failed", message: `The game player did not start within ${PLAYER_START_TIMEOUT_MS / 1000} seconds.` });
        window.removeEventListener("message", onReady);
        channel.port1.close();
        remove();
      }, PLAYER_START_TIMEOUT_MS);
      hide = (presenter() ?? floatingPresenter).show(frame, handle);
      return platformOk<RunHandle>(handle);
    };
  return {
    unavailable: {},
    startGame: start,
    startProgram: start,
  };
}
