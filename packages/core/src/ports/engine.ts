/**
 * The engine runner boundary: one API every runner drives (AD-1, AD-24).
 *
 * `createEngine(init)` returns an `Engine` (deferred to the engine epic).
 * `advance` runs whole fixed ticks and reports what happened; `drawList` is a
 * pure function of current state; `surfacePixels` and `picturePixels` are the
 * pixel accessors (AD-27, AD-28); `setBreakpoints` takes data and a hit stops
 * mid-tick.
 */

import type { AccessibilityNode } from "./accessibility.ts";
import type { AudioCue } from "./audio.ts";
import type { Bytes } from "./bytes.ts";
import type { DrawList } from "./draw.ts";
import type { HostDisplayGeometry, NormalizedHostFeatures } from "./host.ts";
import type { InputRecord } from "./input.ts";
import type { RegisteredAction } from "../save/sections/input.ts";
import type { DeepReadonly } from "../menu/model.ts";
import type { SettingsAction, SettingsActionResult, SettingsModel } from "../menu/settings.ts";
import type { AssetKey, SurfaceId } from "./keys.ts";
import type { RunnerRequest } from "./requests.ts";

/**
 * A located runtime diagnostic (AD-24). A script error is visible to RPGCode
 * handlers and also appears here.
 */
export type Diagnostic = {
  readonly code: string;
  readonly file: string;
  readonly line: number;
  readonly message: string;
};

/** Where a breakpoint stopped: thread, frame and source line (AD-1). */
export type PausedState = {
  readonly thread: number;
  readonly frame: number;
  readonly line: number;
};

/** A source breakpoint, set as data through `setBreakpoints` (AD-1). */
export type Breakpoint = {
  readonly file: string;
  readonly line: number;
};

/**
 * One value a debugger reads (TOOL-8, `debugView()` and `evaluate()`): a
 * script value with the live storage replaced by a handle, so nothing the view
 * or a watch returns aliases the VM. `null` is the unset value.
 */
export type DebugValue =
  | number
  | string
  | null
  | { readonly kind: "object"; readonly handle: number; readonly className: string }
  | { readonly kind: "callable"; readonly def: string };

/** One name/value pair of a frame's locals or of the global table (TOOL-8). */
export type DebugVariable = {
  readonly name: string;
  readonly value: DebugValue;
};

/** The wait a thread is parked on, as the view reports it (TOOL-8). */
export type DebugWait = {
  readonly kind: string;
  readonly global: boolean;
  /** Whole ticks still to run for a `sleep` wait; `null` for an indefinite sleep and for every other kind. */
  readonly remainingTicks: number | null;
};

/**
 * The identity of one compiled program (TOOL-8): the asset key for a file
 * program and `<inline>` for inline source, with the decoded text so a client
 * can show a snippet it has no file for. Two frames name the same program when
 * both fields are equal.
 */
export type DebugProgram = {
  readonly key: string;
  readonly text: string;
};

/** One call frame in the view, outermost to innermost (TOOL-8, P2). */
export type DebugFrame = {
  readonly index: number;
  readonly program: DebugProgram;
  readonly ip: number;
  /** The 1-based source line the frame is running. */
  readonly line: number;
  /** `name`, `Class.method` or `null` for top-level code. */
  readonly function: string | null;
  /** This frame's own locals, read through their references (P2). */
  readonly locals: readonly DebugVariable[];
};

/** One thread in the view (TOOL-8). */
export type DebugThread = {
  readonly id: number;
  readonly kind: string;
  readonly status: "ready" | "waiting" | "finished";
  readonly wait: DebugWait | null;
  readonly frames: readonly DebugFrame[];
};

/** The read-only debug projection (TOOL-8, `Engine.debugView()`). */
export type DebugView = {
  readonly tick: number;
  readonly threads: readonly DebugThread[];
  /** The innermost frame's locals, the same list as that frame's own (P2). */
  readonly locals: readonly DebugVariable[];
  readonly globals: readonly DebugVariable[];
};

/**
 * Why an `evaluate()` call produced no value (TOOL-8, P1). `evaluate.*` codes
 * are this reader's own refusals; any other code is the runtime failure the
 * expression raised.
 */
export type EvalError = {
  readonly code: string;
  readonly message: string;
  /** The 1-based line of the expression text the failure belongs to. */
  readonly line: number;
};

/** The result of one expression read: exactly one of `value` and `error` is `null` (TOOL-8, P1). */
export type EvalResult = {
  readonly value: DebugValue | null;
  readonly error: EvalError | null;
};

