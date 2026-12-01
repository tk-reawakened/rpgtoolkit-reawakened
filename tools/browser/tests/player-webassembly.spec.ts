import { createHash, randomUUID } from "node:crypto";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { expect, test, _electron as electron } from "@playwright/test";
import type { ElectronApplication, Page, Response } from "@playwright/test";
import { electronBinary } from "../../desktop/electron-binary.mjs";
import {
  BinaryReader,
  deriveGameId,
  derivePackageIdentity,
  loadPackage,
  readBoard,
  readDistributionManifest,
  readMainFile,
  writeBoard,
  writeDistributionPackage,
  writeMainFile,
  MAIN_AUDIO_BUILTIN_TRACKS,
} from "@tk-reawakened/core";
import { installWasmProvenance } from "@tk-reawakened/runner-web/testing";

const synthRequire = createRequire(new URL("../../../packages/synth/package.json", import.meta.url));
const decoderModulePath = createRequire(synthRequire.resolve("spessasynth_core")).resolve("stb-vorbis");
const decoderSource = readFileSync(decoderModulePath, "utf8");
const decoderWasm = decoderSource.match(/var y="([^"]+)"/)?.[1];
if (decoderWasm === undefined) throw new Error(`bundled stb-vorbis module was not found in ${decoderModulePath}`);
const actualDecoderWasmSha256 = createHash("sha256").update(Buffer.from(decoderWasm, "base64")).digest("hex");
const expectedDecoderWasmSha256 = readFileSync(new URL("../../../packages/runner-web/test/approved-decoder-wasm.sha256", import.meta.url), "utf8").trim();
if (actualDecoderWasmSha256 !== expectedDecoderWasmSha256) {
  throw new Error("the bundled stb-vorbis WebAssembly digest differs from the reviewed approval pin");
}
const expectedForeignWasmSha256 = createHash("sha256").update(Buffer.from([0, 97, 115, 109, 1, 0, 0, 0])).digest("hex");
const WORKLET_PROVENANCE_FLAG = "__tkr_test_audio_worklet_provenance";
const provenanceBanner = (realm: "worker" | "worklet"): string =>
  `(${installWasmProvenance.toString()})(${JSON.stringify(realm)});`;
function optInProductionWorkletProvenance(flag: string): void {
  const prototype = AudioWorklet.prototype;
  const addModule = prototype.addModule;
  prototype.addModule = function (scriptURL, options): Promise<void> {
    const url = new URL(String(scriptURL), location.href);
    if (url.pathname === "/apps/browser/audio-worklet.js") url.searchParams.set(flag, "1");
    return addModule.call(this, url.href, options);
  };
}

type WasmUse = {
  readonly operation: string;
  readonly source: string;
  readonly byteLength: number | null;
  readonly sha256: string | null;
  readonly resourceUrl: string | null;
  readonly executionUrl: string | null;
  readonly realm: string;
  readonly negativeControl: boolean;
  readonly unknownBytes: boolean;
};
type WorkletUse = {
  readonly operation: string;
  readonly source: string;
  readonly bytes: Uint8Array | null;
  readonly negativeControl: boolean;
  readonly unknownBytes: boolean;
};
type WasmProvenance = {
  readonly uses: WasmUse[];
  readonly workers: readonly { readonly resourceUrl: string | null; readonly executionUrl: string }[];
  readonly workerChildren: readonly { readonly type: string; readonly resourceUrl: string }[];
  readonly sharedWorkers: readonly { readonly url: string }[];
  readonly workletLoads: readonly { readonly url: string; readonly error: string | null }[];
  readonly probeWorker: (resourceUrl: string) => Promise<void>;
  readonly probeForeign: () => Promise<void>;
  readonly probeUnknown: () => void;
};
type BankLoad = {
  readonly id: string;
  readonly source: string;
  readonly bankSha: string | null;
  readonly sha256: string | null;
  readonly byteLength: number;
};
type AudioFixture = {
  readonly name: string;
  readonly packageBytes: Uint8Array;
  readonly descriptor: Record<string, unknown>;
  readonly bankPath: string;
  readonly bankSha256: string;
};
type BrowserAudioEvents = {
  readonly console: string[];
  readonly pageErrors: string[];
  readonly failedRequests: string[];
  readonly audioRequests: string[];
};

declare global {
  interface Window {
    __tkrWasmProvenance?: WasmProvenance;
    __tkrAudioContext?: AudioContext;
    __tkrAudioAnalyser?: AnalyserNode;
    __tkrAudioAnalyserSource?: { readonly kind: "worklet" | "script-processor"; readonly name?: string };
    __tkrAudioNodeKinds?: { readonly kind: "worklet" | "script-processor"; readonly name?: string }[];
    __tkrAudioBankLoads?: BankLoad[];
    __tkrAudioBankPending?: Promise<void>[];
    __tkrDiagnostics?: (on?: boolean) => boolean;
    __session?: {
      tick(): number;
      boardKey(): string | null;
      audioState(): { readonly open: readonly { readonly asset: unknown }[] };
      audioError(): string | null;
    };
    __live?: { readonly tick: number; readonly stateHash: string; readonly drawHash: string; readonly error?: string };
    __restartEpoch?: number;
    __readyRestartEpoch?: number;
  }
}

function audioFixture(kind: "sf3" | "sf2", quitAfterInput = false): AudioFixture {
  const loaded = loadPackage({
    kind: "tpk",
    name: "demo.tpk",
    bytes: new Uint8Array(readFileSync("fixtures/packages/demo.tpk")),
  });
  if (!loaded.ok) throw new Error(`demo package loads: ${loaded.error.message}`);
  const manifest = readDistributionManifest(loaded.value);
  if (!manifest.ok) throw new Error(`demo manifest parses: ${manifest.error.message}`);
  const files = new Map(loaded.value.files.filter((file) => file.path !== "manifest.json").map((file) => [file.path, file.bytes]));
  const mainPath = manifest.value.main;
  const mainBytes = files.get(mainPath);
  const boardBytes = files.get("Boards/start.brd");
  if (mainBytes === undefined || boardBytes === undefined) throw new Error("demo package contains its main file and start board");
  const main = readMainFile(new BinaryReader(mainBytes, mainPath));
  if (!main.ok) throw new Error(`demo main file parses: ${main.error.message}`);
  const board = readBoard(new BinaryReader(boardBytes, "Boards/start.brd"));
  if (!board.ok) throw new Error(`demo start board parses: ${board.error.message}`);
  const audioSettings = {
    tracks: MAIN_AUDIO_BUILTIN_TRACKS.map((name) => ({ name, voiceCount: 8 })),
    voiceCap: 16,
    defaultSoundFont: kind === "sf3" ? "Media/test-minimal.sf3" : "Media/TK-16.sf2",
  };
  const writtenMain = writeMainFile({
    ...main.value,
    audioSettings,
    ...(quitAfterInput ? { startupPrg: "quit-after-input.prg" } : {}),
  });
  if (!writtenMain.ok) throw new Error(`demo audio settings serialize: ${writtenMain.error.message}`);
  const writtenBoard = writeBoard({
    ...board.value,
    properties: { ...board.value.properties, backgroundMusic: "test.mid" },
  });
  if (!writtenBoard.ok) throw new Error(`demo test music cue serializes: ${writtenBoard.error.message}`);

  const bankPath = kind === "sf3" ? "Media/test-minimal.sf3" : "Media/TK-16.sf2";
  const bankBytes = new Uint8Array(readFileSync(kind === "sf3"
    ? "packages/synth/test/fixtures/test-minimal.sf3"
    : "media/soundfonts/TK-16.sf2"));
  const midiBytes = new Uint8Array(readFileSync("packages/core/test/fixtures/audio/files/midi0-480-default-tempo.mid"));
  files.set(mainPath, writtenMain.value);
  files.set("Boards/start.brd", writtenBoard.value);
  files.set(bankPath, bankBytes);
  files.set("Media/test.mid", midiBytes);
  if (quitAfterInput) files.set("Prg/quit-after-input.prg", new TextEncoder().encode("waitInput()\nquitGame()\nend()\n"));
  const tree = [...files].map(([path, bytes]) => ({ path, bytes }));
  const packed = writeDistributionPackage({
    files: tree,
    manifest: { schema: manifest.value.schema, main: mainPath, index: tree.map((file) => file.path) },
  });
  if (!packed.ok) throw new Error(`audio test package serializes: ${packed.error.message}`);
  const name = `player-${kind}-${randomUUID()}.tpk`;
  const identity = derivePackageIdentity(tree);
  return {
    name,
    packageBytes: packed.value,
    descriptor: {
      schema: 1,
      file: name,
      sha256: createHash("sha256").update(packed.value).digest("hex"),
      size: packed.value.length,
      gameId: deriveGameId(writtenMain.value, identity),
      title: `${kind.toUpperCase()} player proof`,
      version: "1",
    },
    bankPath,
    bankSha256: createHash("sha256").update(bankBytes).digest("hex"),
  };
}

