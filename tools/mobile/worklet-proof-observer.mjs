import { installWasmProvenance } from "@tk-reawakened/runner-web/testing";

// Serialized before the production bundle in the proof-only APK. Do not capture outer bindings.
export function observeWorkletAudio() {
  const events = [];
  const audioQuanta = [];
  const audioCaptureWindows = new Map();
  const hostAudioVoices = new Map();
  const hostAudioLoopCaptures = [];
  const activeHostAudioCaptures = new Map();
  const audioAssetByVoice = new Map();
  const invalidAudioSilenceCaptures = [];
  const activeInvalidAudioSilenceCaptures = new Map();
  const hostAudioSilenceCaptures = [];
  const activeHostAudioSilenceCaptures = new Map();
  const activePlaybackVoices = new Map();
  const soleActiveVoice = (identity, voice) => {
    let count = 0;
    let selected = false;
    for (const active of activePlaybackVoices.values()) {
      if (active.nodeIdentity !== identity) continue;
      count += 1;
      selected ||= active.voice === voice;
    }
    return count === 1 && selected;
  };
  const noActiveVoice = (identity) => {
    for (const active of activePlaybackVoices.values()) {
      if (active.nodeIdentity === identity) return false;
    }
    return true;
  };
  const voiceKey = (identity, voice) => `${identity ?? "unidentified"}:${voice}`;
  const invalidAudioAsset = "media/mobile-invalid-audio.ogg";
  const audioQuantumCapacity = 4096;
  let nextAudioQuantum = 0;
  let audioQuantumOverwrites = 0;
  let processorCount = 0;
  let overflow = false;
  const nativeRegister = globalThis.registerProcessor;
  const bytes = (input, maximum = 65_536) => input instanceof Uint8Array && input.byteLength <= maximum ? input.slice() : null;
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
                hostAudioLoopCaptures: hostAudioLoopCaptures.map((capture) => ({
                  nodeIdentity: capture.nodeIdentity,
                  voice: capture.voice,
                  asset: capture.asset,
                  track: capture.track,
                  loop: capture.loop,
                  lengthTicks: capture.lengthTicks,
                  sampleRate: capture.sampleRate,
                  outputRateHz: capture.outputRateHz,
                  channels: capture.samples.length,
                  periodFrames: capture.periodFrames,
                  targetFrames: capture.targetFrames,
                  capturedFrames: capture.capturedFrames,
                  startFrame: capture.startFrame,
                  firstOutputFrame: capture.firstOutputFrame,
                  stopFrame: capture.stopFrame,
                  frameSequenceValid: capture.frameSequenceValid,
                  complete: capture.complete,
                  outputPeak: capture.outputPeak,
                  repeatMaxError: capture.repeatMaxError,
                  periodStatistics: capture.periodStatistics,
                  repeatComparisons: capture.repeatComparisons,
                  soleContributor: capture.soleContributor,
                  channelLayoutValid: capture.channelLayoutValid,
                  sourceMaxError: capture.sourceMaxError,
                  sourceGain: capture.sourceGain,
                })),
                invalidAudioSilenceCaptures: invalidAudioSilenceCaptures.map((capture) => ({
                  nodeIdentity: capture.nodeIdentity,
                  voice: capture.voice,
                  asset: capture.asset,
                  track: capture.track,
                  startFrame: capture.startFrame,
                  firstOutputFrame: capture.firstOutputFrame,
                  stopFrame: capture.stopFrame,
                  capturedFrames: capture.capturedFrames,
                  sampleRate: capture.sampleRate,
                  frameSequenceValid: capture.frameSequenceValid,
                  outputPeak: capture.outputPeak,
                  complete: capture.stopFrame !== null && capture.capturedFrames === capture.stopFrame - capture.startFrame,
                  isolated: capture.isolated,
                })),
                hostAudioSilenceCaptures: hostAudioSilenceCaptures.map((capture) => ({
                  nodeIdentity: capture.nodeIdentity,
                  voice: capture.voice,
                  asset: capture.asset,
                  track: capture.track,
                  startFrame: capture.startFrame,
                  firstOutputFrame: capture.firstOutputFrame,
                  stopFrame: capture.stopFrame,
                  capturedFrames: capture.capturedFrames,
                  sampleRate: capture.sampleRate,
                  frameSequenceValid: capture.frameSequenceValid,
                  outputPeak: capture.outputPeak,
                  complete: capture.stopFrame !== null && capture.capturedFrames === capture.stopFrame - capture.startFrame,
                  isolated: capture.isolated,
                })),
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
          if (event.data?.kind === "tkr.proof.host-load") {
            const asset = String(event.data.asset ?? "").replaceAll("\\", "/").toLowerCase();
            const voice = event.data.voice;
            if (asset.startsWith("media/host-") && Number.isInteger(voice) && nodeIdentity !== null) {
              const key = voiceKey(nodeIdentity, voice);
              audioAssetByVoice.set(key, asset);
              record({ direction: "out", kind: "load", asset: event.data.asset, format: event.data.format,
                voice, track: event.data.track, currentFrame: globalThis.currentFrame, sampleRate: globalThis.sampleRate,
                assetDataByteLength: event.data.dataByteLength, requestId: event.data.requestId });
              if (hostAudioSilenceCaptures.length < 16) {
                const silence = {
                  nodeIdentity, voice, asset, track: event.data.track,
                  startFrame: globalThis.currentFrame, firstOutputFrame: null, stopFrame: null,
                  capturedFrames: 0, sampleRate: globalThis.sampleRate, frameSequenceValid: true,
                  lastOutputFrame: null, outputPeak: 0, isolated: noActiveVoice(nodeIdentity),
                };
                hostAudioSilenceCaptures.push(silence);
                activeHostAudioSilenceCaptures.set(key, silence);
              }
            }
            return;
          }
          if (event.data?.kind === "tkr.proof.host-error") {
            record({ direction: "in", kind: "error", asset: event.data.asset, voice: event.data.voice,
              track: event.data.track, code: event.data.code, detail: event.data.detail,
              currentFrame: globalThis.currentFrame, sampleRate: globalThis.sampleRate, requestId: event.data.requestId });
            return;
          }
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
              const key = voiceKey(nodeIdentity, message.voice);
              const asset = String(message.asset ?? "").replaceAll("\\", "/").toLowerCase();
              if (Number.isInteger(message.voice)) {
                audioAssetByVoice.set(key, asset);
                activePlaybackVoices.delete(key);
              }
              const proofAsset = asset === invalidAudioAsset || asset.startsWith("media/host-");
              const loadedBytes = bytes(message.data, proofAsset ? 262_144 : 65_536);
              record({ direction: "out", kind: "load", asset: message.asset, voice: message.voice,
                track: message.track, currentFrame: globalThis.currentFrame, sampleRate: globalThis.sampleRate,
                assetDataByteLength: loadedBytes?.byteLength ?? null, midiBytes: loadedBytes });
              if (asset === invalidAudioAsset && Number.isInteger(message.voice) && nodeIdentity !== null) {
                const silence = {
                  nodeIdentity, voice: message.voice, asset, track: message.track,
                  startFrame: globalThis.currentFrame, firstOutputFrame: null, stopFrame: null,
                  capturedFrames: 0, sampleRate: globalThis.sampleRate, frameSequenceValid: true,
                  lastOutputFrame: null, outputPeak: 0, isolated: noActiveVoice(nodeIdentity),
                };
                invalidAudioSilenceCaptures.push(silence);
                activeInvalidAudioSilenceCaptures.set(voiceKey(nodeIdentity, message.voice), silence);
              }
              if (asset.startsWith("media/host-") && Number.isInteger(message.voice) && nodeIdentity !== null
                && hostAudioSilenceCaptures.length < 16) {
                const silence = {
                  nodeIdentity, voice: message.voice, asset, track: message.track,
                  startFrame: globalThis.currentFrame, firstOutputFrame: null, stopFrame: null,
                  capturedFrames: 0, sampleRate: globalThis.sampleRate, frameSequenceValid: true,
                  lastOutputFrame: null, outputPeak: 0, isolated: noActiveVoice(nodeIdentity),
                };
                hostAudioSilenceCaptures.push(silence);
                activeHostAudioSilenceCaptures.set(voiceKey(nodeIdentity, message.voice), silence);
              }
            } else if (["play", "stop", "pause", "resume", "setLoop"].includes(message.kind)) {
              const voiceKeyForMessage = voiceKey(nodeIdentity, message.voice);
              const prepared = hostAudioVoices.get(voiceKeyForMessage);
              const voiceAsset = prepared?.asset ?? audioAssetByVoice.get(voiceKeyForMessage) ?? null;
              const order = record({ direction: "out", kind: message.kind, voice: message.voice, track: message.track ?? prepared?.track ?? null,
                asset: voiceAsset, cue: message.cue ?? null, loop: message.loop ?? null,
                positionTicks: message.positionTicks ?? null, lengthTicks: prepared?.lengthTicks ?? null,
                currentFrame: globalThis.currentFrame, sampleRate: globalThis.sampleRate,
                activeBankOrder: activeBankOrder() });
              if (message.kind === "play" || message.kind === "resume") {
                activePlaybackVoices.set(voiceKeyForMessage, { nodeIdentity, voice: message.voice });
              } else if (message.kind === "stop" || message.kind === "pause") {
                activePlaybackVoices.delete(voiceKeyForMessage);
              }
              if (message.kind === "play") {
                playRequest = { order, voice: message.voice ?? null };
                if (prepared !== undefined && message.loop === true) {
                  const targetFrames = prepared.periodFrames * 4;
                  if (Number.isSafeInteger(targetFrames) && targetFrames > 0 && targetFrames <= 131_072
                    && hostAudioLoopCaptures.length < 16) {
                    const capture = {
                      nodeIdentity,
                      voice: message.voice,
                      asset: prepared.asset,
                      track: message.track ?? prepared.track,
                      loop: true,
                      lengthTicks: prepared.lengthTicks,
                      sampleRate: globalThis.sampleRate,
                      outputRateHz: prepared.outputRateHz,
                      channels: prepared.channels,
                      periodFrames: prepared.periodFrames,
                      targetFrames,
                      capturedFrames: 0,
                      startFrame: globalThis.currentFrame,
                      firstOutputFrame: null,
                      soleContributor: soleActiveVoice(nodeIdentity, message.voice),
                      channelLayoutValid: true,
                      stopFrame: null,
                      frameSequenceValid: true,
                      lastOutputFrame: null,
                      complete: false,
                      outputPeak: 0,
                      repeatMaxError: null,
                      periodStatistics: null,
                      repeatComparisons: null,
                      sourceMaxError: null,
                      sourceGain: null,
                      positionTicks: message.positionTicks ?? 0,
                      expectedSamples: prepared.samples,
                      samples: Array.from({ length: prepared.channels }, () => new Float32Array(targetFrames)),
                    };
                    hostAudioLoopCaptures.push(capture);
                    activeHostAudioCaptures.set(voiceKeyForMessage, capture);
                  }
                }
              } else if (message.kind === "stop") {
                const capture = activeHostAudioCaptures.get(voiceKeyForMessage);
                if (capture !== undefined) {
                  capture.stopFrame = globalThis.currentFrame;
                  activeHostAudioCaptures.delete(voiceKeyForMessage);
                }
                const silence = activeInvalidAudioSilenceCaptures.get(voiceKeyForMessage);
                if (silence !== undefined) {
                  silence.stopFrame = globalThis.currentFrame;
                  silence.isolated &&= noActiveVoice(nodeIdentity);
                  activeInvalidAudioSilenceCaptures.delete(voiceKeyForMessage);
                }
                const hostSilence = activeHostAudioSilenceCaptures.get(voiceKeyForMessage);
                if (hostSilence !== undefined) {
                  hostSilence.stopFrame = globalThis.currentFrame;
                  hostSilence.isolated &&= noActiveVoice(nodeIdentity);
                  activeHostAudioSilenceCaptures.delete(voiceKeyForMessage);
                }
              }
            }
          } else if (event.data?.kind === "prepared") {
            const message = event.data.message;
            const prepared = event.data.prepared;
            const voice = message?.voice;
            const asset = String(message?.asset ?? "").replaceAll("\\", "/").toLowerCase();
            if (Number.isInteger(voice) && asset.startsWith("media/host-")
              && Number.isInteger(event.data.lengthTicks) && Number.isInteger(prepared?.channels)
              && prepared?.samples instanceof Float32Array && Number.isInteger(prepared.outputRateHz)
              && prepared.samples.length % prepared.channels === 0) {
              const info = {
                asset,
                track: message.track,
                lengthTicks: event.data.lengthTicks,
                outputRateHz: prepared.outputRateHz,
                channels: prepared.channels,
                samples: prepared.samples,
                periodFrames: prepared.samples.length / prepared.channels,
              };
              const key = voiceKey(nodeIdentity, voice);
              hostAudioVoices.set(key, info);
              audioAssetByVoice.set(key, asset);
              record({ direction: "out", kind: "prepared", voice, asset, track: info.track,
                lengthTicks: info.lengthTicks, outputRateHz: info.outputRateHz, channels: info.channels,
                periodFrames: info.periodFrames, sampleRate: globalThis.sampleRate, currentFrame: globalThis.currentFrame,
                requestId: event.data.mobileProofRequestId ?? null });
            } else {
              record({ direction: "out", kind: "prepared", voice: message?.voice ?? null,
                asset: message?.asset ?? null, track: message?.track ?? null,
                midiBytes: bytes(message?.data), lengthTicks: event.data.lengthTicks ?? null });
            }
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
            const key = voiceKey(nodeIdentity, message.voice);
            const asset = audioAssetByVoice.get(key) ?? null;
            record({ direction: "in", kind: message.kind, voice: message.voice ?? null, asset,
              code: message.code ?? null, detail: message.detail ?? null, lengthTicks: message.lengthTicks ?? null,
              currentFrame: globalThis.currentFrame, sampleRate: globalThis.sampleRate, activeBankOrder: activeBankOrder() });
            if (["ended", "error"].includes(message.kind)) {
              activeHostAudioCaptures.delete(key);
              activePlaybackVoices.delete(key);
            }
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
        for (const capture of activeHostAudioCaptures.values()) {
          if (capture.capturedFrames < capture.targetFrames && capture.nodeIdentity === this.__tkrProofNodeIdentity
            && !soleActiveVoice(capture.nodeIdentity, capture.voice)) {
            capture.soleContributor = false;
          }
        }
        for (const capture of activeInvalidAudioSilenceCaptures.values()) {
          if (capture.nodeIdentity === this.__tkrProofNodeIdentity && !noActiveVoice(capture.nodeIdentity)) {
            capture.isolated = false;
          }
        }
        for (const capture of activeHostAudioSilenceCaptures.values()) {
          if (capture.nodeIdentity === this.__tkrProofNodeIdentity && !noActiveVoice(capture.nodeIdentity)) {
            capture.isolated = false;
          }
        }
        const result = super.process(inputs, outputs, parameters);
        gateDiagnostics.processCallCount += 1;
        const channels = outputs?.[0] ?? [];
        for (const capture of activeHostAudioCaptures.values()) {
          if (capture.capturedFrames < capture.targetFrames && capture.nodeIdentity === this.__tkrProofNodeIdentity
            && channels.length !== capture.channels) {
            capture.channelLayoutValid = false;
          }
        }
        let peak = 0;
        let frames = 0;
        for (const channel of channels) {
          frames = Math.max(frames, channel.length);
          for (const sample of channel) {
            const magnitude = sample < 0 ? -sample : sample;
            if (magnitude > peak) peak = magnitude;
          }
        }
        for (const capture of activeHostAudioCaptures.values()) {
          if (capture.capturedFrames >= capture.targetFrames || capture.nodeIdentity !== this.__tkrProofNodeIdentity) continue;
          if (frames <= 0) continue;
          const offset = Math.max(0, capture.startFrame - currentFrame);
          if (offset >= frames) continue;
          const outputFrame = currentFrame + offset;
          if (capture.lastOutputFrame !== null && outputFrame !== capture.lastOutputFrame) capture.frameSequenceValid = false;
          const count = Math.min(frames - offset, capture.targetFrames - capture.capturedFrames);
          if (count <= 0) continue;
          capture.firstOutputFrame ??= outputFrame;
          const captureStart = capture.capturedFrames;
          const captureEnd = captureStart + count;
          for (let channelIndex = 0; channelIndex < capture.samples.length; channelIndex += 1) {
            const input = channels[channelIndex];
            const target = capture.samples[channelIndex];
            if (input === undefined || target === undefined) continue;
            for (let frame = 0; frame < count; frame += 1) {
              const sample = input[offset + frame] ?? 0;
              target[captureStart + frame] = sample;
              capture.outputPeak = Math.max(capture.outputPeak, Math.abs(sample));
            }
          }
          capture.capturedFrames = captureEnd;
          capture.lastOutputFrame = outputFrame + count;
          if (capture.capturedFrames === capture.targetFrames) {
            const period = capture.periodFrames;
            const firstSourceFrame = Math.floor(capture.positionTicks * capture.outputRateHz / 60) % period;
            let dot = 0;
            let energy = 0;
            for (let frame = 0; frame < period; frame += 1) {
              const expected = capture.expectedSamples[((firstSourceFrame + frame) % period) * capture.channels] ?? 0;
              dot += expected * (capture.samples[0]?.[frame] ?? 0);
              energy += expected * expected;
            }
            const gain = energy === 0 ? 0 : dot / energy;
            let sourceMaxError = gain > 0 && Number.isFinite(gain) ? 0 : Number.POSITIVE_INFINITY;
            if (Number.isFinite(sourceMaxError)) {
              for (let frame = 0; frame < capture.targetFrames; frame += 1) {
                const sourceFrame = (firstSourceFrame + frame) % period;
                for (let channelIndex = 0; channelIndex < capture.channels; channelIndex += 1) {
                  const expected = (capture.expectedSamples[sourceFrame * capture.channels + channelIndex] ?? 0) * gain;
                  sourceMaxError = Math.max(sourceMaxError,
                    Math.abs((capture.samples[channelIndex]?.[frame] ?? 0) - expected));
                }
              }
            }
            const periodStatistics = [];
            for (let periodIndex = 0; periodIndex < 4; periodIndex += 1) {
              let energy = 0;
              const sampleCount = period * capture.channels;
              for (const channel of capture.samples) {
                for (let frame = 0; frame < period; frame += 1) {
                  const sample = channel[periodIndex * period + frame] ?? 0;
                  energy += sample * sample;
                }
              }
              periodStatistics.push({ period: periodIndex + 1, sampleCount, rms: Math.sqrt(energy / sampleCount) });
            }
            const repeatComparisons = [];
            let repeatMaxError = 0;
            for (let periodIndex = 0; periodIndex < 3; periodIndex += 1) {
              let energy = 0;
              let maxError = 0;
              const sampleCount = period * capture.channels;
              for (const channel of capture.samples) {
                for (let frame = 0; frame < period; frame += 1) {
                  const left = channel[periodIndex * period + frame] ?? 0;
                  const right = channel[(periodIndex + 1) * period + frame] ?? 0;
                  const error = Math.abs(left - right);
                  energy += error * error;
                  maxError = Math.max(maxError, error);
                }
              }
              repeatMaxError = Math.max(repeatMaxError, maxError);
              repeatComparisons.push({
                fromPeriod: periodIndex + 1,
                toPeriod: periodIndex + 2,
                sampleCount,
                rmsError: Math.sqrt(energy / sampleCount),
                maxError,
              });
            }
            capture.repeatMaxError = repeatMaxError;
            capture.periodStatistics = periodStatistics;
            capture.repeatComparisons = repeatComparisons;
            capture.sourceMaxError = sourceMaxError;
            capture.sourceGain = gain;
            capture.complete = true;
          }
        }
        for (const capture of activeInvalidAudioSilenceCaptures.values()) {
          if (capture.nodeIdentity !== this.__tkrProofNodeIdentity || frames <= 0) continue;
          const offset = Math.max(0, capture.startFrame - currentFrame);
          if (offset >= frames) continue;
          const outputFrame = currentFrame + offset;
          if (capture.lastOutputFrame !== null && outputFrame !== capture.lastOutputFrame) capture.frameSequenceValid = false;
          const count = frames - offset;
          capture.firstOutputFrame ??= outputFrame;
          for (const channel of channels) {
            for (let frame = offset; frame < frames; frame += 1) capture.outputPeak = Math.max(capture.outputPeak, Math.abs(channel[frame] ?? 0));
          }
          capture.capturedFrames += count;
          capture.lastOutputFrame = outputFrame + count;
        }
        for (const capture of activeHostAudioSilenceCaptures.values()) {
          if (capture.nodeIdentity !== this.__tkrProofNodeIdentity || frames <= 0) continue;
          const offset = Math.max(0, capture.startFrame - currentFrame);
          if (offset >= frames) continue;
          const outputFrame = currentFrame + offset;
          if (capture.lastOutputFrame !== null && outputFrame !== capture.lastOutputFrame) capture.frameSequenceValid = false;
          const count = frames - offset;
          capture.firstOutputFrame ??= outputFrame;
          for (const channel of channels) {
            for (let frame = offset; frame < frames; frame += 1) capture.outputPeak = Math.max(capture.outputPeak, Math.abs(channel[frame] ?? 0));
          }
          capture.capturedFrames += count;
          capture.lastOutputFrame = outputFrame + count;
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
