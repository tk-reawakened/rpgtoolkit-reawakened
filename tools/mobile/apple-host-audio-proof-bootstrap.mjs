import { App } from "@capacitor/app";
import { Capacitor } from "@capacitor/core";
import { Device } from "@capacitor/device";
import { Directory, Encoding, Filesystem } from "@capacitor/filesystem";
import { validateAppleCompressedAudioProof } from "./compressed-audio-proof.mjs";
import { verifyAppleProofArtifactProvenance } from "./apple-host-audio-proof-provenance.mjs";

const page = globalThis.window;
const hex = (bytes) => [...bytes].map((byte) => byte.toString(16).padStart(2, "0")).join("");
const digest = async (bytes) => hex(new Uint8Array(await crypto.subtle.digest("SHA-256", bytes)));
const pageNonce = hex(crypto.getRandomValues(new Uint8Array(32)));
globalThis.__tkrAppleProofPageNonce = pageNonce;
const asBytes = (value) => value instanceof Uint8Array ? value : value instanceof ArrayBuffer ? new Uint8Array(value) : null;
const normalizeAsset = (asset) => String(asset).replaceAll("\\", "/").replace(/^\/+/, "").toLowerCase();
const decodeInputs = [];
const decodeTasks = [];
const integrityTasks = [];
const integrityRows = new Map();
const captureErrors = [];
const requests = new Map();
const requestsByLoad = new Map();
const preparedIds = new WeakMap();
const audioNodes = new Map();
let proofManifest = null;
let requestSequence = 0;
let recordSequence = 0;
let contextSequence = 0;
let nodeSequence = 0;
let probe = null;
let started = false;
let pollTimer = null;
let inFlight = false;
let finalized = false;

const status = document.createElement("pre");
status.id = "apple-audio-proof-status";
status.style.cssText = "position:fixed;z-index:1001;top:12px;left:12px;right:12px;max-height:42dvh;overflow:auto;margin:0;padding:10px;background:#111;color:#fff;border:1px solid #aaa;font:12px/1.4 ui-monospace,monospace;white-space:pre-wrap";
status.textContent = "Apple host proof collector ready. Tap Start. On iOS, use an external keyboard for trusted Enter/P key events; press Enter until the demo board appears, then P.";
const startButton = document.createElement("button");
startButton.id = "apple-audio-proof-start";
startButton.type = "button";
startButton.textContent = "Start compressed audio proof";
startButton.style.cssText = "position:fixed;z-index:1002;top:12px;right:12px;padding:12px;font:600 16px system-ui";
const startInput = document.createElement("input");
startInput.id = "apple-audio-proof-key-input";
startInput.type = "text";
startInput.inputMode = "text";
startInput.autocapitalize = "off";
startInput.autocomplete = "off";
startInput.spellcheck = false;
startInput.placeholder = "Enter board, then press P";
startInput.setAttribute("aria-label", "Use a real keyboard: Enter the demo board, then press P; iOS requires an external keyboard");
startInput.style.cssText = "position:fixed;z-index:1002;top:116px;right:12px;width:230px;padding:10px;font:14px system-ui";
const downloadButton = document.createElement("button");
downloadButton.id = "apple-audio-proof-download";
downloadButton.type = "button";
downloadButton.textContent = "Download proof JSON";
downloadButton.disabled = true;
downloadButton.style.cssText = "position:fixed;z-index:1002;top:64px;right:12px;padding:12px;font:600 16px system-ui";
document.body.append(status, startButton, downloadButton, startInput);
const setStatus = (message) => { status.textContent = message; };
function waitForTrustedKey(key) {
  return new Promise((resolve, reject) => {
    const listener = (event) => {
      if (!event.isTrusted || typeof event.key !== "string" || event.key.toLowerCase() !== key.toLowerCase()) return;
      page.removeEventListener("keydown", listener);
      globalThis.clearTimeout(timer);
      resolve();
    };
    const timer = globalThis.setTimeout(() => {
      page.removeEventListener("keydown", listener);
      reject(new Error(`operator did not press ${key} within 180 seconds`));
    }, 180_000);
    page.addEventListener("keydown", listener);
  });
}

