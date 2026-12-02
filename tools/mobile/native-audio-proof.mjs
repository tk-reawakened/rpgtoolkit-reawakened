import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { readFileSync, writeFileSync } from "node:fs";
import { installWasmProvenance } from "@tk-reawakened/runner-web/testing";
import { assetKey, loadPackage } from "@tk-reawakened/core";
import { mobileWorkletProofPrefix } from "./worklet-proof-observer.mjs";
import { INVALID_AUDIO_BYTES } from "./compressed-audio-proof-package.mjs";
import { validateCompressedAudioFixtureManifest } from "./compressed-audio-proof.mjs";

const captureAppId = "com.tkreawakened.audiocapture";
const approvedDecoderHash = readFileSync(new URL("../../packages/runner-web/test/approved-decoder-wasm.sha256", import.meta.url), "utf8").trim();
const wasmMagic = [0x00, 0x61, 0x73, 0x6d];
const workletMember = "assets/public/apps/mobile/audio-worklet.js";
const manifestMember = "assets/public/apps/mobile/audio-worklet.provenance.json";
const rawWasmControlMember = "assets/public/apps/mobile/raw-wasm-control.wasm";
const rawWasmControlBytes = Buffer.from([0, 97, 115, 109, 1, 0, 0, 0]);
const hash = (value) => createHash("sha256").update(value).digest("hex");
const alternateProofBankBytes = new Uint8Array(readFileSync(new URL("../../packages/synth/test/fixtures/test-minimal.sf2", import.meta.url)));
const alternateProofMidiBytes = new Uint8Array(readFileSync(new URL("../../packages/synth/test/fixtures/pieces/1-classic-departure.mid", import.meta.url)));
const alternateProofBankSha256 = hash(alternateProofBankBytes);
const alternateProofMidiSha256 = hash(alternateProofMidiBytes);

export function selectMobileWorkletCaptureEvidence(observed, selectedNodeIdentity) {
  const selected = (captures) => (captures ?? []).filter((capture) => capture.nodeIdentity === selectedNodeIdentity);
  return {
    workletAudioLoopCaptures: selected(observed.workletAudioLoopCaptures),
    workletAudioSilenceCaptures: selected(observed.workletAudioSilenceCaptures),
  };
}

function apkEntries(apkPath) {
  const entries = execFileSync("unzip", ["-Z1", apkPath], { encoding: "utf8" })
    .split(/\r?\n/).filter((entry) => entry && !entry.endsWith("/"));
  if (new Set(entries).size !== entries.length) throw new Error(`duplicate APK member in ${apkPath}`);
  return entries;
}

function readApkMember(apkPath, member) {
  return execFileSync("unzip", ["-p", apkPath, member.replaceAll("[", "[[]").replaceAll("*", "[*]").replaceAll("?", "[?]")], { maxBuffer: 32 * 1024 * 1024 });
}

function identifyCompressedAudioFormat(bytes) {
  const data = Buffer.from(bytes);
  const starts = (text) => data.subarray(0, text.length).toString("ascii") === text;
  const has = (text) => data.includes(Buffer.from(text, "ascii"));
  if (starts("OggS")) {
    if (has("OpusHead")) return "ogg-opus";
    if (has("\u0001vorbis")) return "ogg-vorbis";
    return null;
  }
  if (starts("ID3") || (data.length >= 2 && data[0] === 0xff && (data[1] & 0xe0) === 0xe0)) return "mp3";
  if (starts("fLaC")) return "flac";
  if (!starts("RIFF") || data.toString("ascii", 8, 12) !== "WAVE") return null;
  for (let offset = 12; offset + 8 <= data.length;) {
    const id = data.toString("ascii", offset, offset + 4);
    const size = data.readUInt32LE(offset + 4);
    const start = offset + 8;
    if (start + size > data.length) return null;
    if (id === "fmt " && size >= 16) {
      let tag = data.readUInt16LE(start);
      const bits = data.readUInt16LE(start + 14);
      if (tag === 0xfffe && size >= 40 && data.readUInt16LE(start + 16) >= 22) {
        const pcmGuid = Buffer.from([1, 0, 0, 0, 0, 0, 16, 0, 128, 0, 0, 170, 0, 56, 155, 113]);
        const floatGuid = Buffer.from([3, 0, 0, 0, 0, 0, 16, 0, 128, 0, 0, 170, 0, 56, 155, 113]);
        if (data.subarray(start + 24, start + 40).equals(pcmGuid)) tag = 1;
        else if (data.subarray(start + 24, start + 40).equals(floatGuid)) tag = 3;
        else return null;
      }
      if (tag === 1 && bits === 24) return "wav-pcm24";
      if (tag === 1 && bits === 32) return "wav-pcm32";
      if (tag === 3 && bits === 32) return "wav-float32";
      return null;
    }
    offset = start + size + (size & 1);
  }
  return null;
}

function verifyCompressedAudioPackageAssets(packageBytes, compressedAudio) {
  const manifest = validateCompressedAudioFixtureManifest(compressedAudio);
  const loaded = loadPackage({ kind: "tpk", name: "demo.tpk", bytes: new Uint8Array(packageBytes) });
  if (!loaded.ok) throw new Error(`APK compressed-audio TPK does not load: ${loaded.error.message}`);
  const members = new Map(loaded.value.files.map(({ path, bytes }) => [assetKey(path), bytes]));
  const assets = manifest.fixtures.map((fixture) => {
    const bytes = members.get(assetKey(fixture.asset));
    if (bytes === undefined) throw new Error(`APK compressed-audio TPK is missing ${fixture.asset}`);
    const sha256 = hash(bytes);
    const formatIdentity = identifyCompressedAudioFormat(bytes);
    if (bytes.byteLength !== fixture.size || sha256 !== fixture.sha256 || formatIdentity !== fixture.format) {
      throw new Error(`APK compressed-audio member differs from its declared format/size/SHA identity: ${JSON.stringify({
        format: fixture.format, asset: fixture.asset, actualSize: bytes.byteLength, expectedSize: fixture.size,
        actualSha256: sha256, expectedSha256: fixture.sha256, formatIdentity,
      })}`);
    }
    return { format: fixture.format, asset: fixture.asset, size: bytes.byteLength, sha256, formatIdentity };
  });
  const invalidBytes = members.get(assetKey(manifest.invalid.asset));
  if (invalidBytes === undefined) throw new Error(`APK compressed-audio TPK is missing invalid control ${manifest.invalid.asset}`);
  const invalidSha256 = hash(invalidBytes);
  const invalidFormatIdentity = identifyCompressedAudioFormat(invalidBytes);
  if (!Buffer.from(invalidBytes).equals(Buffer.from(INVALID_AUDIO_BYTES)) || invalidBytes.byteLength !== manifest.invalid.size
    || invalidSha256 !== manifest.invalid.sha256 || invalidFormatIdentity !== null) {
    throw new Error(`APK invalid-audio control differs from its authored invalid bytes: ${JSON.stringify({
      asset: manifest.invalid.asset, actualSize: invalidBytes.byteLength, expectedSize: manifest.invalid.size,
      actualSha256: invalidSha256, expectedSha256: manifest.invalid.sha256, invalidFormatIdentity,
    })}`);
  }
  assets.push({ format: "invalid", asset: manifest.invalid.asset, size: invalidBytes.byteLength,
    sha256: invalidSha256, formatIdentity: "invalid" });
  return assets;
}
export function verifyMobileApkFixture(apkPath, fixture) {
  const packageMember = `assets/public/public/${fixture.package.file}`;
  const descriptorMember = `${packageMember}.json`;
  const packageBytes = readApkMember(apkPath, packageMember);
  const descriptor = JSON.parse(readApkMember(apkPath, descriptorMember).toString("utf8"));
  const packageSha256 = hash(packageBytes);
  if (packageSha256 !== fixture.package.sha256 || descriptor.file !== fixture.package.file
    || descriptor.sha256 !== packageSha256 || descriptor.size !== packageBytes.length
    || descriptor.gameId !== fixture.package.gameId) {
    throw new Error(`APK SF3 fixture package or descriptor does not match independent metadata: ${JSON.stringify({
      packageSha256,
      packageSize: packageBytes.length,
      descriptor,
      expected: fixture.package,
    })}`);
  }
  const compressedAudioAssets = fixture.compressedAudio === undefined
    ? undefined
    : verifyCompressedAudioPackageAssets(packageBytes, fixture.compressedAudio);
  return {
    packageMember,
    descriptorMember,
    packageSha256,
    packageSize: packageBytes.length,
    gameId: descriptor.gameId,
    ...(compressedAudioAssets === undefined ? {} : { compressedAudioAssets }),
  };
}


/**
 * Verify a proof-only instrumented worklet: the packaged bytes must be the recorded instrumented digest, and removing
 * the recorded prefix must reproduce the recorded unmodified digest exactly. This proves the prefix is additive; it
 * does not claim the running worklet is byte-identical to the shipped one.
 */
export function verifyInstrumentedWorklet(bytes, manifest) {
  const prefix = mobileWorkletProofPrefix();
  if (manifest?.schema !== 1 || manifest.artifact !== "instrumented-test-only" || manifest.member !== workletMember
    || manifest.prefixBytes !== prefix.length || prefix.length >= bytes.length) {
    return { ok: false, reason: `instrumented manifest identity or prefix is unusable: ${JSON.stringify(manifest)}` };
  }
  if (!bytes.subarray(0, prefix.length).equals(prefix)) {
    return { ok: false, reason: "packaged worklet does not start with the checked-in provenance probe" };
  }
  const recovered = bytes.subarray(manifest.prefixBytes);
  const recoveredSha256 = hash(recovered);
  const instrumentedSha256 = hash(bytes);
  if (instrumentedSha256 !== manifest.instrumentedSha256) {
    return { ok: false, reason: `packaged worklet is not the recorded instrumented artifact: ${instrumentedSha256} != ${manifest.instrumentedSha256}` };
  }
  if (recoveredSha256 !== manifest.unmodifiedSha256 || recoveredSha256 !== manifest.recoveredSha256) {
    return { ok: false, reason: `stripping the prefix did not recover the production worklet: ${recoveredSha256} != ${manifest.unmodifiedSha256}` };
  }
  return { ok: true, recoveredSha256, instrumentedSha256: manifest.instrumentedSha256 };
}

/**
 * `derivedPlayers` are the player bundles re-built by the verifier from the checked-out sources
 * (`player-bundle.mjs#derivePlayerBundle`): the ordinary bundle and the one transformed by the reviewed proof plugin.
 * The proof APK's running player is accepted only if it is byte-identical to that independently derived bundle; a
 * marker string or a digest recorded inside the APK under test is never enough.
 */
