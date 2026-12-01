import { installWasmProvenance } from "@tk-reawakened/runner-web/testing";

// Serialized before the production bundle in the proof-only APK. Do not capture outer bindings.
export function observeWorkletAudio() {
  const events = [];
  const audioQuanta = [];
  const audioCaptureWindows = new Map();
  const audioQuantumCapacity = 4096;
  let nextAudioQuantum = 0;
  let audioQuantumOverwrites = 0;
  let processorCount = 0;
  let overflow = false;
  const nativeRegister = globalThis.registerProcessor;
  const bytes = (input) => input instanceof Uint8Array && input.byteLength <= 65_536 ? input.slice() : null;
  globalThis.registerProcessor = (name, Processor) => {
    if (name !== "tkr-pcm-processor" && name !== "tkr-wasm-source-probe") {
      return nativeRegister.call(globalThis, name, Processor);
    }
    return nativeRegister.call(globalThis, name, class extends Processor {
      constructor() {
        super();
        const receive = this.port.onmessage;
        const send = this.port.postMessage.bind(this.port);
        if (name === "tkr-wasm-source-probe") {
          this.port.onmessage = (event) => {
            if (event.data === "audio-events") {
              const orderedQuanta = audioQuanta.length < audioQuantumCapacity ? audioQuanta.slice()
                : [...audioQuanta.slice(nextAudioQuantum), ...audioQuanta.slice(0, nextAudioQuantum)];
              send({
                kind: "audio-events",
                events,
                overflow,
                audioQuanta: orderedQuanta,
                audioQuantumOverwrites,
                audioCaptureWindows: Object.fromEntries([...audioCaptureWindows].map(([generation, capture]) => [
                  String(generation), { audioQuanta: capture.audioQuanta, overwriteCount: capture.overwriteCount },
                ])),
              });
            } else receive.call(this.port, event);
          };
          return;
        }
        const processorId = ++processorCount;
        let nodeIdentity = null;
        const gateDiagnostics = { controlReceiveCount: 0, processCallCount: 0, barrierRenderCount: 0, acknowledgementSendCount: 0 };
        this.__tkrProofGateDiagnostics = gateDiagnostics;
        this.__tkrProofPhaseBarrier = null;
        const requests = new WeakMap();
        let clearRequest = null;
        let applied = null;
        const activeBankOrder = () => applied !== null && this.sink.currentBank === applied.bank
          && this.sink.currentBankBytes === applied.bytes ? applied.order : null;
        const record = (fields) => {
          if (events.length >= 512) {
            overflow = true;
            return null;
          }
          const seq = events.length + 1;
          events.push({ ...fields, nodeIdentity, processorId, seq });
          return seq;
        };
        this.port.onmessage = (event) => {
          if (event.data?.kind === "tkr.proof.node-identity" && typeof event.data.nodeIdentity === "string") {
            nodeIdentity = event.data.nodeIdentity;
            this.__tkrProofNodeIdentity = nodeIdentity;
            send({ kind: "tkr.proof.node-identity-ack", nodeIdentity });
            return;
          }
          if (event.data?.kind === "tkr.proof.capture-evidence") {
            send({
              kind: "tkr.proof.capture-evidence",
              nodeIdentity,
              audioCaptureWindows: Object.fromEntries([...audioCaptureWindows].map(([generation, capture]) => [
                String(generation), { audioQuanta: capture.audioQuanta, overwriteCount: capture.overwriteCount },
              ])),
            });
            return;
          }
          if (event.data?.kind === "tkr.proof.capture-window" && Number.isInteger(event.data.generation)
            && event.data.generation > 0 && typeof event.data.active === "boolean") {
            if (event.data.active && !audioCaptureWindows.has(event.data.generation)) {
              audioCaptureWindows.set(event.data.generation, { audioQuanta: [], overwriteCount: 0 });
            }
            this.__tkrProofCaptureGeneration = event.data.active ? event.data.generation : null;
            send({ kind: "tkr.proof.capture-window-ack", generation: event.data.generation, active: event.data.active, nodeIdentity,
              currentFrame: globalThis.currentFrame, sampleRate: globalThis.sampleRate });
            return;
          }
          if (event.data?.kind === "tkr.proof.gate-phase" && Number.isInteger(event.data.targetFrame)
            && Number.isInteger(event.data.drainFrames) && event.data.drainFrames > 0
            && typeof event.data.phaseId === "string" && (event.data.gain === 0 || event.data.gain === 1)) {
            if (this.__tkrProofPhaseBarrier != null) {
              this.port.postMessage({ kind: "tkr.proof.gate-phase-error", phaseId: event.data.phaseId, nodeIdentity,
                reason: "previous gate phase is still pending" });
              return;
            }
            gateDiagnostics.controlReceiveCount += 1;
            send({ kind: "tkr.proof.gate-phase-received", phaseId: event.data.phaseId, nodeIdentity,
              currentFrame: globalThis.currentFrame, sampleRate: globalThis.sampleRate,
              controlReceiveCount: 1, lifetimeControlReceiveCount: gateDiagnostics.controlReceiveCount,
              processCallCount: gateDiagnostics.processCallCount });
            this.__tkrProofPhaseBarrier = { phaseId: event.data.phaseId, targetFrame: event.data.targetFrame,
              drainFrames: event.data.drainFrames, gain: event.data.gain, renderedQuanta: 0, acknowledgementSendCount: 0,
              firstRenderedFrame: null, lastRenderedFrame: null };
            return;
          }
          let playRequest = null;
          if (event.data?.kind === "message") {
            const message = event.data.message;
            if (message.kind === "setBank") {
              const order = record({ direction: "out", kind: "setBank", bankId: message.bank?.id ?? null,
                bankSha: message.bankSha ?? null, bankBytes: bytes(message.bankBytes) });
              if (message.bank === null) clearRequest = order;
              else requests.set(message.bank, { order, bytes: message.bankBytes });
            } else if (message.kind === "load") {
              record({ direction: "out", kind: "load", asset: message.asset, voice: message.voice,
                track: message.track, midiBytes: bytes(message.data) });
            } else if (["play", "stop", "pause", "resume", "setLoop"].includes(message.kind)) {
              const order = record({ direction: "out", kind: message.kind, voice: message.voice, track: message.track,
                cue: message.cue ?? null, loop: message.loop ?? null, activeBankOrder: activeBankOrder() });
              if (message.kind === "play") playRequest = { order, voice: message.voice ?? null };
            }
          } else if (event.data?.kind === "prepared") {
            const message = event.data.message;
            record({ direction: "out", kind: "prepared", voice: message?.voice ?? null,
              asset: message?.asset ?? null, track: message?.track ?? null, midiBytes: bytes(message?.data) });
          }
          const handled = receive.call(this.port, event);
          if (playRequest !== null && playRequest.order !== null) {
            record({ direction: "in", kind: "play.acknowledged", requestOrder: playRequest.order,
              voice: playRequest.voice, activeBankOrder: activeBankOrder() });
            send({ kind: "tkr.proof.play-ack", requestOrder: playRequest.order, voice: playRequest.voice, nodeIdentity });
          }
          return handled;
        };
        this.port.postMessage = (message, ...transfer) => {
          if (message.kind === "bank.accepted") {
            // Production can emit an acknowledgement even if validation kept the previous bank. The
            // proof APK additionally observes the sink's actual ref and byte object before structured cloning.
            const pending = message.bank === null ? null : requests.get(message.bank);
            const installed = pending !== null && pending !== undefined
              && this.sink?.currentBank === message.bank && this.sink.currentBankBytes === pending.bytes;
            applied = installed ? { ...pending, bank: message.bank } : null;
            record({ direction: "in", kind: message.kind, requestOrder: pending?.order ?? clearRequest,
              bankId: message.bank?.id ?? null, applied: installed });
          } else if (["ready", "ended", "error", "decoder.error"].includes(message.kind)) {
            record({ direction: "in", kind: message.kind, voice: message.voice ?? null, activeBankOrder: activeBankOrder() });
          }
          return send(message, ...transfer);
        };
      }
      process(inputs, outputs, parameters) {
        if (name !== "tkr-pcm-processor" || typeof this.__tkrProofNodeIdentity !== "string") {
          return super.process(inputs, outputs, parameters);
        }
        const gateDiagnostics = this.__tkrProofGateDiagnostics;
        const currentFrame = globalThis.currentFrame;
        const sampleRate = globalThis.sampleRate;
        const result = super.process(inputs, outputs, parameters);
        gateDiagnostics.processCallCount += 1;
        const channels = outputs?.[0] ?? [];
        let peak = 0;
        let frames = 0;
        for (const channel of channels) {
          frames = Math.max(frames, channel.length);
          for (const sample of channel) {
            const magnitude = sample < 0 ? -sample : sample;
            if (magnitude > peak) peak = magnitude;
          }
        }
        const endFrame = currentFrame + frames;
        const quantum = { seq: (this.__tkrProofQuantumSequence = (this.__tkrProofQuantumSequence ?? 0) + 1),
          currentFrame, sampleRate, nodeIdentity: this.__tkrProofNodeIdentity,
          captureGeneration: this.__tkrProofCaptureGeneration ?? null, peak, frames, channels: channels.length };
        if (audioQuanta.length < audioQuantumCapacity) audioQuanta.push(quantum);
        else {
          audioQuanta[nextAudioQuantum] = quantum;
          nextAudioQuantum = (nextAudioQuantum + 1) % audioQuantumCapacity;
          audioQuantumOverwrites += 1;
        }
        const capture = quantum.captureGeneration === null ? undefined : audioCaptureWindows.get(quantum.captureGeneration);
        if (capture !== undefined) {
          if (capture.audioQuanta.length < audioQuantumCapacity) capture.audioQuanta.push(quantum);
          else capture.overwriteCount += 1;
        }
        const barrier = this.__tkrProofPhaseBarrier;
        if (barrier !== null) {
          barrier.renderedQuanta += 1;
          barrier.firstRenderedFrame ??= currentFrame;
          barrier.lastRenderedFrame = endFrame;
          gateDiagnostics.barrierRenderCount += 1;
          if (barrier.renderedQuanta === 1) {
            this.port.postMessage({ kind: "tkr.proof.gate-phase-progress", phaseId: barrier.phaseId, nodeIdentity: this.__tkrProofNodeIdentity,
              firstRenderedFrame: barrier.firstRenderedFrame, lastRenderedFrame: barrier.lastRenderedFrame,
              renderedQuanta: barrier.renderedQuanta, processCallCount: gateDiagnostics.processCallCount });
          }
          if (endFrame >= barrier.targetFrame + barrier.drainFrames) {
            this.__tkrProofPhaseBarrier = null;
            barrier.acknowledgementSendCount += 1;
            gateDiagnostics.acknowledgementSendCount += 1;
            this.port.postMessage({ kind: "tkr.proof.gate-phase-ack-sent", phaseId: barrier.phaseId, nodeIdentity: this.__tkrProofNodeIdentity,
              observedFrame: endFrame, renderedQuanta: barrier.renderedQuanta,
              barrierRenderCount: gateDiagnostics.barrierRenderCount,
              acknowledgementSendCount: barrier.acknowledgementSendCount,
              lifetimeAcknowledgementSendCount: gateDiagnostics.acknowledgementSendCount });
            this.port.postMessage({ kind: "tkr.proof.gate-phase-ack", phaseId: barrier.phaseId, gain: barrier.gain, nodeIdentity: this.__tkrProofNodeIdentity,
              targetFrame: barrier.targetFrame, drainFrames: barrier.drainFrames, observedFrame: endFrame, sampleRate });
          }
        }
        return result;
      }
    });
  };
}

export function mobileWorkletProofPrefix() {
  return Buffer.from(`(${observeWorkletAudio.toString()})();\n(${installWasmProvenance.toString()})("worklet");\n`);
}
