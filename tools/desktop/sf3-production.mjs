import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";

import { installWasmProvenance } from "@tk-reawakened/runner-web/testing";
import { hasReadyDesktopStatus, safeDesktopUrl } from "./startup-diagnostics.mjs";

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

function frameForId(frameTree, frameId) {
  if (frameTree?.frame?.id === frameId) return frameTree.frame;
  for (const child of frameTree?.childFrames ?? []) {
    const frame = frameForId(child, frameId);
    if (frame !== null) return frame;
  }
  return null;
}

const SF3_PROOF_DOCUMENT_IDENTITY_EXPRESSION = `({
  href: location.href,
  installationToken: window.__tkrSf3ProofInstallationToken ?? null,
  documentToken: window.__tkrSf3ProofDocumentToken ?? null,
})`;

function createBoundSf3Evaluator(evaluate, context) {
  if (typeof evaluate !== "function" || typeof context?.installationToken !== "string"
    || typeof context.documentToken !== "string" || context.documentToken.length === 0
    || typeof context.frameId !== "string" || typeof context.loaderId !== "string") {
    throw new Error("SF3 page evaluation requires a committed-document binding");
  }
  const installationToken = JSON.stringify(context.installationToken);
  const documentToken = JSON.stringify(context.documentToken);
  return async (expression, options) => evaluate(`(async () => {
    const assertBoundDocument = () => {
      if (window.__tkrSf3ProofInstallationToken !== ${installationToken}
        || window.__tkrSf3ProofDocumentToken !== ${documentToken}) {
        throw new Error("desktop SF3 proof document changed after its first committed navigation");
      }
    };
    assertBoundDocument();
    const value = await (${expression});
    assertBoundDocument();
    return value;
  })()`, options);
}

export async function bindSf3ProofDocument(page, navigation, expected, evaluate, sleep) {
  const frameId = navigation?.frameId;
  const loaderId = navigation?.loaderId;
  if (navigation?.errorText !== undefined || typeof frameId !== "string" || typeof loaderId !== "string"
    || loaderId.length === 0 || typeof expected?.proofDocumentToken !== "string"
    || typeof expected.expectedPageUrl !== "string" || typeof sleep !== "function") {
    throw new Error("SF3 proof requires the CDP frameId/loaderId from its first committed game navigation");
  }

  for (let attempt = 0; attempt < 40; attempt += 1) {
    const { frameTree } = await page.send("Page.getFrameTree");
    const frame = frameForId(frameTree, frameId);
    if (frame?.loaderId !== loaderId) {
      await sleep(50);
      continue;
    }

    const identity = await evaluate(SF3_PROOF_DOCUMENT_IDENTITY_EXPRESSION);
    const { frameTree: confirmedTree } = await page.send("Page.getFrameTree");
    const confirmedFrame = frameForId(confirmedTree, frameId);
    if (confirmedFrame?.loaderId !== loaderId) {
      throw new Error("SF3 proof frame was replaced while binding the first committed game document");
    }
    if (identity?.href !== expected.expectedPageUrl
      || identity.installationToken !== expected.proofDocumentToken
      || typeof identity.documentToken !== "string" || identity.documentToken.length === 0) {
      throw new Error(`SF3 proof observer did not bind the expected committed game document at ${safeDesktopUrl(identity?.href)}`);
    }
    const context = Object.freeze({
      frameId,
      loaderId,
      installationToken: expected.proofDocumentToken,
      documentToken: identity.documentToken,
      href: identity.href,
    });
    return Object.freeze({
      ...context,
      evaluate: createBoundSf3Evaluator(evaluate, context),
    });
  }
  throw new Error("SF3 proof CDP frame did not commit the loader returned by its first game navigation");
}

function safeLiveForError(live) {
  if (live === null || typeof live !== "object" || live.page === null || typeof live.page !== "object") return live;
  return { ...live, page: { ...live.page, href: safeDesktopUrl(live.page.href) } };
}


