import { installWasmProvenance } from "@tk-reawakened/runner-web/testing";

// Runs in a temporary app-origin proof copy; the shipped worklet bytes remain untouched.
export function observeDesktopWorklet() {
  const nativeRegister = globalThis.registerProcessor;
  const bytesOf = (input) => input instanceof Uint8Array ? input
    : input instanceof ArrayBuffer ? new Uint8Array(input)
      : ArrayBuffer.isView(input) ? new Uint8Array(input.buffer, input.byteOffset, input.byteLength) : null;
  globalThis.registerProcessor = (name, Processor) => {
    if (name === "tkr-wasm-source-probe") {
      return nativeRegister.call(globalThis, name, class extends Processor {
        constructor() {
          super();
          const send = this.port.postMessage.bind(this.port);
          this.port.postMessage = (message, ...transfer) => {
            if (!Array.isArray(message)) return send(message, ...transfer);
            const records = message.map((use) => {
              const bytes = bytesOf(use.bytes);
              const copy = bytes?.slice() ?? null;
              return { operation: use.operation, source: use.source, realm: use.realm, negativeControl: use.negativeControl,
                byteLength: copy?.byteLength ?? null, unknownBytes: copy === null || use.unknownBytes === true, bytes: copy };
            });
            return send(records, [...transfer, ...records.map((use) => use.bytes?.buffer).filter((buffer) => buffer !== undefined)]);
          };
        }
      });
    }
    if (name !== "tkr-pcm-processor") return nativeRegister.call(globalThis, name, Processor);
    return nativeRegister.call(globalThis, name, class extends Processor {
      constructor() {
        super();
        const receive = this.port.onmessage;
        const send = this.port.postMessage.bind(this.port);
        const requests = new WeakMap();
        const loads = new Map();
        const activeVoices = new Set();
        const voiceStartFrames = new Map();
        const voiceStartPositionFrames = new Map();
        let sequence = 0;
        let capture = null;
        const recordBytes = (kind, fields, input) => {
          const bytes = bytesOf(input);
          const copy = bytes?.slice() ?? null;
          send({ kind, ...fields, order: ++sequence, byteLength: copy?.byteLength ?? null, unknownBytes: copy === null, bytes: copy },
            copy === null ? [] : [copy.buffer]);
          return copy;
        };
        this.port.onmessage = (event) => {
          const message = event.data?.message;
          if (event.data?.kind === "tkr.desktop.proof.capture-window") {
            const { phase, frames, loopFrames, voice } = event.data;
            if (capture !== null || !["active", "muted", "recovered"].includes(phase)
              || !Number.isSafeInteger(voice) || !Number.isSafeInteger(frames) || frames !== loopFrames
              || loopFrames < globalThis.sampleRate / 2 || loopFrames > globalThis.sampleRate * 5) {
              send({ kind: "tkr.desktop.proof.capture-error", phase, reason: "invalid-or-overlapping-loop-window" });
            } else {
              capture = { phase, voice, targetFrames: frames, loopFrames, capturedFrames: 0, startFrame: null,
                targetStartFrame: null, phaseOriginFrame: null, phaseOffsetFrames: null, lastOutputFrame: null,
                contiguous: true, noCompetingVoice: true, samples: new Float32Array(frames) };
            }
            return;
          }
          if (message?.kind === "setBank") {
            const request = { order: ++sequence, bank: message.bank, bankSha: message.bankSha, bytes: message.bankBytes };
            if (message.bank !== null) requests.set(message.bank, request);
            recordBytes("tkr.desktop.proof.bank", { bank: message.bank, bankSha: message.bankSha, requestOrder: request.order },
              message.bankBytes);
          } else if (message?.kind === "load") {
            const load = { order: ++sequence, asset: message.asset, track: message.track, voice: message.voice };
            const activeBank = this.sink?.currentBank ?? null;
            const bankRequest = activeBank === null ? undefined : requests.get(activeBank);
            load.bankAtLoad = activeBank;
            load.bankRequestOrderAtLoad = bankRequest?.order ?? null;
            load.bankShaAtLoad = bankRequest?.bankSha ?? null;
            load.bankBytesMatchRequestAtLoad = bankRequest !== undefined
              && this.sink.currentBankBytes === bankRequest.bytes;
            loads.set(message.voice, load);
            recordBytes("tkr.desktop.proof.midi", {
              asset: message.asset, track: message.track, voice: message.voice, requestOrder: load.order,
              bankAtLoad: load.bankAtLoad, bankRequestOrderAtLoad: load.bankRequestOrderAtLoad,
              bankShaAtLoad: load.bankShaAtLoad, bankBytesMatchRequestAtLoad: load.bankBytesMatchRequestAtLoad,
            }, message.data);
          } else if (["play", "resume", "stop", "pause"].includes(message?.kind)) {
            const load = loads.get(message.voice);
            if (message.kind === "play" || message.kind === "resume") {
              activeVoices.add(message.voice);
              voiceStartFrames.delete(message.voice);
              const positionTicks = message.kind === "play" ? message.positionTicks : null;
              voiceStartPositionFrames.set(message.voice, Number.isFinite(positionTicks) && positionTicks >= 0
                ? Math.floor(positionTicks * globalThis.sampleRate / 60) : null);
            } else {
              activeVoices.delete(message.voice);
              voiceStartFrames.delete(message.voice);
              voiceStartPositionFrames.delete(message.voice);
            }
            send({ kind: "tkr.desktop.proof.play-event", order: ++sequence, action: message.kind, voice: message.voice,
              track: message.track ?? load?.track ?? null, asset: load?.asset ?? null, cue: message.cue ?? null,
              positionTicks: message.positionTicks ?? null, volume: message.volume ?? null, loop: message.loop ?? null });
          }
          receive.call(this.port, event);
          if (message?.kind === "setVolume" && message.scope === "voice") {
            send({ kind: "tkr.desktop.proof.volume-applied", voice: message.voice, volume: message.volume, order: ++sequence });
          }
        };
        this.port.postMessage = (message, ...transfer) => {
          if (message?.kind === "bank.accepted") {
            const request = message.bank === null ? null : requests.get(message.bank);
            const bankBytes = bytesOf(request?.bytes);
            const installed = request !== null && request !== undefined && bankBytes !== null && bankBytes.byteLength > 0
              && this.sink?.currentBank === message.bank && this.sink.currentBankBytes === request.bytes;
            send({ kind: "tkr.desktop.proof.bank-accepted", requestOrder: request?.order ?? null,
              bank: message.bank, installed, order: ++sequence });
          } else if (message?.kind === "ready") {
            const load = loads.get(message.voice);
            send({ kind: "tkr.desktop.proof.ready", voice: message.voice, asset: load?.asset ?? null,
              track: load?.track ?? null, lengthTicks: message.lengthTicks, requestOrder: load?.order ?? null, order: ++sequence });
          } else if (message?.kind === "ended") {
            activeVoices.delete(message.voice);
          } else if (message?.kind === "error" && Number.isSafeInteger(message.voice)) {
            activeVoices.delete(message.voice);
          }
          return send(message, ...transfer);
        };
        this.__desktopProofProcess = (outputs, currentFrame) => {
          const channels = outputs?.[0] ?? [];
          const channel = channels[0];
          if (channel === undefined || channel.length === 0) return;
          for (const voice of activeVoices) {
            if (!voiceStartFrames.has(voice)) voiceStartFrames.set(voice, currentFrame);
          }
          if (capture === null) return;
          if (capture.phaseOriginFrame === null) {
            capture.phaseOriginFrame = voiceStartFrames.get(capture.voice) ?? null;
            const sourcePositionFrames = voiceStartPositionFrames.get(capture.voice);
            if (capture.phaseOriginFrame === null || !Number.isSafeInteger(sourcePositionFrames)) {
              send({ kind: "tkr.desktop.proof.capture-error", phase: capture.phase,
                reason: "selected-voice-play-position-is-unknown" });
              capture = null;
              return;
            }
            capture.phaseOffsetFrames = sourcePositionFrames % capture.loopFrames;
            const elapsedFrames = currentFrame - capture.phaseOriginFrame;
            const sourcePhaseFrames = (capture.phaseOffsetFrames + elapsedFrames) % capture.loopFrames;
            capture.targetStartFrame = currentFrame + (capture.loopFrames - sourcePhaseFrames) % capture.loopFrames;
          }
          if (capture.targetStartFrame === null || capture.targetStartFrame >= currentFrame + channel.length) return;
          const sourceOffset = Math.max(0, capture.targetStartFrame - currentFrame);
          const windowStartFrame = currentFrame + sourceOffset;
          if (capture.startFrame === null) capture.startFrame = windowStartFrame;
          if (windowStartFrame !== capture.lastOutputFrame && capture.lastOutputFrame !== null) capture.contiguous = false;
          if (!activeVoices.has(capture.voice)) capture.noCompetingVoice = false;
          for (const voice of activeVoices) if (voice !== capture.voice) capture.noCompetingVoice = false;
          const count = Math.min(channel.length - sourceOffset, capture.targetFrames - capture.capturedFrames);
          capture.samples.set(channel.subarray(sourceOffset, sourceOffset + count), capture.capturedFrames);
          capture.capturedFrames += count;
          capture.lastOutputFrame = windowStartFrame + count;
          if (capture.capturedFrames === capture.targetFrames) {
            const samples = capture.samples;
            send({ kind: "tkr.desktop.proof.audio-window", phase: capture.phase, startFrame: capture.startFrame,
              endFrame: capture.lastOutputFrame, phaseOriginFrame: capture.phaseOriginFrame,
              phaseOffsetFrames: capture.phaseOffsetFrames, loopFrames: capture.loopFrames,
              capturedFrames: capture.capturedFrames, sampleRate: globalThis.sampleRate, channelCount: channels.length,
              complete: capture.contiguous, contiguous: capture.contiguous, noCompetingVoice: capture.noCompetingVoice,
              samples }, [samples.buffer]);
            capture = null;
          }
        };
      }
      process(inputs, outputs, parameters) {
        const result = super.process(inputs, outputs, parameters);
        this.__desktopProofProcess?.(outputs, globalThis.currentFrame);
        return result;
      }
    });
  };
}

export function desktopWorkletProofPrefix() {
  return Buffer.from(`(${observeDesktopWorklet.toString()})();\n(${installWasmProvenance.toString()})("worklet");\n`);
}
