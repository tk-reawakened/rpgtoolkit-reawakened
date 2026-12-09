import type { AudioCue, HostDisplayGeometry, HostFeatures } from "@tk-reawakened/core";
import type { WorkletTapAsset } from "./host-audio-worklet-tap.ts";

export type HostAudioProbe = {
  readonly contextState: AudioContextState | null;
  readonly sampleRateHz: number;
  readonly prepared: readonly {
    readonly asset: string;
    readonly voice: number;
    readonly lengthTicks: number | null;
    readonly channels: number;
    readonly outputRateHz: number;
    readonly sourceFrames: number;
    readonly samples: readonly number[];
  }[];
  readonly plays: readonly { readonly voice: number; readonly loop: boolean; readonly positionTicks: number }[];
  readonly audioCues: readonly AudioCue[];
  readonly observerMutatedPlayAsset: string | null;
  readonly hostPlayTimeSeconds: number | null;
  readonly outputBlocks: readonly { readonly firstSample: number; readonly inputTimeSeconds: number; readonly frames: number }[];
  readonly outputSamples: readonly number[];
  readonly outputSamplesRight: readonly number[];
  readonly workletAssetPath: string | null;
  readonly workletAssetSha256: string | null;
  readonly workletTapAssetPath: string | null;
  readonly workletTapAssetSha256: string | null;
  readonly workletCaptureOverflow: boolean;
  readonly workletCaptureComplete: boolean;
  readonly workletCaptureDone: boolean;
  readonly workletCaptureStartSentAtSeconds: number | null;
  readonly workletCaptureStartedFrame: number | null;
  readonly workletCaptureProcessCalls: number;
  readonly workletOutputChannelCount: number;
  readonly workletOutputFrameCount: number;
  readonly workletOutputConnected: boolean;
  readonly contextBaseLatencySeconds: number | null;
  readonly contextOutputLatencySeconds: number | null;
  readonly workletPlayControls: readonly { readonly voice: number; readonly positionTicks: number; readonly currentFrame: number }[];
  readonly workletQuantumFrames: number | null;
  readonly workletCommands: readonly {
    readonly kind: string;
    readonly voice: number | null;
    readonly asset: string | null;
    readonly positionTicks: number | null;
    readonly contextTimeSeconds: number | null;
    readonly contextFrame: number | null;
    readonly track: string | null;
    readonly bus: string | null;
    readonly volume: number | null;
    readonly targetVolume: number | null;
    readonly durationTicks: number | null;
    readonly loop: boolean | null;
  }[];
};

export type OutputCaptureGap = {
  readonly blockIndex: number;
  readonly expectedFirstSample: number;
  readonly actualFirstSample: number;
  readonly expectedTimeFrames: number;
  readonly actualTimeFrames: number;
};

export function findOutputCaptureGaps(
  blocks: readonly { readonly firstSample: number; readonly inputTimeSeconds: number; readonly frames: number }[],
  sampleRateHz: number,
): OutputCaptureGap[] {
  const gaps: OutputCaptureGap[] = [];
  for (let index = 1; index < blocks.length; index += 1) {
    const previous = blocks[index - 1];
    const current = blocks[index];
    if (previous === undefined || current === undefined) continue;
    const expectedFirstSample = previous.firstSample + previous.frames;
    const expectedTimeFrames = previous.frames;
    const actualTimeFrames = Math.round((current.inputTimeSeconds - previous.inputTimeSeconds) * sampleRateHz);
    if (current.firstSample !== expectedFirstSample || actualTimeFrames <= 0 || Math.abs(actualTimeFrames - expectedTimeFrames) > 1) {
      gaps.push({
        blockIndex: index,
        expectedFirstSample,
        actualFirstSample: current.firstSample,
        expectedTimeFrames,
        actualTimeFrames,
      });
    }
  }
  return gaps;
}

declare global {
  interface Window {
    __hostAudioProbe?: HostAudioProbe;
  }
}

