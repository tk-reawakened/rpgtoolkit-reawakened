import { readFileSync } from "node:fs";
import { installWasmProvenance } from "@tk-reawakened/runner-web/testing";

const POLICY = "default-src 'self'; script-src 'self' 'wasm-unsafe-eval'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; connect-src 'self'; media-src 'self' blob:; worker-src 'self' blob:;";
const APPROVED_DECODER_SHA256 = readFileSync(new URL("../../packages/runner-web/test/approved-decoder-wasm.sha256", import.meta.url), "utf8").trim();

function assertRuntimeDecoder(uses, realm, bundleUrl) {
  const actual = uses.filter((use) => use?.realm === realm && use.negativeControl !== true);
  if (actual.length === 0 || actual.some((use) => use.unknownBytes || use.sha256 !== APPROVED_DECODER_SHA256
    || !String(use.source).includes(bundleUrl))) {
    throw new Error(`desktop ${realm} runtime decoder bytes are missing, unknown, unapproved, or from the wrong bundle: ${JSON.stringify(uses)}`);
  }
  return actual.map(({ operation, byteLength, sha256, source }) => ({ operation, byteLength, sha256, source }));
}

export async function probeSf3Production(page, evaluate, sleep, expected) {
  await page.send("Page.enable");
  await page.send("Page.addScriptToEvaluateOnNewDocument", {
    source: `(${installWasmProvenance.toString()})("page");
    (() => {
      window.__desktopSf3Cues = [];
      window.__tkrAudioCueObserver = cue => window.__desktopSf3Cues.push(cue);
      window.__desktopSf3WorkletMessages = [];
      const addModule = AudioWorklet.prototype.addModule;
      AudioWorklet.prototype.addModule = function(url, options) {
        window.__desktopSf3WorkletUrl = new URL(url, location.href).href;
        return addModule.call(this, url, options);
      };
      const connect = AudioWorkletNode.prototype.connect;
      AudioWorkletNode.prototype.connect = function(destination, ...rest) {
        const result = connect.call(this, destination, ...rest);
        if (destination === this.context.destination && window.__desktopSf3Graph === undefined) {
          const analyser = this.context.createAnalyser();
          analyser.fftSize = 2048;
          analyser.smoothingTimeConstant = 0;
          const sink = this.context.createMediaStreamDestination();
          connect.call(this, analyser);
          analyser.connect(sink);
          this.port.addEventListener("message", event => {
            const message = event.data;
            if (message !== null && typeof message === "object") window.__desktopSf3WorkletMessages.push(message);
          });
          window.__desktopSf3Graph = { analyser, context: this.context, stream: sink.stream, node: this };
        }
        return result;
      };
    })();`,
  });
  await page.send("Page.reload");
  let box = null;
  for (let attempt = 0; attempt < 200 && box === null; attempt += 1) {
    box = await evaluate(`(() => {
      const rect = document.querySelector('#screen')?.getBoundingClientRect();
      return rect === undefined ? null : { x: rect.x + rect.width / 2, y: rect.y + rect.height / 2 };
    })()`);
    if (box === null) await sleep(50);
  }
  if (box === null) throw new Error("desktop player screen did not load for audio unlock gesture");
  await page.send("Input.dispatchMouseEvent", { type: "mouseMoved", x: box.x, y: box.y });
  await page.send("Input.dispatchMouseEvent", { type: "mousePressed", x: box.x, y: box.y, button: "left", clickCount: 1 });
  await page.send("Input.dispatchMouseEvent", { type: "mouseReleased", x: box.x, y: box.y, button: "left", clickCount: 1 });

  let live = null;
  for (let attempt = 0; attempt < 160; attempt += 1) {
    live = await evaluate(`(() => {
      const cues = window.__desktopSf3Cues ?? [];
      return {
        live: window.__live ?? null,
        graph: window.__desktopSf3Graph === undefined ? null : {
          state: window.__desktopSf3Graph.context.state,
          sampleRate: window.__desktopSf3Graph.context.sampleRate,
        },
        workletUrl: window.__desktopSf3WorkletUrl ?? null,
        bank: cues.find(cue => cue.kind === 'soundfont.set') ?? null,
        play: cues.find(cue => cue.kind === 'media.play') ?? null,
      };
    })()`);
    if (live.live?.tick > 0 && live.graph !== null && live.bank !== null && live.play !== null) break;
    await sleep(50);
  }
  if (live?.live?.tick <= 0 || live?.graph === null || live?.bank === null || live?.play === null) {
    throw new Error(`desktop packaged game did not reach the production audio graph: ${JSON.stringify(live)}`);
  }
  if (live.bank.asset !== expected.bankAsset || live.bank.kind !== "soundfont.set"
    || live.play.kind !== "media.play" || live.play.asset !== expected.midiAsset) {
    throw new Error(`desktop game did not select and play its packaged assets: ${JSON.stringify({ bank: live.bank, play: live.play })}`);
  }
  if (live.workletUrl !== "app://player/apps/desktop/audio-worklet.js") {
    throw new Error(`desktop audio did not use the shipped app:// AudioWorklet: ${JSON.stringify(live.workletUrl)}`);
  }

  const evalProbe = await evaluate(`new Promise(resolve => {
    const script = document.createElement('script');
    script.src = '/apps/desktop/sf3-csp-eval-probe.js';
    script.onload = () => {
      const result = window.__desktopSf3EvalProbe ?? 'missing-result';
      delete window.__desktopSf3EvalProbe;
      script.remove();
      resolve(result);
    };
    script.onerror = () => { script.remove(); resolve('not-loaded'); };
    document.head.append(script);
  })`);
  const security = await evaluate(`(() => {
    const csp = document.querySelector('meta[http-equiv="Content-Security-Policy"]')?.content ?? '';
    const externalScripts = [...document.scripts].map(script => script.src).filter(src => src !== '' && new URL(src).origin !== location.origin);
    const script = document.createElement('script');
    script.textContent = 'window.__desktopSf3InlineProbe = true;';
    document.head.append(script);
    script.remove();
    const inlineScriptBlocked = window.__desktopSf3InlineProbe !== true;
    delete window.__desktopSf3InlineProbe;
    return { csp, inlineScriptBlocked, externalScripts, noSyntheticProbeProcessor: window.__probeProcessor === undefined };
  })()`);
  security.javascriptEvalBlocked = evalProbe === "blocked";
  if (security.csp !== POLICY || !security.inlineScriptBlocked || security.externalScripts.length !== 0
    || !security.noSyntheticProbeProcessor || !security.javascriptEvalBlocked) {
    throw new Error(`desktop player policy negative control failed: ${JSON.stringify(security)}`);
  }

  const pageWasm = await evaluate(`(async () => {
    await window.__tkrWasmProvenance.flush();
    return window.__tkrWasmProvenance.uses;
  })()`);
  const workletWasm = await evaluate(`new Promise((resolve, reject) => {
    const node = new AudioWorkletNode(window.__desktopSf3Graph.context, "tkr-wasm-source-probe");
    const timer = setTimeout(() => { node.port.close(); reject(new Error("worklet Wasm provenance query timed out")); }, 5000);
    node.port.onmessage = async ({ data }) => {
      if (!Array.isArray(data)) return;
      clearTimeout(timer);
      node.port.close();
      try {
        const uses = await Promise.all(data.map(async use => {
          const bytes = use.bytes instanceof Uint8Array ? use.bytes : null;
          const digest = bytes === null ? null : await crypto.subtle.digest("SHA-256", bytes);
          const sha256 = digest === null ? null
            : [...new Uint8Array(digest)].map(byte => byte.toString(16).padStart(2, "0")).join("");
          return { ...use, bytes: undefined, sha256, unknownBytes: bytes === null || use.unknownBytes };
        }));
        resolve(uses);
      } catch (error) {
        reject(error);
      }
    };
    node.port.postMessage("sources");
  })`);
  security.runtimeDecoder = {
    page: assertRuntimeDecoder(pageWasm, "page", "app://player/apps/desktop/player-desktop-live.js"),
    worklet: assertRuntimeDecoder(workletWasm, "worklet", "app://player/apps/desktop/audio-worklet.js"),
  };

  const received = await evaluate(`new Promise((resolve, reject) => {
    const deadline = Date.now() + 5000;
    const summarize = async record => {
      const { bytes, ...fields } = record;
      const known = bytes instanceof Uint8Array;
      const digest = known ? await crypto.subtle.digest("SHA-256", bytes) : null;
      const sha256 = digest === null ? null
        : [...new Uint8Array(digest)].map(byte => byte.toString(16).padStart(2, "0")).join("");
      return { ...fields, sha256, unknownBytes: !known || record.unknownBytes };
    };
    const inspect = () => {
      const messages = window.__desktopSf3WorkletMessages ?? [];
      const bank = messages.find(message => message.kind === "tkr.desktop.proof.bank");
      const midi = messages.find(message => message.kind === "tkr.desktop.proof.midi" && message.asset === ${JSON.stringify(expected.midiAsset)});
      const play = midi === undefined ? undefined : messages.find(message =>
        message.kind === "tkr.desktop.proof.play" && message.voice === midi.voice);
      const acceptedBank = messages.find(message => message.kind === "bank.accepted"
        && message.bank?.id === ${JSON.stringify(expected.bankAsset)});
      if (bank !== undefined && midi !== undefined && play !== undefined && acceptedBank !== undefined) {
        Promise.all([summarize(bank), summarize(midi)]).then(([bankEvidence, midiEvidence]) => {
          resolve({ bank: bankEvidence, midi: midiEvidence, play, acceptedBank });
        }, reject);
      } else if (Date.now() >= deadline) {
        reject(new Error("worklet did not report received bank/MIDI bytes and accepted bank"));
      } else {
        setTimeout(inspect, 25);
      }
    };
    inspect();
  })`);

  const output = await evaluate(`new Promise(resolve => {
    const analyser = window.__desktopSf3Graph.analyser;
    const buffer = new Float32Array(analyser.fftSize);
    const samples = new Float32Array(6 * buffer.length);
    let peak = 0;
    let sum = 0;
    let frames = 0;
    const sample = async () => {
      analyser.getFloatTimeDomainData(buffer);
      samples.set(buffer, frames);
      for (const value of buffer) { peak = Math.max(peak, Math.abs(value)); sum += value * value; }
      frames += buffer.length;
      if (frames < samples.length) requestAnimationFrame(sample);
      else {
        const digest = await crypto.subtle.digest("SHA-256", samples.buffer);
        const pcmSha256 = [...new Uint8Array(digest)].map(byte => byte.toString(16).padStart(2, "0")).join("");
        resolve({ peak, rms: Math.sqrt(sum / frames), frames, pcmSha256 });
      }
    };
    sample();
  })`);
  if (output.peak <= 1e-5 || output.rms <= 1e-6) {
    throw new Error(`desktop game's packaged MIDI produced no output on the production worklet graph: ${JSON.stringify(output)}`);
  }
  const muted = await evaluate(`new Promise(async (resolve, reject) => {
    const node = window.__desktopSf3Graph.node;
    const voice = ${JSON.stringify(received.midi.voice)};
    const analyser = window.__desktopSf3Graph.analyser;
    const buffer = new Float32Array(analyser.fftSize);
    const capture = (count) => new Promise(done => {
      let peak = 0;
      let sum = 0;
      let frames = 0;
      const sample = () => {
        analyser.getFloatTimeDomainData(buffer);
        for (const value of buffer) { peak = Math.max(peak, Math.abs(value)); sum += value * value; }
        frames += buffer.length;
        if (frames < count * buffer.length) requestAnimationFrame(sample);
        else done({ peak, rms: Math.sqrt(sum / frames), frames });
      };
      sample();
    });
    const baselineRms = ${JSON.stringify(output.rms)};
    if (baselineRms <= 1e-6) {
      reject(new Error("selected MIDI voice was not producing PCM immediately before mute"));
      return;
    }
    const timer = setTimeout(() => reject(new Error("selected-voice mute control timed out")), 5000);
    const onMessage = async ({ data }) => {
      if (data?.kind !== "tkr.desktop.proof.mute-applied" || data.voice !== voice) return;
      node.port.removeEventListener("message", onMessage);
      const mutedOutput = await capture(12);
      clearTimeout(timer);
      node.port.postMessage({ kind: "message", message: {
        kind: "setVolume", scope: "voice", voice, bus: null, volume: ${JSON.stringify(received.play.volume)},
      } });
      resolve({ ...mutedOutput, baselineRms, voice, volume: 0 });
    };
    node.port.addEventListener("message", onMessage);
    node.port.postMessage({ kind: "message", message: { kind: "setVolume", scope: "voice", voice, bus: null, volume: 0 } });
  })`);
  return {
    gameBank: live.bank.asset,
    midiAsset: live.play.asset,
    tick: live.live.tick,
    workletUrl: live.workletUrl,
    context: live.graph,
    bank: received.bank,
    acceptedBank: received.acceptedBank,
    midi: received.midi,
    play: received.play,
    output,
    muted,
    csp: security.csp,
    inlineScriptBlocked: security.inlineScriptBlocked,
    javascriptEvalBlocked: security.javascriptEvalBlocked,
    decoderFromBundledPlayer: security.runtimeDecoder.page.length > 0 && security.runtimeDecoder.worklet.length > 0,
    syntheticProbeProcessorAbsent: security.noSyntheticProbeProcessor,
    externalScripts: security.externalScripts,
    runtimeDecoder: security.runtimeDecoder,
    provenanceGate: "runtime page/worklet decoder bytes, received fixture bank/MIDI, accepted bank, selected voice PCM and mute control",
  };
}
