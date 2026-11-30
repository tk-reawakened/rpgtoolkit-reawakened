/**
 * AudioWorklet processor for the runner's PCM sink (issue #1044).
 *
 * The processor renders one `PcmSink` directly on the audio thread. The main thread resolves assets and banks
 * synchronously, then forwards protocol messages here; the worklet never does a synchronous read. The bundle is a
 * single-file IIFE loaded from `/apps/browser/audio-worklet.js` (browser), `/apps/mobile/audio-worklet.js` (mobile), or
 * `app://player/apps/desktop/audio-worklet.js` (desktop).
 *
 * `docs/spec/engine/runners.md#audio` and `docs/spec/engine/audio-media.md#runner-audio-protocol` own the contract.
 */

import { soundBankHasCompressedSamples, soundFontDecoderReady, type AudioMessage, type PreparedPcm } from "@tk-reawakened/synth";
import { PcmSink, type WorkletSetBankMessage } from "./audio-sink.ts";

// The AudioWorklet global scope is not part of TypeScript's DOM lib. Declare the three globals this processor uses.
declare abstract class AudioWorkletProcessor {
  readonly port: MessagePort;
  constructor();
}
declare function registerProcessor(name: string, processorCtor: new () => AudioWorkletProcessor): void;
declare const sampleRate: number;
declare const currentFrame: number;

/** Message from the main thread carrying one protocol record. */
interface WorkletControlMessage {
  readonly kind: "message";
  readonly message: AudioMessage | WorkletSetBankMessage;
}

/** A host-decoded PCM voice; it bypasses the worklet's synchronous codec registry. */
interface PreparedLoadMessage {
  readonly kind: "prepared";
  readonly message: Extract<AudioMessage, { kind: "load" }>;
  readonly prepared: PreparedPcm;
  readonly lengthTicks: number | null;
}

/** Test-only bounded capture for the exact rendered AudioWorklet quanta. */
interface CaptureStartMessage {
  readonly kind: "capture.start";
  readonly requestId: number;
  readonly maxFrames: number;
}

interface CaptureSnapshotMessage {
  readonly kind: "capture.snapshot";
  readonly requestId: number;
}

/** Message asking the processor to report its render quantum size and sample rate. */
interface LatencyRequestMessage {
  readonly kind: "latency";
  readonly requestId?: number;
}

type ProcessorMessage = WorkletControlMessage | LatencyRequestMessage | PreparedLoadMessage | CaptureStartMessage | CaptureSnapshotMessage;

type WorkletCapture = {
  readonly requestId: number;
  readonly startedFrame: number;
  readonly left: Float32Array;
  readonly right: Float32Array;
  readonly blocks: { readonly firstSample: number; readonly contextFrame: number; readonly frames: number }[];
  readonly playControls: { readonly voice: number; readonly positionTicks: number; readonly currentFrame: number }[];
  cursor: number;
  processCalls: number;
  outputChannelCount: number;
  outputFrameCount: number;
  overflow: boolean;
};

class TkrPcmProcessor extends AudioWorkletProcessor {
  private readonly sink: PcmSink;
  private readonly pending: (AudioMessage | WorkletSetBankMessage)[] = [];
  private pendingBank: WorkletSetBankMessage | null = null;
  private readonly pendingVoices = new Set<number>();
  private decoderState: "pending" | "ready" | "failed" = "pending";
  private decoderError = "";
  private failureReported = false;
  private workletCapture: WorkletCapture | null = null;

