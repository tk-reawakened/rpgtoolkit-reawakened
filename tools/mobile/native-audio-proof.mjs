import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { readFileSync, writeFileSync } from "node:fs";
import { installWasmProvenance } from "@tk-reawakened/runner-web/testing";
import { assetKey } from "@tk-reawakened/core";

const captureAppId = "com.tkreawakened.audiocapture";
const approvedDecoderHash = readFileSync(new URL("../../packages/runner-web/test/approved-decoder-wasm.sha256", import.meta.url), "utf8").trim();
const wasmMagic = [0x00, 0x61, 0x73, 0x6d];

function readApkMember(apkPath, member) {
  const entries = execFileSync("unzip", ["-Z1", apkPath], { encoding: "utf8" }).split(/\r?\n/);
  if (!entries.includes(member)) return null;
  return execFileSync("unzip", ["-p", apkPath, member], { maxBuffer: 16 * 1024 * 1024 });
}

/**
 * Verify a proof-only instrumented worklet: the packaged bytes must be the recorded instrumented digest, and removing
 * the recorded prefix must reproduce the recorded unmodified digest exactly. This proves the prefix is additive; it
 * does not claim the running worklet is byte-identical to the shipped one.
 */
export function verifyInstrumentedWorklet(bytes, manifest) {
  const hash = (value) => createHash("sha256").update(value).digest("hex");
  if (!(manifest.prefixBytes >= 0) || manifest.prefixBytes >= bytes.length) {
    return { ok: false, reason: `instrumented manifest prefix is unusable: ${JSON.stringify(manifest)}` };
  }
  const recovered = bytes.subarray(manifest.prefixBytes);
  const recoveredSha256 = hash(recovered);
  if (hash(bytes) !== manifest.instrumentedSha256) {
    return { ok: false, reason: `packaged worklet is not the recorded instrumented artifact: ${hash(bytes)} != ${manifest.instrumentedSha256}` };
  }
  if (recoveredSha256 !== manifest.unmodifiedSha256) {
    return { ok: false, reason: `stripping the prefix did not recover the production worklet: ${recoveredSha256} != ${manifest.unmodifiedSha256}` };
  }
  return { ok: true, recoveredSha256, instrumentedSha256: manifest.instrumentedSha256 };
}

/** The proof-only provenance manifest packaged in an instrumented APK, or null. */
export function provenanceManifestFromApk(apkPath) {
  const bytes = readApkMember(apkPath, "assets/public/apps/mobile/audio-worklet.provenance.json");
  return bytes === null ? null : JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(bytes));
}

/** Digest of the packaged worklet in an APK, for build-parity checks against the uninstrumented artifact. */
export function workletDigestFromApk(apkPath) {
  const bytes = readApkMember(apkPath, "assets/public/apps/mobile/audio-worklet.js");
  if (bytes === null) return null;
  return createHash("sha256").update(bytes).digest("hex");
}

function mobileWorkletFromApk(apkPath) {
  const member = "assets/public/apps/mobile/audio-worklet.js";
  const members = execFileSync("unzip", ["-Z1", apkPath], { encoding: "utf8" })
    .split(/\r?\n/)
    .filter((path) => path === member);
  if (members.length !== 1) throw new Error(`expected exactly one ${member} in installed player APK, found ${members.length}`);
  const bytes = execFileSync("unzip", ["-p", apkPath, member], { maxBuffer: 16 * 1024 * 1024 });
  if (bytes.length === 0) throw new Error(`installed player APK contains an empty ${member}`);
  const source = new TextDecoder("utf-8", { fatal: true }).decode(bytes);
  const manifestBytes = readApkMember(apkPath, "assets/public/apps/mobile/audio-worklet.provenance.json");
  return {
    member,
    source,
    bytes,
    sha256: createHash("sha256").update(bytes).digest("hex"),
    provenanceManifest: manifestBytes === null ? null : JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(manifestBytes)),
  };
}