const hostAudioProof = {
  begin(context, load) {
    const asset = normalizeAsset(load.asset);
    if (!asset.startsWith("media/host-")) return null;
    const fixture = proofManifest?.compressedAudio.fixtures.find((row) => normalizeAsset(row.asset) === asset);
    const bytes = asBytes(load.data);
    const matches = [...audioNodes.values()].filter((entry) => entry.context === context && entry.processorName === "tkr-pcm-processor");
    if (fixture === undefined || bytes === null || matches.length !== 1) {
      captureErrors.push(`${asset}: host load has no unique worklet or package-entry identity`);
      return null;
    }
    const requestId = `apple-audio-${++requestSequence}`;
    const node = matches[0];
    const row = { requestId, contextId: context.__tkrMobileProofContextId, nodeIdentity: node.nodeIdentity,
      node, asset, format: fixture.format, voice: load.voice, inputRecord: null };
    requests.set(requestId, row);
    requestsByLoad.set(`${row.contextId}:${row.voice}:${asset}`, requestId);
    const integrity = { format: fixture.format, asset: fixture.asset, sha256: null,
      size: bytes.byteLength, formatIdentity: fixture.format };
    integrityRows.set(fixture.format, integrity);
    integrityTasks.push(digest(bytes.slice()).then((sha256) => {
      integrity.sha256 = sha256;
      if (integrity.size !== fixture.size || sha256 !== fixture.sha256) {
        captureErrors.push(`${fixture.format}: loaded package entry differs from the pinned asset identity`);
      }
    }));
    node.node.port.postMessage({ kind: "tkr.proof.host-load", requestId, asset: load.asset,
      format: fixture.format, voice: load.voice, track: load.track, dataByteLength: bytes.byteLength });
    return requestId;
  },
  rejected(context, load, error) {
    const asset = normalizeAsset(load.asset);
    if (!asset.startsWith("media/host-")) return;
    const contextId = context.__tkrMobileProofContextId;
    const requestId = requestsByLoad.get(`${contextId}:${load.voice}:${asset}`);
    const row = typeof requestId === "string" ? requests.get(requestId) : undefined;
    if (row === undefined) {
      captureErrors.push(`${asset}: host decoder rejection has no matching load identity`);
      return;
    }
    const candidate = error;
    const code = candidate?.code === "format.malformed" ? candidate.code : "format.unsupported";
    row.node.node.port.postMessage({ kind: "tkr.proof.host-error", requestId, asset: load.asset,
      voice: load.voice, track: load.track, code, detail: error instanceof Error ? error.message : String(error) });
  },
  decoderInput(decodeContext, buffer) {
    const activeRequestId = decodeContext.__tkrMobileActiveHostAudioRequestId ?? page.__tkrMobileActiveHostAudioRequestId ?? null;
    const contextId = decodeContext.__tkrMobileProofContextId;
    let row = typeof activeRequestId === "string" ? requests.get(activeRequestId) : undefined;
    if (row?.contextId !== contextId) {
      const unmatched = [...requests.values()].filter((request) => request.contextId === contextId && request.inputRecord === null);
      row = unmatched.length === 1 ? unmatched[0] : undefined;
    }
    const bytes = asBytes(buffer);
    if (row === undefined || bytes === null || bytes.byteLength > 1_048_576 || decodeInputs.length >= 32) return null;
    const requestId = row.requestId;
    const input = { requestId, nodeIdentity: row.nodeIdentity, contextId: row.contextId, seq: ++recordSequence,
      asset: row.asset, voice: row.voice, byteLength: bytes.byteLength, sha256: null,
      resultRequestId: null, resultVoice: null, resultAsset: null };
    row.inputRecord = input;
    decodeInputs.push(input);
    decodeTasks.push(digest(bytes.slice()).then((sha256) => { input.sha256 = sha256; }));
    return requestId;
  },
  tagPrepared(_decoded, result, requestId) {
    if (typeof requestId === "string") preparedIds.set(result, requestId);
  },
  prepared(context, load, result, expectedRequestId) {
    const requestId = preparedIds.get(result) ?? null;
    const row = typeof expectedRequestId === "string" ? requests.get(expectedRequestId) : undefined;
    if (row === undefined || requestId !== expectedRequestId || row.contextId !== context.__tkrMobileProofContextId
      || row.voice !== load.voice || row.asset !== normalizeAsset(load.asset)) return null;
    if (row.inputRecord !== null) {
      row.inputRecord.resultRequestId = requestId;
      row.inputRecord.resultVoice = load.voice;
      row.inputRecord.resultAsset = row.asset;
    }
    return requestId;
  },
};
page.__tkrMobileHostAudioProof = hostAudioProof;
page.__tkrMobileAudioNodes = audioNodes;
page.__tkrAppleAudioProofAttach = (context, node) => {
  if (!Number.isInteger(context.__tkrMobileProofContextId)) context.__tkrMobileProofContextId = ++contextSequence;
  const nodeIdentity = `${context.__tkrMobileProofContextId}:${++nodeSequence}`;
  audioNodes.set(nodeIdentity, { context, contextId: context.__tkrMobileProofContextId,
    nodeIdentity, node, processorName: "tkr-pcm-processor" });
  node.__tkrMobileProofNodeIdentity = nodeIdentity;
  node.port.postMessage({ kind: "tkr.proof.node-identity", nodeIdentity });
  if (probe !== null) return;
  try {
    probe = new AudioWorkletNode(context, "tkr-wasm-source-probe");
    const muted = context.createGain();
    muted.gain.value = 0;
    probe.connect(muted);
    muted.connect(context.destination);
  } catch (error) {
    setStatus(`Unable to attach proof observer to production AudioContext: ${String(error)}`);
  }
};