/** How an `advance` call resumes an open breakpoint tick. */
export type ResumeMode = "continue" | "step";
/** Host-visible lifecycle of a recovery launch supplied to BootInit. */
export type RecoveryStatus = "none" | "loading" | "paused" | "resumed" | "failed";

/**
 * A persistent surface's pixels. Outputs never alias state: `rgba` owns its
 * whole buffer (`byteOffset` 0) and is a copy (AD-1, AD-27, AD-28).
 */
export type SurfacePixels = {
  readonly w: number;
  readonly h: number;
  readonly rgba: Bytes;
};

/** Hashes at one completed simulation tick; delivered to an optional engine-init observer. */
export type TickObservation = {
  readonly tick: number;
  readonly stateHash: string;
  readonly drawHash: string;
};

/**
 * The result of one `advance` batch (AD-1, AD-14). `consumed` is the canonical
 * input log written by the core; `audioCues` are the cues emitted during the
 * batch, in emission order, so the concatenation over batches does not depend
 * on how ticks were batched; `loading` is set while a blocking request
 * freezes time; `paused` is set when a breakpoint hit mid-tick; `stateHash` is
 * the state hash without the script volume settings (`hashGameState`). An
 * engine created with `stateHashInReports: "on-request"` returns
 * `OnRequestTickReport`, which has no `stateHash`
 * (docs/spec/engine/runners.md#state-hash-cadence).
 */
export type TickReport = {
  readonly ticksRun: number;
  readonly tickAfter: number;
  readonly consumed: readonly InputRecord[];
  readonly audioCues: readonly AudioCue[];
  readonly requests: readonly RunnerRequest[];
  readonly diagnostics: readonly Diagnostic[];
  readonly loading: boolean;
  readonly paused: PausedState | null;
  readonly stateHash: string;
};

/** When `advance` computes the state hash (docs/spec/engine/runners.md#state-hash-cadence). */
export type StateHashInReports = "every-advance" | "on-request";

/** A tick report from an `"on-request"` engine: the caller reads `engine.stateHash()` when it needs the hash. */
export type OnRequestTickReport = Omit<TickReport, "stateHash">;

/**
 * The engine a runner drives (AD-1). Every argument and result is
 * structured-cloneable plain data, so the core runs in a Worker.
 */
/** Optional compositor inputs used by headless golden scenes and editor previews. */
export type DrawListInclude = {
  readonly shading: boolean;
  readonly images: boolean;
  readonly sprites: boolean;
};

export type BackdropRect = { readonly x: number; readonly y: number; readonly w: number; readonly h: number };

/** An optional presentation layer, outside the simulation and its draws. See video-backdrop.md. */
export type VideoBackdrop = {
  readonly asset: AssetKey;
  readonly poster: AssetKey | null;
  readonly rect: BackdropRect | null;
  readonly crop: BackdropRect | null;
  readonly retry: BackdropRect | null;
  readonly fit: "contain" | "cover";
  readonly loop: boolean;
  readonly audio: boolean;
  readonly file: string;
  readonly line: number;
};

export interface Engine {
  /**
   * Run whole fixed ticks, consuming `inputs` in array order. When an open
   * breakpoint tick exists, it is completed first. `maxTicks` caps catch-up;
   * `resume` may request exactly one VM instruction and another pause.
   */
  advance(ticks: number, inputs: readonly InputRecord[], maxTicks?: number, resume?: ResumeMode): TickReport;

  /**
   * The state hash now. Between two `advance` calls it equals the `stateHash` the last `advance` reported (or would
   * have reported, for an `"on-request"` engine), and reading it changes nothing
   * (docs/spec/engine/runners.md#state-hash-cadence).
   */
  stateHash(): string;

  /** A pure function of current state; `alpha` is 0 in tests (AD-1). */
  drawList(alpha?: number, include?: DrawListInclude): DrawList;
  /** Current engine and registered game action names in deterministic order. */
  registeredActionNames(): readonly string[];
  /** Register a game.* action during deterministic startup/runtime initialization. */
  registerGameAction(action: RegisteredAction): boolean;
  /** Claim or release the current pointer gesture from held-goal movement. */
  setPointerMovementSuppressed(suppressed: boolean): void;
  /** Report an action reference that has no runtime registration, at most once per boot. */
  reportUnknownAction(action: string): void;

  /** Whether the game explicitly declared usable custom touch controls. */
  customTouchControlsDeclared(): boolean;
  /**
   * The text prompt a script is waiting on, or null. A host with a keyboard asks the player for the answer and returns it
   * as the `char` of a confirm key, which is how the prompt resolves; the prompt draws no text field of its own.
   */
  activeTextPrompt(): { readonly modalId: number; readonly question: string } | null;
  /** Current normalized host capabilities, including logged changes. */
  hostFeatures(): NormalizedHostFeatures;
  /** Active game's controller policy and the session-local revision of its loaded main file. */
  gamepadPolicy(): { readonly file: string; readonly enabled: boolean; readonly revision: number } | null;