export async function installMobileWasmProvenance(page, {
  apkPath,
  apkSha256,
  expectedBankSha256,
  expectedMidiSha256,
  expectedMidiAsset,
}) {
  const workletAsset = mobileWorkletFromApk(apkPath);
  const midiAssetKey = assetKey(expectedMidiAsset);
  const rawWasmResponses = [];
  const responseReadFailures = [];
  const scans = [];
  const context = page.context();
  const instrumentedWorklet = `(${installWasmProvenance.toString()})("worklet");\n${workletAsset.source}`;
  const interception = { origin: "cdp-fetch", enabled: false, requests: [], fulfilled: 0, errors: [], skipped: workletAsset.provenanceManifest !== null };
  let cdp = null;
  if (workletAsset.provenanceManifest === null) try {
    cdp = await context.newCDPSession(page);
    await cdp.send("Fetch.enable", { patterns: [{ urlPattern: "*audio-worklet.js*", requestStage: "Request" }] });
    interception.enabled = true;
    cdp.on("Fetch.requestPaused", (event) => {
      let path = event.request.url;
      try { path = new URL(event.request.url, "https://localhost/").pathname; } catch { /* keep raw */ }
      interception.requests.push(path);
      if (path !== "/apps/mobile/audio-worklet.js") {
        void cdp.send("Fetch.continueRequest", { requestId: event.requestId }).catch(() => {});
        return;
      }
      void cdp.send("Fetch.fulfillRequest", {
        requestId: event.requestId,
        responseCode: 200,
        responseHeaders: [{ name: "Content-Type", value: "text/javascript; charset=utf-8" }],
        body: Buffer.from(instrumentedWorklet, "utf8").toString("base64"),
      }).then(() => { interception.fulfilled += 1; }).catch((error) => {
        interception.errors.push(String(error));
        return cdp.send("Fetch.continueRequest", { requestId: event.requestId }).catch(() => {});
      });
    });
  } catch (error) {
    interception.errors.push(String(error));
  }
  await context.addInitScript(installWasmProvenance, "page");
  await context.addInitScript(() => {
    const OriginalAudioContext = window.AudioContext;
    if (typeof OriginalAudioContext !== "function") throw new Error("AudioContext is unavailable for mobile provenance instrumentation");
    window.AudioContext = class extends OriginalAudioContext {
      constructor(...args) {
        super(...args);
        window.__tkrMobileAudioContext = this;
      }
    };
  });
  await context.addInitScript((fixtureMidiKey) => {
    const normalize = (value) => String(value).replaceAll("\\", "/").replace(/^\/+/, "").toLowerCase();
    const NativeNode = window.AudioWorkletNode;
    if (typeof NativeNode !== "function") throw new Error("AudioWorkletNode is unavailable for mobile cue capture");
    window.__tkrMobileOutputRecords = [];
    window.__tkrMobileWorkletProcessors = 0;
    window.__tkrMobilePendingCuePlay = false;
    window.__tkrMobileReleaseFixtureCue = null;
    window.__tkrMobileOutputGates = [];
    window.__tkrMobileAudioNodeAttempts = [];
    window.AudioWorkletNode = class extends NativeNode {
      constructor(context, name, options) {
        try {
          super(context, name, options);
        } catch (error) {
          if (window.__tkrMobileAudioNodeAttempts.length < 32) {
            window.__tkrMobileAudioNodeAttempts.push({ name, status: "failed", error: String(error) });
          }
          throw error;
        }
        if (window.__tkrMobileAudioNodeAttempts.length < 32) {
          window.__tkrMobileAudioNodeAttempts.push({ name, status: "created", contextState: context.state });
        }
        if (name !== "tkr-pcm-processor") return;
        const processorId = (window.__tkrMobileWorkletProcessors += 1);
        let sequence = 0;
        const record = (entry) => {
          const records = window.__tkrMobileOutputRecords;
          if (records.length >= 512) return null;
          const stored = { processorId, seq: ++sequence, atEpochMs: Date.now(), ...entry };
          records.push(stored);
          return stored;
        };
        this.port.addEventListener("message", (event) => {
          const data = event.data;
          if (data === null || typeof data !== "object" || typeof data.kind !== "string") return;
          record({
            direction: "in",
            kind: data.kind,
            voice: data.voice ?? null,
            lengthTicks: data.lengthTicks ?? null,
            bankSha: data.bankSha ?? null,
            code: data.code ?? null,
          });
        });
        const gate = context.createGain();
        gate.gain.value = 1;
        window.__tkrMobileOutputGates.push(gate);
        const analyser = context.createAnalyser();
        analyser.fftSize = 2048;
        const meterSink = context.createGain();
        meterSink.gain.value = 0;
        analyser.connect(meterSink);
        meterSink.connect(context.destination);
        const meterBuffer = new Float32Array(analyser.fftSize);
        window.__tkrMobileCueMeter = () => {
          analyser.getFloatTimeDomainData(meterBuffer);
          let peak = 0;
          for (const sample of meterBuffer) {
            const magnitude = sample < 0 ? -sample : sample;
            if (magnitude > peak) peak = magnitude;
          }
          return peak;
        };
        const nativeConnect = this.connect.bind(this);
        let connectedToDestination = false;
        this.connect = (destination, ...args) => {
          if (destination === context.destination) {
            if (!connectedToDestination) {
              nativeConnect(gate, ...args);
              nativeConnect(analyser);
              gate.connect(destination);
              connectedToDestination = true;
            }
            return destination;
          }
          return nativeConnect(destination, ...args);
        };
        const nativePost = this.port.postMessage.bind(this.port);
        let fixtureVoice = null;
        let heldPlay = null;
        this.port.postMessage = (message, ...transfer) => {
          const payload = message?.kind === "message" ? message.message : message;
          if (payload !== null && typeof payload === "object" && typeof payload.kind === "string") {
            const entry = { direction: "out", kind: payload.kind };
            for (const key of ["asset", "voice", "track", "cue", "loop", "bankSha"]) {
              if (payload[key] !== undefined) entry[key] = payload[key];
            }
            if (payload.kind === "load") {
              entry.dataBytes = payload.data?.byteLength ?? null;
              if (payload.data instanceof Uint8Array && payload.data.length <= 4096) entry.bytes = Array.from(payload.data);
            }
            const stored = record(entry);
            if (payload?.kind === "play" && fixtureVoice !== null && payload.voice === fixtureVoice) {
              const firstHeld = heldPlay === null;
              if (!firstHeld) throw new Error("fixture MIDI cue play was posted more than once before capture");
              heldPlay = { message, transfer, record: stored };
              window.__tkrMobilePendingCuePlay = true;
              window.__tkrMobileReleaseFixtureCue = () => {
                if (heldPlay === null) throw new Error("fixture MIDI cue play is not pending");
                const pending = heldPlay;
                heldPlay = null;
                window.__tkrMobilePendingCuePlay = false;
                window.__tkrMobileReleaseFixtureCue = null;
                if (pending.record !== null) pending.record.atEpochMs = Date.now();
                nativePost(pending.message, ...pending.transfer);
              };
              return;
            }
          }
          if (payload?.kind === "load" && normalize(payload.asset) === fixtureMidiKey) fixtureVoice = payload.voice;
          nativePost(message, ...transfer);
        };
      }
    };
  }, midiAssetKey);
  const onResponse = (response) => {
    scans.push((async () => {
      try {
        const body = await response.body();
        const contentType = response.headers()["content-type"]?.toLowerCase() ?? "";
        const beginsWithWasm = body.length >= 4 && wasmMagic.every((byte, index) => body[index] === byte);
        if (contentType.includes("application/wasm") || beginsWithWasm) rawWasmResponses.push(response.url());
      } catch (error) {
        responseReadFailures.push(`${response.url()}: ${String(error)}`);
      }
    })());
  };
  context.on("response", onResponse);
  await page.reload();
  return {
    async collect() {
      await page.waitForTimeout(100);
      await Promise.all(scans);
      if (responseReadFailures.length > 0) throw new Error(`runtime response scan failed closed: ${JSON.stringify(responseReadFailures)}`);
      if (rawWasmResponses.length > 0) throw new Error(`runtime Wasm download response detected: ${JSON.stringify(rawWasmResponses)}`);
      const observed = await page.evaluate(async () => {
        const provenance = window.__tkrWasmProvenance;
        if (provenance === undefined) throw new Error("page Wasm provenance hook did not install");
        await provenance.flush();
        const hash = async (bytes) => {
          const digest = await crypto.subtle.digest("SHA-256", bytes);
          return [...new Uint8Array(digest)].map((byte) => byte.toString(16).padStart(2, "0")).join("");
        };
        const pageUses = await Promise.all(provenance.uses.map(async (use) => ({
          operation: String(use.operation ?? ""),
          source: String(use.source ?? ""),
          byteLength: use.byteLength ?? null,
          sha256: use.sha256 ?? (use.bytes instanceof Uint8Array ? await hash(use.bytes) : null),
          unknownBytes: use.unknownBytes === true,
          negativeControl: use.negativeControl === true,
        })));
        const records = [];
        for (const entry of window.__tkrMobileOutputRecords ?? []) {
          const copy = { ...entry };
          if (Array.isArray(entry.bytes)) {
            copy.midiSha256 = await hash(new Uint8Array(entry.bytes));
            delete copy.bytes;
          }
          records.push(copy);
        }
        const audioContext = window.__tkrMobileAudioContext;
        if (audioContext === undefined) throw new Error("the mobile player's AudioContext was not observed");
        let probe;
        try {
          probe = new AudioWorkletNode(audioContext, "tkr-wasm-source-probe");
        } catch (probeError) {
          return {
            session: { timeOrigin: performance.timeOrigin, tick: window.__mobile?.tick ?? -1, board: window.__mobile?.board ?? null },
            processors: window.__tkrMobileWorkletProcessors ?? 0,
            records,
            pageUses,
            workletUses: [],
            probeError: String(probeError),
            workletLoads: (provenance.workletLoads ?? []).map((load) => ({ url: String(load.url), error: load.error === null ? null : String(load.error) })),
          };
        }
        const mute = audioContext.createGain();
        mute.gain.value = 0;
        probe.connect(mute);
        mute.connect(audioContext.destination);
        let timer;
        const rawWorkletUses = await new Promise((resolve, reject) => {
          timer = setTimeout(() => reject(new Error("mobile AudioWorklet provenance response timed out")), 10_000);
          probe.port.onmessage = ({ data }) => {
            if (Array.isArray(data)) resolve(data);
          };
          probe.port.postMessage("sources");
        }).finally(() => clearTimeout(timer));
        probe.disconnect();
        mute.disconnect();
        const workletUses = await Promise.all(rawWorkletUses.map(async (use) => {
          const bytes = use.bytes instanceof Uint8Array ? use.bytes : null;
          return {
            operation: String(use.operation ?? ""),
            source: String(use.source ?? ""),
            byteLength: bytes?.byteLength ?? null,
            sha256: bytes === null ? null : await hash(bytes),
            unknownBytes: bytes === null || use.unknownBytes === true,
            negativeControl: use.negativeControl === true,
          };
        }));
        return {
          session: { timeOrigin: performance.timeOrigin, tick: window.__mobile?.tick ?? -1, board: window.__mobile?.board ?? null },
          processors: window.__tkrMobileWorkletProcessors ?? 0,
          nodeAttempts: window.__tkrMobileAudioNodeAttempts ?? [],
          contextState: window.__tkrMobileAudioContext?.state ?? null,
          records,
          pageUses,
          workletUses,
          workletLoads: (provenance.workletLoads ?? []).map((load) => ({ url: String(load.url), error: load.error === null ? null : String(load.error) })),
        };
      });
      const workletLoads = selectShippedWorkletLoads(observed.workletLoads);
      if (observed.processors < 1) {
        throw new Error(`the shipped page created no production PCM worklet: ${JSON.stringify({
          nodeAttempts: observed.nodeAttempts,
          contextState: observed.contextState,
          workletLoads,
        })}`);
      }
      if (workletLoads.length !== 1 || workletLoads[0].error !== null) {
        throw new Error(`expected a successful load of the exact shipped mobile worklet: ${JSON.stringify(workletLoads)}`);
      }
      const pageRuntimeUses = observed.pageUses.filter((use) => !use.negativeControl);
      const unknownPageUses = pageRuntimeUses.filter((use) => use.unknownBytes || use.sha256 === null);
      if (unknownPageUses.length > 0) throw new Error(`unknown page Wasm source failed closed: ${JSON.stringify(unknownPageUses)}`);
      if (pageRuntimeUses.some((use) => use.sha256 !== approvedDecoderHash)) {
        throw new Error(`page runtime Wasm differed from approved decoder: ${JSON.stringify(pageRuntimeUses)}`);
      }
      const cue = selectExactCue(observed.records, {
        expectedBankSha256,
        expectedMidiSha256,
        expectedMidiAsset: midiAssetKey,
      });
      const plays = observed.records
        .filter((record) => record.direction === "out" && record.kind === "play")
        .map(({ processorId, seq, voice, track, cue: cueId, loop, atEpochMs }) => ({
          processorId, order: seq, voice, track, cue: cueId ?? null, loop: loop === true, playedAtEpochMs: atEpochMs,
        }));
      const controls = observed.records
        .filter((record) => (record.direction === "out" && ["stop", "pause", "resume", "setLoop"].includes(record.kind))
          || (record.direction === "in" && record.kind === "ended"))
        .map(({ processorId, seq, voice, kind, atEpochMs }) => ({ processorId, order: seq, voice, kind, atEpochMs }));
      const workletRuntimeUses = observed.workletUses.filter((use) => !use.negativeControl);
      if (workletRuntimeUses.length === 0) {
        throw new Error(`the SF3 session did not instantiate Wasm inside the mobile AudioWorklet: ${JSON.stringify({
          probeError: observed.probeError ?? null,
          interception,
          workletLoads,
        })}`);
      }
      if (workletRuntimeUses.some((use) => use.unknownBytes || use.sha256 !== approvedDecoderHash || !use.source.includes("audio-worklet.js"))) {
        throw new Error(`mobile AudioWorklet Wasm provenance does not match the approved decoder: ${JSON.stringify(workletRuntimeUses)}`);
      }
      if (workletAsset.provenanceManifest === null) {
        if (interception.fulfilled !== 1) {
          throw new Error(`the packaged worklet was not served with instrumentation exactly once: ${JSON.stringify(interception)}`);
        }
      } else {
        const verified = verifyInstrumentedWorklet(workletAsset.bytes, workletAsset.provenanceManifest);
        if (!verified.ok) throw new Error(`proof-only worklet instrumentation is not additive: ${verified.reason}`);
      }
      const evidence = {
        session: observed.session,
        expectedDecoderSha256: approvedDecoderHash,
        workletUrl: workletLoads[0].url,
        workletLoads,
        workletAsset: {
          apkSha256,
          member: workletAsset.member,
          sha256: workletAsset.sha256,
          provenanceArtifact: workletAsset.provenanceManifest === null ? null : {
            artifact: workletAsset.provenanceManifest.artifact,
            note: workletAsset.provenanceManifest.note,
            prefixBytes: workletAsset.provenanceManifest.prefixBytes,
            unmodifiedSha256: workletAsset.provenanceManifest.unmodifiedSha256,
            instrumentedSha256: workletAsset.provenanceManifest.instrumentedSha256,
            recoveredSha256: workletAsset.provenanceManifest.recoveredSha256,
            runningWorkletByteIdenticalToShipped: false,
          },
        },
        pageRuntimeUses,
        workletRuntimeUses,
        workletInstrumentation: interception,
        audioEvents: { plays, controls },
        cuePlayback: cue,
      };
      return {
        ...evidence,
        rawWasmResponses,
        responseReadFailures,
      };
    },
    async dispose() {
      context.off("response", onResponse);
      if (cdp !== null) {
        await cdp.send("Fetch.disable").catch(() => {});
        await cdp.detach().catch(() => {});
        cdp = null;
      }
    },
  };
}