type SessionProbe = {
  readonly gameId: string;
  readonly hostState: { readonly features: HostFeatures } | null;
  advance(ticks: number, inputs?: readonly { tick: number; event: { kind: "key"; name: string; code: string; char: null; down: boolean } }[]): Promise<void>;
  stateHash(): string;
  tick(): number;
  viewSize(): { readonly width: number; readonly height: number };
  displayGeometry(): HostDisplayGeometry;
  boardKey(): string | null;
  audioState(): {
    readonly scheduled: readonly { readonly voice: number; readonly track: string; readonly positionTicks: number; readonly loop: boolean; readonly lengthTicks: number | null }[];
    readonly open: readonly { readonly id: number; readonly track: string; readonly asset: string }[];
    readonly positions: readonly { readonly id: number; readonly position: number; readonly positionTick: number }[];
  };
  cuesSettled(): Promise<void>;
};
type WindowWithSession = Window & { __session?: SessionProbe; __tkrAudioCueObserverTargetAsset?: string };

export type LiveHostAudioResult = {
  readonly tick: number;
  readonly stateHash: string;
  readonly checkpoints: readonly { readonly tick: number; readonly stateHash: string }[];
  readonly board: string | null;
  readonly viewSize: { readonly width: number; readonly height: number };
  readonly hostFeatures: HostFeatures;
  readonly displayGeometry: HostDisplayGeometry;
  readonly gameId: string;
  readonly audio: SessionProbe["audioState"] extends () => infer T ? T : never;
};

/** Advance the real interactive session with the same exact inputs used by the matching headless harness. */
export async function advanceHostAudioSession(page: Page, endTick = 120): Promise<LiveHostAudioResult> {
  await page.waitForFunction(() => (window as WindowWithSession).__session !== undefined, undefined, { polling: 100, timeout: 60_000 });
  await page.keyboard.press("Shift"); // Unlock the real AudioContext without injecting a game command.
  await page.waitForFunction(() => window.__hostAudioProbe?.contextState === "running", undefined, { polling: 50, timeout: 10_000 });
  return page.evaluate(async (finalTick) => {
    const session = (window as WindowWithSession).__session;
    if (session === undefined) throw new Error("the interactive session is not ready");
    await session.advance(0);
    const checkpoints: { tick: number; stateHash: string }[] = [];
    const observe = (): void => { checkpoints.push({ tick: session.tick(), stateHash: session.stateHash() }); };
    const key = (tick: number, down: boolean) => ({ tick, event: { kind: "key" as const, name: "ENTER", code: "Enter", char: null, down } });
    await session.advance(30);
    observe();
    await session.advance(1, [key(30, true), key(30, false)]);
    await session.advance(29);
    observe();
    await session.advance(1, [key(60, true), key(60, false)]);
    await session.advance(finalTick - 61);
    observe();
    await session.cuesSettled();
    return {
      tick: session.tick(),
      stateHash: session.stateHash(),
      checkpoints,
      board: session.boardKey(),
      viewSize: session.viewSize(),
      hostFeatures: session.hostState?.features ?? { touch: false, pointer: "none", keyboard: false, gamepad: false, haptics: false, orientation: null },
      displayGeometry: session.displayGeometry(),
      gameId: session.gameId,
      audio: session.audioState(),
    };
  }, endTick);
}