const stagedPackages = new Set<string>();
test.afterEach(() => {
  for (const path of stagedPackages) rmSync(path, { force: true });
  stagedPackages.clear();
});

function servePackage(fixture: AudioFixture): void {
  const packagePath = `fixtures/packages/${fixture.name}`;
  const descriptorPath = `${packagePath}.json`;
  stagedPackages.add(packagePath);
  stagedPackages.add(descriptorPath);
  writeFileSync(packagePath, fixture.packageBytes, { flag: "wx" });
  writeFileSync(descriptorPath, JSON.stringify(fixture.descriptor), { flag: "wx" });
}

function installProductionAudioProbe(forceScriptProcessor = false): void {
  const host = window as Window;
  const sourceKinds = new WeakMap<AudioNode, { readonly kind: "worklet" | "script-processor"; readonly name?: string }>();
  host.__tkrAudioBankLoads = [];
  host.__tkrAudioBankPending = [];
  host.__tkrAudioNodeKinds = [];
  host.__tkrCspViolations = [];
  window.addEventListener("securitypolicyviolation", (event) => {
    host.__tkrCspViolations?.push({
      blockedURI: event.blockedURI,
      effectiveDirective: event.effectiveDirective,
      originalPolicy: event.originalPolicy,
    });
  });
  const NativeAudioContext = window.AudioContext;
  window.AudioContext = class extends NativeAudioContext {
    constructor(...args: ConstructorParameters<typeof AudioContext>) {
      super(...args);
      host.__tkrAudioContext = this;
    }
  };
  const NativeWorkletNode = window.AudioWorkletNode;
  window.AudioWorkletNode = class extends NativeWorkletNode {
    constructor(context: BaseAudioContext, name: string, options?: AudioWorkletNodeOptions) {
      super(context, name, options);
      sourceKinds.set(this, { kind: "worklet", name });
      host.__tkrAudioNodeKinds?.push({ kind: "worklet", name });
      if (context instanceof AudioContext) host.__tkrAudioContext = context;
      const originalPostMessage = this.port.postMessage.bind(this.port);
      this.port.postMessage = (message: unknown, transfer?: Transferable[]): void => {
        const envelope = message as {
          readonly kind?: unknown;
          readonly message?: {
            readonly kind?: unknown;
            readonly bank?: { readonly id?: unknown; readonly source?: unknown; readonly sha256?: unknown };
            readonly bankSha?: unknown;
            readonly bankBytes?: ArrayBuffer | ArrayBufferView;
          };
        };
        const inner = envelope?.message;
        if (envelope?.kind === "message" && inner?.kind === "setBank") {
          const bytes = inner.bankBytes instanceof ArrayBuffer
            ? new Uint8Array(inner.bankBytes)
            : ArrayBuffer.isView(inner.bankBytes)
              ? new Uint8Array(inner.bankBytes.buffer, inner.bankBytes.byteOffset, inner.bankBytes.byteLength)
              : null;
          const snapshot = bytes === null ? null : new Uint8Array(bytes);
          const load: BankLoad = {
            id: String(inner.bank?.id ?? ""),
            source: String(inner.bank?.source ?? ""),
            bankSha: typeof inner.bankSha === "string" ? inner.bankSha : null,
            sha256: null,
            byteLength: snapshot?.byteLength ?? 0,
          };
          if (snapshot === null) {
            host.__tkrAudioBankLoads?.push(load);
          } else {
            const digest = crypto.subtle.digest("SHA-256", snapshot);
            host.__tkrAudioBankPending?.push(digest.then((result) => {
              const sha256 = [...new Uint8Array(result)].map((byte) => byte.toString(16).padStart(2, "0")).join("");
              host.__tkrAudioBankLoads?.push({ ...load, sha256 });
            }));
          }
        }
        originalPostMessage(message, transfer);
      };
    }
  };
  const originalCreateScriptProcessor = NativeAudioContext.prototype.createScriptProcessor;
  NativeAudioContext.prototype.createScriptProcessor = function (this: AudioContext, ...args: Parameters<typeof originalCreateScriptProcessor>) {
    const node = originalCreateScriptProcessor.apply(this, args);
    sourceKinds.set(node, { kind: "script-processor" });
    host.__tkrAudioNodeKinds?.push({ kind: "script-processor" });
    return node;
  };
  const originalConnect = AudioNode.prototype.connect;
  AudioNode.prototype.connect = function (destination, output, input) {
    const result = originalConnect.call(this, destination, output, input);
    const sourceKind = sourceKinds.get(this);
    if (sourceKind !== undefined && host.__tkrAudioAnalyser === undefined) {
      const analyser = this.context.createAnalyser();
      analyser.fftSize = 2048;
      originalConnect.call(this, analyser);
      host.__tkrAudioAnalyser = analyser;
      host.__tkrAudioAnalyserSource = sourceKind;
    }
    return result;
  };
  if (forceScriptProcessor) Object.defineProperty(window, "AudioWorkletNode", { configurable: true, value: undefined });
}

async function instrumentProductionDecodeWorker(page: Page): Promise<void> {
  await page.route("**/apps/browser/decode-worker.js", async (route) => {
    const response = await route.fetch();
    const headers = { ...response.headers() };
    delete headers["content-length"];
    delete headers["content-encoding"];
    await route.fulfill({
      status: response.status(),
      headers,
      body: `${provenanceBanner("worker")}\n${await response.text()}`,
    });
  });
}

async function launchProductionPlayer(page: Page, fixture: AudioFixture, waitForMidi = true): Promise<void> {
  await page.goto(`/packages/runner-web/app/index.html?package=fixtures/packages/${fixture.name}`);
  await page.waitForFunction(() => window.__session !== undefined);
  for (let attempt = 0; attempt < 2; attempt++) {
    if (await page.evaluate(() => window.__session?.boardKey() !== null)) break;
    await page.waitForFunction((tick) => (window.__session?.tick() ?? 0) >= tick, (attempt + 1) * 30);
    await page.keyboard.press("Enter");
  }
  await page.waitForFunction(() => window.__session?.boardKey() !== null, undefined, { timeout: 30_000 });
  if (!waitForMidi) return;
  await page.waitForFunction(
    () => window.__session?.audioState().open.some((track) => String(track.asset).toLowerCase().endsWith("test.mid")) ?? false,
    undefined,
    { timeout: 30_000 },
  );
}

function recordBrowserAudioEvent(events: string[], value: string): void {
  if (events.length < 50) events.push(value);
}

async function waitForPlayerEnergy(page: Page, browserEvents: BrowserAudioEvents): Promise<number> {
  const measure = (): Promise<number> => page.evaluate(() => {
    const analyser = window.__tkrAudioAnalyser;
    if (analyser === undefined) return 0;
    const samples = new Float32Array(analyser.fftSize);
    analyser.getFloatTimeDomainData(samples);
    return samples.reduce((peak, sample) => Math.max(peak, Math.abs(sample)), 0);
  });
  try {
    await expect.poll(measure, { timeout: 45_000 }).toBeGreaterThan(0.0001);
  } catch (error) {
    let runtime: unknown;
    try {
      runtime = await page.evaluate(() => ({
        context: window.__tkrAudioContext === undefined ? null : {
          state: window.__tkrAudioContext.state,
          currentTime: window.__tkrAudioContext.currentTime,
          sampleRate: window.__tkrAudioContext.sampleRate,
        },
        analyserSource: window.__tkrAudioAnalyserSource ?? null,
        nodes: window.__tkrAudioNodeKinds ?? [],
        session: window.__session === undefined ? null : {
          tick: window.__session.tick(),
          boardKey: window.__session.boardKey(),
          audioState: window.__session.audioState(),
          audioError: window.__session.audioError(),
        },
        banks: window.__tkrAudioBankLoads ?? [],
      }));
    } catch (diagnosticError) {
      runtime = { readError: String(diagnosticError) };
    }
    throw new Error(`production player audio energy stayed below threshold; runtime=${JSON.stringify(runtime)}; browser=${JSON.stringify(browserEvents)}; original=${String(error)}`);
  }
  return measure();
}