/**
 * Decide whether the native capture proved the isolated SF3 cue. The meaningful contract is a non-silent
 * positive window contrasted with an exactly silent muted window; a sample-count density floor would only
 * encode how busy one bank happens to be, so it is not used.
 */
export function classifyCueCapture({ positive, muted, minFrames = 24_000 }) {
  if (!(positive.frames >= minFrames)) return { ok: false, reason: `positive window too short: ${JSON.stringify(positive)}` };
  if (!(positive.nonzeroSamples > 0) || !(positive.peakNormalized > 0) || !(positive.rmsNormalized > 0)) {
    return { ok: false, reason: `positive window silent: ${JSON.stringify(positive)}` };
  }
  if (!(positive.peakNormalized >= 1 / 32768)) {
    return { ok: false, reason: `positive window below one 16-bit step: ${JSON.stringify(positive)}` };
  }
  if (muted === undefined || muted === null) return { ok: false, reason: "muted control missing" };
  if (!(muted.frames >= minFrames)) return { ok: false, reason: `muted window too short: ${JSON.stringify(muted)}` };
  if (muted.nonzeroSamples !== 0 || muted.peakNormalized !== 0 || muted.rmsNormalized !== 0) {
    return { ok: false, reason: `muted window not silent: ${JSON.stringify(muted)}` };
  }
  return { ok: true };
}