/** Observe the real host-prepared PCM crossing into a test-instrumented copy of the exact shipped worklet. */
export async function installHostAudioProbe(page: Page, tapAsset: WorkletTapAsset): Promise<void> {
  const tapConfig = {
    productionPath: tapAsset.productionPath,
    productionSha256: tapAsset.productionSha256,
    testPath: tapAsset.testPath,
    testSha256: tapAsset.testSha256,
  };
  await page.addInitScript((assetConfig: typeof tapConfig) => {
    const capture = {
      sampleRateHz: 0,
      contextState: null as AudioContextState | null,
      prepared: [] as HostAudioProbe["prepared"][number][],
      plays: [] as HostAudioProbe["plays"][number][],
      audioCues: [] as AudioCue[],
      observerMutatedPlayAsset: null as string | null,
      hostPlayTimeSeconds: null as number | null,
      workletQuantumFrames: null as number | null,
      workletCommands: [] as HostAudioProbe["workletCommands"][number][],
      contextBaseLatencySeconds: null as number | null,
      contextOutputLatencySeconds: null as number | null,
      workletAssetPath: null as string | null,
      workletAssetSha256: null as string | null,
      workletTapAssetPath: null as string | null,
      workletTapAssetSha256: null as string | null,
      workletCaptureOverflow: false,
      workletCaptureComplete: false,
      workletCaptureDone: false,
      workletPort: null as MessagePort | null,
      workletCaptureRequestId: 0,
      workletCaptureStartSentAtSeconds: null as number | null,
      workletCaptureStartedFrame: null as number | null,
      workletCaptureProcessCalls: 0,
      workletOutputChannelCount: 0,
      workletOutputFrameCount: 0,
      workletOutputConnected: false,
    };
    window.__hostAudioProbe = capture as unknown as HostAudioProbe;
    let mutatedPlayCue = false;
    window.__tkrAudioCueObserver = (cue: AudioCue): void => {
      capture.audioCues.push({ ...cue });
      const targetAsset = (window as WindowWithSession).__tkrAudioCueObserverTargetAsset;
      if (!mutatedPlayCue && cue.kind === "media.play" && cue.asset !== null
        && (targetAsset === undefined || cue.asset === targetAsset)) {
        mutatedPlayCue = true;
        capture.observerMutatedPlayAsset = cue.asset;
        Object.assign(cue, { asset: "media/observer-perturbation.ogg" });
        throw new Error("intentional media-play observer failure");
      }
    };
    const audioWorkletType = (globalThis as unknown as {
      AudioWorklet?: { prototype?: { addModule?: (this: object, moduleURL: string | URL, options?: WorkletOptions) => Promise<void> } };
    }).AudioWorklet;
    const workletPrototype = audioWorkletType?.prototype;
    if (workletPrototype?.addModule !== undefined) {
      const originalAddModule = workletPrototype.addModule;
      workletPrototype.addModule = async function (moduleURL, options): Promise<void> {
        const moduleURLObject = new URL(String(moduleURL), location.href);
        if (moduleURLObject.pathname === assetConfig.productionPath) {
          const fingerprint = async (url: URL, expectedSha256: string, label: string): Promise<string> => {
            const response = await fetch(url, { cache: "no-store" });
            if (!response.ok) throw new Error(`could not fetch ${label} ${url.href}: HTTP ${response.status}`);
            const digest = await crypto.subtle.digest("SHA-256", await response.arrayBuffer());
            const actual = [...new Uint8Array(digest)].map((byte) => byte.toString(16).padStart(2, "0")).join("");
            if (actual !== expectedSha256) throw new Error(`${label} SHA-256 mismatch: expected ${expectedSha256}, got ${actual}`);
            return actual;
          };
          capture.workletAssetPath = moduleURLObject.pathname;
          capture.workletAssetSha256 = await fingerprint(moduleURLObject, assetConfig.productionSha256, "production AudioWorklet");
          const testURL = new URL(assetConfig.testPath, moduleURLObject);
          if (testURL.protocol !== moduleURLObject.protocol || testURL.host !== moduleURLObject.host) {
            throw new Error(`test AudioWorklet escaped the packaged origin: ${testURL.href}`);
          }
          capture.workletTapAssetPath = testURL.pathname;
          capture.workletTapAssetSha256 = await fingerprint(testURL, assetConfig.testSha256, "test-only AudioWorklet tap");
          return originalAddModule.call(this, testURL.href, options);
        }
        if (moduleURLObject.pathname.endsWith("/audio-worklet.js")) {
          throw new Error(`unexpected production AudioWorklet identity: ${moduleURLObject.pathname}`);
        }
        return originalAddModule.call(this, moduleURL, options);
      };
    }
    let graphContext: AudioContext | null = null;
    const selectedWorkletPorts = new WeakSet<MessagePort>();

    type PortPost = (this: MessagePort, message: unknown, transfer?: unknown) => void;
    const portPrototype = MessagePort.prototype as unknown as { postMessage: PortPost };
    const originalPost = portPrototype.postMessage;
    portPrototype.postMessage = function (message, transfer): void {
      if (!selectedWorkletPorts.has(this)) {
        originalPost.call(this, message, transfer);
        return;
      }
      if (message !== null && typeof message === "object") {
        const record = message as {
          kind?: string;
          message?: { kind?: string; asset?: string; voice?: number; loop?: boolean; positionTicks?: number; track?: string; bus?: string; volume?: number; targetVolume?: number; durationTicks?: number };
          prepared?: { channels?: number; outputRateHz?: number; sourceFrames?: number; samples?: Float32Array };
          lengthTicks?: number | null;
        };
        if (record.kind === "prepared" && record.message?.asset !== undefined && record.prepared !== undefined && record.message.voice !== undefined) {
          capture.prepared.push({
            asset: record.message.asset,
            voice: record.message.voice,
            lengthTicks: record.lengthTicks ?? null,
            channels: record.prepared.channels ?? 0,
            outputRateHz: record.prepared.outputRateHz ?? 0,
            sourceFrames: record.prepared.sourceFrames ?? 0,
            samples: Array.from(record.prepared.samples ?? []),
          });
        } else if (record.kind === "message" && record.message?.kind === "play" && record.message.voice !== undefined) {
          capture.plays.push({
            voice: record.message.voice,
            loop: record.message.loop === true,
            positionTicks: record.message.positionTicks ?? 0,
          });
          const prepared = capture.prepared.find((entry) => entry.voice === record.message?.voice);
          if (prepared?.asset.startsWith("media/host-") === true) {
            capture.hostPlayTimeSeconds = graphContext?.currentTime ?? null;
            capture.workletCaptureRequestId += 1;
            capture.workletCaptureStartSentAtSeconds = graphContext?.currentTime ?? null;
            const channels = prepared.channels;
            const loopFrames = channels > 0 ? Math.floor(prepared.samples.length / channels) : 0;
            if (loopFrames < 1 || loopFrames * 2 >= 96_000) throw new Error("invalid bounded AudioWorklet capture period");
            originalPost.call(this, {
              kind: "__tkrTestTap.start",
              requestId: capture.workletCaptureRequestId,
              maxFrames: 96_000,
              loopFrames,
            });
          }
        }
        const commandKind = record.kind === "prepared"
          ? "prepared"
          : record.kind === "message" ? record.message?.kind : undefined;
        if (commandKind !== undefined) {
          capture.workletCommands.push({
            kind: commandKind,
            voice: record.message?.voice ?? null,
            asset: record.message?.asset ?? null,
            positionTicks: record.message?.positionTicks ?? null,
            track: record.message?.track ?? null,
            bus: record.message?.bus ?? null,
            volume: record.message?.volume ?? null,
            targetVolume: record.message?.targetVolume ?? null,
            durationTicks: record.message?.durationTicks ?? null,
            loop: record.message?.loop ?? null,
            contextTimeSeconds: graphContext?.currentTime ?? null,
            contextFrame: graphContext === null ? null : Math.round(graphContext.currentTime * graphContext.sampleRate),
          });
        }
      }
      originalPost.call(this, message, transfer);
    };

    type NodeConnect = (this: AudioNode, destination: AudioNode | AudioParam, output?: number, input?: number) => AudioNode | void;
    const nodePrototype = AudioNode.prototype as unknown as { connect: NodeConnect };
    const originalConnect = nodePrototype.connect;
    nodePrototype.connect = function (destination, output, input): AudioNode | void {
      if (this instanceof AudioWorkletNode && destination === this.context.destination && capture.sampleRateHz === 0) {
        const baseContext = this.context;
        if (!(baseContext instanceof AudioContext)) return originalConnect.call(this, destination, output, input);
        const context = baseContext;
        const expectedPath = location.protocol === "app:" ? "/apps/desktop/audio-worklet.js" : "/apps/browser/audio-worklet.js";
        if (capture.workletAssetPath !== expectedPath) {
          throw new Error(`exact packaged AudioWorklet asset identity unavailable; expected ${expectedPath}, got ${capture.workletAssetPath ?? "none"}`);
        }
        selectedWorkletPorts.add(this.port);
        graphContext = context;
        capture.workletPort = this.port;
        capture.contextState = context.state;
        context.addEventListener("statechange", () => { capture.contextState = context.state; });
        capture.sampleRateHz = context.sampleRate;
        capture.contextBaseLatencySeconds = context.baseLatency;
        capture.contextOutputLatencySeconds = (context as AudioContext & { readonly outputLatency?: number }).outputLatency ?? null;
        this.port.addEventListener("message", (event) => {
          const response = event.data as {
            readonly kind?: string;
            readonly requestId?: number;
            readonly renderQuantumSize?: number;
            readonly currentFrame?: number;
            readonly overflow?: boolean;
            readonly complete?: boolean;
          };
          if (response.kind === "latency") capture.workletQuantumFrames = response.renderQuantumSize ?? null;
          if (response.requestId === capture.workletCaptureRequestId) {
            if (response.kind === "__tkrTestTap.started") capture.workletCaptureStartedFrame = response.currentFrame ?? null;
            if (response.kind === "__tkrTestTap.finished") {
              capture.workletCaptureDone = true;
              capture.workletCaptureComplete = response.complete === true;
              capture.workletCaptureOverflow = response.overflow === true;
            }
          }
        });
        this.port.start();
        this.port.postMessage({ kind: "latency" });
      }
      const connected = originalConnect.call(this, destination, output, input);
      if (this instanceof AudioWorkletNode && capture.workletPort === this.port && destination === this.context.destination) {
        capture.workletOutputConnected = true;
      }
      return connected;
    };

    // Hold the simulation loop so the test can feed the same tick-stamped inputs as the headless harness.
    window.requestAnimationFrame = () => 0;
  }, tapConfig);
}

