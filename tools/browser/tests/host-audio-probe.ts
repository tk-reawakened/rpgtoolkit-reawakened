import type { AudioCue, HostDisplayGeometry, HostFeatures, OnRequestEngine } from "@tk-reawakened/core";
import type { Page } from "@playwright/test";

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
  readonly hostPlayTimeSeconds: number | null;
  readonly outputBlocks: readonly { readonly firstSample: number; readonly inputTimeSeconds: number }[];
  readonly outputSamples: readonly number[];
  readonly outputSamplesRight: readonly number[];
};

declare global {
  interface Window {
    __hostAudioProbe?: HostAudioProbe;
  }
}

type SessionProbe = {
  readonly engine: Pick<OnRequestEngine, "advance">;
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
  };
  cuesSettled(): Promise<void>;
};
type WindowWithSession = Window & { __session?: SessionProbe };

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
    const capture = window.__hostAudioProbe as (HostAudioProbe & { audioCues: AudioCue[] }) | undefined;
    if (capture !== undefined) {
      const originalAdvance = session.engine.advance.bind(session.engine);
      session.engine.advance = ((...args: Parameters<OnRequestEngine["advance"]>) => {
        const report = originalAdvance(...args);
        capture.audioCues.push(...report.audioCues);
        return report;
      }) as OnRequestEngine["advance"];
    }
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

/** Observe the real host-prepared PCM crossing into the shipped worklet and the PCM heard at the graph output. */
export async function installHostAudioProbe(page: Page): Promise<void> {
  await page.addInitScript(() => {
    const capture = {
      sampleRateHz: 0,
      contextState: null as AudioContextState | null,
      prepared: [] as HostAudioProbe["prepared"][number][],
      plays: [] as HostAudioProbe["plays"][number][],
      audioCues: [] as AudioCue[],
      outputSamples: new Float32Array(144_000),
      outputSamplesRight: new Float32Array(144_000),
      outputCursor: 0,
      hostPlayTimeSeconds: null as number | null,
      outputBlocks: [] as { firstSample: number; inputTimeSeconds: number }[],
    };
    window.__hostAudioProbe = capture as unknown as HostAudioProbe;
    let graphContext: AudioContext | null = null;

    type PortPost = (this: MessagePort, message: unknown, transfer?: unknown) => void;
    const portPrototype = MessagePort.prototype as unknown as { postMessage: PortPost };
    const originalPost = portPrototype.postMessage;
    portPrototype.postMessage = function (message, transfer): void {
      if (message !== null && typeof message === "object") {
        const record = message as {
          kind?: string;
          message?: { kind?: string; asset?: string; voice?: number; loop?: boolean; positionTicks?: number };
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
            capture.outputCursor = 0;
            capture.outputBlocks.length = 0;
            capture.hostPlayTimeSeconds = graphContext?.currentTime ?? null;
          }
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
        graphContext = context;
        capture.contextState = context.state;
        context.addEventListener("statechange", () => { capture.contextState = context.state; });
        capture.sampleRateHz = context.sampleRate;
        if (capture.hostPlayTimeSeconds === null
          && capture.prepared.some(({ asset, voice }) => asset.startsWith("media/host-") && capture.plays.some((play) => play.voice === voice))) {
          capture.hostPlayTimeSeconds = context.currentTime;
        }
        const recorder = context.createScriptProcessor(256, 2, 2);
        recorder.onaudioprocess = (event) => {
          const left = event.inputBuffer.getChannelData(0);
          const right = event.inputBuffer.numberOfChannels > 1 ? event.inputBuffer.getChannelData(1) : left;
          if (capture.outputCursor < capture.outputSamples.length) {
            capture.outputBlocks.push({
              firstSample: capture.outputCursor,
              inputTimeSeconds: event.playbackTime - left.length / context.sampleRate,
            });
          }
          event.outputBuffer.getChannelData(0).set(left);
          event.outputBuffer.getChannelData(1).set(right);
          const copiedFrames = Math.min(left.length, capture.outputSamples.length - capture.outputCursor);
          capture.outputSamples.set(left.subarray(0, copiedFrames), capture.outputCursor);
          capture.outputSamplesRight.set(right.subarray(0, copiedFrames), capture.outputCursor);
          capture.outputCursor += copiedFrames;
        };
        const returned = originalConnect.call(this, recorder);
        originalConnect.call(recorder, destination);
        return returned;
      }
      return originalConnect.call(this, destination, output, input);
    };

    // Hold the simulation loop so the test can feed the same tick-stamped inputs as the headless harness.
    window.requestAnimationFrame = () => 0;
  });
}

export async function readHostAudioProbe(page: Page): Promise<HostAudioProbe> {
  return page.evaluate(() => {
    const capture = window.__hostAudioProbe;
    if (capture === undefined) throw new Error("the player audio graph was not instrumented");
    const recorded = capture as unknown as HostAudioProbe & { outputSamples: Float32Array; outputSamplesRight: Float32Array; outputCursor: number };
    return {
      sampleRateHz: recorded.sampleRateHz,
      contextState: recorded.contextState,
      prepared: [...recorded.prepared],
      plays: [...recorded.plays],
      audioCues: [...recorded.audioCues],
      hostPlayTimeSeconds: recorded.hostPlayTimeSeconds,
      outputBlocks: [...recorded.outputBlocks],
      outputSamples: Array.from(recorded.outputSamples.subarray(0, recorded.outputCursor)),
      outputSamplesRight: Array.from(recorded.outputSamplesRight.subarray(0, recorded.outputCursor)),
    };
  });
}