export async function installSf3ProofInstrumentation(page, expected) {
  const proofDocumentToken = randomUUID();
  await page.send("Page.enable");
  const installation = await page.send("Page.addScriptToEvaluateOnNewDocument", {
    source: `window.__tkrSf3ProofInstallationToken = ${JSON.stringify(proofDocumentToken)};
      const documentTokenBytes = new Uint8Array(16);
      crypto.getRandomValues(documentTokenBytes);
      window.__tkrSf3ProofDocumentToken = [...documentTokenBytes]
        .map(byte => byte.toString(16).padStart(2, "0")).join("");
      (${installWasmProvenance.toString()})("page");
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
              const rms = Math.sqrt(sum / samples.length);
              const profileBins = 16;
              const normalizedRmsProfile = Array.from({ length: profileBins }, (_, bin) => {
                const start = Math.floor(bin * samples.length / profileBins);
                const end = Math.floor((bin + 1) * samples.length / profileBins);
                let energy = 0;
                for (let index = start; index < end; index += 1) energy += samples[index] * samples[index];
                return Math.sqrt(energy / (end - start)) / (rms || 1);
              });
              const pcmSha256Promise = crypto.subtle.digest("SHA-256", samples.buffer).then(digest =>
                [...new Uint8Array(digest)].map(byte => byte.toString(16).padStart(2, "0")).join(""));
              void pcmSha256Promise.then(pcmSha256 => window.__desktopSf3AudioWindows.push({
                phase: message.phase, startFrame: message.startFrame, endFrame: message.endFrame,
                phaseOriginFrame: message.phaseOriginFrame, phaseOffsetFrames: message.phaseOffsetFrames,
                loopFrames: message.loopFrames,
                frames: message.capturedFrames, sampleRate: message.sampleRate, channelCount: message.channelCount,
                complete: message.complete, contiguous: message.contiguous, noCompetingVoice: message.noCompetingVoice,
                peak, rms, normalizedRmsProfile, pcmSha256,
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
  if (typeof installation.identifier !== "string" || installation.identifier.length === 0) {
    throw new Error("CDP did not acknowledge installation of the pre-navigation SF3 observer");
  }
  return proofDocumentToken;
}

export async function probeSf3Production(page, rawEvaluate, sleep, expected) {
  const proofDocumentContext = expected.proofDocumentContext;
  if (proofDocumentContext === null || typeof proofDocumentContext !== "object") {
    throw new Error("desktop SF3 production evidence is missing its first committed game-document binding");
  }
  const evaluate = proofDocumentContext.evaluate ?? createBoundSf3Evaluator(rawEvaluate, proofDocumentContext);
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
  let proofDocumentReady = false;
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
        page: {
          href: window.location.href,
          documentToken: window.__tkrSf3ProofDocumentToken ?? null,
          installationToken: window.__tkrSf3ProofInstallationToken ?? null,
          visibilityState: document.visibilityState,
          hasFocus: document.hasFocus(),
          startupTrace: window.__tkrStartupTrace ?? null,
          startupProgress: window.__tkrStartupProgress ?? null,
        },
      };
    })()`);
    proofDocumentReady = live.page?.documentToken === proofDocumentContext.documentToken
      && live.page.installationToken === proofDocumentContext.installationToken
      && live.page.href === expected.expectedPageUrl
      && hasReadyDesktopStatus(live.live, live.page.startupTrace, expected.expectedPackageSha256, true);
    if (proofDocumentReady && live.graph !== null && (expected.missingBankControl || live.bank !== null) && live.play !== null) break;
    await sleep(50);
  }
  const missingBankControl = expected.missingBankControl === true;
  if (!proofDocumentReady || live?.graph === null || (!missingBankControl && live?.bank === null) || live?.play === null) {
    throw new Error(`desktop packaged game did not reach the production audio graph on its instrumented first page: ${JSON.stringify(safeLiveForError(live))}`);
  }
  if ((!missingBankControl && (live.bank.asset !== expected.bankAsset || live.bank.kind !== "soundfont.set"))
    || live.play.kind !== "media.play" || live.play.asset !== expected.midiAsset || live.play.track !== "music"
    || !Number.isSafeInteger(live.play.voice) || !Number.isSafeInteger(live.play.cueId)) {
    throw new Error(`desktop game did not select and play its packaged music assets: ${JSON.stringify({ bank: live.bank, play: live.play })}`);
  }
  if (live.workletUrl !== "app://player/apps/desktop/audio-worklet.js"
    || live.servedWorkletUrl !== expected.proofWorkletUrl) {
    throw new Error(`desktop audio did not request the canonical worklet and serve its isolated proof copy: ${JSON.stringify(safeLiveForError(live))}`);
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
    if (!held) throw new Error("desktop missing-bank session cannot hold game simulation for its diagnostic render milestone");
    const bankEvidence = await evaluate(`new Promise((resolve, reject) => {
      const graph = window.__desktopSf3Graph;
      const node = graph.node;
      const deadline = Date.now() + 15_000;
      let timer;
      let onMessage;
      let settled = false;
      const fail = error => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        if (onMessage !== undefined) node.port.removeEventListener("message", onMessage);
        window.__desktopSf3CaptureHold = false;
        window.__desktopSf3RestoreAdvance?.();
        reject(error instanceof Error ? error.message : String(error));
      };
      const summarizeRequest = async request => {
        const bytes = request.bytes instanceof Uint8Array ? request.bytes : null;
        const digest = bytes === null ? null : await crypto.subtle.digest("SHA-256", bytes);
        const sha256 = digest === null ? null
          : [...new Uint8Array(digest)].map(byte => byte.toString(16).padStart(2, "0")).join("");
        const byteLength = bytes?.byteLength ?? null;
        return {
          bank: request.bank, bankSha: request.bankSha, requestOrder: request.requestOrder, order: request.order,
          byteLength, unknownBytes: bytes === null || request.unknownBytes || request.byteLength !== byteLength, sha256,
        };
      };
      const inspect = () => {
        if (settled) return;
        const messages = window.__desktopSf3WorkletMessages ?? [];
        const cues = window.__desktopSf3Cues ?? [];
        const midi = messages.find(message => message.kind === "tkr.desktop.proof.midi"
          && message.asset === ${JSON.stringify(expected.midiAsset)});
        const ready = midi === undefined ? undefined : messages.find(message =>
          message.kind === "tkr.desktop.proof.ready" && message.voice === midi.voice);
        const play = midi === undefined ? undefined : messages.find(message =>
          message.kind === "tkr.desktop.proof.play-event" && message.action === "play" && message.voice === midi.voice);
        const cue = play === undefined ? undefined : cues.find(item =>
          item.kind === "media.play" && item.cueId === play.cue && item.track === "music"
          && item.asset === midi.asset);
        if (midi === undefined || ready === undefined || play === undefined || cue === undefined) {
          if (Date.now() >= deadline) {
            fail(new Error("missing-bank control did not reach a selected MIDI voice and game-cue diagnostic milestone: "
              + JSON.stringify({ midi, ready, play, cues })));
          } else {
            setTimeout(inspect, 25);
          }
          return;
        }
        const loopFrames = Math.floor((ready.lengthTicks * graph.context.sampleRate + 30) / 60);
        const sourceOffsetFrames = Number.isFinite(play.positionTicks) && play.positionTicks >= 0 && loopFrames > 0
          ? Math.floor(play.positionTicks * graph.context.sampleRate / 60) % loopFrames : null;
        const ordered = midi.requestOrder < midi.order && midi.order < ready.order
          && ready.requestOrder === midi.requestOrder && ready.order < play.order
          && Number.isSafeInteger(sourceOffsetFrames)
          && play.voice === midi.voice && play.track === "music" && play.asset === midi.asset
          && play.loop === true && play.cue === cue.cueId
          && cue.track === "music" && cue.asset === midi.asset && Number.isSafeInteger(cue.voice);
        if (!ordered) {
          fail(new Error("missing-bank diagnostic did not preserve ordered selected-voice MIDI ready, play, and game-cue identity: "
            + JSON.stringify({ midi, ready, play, cue })));
          return;
        }
        onMessage = async ({ data }) => {
          if (data?.kind === "tkr.desktop.proof.capture-error" && data.phase === "active") {
            fail(new Error("missing-bank worklet rejected the full-loop diagnostic capture: " + data.reason));
            return;
          }
          if (data?.kind !== "tkr.desktop.proof.audio-window" || data.phase !== "active" || settled) return;
          node.port.removeEventListener("message", onMessage);
          try {
            const captured = data.samples instanceof Float32Array ? data.samples : null;
            if (captured === null) throw new Error("missing-bank diagnostic capture had no PCM bytes");
            let peak = 0;
            let sum = 0;
            for (const value of captured) { peak = Math.max(peak, Math.abs(value)); sum += value * value; }
            const digest = await crypto.subtle.digest("SHA-256", captured.buffer);
            const pcmSha256 = [...new Uint8Array(digest)].map(byte => byte.toString(16).padStart(2, "0")).join("");
            const trace = window.__desktopSf3WorkletMessages ?? [];
            const requests = await Promise.all(trace.filter(message => message.kind === "tkr.desktop.proof.bank")
              .map(summarizeRequest));
            const requestByOrder = new Map(requests.map(request => [request.requestOrder, request]));
            const acceptances = trace.filter(message => message.kind === "tkr.desktop.proof.bank-accepted").map(message => {
              const request = requestByOrder.get(message.requestOrder);
              return {
                bank: message.bank, requestOrder: message.requestOrder, installed: message.installed, order: message.order,
                requestBankId: request?.bank?.id ?? null, requestEventOrder: request?.order ?? null,
                requestSha256: request?.sha256 ?? null, requestUnknownBytes: request?.unknownBytes ?? true,
              };
            });
            const uncorrelatedInstalled = acceptances.some(acceptance => acceptance.installed === true
              && (acceptance.requestOrder === null || acceptance.requestBankId !== acceptance.bank?.id
                || acceptance.requestUnknownBytes === true || acceptance.requestEventOrder === null
                || acceptance.requestEventOrder >= acceptance.order));
            const expectedBankInstalled = acceptances.some(acceptance => acceptance.installed === true
              && acceptance.bank?.id === ${JSON.stringify(expected.bankAsset)}
              && acceptance.requestSha256 === ${JSON.stringify(expected.bankSha256)});
            const unresolvedExpectedBank = acceptances.some(acceptance => acceptance.installed === true
              && acceptance.bank?.id === ${JSON.stringify(expected.bankAsset)}
              && (acceptance.requestSha256 === null || acceptance.requestUnknownBytes === true));
            const expectedGameBankAbsent = !expectedBankInstalled && !unresolvedExpectedBank && !uncorrelatedInstalled;
            const diagnostic = {
              phase: data.phase, startFrame: data.startFrame, endFrame: data.endFrame,
              phaseOriginFrame: data.phaseOriginFrame, phaseOffsetFrames: data.phaseOffsetFrames, loopFrames: data.loopFrames,
              phaseAligned: data.phaseOffsetFrames === sourceOffsetFrames
                && Number.isSafeInteger(data.phaseOriginFrame) && Number.isSafeInteger(data.startFrame)
                && data.startFrame >= data.phaseOriginFrame && Number.isSafeInteger(loopFrames) && loopFrames > 0
                && (data.startFrame - data.phaseOriginFrame + sourceOffsetFrames) % loopFrames === 0,
              frames: data.capturedFrames, sampleRate: data.sampleRate, channelCount: data.channelCount,
              complete: data.complete, contiguous: data.contiguous, noCompetingVoice: data.noCompetingVoice,
              peak, rms: Math.sqrt(sum / captured.length), pcmSha256,
            };
            settled = true;
            clearTimeout(timer);
            resolve({
              milestone: { midi: { asset: midi.asset, track: midi.track, voice: midi.voice, requestOrder: midi.requestOrder },
                ready, play, cue },
              diagnostic, requests, acceptances, traceComplete: true, traceCorrelated: !uncorrelatedInstalled,
              expectedBankAsset: ${JSON.stringify(expected.bankAsset)},
              expectedBankSha256: ${JSON.stringify(expected.bankSha256)},
              expectedGameBankAbsent,
            });
          } catch (error) {
            fail(error);
          }
        };
        node.port.addEventListener("message", onMessage);
        node.port.postMessage({ kind: "tkr.desktop.proof.capture-window", phase: "active", voice: play.voice,
          frames: loopFrames, loopFrames });
      };
      timer = setTimeout(() => fail(new Error("missing-bank selected-voice diagnostic capture timed out")), 30_000);
      inspect();
    })`);
    await evaluate(`(() => {
      window.__desktopSf3CaptureHold = false;
      window.__desktopSf3RestoreAdvance?.();
    })()`);
    if (bankEvidence.traceComplete !== true || bankEvidence.traceCorrelated !== true
      || bankEvidence.expectedGameBankAbsent !== true || bankEvidence.diagnostic?.complete !== true
      || bankEvidence.diagnostic?.contiguous !== true || bankEvidence.diagnostic?.noCompetingVoice !== true
      || bankEvidence.diagnostic?.phaseAligned !== true
      || bankEvidence.diagnostic?.frames !== bankEvidence.diagnostic?.loopFrames
      || bankEvidence.diagnostic?.endFrame - bankEvidence.diagnostic?.startFrame !== bankEvidence.diagnostic?.loopFrames) {
      throw new Error(`live missing-bank negative control did not prove the full correlated request/acceptance trace through a full-loop diagnostic milestone: ${JSON.stringify(bankEvidence)}`);
    }
    await evaluate("true");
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
      return { ...fields, sha256, unknownBytes: !known || record.unknownBytes || record.byteLength !== bytes.byteLength };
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
          const ordered = bankEvidence.requestOrder < bankEvidence.order
            && bankEvidence.order < acceptedBank.order
            && acceptedBank.requestOrder === bankEvidence.requestOrder && acceptedBank.installed === true
            && acceptedBank.order < midiEvidence.requestOrder
            && midiEvidence.bankAtLoad?.id === bankEvidence.bank?.id
            && midiEvidence.bankRequestOrderAtLoad === bankEvidence.requestOrder
            && midiEvidence.bankShaAtLoad === bankEvidence.bankSha
            && midiEvidence.bankBytesMatchRequestAtLoad === true
            && midiEvidence.requestOrder < midiEvidence.order && midiEvidence.order < ready.order
            && ready.requestOrder === midiEvidence.requestOrder && ready.order < play.order;
          const sameGameMusic = midiEvidence.track === "music" && cue.track === midiEvidence.track
            && cue.asset === midiEvidence.asset && Number.isSafeInteger(cue.voice)
            && cue.cueId === play.cue && play.voice === midiEvidence.voice
            && Number.isFinite(play.positionTicks) && play.positionTicks >= 0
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
    const loopFrames = Math.floor((${JSON.stringify(received.ready.lengthTicks)} * window.__desktopSf3Graph.context.sampleRate + 30) / 60);
    const frames = loopFrames;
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
      const timer = setTimeout(() => { node.port.removeEventListener("message", onMessage); fail(new Error(\`full-loop \${phase} render capture timed out\`)); }, 20_000);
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
      node.port.postMessage({ kind: "tkr.desktop.proof.capture-window", phase, voice, frames, loopFrames });
    });
    try {
      const active = await capture("active");
      await waitForVolume(0);
      const muted = await capture("muted");
      await waitForVolume(volume);
      const recovered = await capture("recovered");
      resolve({ voice, volume, frames, loopFrames, active, muted, recovered });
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
  const expectedPhaseOffsetFrames = Number.isFinite(received.play.positionTicks)
    ? Math.floor(received.play.positionTicks * output.sampleRate / 60) % windows.loopFrames : null;
  const phaseAligned = [output, muted, recovered].every((window) => window.loopFrames === windows.loopFrames
    && Number.isSafeInteger(window.phaseOriginFrame) && window.phaseOriginFrame === output.phaseOriginFrame
    && window.phaseOffsetFrames === expectedPhaseOffsetFrames
    && window.phaseOffsetFrames === output.phaseOffsetFrames && Number.isSafeInteger(window.startFrame)
    && window.startFrame >= window.phaseOriginFrame && Number.isSafeInteger(window.phaseOffsetFrames)
    && (window.startFrame - window.phaseOriginFrame + window.phaseOffsetFrames) % windows.loopFrames === 0);
  const alignedWindows = phaseAligned && [output, muted, recovered].every((window) => window.complete && window.contiguous
    && window.noCompetingVoice && window.frames === windows.frames && window.sampleRate === live.graph.sampleRate
    && window.endFrame - window.startFrame === windows.frames && window.frames === window.loopFrames);
  if (!alignedWindows || output.peak <= 1e-5 || output.rms <= 1e-6
    || muted.rms >= output.rms * 0.05 || recovered.rms <= output.rms * 0.5) {
    throw new Error(`desktop worklet did not produce complete phase-aligned isolated active/muted/recovered loop output: ${JSON.stringify({ windows, alignedWindows })}`);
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
  await evaluate("true");
  return {
    gameBank: live.bank.asset,
    midiAsset: live.play.asset,
    tick: live.live.tick,
    runtimePage: live.page,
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
    phaseAligned,
    alignedWindows,
    csp: security.csp,
    inlineScriptBlocked: security.inlineScriptBlocked,
    javascriptEvalBlocked: security.javascriptEvalBlocked,
    decoderFromBundledPlayer: security.runtimeDecoder.page.length > 0 && security.runtimeDecoder.worklet.length > 0,
    syntheticProbeProcessorAbsent: security.noSyntheticProbeProcessor,
    externalScripts: security.externalScripts,
    runtimeDecoder: security.runtimeDecoder,
    provenanceGate: "ordered bank request/accept, bank-bound full-loop MIDI load/ready/cue/play, approved decoder runtime bytes/callers, and phase-aligned full-loop active/muted/recovered render windows",
  };
}