async function chromiumRuntimeIdentity(userAgent) {
  const clientHints = navigator.userAgentData ?? null;
  let highEntropy = null;
  if (typeof clientHints?.getHighEntropyValues === "function") {
    try {
      highEntropy = await clientHints.getHighEntropyValues(["fullVersionList", "platformVersion", "architecture", "model"]);
    } catch {}
  }
  const brands = Array.isArray(highEntropy?.fullVersionList) ? highEntropy.fullVersionList
    : Array.isArray(clientHints?.brands) ? clientHints.brands : [];
  const chromiumBrand = brands.find(({ brand }) => /^(?:Chromium|Google Chrome)$/u.test(brand));
  const chromiumToken = userAgent.match(/(?:Chromium|Chrome)\/([\d.]+)/u)?.[1] ?? null;
  const platform = highEntropy?.platform || clientHints?.platform || navigator.platform || "";
  const osName = /^(?:macOS|MacIntel|MacPPC)$/iu.test(platform) ? "macOS"
    : /^(?:Windows|Win32|Win64)$/iu.test(platform) ? "Windows"
      : /^Linux/iu.test(platform) ? "Linux"
        : /^Android/iu.test(platform) ? "Android"
          : /^iOS/iu.test(platform) ? "iOS" : platform || null;
  const platformVersion = typeof highEntropy?.platformVersion === "string"
    && highEntropy.platformVersion !== "0.0.0" && highEntropy.platformVersion.length > 0
    ? highEntropy.platformVersion : null;
  return {
    browserName: chromiumBrand?.brand === "Google Chrome" ? "Google Chrome"
      : chromiumBrand?.brand === "Chromium" || chromiumToken !== null ? "Chromium" : null,
    browserVersion: chromiumBrand?.version ?? chromiumToken,
    browserVersionSource: chromiumBrand?.version && Array.isArray(highEntropy?.fullVersionList)
      ? "navigator-user-agent-client-hints-full-version-list" : chromiumToken !== null ? "navigator-user-agent-token" : "unavailable",
    osName,
    osVersion: platformVersion,
    osVersionSource: platformVersion === null ? "not-exposed-by-browser" : "navigator-user-agent-client-hints-platform-version",
    architecture: typeof highEntropy?.architecture === "string" ? highEntropy.architecture : null,
    model: typeof highEntropy?.model === "string" ? highEntropy.model : null,
    identitySource: highEntropy === null ? "navigator-user-agent-and-platform" : "navigator-user-agent-client-hints",
  };
}