async function waitForPlayerAudio(page: Page, browserEvents: BrowserAudioEvents): Promise<number> {
  await waitForPlayerEnergy(page, browserEvents);
  const evidence = await page.evaluate(async () => {
    await Promise.all(window.__tkrAudioBankPending ?? []);
    return {
      analyser: window.__tkrAudioAnalyser !== undefined,
      banks: window.__tkrAudioBankLoads ?? [],
    };
  });
  expect(evidence.analyser, "the production player's audio node is connected to the measured graph").toBe(true);
  return evidence.banks.length;
}


async function bankLoads(page: Page): Promise<BankLoad[]> {
  return page.evaluate(async () => {
    await Promise.all(window.__tkrAudioBankPending ?? []);
    return window.__tkrAudioBankLoads ?? [];
  });
}

async function readProductionProvenance(page: Page): Promise<{
  readonly frames: {
    readonly url: string;
    readonly instrumented: boolean;
    readonly uses: WasmUse[];
    readonly workers: WasmProvenance["workers"];
    readonly workerChildren: WasmProvenance["workerChildren"];
    readonly sharedWorkers: WasmProvenance["sharedWorkers"];
    readonly workletLoads: WasmProvenance["workletLoads"];
  }[];
}> {
  const workerUrl = new URL("/apps/browser/decode-worker.js", page.url()).href;
  await page.evaluate(async (url) => {
    const provenance = window.__tkrWasmProvenance;
    if (provenance === undefined) throw new Error("the production page realm was not instrumented");
    await provenance.probeWorker(url);
    await provenance.probeForeign();
    provenance.probeUnknown();
    await provenance.flush();
  }, workerUrl);
  const frames = await Promise.all(page.frames().map((frame) => frame.evaluate(async () => {
    const provenance = window.__tkrWasmProvenance;
    await provenance?.flush();
    return {
      url: location.href,
      instrumented: provenance !== undefined,
      uses: provenance?.uses ?? [],
      workers: provenance?.workers ?? [],
      workerChildren: provenance?.workerChildren ?? [],
      sharedWorkers: provenance?.sharedWorkers ?? [],
      workletLoads: provenance?.workletLoads ?? [],
    };
  })));
  return { frames };
}

async function workletForeignControl(page: Page): Promise<{
  readonly uses: readonly {
    readonly operation: string;
    readonly source: string;
    readonly byteLength: number | null;
    readonly sha256: string | null;
    readonly negativeControl: boolean;
    readonly unknownBytes: boolean;
  }[];
}> {
  return page.evaluate(async () => {
    const context = window.__tkrAudioContext;
    if (context === undefined) throw new Error("the production player's AudioContext was not captured");
    const probe = new AudioWorkletNode(context, "tkr-wasm-source-probe");
    probe.connect(context.destination);
    const waitFor = (message: "foreign-complete" | "sources") => new Promise<WorkletUse[]>((resolve, reject) => {
      const timer = window.setTimeout(() => reject(new Error(`production worklet probe did not report ${message}`)), 10_000);
      const handler = (event: MessageEvent<unknown>) => {
        if (message === "foreign-complete" && typeof event.data === "object" && event.data !== null
          && "kind" in event.data && event.data.kind === "foreign-error") {
          window.clearTimeout(timer);
          probe.port.removeEventListener("message", handler);
          reject(new Error(`production worklet foreign control failed: ${JSON.stringify(event.data)}`));
          return;
        }
        const matches = message === "sources" ? Array.isArray(event.data) : event.data === message;
        if (!matches) return;
        window.clearTimeout(timer);
        probe.port.removeEventListener("message", handler);
        resolve(event.data as WorkletUse[]);
      };
      probe.port.addEventListener("message", handler);
      probe.port.start();
    });
    const foreign = waitFor("foreign-complete");
    probe.port.postMessage("foreign");
    await foreign;
    const sourceResult = waitFor("sources");
    probe.port.postMessage("sources");
    const captured = await sourceResult;
    probe.disconnect();
    return {
      uses: await Promise.all(captured.map(async (use) => {
        const bytes = use.bytes === null ? null : new Uint8Array(use.bytes);
        const digest = bytes === null ? null : await crypto.subtle.digest("SHA-256", bytes);
        const sha256 = digest === null ? null : [...new Uint8Array(digest)].map((byte) => byte.toString(16).padStart(2, "0")).join("");
        return {
          operation: use.operation,
          source: use.source,
          byteLength: bytes?.byteLength ?? null,
          sha256,
          negativeControl: use.negativeControl,
          unknownBytes: use.unknownBytes,
        };
      })),
    };
  });
}