/**
 * The shipped page calls `AudioWorklet.addModule` with a root-relative URL, so provenance records that
 * relative string. Resolve every recorded URL against the page origin before matching the packaged module.
 */
export function selectShippedWorkletLoads(loads) {
  return loads.filter((load) => {
    try {
      return new URL(String(load.url), "https://localhost/").pathname === "/apps/mobile/audio-worklet.js";
    } catch {
      return false;
    }
  });
}

/**
 * Pick the exact SF3 cue the shipped page sent to its production PCM worklet. The chosen load must carry the
 * expected bank digest at voice readiness, the expected MIDI bytes, and be released only after that processor
 * reported the same voice ready. Records are the page→worklet messages the shipped sink forwarded.
 */
export function selectExactCue(records, { expectedBankSha256, expectedMidiSha256, expectedMidiAsset }) {
  const byProcessor = new Map();
  for (const record of records) {
    const list = byProcessor.get(record.processorId) ?? [];
    list.push(record);
    byProcessor.set(record.processorId, list);
  }
  for (const [processorId, list] of byProcessor) {
    const ordered = [...list].sort((left, right) => left.seq - right.seq);
    let bankSha = null;
    for (const record of ordered) {
      if (record.direction === "out" && record.kind === "setBank") {
        bankSha = record.bankSha ?? null;
        continue;
      }
      if (record.direction !== "out" || record.kind !== "load") continue;
      if (record.asset !== expectedMidiAsset || record.midiSha256 !== expectedMidiSha256) continue;
      if (bankSha !== expectedBankSha256) continue;
      const ready = ordered.find((entry) => entry.direction === "in" && entry.kind === "ready"
        && entry.voice === record.voice && entry.seq > record.seq);
      if (ready === undefined) continue;
      const play = ordered.find((entry) => entry.direction === "out" && entry.kind === "play"
        && entry.voice === record.voice && entry.seq > ready.seq);
      if (play === undefined) continue;
      return {
        processorId,
        midiAsset: record.asset,
        midiSha256: record.midiSha256,
        voice: record.voice,
        track: record.track ?? null,
        loop: play.loop === true,
        bankId: null,
        bankSha256: bankSha,
        bankBytesSha256: bankSha,
        bankAcceptedOrder: null,
        midiLoadOrder: record.seq,
        workletReadyOrder: ready.seq,
        playOrder: play.seq,
        playedAtEpochMs: play.atEpochMs,
      };
    }
  }
  throw new Error(`the shipped page did not send the exact fixture MIDI cue under the expected SF3 bank: ${JSON.stringify(records)}`);
}