export function verifyMobileApkPair(instrumentedApkPath, baselineApkPath, fixture, derivedPlayers) {
  const expectedBaselinePlayer = derivedPlayers?.baseline;
  const expectedInstrumentedPlayer = derivedPlayers?.instrumented;
  if (!Buffer.isBuffer(expectedBaselinePlayer) || !Buffer.isBuffer(expectedInstrumentedPlayer)
    || expectedBaselinePlayer.equals(expectedInstrumentedPlayer)) {
    throw new Error("APK parity requires distinct independently derived ordinary and proof-instrumented player bundles");
  }
  const baselineEntries = apkEntries(baselineApkPath);
  const instrumentedEntries = apkEntries(instrumentedApkPath);
  if (baselineEntries.includes(manifestMember) || !instrumentedEntries.includes(manifestMember)
    || !baselineEntries.includes(workletMember) || !instrumentedEntries.includes(workletMember)
    || baselineEntries.includes(rawWasmControlMember) || !instrumentedEntries.includes(rawWasmControlMember)) {
    throw new Error("native SF3 proof requires an instrumented APK with a proof-only raw-Wasm control and a separate uninstrumented APK");
  }
  const instrumented = readApkMember(instrumentedApkPath, workletMember);
  const fixtureIdentity = verifyMobileApkFixture(instrumentedApkPath, fixture);
  const manifest = JSON.parse(readApkMember(instrumentedApkPath, manifestMember).toString("utf8"));
  const verified = verifyInstrumentedWorklet(instrumented, manifest);
  if (!verified.ok) throw new Error(verified.reason);
  const rawWasmControl = readApkMember(instrumentedApkPath, rawWasmControlMember);
  if (!rawWasmControl.equals(rawWasmControlBytes)) throw new Error("proof-only APK raw-Wasm control asset has unexpected bytes");
  const baseline = readApkMember(baselineApkPath, workletMember);
  if (!baseline.equals(instrumented.subarray(manifest.prefixBytes))) {
    throw new Error("uninstrumented APK worklet is not byte-identical to the recovered production worklet");
  }
  const playerMember = "assets/public/apps/mobile/player-mobile.js";
  const playerOriginalMember = "assets/public/apps/mobile/player-mobile.original.js";
  if (manifest.playerMember !== playerMember || manifest.playerOriginalMember !== playerOriginalMember
    || !baselineEntries.includes(playerMember) || !instrumentedEntries.includes(playerMember)
    || !instrumentedEntries.includes(playerOriginalMember)) {
    throw new Error("proof and baseline APK are missing the exact player-bundle parity witness");
  }
  const baselinePlayer = readApkMember(baselineApkPath, playerMember);
  const originalPlayer = readApkMember(instrumentedApkPath, playerOriginalMember);
  const instrumentedPlayer = readApkMember(instrumentedApkPath, playerMember);
  if (!baselinePlayer.equals(expectedBaselinePlayer)) {
    throw new Error("baseline APK player is not byte-identical to the ordinary bundle derived from these sources");
  }
  if (!instrumentedPlayer.equals(expectedInstrumentedPlayer)) {
    throw new Error("proof APK running player is not byte-identical to the proof-instrumented bundle derived from these sources");
  }
  if (!baselinePlayer.equals(originalPlayer) || hash(originalPlayer) !== manifest.playerOriginalSha256
    || hash(instrumentedPlayer) !== manifest.playerInstrumentedSha256) {
    throw new Error("proof APK's recorded player witness does not match the derived bundles");
  }
  // Compare every other archive payload, including CSP HTML, fixture assets, native config and DEX.
  // The only non-identical app-code member is the instrumented player, re-derived and byte-compared above.
  // APK signing metadata naturally differs when an APK member changes.
  const compare = (member) => member !== workletMember && member !== manifestMember && member !== rawWasmControlMember
    && member !== playerMember && member !== playerOriginalMember
    && !/^META-INF\/(?:MANIFEST\.MF|[^/]+\.(?:SF|RSA|DSA|EC))$/i.test(member);
  const ordinary = baselineEntries.filter(compare).sort();
  const proof = instrumentedEntries.filter(compare).sort();
  if (ordinary.length !== proof.length || ordinary.some((entry, index) => entry !== proof[index])) {
    throw new Error("proof and baseline APK have different payload member lists");
  }
  for (const entry of ordinary) {
    if (!readApkMember(baselineApkPath, entry).equals(readApkMember(instrumentedApkPath, entry))) {
      throw new Error(`proof and baseline APK payload differ: ${entry}`);
    }
  }
  return {
    artifact: "instrumented-test-only",
    member: workletMember,
    prefixBytes: manifest.prefixBytes,
    baselineApkSha256: hash(readFileSync(baselineApkPath)),
    matchingPayloadMembers: ordinary.length,
    rawWasmControlMember,
    rawWasmControlSha256: hash(rawWasmControl),
    fixtureIdentity,
    unmodifiedSha256: verified.recoveredSha256,
    instrumentedSha256: verified.instrumentedSha256,
    recoveredSha256: verified.recoveredSha256,
    playerMember,
    playerOriginalMember,
    playerOriginalSha256: hash(originalPlayer),
    playerInstrumentedSha256: hash(instrumentedPlayer),
    playerDerivedFromSources: { baselineSha256: hash(expectedBaselinePlayer), instrumentedSha256: hash(expectedInstrumentedPlayer) },
    runningWorkletByteIdenticalToShipped: false,
    runningPlayerByteIdenticalToShipped: false,
  };
}