async function hostIdentity(manifest) {
  const userAgent = navigator.userAgent;
  const webkitUserAgentToken = userAgent.match(/AppleWebKit\/([\d.]+)/u)?.[1] ?? null;
  const automationHints = [];
  if (navigator.webdriver === true) automationHints.push("navigator.webdriver=true");
  if ("__playwright" in globalThis || "playwright" in globalThis) automationHints.push("Playwright global present");
  const capacitorPlatform = typeof Capacitor.getPlatform === "function" ? Capacitor.getPlatform() : "web";
  if (capacitorPlatform === "ios") {
    const [deviceInfo, appInfo] = await Promise.all([Device.getInfo(), App.getInfo()]);
    if (deviceInfo.platform !== "ios" || deviceInfo.operatingSystem !== "ios"
      || typeof deviceInfo.osVersion !== "string" || deviceInfo.osVersion.length === 0) {
      throw new Error("Capacitor native device plugin did not report an exact iOS OS version");
    }
    if (appInfo.id !== manifest.buildIdentity.appId || appInfo.version.length === 0 || appInfo.build.length === 0) {
      throw new Error("Capacitor native app identity does not match the proof build or lacks its version/build");
    }
    return {
      kind: "unverified-host",
      observedHostPlatform: "capacitor-ios",
      identityFailure: "Capacitor's iOS DeviceInfo.webViewVersion is not an independently observed WKWebView engine build, and AppleWebKit in the user agent is only a UA token.",
      browserName: "WKWebView",
      browserVersion: null,
      browserVersionSource: "not-independently-observed",
      capacitorPlatform,
      userAgent,
      osName: "iOS",
      osVersion: deviceInfo.osVersion,
      osVersionSource: "capacitor-native-device",
      webkitVersion: null,
      webkitVersionSource: "not-independently-observed",
      webkitUserAgentToken,
      automationHints,
      nativeIdentity: {
        source: "capacitor-native-plugins",
        deviceInfo: {
          platform: deviceInfo.platform,
          operatingSystem: deviceInfo.operatingSystem,
          osVersion: deviceInfo.osVersion,
          webViewVersion: null,
          webViewVersionFromPlugin: deviceInfo.webViewVersion ?? null,
          webViewVersionAcceptedAsEngineIdentity: false,
          model: deviceInfo.model,
          isVirtual: deviceInfo.isVirtual,
        },
        appInfo: { id: appInfo.id, name: appInfo.name, version: appInfo.version, build: appInfo.build },
      },
      buildIdentity: {
        appId: appInfo.id,
        appVersion: appInfo.version,
        appBuild: appInfo.build,
        capacitorCoreVersion: manifest.buildIdentity.capacitorCoreVersion,
        capacitorAppVersion: manifest.buildIdentity.capacitorAppVersion,
        capacitorDeviceVersion: manifest.buildIdentity.capacitorDeviceVersion,
        capacitorIosVersion: manifest.buildIdentity.capacitorIosVersion,
        capacitorCliVersion: manifest.buildIdentity.capacitorCliVersion,
      },
      playerSha256: manifest.playerSha256,
      workletSha256: manifest.workletSha256,
    };
  }
  const safariUserAgent = /Version\/[\d.]+.*Safari\//u.test(userAgent) && webkitUserAgentToken !== null;
  if (!safariUserAgent) {
    const runtime = await chromiumRuntimeIdentity(userAgent);
    return {
      kind: "unsupported-host",
      observedHostPlatform: "non-Apple-browser",
      browserName: runtime.browserName,
      browserVersion: runtime.browserVersion,
      browserVersionSource: runtime.browserVersionSource,
      osName: runtime.osName,
      osVersion: runtime.osVersion,
      osVersionSource: runtime.osVersionSource,
      runtimeIdentitySource: runtime.identitySource,
      runtimeArchitecture: runtime.architecture,
      runtimeModel: runtime.model,
      engineName: runtime.browserName === "Chromium" || runtime.browserName === "Google Chrome" ? "Blink" : null,
      webkitVersion: null,
      webkitVersionSource: "not-an-engine-version",
      webkitUserAgentToken,
      userAgent,
      automationHints,
      webdriver: navigator.webdriver === true,
      capacitorPlatform,
    };
  }
  const pageUrl = new URL(globalThis.location.href);
  const runTokens = pageUrl.searchParams.getAll("run");
  if (pageUrl.pathname !== "/" || pageUrl.hash !== "" || Array.from(pageUrl.searchParams.keys()).length !== 1
    || runTokens.length !== 1 || !/^[a-f0-9]{64}$/.test(runTokens[0])) {
    return { kind: "unverified-host", observedHostPlatform: "macos-safari", userAgent, automationHints, capacitorPlatform,
      webkitVersion: null, webkitVersionSource: "not-independently-observed", webkitUserAgentToken,
      identityFailure: "macOS Safari proof requires the server-issued per-run URL printed by the collector server" };
  }
  const runToken = runTokens[0];
  const requestedPageUrl = pageUrl.href;
  const metadataUrl = new URL("/__apple-proof-host-metadata.json", globalThis.location.origin);
  metadataUrl.searchParams.set("run", runToken);
  metadataUrl.searchParams.set("pageNonce", pageNonce);
  const response = await fetch(metadataUrl, { cache: "no-store" });
  if (!response.ok) throw new Error(`same-host macOS metadata endpoint returned HTTP ${response.status}`);
  const host = await response.json();
  if (host.platform !== "darwin" || typeof host.osVersion !== "string" || host.osVersion.length === 0) {
    throw new Error("same-host macOS version metadata is absent");
  }
  const browserIdentity = host.browserIdentity ?? null;
  const preflightVerified = browserIdentity?.preflightVerified === true
    && browserIdentity.binding === "preflight-only-active-safari-page-runtime-nonce-challenge"
    && browserIdentity.runToken === runToken
    && browserIdentity.frontmostBundleId === "com.apple.Safari"
    && browserIdentity.currentTabUrl === requestedPageUrl
    && browserIdentity.requestedPageUrl === requestedPageUrl
    && typeof browserIdentity.safariVersion === "string" && browserIdentity.safariVersion.length > 0;
  return {
    kind: "unverified-host",
    observedHostPlatform: "macos-safari",
    identityFailure: "Safari was only checked before the player capture; this report has no capture-bound Safari identity. The AppleWebKit user-agent token is not an independently observed engine version.",
    browserName: "Safari",
    browserVersion: preflightVerified ? browserIdentity.safariVersion : null,
    browserVersionSource: preflightVerified ? "same-host-osascript-safari-app-version" : "unknown",
    browserIdentity,
    capacitorPlatform: null,
    userAgent,
    osName: "macOS",
    osVersion: host.osVersion,
    osVersionSource: "same-host-sw_vers",
    webkitVersion: null,
    webkitVersionSource: "not-independently-observed",
    webkitUserAgentToken,
    automationHints,
    buildIdentity: {
      appId: manifest.buildIdentity.appId,
      appVersion: null,
      appBuild: null,
      capacitorCoreVersion: manifest.buildIdentity.capacitorCoreVersion,
      capacitorAppVersion: manifest.buildIdentity.capacitorAppVersion,
      capacitorDeviceVersion: manifest.buildIdentity.capacitorDeviceVersion,
      capacitorIosVersion: manifest.buildIdentity.capacitorIosVersion,
      capacitorCliVersion: manifest.buildIdentity.capacitorCliVersion,
    },
    playerSha256: manifest.playerSha256,
    workletSha256: manifest.workletSha256,
  };
}