test("the production player plays SF3 and proves every runtime Wasm source across its real realms", async ({ page }) => {
  test.setTimeout(120_000);
  const fixture = audioFixture("sf3");
  servePackage(fixture);
  const browserEvents: BrowserAudioEvents = { console: [], pageErrors: [], failedRequests: [], audioRequests: [] };
  page.on("console", (message) => recordBrowserAudioEvent(browserEvents.console, `${message.type()}: ${message.text()}`));
  page.on("pageerror", (error) => recordBrowserAudioEvent(browserEvents.pageErrors, String(error)));
  page.on("requestfailed", (request) => recordBrowserAudioEvent(browserEvents.failedRequests,
    `${request.url()}: ${request.failure()?.errorText ?? "unknown failure"}`));
  const isAudioRequest = (url: string): boolean => /(audio-worklet|decode-worker|\.mid(?:[?#]|$)|\.sf3?(?:[?#]|$)|\.tpk(?:[?#]|$))/i.test(url);
  page.on("request", (request) => { if (isAudioRequest(request.url())) recordBrowserAudioEvent(browserEvents.audioRequests, `request ${request.url()}`); });
  page.on("response", (response) => { if (isAudioRequest(response.url())) recordBrowserAudioEvent(browserEvents.audioRequests, `response ${response.status()} ${response.url()}`); });
  await page.context().addInitScript({
    content: `${provenanceBanner("page")}\n(${optInProductionWorkletProvenance.toString()})(${JSON.stringify(WORKLET_PROVENANCE_FLAG)});`,
  });
  await page.context().addInitScript(installProductionAudioProbe);
  await instrumentProductionDecodeWorker(page);

  const rawWasmResponses: string[] = [];
  const rawWasmProbeResponses: string[] = [];
  const rawWasmTpkProbeResponses: string[] = [];
  const responseScanFailures: string[] = [];
  const unreadableProbeFailures: string[] = [];
  const responseScans: Promise<void>[] = [];
  await page.route("**/test-raw-wasm-probe.txt", (route) => route.fulfill({
    status: 200,
    headers: { "content-type": "text/plain" },
    body: Buffer.from([0, 97, 115, 109, 1, 0, 0, 0]),
  }));
  await page.route("**/test-raw-wasm-probe.tpk", (route) => route.fulfill({
    status: 200,
    headers: { "content-type": "application/octet-stream" },
    body: Buffer.from([0, 97, 115, 109, 1, 0, 0, 0]),
  }));
  await page.route("**/test-unreadable-wasm-probe.txt", (route) => route.fulfill({
    status: 200,
    headers: { "content-type": "text/plain" },
    body: "body is readable to the page; scan body read is deliberately unavailable",
  }));
  const onResponse = (response: Response): void => {
    const path = new URL(response.url()).pathname;
    const isUnreadableProbe = path === "/test-unreadable-wasm-probe.txt";
    responseScans.push((async () => {
      try {
        const body = await (isUnreadableProbe
          ? Promise.reject(new Error("injected response body read failure"))
          : response.body());
        if (body.length >= 4 && body[0] === 0 && body[1] === 97 && body[2] === 115 && body[3] === 109) {
          if (path === "/test-raw-wasm-probe.txt") rawWasmProbeResponses.push(response.url());
          else if (path === "/test-raw-wasm-probe.tpk") rawWasmTpkProbeResponses.push(response.url());
          else rawWasmResponses.push(response.url());
        }
      } catch (error) {
        const failure = `${response.url()}: ${String(error)}`;
        if (isUnreadableProbe) unreadableProbeFailures.push(failure);
        else responseScanFailures.push(failure);
      }
    })());
  };
  page.context().on("response", onResponse);
  try {
    await launchProductionPlayer(page, fixture);
    expect(await waitForPlayerAudio(page, browserEvents), "the production session exposes its measured player graph").toBeGreaterThan(0);
    const measuredSource = await page.evaluate(() => window.__tkrAudioAnalyserSource ?? null);
    expect(measuredSource, "the production session's audible graph uses the real AudioWorklet sink")
      .toEqual({ kind: "worklet", name: "tkr-pcm-processor" });
    const loadedBanks = await bankLoads(page);
    expect(loadedBanks.some((bank) => bank.id.toLowerCase().includes(fixture.bankPath.toLowerCase())
      && bank.sha256 === fixture.bankSha256 && bank.byteLength > 0),
    `the production player sent the exact package SF3 bytes into its PCM sink: ${JSON.stringify(loadedBanks)}`).toBe(true);

    const worklet = await workletForeignControl(page);
    const workletUses = worklet.uses;
    const actualWorkletUses = workletUses.filter((use) => !use.negativeControl);
    const workletControls = workletUses.filter((use) => use.negativeControl);
    const workletEvidence = JSON.stringify(workletUses);
    expect(actualWorkletUses.length, "the production AudioWorklet instantiates the SF3 decoder").toBeGreaterThan(0);
    expect(actualWorkletUses.every((use) => use.sha256 === expectedDecoderWasmSha256
      && use.source.includes("audio-worklet.js") && !use.unknownBytes),
    `every actual production AudioWorklet Wasm use is the bundled decoder: ${workletEvidence}`).toBe(true);
    expect(workletControls.some((use) => use.operation === "Module")
      && workletControls.some((use) => use.operation === "Instance")
      && workletControls.some((use) => use.operation === "instantiate")
      && workletControls.some((use) => use.operation === "compile")
      && workletControls.some((use) => use.unknownBytes && use.sha256 === null),
    `the real AudioWorklet realm reports known foreign APIs and fail-closed unknown modules: ${workletEvidence}`).toBe(true);
    expect(workletControls.filter((use) => use.unknownBytes)).toHaveLength(1);
    expect(workletControls.filter((use) => !use.unknownBytes).every((use) => use.sha256 === expectedForeignWasmSha256),
      `known worklet controls match the exact foreign module: ${workletEvidence}`).toBe(true);

    const provenance = await readProductionProvenance(page);
    expect(provenance.frames.length, "every frame is covered by the context preload").toBeGreaterThan(0);
    expect(provenance.frames.every((frame) => frame.instrumented),
      `all live page frames must report instrumentation: ${JSON.stringify(provenance.frames)}`).toBe(true);
    const frames = provenance.frames;
    const allUses = frames.flatMap((frame) => frame.uses);
    const controls = allUses.filter((use) => use.negativeControl);
    const unknownControls = allUses.filter((use) => use.unknownBytes);
    const runtimeUses = allUses.filter((use) => !use.negativeControl && !use.unknownBytes);
    const unknownRuntimeUses = allUses.filter((use) => !use.negativeControl && use.unknownBytes);
    const evidence = JSON.stringify({ frames, workletUses });
    expect(unknownRuntimeUses, `unrecognized runtime page/worker Wasm sources fail closed: ${evidence}`).toEqual([]);
    expect(runtimeUses.every((use) => use.sha256 === expectedDecoderWasmSha256),
      `every runtime page/worker Wasm operation uses the approved decoder bytes: ${evidence}`).toBe(true);
    expect(runtimeUses.every((use) => use.realm === "page"
      ? use.source.includes("player.js")
      : use.realm === "worker" && use.resourceUrl === new URL("/apps/browser/decode-worker.js", page.url()).href
        && use.executionUrl !== null && use.executionUrl.startsWith("blob:")),
    `runtime page/worker stacks belong to the shipped player and exact decode worker: ${evidence}`).toBe(true);
    const pageControls = controls.filter((use) => use.realm === "page");
    const workerControls = controls.filter((use) => use.realm === "worker");
    expect(pageControls.some((use) => use.operation === "Module" && use.sha256 === expectedForeignWasmSha256)
      && pageControls.some((use) => use.operation === "Instance" && use.sha256 === expectedForeignWasmSha256)
      && pageControls.some((use) => use.operation === "compileStreaming" && use.sha256 === expectedForeignWasmSha256)
      && pageControls.some((use) => use.operation === "instantiateStreaming" && use.sha256 === expectedForeignWasmSha256),
    `the page controls capture known and Promise<Response> streaming foreign-module calls: ${evidence}`).toBe(true);
    expect(workerControls.some((use) => use.operation === "Module" && use.sha256 === expectedForeignWasmSha256)
      && workerControls.some((use) => use.operation === "Instance" && use.sha256 === expectedForeignWasmSha256)
      && workerControls.some((use) => use.operation === "instantiate" && use.sha256 === expectedForeignWasmSha256)
      && workerControls.some((use) => use.operation === "compile" && use.sha256 === expectedForeignWasmSha256)
      && workerControls.some((use) => use.operation === "compileStreaming" && use.sha256 === expectedForeignWasmSha256)
      && workerControls.some((use) => use.operation === "instantiateStreaming" && use.sha256 === expectedForeignWasmSha256),
    `the exact decode worker captures known non-streaming and streaming controls: ${evidence}`).toBe(true);
    expect(controls.every((use) => use.operation !== "negative-control-error"),
      `page and worker negative controls must complete without hiding API failures: ${evidence}`).toBe(true);
    expect(unknownControls.some((use) => use.realm === "page" && use.operation === "Instance" && use.sha256 === null)
      && unknownControls.some((use) => use.realm === "worker" && use.operation === "Instance" && use.sha256 === null),
    `page and worker controls must fail closed on unknown Module bytes: ${evidence}`).toBe(true);
    expect(unknownControls).toHaveLength(3);
    expect(allUses.filter((use) => use.negativeControl && !use.unknownBytes)
      .every((use) => use.sha256 === expectedForeignWasmSha256),
    `all known page/worker controls match foreign module bytes: ${evidence}`).toBe(true);


    const workerUrl = new URL("/apps/browser/decode-worker.js", page.url()).href;
    const workletUrl = new URL("/apps/browser/audio-worklet.js", page.url()).href;
    const workers = frames.flatMap((frame) => frame.workers);
    const sharedWorkers = frames.flatMap((frame) => frame.sharedWorkers);
    const workerChildren = frames.flatMap((frame) => frame.workerChildren);
    const workletLoads = frames.flatMap((frame) => frame.workletLoads);
    expect(workers.length, "the production decode worker and its explicit control are covered").toBeGreaterThan(0);
    expect(workers.every((worker) => worker.resourceUrl === workerUrl && worker.executionUrl.startsWith("blob:")),
      `all player workers must map to the exact production decode worker: ${evidence}`).toBe(true);
    expect(sharedWorkers, "no uninstrumented SharedWorker may execute Wasm").toEqual([]);
    expect(workerChildren, "decode workers may not spawn uninstrumented child realms").toEqual([]);
    const productionWorkletUrl = new URL(workletUrl);
    productionWorkletUrl.searchParams.set(WORKLET_PROVENANCE_FLAG, "1");
    const isSuccessfulProductionWorkletLoad = (load: { readonly url: string; readonly error: string | null }): boolean =>
      new URL(load.url, page.url()).href === productionWorkletUrl.href && load.error === null;
    expect(workletLoads.some(isSuccessfulProductionWorkletLoad)
      && workletLoads.every(isSuccessfulProductionWorkletLoad),
    `the shipped player loads only the exact production AudioWorklet URI with test provenance opt-in: ${evidence}`).toBe(true);
    const textPlainProbe = await page.evaluate(async () => {
      const response = await fetch("/test-raw-wasm-probe.txt");
      const bytes = new Uint8Array(await response.arrayBuffer());
      return {
        ok: response.ok,
        contentType: response.headers.get("content-type") ?? "",
        hasWasmMagic: bytes.length >= 4 && bytes[0] === 0 && bytes[1] === 97 && bytes[2] === 115 && bytes[3] === 109,
      };
    });
    expect(textPlainProbe.ok).toBe(true);
    expect(textPlainProbe.contentType).toContain("text/plain");
    expect(textPlainProbe.hasWasmMagic).toBe(true);
    const tpkProbe = await page.evaluate(async () => {
      const response = await fetch("/test-raw-wasm-probe.tpk");
      const bytes = new Uint8Array(await response.arrayBuffer());
      return {
        ok: response.ok,
        contentType: response.headers.get("content-type") ?? "",
        hasWasmMagic: bytes.length >= 4 && bytes[0] === 0 && bytes[1] === 97 && bytes[2] === 115 && bytes[3] === 109,
      };
    });
    expect(tpkProbe.ok).toBe(true);
    expect(tpkProbe.contentType).toContain("application/octet-stream");
    expect(tpkProbe.hasWasmMagic).toBe(true);
    const unreadableProbe = await page.evaluate(async () => {
      const response = await fetch("/test-unreadable-wasm-probe.txt");
      return { ok: response.ok, body: await response.text() };
    });
    expect(unreadableProbe.ok).toBe(true);
    expect(unreadableProbe.body).toContain("deliberately unavailable");
    await Promise.all(responseScans);
    expect(responseScanFailures, "production response body-read failures fail the proof").toEqual([]);
    expect(unreadableProbeFailures, "an unreadable response body is explicitly surfaced by the scanner")
      .toHaveLength(1);
    expect(unreadableProbeFailures[0]).toContain("injected response body read failure");
    expect(rawWasmProbeResponses, "the scanner detects raw Wasm magic in a text/plain response").toHaveLength(1);
    expect(rawWasmTpkProbeResponses, "the scanner detects raw Wasm magic even when the URL ends in .tpk")
      .toHaveLength(1);
    expect(rawWasmResponses, "the production SF3 session fetches no raw Wasm module").toEqual([]);
  } finally {
    page.context().off("response", onResponse);
  }
});
test("the browser provenance switch instruments only an explicitly flagged production AudioWorklet asset", async ({ request }) => {
  const playerPage = await request.get("/packages/runner-web/app/index.html");
  expect(playerPage.status()).toBe(200);
  expect(await playerPage.text()).not.toContain("__tkrWasmProvenance");

  const ordinaryPlayer = await request.get("/apps/browser/player.js");
  expect(ordinaryPlayer.status()).toBe(200);
  expect(await ordinaryPlayer.text()).not.toContain("__tkrWasmProvenance");
  const productionWorklet = await request.get("/apps/browser/audio-worklet.js");
  expect(productionWorklet.status()).toBe(200);
  expect(await productionWorklet.body()).toEqual(readFileSync(resolve("apps/browser/audio-worklet.js")));
  expect(await productionWorklet.text()).not.toContain("__tkrWasmProvenance");

  const rejectedPlayer = await request.get(`/apps/browser/player.js?${WORKLET_PROVENANCE_FLAG}=1`);
  expect(rejectedPlayer.status(), "the test-only worklet flag is rejected for a page bundle").toBe(400);
  const instrumentedWorklet = await request.get(`/apps/browser/audio-worklet.js?${WORKLET_PROVENANCE_FLAG}=1`);
  expect(instrumentedWorklet.status()).toBe(200);
  expect(await instrumentedWorklet.text()).toContain("__tkrWasmProvenance");
});

test("provenance instrumentation captures foreign Wasm APIs including Promise<Response> streaming inputs", async ({ page }) => {
  await page.context().addInitScript(installWasmProvenance, "page");
  await page.route("**/__wasm-provenance-test.html", (route) =>
    route.fulfill({ contentType: "text/html", body: "<!doctype html><html><body></body></html>" }));
  await page.goto("/__wasm-provenance-test.html");
  const uses = await page.evaluate(async () => {
    const bytes = new Uint8Array([0, 97, 115, 109, 1, 0, 0, 0]);
    const module = new WebAssembly.Module(bytes);
    new WebAssembly.Instance(module, {});
    await WebAssembly.instantiate(module, {});
    await WebAssembly.instantiate(bytes, {});
    await WebAssembly.compile(bytes);
    const wasmResponse = () => Promise.resolve(new Response(bytes.slice(), { headers: { "Content-Type": "application/wasm" } }));
    await WebAssembly.instantiateStreaming(wasmResponse(), {});
    await WebAssembly.compileStreaming(wasmResponse());
    window.__tkrWasmProvenance?.probeUnknown();
    await window.__tkrWasmProvenance?.flush();
    return window.__tkrWasmProvenance?.uses ?? [];
  });
  const operations = new Set(uses.map((use) => use.operation));
  for (const operation of ["Module", "Instance", "instantiate", "compile", "instantiateStreaming", "compileStreaming"]) {
    expect(operations.has(operation), `foreign Wasm capture covers ${operation}`).toBe(true);
  }
  expect(uses.filter((use) => !use.unknownBytes).every((use) => use.sha256 === expectedForeignWasmSha256),
    "the exact foreign module bytes are captured at every public WebAssembly entry point").toBe(true);
  expect(uses.some((use) => use.operation === "Instance" && use.unknownBytes && use.sha256 === null),
    "unknown Module bytes fail closed at the Instance entry point").toBe(true);
});

async function removeWasmEvalFromPlayerCsp(page: Page): Promise<void> {
  await page.route("**/packages/runner-web/app/index.html**", async (route) => {
    const response = await route.fetch();
    const headers = { ...response.headers() };
    delete headers["content-length"];
    delete headers["content-encoding"];
    const html = await response.text();
    const token = "'wasm-unsafe-eval'";
    if (html.split(token).length !== 2) throw new Error("test CSP control must remove only the single wasm-unsafe-eval token");
    await route.fulfill({ status: response.status(), headers, body: html.replace(token, "") });
  });
}


test("the WebAssembly-blocked ScriptProcessor fallback reports SF3 failure and still plays SF2", async ({ page }) => {
  test.setTimeout(120_000);
  const sf3 = audioFixture("sf3");
  const sf2 = audioFixture("sf2");
  servePackage(sf3);
  servePackage(sf2);
  await page.addInitScript(() => {
    Object.defineProperty(indexedDB, "open", {
      configurable: true,
      value: () => { throw new Error("test IndexedDB unavailable"); },
    });
  });
  await page.context().addInitScript(installWasmProvenance, "page");
  await page.context().addInitScript(installProductionAudioProbe, true);
  await instrumentProductionDecodeWorker(page);
  await removeWasmEvalFromPlayerCsp(page);

  await launchProductionPlayer(page, sf3, false);
  await page.waitForFunction(() => window.__session?.audioError() !== null, undefined, { timeout: 45_000 });
  const sf3Failure = await page.evaluate(() => {
    const report = document.querySelector<HTMLElement>("#report");
    return {
      error: window.__session?.audioError() ?? "",
      reportHidden: report?.hidden ?? true,
      reportText: report?.textContent ?? "",
      violations: window.__tkrCspViolations ?? [],
      workletLoads: window.__tkrWasmProvenance?.workletLoads ?? [],
      nodes: window.__tkrAudioNodeKinds ?? [],
    };
  });
  expect(sf3Failure.error, "the actual SF3 session reports its decoder failure").toMatch(/decoder|WebAssembly|Content Security Policy/i);
  expect(sf3Failure.reportHidden, "the actual player exposes the audio failure in its report").toBe(false);
  expect(sf3Failure.reportText, "visible report names the audio failure").toMatch(/audio:/i);
  expect(sf3Failure.reportText, "audio failure preserves the independent save warning").toContain("saves unavailable");
  const report = page.locator("#report");
  await page.keyboard.press("F3");
  await expect(report).toContainText(/live .*tick \d+/i);
  await expect(report).toContainText("saves unavailable");
  await expect(report).toContainText(/audio:/i);
  await page.keyboard.press("F3");
  await expect(report).toContainText("saves unavailable");
  await expect(report).toContainText(/audio:/i);
  await expect(report).not.toContainText(/tick \d+/i);
  expect(sf3Failure.nodes.some((node) => node.kind === "script-processor"),
    `the SF3 error was observed through the ScriptProcessor fallback: ${JSON.stringify(sf3Failure.nodes)}`).toBe(true);
  expect(sf3Failure.violations.some((violation) => violation.effectiveDirective === "script-src"
    && !violation.originalPolicy.includes("'wasm-unsafe-eval'")),
  `the failure must be an observed CSP block after removing only wasm-unsafe-eval: ${JSON.stringify({
    violations: sf3Failure.violations,
    workletLoads: sf3Failure.workletLoads,
    decoderError: sf3Failure.error,
  })}`).toBe(true);

  const browser = page.context().browser();
  if (browser === null) throw new Error("the blocked-policy test requires its Playwright browser");
  const sf2Context = await browser.newContext({ baseURL: new URL(page.url()).origin });
  try {
    const sf2Page = await sf2Context.newPage();
    const wasmResponses: { readonly url: string; readonly byteLength: number }[] = [];
    const responseScanFailures: string[] = [];
    const responseScans: Promise<void>[] = [];
    sf2Page.on("response", (response) => {
      responseScans.push(response.body().then((bytes) => {
        if (bytes.length >= 8 && bytes[0] === 0 && bytes[1] === 97 && bytes[2] === 115 && bytes[3] === 109) {
          wasmResponses.push({ url: response.url(), byteLength: bytes.length });
        }
      }).catch((error: unknown) => {
        responseScanFailures.push(`${response.url()}: ${String(error)}`);
      }));
    });
    await sf2Context.addInitScript(installWasmProvenance, "page");
    await sf2Context.addInitScript(installProductionAudioProbe, true);
    await instrumentProductionDecodeWorker(sf2Page);
    await removeWasmEvalFromPlayerCsp(sf2Page);
    await launchProductionPlayer(sf2Page, sf2);
    const energy = await waitForPlayerEnergy(sf2Page);
    const wasmBlock = await sf2Page.evaluate(async () => {
      let error: string | null = null;
      try {
        await WebAssembly.instantiate(new Uint8Array([0, 97, 115, 109, 1, 0, 0, 0]));
      } catch (reason) {
        error = String(reason);
      }
      await new Promise<void>((resolve) => window.setTimeout(resolve, 0));
      return { error, violations: window.__tkrCspViolations ?? [] };
    });
    const sf2Evidence = await sf2Page.evaluate(() => ({
      error: window.__session?.audioError() ?? null,
      nodes: window.__tkrAudioNodeKinds ?? [],
    }));
    await Promise.all(responseScans);
    expect(wasmBlock.error, "the SF2 playback page actually blocks WebAssembly instantiation").not.toBeNull();
    expect(wasmBlock.violations.some((violation) => violation.effectiveDirective === "script-src"
      && !violation.originalPolicy.includes("'wasm-unsafe-eval'")),
    `the SF2 playback page reports the effective restrictive CSP: ${JSON.stringify(wasmBlock.violations)}`).toBe(true);
    expect(sf2Evidence.error, "uncompressed SF2 playback does not report an unavailable compressed decoder").toBeNull();
    expect(energy, "the ScriptProcessor fallback still plays uncompressed SF2").toBeGreaterThan(0);
    expect(sf2Evidence.nodes.some((node) => node.kind === "script-processor"),
      `the live session actually uses the ScriptProcessor fallback: ${JSON.stringify(sf2Evidence.nodes)}`).toBe(true);
    expect(responseScanFailures, "every response body was readable for the Wasm byte scan").toEqual([]);
    expect(wasmResponses, "the live SF2 ScriptProcessor fallback downloads no WebAssembly binary response").toEqual([]);
  } finally {
    await sf2Context.close();
  }
});
test("the production player clears a visible audio failure when a valid SF2 session replaces it", async ({ page }) => {
  test.setTimeout(120_000);
  const sf3 = audioFixture("sf3");
  const sf2 = audioFixture("sf2");
  servePackage(sf3);
  servePackage(sf2);
  await page.context().addInitScript(installWasmProvenance, "page");
  await page.context().addInitScript(installProductionAudioProbe);
  await instrumentProductionDecodeWorker(page);
  await removeWasmEvalFromPlayerCsp(page);

  await launchProductionPlayer(page, sf3, false);
  await page.waitForFunction(() => window.__session?.audioError() !== null, undefined, { timeout: 45_000 });
  const report = page.locator("#report");
  await expect(report).toBeVisible();
  await expect(report).toContainText(/audio:.*(?:decoder|WebAssembly|Content Security Policy)/i);
  await page.evaluate(() => window.__tkrDiagnostics?.(true));
  await expect(report).toBeVisible();
  await page.evaluate(() => window.__tkrDiagnostics?.(false));
  await expect(report).toHaveText(/^audio:.*(?:decoder|WebAssembly|Content Security Policy)/i);

  await page.evaluate(() => {
    const session = window.__session;
    if (session === undefined) throw new Error("the failed production session is still available");
    session.audioError = () => null;
  });
  await expect(report).toBeHidden();
  await expect(report).toHaveText("");
  await page.evaluate(() => {
    const output = document.querySelector<HTMLElement>("#report");
    if (output === null) throw new Error("the production report is still available");
    output.textContent = "message from another player path";
    output.hidden = false;
  });
  await page.waitForTimeout(500);
  await expect(report).toBeVisible();
  await expect(report).toHaveText("message from another player path");


  await launchProductionPlayer(page, sf2);
  const bankCount = await waitForPlayerAudio(page);
  const recovered = await page.evaluate(async () => {
    await Promise.all(window.__tkrAudioBankPending ?? []);
    return {
      error: window.__session?.audioError() ?? null,
      reportHidden: document.querySelector<HTMLElement>("#report")?.hidden ?? true,
      reportText: document.querySelector<HTMLElement>("#report")?.textContent ?? "",
      banks: window.__tkrAudioBankLoads ?? [],
    };
  });
  expect(bankCount, "the replacement production session sends a bank into its PCM sink").toBeGreaterThan(0);
  expect(recovered.banks.some((bank) => bank.id.toLowerCase().includes(sf2.bankPath.toLowerCase())
    && bank.sha256 === sf2.bankSha256 && bank.byteLength > 0),
  `the replacement session loads the exact uncompressed SF2 bank: ${JSON.stringify(recovered.banks)}`).toBe(true);
  expect(recovered.error, "the replacement SF2 session has no audio decoder failure").toBeNull();
  expect(recovered.reportHidden, "the replacement session does not retain the prior session's visible failure").toBe(true);
  expect(recovered.reportText, "the replacement session clears the stale audio error text").not.toMatch(/audio:.*decoder/i);
});
test("the browser in-document QuitGame restart clears only the prior session audio warning", async ({ page }) => {
  test.setTimeout(120_000);
  const fixture = audioFixture("sf2", true);
  servePackage(fixture);
  const context = page.context();

  const exerciseRestart = async (target: Page, saveError: boolean): Promise<void> => {
    if (saveError) {
      await target.addInitScript(() => {
        Object.defineProperty(indexedDB, "open", {
          configurable: true,
          value: () => { throw new Error("test IndexedDB unavailable"); },
        });
      });
    }
    await target.goto(`/packages/runner-web/app/index.html?package=fixtures/packages/${fixture.name}`);
    await target.waitForFunction(() => window.__session !== undefined && (window.__live?.tick ?? 0) >= 30, undefined, { timeout: 60_000 });
    const report = target.locator("#report");
    if (saveError) await expect(report).toContainText(/saves unavailable/i);
    await target.evaluate(() => {
      const session = window.__session;
      if (session === undefined) throw new Error("the in-document restart has a live session");
      session.audioError = () => "test-only prior-session audio warning";
      const host = window as Window & {
        __beforeRestartSession?: object;
        __restartReportTransitions?: {
          readonly text: string;
          readonly audioError: string | null;
          readonly reportError: string | null;
        }[];
      };
      host.__beforeRestartSession = session;
      host.__restartReportTransitions = [];
      const output = document.querySelector<HTMLElement>("#report");
      if (output === null) throw new Error("the browser report is present");
      new MutationObserver(() => host.__restartReportTransitions?.push({
        text: output.textContent ?? "",
        audioError: output.dataset["audioErrorText"] ?? null,
        reportError: output.dataset["reportErrorText"] ?? null,
      })).observe(output, { attributes: true, childList: true, characterData: true, subtree: true });
    });
    await expect(report).toBeVisible();
    await expect(report).toContainText("test-only prior-session audio warning");
    if (saveError) await expect(report).toContainText(/saves unavailable/i);

    await target.keyboard.press("Enter");
    await target.waitForFunction(() => {
      const host = window as Window & { __beforeRestartSession?: object };
      return window.__session !== undefined && window.__session !== host.__beforeRestartSession && (window.__live?.tick ?? 0) > 0;
    }, undefined, { timeout: 60_000 });
    const after = await target.evaluate(() => {
      const host = window as Window & {
        __restartReportTransitions?: {
          readonly text: string;
          readonly audioError: string | null;
          readonly reportError: string | null;
        }[];
      };
      const output = document.querySelector<HTMLElement>("#report");
      if (output === null) throw new Error("the browser report is present after restart");
      return {
        hidden: output.hidden,
        text: output.textContent ?? "",
        audioError: output.dataset["audioErrorText"] ?? null,
        reportError: output.dataset["reportErrorText"] ?? null,
        transitions: host.__restartReportTransitions ?? [],
      };
    });
    const restartTransition = after.transitions.find((transition) => transition.text.includes("restarting game…"));
    expect(restartTransition, "the real in-document QuitGame path presents its restart state").toBeDefined();
    expect(restartTransition?.audioError, "restart clears the prior session's audio warning before launching its replacement")
      .toBeNull();
    if (saveError) {
      expect(restartTransition?.reportError, "restart preserves the independent save warning").toMatch(/saves unavailable/i);
      await expect(report).toBeVisible();
      await expect(report).toContainText(/saves unavailable/i);
      expect(after.hidden).toBe(false);
      expect(after.text).not.toMatch(/audio:|restarting game…/i);
      expect(after.audioError).toBeNull();
      expect(after.reportError).toMatch(/saves unavailable/i);
    } else {
      expect(after.hidden, "the first healthy replacement frame hides a report containing only the restart message").toBe(true);
      expect(after.text).toBe("");
      expect(after.audioError).toBeNull();
      expect(after.reportError).toBeNull();
    }
  };

  await exerciseRestart(page, false);
  await page.close();
  const saveErrorPage = await context.newPage();
  try {
    await exerciseRestart(saveErrorPage, true);
  } finally {
    await saveErrorPage.close();
  }
});
test("mobile decoder warnings are session-owned across diagnostics and clear before a fresh restart warning", async ({ page }) => {
  test.setTimeout(120_000);
  const sf3 = audioFixture("sf3", true);
  await page.route("**/packages/runner-mobile/app/player.html**", async (route) => {
    const response = await route.fetch();
    const headers = { ...response.headers() };
    delete headers["content-length"];
    delete headers["content-encoding"];
    const html = await response.text();
    const token = "'wasm-unsafe-eval'";
    if (html.split(token).length !== 2) throw new Error("mobile CSP control must remove only wasm-unsafe-eval");
    await route.fulfill({ status: response.status(), headers, body: html.replace(token, "") });
  });
  await page.route("**/public/demo.tpk", (route) => route.fulfill({ body: Buffer.from(sf3.packageBytes) }));
  await page.route("**/public/demo.tpk.json", (route) => route.fulfill({ json: { ...sf3.descriptor, file: "demo.tpk" } }));
  await page.addInitScript(() => {
    const host = window as Window & { Capacitor: unknown };
    host.Capacitor = {
      Plugins: {
        Filesystem: {
          async readFile(): Promise<never> { throw new Error("test package is served over HTTP"); },
          async writeFile(): Promise<void> {},
          async readdir(): Promise<{ files: never[] }> { return { files: [] }; },
        },
      },
    };
  });
  await page.addInitScript(() => {
    type Report = { readonly tick: number; readonly stateHash: string; readonly drawHash: string; readonly error?: string };
    let current: Report | undefined;
    let epoch = 0;
    Object.defineProperty(window, "__live", {
      configurable: true,
      get: () => current,
      set: (report: Report | undefined) => {
        current = report;
        if (report === undefined) return;
        const player = window as Window & { __restartEpoch?: number; __readyRestartEpoch?: number };
        if (report.tick === 0 && report.stateHash === "" && report.drawHash === "" && report.error === undefined) {
          player.__restartEpoch = ++epoch;
        } else if (report.tick > 0 && epoch > 0) {
          player.__readyRestartEpoch = epoch;
        }
      },
    });
  });
  await page.addInitScript(() => {
    type StatusSnapshot = { readonly hidden: boolean; readonly error: boolean; readonly text: string };
    const host = window as Window & { __mobileStatusTrace?: StatusSnapshot[] };
    const trace: StatusSnapshot[] = [];
    host.__mobileStatusTrace = trace;
    const observed = new WeakSet<HTMLElement>();
    const watchStatus = (status: HTMLElement): void => {
      if (observed.has(status)) return;
      observed.add(status);
      const record = (): void => trace.push({
        hidden: status.hidden,
        error: status.dataset["error"] !== undefined,
        text: status.textContent ?? "",
      });
      new MutationObserver(record).observe(status, { attributes: true, childList: true, characterData: true, subtree: true });
      record();
    };
    const scan = (node: Node): void => {
      if (!(node instanceof HTMLElement)) return;
      if (node.id === "live-status") watchStatus(node);
      node.querySelectorAll<HTMLElement>("#live-status").forEach(watchStatus);
    };
    new MutationObserver((records) => {
      for (const record of records) for (const node of record.addedNodes) scan(node);
    }).observe(document, { childList: true, subtree: true });
    if (document.documentElement !== null) scan(document.documentElement);
  });
  await page.goto("/packages/runner-mobile/app/player.html");
  await page.waitForFunction(() => window.__live !== undefined);
  expect(await page.evaluate(() => window.__tkrDiagnostics?.())).toBe(false);
  const status = page.locator("#live-status");
  await page.waitForFunction(() => {
    const report = document.querySelector<HTMLElement>("#live-status");
    return report?.dataset["error"] !== undefined && /audio:/i.test(report.textContent ?? "");
  }, undefined, { timeout: 45_000 });
  await expect(status).toBeVisible();
  await expect(status).toContainText(/audio:.*(?:decoder|WebAssembly|Content Security Policy)/i);
  await expect(status).not.toContainText(/tick \d+/i);

  await page.evaluate(() => window.__tkrDiagnostics?.(true));
  await expect(status).toContainText(/tick \d+/i);
  await page.evaluate(() => window.__tkrDiagnostics?.(false));
  await expect(status).toContainText(/audio:.*(?:decoder|WebAssembly|Content Security Policy)/i);
  await expect(status).not.toContainText(/tick \d+/i);

  const beforeRestart = await page.evaluate(() => (window as Window & { __restartEpoch?: number }).__restartEpoch ?? 0);
  await page.keyboard.press("Enter");
  await page.waitForFunction((epoch) => {
    const player = window as Window & { __readyRestartEpoch?: number };
    return (player.__readyRestartEpoch ?? 0) > epoch;
  }, beforeRestart, { timeout: 45_000 });
  await page.waitForFunction(() => {
    const report = document.querySelector<HTMLElement>("#live-status");
    return report?.dataset["error"] !== undefined && /audio:/i.test(report.textContent ?? "");
  }, undefined, { timeout: 45_000 });
  await expect(status).toContainText(/audio:.*(?:decoder|WebAssembly|Content Security Policy)/i);
  await expect(status).not.toContainText(/tick \d+/i);
  const transitions = await page.evaluate(() => {
    const host = window as Window & {
      __mobileStatusTrace?: readonly { readonly hidden: boolean; readonly error: boolean; readonly text: string }[];
    };
    const trace = host.__mobileStatusTrace ?? [];
    const initialWarning = trace.findIndex((snapshot) => snapshot.error && /audio:/i.test(snapshot.text));
    const cleared = trace.findIndex((snapshot, index) => index > initialWarning
      && !snapshot.error && snapshot.text === "restarting…");
    const freshWarning = trace.findIndex((snapshot, index) => index > cleared && snapshot.error && /audio:/i.test(snapshot.text));
    return { initialWarning, cleared, freshWarning };
  });
  expect(transitions.initialWarning, "the first session's decoder warning was observed").toBeGreaterThanOrEqual(0);
  expect(transitions.cleared, "restart clears the old warning before its new session starts").toBeGreaterThan(transitions.initialWarning);
  expect(transitions.freshWarning, "the new session reports its own decoder warning after the clear").toBeGreaterThan(transitions.cleared);
});
test("the packaged desktop player starts and plays SF2 with Wasm blocked, and reports an SF3 load failure", async () => {
  test.setTimeout(240_000);
  const productionHtml = readFileSync("packages/runner-desktop/app/player.html", "utf8");
  const blockedHtml = readFileSync("tools/browser/tests/desktop-player-blocked-wasm.html", "utf8");
  const wasmPolicyToken = "'wasm-unsafe-eval'";
  expect(productionHtml.split(wasmPolicyToken)).toHaveLength(2);
  expect(blockedHtml, "the app:// fixture differs from the shipped player only by the Wasm CSP token")
    .toBe(productionHtml.replace(wasmPolicyToken, ""));
  const sf2 = audioFixture("sf2");
  const sf3 = audioFixture("sf3");
  servePackage(sf2);
  servePackage(sf3);
  const dataDir = mkdtempSync(join(tmpdir(), "tkr-desktop-blocked-decoder-"));
  const launchBlocked = async (fixture: AudioFixture): Promise<{ readonly app: ElectronApplication; readonly page: Page }> => {
    const packagePath = resolve("fixtures/packages", fixture.name);
    writeFileSync(join(dataDir, "player.json"), JSON.stringify({ schema: 1, defaultGame: packagePath }));
    const app = await electron.launch({
      executablePath: electronBinary(),
      args: [
        resolve("packages/runner-desktop/dist"),
        ...(process.platform === "linux" ? ["--enable-unsafe-swiftshader"] : []),
        "--autoplay-policy=no-user-gesture-required",
        "--serve",
        process.cwd(),
        "--user-data-dir",
        dataDir,
        "--page",
        "tools/browser/tests/desktop-player-blocked-wasm.html",
      ],
      env: {
        ...process.env,
        ELECTRON_ENABLE_LOGGING: "0",
        ...(process.platform === "linux" ? { ELECTRON_DISABLE_SANDBOX: "1" } : {}),
      },
    });
    try {
      const page = await app.firstWindow();
      await page.addInitScript(installProductionAudioProbe);
      const playerUrl = page.url();
      if (!playerUrl.includes("/tools/browser/tests/desktop-player-blocked-wasm.html")) {
        throw new Error(`desktop blocked-CSP page URL is unexpected: ${playerUrl}`);
      }
      await page.reload();
      return { app, page };
    } catch (error) {
      await app.close();
      throw error;
    }
  };
  const enterDesktopBoard = async (page: Page): Promise<void> => {
    await page.waitForFunction(() => window.__session !== undefined, undefined, { timeout: 60_000 });
    for (let attempt = 0; attempt < 2; attempt += 1) {
      if (await page.evaluate(() => window.__session?.boardKey() !== null)) break;
      await page.waitForFunction((tick) => (window.__session?.tick() ?? 0) >= tick, (attempt + 1) * 30);
      await page.keyboard.press("Enter");
    }
    await page.waitForFunction(() => window.__session?.boardKey() !== null, undefined, { timeout: 30_000 });
  };
  const blockedPolicy = async (page: Page) => page.evaluate(async () => {
    let error: string | null = null;
    try {
      await WebAssembly.instantiate(new Uint8Array([0, 97, 115, 109, 1, 0, 0, 0]));
    } catch (reason) {
      error = String(reason);
    }
    await new Promise<void>((resolve) => window.setTimeout(resolve, 0));
    return { error, violations: window.__tkrCspViolations ?? [] };
  });
  let app: ElectronApplication | undefined;
  try {
    const sf2Player = await launchBlocked(sf2);
    app = sf2Player.app;
    await enterDesktopBoard(sf2Player.page);
    const sf2Energy = await waitForPlayerEnergy(sf2Player.page);
    const sf2State = await sf2Player.page.evaluate(() => ({
      audioError: window.__session?.audioError() ?? null,
      nodes: window.__tkrAudioNodeKinds ?? [],
    }));
    const sf2Policy = await blockedPolicy(sf2Player.page);
    const sf2Banks = await bankLoads(sf2Player.page);
    expect(sf2Policy.error, "the live desktop SF2 page enforces a CSP that blocks WebAssembly").not.toBeNull();
    expect(sf2Policy.violations.some((violation) => violation.effectiveDirective === "script-src"
      && !violation.originalPolicy.includes("'wasm-unsafe-eval'")),
    `the desktop page reports the effective restrictive CSP: ${JSON.stringify(sf2Policy.violations)}`).toBe(true);
    expect(sf2State.audioError, "SF2-only playback does not report an unavailable compressed decoder").toBeNull();
    expect(sf2State.nodes.some((node) => node.kind === "worklet"),
      `the packaged desktop session uses its live AudioWorklet graph: ${JSON.stringify(sf2State.nodes)}`).toBe(true);
    expect(sf2Energy, "the packaged desktop SF2 session produces non-silent audio").toBeGreaterThan(0.0001);
    expect(sf2Banks.some((bank) => bank.id.toLowerCase().includes(sf2.bankPath.toLowerCase())
      && bank.sha256 === sf2.bankSha256 && bank.byteLength > 0),
    `the desktop sink loaded the exact SF2 bytes: ${JSON.stringify(sf2Banks)}`).toBe(true);
    await expect(sf2Player.page.locator("#live-status")).toBeHidden();
    await app.close();
    app = undefined;

    const sf3Player = await launchBlocked(sf3);
    app = sf3Player.app;
    await enterDesktopBoard(sf3Player.page);
    await sf3Player.page.waitForFunction(() => window.__session?.audioError() !== null, undefined, { timeout: 45_000 });
    const sf3Failure = await sf3Player.page.evaluate(() => ({
      audioError: window.__session?.audioError() ?? null,
    }));
    const sf3Policy = await blockedPolicy(sf3Player.page);
    expect(sf3Policy.error, "the live desktop SF3 page enforces the restrictive CSP").not.toBeNull();
    expect(sf3Policy.violations.some((violation) => violation.effectiveDirective === "script-src"
      && !violation.originalPolicy.includes("'wasm-unsafe-eval'")),
    `the desktop SF3 page reports the effective restrictive CSP: ${JSON.stringify(sf3Policy.violations)}`).toBe(true);
    expect(sf3Failure.audioError, "the attempted SF3 bank reports the decoder initialization failure")
      .toMatch(/decoder|WebAssembly|Content Security Policy/i);
    const liveStatus = sf3Player.page.locator("#live-status");
    await expect(liveStatus).toBeVisible();
    await expect(liveStatus).toContainText(/audio:.*(?:decoder|WebAssembly|Content Security Policy)/i);
    const warningSnapshot = await sf3Player.page.evaluate(() => {
      const session = window.__session;
      if (session === undefined) throw new Error("desktop SF3 session disappeared after its audio warning");
      const audioError = session.audioError();
      if (audioError === null) throw new Error("desktop SF3 audio warning disappeared before progress was checked");
      const status = document.querySelector<HTMLElement>("#live-status");
      if (status === null || status.hidden || !/audio:/i.test(status.textContent ?? "")) {
        throw new Error("desktop SF3 warning was not visible when its progress baseline was captured");
      }
      const marker = window as unknown as {
        __sf3SessionAtVisibleWarning?: unknown;
        __sf3AudioErrorAtVisibleWarning?: string;
      };
      marker.__sf3SessionAtVisibleWarning = session;
      marker.__sf3AudioErrorAtVisibleWarning = audioError;
      return { tick: session.tick(), audioError, fatalError: window.__live?.error };
    });
    expect(warningSnapshot.tick, "the warning is observed in an advancing game session").toBeGreaterThan(30);
    expect(warningSnapshot.fatalError, "the game has no fatal error when the warning becomes visible").toBeUndefined();
    await sf3Player.page.waitForFunction((baseline) => {
      const marker = window as unknown as {
        __sf3SessionAtVisibleWarning?: unknown;
        __sf3AudioErrorAtVisibleWarning?: string;
      };
      const session = window.__session;
      return session !== undefined
        && session === marker.__sf3SessionAtVisibleWarning
        && session.tick() > baseline
        && (window.__live?.tick ?? 0) > baseline
        && window.__live?.error === undefined
        && session.audioError() === marker.__sf3AudioErrorAtVisibleWarning;
    }, warningSnapshot.tick, { timeout: 30_000 });
    const progressed = await sf3Player.page.evaluate(() => {
      const marker = window as unknown as {
        __sf3SessionAtVisibleWarning?: unknown;
        __sf3AudioErrorAtVisibleWarning?: string;
      };
      const session = window.__session;
      return {
        sameSession: session !== undefined && session === marker.__sf3SessionAtVisibleWarning,
        tick: session?.tick() ?? 0,
        liveTick: window.__live?.tick ?? 0,
        audioError: session?.audioError() ?? null,
        fatalError: window.__live?.error,
      };
    });
    expect(progressed.sameSession, "progress occurs in the session that reported the warning").toBe(true);
    expect(progressed.tick).toBeGreaterThan(warningSnapshot.tick);
    expect(progressed.liveTick).toBeGreaterThan(warningSnapshot.tick);
    expect(progressed.audioError).toBe(warningSnapshot.audioError);
    expect(progressed.fatalError, "the game remains free of fatal errors after the warning").toBeUndefined();
  } finally {
    await app?.close();
    rmSync(dataDir, { recursive: true, force: true });
  }
});