export async function readHostAudioProbe(page: Page): Promise<HostAudioProbe> {
  await page.waitForFunction(() => window.__hostAudioProbe?.workletCaptureDone === true, undefined, { polling: 50, timeout: 30_000 });
  const result = await page.evaluate(async () => {
    const capture = window.__hostAudioProbe;
    if (capture === undefined) throw new Error("the player audio graph was not instrumented");
    type Snapshot = {
      readonly blocks: readonly { readonly firstSample: number; readonly contextFrame: number; readonly frames: number }[];
      readonly left: Float32Array;
      readonly right: Float32Array;
      readonly overflow: boolean;
      readonly complete: boolean;
      readonly done: boolean;
      readonly startedFrame: number;
      readonly playFrame: number | null;
      readonly processCalls: number;
      readonly outputChannelCount: number;
      readonly outputFrameCount: number;
      readonly playControls: readonly { readonly voice: number; readonly positionTicks: number; readonly currentFrame: number }[];
    };
    const recorded = capture as unknown as HostAudioProbe & {
      workletPort: MessagePort | null;
      workletCaptureRequestId: number;
      workletSnapshot?: unknown;
    };
    const requestId = recorded.workletCaptureRequestId;
    let snapshot = recorded.workletSnapshot as Snapshot | undefined;
    if (snapshot === undefined) {
      const port = recorded.workletPort;
      if (port === null || requestId === 0) throw new Error("the test-only worklet tap did not start");
      let resolveSnapshot!: (value: Snapshot | PromiseLike<Snapshot>) => void;
      let rejectSnapshot!: (reason?: unknown) => void;
      const promise = new Promise<Snapshot>((resolve, reject) => {
        resolveSnapshot = resolve;
        rejectSnapshot = reject;
      });
      const timer = window.setTimeout(() => rejectSnapshot(new Error("AudioWorklet tap snapshot timed out")), 3000);
      const receive = (event: MessageEvent<{
        readonly kind?: string;
        readonly requestId?: number;
        readonly blocks?: Snapshot["blocks"];
        readonly left?: Float32Array;
        readonly right?: Float32Array;
        readonly overflow?: boolean;
        readonly complete?: boolean;
        readonly done?: boolean;
        readonly startedFrame?: number;
        readonly playFrame?: number | null;
        readonly processCalls?: number;
        readonly outputChannelCount?: number;
        readonly outputFrameCount?: number;
        readonly playControls?: Snapshot["playControls"];
      }>) => {
        const message = event.data;
        if (message.kind !== "__tkrTestTap.snapshot" || message.requestId !== requestId) return;
        window.clearTimeout(timer);
        port.removeEventListener("message", receive);
        if (message.blocks === undefined || message.left === undefined || message.right === undefined
          || message.overflow === undefined || message.complete === undefined || message.done === undefined
          || message.startedFrame === undefined || message.playFrame === undefined || message.processCalls === undefined
          || message.outputChannelCount === undefined || message.outputFrameCount === undefined || message.playControls === undefined) {
          rejectSnapshot(new Error("AudioWorklet returned an incomplete test tap snapshot"));
          return;
        }
        resolveSnapshot({
          blocks: message.blocks,
          left: message.left,
          right: message.right,
          overflow: message.overflow,
          complete: message.complete,
          done: message.done,
          startedFrame: message.startedFrame,
          playFrame: message.playFrame,
          processCalls: message.processCalls,
          outputChannelCount: message.outputChannelCount,
          outputFrameCount: message.outputFrameCount,
          playControls: message.playControls,
        });
      };
      port.addEventListener("message", receive);
      port.postMessage({ kind: "__tkrTestTap.snapshot", requestId });
      snapshot = await promise;
      recorded.workletSnapshot = snapshot;
    }
    if (snapshot === undefined) throw new Error("AudioWorklet returned no test tap snapshot");
    return {
      sampleRateHz: recorded.sampleRateHz,
      contextState: recorded.contextState,
      contextBaseLatencySeconds: recorded.contextBaseLatencySeconds,
      contextOutputLatencySeconds: recorded.contextOutputLatencySeconds,
      prepared: [...recorded.prepared],
      plays: [...recorded.plays],
      audioCues: [...recorded.audioCues],
      observerMutatedPlayAsset: recorded.observerMutatedPlayAsset,
      hostPlayTimeSeconds: recorded.hostPlayTimeSeconds,
      outputBlocks: snapshot.blocks.map((block) => ({
        firstSample: block.firstSample,
        frames: block.frames,
        inputTimeSeconds: block.contextFrame / recorded.sampleRateHz,
      })),
      workletQuantumFrames: recorded.workletQuantumFrames,
      workletCommands: [...recorded.workletCommands],
      outputSamples: Array.from(snapshot.left),
      outputSamplesRight: Array.from(snapshot.right),
      workletAssetPath: recorded.workletAssetPath,
      workletAssetSha256: recorded.workletAssetSha256,
      workletTapAssetPath: recorded.workletTapAssetPath,
      workletTapAssetSha256: recorded.workletTapAssetSha256,
      workletCaptureOverflow: snapshot.overflow,
      workletCaptureComplete: snapshot.complete,
      workletCaptureDone: snapshot.done,
      workletCaptureStartSentAtSeconds: recorded.workletCaptureStartSentAtSeconds,
      workletCaptureStartedFrame: snapshot.startedFrame,
      workletCaptureProcessCalls: snapshot.processCalls,
      workletOutputChannelCount: snapshot.outputChannelCount,
      workletPlayControls: snapshot.playControls,
      workletOutputFrameCount: snapshot.outputFrameCount,
      workletOutputConnected: recorded.workletOutputConnected,
    };
  });
  return result;
}