  constructor() {
    super();
    this.sink = new PcmSink({
      readAsset: () => null,
      readBank: () => null,
      outputRateHz: sampleRate,
      onEvent: (event) => {
        if (event.kind === "ready" || event.kind === "ended" || event.kind === "error") this.port.postMessage(event);
      },
    });
    void soundFontDecoderReady.then(() => {
      this.decoderState = "ready";
      if (this.pendingBank !== null) this.handle(this.pendingBank);
      this.pendingBank = null;
      this.flushPending();
    }, (error: unknown) => {
      this.decoderState = "failed";
      this.decoderError = String(error);
      if (this.pendingBank !== null) this.handleWithoutDecoder(this.pendingBank);
      this.pendingBank = null;
      this.flushPending();
    });
    this.port.onmessage = (event: MessageEvent<ProcessorMessage>) => {
      const data = event.data;
      if (data.kind === "message" && data.message.kind === "play" && this.workletCapture !== null) {
        this.workletCapture.playControls.push({
          voice: data.message.voice,
          positionTicks: data.message.positionTicks,
          currentFrame,
        });
      }
      if (data.kind === "prepared") this.sink.loadPrepared(data.message, data.prepared, data.lengthTicks);
      else if (data.kind === "message") {
        if (this.decoderState === "ready") this.handle(data.message);
        else if (this.decoderState === "failed") this.handleWithoutDecoder(data.message);
        else this.handleWhilePending(data.message);
      } else if (data.kind === "latency") {
        const global = globalThis as unknown as { renderQuantumSize?: number };
        this.port.postMessage({
          kind: "latency",
          requestId: data.requestId,
          currentFrame,
          sampleRate,
          renderQuantumSize: global.renderQuantumSize ?? 128,
        });
      } else if (data.kind === "capture.start") {
        if (!Number.isSafeInteger(data.requestId) || !Number.isFinite(data.maxFrames)) return;
        const maxFrames = Math.floor(Math.max(1, Math.min(144_000, data.maxFrames)));
        this.workletCapture = {
          requestId: data.requestId,
          startedFrame: currentFrame,
          left: new Float32Array(maxFrames),
          right: new Float32Array(maxFrames),
          blocks: [],
          playControls: [],
          cursor: 0,
          processCalls: 0,
          outputChannelCount: 0,
          outputFrameCount: 0,
          overflow: false,
        };
        this.port.postMessage({ kind: "capture.started", requestId: data.requestId, currentFrame, sampleRate });
      } else if (data.kind === "capture.snapshot") {
        const capture = this.workletCapture;
        if (capture === null || capture.requestId !== data.requestId) return;
        const left = capture.left.slice(0, capture.cursor);
        const right = capture.right.slice(0, capture.cursor);
        this.port.postMessage({
          kind: "capture.snapshot",
          requestId: capture.requestId,
          startedFrame: capture.startedFrame,
          processCalls: capture.processCalls,
          outputChannelCount: capture.outputChannelCount,
          outputFrameCount: capture.outputFrameCount,
          blocks: capture.blocks,
          playControls: capture.playControls,
          left,
          right,
          overflow: capture.overflow,
        }, [left.buffer, right.buffer]);
      }
    };
  }

  private flushPending(): void {
    for (const message of this.pending) this.handle(message);
    this.pending.length = 0;
    this.pendingVoices.clear();
  }

  private handleWhilePending(message: AudioMessage | WorkletSetBankMessage): void {
    if (message.kind === "setBank" && "bankBytes" in message) {
      if (this.isCompressedBank(message)) {
        this.pendingBank = message;
      } else {
        this.pendingBank = null;
        this.handle(message);
        this.flushPending();
      }
      return;
    }
    if (message.kind === "load" && this.pendingBank !== null
      && message.data[0] === 0x4d && message.data[1] === 0x54
      && message.data[2] === 0x68 && message.data[3] === 0x64) {
      this.pendingVoices.add(message.voice);
      this.pending.push(message);
      return;
    }
    if ("voice" in message && message.voice !== null && this.pendingVoices.has(message.voice)) {
      if (message.kind === "stop") {
        const voice = message.voice;
        this.pendingVoices.delete(voice);
        for (let i = this.pending.length - 1; i >= 0; i--) {
          const queued = this.pending[i]!;
          if ("voice" in queued && queued.voice === voice) this.pending.splice(i, 1);
        }
      } else this.pending.push(message);
      return;
    }
    this.handle(message);
  }

  private isCompressedBank(message: AudioMessage | WorkletSetBankMessage): boolean {
    return message.kind === "setBank" && "bankBytes" in message
      && message.bankBytes !== null && soundBankHasCompressedSamples(message.bankBytes);
  }

  private handleWithoutDecoder(message: AudioMessage | WorkletSetBankMessage): void {
    if (this.isCompressedBank(message)) {
      if (!this.failureReported) {
        this.failureReported = true;
        this.port.postMessage({ kind: "decoder.error", detail: this.decoderError });
      }
      return;
    }
    this.handle(message);
  }

  private handle(message: AudioMessage | WorkletSetBankMessage): void {
    if (message.kind === "setBank" && "bankBytes" in message) {
      this.sink.setBankBytes(message.bank, message.bankBytes, message.bankSha);
      this.port.postMessage({ kind: "bank.accepted", bank: message.bank });
    } else {
      this.sink.handle(message as AudioMessage);
    }
  }

  process(_inputs: Float32Array[][], outputs: Float32Array[][]): boolean {
    const capture = this.workletCapture;
    const output = outputs[0];
    if (capture !== null) {
      capture.processCalls += 1;
      capture.outputChannelCount = output?.length ?? 0;
      capture.outputFrameCount = output?.[0]?.length ?? 0;
    }
    if (output === undefined || output.length < 2) return true;
    const left = output[0]!;
    const right = output[1]!;
    this.sink.render(left, right, left.length);
    if (capture !== null) {
      const frames = Math.min(left.length, capture.left.length - capture.cursor);
      if (frames > 0) {
        capture.blocks.push({ firstSample: capture.cursor, contextFrame: currentFrame, frames });
        capture.left.set(left.subarray(0, frames), capture.cursor);
        capture.right.set(right.subarray(0, frames), capture.cursor);
        capture.cursor += frames;
      }
      if (frames < left.length) capture.overflow = true;
    }
    return true;
  }
}

registerProcessor("tkr-pcm-processor", TkrPcmProcessor);
