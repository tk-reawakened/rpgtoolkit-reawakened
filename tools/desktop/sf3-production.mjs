import { readFileSync } from "node:fs";
import { installWasmProvenance } from "@tk-reawakened/runner-web/testing";

const POLICY = "default-src 'self'; script-src 'self' 'wasm-unsafe-eval'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; connect-src 'self'; media-src 'self' blob:; worker-src 'self' blob:;";
const APPROVED_DECODER_SHA256 = readFileSync(new URL("../../packages/runner-web/test/approved-decoder-wasm.sha256", import.meta.url), "utf8").trim();

function applicationCallerFrames(source, realm, bundleUrl, proofPrefixLines) {
  return String(source).split("\n").slice(1)
    .filter((frame) => !/\bat stack\b|\bat WebAssembly\./.test(frame))
    .filter((frame) => {
      if (realm === "page") return frame.includes(bundleUrl);
      if (!frame.includes(bundleUrl)) return false;
      const match = frame.match(/:(\d+):\d+\)?$/);
      return match !== null && Number(match[1]) > proofPrefixLines;
    });
}

function assertRuntimeDecoder(uses, realm, bundleUrl, proofPrefixLines = 0) {
  const actual = uses.filter((use) => use?.realm === realm && use.negativeControl !== true);
  const callers = actual.map((use) => applicationCallerFrames(use.source, realm, bundleUrl, proofPrefixLines));
  if (actual.length === 0 || actual.some((use, index) => use.unknownBytes || use.sha256 !== APPROVED_DECODER_SHA256
    || callers[index]?.length === 0)) {
    throw new Error(`desktop ${realm} runtime decoder bytes or non-instrumentation caller are missing, unknown, or unapproved: ${JSON.stringify(uses)}`);
  }
  return actual.map(({ operation, byteLength, sha256 }, index) => ({
    operation, byteLength, sha256, applicationCallers: callers[index],
  }));
}