async function resourceBytes(path) {
  const response = await fetch(path, { cache: "no-store" });
  if (!response.ok) throw new Error(`${path} returned HTTP ${response.status}`);
  return new Uint8Array(await response.arrayBuffer());
}
async function resourceSha256(path) {
  return digest(await resourceBytes(path));
}
async function readManifest() {
  const response = await fetch("/apps/mobile/apple-host-audio-proof.json", { cache: "no-store" });
  if (!response.ok) throw new Error(`Apple proof manifest returned HTTP ${response.status}`);
  const manifest = await response.json();
  const packageResponse = await fetch("/public/demo.tpk", { cache: "no-store" });
  if (!packageResponse.ok) throw new Error(`/public/demo.tpk returned HTTP ${packageResponse.status}`);
  const packageBytes = await packageResponse.arrayBuffer();
  if (packageBytes.byteLength !== manifest.packageSize || await digest(packageBytes) !== manifest.packageSha256) {
    throw new Error("fetched proof TPK size/SHA-256 does not match its build-time identity");
  }
  const workletProvenanceResponse = await fetch("/apps/mobile/audio-worklet.provenance.json", { cache: "no-store" });
  if (!workletProvenanceResponse.ok) throw new Error("worklet provenance manifest is missing from the proof build");
  const [originalPlayerBytes, instrumentedWorkletBytes, workletProvenance] = await Promise.all([
    resourceBytes("/apps/mobile/player-mobile.original.js"),
    resourceBytes("/apps/mobile/audio-worklet.js"),
    workletProvenanceResponse.json(),
  ]);
  await verifyAppleProofArtifactProvenance(manifest, originalPlayerBytes, instrumentedWorkletBytes, workletProvenance);
  if (await resourceSha256("/apps/mobile/player-mobile.js") !== manifest.playerSha256) throw new Error("running player artifact differs from the proof manifest");
  return manifest;
}