export async function installMobileWasmProvenance(page, {
  apkPair,
  apkSha256,
  expectedBankSha256,
  expectedMidiSha256,
  expectedMidiAsset,
}) {
  const midiAssetKey = assetKey(expectedMidiAsset);
  const rawWasmResponses = [];
  const responseReadFailures = [];
  const scans = [];
  const context = page.context();
  const rawWasmControlPath = "/apps/mobile/raw-wasm-control.wasm?run=proof";
  const rawWasmControlUrl = new URL(rawWasmControlPath, page.url()).href;
  const rawWasmNegativeControlPath = "/apps/mobile/raw-wasm-control.wasm?run=unexpected";
  const rawWasmNegativeControlUrl = new URL(rawWasmNegativeControlPath, page.url()).href;
  let rawWasmControlDetected = false;
  await context.addInitScript(installWasmProvenance, "page");
  await context.addInitScript(() => {
    const OriginalAudioContext = window.AudioContext;
    if (typeof OriginalAudioContext !== "function") throw new Error("AudioContext is unavailable for mobile provenance instrumentation");
    window.__tkrMobileAudioContextSequence = 0;
    window.__tkrMobileAudioContextEvents = [];
    window.__tkrMobileAudioContexts = new Map();
    window.__tkrMobileAudioWorkletLoads = [];
    window.__tkrMobileAudioNodes = new Map();
    window.__tkrMobileHostAudioDecodeInputs = [];
    window.__tkrMobileHostAudioDecodeTasks = [];
    window.__tkrMobileHostAudioDecodeInputOverflow = false;
    const proofRequests = new Map();
    const decodedRequestIds = new WeakMap();
    const preparedRequestIds = new WeakMap();
    const normalizeProofAsset = (asset) => String(asset).replaceAll("\\", "/").toLowerCase();
    let nextProofRequest = 0;
    window.__tkrMobileHostAudioProofInputs = [];
    window.__tkrMobileHostAudioProofFailures = [];
    window.__tkrMobileHostAudioProof = {
      begin: (decodeContext, load) => {
        if (!normalizeProofAsset(load.asset).startsWith("media/host-")) return null;
        const requestId = `audio-${++nextProofRequest}`;
        const matchingNodes = [...window.__tkrMobileAudioNodes.values()].filter((entry) =>
          entry.context === decodeContext && entry.processorName === "tkr-pcm-processor");
        const nodeIdentity = matchingNodes.length === 1 ? matchingNodes[0].nodeIdentity : null;
        proofRequests.set(requestId, { requestId, contextId: decodeContext.__tkrMobileProofContextId,
          asset: normalizeProofAsset(load.asset), voice: load.voice, nodeIdentity });
        return requestId;
      },
      tagPrepared: (decoded, result) => {
        const requestId = decodedRequestIds.get(decoded);
        if (requestId !== undefined) preparedRequestIds.set(result, requestId);
      },
      prepared: (decodeContext, load, result, expectedRequestId) => {
        const actualRequestId = preparedRequestIds.get(result) ?? null;
        const row = proofRequests.get(expectedRequestId);
        if (row === undefined || actualRequestId !== expectedRequestId || row.nodeIdentity === null
          || row.contextId !== decodeContext.__tkrMobileProofContextId
          || row.voice !== load.voice || row.asset !== normalizeProofAsset(load.asset)) {
          window.__tkrMobileHostAudioProofFailures.push({ expectedRequestId, actualRequestId,
            contextId: decodeContext.__tkrMobileProofContextId, voice: load.voice, asset: load.asset });
          return null;
        }
        row.resultRequestId = actualRequestId;
        if (row.inputRecord !== undefined) {
          row.inputRecord.resultRequestId = actualRequestId;
          row.inputRecord.resultVoice = load.voice;
          row.inputRecord.resultAsset = row.asset;
        }
        row.voice = load.voice;
        row.asset = normalizeProofAsset(load.asset);
        return actualRequestId;
      },
    };
    // A live AudioContext decode is attributed only through that context's own active request. The page-global request
    // is consulted only by the OfflineAudioContext the host decoder creates for a native-rate decode: it has no proof
    // context of its own, and must never let a decode on some other live AudioContext borrow the selected request.
    const observeDecodeAudioData = (decodeContext, nativeDecodeAudioData, args, offline) => {
      const input = args[0];
      const requestId = (offline
        ? window.__tkrMobileActiveHostAudioRequestId
        : decodeContext.__tkrMobileActiveHostAudioRequestId) ?? null;
      const candidate = requestId === null ? undefined : proofRequests.get(requestId);
      const row = candidate !== undefined
        && (offline || decodeContext.__tkrMobileProofContextId === candidate.contextId) ? candidate : null;
      const node = row === null || row.nodeIdentity === null
        ? null : window.__tkrMobileAudioNodes.get(row.nodeIdentity);
      if (row !== null && node !== null && node !== undefined
        && node.context.__tkrMobileProofContextId === row.contextId) {
        const sequence = ++window.__tkrMobileOutputRecordSequence;
        if (!(input instanceof ArrayBuffer) || input.byteLength > 1_048_576
          || window.__tkrMobileHostAudioDecodeTasks.length >= 128) {
          window.__tkrMobileHostAudioDecodeInputOverflow = true;
        } else {
          const inputByteLength = input.byteLength;
          const inputSnapshot = input.slice(0);
          const inputRecord = { requestId, nodeIdentity: row.nodeIdentity, contextId: row.contextId, seq: sequence,
            asset: row.asset, voice: row.voice, byteLength: inputByteLength, sha256: null };
          row.inputRecord = inputRecord;
          const task = crypto.subtle.digest("SHA-256", inputSnapshot).then((digest) => {
            inputRecord.sha256 = [...new Uint8Array(digest)].map((byte) => byte.toString(16).padStart(2, "0")).join("");
            window.__tkrMobileHostAudioDecodeInputs.push(inputRecord);
          }).catch(() => {
            window.__tkrMobileHostAudioDecodeInputOverflow = true;
          });
          window.__tkrMobileHostAudioDecodeTasks.push(task);
        }
      }
      const decoding = nativeDecodeAudioData.apply(decodeContext, args);
      if (row === null) return decoding;
      return decoding.then((decoded) => {
        decodedRequestIds.set(decoded, row.requestId);
        return decoded;
      });
    };
    const OriginalOfflineAudioContext = window.OfflineAudioContext;
    if (typeof OriginalOfflineAudioContext === "function"
      && typeof OriginalOfflineAudioContext.prototype.decodeAudioData === "function") {
      const nativeOfflineDecodeAudioData = OriginalOfflineAudioContext.prototype.decodeAudioData;
      OriginalOfflineAudioContext.prototype.decodeAudioData = function (...args) {
        return observeDecodeAudioData(this, nativeOfflineDecodeAudioData, args, true);
      };
    }
    window.AudioContext = class extends OriginalAudioContext {
      constructor(...args) {
        super(...args);
        const contextId = ++window.__tkrMobileAudioContextSequence;
        this.__tkrMobileProofContextId = contextId;
        window.__tkrMobileAudioContext = this;
        window.__tkrMobileAudioContexts.set(contextId, this);
        const nativeDecodeAudioData = this.decodeAudioData;
        this.decodeAudioData = (...args) => observeDecodeAudioData(this, nativeDecodeAudioData, args, false);
        this.addEventListener("statechange", () => {
          if (window.__tkrMobileAudioContextEvents.length < 64) {
            window.__tkrMobileAudioContextEvents.push({ contextId, seq: ++window.__tkrMobileOutputRecordSequence, state: this.state });
          } else {
            window.__tkrMobileAudioContextEventOverflow = true;
          }
        });
        window.__tkrMobileAudioContextEvents.push({ contextId, seq: ++window.__tkrMobileOutputRecordSequence, state: this.state });
        const audioWorklet = this.audioWorklet;
        if (audioWorklet !== undefined && typeof audioWorklet.addModule === "function") {
          const nativeAddModule = audioWorklet.addModule.bind(audioWorklet);
          audioWorklet.addModule = (scriptURL, options) => {
            const load = { contextId, url: String(scriptURL), error: null };
            window.__tkrMobileAudioWorkletLoads.push(load);
            let result;
            try {
              result = nativeAddModule(scriptURL, options);
            } catch (error) {
              load.error = String(error);
              throw error;
            }
            return result.catch((error) => {
              load.error = String(error);
              throw error;
            });
          };
        }
      }
    };
  });
  await context.addInitScript((fixtureMidiKey) => {
    const normalize = (value) => String(value).replaceAll("\\", "/").replace(/^\/+/, "").toLowerCase();
    const NativeNode = window.AudioWorkletNode;
    if (typeof NativeNode !== "function") throw new Error("AudioWorkletNode is unavailable for mobile cue capture");
    window.__tkrMobileOutputRecords = [];
    window.__tkrMobileOutputRecordSequence = 0;
    window.__tkrMobileOutputRecordOverflow = false;
    window.__tkrMobileAudioContextEventOverflow = false;
    window.__tkrMobileWorkletProcessors = 0;
    window.__tkrMobilePendingCuePlay = false;
    window.__tkrMobilePendingCueVoice = null;
    window.__tkrMobileFixtureCueVoice = null;
    window.__tkrMobileFixtureCuePlayAcknowledgement = null;
    window.__tkrMobileReleaseFixtureCue = null;
    window.__tkrMobileOutputGates = [];
    window.__tkrMobileOutputTapProcessorIds = [];
    window.__tkrMobileOutputTaps = new Map();
    window.__tkrMobileAudioNodeSequence = 0;
    window.__tkrMobileAudioNodeAttempts = [];
    window.__tkrMobileNegativeControlMode = false;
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
        const contextId = context.__tkrMobileProofContextId;
        if (!Number.isInteger(contextId)) throw new Error("production PCM worklet has no instrumented AudioContext identity");
        const nodeIdentity = `${contextId}:${++window.__tkrMobileAudioNodeSequence}`;
        this.__tkrMobileProofNodeIdentity = nodeIdentity;
        window.__tkrMobileAudioNodes.set(nodeIdentity, {
          context, contextId, nodeIdentity, processorId, processorName: name, node: this,
        });
        const records = window.__tkrMobileOutputRecords;
        const record = (entry) => {
          if (records.length >= 512) {
            window.__tkrMobileOutputRecordOverflow = true;
            return null;
          }
          const stored = { processorId, nodeIdentity, seq: ++window.__tkrMobileOutputRecordSequence,
            atEpochMs: Date.now(), ...entry };
          records.push(stored);
          return stored;
        };
        this.port.addEventListener("message", (event) => {
          const data = event.data;
          if (data?.kind === "tkr.proof.node-identity-ack") return;
          if (data === null || typeof data !== "object" || typeof data.kind !== "string") return;
          const stored = record({
            direction: "in",
            kind: data.kind,
            voice: data.voice ?? null,
            requestOrder: data.requestOrder ?? null,
            lengthTicks: data.lengthTicks ?? null,
            bankSha: data.bankSha ?? null,
            code: data.code ?? null,
            phaseId: data.phaseId ?? null,
            currentFrame: data.currentFrame ?? null,
            sampleRate: data.sampleRate ?? null,
            processCallCount: data.processCallCount ?? null,
            controlReceiveCount: data.controlReceiveCount ?? null,
            firstRenderedFrame: data.firstRenderedFrame ?? null,
            lastRenderedFrame: data.lastRenderedFrame ?? null,
            renderedQuanta: data.renderedQuanta ?? null,
            observedFrame: data.observedFrame ?? null,
            barrierRenderCount: data.barrierRenderCount ?? null,
            acknowledgementSendCount: data.acknowledgementSendCount ?? null,
          });
          if (data.kind === "tkr.proof.play-ack" && data.voice === window.__tkrMobileFixtureCueVoice
            && data.nodeIdentity === nodeIdentity) {
            window.__tkrMobileFixtureCuePlayAcknowledgement = stored;
          }
        });
        const gate = context.createGain();
        gate.gain.value = 1;
        const gateEntry = { context, contextId, nodeIdentity, processorId, gain: gate.gain };
        window.__tkrMobileOutputGates.push(gateEntry);
        const analyser = context.createAnalyser();
        analyser.fftSize = 2048;
        const meterSink = context.createGain();
        meterSink.gain.value = 0;
        analyser.connect(meterSink);
        meterSink.connect(context.destination);
        const meterBuffer = new Float32Array(analyser.fftSize);
        let connectedToTapInput = false;
        let connectedToAnalyser = false;
        let gateConnectedToDestination = false;
        let connectedToDestination = false;
        let connectionGeneration = 0;
        const updateConnectionState = () => {
          const connected = connectedToTapInput && connectedToAnalyser && gateConnectedToDestination;
          if (connected !== connectedToDestination) {
            connectedToDestination = connected;
            connectionGeneration += 1;
          }
        };
        const tap = {
          processorId,
          nodeIdentity,
          context,
          analyser,
          gate,
          meter() {
            analyser.getFloatTimeDomainData(meterBuffer);
            let peak = 0;
            for (const sample of meterBuffer) {
              const magnitude = sample < 0 ? -sample : sample;
              if (magnitude > peak) peak = magnitude;
            }
            return peak;
          },
          get connectedToDestination() {
            return connectedToDestination;
          },
          get connectionGeneration() {
            return connectionGeneration;
          },
        };
        window.__tkrMobileOutputTaps.set(nodeIdentity, tap);
        const nativeConnect = this.connect.bind(this);
        const nativeDisconnect = this.disconnect.bind(this);
        this.connect = (destination, ...args) => {
          if (destination === context.destination) {
            if (!connectedToTapInput) {
              nativeConnect(gate, ...args);
              connectedToTapInput = true;
            }
            if (!connectedToAnalyser) {
              nativeConnect(analyser);
              connectedToAnalyser = true;
            }
            if (!gateConnectedToDestination) {
              gate.connect(destination);
              gateConnectedToDestination = true;
            }
            if (!window.__tkrMobileOutputTapProcessorIds.includes(processorId)) {
              window.__tkrMobileOutputTapProcessorIds.push(processorId);
            }
            updateConnectionState();
            return destination;
          }
          return nativeConnect(destination, ...args);
        };
        this.disconnect = (...args) => {
          if (args.length === 0) {
            const result = nativeDisconnect();
            if (gateConnectedToDestination) gate.disconnect();
            connectedToTapInput = false;
            connectedToAnalyser = false;
            gateConnectedToDestination = false;
            updateConnectionState();
            return result;
          }
          if (args[0] === context.destination) {
            if (connectedToTapInput) nativeDisconnect(gate);
            if (connectedToAnalyser) nativeDisconnect(analyser);
            if (gateConnectedToDestination) gate.disconnect(context.destination);
            connectedToTapInput = false;
            connectedToAnalyser = false;
            gateConnectedToDestination = false;
            updateConnectionState();
            return;
          }
          const result = nativeDisconnect(...args);
          if (args[0] === gate) {
            connectedToTapInput = false;
            if (gateConnectedToDestination) gate.disconnect();
            gateConnectedToDestination = false;
          } else if (args[0] === analyser) {
            connectedToAnalyser = false;
            if (gateConnectedToDestination) gate.disconnect();
            gateConnectedToDestination = false;
          } else if (typeof args[0] === "number") {
            connectedToTapInput = false;
            connectedToAnalyser = false;
            if (gateConnectedToDestination) gate.disconnect();
            gateConnectedToDestination = false;
          }
          updateConnectionState();
          return result;
        };
        const nativePost = this.port.postMessage.bind(this.port);
        nativePost({ kind: "tkr.proof.node-identity", nodeIdentity });
        let fixtureVoice = null;
        let heldPlay = null;
        this.port.postMessage = (message, ...transfer) => {
          const preparedEnvelope = message?.kind === "prepared";
          const payload = preparedEnvelope ? message.message : message?.kind === "message" ? message.message : message;
          if (payload !== null && typeof payload === "object" && typeof payload.kind === "string") {
            const tracedPayload = preparedEnvelope ? { ...payload, kind: "prepared" } : payload;
            const entry = { direction: "out", kind: tracedPayload.kind };
            for (const key of ["asset", "voice", "track", "cue", "loop", "bankSha"]) {
              if (tracedPayload[key] !== undefined) entry[key] = tracedPayload[key];
            }
            if (tracedPayload.kind === "load") {
              entry.dataBytes = tracedPayload.data?.byteLength ?? null;
              if (tracedPayload.data instanceof Uint8Array && tracedPayload.data.length <= 4096) entry.bytes = Array.from(tracedPayload.data);
            }
            const stored = record(entry);
            if (payload?.kind === "play" && window.__tkrMobileNegativeControlMode !== true
              && fixtureVoice !== null && payload.voice === fixtureVoice) {
              const firstHeld = heldPlay === null;
              if (!firstHeld) throw new Error("fixture MIDI cue play was posted more than once before capture");
              heldPlay = { message, transfer, record: stored };
              window.__tkrMobilePendingCuePlay = true;
              window.__tkrMobilePendingCueVoice = payload.voice;
              window.__tkrMobileReleaseFixtureCue = () => {
                if (heldPlay === null) throw new Error("fixture MIDI cue play is not pending");
                const pending = heldPlay;
                heldPlay = null;
                window.__tkrMobilePendingCuePlay = false;
                window.__tkrMobilePendingCueVoice = null;
                window.__tkrMobileReleaseFixtureCue = null;
                if (pending.record !== null) pending.record.atEpochMs = Date.now();
                nativePost(pending.message, ...pending.transfer);
              };
              return;
            }
          }
          if (payload?.kind === "load" && window.__tkrMobileNegativeControlMode !== true
            && normalize(payload.asset) === fixtureMidiKey) {
            fixtureVoice = payload.voice;
            window.__tkrMobileFixtureCueVoice = payload.voice;
          }
          nativePost(message, ...transfer);
        };
      }
    };
  }, midiAssetKey);
  const onResponse = (response) => {
    scans.push((async () => {
      try {
        const body = await response.body();
        const classification = classifyRawWasmResponse(
          response.url(),
          rawWasmControlUrl,
          response.headers()["content-type"] ?? "",
          body,
        );
        if (classification === "control") rawWasmControlDetected = true;
        else if (classification === "unexpected") rawWasmResponses.push(response.url());
      } catch (error) {
        responseReadFailures.push(`${response.url()}: ${String(error)}`);
      }
    })());
  };
  context.on("response", onResponse);
  await page.reload();
  return {
    async collect(selectedNodeIdentity) {
      await page.waitForTimeout(100);
      const rawWasmControl = await page.evaluate(async (path) => {
        const response = await fetch(path);
        const bytes = new Uint8Array(await response.arrayBuffer());
        return {
          ok: response.ok,
          contentType: response.headers.get("content-type") ?? "",
          url: response.url,
          hasWasmMagic: bytes.length >= 4 && bytes[0] === 0 && bytes[1] === 97 && bytes[2] === 115 && bytes[3] === 109,
        };
      }, rawWasmControlPath);
      await Promise.all(scans);
      if (!rawWasmControl.ok || rawWasmControl.url !== rawWasmControlUrl || !rawWasmControl.contentType.includes("application/wasm") || !rawWasmControl.hasWasmMagic || !rawWasmControlDetected) {
        throw new Error(`Android response observer did not detect the exact raw-Wasm control response: ${JSON.stringify({ expectedUrl: rawWasmControlUrl, rawWasmControl, rawWasmControlDetected })}`);
      }
      if (responseReadFailures.length > 0) throw new Error(`runtime response scan failed closed: ${JSON.stringify(responseReadFailures)}`);
      requireNoUnexpectedRawWasmResponses(rawWasmResponses);
      const rawWasmNegativeControl = await page.evaluate(async (path) => {
        const response = await fetch(path);
        const bytes = new Uint8Array(await response.arrayBuffer());
        return {
          ok: response.ok,
          contentType: response.headers.get("content-type") ?? "",
          url: response.url,
          hasWasmMagic: bytes.length >= 4 && bytes[0] === 0 && bytes[1] === 97 && bytes[2] === 115 && bytes[3] === 109,
        };
      }, rawWasmNegativeControlPath);
      await Promise.all(scans);
      const negativeControlResponses = rawWasmResponses.splice(0);
      let negativeControlRejection = null;
      try {
        requireNoUnexpectedRawWasmResponses(negativeControlResponses);
      } catch (error) {
        negativeControlRejection = String(error);
      }
      if (!rawWasmNegativeControl.ok
        || rawWasmNegativeControl.url !== rawWasmNegativeControlUrl
        || !rawWasmNegativeControl.contentType.includes("application/wasm")
        || !rawWasmNegativeControl.hasWasmMagic
        || negativeControlResponses.length !== 1
        || negativeControlResponses[0] !== rawWasmNegativeControlUrl
        || negativeControlRejection === null) {
        throw new Error(`Android response observer did not reject the same raw-Wasm asset with a different query: ${JSON.stringify({
          expectedUrl: rawWasmNegativeControlUrl,
          rawWasmNegativeControl,
          negativeControlResponses,
          negativeControlRejection,
        })}`);
      }
      if (responseReadFailures.length > 0) throw new Error(`runtime response scan failed closed: ${JSON.stringify(responseReadFailures)}`);
      const observed = await page.evaluate(async ({ expectedBankSha256, expectedMidiSha256, expectedMidiAsset, alternateBankBytes, alternateMidiBytes, selectedNodeIdentity }) => {
        const provenance = window.__tkrWasmProvenance;
        if (provenance === undefined) throw new Error("page Wasm provenance hook did not install");
        provenance.probeUnknown();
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
        let records = [];
        const selectedAudioNode = window.__tkrMobileAudioNodes?.get(selectedNodeIdentity);
        if (typeof selectedNodeIdentity !== "string" || selectedNodeIdentity.length === 0
          || selectedAudioNode?.nodeIdentity !== selectedNodeIdentity || selectedAudioNode.node?.__tkrMobileProofNodeIdentity !== selectedNodeIdentity
          || selectedAudioNode.context?.__tkrMobileProofContextId !== selectedAudioNode.contextId) {
          throw new Error(`the acknowledged production worklet node has no matching instrumented AudioContext: ${JSON.stringify({ selectedNodeIdentity })}`);
        }
        const audioContext = selectedAudioNode.context;
        let probe;
        try {
          probe = new AudioWorkletNode(audioContext, "tkr-wasm-source-probe");
        } catch (probeError) {
          return {
            session: { timeOrigin: performance.timeOrigin, tick: window.__mobile?.tick ?? -1, board: window.__mobile?.board ?? null },
            selectedContextId: selectedAudioNode.contextId,
            processors: window.__tkrMobileWorkletProcessors ?? 0,
            records,
            pageUses,
            workletUses: [],
            probeError: String(probeError),
            workletLoads: window.__tkrMobileAudioWorkletLoads.map(({ contextId, url, error }) => ({ contextId, url, error })),
          };
        }
        const mute = audioContext.createGain();
        mute.gain.value = 0;
        probe.connect(mute);
        mute.connect(audioContext.destination);
        const request = (command, matches) => new Promise((resolve, reject) => {
          const timer = setTimeout(() => reject(new Error(`mobile worklet ${command} response timed out`)), 10_000);
          probe.port.onmessage = ({ data }) => {
            if (matches(data)) {
              clearTimeout(timer);
              resolve(data);
            }
          };
          probe.port.postMessage(command);
        });
        const waitForCompleteInvalidSilence = async () => {
          const expiresAt = Date.now() + 10_000;
          while (Date.now() < expiresAt) {
            const audio = await request("audio-events", (data) => data?.kind === "audio-events");
            const captures = audio.invalidAudioSilenceCaptures ?? [];
            if (captures.length > 1) throw new Error("worklet reported multiple invalid-media silence intervals");
            const [capture] = captures;
            if (capture !== undefined && capture.stopFrame !== null) {
              if (capture.complete !== true) {
                throw new Error(`invalid-media silence capture stopped with missing frames: ${JSON.stringify(capture)}`);
              }
              return audio;
            }
            await new Promise((resolve) => setTimeout(resolve, 25));
          }
          throw new Error("worklet did not complete the invalid-media silence interval before the provenance deadline");
        };
        let workletUses;
        let workletAudioQuanta = [];
        let workletAudioQuantumOverwrites;
        let workletAudioCaptureWindows;
        let workletAudioLoopCaptures = [];
        let workletAudioSilenceCaptures = [];
        try {
          const audio = await request("audio-events", (data) => data?.kind === "audio-events");
          if (audio.overflow) throw new Error("worklet audio observer overflowed before negative controls");
          const bankEvent = audio.events.find((event) => event.nodeIdentity === selectedNodeIdentity
            && event.direction === "out" && event.kind === "setBank"
            && event.bankSha === expectedBankSha256 && event.bankBytes instanceof Uint8Array);
          const midiEvent = audio.events.find((event) => event.nodeIdentity === selectedNodeIdentity
            && event.direction === "out" && event.kind === "load"
            && String(event.asset).replaceAll("\\", "/").toLowerCase() === expectedMidiAsset
            && event.midiBytes instanceof Uint8Array);
          if (bankEvent === undefined || midiEvent === undefined) {
            throw new Error("the live worklet did not expose the exact bank and MIDI bytes needed for negative controls");
          }
          window.__tkrMobileNegativeControlMode = true;
          const controlNode = new AudioWorkletNode(audioContext, "tkr-pcm-processor");
          const controlMute = audioContext.createGain();
          controlMute.gain.value = 0;
          controlNode.connect(controlMute);
          controlMute.connect(audioContext.destination);
          controlNode.port.start();
          const awaitControlMessage = (matches, label) => new Promise((resolve, reject) => {
            const timer = setTimeout(() => {
              controlNode.port.removeEventListener("message", handler);
              reject(new Error(`mobile ${label} control response timed out`));
            }, 10_000);
            const handler = ({ data }) => {
              if (!matches(data)) return;
              clearTimeout(timer);
              controlNode.port.removeEventListener("message", handler);
              resolve(data);
            };
            controlNode.port.addEventListener("message", handler);
          });
          const sendControlMessage = async (message, matches, label) => {
            const response = awaitControlMessage(matches, label);
            controlNode.port.postMessage({ kind: "message", message });
            await response;
          };
          const wrongBankId = "tkr-mobile-negative-wrong-bank";
          const cueControlBankId = "tkr-mobile-negative-wrong-cue";
          const controlBank = (id, bankSha, bankBytes) => ({
            kind: "setBank",
            bankKind: "soundfont",
            bank: { source: "user", id, sha256: null },
            bankBytes,
            bankSha,
          });
          await sendControlMessage(controlBank(wrongBankId, expectedBankSha256, alternateBankBytes),
            (data) => data?.kind === "bank.accepted" && data.bank?.id === wrongBankId, "wrong-bank");
          const wrongBankVoice = 9871;
          await sendControlMessage({
            kind: "load", voice: wrongBankVoice, track: "music", asset: expectedMidiAsset, data: midiEvent.midiBytes,
          }, (data) => data?.kind === "ready" && data.voice === wrongBankVoice, "wrong-bank MIDI");
          await sendControlMessage({
            kind: "play", voice: wrongBankVoice, cue: 1, loop: false, volume: 100, positionTicks: 0,
          }, (data) => data?.kind === "tkr.proof.play-ack" && data.voice === wrongBankVoice, "wrong-bank play");
          await sendControlMessage(controlBank(cueControlBankId, expectedBankSha256, bankEvent.bankBytes),
            (data) => data?.kind === "bank.accepted" && data.bank?.id === cueControlBankId, "wrong-cue bank");
          const wrongCueVoice = 9872;
          await sendControlMessage({
            kind: "load", voice: wrongCueVoice, track: "music", asset: expectedMidiAsset, data: alternateMidiBytes,
          }, (data) => data?.kind === "ready" && data.voice === wrongCueVoice, "wrong-cue MIDI");
          await sendControlMessage({
            kind: "play", voice: wrongCueVoice, cue: 2, loop: false, volume: 100, positionTicks: 0,
          }, (data) => data?.kind === "tkr.proof.play-ack" && data.voice === wrongCueVoice, "wrong-cue play");
          controlNode.port.close();
          controlNode.disconnect();
          controlMute.disconnect();
          window.__tkrMobileNegativeControlMode = false;
          const finalAudio = await waitForCompleteInvalidSilence();
          workletAudioQuanta = finalAudio.audioQuanta ?? [];
          workletAudioLoopCaptures = finalAudio.hostAudioLoopCaptures ?? [];
          workletAudioSilenceCaptures = finalAudio.invalidAudioSilenceCaptures ?? [];
          workletAudioQuantumOverwrites = finalAudio.audioQuantumOverwrites;
          const selectedCapturePort = selectedAudioNode.node.port;
          workletAudioCaptureWindows = await new Promise((resolve, reject) => {
            const onCaptureEvidence = ({ data }) => {
              if (data?.kind !== "tkr.proof.capture-evidence") return;
              clearTimeout(timeout);
              selectedCapturePort.removeEventListener("message", onCaptureEvidence);
              if (data.nodeIdentity !== selectedNodeIdentity || data.audioCaptureWindows === null
                || typeof data.audioCaptureWindows !== "object" || Array.isArray(data.audioCaptureWindows)) {
                reject(new Error(`selected worklet returned malformed generation-bound capture evidence: ${JSON.stringify(data)}`));
                return;
              }
              resolve(data.audioCaptureWindows);
            };
            const timeout = setTimeout(() => {
              selectedCapturePort.removeEventListener("message", onCaptureEvidence);
              reject(new Error("selected worklet did not return generation-bound capture evidence"));
            }, 10_000);
            selectedCapturePort.addEventListener("message", onCaptureEvidence);
            selectedCapturePort.start();
            selectedCapturePort.postMessage({ kind: "tkr.proof.capture-evidence", nodeIdentity: selectedNodeIdentity });
          });
          if (finalAudio.overflow) throw new Error("worklet audio observer overflowed during negative controls");
          records = await Promise.all(finalAudio.events.map(async ({ bankBytes, midiBytes, ...entry }) => {
            const midiSha256 = midiBytes instanceof Uint8Array ? await hash(midiBytes) : null;
            return {
              ...entry,
              bankBytesSha256: bankBytes instanceof Uint8Array ? await hash(bankBytes) : null,
              midiSha256,
              ...(entry.kind === "load" ? { assetBytesSha256: midiSha256 } : {}),
            };
          }));
          await request("unknown", (data) => data === "unknown-complete");
          const rawWorkletUses = await request("sources", Array.isArray);
          workletUses = await Promise.all(rawWorkletUses.map(async (use) => {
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
        } finally {
          probe.port.close();
          probe.disconnect();
          mute.disconnect();
        }
        await Promise.all(window.__tkrMobileHostAudioDecodeTasks);
        if (!Array.isArray(window.__tkrMobileHostAudioDecodeInputs) || window.__tkrMobileHostAudioDecodeInputOverflow === true
          || window.__tkrMobileHostAudioProofFailures.length > 0) {
          throw new Error(`host-audio decoder-input proof evidence is absent, failed identity binding, or overflowed: ${JSON.stringify(window.__tkrMobileHostAudioProofFailures)}`);
        }
        return {
          session: { timeOrigin: performance.timeOrigin, tick: window.__mobile?.tick ?? -1, board: window.__mobile?.board ?? null },
          selectedContextId: selectedAudioNode.contextId,
          processors: window.__tkrMobileWorkletProcessors ?? 0,
          nodeAttempts: window.__tkrMobileAudioNodeAttempts ?? [],
          contextState: audioContext.state,
          records,
          pageUses,
          workletUses,
          hostAudioDecodeInputs: window.__tkrMobileHostAudioDecodeInputs,
          workletLoads: window.__tkrMobileAudioWorkletLoads.map(({ contextId, url, error }) => ({ contextId, url, error })),
          workletAudioQuanta,
          workletAudioLoopCaptures,
          workletAudioQuantumOverwrites,
          workletAudioSilenceCaptures,
          workletAudioCaptureWindows,
        };
      }, {
        expectedBankSha256,
        expectedMidiSha256,
        expectedMidiAsset: midiAssetKey,
        alternateBankBytes: alternateProofBankBytes,
        alternateMidiBytes: alternateProofMidiBytes,
        selectedNodeIdentity,
      });
      await Promise.all(scans);
      if (responseReadFailures.length > 0) throw new Error(`runtime response scan failed closed: ${JSON.stringify(responseReadFailures)}`);
      requireNoUnexpectedRawWasmResponses(rawWasmResponses);
      const workletLoads = selectShippedWorkletLoads(observed.workletLoads, observed.selectedContextId);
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
      const pageUnknownWasmControls = requireUnknownWasmControlRejected("page", observed.pageUses, assertMobilePageDecoderUses);
      const pageRuntimeUses = assertMobilePageDecoderUses(observed.pageUses, observed.probeError ?? null);
      const workletUnknownWasmControls = requireUnknownWasmControlRejected("worklet", observed.workletUses, assertMobileWorkletDecoderUses);
      const negativeBankMarker = observed.records.find((record) => record.nodeIdentity !== selectedNodeIdentity
        && record.direction === "out" && record.kind === "setBank" && record.bankId === "tkr-mobile-negative-wrong-bank");
      const negativeCueMarker = observed.records.find((record) => record.nodeIdentity !== selectedNodeIdentity
        && record.direction === "out" && record.kind === "setBank" && record.bankId === "tkr-mobile-negative-wrong-cue");
      if (negativeBankMarker === undefined || negativeCueMarker === undefined
        || negativeBankMarker.nodeIdentity !== negativeCueMarker.nodeIdentity) {
        throw new Error("the live worklet did not report both isolated cue-negative-control bank requests");
      }
      const assertControlTrace = (marker, voice, expectedBankSha, expectedBankBytesSha, expectedMidiSha, expectedAsset, endOrder = Infinity) => {
        const trace = observed.records.filter((record) => record.nodeIdentity === marker.nodeIdentity
          && record.seq >= marker.seq && record.seq < endOrder);
        const accepted = trace.find((record) => record.direction === "in" && record.kind === "bank.accepted"
          && record.requestOrder === marker.seq && record.bankId === marker.bankId);
        const load = trace.find((record) => record.direction === "out" && record.kind === "load" && record.voice === voice);
        const ready = trace.find((record) => record.direction === "in" && record.kind === "ready" && record.voice === voice);
        const play = trace.find((record) => record.direction === "out" && record.kind === "play" && record.voice === voice);
        const playAck = play === undefined ? undefined : trace.find((record) => record.direction === "in"
          && record.kind === "play.acknowledged" && record.requestOrder === play.seq && record.voice === voice);
        if (marker.bankSha !== expectedBankSha || marker.bankBytesSha256 !== expectedBankBytesSha
          || accepted?.applied !== true || load?.midiSha256 !== expectedMidiSha || load.asset !== expectedAsset
          || ready === undefined || play?.activeBankOrder !== marker.seq || playAck === undefined
          || !(marker.seq < accepted.seq && accepted.seq < load.seq && load.seq < ready.seq
            && ready.seq < play.seq && play.seq < playAck.seq)) {
          throw new Error(`mobile negative control did not complete its accepted/ready/play trace: ${JSON.stringify({ marker, accepted, load, ready, play, playAck })}`);
        }
      };
      assertControlTrace(negativeBankMarker, 9871, expectedBankSha256, alternateProofBankSha256, expectedMidiSha256, midiAssetKey, negativeCueMarker.seq);
      assertControlTrace(negativeCueMarker, 9872, expectedBankSha256, expectedBankSha256, alternateProofMidiSha256, midiAssetKey);
      const rejectedByCueSelector = (marker, endOrder = Infinity) => {
        const trace = observed.records.filter((record) => record.nodeIdentity === marker.nodeIdentity
          && record.seq >= marker.seq && record.seq < endOrder);
        try {
          selectExactCue(trace, { expectedBankSha256, expectedMidiSha256, expectedMidiAsset: midiAssetKey });
        } catch (error) {
          return { processorId: marker.processorId, rejected: true, reason: String(error) };
        }
        throw new Error(`live cue selector accepted a negative control: ${marker.bankId}`);
      };
      const cueNegativeControls = {
        wrongBank: { ...rejectedByCueSelector(negativeBankMarker, negativeCueMarker.seq), bankBytesSha256: alternateProofBankSha256 },
        wrongCue: { ...rejectedByCueSelector(negativeCueMarker), midiSha256: alternateProofMidiSha256 },
      };
      const cue = selectExactCue(observed.records.filter((record) => record.nodeIdentity === selectedNodeIdentity), {
        expectedBankSha256,
        expectedMidiSha256,
        expectedMidiAsset: midiAssetKey,
      });
      const plays = observed.records
        .filter((record) => record.direction === "out" && record.kind === "play")
        .map(({ processorId, nodeIdentity, seq, voice, track, cue: cueId, loop, atEpochMs }) => ({
          processorId, nodeIdentity, order: seq, voice, track, cue: cueId ?? null, loop: loop === true, playedAtEpochMs: atEpochMs,
        }));
      const controls = observed.records
        .filter((record) => (record.direction === "out" && ["setBank", "stop", "pause", "resume", "setLoop"].includes(record.kind))
          || (record.direction === "in" && ["ended", "decoder.error"].includes(record.kind)))
        .map(({ processorId, nodeIdentity, seq, voice, kind, atEpochMs }) => ({ processorId, nodeIdentity, order: seq, voice, kind, atEpochMs }));
      const workletRuntimeUses = assertMobileWorkletDecoderUses(observed.workletUses, observed.probeError ?? null);
      const evidence = {
        session: observed.session,
        expectedDecoderSha256: approvedDecoderHash,
        workletUrl: workletLoads[0].url,
        workletLoads,
        workletAsset: {
          apkSha256,
          ...apkPair,
        },
        pageUnknownWasmControls,
        workletUnknownWasmControls,
        rawWasmDownloadControl: { path: rawWasmControlPath, url: rawWasmControlUrl, ...rawWasmControl, observedByResponseScanner: rawWasmControlDetected },
        rawWasmNegativeControl: {
          path: rawWasmNegativeControlPath,
          url: rawWasmNegativeControlUrl,
          ...rawWasmNegativeControl,
          observedResponseUrls: negativeControlResponses,
          rejectedByRuntimeVerdict: negativeControlRejection !== null,
          rejection: negativeControlRejection,
        },
        cueNegativeControls,
        pageRuntimeUses,
        workletRuntimeUses,
        hostAudioDecodeInputs: observed.hostAudioDecodeInputs,
        workletOutputQuanta: observed.workletAudioQuanta.filter((quantum) => quantum.nodeIdentity === selectedNodeIdentity),
        workletOutputQuantumOverwrites: observed.workletAudioQuantumOverwrites,
        workletOutputCaptureWindows: observed.workletAudioCaptureWindows,
        audioEvents: { plays, controls },
        records: observed.records,
        ...selectMobileWorkletCaptureEvidence(observed, selectedNodeIdentity),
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
    },
  };
}

export function isRawWasmResponse(contentType, body) {
  return contentType.toLowerCase().includes("application/wasm")
    || wasmMagic.every((byte, index) => body[index] === byte);
}
export function isRawWasmControlResponse(responseUrl, controlUrl) {
  return responseUrl === controlUrl;
}
export function classifyRawWasmResponse(responseUrl, controlUrl, contentType, body) {
  if (!isRawWasmResponse(contentType, body)) return "not-wasm";
  return isRawWasmControlResponse(responseUrl, controlUrl) ? "control" : "unexpected";
}
export function requireNoUnexpectedRawWasmResponses(responses) {
  if (responses.length > 0) throw new Error(`runtime Wasm download response detected: ${JSON.stringify(responses)}`);
}

export function requireUnknownWasmControlRejected(label, uses, validate) {
  const controls = uses.filter((use) => use.negativeControl && use.unknownBytes);
  if (controls.length !== 1) {
    throw new Error(`the ${label} observation-boundary unknown-Wasm control was not observed exactly once: ${JSON.stringify(controls)}`);
  }
  try {
    validate(controls.map((use) => ({ ...use, negativeControl: false })));
  } catch (error) {
    return controls.map((use) => ({ ...use, rejected: true, rejection: String(error) }));
  }
  throw new Error(`the ${label} runtime validator accepted its unknown-Wasm observation-boundary control`);
}

export function assertMobilePageDecoderUses(uses, probeError = null) {
  const runtime = uses.filter((use) => !use.negativeControl);
  if (runtime.length === 0) {
    throw new Error(`the SF3 session did not instantiate Wasm in the mobile page realm: ${probeError ?? "no runtime uses"}`);
  }
  if (runtime.some((use) => use.unknownBytes || use.sha256 !== approvedDecoderHash)) {
    throw new Error(`mobile page Wasm provenance does not match the approved decoder: ${JSON.stringify(runtime)}`);
  }
  return runtime;
}

export function assertMobileWorkletDecoderUses(uses, probeError = null) {
  const runtime = uses.filter((use) => !use.negativeControl);
  if (runtime.length === 0) {
    throw new Error(`the SF3 session did not instantiate Wasm inside the mobile AudioWorklet: ${probeError ?? "no runtime uses"}`);
  }
  if (runtime.some((use) => use.unknownBytes || use.sha256 !== approvedDecoderHash || !use.source.includes("audio-worklet.js"))) {
    throw new Error(`mobile AudioWorklet Wasm provenance does not match the approved decoder: ${JSON.stringify(runtime)}`);
  }
  return runtime;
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
export function selectShippedWorkletLoads(loads, contextId) {
  if (!Number.isInteger(contextId)) return [];
  return loads.filter((load) => {
    if (load.contextId !== contextId) return false;
    try {
      return new URL(String(load.url), "https://localhost/").pathname === "/apps/mobile/audio-worklet.js";
    } catch {
      return false;
    }
  });
}

// An acknowledgement identifies the received bank request, not the sender's claimed active bank.
export function selectExactCue(records, { expectedBankSha256, expectedMidiSha256, expectedMidiAsset }) {
  const byNodeIdentity = new Map();
  for (const record of records) {
    if (typeof record.nodeIdentity !== "string" || record.nodeIdentity.length === 0) continue;
    const list = byNodeIdentity.get(record.nodeIdentity) ?? [];
    list.push(record);
    byNodeIdentity.set(record.nodeIdentity, list);
  }
  for (const [nodeIdentity, list] of byNodeIdentity) {
    const ordered = [...list].sort((left, right) => left.seq - right.seq);
    const parsedContextId = Number.parseInt(nodeIdentity.split(":")[0], 10);
    let latestBank = null;
    let accepted = null;
    const voices = new Map();
    const voiceLoadProvenance = new Map();
    const pendingPlays = new Map();
    for (const record of ordered) {
      if (record.direction === "out" && record.kind === "prepared") {
        if (record.asset === expectedMidiAsset) {
          throw new Error(`fixture MIDI was host-prepared instead of decoded by the selected worklet: ${JSON.stringify(record)}`);
        }
        if (Number.isInteger(record.voice)) {
          const current = voices.get(record.voice);
          voiceLoadProvenance.set(record.voice, {
            kind: "prepared",
            replacedFixture: current?.load.asset === expectedMidiAsset && current.load.midiSha256 === expectedMidiSha256,
          });
          voices.delete(record.voice);
        }
        continue;
      }
      if (record.direction === "out" && record.kind === "setBank") {
        latestBank = record;
        accepted = null;
      } else if (record.direction === "in" && record.kind === "bank.accepted") {
        accepted = latestBank !== null && record.applied === true && record.requestOrder === latestBank.seq
          && record.bankId === latestBank.bankId && typeof latestBank.bankId === "string"
          && latestBank.bankSha === expectedBankSha256 && latestBank.bankBytesSha256 === expectedBankSha256 ? record : null;
      } else if (record.direction === "out" && record.kind === "load") {
        voices.set(record.voice, { load: record, ready: null, accepted: null });
        voiceLoadProvenance.set(record.voice, { kind: "worklet" });
      } else if (record.direction === "in" && record.kind === "ready") {
        const voice = voices.get(record.voice);
        if (voice !== undefined) {
          voice.ready = record;
          voice.accepted = accepted?.requestOrder === record.activeBankOrder ? accepted : null;
        }
      } else if (record.direction === "out" && record.kind === "play") {
        const voice = voices.get(record.voice);
        if (voiceLoadProvenance.get(record.voice)?.replacedFixture === true) {
          throw new Error(`fixture MIDI voice ${record.voice} was host-prepared instead of decoded by the selected worklet`);
        }
        if (!voice?.ready || accepted === null || voice.accepted !== accepted || accepted.requestOrder !== record.activeBankOrder
          || voice.load.asset !== expectedMidiAsset || voice.load.midiSha256 !== expectedMidiSha256) continue;
        pendingPlays.set(record.seq, {
          processorId: record.processorId,
          nodeIdentity,
          contextId: Number.isFinite(parsedContextId) ? parsedContextId : null,
          midiAsset: voice.load.asset,
          midiSha256: voice.load.midiSha256,
          voice: record.voice,
          track: voice.load.track,
          loop: record.loop === true,
          bankId: accepted.bankId,
          bankSha256: latestBank.bankSha,
          bankBytesSha256: latestBank.bankBytesSha256,
          bankRequestOrder: latestBank.seq,
          bankAcceptedOrder: accepted.seq,
          midiLoadOrder: voice.load.seq,
          workletReadyOrder: voice.ready.seq,
          playOrder: record.seq,
        });
      } else if (record.direction === "in" && record.kind === "play.acknowledged") {
        const cue = pendingPlays.get(record.requestOrder);
        if (cue !== undefined && record.voice === cue.voice && record.activeBankOrder === cue.bankRequestOrder) {
          return {
            ...cue,
            playAcknowledgementOrder: record.seq,
          };
        }
        pendingPlays.delete(record.requestOrder);
      } else if (record.kind === "stop" || record.kind === "ended" || record.kind === "error") {
        voices.delete(record.voice);
        voiceLoadProvenance.delete(record.voice);
        for (const [order, cue] of pendingPlays) if (cue.voice === record.voice) pendingPlays.delete(order);
      }
    }
  }
  throw new Error(`the shipped page did not send the exact fixture MIDI cue under the expected SF3 bank or its play acknowledgement: ${JSON.stringify(records)}`);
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
async function markWorkletCaptureGeneration(page, acknowledgement, generation, active) {
  return page.evaluate(({ acknowledgement, generation, active }) => new Promise((resolve, reject) => {
    const entry = window.__tkrMobileAudioNodes?.get(acknowledgement.nodeIdentity);
    const node = entry?.node;
    if (entry?.nodeIdentity !== acknowledgement.nodeIdentity
      || entry?.processorId !== acknowledgement.processorId || node === undefined) {
      reject(new Error(`selected cue processor/context is unavailable for native capture generation ${generation}`));
      return;
    }
    const timer = setTimeout(() => {
      node.port.removeEventListener("message", receive);
      reject(new Error(`selected worklet did not acknowledge native capture generation ${generation}`));
    }, 10_000);
    const receive = ({ data }) => {
      if (data?.kind !== "tkr.proof.capture-window-ack" || data.generation !== generation) return;
      clearTimeout(timer);
      node.port.removeEventListener("message", receive);
      if (data.nodeIdentity !== acknowledgement.nodeIdentity || data.active !== active
        || !Number.isSafeInteger(data.currentFrame) || !Number.isInteger(data.sampleRate) || data.sampleRate <= 0) {
        reject(new Error(`selected worklet acknowledged the wrong capture context/state: ${JSON.stringify(data)}`));
        return;
      }
      resolve({ generation, active, nodeIdentity: data.nodeIdentity, currentFrame: data.currentFrame,
        sampleRate: data.sampleRate });
    };
    node.port.addEventListener("message", receive);
    node.port.start();
    node.port.postMessage({ kind: "tkr.proof.capture-window", generation, active });
  }), { acknowledgement, generation, active });
}

export async function setSelectedOutputGate(page, acknowledgement, phaseId, gain, drainFrames = 12_000) {
  return page.evaluate(({ acknowledgement, phaseId, gain, drainFrames }) => new Promise((resolve, reject) => {
    const entry = window.__tkrMobileAudioNodes?.get(acknowledgement.nodeIdentity);
    const gateEntry = window.__tkrMobileOutputGates?.find((candidate) => candidate.nodeIdentity === acknowledgement.nodeIdentity);
    const tap = window.__tkrMobileOutputTaps?.get(acknowledgement.nodeIdentity);
    const context = entry?.context;
    if (entry?.processorId !== acknowledgement.processorId || gateEntry?.processorId !== acknowledgement.processorId
      || gateEntry?.context !== context || tap?.connectedToDestination !== true || context?.state !== "running"
      || !Number.isInteger(tap.connectionGeneration) || (gain !== 0 && gain !== 1)
      || !Number.isInteger(drainFrames) || drainFrames < 12_000) {
      reject(new Error(`selected cue route cannot enter ${phaseId}: ${JSON.stringify({
        nodeIdentity: acknowledgement.nodeIdentity, processorId: acknowledgement.processorId,
        contextState: context?.state ?? null, connectedToDestination: tap?.connectedToDestination ?? false,
      })}`));
      return;
    }
    const node = entry.node;
    const sampleRate = context.sampleRate;
    const targetFrame = Math.ceil(context.currentTime * sampleRate) + 128;
    const diagnostics = { controlReceiveCount: 0, renderProgressCount: 0, acknowledgementSendCount: 0,
      acknowledgementReceiveCount: 0, wrongNodeCount: 0, lastWorkletMessage: null };
    const recentTrace = () => (window.__tkrMobileOutputRecords ?? [])
      .filter((record) => record.nodeIdentity === acknowledgement.nodeIdentity
        && record.seq > (acknowledgement.seq ?? 0))
      .slice(-12)
      .map(({ direction, kind, seq, phaseId, currentFrame, processCallCount, firstRenderedFrame,
        lastRenderedFrame, renderedQuanta, observedFrame }) => ({
        direction, kind, seq, phaseId, currentFrame, processCallCount, firstRenderedFrame,
        lastRenderedFrame, renderedQuanta, observedFrame,
      }));
    const failureDetails = () => ({
      phaseId, gain, nodeIdentity: acknowledgement.nodeIdentity, processorId: acknowledgement.processorId,
      contextState: context.state ?? null, contextCurrentTime: context.currentTime ?? null,
      contextSampleRate: context.sampleRate ?? null, contextCount: window.__tkrMobileAudioContexts?.size ?? null,
      connectedToDestination: tap.connectedToDestination, connectionGeneration: tap.connectionGeneration,
      targetFrame, drainFrames, ...diagnostics, recentTrace: recentTrace(),
    });
    const fail = (message) => {
      clearTimeout(timer);
      node.port.removeEventListener("message", receive);
      reject(new Error(`${message}: ${JSON.stringify(failureDetails())}`));
    };
    const timer = setTimeout(() => fail(`selected worklet did not drain the ${phaseId} output gate transition`), 10_000);
    const receive = ({ data }) => {
      if (data?.phaseId !== phaseId) return;
      diagnostics.lastWorkletMessage = data.kind;
      if (data.nodeIdentity !== acknowledgement.nodeIdentity) {
        diagnostics.wrongNodeCount += 1;
        fail("gate-phase diagnostic came from an unexpected worklet node");
        return;
      }
      if (data.kind === "tkr.proof.gate-phase-received") {
        diagnostics.controlReceiveCount += 1;
        diagnostics.workletCurrentFrame = data.currentFrame ?? null;
        diagnostics.workletProcessCallCountAtControl = data.processCallCount ?? null;
        diagnostics.workletControlReceiveCount = data.controlReceiveCount ?? null;
        diagnostics.workletLifetimeControlReceiveCount = data.lifetimeControlReceiveCount ?? null;
        diagnostics.workletSampleRate = data.sampleRate ?? null;
        return;
      }
      if (data.kind === "tkr.proof.gate-phase-progress") {
        diagnostics.renderProgressCount += 1;
        diagnostics.firstRenderedFrame = data.firstRenderedFrame ?? null;
        diagnostics.lastRenderedFrame = data.lastRenderedFrame ?? null;
        diagnostics.renderedQuanta = data.renderedQuanta ?? null;
        diagnostics.workletProcessCallCountAtProgress = data.processCallCount ?? null;
        return;
      }
      if (data.kind === "tkr.proof.gate-phase-ack-sent") {
        diagnostics.acknowledgementSendCount += 1;
        diagnostics.acknowledgementSentFrame = data.observedFrame ?? null;
        diagnostics.renderedQuantaAtSend = data.renderedQuanta ?? null;
        diagnostics.workletAcknowledgementSendCount = data.acknowledgementSendCount ?? null;
        diagnostics.workletLifetimeAcknowledgementSendCount = data.lifetimeAcknowledgementSendCount ?? null;
        return;
      }
      if (data.kind === "tkr.proof.gate-phase-error") {
        fail(`selected worklet rejected ${phaseId} gate transition: ${data.reason}`);
        return;
      }
      if (data.kind !== "tkr.proof.gate-phase-ack") return;
      diagnostics.acknowledgementReceiveCount += 1;
      if (diagnostics.controlReceiveCount !== 1 || diagnostics.workletControlReceiveCount !== 1
        || diagnostics.renderProgressCount < 1 || diagnostics.acknowledgementSendCount !== 1
        || diagnostics.workletAcknowledgementSendCount !== 1 || diagnostics.acknowledgementReceiveCount !== 1
        || data.gain !== gain || data.targetFrame !== targetFrame || data.drainFrames !== drainFrames
        || data.sampleRate !== sampleRate || data.observedFrame < targetFrame + drainFrames) {
        fail("selected worklet gate-phase acknowledgement is inconsistent");
        return;
      }
      clearTimeout(timer);
      node.port.removeEventListener("message", receive);
      resolve({ phaseId, gain, nodeIdentity: data.nodeIdentity, contextId: entry.contextId,
        processorId: acknowledgement.processorId, connectionGeneration: tap.connectionGeneration,
        targetFrame, observedFrame: data.observedFrame, sampleRate, drainFrames,
        gateDiagnostics: { ...diagnostics } });
    };
    node.port.addEventListener("message", receive);
    node.port.start();
    gateEntry.gain.cancelScheduledValues(context.currentTime);
    gateEntry.gain.setValueAtTime(gain, targetFrame / sampleRate);
    node.port.postMessage({ kind: "tkr.proof.gate-phase", phaseId, gain, targetFrame, drainFrames });
  }), { acknowledgement, phaseId, gain, drainFrames });
}

export function summarizeWorkletPhase(quanta, nodeIdentity, generation, overwriteCount) {
  const tagged = Array.isArray(quanta) ? quanta.filter((quantum) => quantum?.captureGeneration === generation) : [];
  const sampleRate = tagged.length > 0 ? tagged[0].sampleRate : null;
  const malformed = tagged.some((quantum) => quantum.nodeIdentity !== nodeIdentity
    || !Number.isInteger(quantum.seq) || !Number.isSafeInteger(quantum.currentFrame)
    || !Number.isInteger(quantum.frames) || quantum.frames <= 0 || !Number.isInteger(quantum.channels)
    || quantum.channels <= 0 || !Number.isInteger(quantum.sampleRate) || quantum.sampleRate <= 0
    || !Number.isFinite(quantum.peak) || quantum.peak < 0);
  let sequenceGaps = 0;
  let frameGaps = 0;
  for (let index = 1; index < tagged.length; index += 1) {
    const previous = tagged[index - 1];
    const current = tagged[index];
    if (current.seq !== previous.seq + 1) sequenceGaps += 1;
    if (current.currentFrame !== previous.currentFrame + previous.frames) frameGaps += 1;
  }
  const frames = tagged.reduce((total, quantum) => total + quantum.frames, 0);
  const nonzeroQuanta = tagged.filter((quantum) => quantum.peak > 0).length;
  const valid = Number.isInteger(generation) && generation > 0 && typeof nodeIdentity === "string"
    && Number.isInteger(overwriteCount) && overwriteCount === 0 && tagged.length >= 100 && !malformed
    && tagged.every((quantum) => quantum.sampleRate === sampleRate) && sequenceGaps === 0 && frameGaps === 0
    && Number.isInteger(sampleRate) && sampleRate > 0 && frames >= sampleRate * 0.9 && nonzeroQuanta >= 2;
  const reason = !Number.isInteger(overwriteCount) ? "worklet phase overwrite count is missing or malformed"
    : overwriteCount !== 0 ? "worklet phase evidence overflowed"
      : tagged.length === 0 ? "selected worklet has no quanta for the native generation"
        : malformed ? "selected worklet phase evidence is malformed or from another node"
          : sequenceGaps > 0 ? "selected worklet phase sequence has gaps"
            : frameGaps > 0 ? "selected worklet phase frame timeline has gaps"
              : tagged.length < 100 || frames < (sampleRate ?? 0) * 0.9
                ? "selected worklet did not render across the full phase"
                : nonzeroQuanta < 2 ? "selected worklet was not nonzero across multiple render quanta" : null;
  return {
    valid, reason, nodeIdentity, windowGeneration: generation, sampleRate, frames, quantumCount: tagged.length,
    nonzeroQuanta, peak: tagged.length === 0 ? null : tagged.reduce((peak, quantum) => Math.max(peak, quantum.peak), 0),
    firstFrame: tagged.length === 0 ? null : tagged[0].currentFrame,
    endFrame: tagged.length === 0 ? null : tagged.at(-1).currentFrame + tagged.at(-1).frames,
    sequenceGaps, frameGaps, overwriteCount,
  };
}

export function classifyCausalCueCapture({
  cue, phases, outputTrace, outputTraceOverflow, contextEvents, contextEventOverflow, workletOverflow,
  workletDiagnosticRingOverwrites = 0,
  minFrames = 24_000, minDurationMs = 1_000,
}) {
  const fail = (reason, detail = undefined) => ({ ok: false, reason, ...(detail === undefined ? {} : { detail }) });
  const names = ["open-before", "muted", "open-after"];
  if (!cue || typeof cue.nodeIdentity !== "string" || !Number.isInteger(cue.processorId)
    || !Number.isInteger(cue.contextId) || !Number.isInteger(cue.voice) || !Number.isInteger(cue.playOrder)
    || !Number.isInteger(cue.playAcknowledgementOrder) || cue.playAcknowledgementOrder <= cue.playOrder
    || cue.loop !== true) return fail("selected cue identity or acknowledged loop play is incomplete");
  if (!Array.isArray(phases) || phases.length !== 3) return fail("the three ordered native capture phases are incomplete");
  if (!Array.isArray(outputTrace) || outputTrace.length === 0) return fail("complete page AudioWorklet event trace is missing");
  if (outputTraceOverflow || contextEventOverflow || workletOverflow) {
    return fail("proof evidence overflowed; event and render trace completeness cannot be established");
  }
  if (!Array.isArray(contextEvents) || contextEvents.length === 0) return fail("AudioContext lifecycle trace is missing");
  if (contextEvents.some((event) => event.contextId !== cue.contextId || event.state === "closed")) {
    return fail("selected AudioContext was replaced or closed during the cue capture");
  }
  const playAck = outputTrace.find((event) => event.direction === "in" && event.kind === "tkr.proof.play-ack"
    && event.nodeIdentity === cue.nodeIdentity && Number.isInteger(event.seq)
    && event.voice === cue.voice && event.requestOrder === cue.playOrder);
  if (playAck === undefined) return fail("page trace does not acknowledge the exact selected cue play");
  const postCue = outputTrace.filter((event) => event.seq > playAck.seq);
  const replacement = postCue.find((event) => event.nodeIdentity === cue.nodeIdentity
    && ((event.direction === "out" && ["load", "prepared"].includes(event.kind)
      && (event.voice === cue.voice || event.asset === cue.midiAsset))
      || (event.direction === "out" && event.kind === "setBank")
      || (event.direction === "in" && ["ended", "error", "decoder.error"].includes(event.kind)
        && (event.voice === null || event.voice === cue.voice))
      || (event.direction === "out" && ["stop", "pause", "resume", "setLoop"].includes(event.kind)
        && event.voice === cue.voice)));
  if (replacement !== undefined) return fail("selected cue or bank changed after its play acknowledgement", replacement);
  const competing = postCue.find((event) => event.direction === "out" && ["play", "resume"].includes(event.kind));
  if (competing !== undefined) return fail("another route or voice started during the causal capture", competing);
  const active = new Set();
  for (const event of outputTrace.filter((entry) => entry.seq <= playAck.seq).sort((a, b) => a.seq - b.seq)) {
    if (event.voice === null || event.voice === undefined || typeof event.nodeIdentity !== "string") continue;
    const key = `${event.nodeIdentity}:${event.voice}`;
    if (event.direction === "out" && ["play", "resume"].includes(event.kind)) active.add(key);
    else if ((event.direction === "out" && ["stop", "pause"].includes(event.kind))
      || (event.direction === "in" && event.kind === "ended")) active.delete(key);
  }
  for (const key of active) if (key !== `${cue.nodeIdentity}:${cue.voice}`) {
    return fail("another voice was active when the selected cue began", { active: [...active] });
  }
  let previousGeneration = null;
  let previousWorkletEndFrame = null;
  let previousAckFrame = null;
  let routeGeneration = null;
  let sampleRate = null;
  const summaries = [];
  for (const [index, name] of names.entries()) {
    const phase = phases[index];
    const expectedGain = name === "muted" ? 0 : 1;
    const capture = phase?.capture;
    const route = phase?.route;
    const transition = phase?.transition;
    const worklet = phase?.worklet;
    if (phase?.name !== name) return fail(`native capture phases are out of order; expected ${name}`, phase);
    if (!capture || capture.status !== "recording" || !Number.isInteger(capture.windowGeneration)
      || !Number.isInteger(capture.frames) || capture.frames < minFrames || capture.durationMs < minDurationMs
      || capture.sampleRate !== 48_000 || capture.channels !== 2 || !Number.isInteger(capture.readBlocks)
      || !Number.isInteger(capture.nonzeroBlocks) || capture.readBlocks < 2
      || !Number.isInteger(capture.targetUid) || capture.targetUid < 0) {
      return fail(`${name} native capture is incomplete, short, or not scoped to the target UID`, capture);
    }
    if (previousGeneration !== null && capture.windowGeneration !== previousGeneration + 1) {
      return fail("native capture generations are not consecutive and fresh", capture);
    }
    previousGeneration = capture.windowGeneration;
    if (!route || route.nodeIdentity !== cue.nodeIdentity || route.contextId !== cue.contextId
      || route.processorId !== cue.processorId || route.connectedToDestination !== true
      || !Number.isInteger(route.connectionGeneration) || route.contextState !== "running" || route.contextCount !== 1
      || !transition || transition.phaseId !== name || transition.nodeIdentity !== cue.nodeIdentity
      || transition.contextId !== cue.contextId || transition.processorId !== cue.processorId
      || transition.gain !== expectedGain || transition.connectionGeneration !== route.connectionGeneration
      || !Number.isSafeInteger(transition.targetFrame) || !Number.isSafeInteger(transition.observedFrame)
      || !Number.isInteger(transition.drainFrames) || transition.observedFrame < transition.targetFrame + transition.drainFrames
      || transition.drainFrames < 12_000 || !Number.isInteger(transition.sampleRate) || transition.sampleRate <= 0) {
      return fail(`${name} selected-route gain transition was not acknowledged after a same-context drain`, { route, transition });
    }
    if (routeGeneration === null) routeGeneration = route.connectionGeneration;
    if (route.connectionGeneration !== routeGeneration) return fail("selected output route reconnected during capture", route);
    if (previousAckFrame !== null && (transition.targetFrame <= previousAckFrame
      || transition.observedFrame <= previousAckFrame)) return fail("selected worklet gate phases are not causally ordered", transition);
    previousAckFrame = transition.observedFrame;
    if (capture.windowGeneration !== worklet?.windowGeneration || worklet.nodeIdentity !== cue.nodeIdentity
      || worklet.valid !== true || worklet.quantumCount < 100 || worklet.nonzeroQuanta < 2
      || worklet.sampleRate !== transition.sampleRate || worklet.endFrame <= worklet.firstFrame
      || (previousWorkletEndFrame !== null && worklet.firstFrame <= previousWorkletEndFrame)) {
      return fail(`${name} selected worklet render witness is missing, discontinuous, or from the wrong generation`, worklet);
    }
    if (sampleRate === null) sampleRate = worklet.sampleRate;
    if (worklet.sampleRate !== sampleRate) return fail("selected worklet sample rate changed between phases", worklet);
    previousWorkletEndFrame = worklet.endFrame;
    if (expectedGain === 1) {
      if (!(capture.nonzeroSamples > 0) || !(capture.peakNormalized > 0) || !(capture.rmsNormalized > 0)
        || capture.nonzeroBlocks < 2) return fail(`${name} native PCM was not nonzero across multiple capture blocks`, capture);
    } else if (capture.nonzeroSamples !== 0 || capture.peakNormalized !== 0 || capture.rmsNormalized !== 0
      || capture.nonzeroBlocks !== 0) return fail("muted selected-route native control was not exactly silent", capture);
    summaries.push({ name, generation: capture.windowGeneration, gain: expectedGain, nativeFrames: capture.frames,
      nativeBlocks: capture.readBlocks, nativeNonzeroBlocks: capture.nonzeroBlocks,
      workletFrames: worklet.frames, workletNonzeroQuanta: worklet.nonzeroQuanta,
      firstFrame: worklet.firstFrame, endFrame: worklet.endFrame });
  }
  if (contextEvents.some((event) => event.seq > playAck.seq && event.state !== "running")) {
    return fail("selected AudioContext changed state after cue play");
  }
  return { ok: true, phases: summaries, selectedNodeIdentity: cue.nodeIdentity, selectedVoice: cue.voice,
    routeGeneration, sampleRate, workletDiagnosticRingOverwrites };
}

export async function runAndroidAudioCapture({ adb, runAdb, page, playerAppId, playerAppLabel, captureApk, enterBoard, evidenceFile }) {
  adb("install", "-r", captureApk);
  adb("shell", "pm", "clear", captureAppId);
  adb("shell", "pm", "grant", captureAppId, "android.permission.RECORD_AUDIO");
  adb("shell", "am", "start", "-n", `${captureAppId}/.CaptureActivity`);
  let captureStopped = false;
  const stopCapture = () => {
    const result = runAdb("shell", "am", "broadcast", "-a", "com.tkreawakened.audiocapture.STOP", "-p", captureAppId);
    if (result.status !== 0) throw new Error(`could not stop the Android audio capture service: ${result.stderr || result.stdout}`);
    captureStopped = true;
  };
  try {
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
    const releasedCueVoice = await page.evaluate(() => {
      if (typeof window.__tkrMobileReleaseFixtureCue !== "function") throw new Error("fixture MIDI cue release hook is missing");
      const voice = window.__tkrMobilePendingCueVoice;
      if (voice === null) throw new Error("fixture MIDI cue voice is missing");
      window.__tkrMobileReleaseFixtureCue();
      return voice;
    });
    await page.waitForFunction((voice) => {
      const acknowledgement = window.__tkrMobileFixtureCuePlayAcknowledgement;
      return acknowledgement?.voice === voice && Number.isInteger(acknowledgement.seq);
    }, releasedCueVoice, { timeout: 10_000 });
    const cuePlayAcknowledgement = await page.evaluate(() => {
      const acknowledgement = window.__tkrMobileFixtureCuePlayAcknowledgement;
      const entry = window.__tkrMobileAudioNodes?.get(acknowledgement?.nodeIdentity);
      return { ...acknowledgement, contextId: entry?.contextId ?? null,
        contextState: entry?.context?.state ?? null, contextCount: window.__tkrMobileAudioContexts?.size ?? 0 };
    });
    if (cuePlayAcknowledgement.kind !== "tkr.proof.play-ack" || cuePlayAcknowledgement.voice !== releasedCueVoice
      || !Number.isInteger(cuePlayAcknowledgement.processorId) || typeof cuePlayAcknowledgement.nodeIdentity !== "string"
      || !Number.isInteger(cuePlayAcknowledgement.requestOrder) || !Number.isInteger(cuePlayAcknowledgement.contextId)
      || cuePlayAcknowledgement.contextState !== "running" || cuePlayAcknowledgement.contextCount !== 1) {
      throw new Error(`fixture cue play acknowledgement did not identify the selected running processor/context and released voice: ${JSON.stringify(cuePlayAcknowledgement)}`);
    }
    const phases = [];
    const phasePlan = [{ name: "open-before", gain: 1 }, { name: "muted", gain: 0 }, { name: "open-after", gain: 1 }];
    for (const { name, gain } of phasePlan) {
      const previousWindow = captureReport(runAdb);
      if (previousWindow?.status !== "recording" || !Number.isInteger(previousWindow.windowGeneration)) {
        throw new Error(`cannot prepare selected worklet for ${name} native capture: ${JSON.stringify(previousWindow)}`);
      }
      const expectedGeneration = previousWindow.windowGeneration + 1;
      const transition = await setSelectedOutputGate(page, cuePlayAcknowledgement, name, gain);
      const started = await markWorkletCaptureGeneration(page, cuePlayAcknowledgement, expectedGeneration, true);
      const windowInfo = await markAudioCaptureWindow(runAdb, `${name} selected-cue capture window`);
      if (windowInfo.windowGeneration !== expectedGeneration) {
        throw new Error(`native capture generation changed while preparing selected worklet: ${JSON.stringify({ expectedGeneration, windowInfo, previousWindow })}`);
      }
      const capture = await waitForCaptureReport(runAdb, (report) => report.status === "recording"
        && report.windowGeneration === windowInfo.windowGeneration && report.durationMs >= 1_000,
      `measuring ${name} selected-cue PCM`, 20_000);
      const stopped = await markWorkletCaptureGeneration(page, cuePlayAcknowledgement, windowInfo.windowGeneration, false);
      const route = await page.evaluate((nodeIdentity) => {
        const entry = window.__tkrMobileAudioNodes?.get(nodeIdentity);
        const tap = window.__tkrMobileOutputTaps?.get(nodeIdentity);
        return {
          nodeIdentity: tap?.nodeIdentity ?? null,
          processorId: tap?.processorId ?? null,
          contextId: entry?.contextId ?? null,
          contextState: entry?.context?.state ?? null,
          contextCount: window.__tkrMobileAudioContexts?.size ?? 0,
          connectedToDestination: tap?.connectedToDestination === true,
          connectionGeneration: tap?.connectionGeneration ?? null,
        };
      }, cuePlayAcknowledgement.nodeIdentity);
      phases.push({ name, capture, route, transition, workletGenerationMarkers: { started, stopped } });
    }
    const after = await page.evaluate(() => {
      window.__tkrDiagnostics?.(true);
      return {
        timeOrigin: performance.timeOrigin,
        tick: window.__mobile?.tick ?? -1,
        board: window.__mobile?.board ?? null,
        fatalError: window.__mobile?.error ?? null,
        statusText: document.querySelector("#live-status")?.textContent ?? "",
      };
    });
    if (after.timeOrigin !== before.timeOrigin) throw new Error(`Android playback changed the instrumented WebView session: ${before.timeOrigin} -> ${after.timeOrigin}`);
    if (after.board === null || after.tick <= before.tick) throw new Error(`SF3 playback did not advance the same mobile live session: ${JSON.stringify({ before, after })}`);
    if (after.fatalError !== null || after.statusText.toLowerCase().includes("audio")) {
      throw new Error(`mobile player reported an audio failure during SF3 playback: ${JSON.stringify(after)}`);
    }
    const pageTrace = await page.evaluate(() => ({
      outputTrace: window.__tkrMobileOutputRecords.map(({ bytes, ...record }) => record),
      outputTraceOverflow: window.__tkrMobileOutputRecordOverflow === true,
      contextEvents: window.__tkrMobileAudioContextEvents ?? [],
      contextEventOverflow: window.__tkrMobileAudioContextEventOverflow === true,
    }));
    stopCapture();
    const finalCapture = await waitForCaptureReport(runAdb, (report) => report.status === "complete",
      "finishing Android playback capture", 10_000);
    if (finalCapture.targetPackage !== playerAppId || finalCapture.targetUid < 0) {
      throw new Error(`playback capture was not scoped to the shipped player UID: ${JSON.stringify(finalCapture)}`);
    }
    if (finalCapture.targetSdkVersion < 29) {
      throw new Error(`native playback capture did not verify the player's target SDK policy: ${JSON.stringify(finalCapture)}`);
    }
    return {
      consentAction,
      phases,
      cuePlayAcknowledgement,
      outputTrace: pageTrace.outputTrace,
      outputTraceOverflow: pageTrace.outputTraceOverflow,
      contextEvents: pageTrace.contextEvents,
      contextEventOverflow: pageTrace.contextEventOverflow,
      sameSession: { before, after, boardEntry: board },
      rawPcmPersisted: false,
    };
  } finally {
    if (!captureStopped) {
      try { stopCapture(); } catch {}
    }
  }
}