function captureReport(runAdb) {
  const result = runAdb("shell", "run-as", captureAppId, "cat", "files/capture.json");
  if (result.status !== 0) return null;
  try {
    return JSON.parse(result.stdout);
  } catch (error) {
    throw new Error(`native capture report was unreadable: ${String(error)}; content=${result.stdout.slice(0, 500)}`);
  }
}

export function selectMediaProjectionControl(xml, playerAppLabel) {
  const nodes = xml.match(/<node\b[^>]*>/g) ?? [];
  const controls = [];
  for (const node of nodes) {
    if (node.match(/\bpackage="([^"]*)"/)?.[1] !== "com.android.systemui") continue;
    const text = node.match(/\btext="([^"]*)"/)?.[1] ?? "";
    const description = node.match(/\bcontent-desc="([^"]*)"/)?.[1] ?? "";
    const label = text || description;
    const isNext = /^Next$/i.test(label);
    const isStart = /^(Start now|Start recording|Start)$/i.test(label);
    const isPlayerTask = node.includes('clickable="true"') && label === playerAppLabel;
    if (!isNext && !isStart && !isPlayerTask) continue;
    const bounds = node.match(/\bbounds="\[(\d+),(\d+)\]\[(\d+),(\d+)\]"/);
    if (bounds === null) throw new Error(`MediaProjection control "${label}" has no bounds`);
    controls.push({
      x: Math.floor((Number(bounds[1]) + Number(bounds[3])) / 2),
      y: Math.floor((Number(bounds[2]) + Number(bounds[4])) / 2),
      label,
      action: isNext ? "next" : isPlayerTask ? "select-task" : "start",
    });
  }
  return controls.find((control) => control.action === "next")
    ?? controls.find((control) => control.action === "select-task")
    ?? controls.find((control) => control.action === "start")
    ?? null;
}