function requestAudioEvents() {
  if (probe === null) return Promise.reject(new Error("production AudioWorklet proof observer was not created"));
  return new Promise((resolve, reject) => {
    const timeout = globalThis.setTimeout(() => {
      probe.port.removeEventListener("message", onMessage);
      reject(new Error("worklet audio-events response timed out"));
    }, 3000);
    const onMessage = (event) => {
      if (event.data?.kind !== "audio-events") return;
      globalThis.clearTimeout(timeout);
      probe.port.removeEventListener("message", onMessage);
      resolve(event.data);
    };
    probe.port.addEventListener("message", onMessage);
    probe.port.start();
    probe.port.postMessage("audio-events");
  });
}

async function enrichEvents(events, compressedAudio) {
  const records = [];
  const integrity = new Map();
  for (const event of events) {
    const { midiBytes, bankBytes, ...eventRecord } = event;
    void bankBytes;
    if (event.kind !== "load") { records.push(eventRecord); continue; }
    const bytes = asBytes(midiBytes);
    const sha256 = bytes === null ? null : await digest(bytes);
    records.push({ ...eventRecord, assetBytesSha256: sha256 });
    if (bytes === null) continue;
    const key = normalizeAsset(event.asset);
    const fixture = compressedAudio.fixtures.find((row) => normalizeAsset(row.asset) === key);
    const formatIdentity = key.includes("invalid-audio") ? "invalid" : fixture?.format ?? "unknown";
    if (formatIdentity === "unknown") continue;
    integrity.set(key, { asset: event.asset, sha256, size: bytes.byteLength,
      format: formatIdentity, formatIdentity });
  }
  return { records, packagedAssetIntegrity: [...integrity.values()] };
}

function enableDownload(result, identity) {
  globalThis.__tkrAppleAudioProofReport = result;
  downloadButton.onclick = async () => {
    const filename = `apple-compressed-audio-${identity.kind ?? "unknown"}-${Date.now()}.json`;
    const json = `${JSON.stringify(result, null, 2)}\n`;
    if (Capacitor.getPlatform() === "ios") {
      try {
        const saved = await Filesystem.writeFile({
          path: filename, data: json, directory: Directory.Documents, encoding: Encoding.UTF8,
        });
        setStatus(`Report saved. Acceptance: ${result.acceptanceStatus ?? "fail"}.\n${saved.uri}`);
      } catch (error) {
        setStatus(`Report collected, but iOS could not save JSON: ${String(error)}\nReport remains at window.__tkrAppleAudioProofReport.`);
      }
      return;
    }
    const url = URL.createObjectURL(new Blob([json], { type: "application/json" }));
    const link = document.createElement("a");
    link.href = url;
    link.download = filename;
    link.click();
    globalThis.setTimeout(() => URL.revokeObjectURL(url), 10_000);
  };
  downloadButton.textContent = Capacitor.getPlatform() === "ios" ? "Save proof JSON" : "Download proof JSON";
  downloadButton.disabled = false;
}