  /** Last consumed, normalized host geometry used for display planes and pointer mapping. */
  hostDisplayGeometry(): HostDisplayGeometry;
  /** Monotonic, non-state token bumped whenever reset/restore replaces cached surfaces. */
  surfaceCacheEpoch(): number;
  /** Current host-only video declaration; its identity is stable until replaced. */
  videoBackdrop(): VideoBackdrop | null;
  /** Plain-data tree for currently published UI surfaces; hosts request it only when needed. */
  accessibilityTree(): readonly AccessibilityNode[];
  /** Current shared presentation-independent Settings model over the persisted ui preference owner. */
  settings(): DeepReadonly<SettingsModel>;
  /** Apply one Settings action against the persisted ui preference owner and return its result. */
  applySettingsAction(action: SettingsAction): SettingsActionResult;
  /** Highest-priority core claim at a runner fallback control point, or null when no core target claims it. */
  runnerControlPointerPreemption(x: number, y: number): number | "author" | null;
  /**
   * The pixels of surface `id` at revision `rev`, or `null` when the surface
   * is unknown or `rev` is no longer available (AD-27). A presentation-only
   * author-margin snapshot is available after the draw list that names it has
   * been built. It does not enter saved state; a later, different snapshot
   * replaces it, and lookups for stale revisions miss rather than aliasing new
   * pixels. Runners that render asynchronously capture snapshot pixels before
   * requesting a later draw list.
   */
  surfacePixels(id: SurfaceId, rev: number): SurfacePixels | null;
  /**
   * The pixels the core decoded for picture `key` — a composed tile bitmap, or
   * any picture a runner cannot decode itself — or `null` when it has not been
   * decoded (docs/spec/engine/runners.md#picture-pixels, AD-28). A copy, so a
   * runner cannot disturb the cache it came from.
   */
  picturePixels(key: AssetKey): SurfacePixels | null;
  /**
   * Return one explicit checkpoint or queued pre-battle candidate, or `null`
   * when no candidate is pending or the current state is ineligible.
   */
  recoveryCandidate(): { readonly bytes: Uint8Array; readonly tick: number } | null;
  /**
   * The problem that stopped the engine for good, for example a game with no first character, or `null` while it can go
   * on. A stopped engine consumes no more ticks. Later diagnostics do not replace it. Observation only: this is not part
   * of the saved or hashed state.
   */
  failure(): Diagnostic | null;
  /** Whether a recovery launch is loading, paused for host Resume, resumed, or refused. */
  recoveryStatus(): RecoveryStatus;

  /** Resume a paused recovery launch. Returns true only for the first successful resume. */
  resumeRecovery(): boolean;
  /** Set source breakpoints as data; a hit stops mid-tick (AD-1). */
  setBreakpoints(breakpoints: readonly Breakpoint[]): void;
  /**
   * The read-only debug projection: tick, threads with their waits and frames,
   * each frame's own locals, the innermost frame's locals and the globals
   * (TOOL-8, P2). Copied out, so mutating it cannot change the VM and the
   * state hash does not move.
   */
  debugView(): DebugView;
  /**
   * Read one RPGCode expression against the globals and the named thread's
   * frames, on a copy, and return its value or the reason it has none
   * (TOOL-8, P1). `frameDepth` indexes `debugView().threads[].frames` from the
   * outermost and defaults to the innermost frame. It may call only the closed
   * list of pure built-ins `EVALUATE_COMMANDS`, runs at most
   * `EVALUATE_STEP_BUDGET` instructions and leaves the state hash unchanged.
   */
  evaluate(expression: string, threadId: number, frameDepth?: number): EvalResult;
  /**
   * The complete canonical scene envelope, including historical presentation state, for scene resume
   * (docs/spec/engine/main-loop-and-startup.md#reawakened-scene-program-loader). Absent on boot engines.
   */
  checkpoint?(): string;
}

/**
 * An engine created with `stateHashInReports: "on-request"`. Its `advance` does not hash the state, so its report has
 * no `stateHash`; the runner calls `stateHash()` when it needs one (docs/spec/engine/runners.md#state-hash-cadence).
 */
export type OnRequestEngine = Omit<Engine, "advance"> & {
  advance(ticks: number, inputs: readonly InputRecord[], maxTicks?: number, resume?: ResumeMode): OnRequestTickReport;
};