export async function probeSf3Production(page, evaluate, sleep, expected) {
  await page.send("Page.enable");
  await page.send("Page.addScriptToEvaluateOnNewDocument", {
    source: `(${installWasmProvenance.toString()})("page");
      (() => {
      window.__desktopSf3Cues = [];
      window.__tkrAudioCueObserver = cue => window.__desktopSf3Cues.push({ ...cue, observerOrder: window.__desktopSf3Cues.length + 1 });
      window.__desktopSf3WorkletMessages = [];
      window.__desktopSf3AudioWindows = [];
      const addModule = AudioWorklet.prototype.addModule;
      AudioWorklet.prototype.addModule = function(url, options) {
        const requested = new URL(url, location.href).href;
        const served = requested === 'app://player/apps/desktop/audio-worklet.js'
          ? ${JSON.stringify(expected.proofWorkletUrl)} : requested;
        window.__desktopSf3WorkletUrl = requested;
        window.__desktopSf3ServedWorkletUrl = served;
        return addModule.call(this, served, options);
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
            if (message?.kind === "tkr.desktop.proof.audio-window") {
              const samples = message.samples instanceof Float32Array ? message.samples : null;
              if (samples === null) return;
              let peak = 0;
              let sum = 0;
              for (const value of samples) { peak = Math.max(peak, Math.abs(value)); sum += value * value; }
              const pcmSha256Promise = crypto.subtle.digest("SHA-256", samples.buffer).then(digest =>
                [...new Uint8Array(digest)].map(byte => byte.toString(16).padStart(2, "0")).join(""));
              void pcmSha256Promise.then(pcmSha256 => window.__desktopSf3AudioWindows.push({
                phase: message.phase, startFrame: message.startFrame, endFrame: message.endFrame,
                frames: message.capturedFrames, sampleRate: message.sampleRate, channelCount: message.channelCount,
                complete: message.complete, contiguous: message.contiguous, noCompetingVoice: message.noCompetingVoice,
                peak, rms: Math.sqrt(sum / samples.length), pcmSha256,
              }));
              return;
            }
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
  for (let attempt = 0; attempt < 600; attempt += 1) {
    live = await evaluate(`(() => {
      const cues = window.__desktopSf3Cues ?? [];
      return {
        live: window.__live ?? null,
        graph: window.__desktopSf3Graph === undefined ? null : {
          state: window.__desktopSf3Graph.context.state,
          sampleRate: window.__desktopSf3Graph.context.sampleRate,
        },
        workletUrl: window.__desktopSf3WorkletUrl ?? null,
        servedWorkletUrl: window.__desktopSf3ServedWorkletUrl ?? null,
        bank: cues.find(cue => cue.kind === 'soundfont.set' && cue.asset === ${JSON.stringify(expected.bankAsset)}) ?? null,
        play: cues.find(cue => cue.kind === 'media.play' && cue.track === 'music'
          && cue.asset === ${JSON.stringify(expected.midiAsset)}) ?? null,
      };
    })()`);
    if (live.live?.tick > 0 && live.graph !== null && (expected.missingBankControl || live.bank !== null) && live.play !== null) break;
    await sleep(50);
  }
  const missingBankControl = expected.missingBankControl === true;
  if (live?.live?.tick <= 0 || live?.graph === null || (!missingBankControl && live?.bank === null) || live?.play === null) {
    throw new Error(`desktop packaged game did not reach the production audio graph: ${JSON.stringify(live)}`);
  }
  if ((!missingBankControl && (live.bank.asset !== expected.bankAsset || live.bank.kind !== "soundfont.set"))
    || live.play.kind !== "media.play" || live.play.asset !== expected.midiAsset || live.play.track !== "music"
    || !Number.isSafeInteger(live.play.voice) || !Number.isSafeInteger(live.play.cueId)) {
    throw new Error(`desktop game did not select and play its packaged music assets: ${JSON.stringify({ bank: live.bank, play: live.play })}`);
  }
  if (live.workletUrl !== "app://player/apps/desktop/audio-worklet.js"
    || live.servedWorkletUrl !== expected.proofWorkletUrl) {
    throw new Error(`desktop audio did not request the canonical worklet and serve its isolated proof copy: ${JSON.stringify(live)}`);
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


  if (expected.missingBankControl) {
    const bankEvidence = await evaluate(`new Promise(resolve => setTimeout(() => {
      const messages = window.__desktopSf3WorkletMessages ?? [];
      const request = messages.find(message => message.kind === "tkr.desktop.proof.bank");
      const acceptance = messages.find(message => message.kind === "tkr.desktop.proof.bank-accepted");
      resolve({
        request: request === undefined ? null : {
          bank: request.bank, bankSha: request.bankSha, requestOrder: request.requestOrder, byteLength: request.byteLength,
          unknownBytes: request.unknownBytes,
        },
        acceptance: acceptance === undefined ? null : {
          bank: acceptance.bank, requestOrder: acceptance.requestOrder, installed: acceptance.installed, order: acceptance.order,
        },
      });
    }, 1500))`);
    const request = bankEvidence.request;
    const acceptance = bankEvidence.acceptance;
    const installedExpectedGameBank = request !== null && request.unknownBytes !== true
      && request.bank?.id === expected.bankAsset && request.bankSha === expected.bankSha256
      && acceptance?.installed === true && acceptance.requestOrder === request.requestOrder
      && acceptance.bank?.id === expected.bankAsset;
    bankEvidence.expectedGameBankAbsent = !installedExpectedGameBank;
    if (!bankEvidence.expectedGameBankAbsent) {
      throw new Error(`live missing-bank negative control unexpectedly installed the expected game bank: ${JSON.stringify(bankEvidence)}`);
    }
    return {
      gameBank: live.bank?.asset ?? null,
      workletUrl: live.workletUrl,
      workletIdentity: {
        requestedUrl: live.workletUrl,
        servedUrl: live.servedWorkletUrl,
        canonicalSha256: expected.originalWorkletSha256,
        servedOriginalPayloadSha256: expected.servedOriginalPayloadSha256,
      },
      missingBankControl: true,
      bankEvidence,
      csp: security.csp,
      inlineScriptBlocked: security.inlineScriptBlocked,
      javascriptEvalBlocked: security.javascriptEvalBlocked,
    };
  }
  const received = await evaluate(`new Promise((resolve, reject) => {
    const deadline = Date.now() + 10_000;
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
      const cues = window.__desktopSf3Cues ?? [];
      const bank = messages.find(message => message.kind === "tkr.desktop.proof.bank");
      const midi = messages.find(message => message.kind === "tkr.desktop.proof.midi" && message.asset === ${JSON.stringify(expected.midiAsset)});
      const acceptedBank = messages.find(message => message.kind === "tkr.desktop.proof.bank-accepted"
        && message.bank?.id === ${JSON.stringify(expected.bankAsset)});
      const ready = midi === undefined ? undefined : messages.find(message =>
        message.kind === "tkr.desktop.proof.ready" && message.voice === midi.voice);
      const play = midi === undefined ? undefined : messages.find(message =>
        message.kind === "tkr.desktop.proof.play-event" && message.action === "play" && message.voice === midi.voice);
      const cue = play === undefined ? undefined : cues.find(item =>
        item.kind === "media.play" && item.cueId === play.cue);
      if (bank !== undefined && midi !== undefined && acceptedBank !== undefined && ready !== undefined && play !== undefined && cue !== undefined) {
        Promise.all([summarize(bank), summarize(midi)]).then(([bankEvidence, midiEvidence]) => {
          const ordered = bankEvidence.requestOrder < acceptedBank.order
            && acceptedBank.requestOrder === bankEvidence.requestOrder && acceptedBank.installed === true
            && acceptedBank.order < midiEvidence.requestOrder
            && midiEvidence.requestOrder < ready.order && ready.requestOrder === midiEvidence.requestOrder
            && ready.order < play.order;
          const sameGameMusic = midiEvidence.track === "music" && cue.track === midiEvidence.track
            && cue.asset === midiEvidence.asset && Number.isSafeInteger(cue.voice)
            && cue.cueId === play.cue && play.voice === midiEvidence.voice
            && play.track === midiEvidence.track && play.asset === midiEvidence.asset && play.loop === true;
          resolve({ bank: bankEvidence, acceptedBank, midi: midiEvidence, ready, play, cue, ordered, sameGameMusic });
        }, reject);
      } else if (Date.now() >= deadline) {
        reject(new Error("worklet did not report the ordered bank request/acceptance, MIDI load/ready, and game-cue/play chain: "
          + JSON.stringify({
            messages: messages.map(({ kind, asset, track, voice, action, cue, requestOrder, order, installed, bank }) =>
              ({ kind, asset, track, voice, action, cue, requestOrder, order, installed, bankId: bank?.id ?? null })),
            cues: cues.map(({ kind, cueId, track, voice, asset }) => ({ kind, cueId, track, voice, asset })),
          })));
      } else {
        setTimeout(inspect, 25);
      }
    };
    inspect();
  })`);
  if (received.bank.sha256 !== expected.bankSha256 || received.bank.bankSha !== expected.bankSha256
    || !received.ordered || !received.sameGameMusic) {
    throw new Error(`desktop worklet evidence did not bind the packaged bank and game music cue in order: ${JSON.stringify(received)}`);
  }

  const held = await evaluate(`(() => {
    const session = window.__session;
    if (session === undefined || typeof session.advance !== "function") return false;
    const advance = session.advance.bind(session);
    window.__desktopSf3RestoreAdvance = () => {
      session.advance = advance;
      delete window.__desktopSf3RestoreAdvance;
    };
    session.advance = async (...args) => {
      if (window.__desktopSf3CaptureHold === true) return;
      return advance(...args);
    };
    window.__desktopSf3CaptureHold = true;
    return true;
  })()`);
  if (!held) throw new Error("desktop live session cannot hold game simulation during selected-voice render capture");

  const windows = await evaluate(`new Promise(async (resolve, reject) => {
    const node = window.__desktopSf3Graph.node;
    const voice = ${JSON.stringify(received.midi.voice)};
    const volume = ${JSON.stringify(received.play.volume)};
    const frames = window.__desktopSf3Graph.context.sampleRate * 3;
    const waitForVolume = target => new Promise((done, fail) => {
      const timer = setTimeout(() => { node.port.removeEventListener("message", onMessage); fail(new Error("voice-volume acknowledgement timed out")); }, 10_000);
      const onMessage = ({ data }) => {
        if (data?.kind !== "tkr.desktop.proof.volume-applied" || data.voice !== voice || data.volume !== target) return;
        clearTimeout(timer);
        node.port.removeEventListener("message", onMessage);
        done();
      };
      node.port.addEventListener("message", onMessage);
      node.port.postMessage({ kind: "message", message: { kind: "setVolume", scope: "voice", voice, bus: null, volume: target } });
    });
    const capture = phase => new Promise((done, fail) => {
      const timer = setTimeout(() => { node.port.removeEventListener("message", onMessage); fail(new Error(\`three-second \${phase} render capture timed out\`)); }, 20_000);
      const onMessage = async ({ data }) => {
        if (data?.kind === "tkr.desktop.proof.capture-error" && data.phase === phase) {
          clearTimeout(timer);
          node.port.removeEventListener("message", onMessage);
          fail(new Error(\`worklet rejected \${phase} capture: \${data.reason}\`));
          return;
        }
        if (data?.kind !== "tkr.desktop.proof.audio-window" || data.phase !== phase) return;
        clearTimeout(timer);
        node.port.removeEventListener("message", onMessage);
        const windows = window.__desktopSf3AudioWindows ?? [];
        const deadline = Date.now() + 5000;
        while (Date.now() < deadline) {
          const result = windows.find(item => item.phase === phase);
          if (result !== undefined) { done(result); return; }
          await new Promise(wait => setTimeout(wait, 0));
        }
        fail(new Error(\`page did not digest the \${phase} PCM window\`));
      };
      node.port.addEventListener("message", onMessage);
      node.port.postMessage({ kind: "tkr.desktop.proof.capture-window", phase, voice, frames });
    });
    try {
      const active = await capture("active");
      await waitForVolume(0);
      const muted = await capture("muted");
      await waitForVolume(volume);
      const recovered = await capture("recovered");
      resolve({ voice, volume, frames, active, muted, recovered });
    } catch (error) {
      reject(error);
    }
  })`);
  await evaluate(`(() => {
    window.__desktopSf3CaptureHold = false;
    window.__desktopSf3RestoreAdvance?.();
  })()`);
  const output = windows.active;
  const muted = { ...windows.muted, baselineRms: output.rms, voice: windows.voice, volume: 0 };
  const recovered = { ...windows.recovered, voice: windows.voice, volume: windows.volume };
  const alignedWindows = [output, muted, recovered].every((window) => window.complete && window.contiguous
    && window.noCompetingVoice && window.frames === windows.frames && window.sampleRate === live.graph.sampleRate
    && window.endFrame - window.startFrame === windows.frames);
  if (!alignedWindows || output.peak <= 1e-5 || output.rms <= 1e-6
    || muted.rms >= output.rms * 0.05 || recovered.rms <= output.rms * 0.5) {
    throw new Error(`desktop worklet did not produce complete isolated active/muted/recovered output windows: ${JSON.stringify({ windows, alignedWindows })}`);
  }
  const decoderUses = await evaluate(`(async () => {
    await window.__tkrWasmProvenance.probeForeign();
    window.__tkrWasmProvenance.probeUnknown();
    await window.__tkrWasmProvenance.flush();
    return window.__tkrWasmProvenance.uses;
  })()`);
  const workletUses = await evaluate(`new Promise((resolve, reject) => {
    const node = new AudioWorkletNode(window.__desktopSf3Graph.context, "tkr-wasm-source-probe");
    const timer = setTimeout(() => { node.port.close(); reject(new Error("worklet decoder provenance/negative controls timed out")); }, 10_000);
    const digest = async uses => Promise.all(uses.map(async use => {
      const bytes = use.bytes instanceof Uint8Array ? use.bytes : null;
      const result = bytes === null ? null : await crypto.subtle.digest("SHA-256", bytes);
      const sha256 = result === null ? null : [...new Uint8Array(result)].map(byte => byte.toString(16).padStart(2, "0")).join("");
      return { ...use, bytes: undefined, sha256, unknownBytes: bytes === null || use.unknownBytes };
    }));
    node.port.onmessage = async ({ data }) => {
      if (data === "foreign-complete") { node.port.postMessage("unknown"); return; }
      if (data === "unknown-complete") { node.port.postMessage("sources"); return; }
      if (!Array.isArray(data)) {
        if (data?.kind === "foreign-error") { clearTimeout(timer); node.port.close(); reject(new Error(data.detail)); }
        return;
      }
      try {
        const uses = await digest(data);
        clearTimeout(timer);
        node.port.close();
        resolve(uses);
      } catch (error) {
        clearTimeout(timer);
        node.port.close();
        reject(error);
      }
    };
    node.port.postMessage("foreign");
  })`);
  const controls = (uses) => {
    const negative = uses.filter((use) => use.negativeControl === true);
    return {
      foreignBytesObserved: negative.some((use) => use.unknownBytes !== true && use.sha256 !== APPROVED_DECODER_SHA256),
      unknownBytesObserved: negative.some((use) => use.unknownBytes === true),
      negativeUseCount: negative.length,
    };
  };
  const pageControls = controls(decoderUses);
  const workletControls = controls(workletUses);
  if (!pageControls.foreignBytesObserved || !pageControls.unknownBytesObserved
    || !workletControls.foreignBytesObserved || !workletControls.unknownBytesObserved) {
    throw new Error(`desktop runtime Wasm provenance negative controls were not observed in both realms: ${JSON.stringify({ pageControls, workletControls })}`);
  }
  security.runtimeDecoder = {
    approvedSha256: APPROVED_DECODER_SHA256,
    page: assertRuntimeDecoder(decoderUses, "page", "app://player/apps/desktop/player-desktop-live.js"),
    worklet: assertRuntimeDecoder(workletUses, "worklet", expected.proofWorkletUrl, expected.proofPrefixLines),
    negativeControls: { page: pageControls, worklet: workletControls },
  };
  return {
    gameBank: live.bank.asset,
    midiAsset: live.play.asset,
    tick: live.live.tick,
    workletUrl: live.workletUrl,
    workletIdentity: {
      requestedUrl: live.workletUrl,
      servedUrl: live.servedWorkletUrl,
      canonicalSha256: expected.originalWorkletSha256,
      servedOriginalPayloadSha256: expected.servedOriginalPayloadSha256,
      proofPrefixLines: expected.proofPrefixLines,
    },
    context: live.graph,
    bank: received.bank,
    acceptedBank: received.acceptedBank,
    midi: { ...received.midi, lengthTicks: received.ready.lengthTicks },
    ready: received.ready,
    gameCue: received.cue,
    ordered: received.ordered,
    sameGameMusic: received.sameGameMusic,
    play: received.play,
    output,
    muted,
    recovered,
    alignedWindows,
    csp: security.csp,
    inlineScriptBlocked: security.inlineScriptBlocked,
    javascriptEvalBlocked: security.javascriptEvalBlocked,
    decoderFromBundledPlayer: security.runtimeDecoder.page.length > 0 && security.runtimeDecoder.worklet.length > 0,
    syntheticProbeProcessorAbsent: security.noSyntheticProbeProcessor,
    externalScripts: security.externalScripts,
    runtimeDecoder: security.runtimeDecoder,
    provenanceGate: "ordered production bank request/accept and music load/ready/cue/play, exact runtime decoder bytes/callers, and three contiguous 120-tick active/muted/recovered render windows",
  };
}