export async function approveMediaProjection({ adb, runAdb, playerAppLabel, evidenceFile, timeoutMs = 30_000 }) {
  const deadline = Date.now() + timeoutMs;
  let lastXml = "";
  let lastTappedNext = "";
  while (Date.now() < deadline) {
    runAdb("shell", "rm", "-f", "/sdcard/tkr-audio-consent.xml");
    const dump = runAdb("shell", "uiautomator", "dump", "/sdcard/tkr-audio-consent.xml");
    if (dump.status === 0) {
      const result = runAdb("shell", "cat", "/sdcard/tkr-audio-consent.xml");
      if (result.status === 0) {
        lastXml = result.stdout;
        const control = selectMediaProjectionControl(lastXml, playerAppLabel);
        if (control?.action === "next") {
          const fingerprint = `${control.label}:${control.x}:${control.y}:${lastXml}`;
          if (fingerprint !== lastTappedNext) {
            adb("shell", "input", "tap", String(control.x), String(control.y));
            lastTappedNext = fingerprint;
          }
        } else if (control !== null) {
          adb("shell", "input", "tap", String(control.x), String(control.y));
          await waitForCaptureReport(runAdb, (report) => report.status === "recording", "acknowledging MediaProjection capture start", timeoutMs);
          return control.label;
        }
      }
    }
    await new Promise((resolve) => setTimeout(resolve, 500));
  }
  if (evidenceFile !== undefined) writeFileSync(evidenceFile, lastXml);
  throw new Error(`Android MediaProjection consent was not approved; SystemUI exposed no progressing Next/player-task/Start control: ${lastXml}`);
}

