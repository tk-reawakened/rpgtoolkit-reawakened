import { installWasmProvenance } from "@tk-reawakened/runner-web/testing";

// Serialized before the production bundle in the proof-only APK. Do not capture outer bindings.
export function observeWorkletAudio() {
  const events = [];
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
            if (event.data === "audio-events") send({ kind: "audio-events", events, overflow });
            else receive.call(this.port, event);
          };
          return;
        }
        const processorId = ++processorCount;
        let nodeIdentity = null;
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
          events.push({ ...fields, nodeIdentity, processorId, seq, atEpochMs: Date.now() });
          return seq;
        };
        this.port.onmessage = (event) => {
          if (event.data?.kind === "tkr.proof.node-identity" && typeof event.data.nodeIdentity === "string") {
            nodeIdentity = event.data.nodeIdentity;
            send({ kind: "tkr.proof.node-identity-ack", nodeIdentity });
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
    });
  };
}

export function mobileWorkletProofPrefix() {
  return Buffer.from(`(${observeWorkletAudio.toString()})();\n(${installWasmProvenance.toString()})("worklet");\n`);
}