async function finishProof(audioEvents, manifest, identity, initialError = null) {
  if (finalized) return;
  finalized = true;
  globalThis.clearInterval(pollTimer);
  const events = Array.isArray(audioEvents?.events) ? audioEvents.events : [];
  const loops = Array.isArray(audioEvents?.hostAudioLoopCaptures) ? audioEvents.hostAudioLoopCaptures : [];
  const invalidSilence = Array.isArray(audioEvents?.invalidAudioSilenceCaptures) ? audioEvents.invalidAudioSilenceCaptures : [];
  const unsupportedSilence = Array.isArray(audioEvents?.hostAudioSilenceCaptures) ? audioEvents.hostAudioSilenceCaptures : [];
  let records = events;
  let packagedAssetIntegrity = [...integrityRows.values()];
  let failureReason = initialError === null ? null : String(initialError);
  try {
    await Promise.all([...decodeTasks, ...integrityTasks]);
    if (audioEvents?.overflow) throw new Error("worklet proof event ring overflowed; this run is incomplete");
    if (captureErrors.length > 0) throw new Error(captureErrors.join("; "));
    const enriched = await enrichEvents(events, manifest.compressedAudio);
    records = enriched.records;
    const integrityByAsset = new Map([...integrityRows.values()].map((row) => [normalizeAsset(row.asset), row]));
    for (const row of enriched.packagedAssetIntegrity) integrityByAsset.set(normalizeAsset(row.asset), row);
    for (const row of records) {
      if (row.kind !== "load" || typeof row.asset !== "string") continue;
      const integrity = integrityByAsset.get(normalizeAsset(row.asset));
      if (integrity !== undefined) {
        row.assetBytesSha256 = integrity.sha256;
        row.assetDataByteLength = integrity.size;
      }
    }
    packagedAssetIntegrity = [...integrityByAsset.values()];
  } catch (error) {
    failureReason ??= String(error);
  }
  let result;
  try {
    if (failureReason !== null) throw new Error(failureReason);
    result = validateAppleCompressedAudioProof({
      compressedAudio: manifest.compressedAudio,
      packageSha256: manifest.packageSha256,
      packageSize: manifest.packageSize,
      packagedAssetIntegrity,
      records,
      hostAudioDecodeInputs: decodeInputs,
      loopCaptures: loops,
      invalidAudioSilenceCaptures: invalidSilence,
      unsupportedHostSilenceCaptures: unsupportedSilence,
      invalidAudioWarning: document.querySelector("#live-status")?.textContent ?? "",
      hostIdentity: identity,
    });
    result.resultStatus = result.acceptanceStatus === "pass" ? "pass" : "fail";
    if (result.acceptanceStatus !== "pass") result.failureReason = "One or more Apple acceptance clauses did not pass.";
  } catch (error) {
    result = {
      schemaVersion: 1,
      resultStatus: "fail",
      acceptanceStatus: "fail",
      failureReason: String(error),
      hostIdentity: identity,
      compressedAudio: manifest.compressedAudio,
      packageSha256: manifest.packageSha256,
      packageSize: manifest.packageSize,
      packagedAssetIntegrity,
      hostAudioDecodeInputs: decodeInputs,
      workletAudioEvents: records,
      loopCaptures: loops,
      invalidAudioSilenceCaptures: invalidSilence,
      unsupportedHostSilenceCaptures: unsupportedSilence,
      observerOverflow: audioEvents?.overflow === true,
      audioQuantumOverwrites: audioEvents?.audioQuantumOverwrites ?? null,
      captureErrors: [...captureErrors],
      sourceProvenance: manifest.provenance,
      package: { file: "demo.tpk", sha256: manifest.packageSha256, size: manifest.packageSize },
    };
  }
  result.workletAudioEvents ??= records;
  result.playerSha256 ??= manifest.playerSha256;
  result.workletSha256 ??= manifest.workletSha256;
  result.sourceProvenance = manifest.provenance;
  result.package = { file: "demo.tpk", sha256: manifest.packageSha256, size: manifest.packageSize };
  enableDownload(result, identity);
  setStatus(`Collection captured; acceptance ${result.acceptanceStatus}.\nReason: ${result.failureReason ?? "No validation failure."}\nHost: ${identity.kind ?? "unknown"} ${identity.osVersion ?? "OS unknown"}; Safari ${identity.browserVersion ?? "n/a"}; WebKit ${identity.webkitVersion ?? "unknown"}\nDownload the report JSON for full events, identity provenance, hashes, and counters.`);
}