async function waitForCaptureReport(runAdb, predicate, description, timeoutMs = 30_000) {
  const deadline = Date.now() + timeoutMs;
  let last = null;
  while (Date.now() < deadline) {
    last = captureReport(runAdb);
    if (last !== null && predicate(last)) return last;
    if (last?.status === "failed") throw new Error(`native AudioPlaybackCapture failed: ${JSON.stringify(last)}`);
    await new Promise((resolve) => setTimeout(resolve, 500));
  }
  throw new Error(`${description} timed out; last capture report: ${JSON.stringify(last)}`);
}
async function markAudioCaptureWindow(runAdb, description) {
  const previous = captureReport(runAdb);
  if (previous?.status !== "recording" || !Number.isInteger(previous.windowGeneration)) {
    throw new Error(`cannot mark ${description}; native audio capture is not recording: ${JSON.stringify(previous)}`);
  }
  const marked = runAdb("shell", "am", "broadcast", "-a", "com.tkreawakened.audiocapture.MARK", "-p", captureAppId);
  if (marked.status !== 0) throw new Error(`could not mark native audio capture window: ${marked.stderr || marked.stdout}`);
  return waitForCaptureReport(runAdb, (report) => report.status === "recording"
    && report.windowGeneration > previous.windowGeneration && report.samples === 0, `starting ${description}`);
}

