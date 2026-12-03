import { installWasmProvenance } from "@tk-reawakened/runner-web/testing";

// Runs before the shipped audio-worklet bundle in a temporary, app-origin proof build.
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
            if (Array.isArray(message)) {
              const records = message.map((use) => {
                const bytes = bytesOf(use.bytes);
                const copy = bytes?.slice() ?? null;
                return {
                  operation: use.operation,
                  source: use.source,
                  realm: use.realm,
                  negativeControl: use.negativeControl,
                  byteLength: copy?.byteLength ?? null,
                  unknownBytes: copy === null || use.unknownBytes === true,
                  bytes: copy,
                };
              });
              send(records, [...transfer, ...records.map((use) => use.bytes?.buffer).filter((buffer) => buffer !== undefined)]);
              return;
            }
            return send(message, ...transfer);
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
        const reportBytes = (kind, fields, input) => {
          const bytes = bytesOf(input);
          const copy = bytes?.slice() ?? null;
          send({
            kind,
            ...fields,
            byteLength: copy?.byteLength ?? null,
            unknownBytes: copy === null,
            bytes: copy,
          }, copy === null ? [] : [copy.buffer]);
        };
        this.port.onmessage = (event) => {
          const envelope = event.data;
          if (envelope?.kind === "message") {
            const message = envelope.message;
            if (message?.kind === "setBank") {
              reportBytes("tkr.desktop.proof.bank", { bank: message.bank, bankSha: message.bankSha }, message.bankBytes);
            } else if (message?.kind === "load") {
              reportBytes("tkr.desktop.proof.midi", {
                asset: message.asset,
                track: message.track,
                voice: message.voice,
              }, message.data);
            } else if (message?.kind === "play") {
              send({
                kind: "tkr.desktop.proof.play",
                voice: message.voice,
                cue: message.cue,
                volume: message.volume,
              });
            }
          }
          receive.call(this.port, event);
          if (envelope?.kind === "message" && envelope.message?.kind === "setVolume"
            && envelope.message.scope === "voice" && envelope.message.volume === 0) {
            send({
              kind: "tkr.desktop.proof.mute-applied",
              voice: envelope.message.voice,
              volume: envelope.message.volume,
            });
          }
        };
      }
    });
  };
}

export function desktopWorkletProofPrefix() {
  return Buffer.from(`(${observeDesktopWorklet.toString()})();\n(${installWasmProvenance.toString()})("worklet");\n`);
}