async function pollForCompletion(manifest, identity) {
  if (inFlight || finalized) return;
  inFlight = true;
  try {
    const audioEvents = await requestAudioEvents();
    const invalidStop = audioEvents.events?.some((row) => row.direction === "out" && row.kind === "stop"
      && normalizeAsset(row.asset) === "media/mobile-invalid-audio.ogg");
    if (invalidStop) await finishProof(audioEvents, manifest, identity);
  } catch (error) {
    await finishProof({ events: [], overflow: false, hostAudioLoopCaptures: [],
      invalidAudioSilenceCaptures: [], hostAudioSilenceCaptures: [] }, manifest, identity, error);
  } finally {
    inFlight = false;
  }
}

startButton.addEventListener("click", async (event) => {
  if (!event.isTrusted) { setStatus("Start rejected: use a real operator tap/click, not a scripted event."); return; }
  if (started) return;
  started = true;
  startInput.focus({ preventScroll: true });
  let manifest = null;
  let identity = { kind: "unsupported-host", userAgent: navigator.userAgent, automationHints: [] };
  try {
    manifest = await readManifest();
    proofManifest = manifest;
    identity = await hostIdentity(manifest).catch((error) => ({
      kind: "unsupported-host", userAgent: navigator.userAgent, automationHints: [],
      capacitorPlatform: Capacitor.getPlatform(), identityError: String(error),
    }));
    setStatus(`Collector armed. On iOS use an external keyboard. If needed, press Enter until the demo board appears, then press ${manifest.compressedAudio.sequence.startKey} on a real keyboard. The game receives that trusted key through its production input path.\nHost: ${identity.kind} ${identity.osVersion ?? "OS unknown"}; WebKit ${identity.webkitVersion ?? "unknown"}`);
    await waitForTrustedKey(manifest.compressedAudio.sequence.startKey);
    const graphWaitDeadline = Date.now() + 10_000;
    let context;
    while (Date.now() < graphWaitDeadline) {
      context = globalThis.__tkrMobileAudioProofGraph?.context;
      if (context instanceof AudioContext && context.state !== "closed" && probe !== null) break;
      await new Promise((resolve) => globalThis.setTimeout(resolve, 50));
    }
    if (!(context instanceof AudioContext) || context.state === "closed") throw new Error("no live production AudioContext is available after the operator's start key");
    if (probe === null) throw new Error("production AudioWorklet observer is absent; proof instrumentation was not loaded");
    await context.resume();
    setStatus(`Started through the production P-key input handler. Waiting for fixture events and the invalid-media control.\nHost: ${identity.kind} ${identity.osVersion ?? "OS unknown"}; WebKit ${identity.webkitVersion ?? "unknown"}`);
    pollTimer = globalThis.setInterval(() => { void pollForCompletion(manifest, identity); }, 1000);
    globalThis.setTimeout(() => {
      void finishProof({ events: [], overflow: false, hostAudioLoopCaptures: [],
        invalidAudioSilenceCaptures: [], hostAudioSilenceCaptures: [] }, manifest, identity,
      "proof sequence did not reach its invalid-media stopping event within 180 seconds");
    }, 180_000);
  } catch (error) {
    const failure = {
      schemaVersion: 1,
      resultStatus: "fail",
      acceptanceStatus: "fail",
      hostIdentity: identity,
      packageSha256: manifest?.packageSha256 ?? null,
      packageSize: manifest?.packageSize ?? null,
      playerSha256: manifest?.playerSha256 ?? null,
      workletSha256: manifest?.workletSha256 ?? null,
      packagedAssetIntegrity: [...integrityRows.values()],
      hostAudioDecodeInputs: decodeInputs,
      workletAudioEvents: [],
      captureErrors: [...captureErrors],
      sourceProvenance: manifest?.provenance ?? null,
    };
    enableDownload(failure, identity);
    setStatus(`Unable to start proof; acceptance fail: ${String(error)}\nDownload the failure report JSON.`);
  }
});

globalThis.Capacitor = Capacitor;
Capacitor.Plugins ??= {};
Capacitor.Plugins.Filesystem ??= Filesystem;
const player = document.createElement("script");
player.src = "/apps/mobile/player-mobile.js";
player.onerror = () => setStatus("The production mobile player bundle failed to load.");
document.body.appendChild(player);