export async function runAndroidAudioCapture({ adb, runAdb, page, playerAppId, playerAppLabel, captureApk, enterBoard, evidenceFile }) {
  adb("install", "-r", captureApk);
  adb("shell", "pm", "clear", captureAppId);
  adb("shell", "pm", "grant", captureAppId, "android.permission.RECORD_AUDIO");
  adb("shell", "am", "start", "-n", `${captureAppId}/.CaptureActivity`);
  const consentAction = await approveMediaProjection({ adb, runAdb, playerAppLabel, evidenceFile });
  await page.waitForFunction(() => document.visibilityState === "visible", null, { timeout: 10_000 });
  const before = await page.evaluate(() => ({ timeOrigin: performance.timeOrigin, tick: window.__mobile?.tick ?? -1, board: window.__mobile?.board ?? null }));
  const board = await enterBoard(page);
  try {
    await page.waitForFunction(() => window.__tkrMobilePendingCuePlay === true, null, { timeout: 30_000 });
  } catch (error) {
    const diagnostic = await page.evaluate(() => ({
      board: window.__mobile?.board ?? null,
      tick: window.__mobile?.tick ?? null,
      audioContextState: window.__tkrMobileAudioContext?.state ?? null,
      workletLoads: window.__tkrWasmProvenance?.workletLoads ?? null,
      processors: window.__tkrMobileWorkletProcessors ?? null,
      audioNodeAttempts: window.__tkrMobileAudioNodeAttempts ?? null,
      outputGateCount: window.__tkrMobileOutputGates?.length ?? null,
      records: window.__tkrMobileOutputRecords ?? null,
    })).catch((diagnosticError) => ({ diagnosticError: String(diagnosticError) }));
    throw new Error(`fixture MIDI cue was not held before native capture: ${String(error)}; cue diagnostic=${JSON.stringify(diagnostic)}`);
  }
  await page.evaluate(() => {
    if (typeof window.__tkrMobileReleaseFixtureCue !== "function") throw new Error("fixture MIDI cue release hook is missing");
    window.__tkrMobileReleaseFixtureCue();
  });
  const positiveWindows = [];
  for (let attempt = 0; attempt < 2; attempt += 1) {
    const windowInfo = await markAudioCaptureWindow(runAdb, `isolated SF3 cue capture window ${attempt + 1}`);
    const capture = await waitForCaptureReport(runAdb, (report) => report.status === "recording"
      && report.windowGeneration === windowInfo.windowGeneration && report.durationMs >= 1_000,
    `measuring isolated SF3 cue PCM window ${attempt + 1}`, 20_000);
    positiveWindows.push({ attempt: attempt + 1, windowGeneration: windowInfo.windowGeneration, capture });
    if (capture.nonzeroSamples > 0) break;
  }
  const positiveCapture = positiveWindows.reduce((best, entry) => (entry.capture.nonzeroSamples > best.capture.nonzeroSamples ? entry : best)).capture;
  const renderedPeak = await page.evaluate(async () => {
    const meter = window.__tkrMobileCueMeter;
    if (typeof meter !== "function") throw new Error("mobile rendered-PCM meter was not attached to the production worklet");
    let peak = 0;
    const deadline = performance.now() + 2_000;
    while (performance.now() < deadline) {
      const current = meter();
      if (current > peak) peak = current;
      await new Promise((resolve) => setTimeout(resolve, 50));
    }
    return peak;
  });
  if (!(renderedPeak > 0.0001)) {
    throw new Error(`the shipped page rendered no cue PCM for the isolated SF3 windows: ${JSON.stringify({ renderedPeak, positiveWindows })}`);
  }
  const gateCount = await page.evaluate(() => {
    const gates = window.__tkrMobileOutputGates;
    if (!Array.isArray(gates) || gates.length === 0) throw new Error("mobile output gain gate was not connected to the production PCM worklet");
    for (const gate of gates) gate.gain.setValueAtTime(0, gate.context.currentTime);
    return gates.length;
  });
  const mutedWindow = await markAudioCaptureWindow(runAdb, "muted SF3 cue negative control");
  const mutedControlCapture = await waitForCaptureReport(runAdb, (report) => report.status === "recording"
    && report.windowGeneration === mutedWindow.windowGeneration && report.durationMs >= 1_000,
  "measuring muted SF3 cue output", 20_000);
  await page.evaluate(() => {
    for (const gate of window.__tkrMobileOutputGates ?? []) gate.gain.setValueAtTime(1, gate.context.currentTime);
  });
  const after = await page.evaluate(() => {
    window.__tkrDiagnostics?.(true);
    return {
      timeOrigin: performance.timeOrigin,
      tick: window.__mobile?.tick ?? -1,
      board: window.__mobile?.board ?? null,
      fatalError: window.__mobile?.error ?? null,
      statusText: document.querySelector("#live-status")?.textContent ?? "",
      observedAtEpochMs: Date.now(),
    };
  });
  if (after.timeOrigin !== before.timeOrigin) throw new Error(`Android playback changed the instrumented WebView session: ${before.timeOrigin} -> ${after.timeOrigin}`);
  if (after.board === null || after.tick <= before.tick) throw new Error(`SF3 playback did not advance the same mobile live session: ${JSON.stringify({ before, after })}`);
  if (after.fatalError !== null || after.statusText.toLowerCase().includes("audio")) {
    throw new Error(`mobile player reported an audio failure during SF3 playback: ${JSON.stringify(after)}`);
  }
  const stop = runAdb("shell", "am", "broadcast", "-a", "com.tkreawakened.audiocapture.STOP", "-p", captureAppId);
  if (stop.status !== 0) throw new Error(`could not stop the Android audio capture service: ${stop.stderr || stop.stdout}`);
  const finalCapture = await waitForCaptureReport(runAdb, (report) => report.status === "complete", "finishing Android playback capture", 10_000);
  if (finalCapture.targetPackage !== playerAppId || finalCapture.targetUid < 0) {
    throw new Error(`playback capture was not scoped to the shipped player UID: ${JSON.stringify(finalCapture)}`);
  }
  if (finalCapture.targetSdkVersion < 29) {
    throw new Error(`native playback capture did not verify the player's target SDK policy: ${JSON.stringify(finalCapture)}`);
  }
  return {
    consentAction,
    capture: positiveCapture,
    positiveWindows,
    renderedCuePeak: renderedPeak,
    mutedControlCapture,
    outputGateCount: gateCount,
    sameSession: { before, after, boardEntry: board },
    rawPcmPersisted: false,
  };
}
