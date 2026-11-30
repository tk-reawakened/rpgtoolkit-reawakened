import { createHash, randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { expect, test } from "@playwright/test";
import type { Page, Response } from "@playwright/test";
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
const expectedDecoderWasmSha256 = createHash("sha256").update(Buffer.from(decoderWasm, "base64")).digest("hex");
const expectedForeignWasmSha256 = createHash("sha256").update(Buffer.from([0, 97, 115, 109, 1, 0, 0, 0])).digest("hex");
const workerWasmBanner = readFileSync(new URL("../../../packages/runner-web/test/worker-wasm-source-banner.js", import.meta.url), "utf8");
const workletWasmBanner = readFileSync(new URL("../../../packages/runner-web/test/worklet-wasm-source-banner.js", import.meta.url), "utf8");
const serviceWorkerWasmBanner = readFileSync(new URL("../../../packages/runner-web/test/service-worker-wasm-source-banner.js", import.meta.url), "utf8");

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

declare global {
  interface Window {
    __tkrWasmProvenance?: WasmProvenance;
    __tkrAudioContext?: AudioContext;
    __tkrAudioAnalyserSource?: { readonly kind: "worklet" | "script-processor"; readonly name?: string };
    __tkrAudioNodeKinds?: { readonly kind: "worklet" | "script-processor"; readonly name?: string }[];
    __tkrAudioBankLoads?: BankLoad[];
    __tkrAudioBankPending?: Promise<void>[];
    __tkrAudioErrorControl?: { set(detail: string | null): void };
    __session?: {
      tick(): number;
      boardKey(): string | null;
      audioState(): { readonly open: readonly { readonly asset: unknown }[] };
      audioError(): string | null;
    };
  }
}

function audioFixture(kind: "sf3" | "sf2"): AudioFixture {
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
  const writtenMain = writeMainFile({ ...main.value, audioSettings });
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

async function servePackage(page: Page, fixture: AudioFixture): Promise<void> {
  await page.route(`**/fixtures/packages/${fixture.name}`, (route) => {
    const bytes = fixture.packageBytes;
    const range = route.request().headers()["range"];
    const match = range === undefined ? null : /^bytes=(\d+)-(\d+)$/.exec(range);
    if (match === null) {
      return route.fulfill({
        status: 200,
        contentType: "application/octet-stream",
        headers: { "content-length": String(bytes.length), "accept-ranges": "bytes" },
        body: Buffer.from(bytes),
      });
    }
    const start = Number(match[1]);
    const end = Math.min(Number(match[2]), bytes.length - 1);
    const slice = bytes.subarray(start, end + 1);
    return route.fulfill({
      status: 206,
      contentType: "application/octet-stream",
      headers: { "content-range": `bytes ${start}-${end}/${bytes.length}`, "content-length": String(slice.length) },
      body: Buffer.from(slice),
    });
  });
  await page.route(`**/fixtures/packages/${fixture.name}.json`, (route) =>
    route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify(fixture.descriptor) }));
}

function installProductionAudioProbe(): void {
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
}

async function instrumentProductionAudioAssets(page: Page): Promise<void> {
  await page.route("**/apps/browser/decode-worker.js", async (route) => {
    const response = await route.fetch();
    const headers = { ...response.headers() };
    delete headers["content-length"];
    delete headers["content-encoding"];
    await route.fulfill({
      status: response.status(),
      headers,
      body: `${workerWasmBanner}\n${await response.text()}`,
    });
  });
  await page.route("**/apps/browser/audio-worklet.js", async (route) => {
    const response = await route.fetch();
    const headers = { ...response.headers() };
    delete headers["content-length"];
    delete headers["content-encoding"];
    await route.fulfill({
      status: response.status(),
      headers,
      body: `${workletWasmBanner}\n${await response.text()}`,
    });
  });
  await page.context().route("**/apps/service-worker.js", async (route) => {
    const response = await route.fetch();
    const headers = { ...response.headers() };
    delete headers["content-length"];
    delete headers["content-encoding"];
    await route.fulfill({
      status: response.status(),
      headers,
      body: `${serviceWorkerWasmBanner}\n${await response.text()}`,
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

async function waitForPlayerAudio(page: Page): Promise<number> {
  await expect.poll(async () => page.evaluate(() => {
    const analyser = window.__tkrAudioAnalyser;
    if (analyser === undefined) return 0;
    const samples = new Float32Array(analyser.fftSize);
    analyser.getFloatTimeDomainData(samples);
    return samples.reduce((peak, sample) => Math.max(peak, Math.abs(sample)), 0);
  }), { timeout: 45_000 }).toBeGreaterThan(0.0001);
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
    readonly sharedWorkers: WasmProvenance["sharedWorkers"];
    readonly workletLoads: WasmProvenance["workletLoads"];
  }[];
  readonly serviceWorkers: readonly string[];
  readonly serviceWorkerUses: readonly {
    readonly operation: string;
    readonly source: string;
    readonly sha256: string | null;
    readonly negativeControl: boolean;
    readonly unknownBytes: boolean;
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
      sharedWorkers: provenance?.sharedWorkers ?? [],
      workletLoads: provenance?.workletLoads ?? [],
    };
  })));
  const serviceWorkerEvidence = await page.evaluate(async () => {
    if (!("serviceWorker" in navigator)) throw new Error("the browser lacks the production service worker API");
    const registration = await navigator.serviceWorker.ready;
    const worker = registration.active;
    if (worker === null) throw new Error("the production service worker has no active execution target");
    const registrations = await navigator.serviceWorker.getRegistrations();
    const serviceWorkers = registrations.map((registration) =>
      registration.active?.scriptURL ?? registration.installing?.scriptURL ?? registration.waiting?.scriptURL ?? "unknown");
    const channel = new MessageChannel();
    const uses = await new Promise<{
      readonly uses: readonly {
        readonly operation: string;
        readonly source: string;
        readonly bytes: ArrayBuffer | ArrayBufferView | null;
        readonly unknownBytes: boolean;
        readonly negativeControl: boolean;
      }[];
    }>((resolve, reject) => {
      const timeout = window.setTimeout(() => {
        channel.port1.close();
        reject(new Error("the production service worker did not answer its Wasm provenance probe"));
      }, 10_000);
      channel.port1.onmessage = (event: MessageEvent<{ readonly uses: readonly {
        readonly operation: string;
        readonly source: string;
        readonly bytes: ArrayBuffer | ArrayBufferView | null;
        readonly unknownBytes: boolean;
        readonly negativeControl: boolean;
      }[] }>) => {
        window.clearTimeout(timeout);
        channel.port1.close();
        resolve(event.data);
      };
      channel.port1.start();
      worker.postMessage({ type: "__tkrWasmProvenanceProbe", controls: true }, [channel.port2]);
    });
    return {
      serviceWorkers,
      uses: await Promise.all(uses.uses.map(async (use) => {
        const bytes = use.bytes === null ? null : use.bytes instanceof ArrayBuffer
          ? new Uint8Array(use.bytes)
          : new Uint8Array(use.bytes.buffer, use.bytes.byteOffset, use.bytes.byteLength);
        const digest = bytes === null ? null : await crypto.subtle.digest("SHA-256", bytes);
        const sha256 = digest === null ? null : [...new Uint8Array(digest)].map((byte) => byte.toString(16).padStart(2, "0")).join("");
        return {
          operation: use.operation,
          source: use.source,
          sha256,
          negativeControl: use.negativeControl,
          unknownBytes: use.unknownBytes,
        };
      })),
    };
  });
  return { frames, serviceWorkers: serviceWorkerEvidence.serviceWorkers, serviceWorkerUses: serviceWorkerEvidence.uses };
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
  await servePackage(page, fixture);
  await page.context().addInitScript(installWasmProvenance);
  await page.context().addInitScript(installProductionAudioProbe);
  await instrumentProductionAudioAssets(page);

  const rawWasmResponses: string[] = [];
  const responseScans: Promise<void>[] = [];
  const onResponse = (response: Response): void => {
    const contentType = response.headers()["content-type"] ?? "";
    if (!/wasm|octet-stream/i.test(contentType) || new URL(response.url()).pathname.endsWith(".tpk")) return;
    responseScans.push((async () => {
      try {
        const body = await response.body();
        if (body.byteLength >= 4 && body[0] === 0 && body[1] === 97 && body[2] === 115 && body[3] === 109) rawWasmResponses.push(response.url());
      } catch {
        // Requests without a readable body are not evidence of a raw module.
      }
    })());
  };
  page.context().on("response", onResponse);
  try {
    await launchProductionPlayer(page, fixture);
    expect(await waitForPlayerAudio(page), "the production session exposes its measured player graph").toBeGreaterThan(0);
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
    const serviceWorkerUrl = new URL("/apps/service-worker.js", page.url()).href;
    expect(provenance.serviceWorkers, "the registered service worker is the exact production offline worker").toEqual([serviceWorkerUrl]);
    const frames = provenance.frames;
    const allUses = frames.flatMap((frame) => frame.uses);
    const controls = allUses.filter((use) => use.negativeControl);
    const unknownControls = allUses.filter((use) => use.unknownBytes);
    const runtimeUses = allUses.filter((use) => !use.negativeControl && !use.unknownBytes);
    const unknownRuntimeUses = allUses.filter((use) => !use.negativeControl && use.unknownBytes);
    const evidence = JSON.stringify({ frames, workletUses, serviceWorkerUses: provenance.serviceWorkerUses });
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
    expect(unknownControls).toHaveLength(2);
    expect(allUses.filter((use) => use.negativeControl && !use.unknownBytes)
      .every((use) => use.sha256 === expectedForeignWasmSha256),
    `all known page/worker controls match foreign module bytes: ${evidence}`).toBe(true);

    const serviceWorkerUses = provenance.serviceWorkerUses;
    const serviceWorkerControls = serviceWorkerUses.filter((use) => use.negativeControl);
    expect(serviceWorkerUses.filter((use) => !use.negativeControl),
      `the production offline service worker makes no runtime Wasm calls: ${JSON.stringify(serviceWorkerUses)}`).toEqual([]);
    expect(serviceWorkerControls.some((use) => use.operation === "Module" && use.sha256 === expectedForeignWasmSha256)
      && serviceWorkerControls.some((use) => use.operation === "Instance" && use.sha256 === expectedForeignWasmSha256)
      && serviceWorkerControls.some((use) => use.operation === "instantiate" && use.sha256 === expectedForeignWasmSha256)
      && serviceWorkerControls.some((use) => use.operation === "compile" && use.sha256 === expectedForeignWasmSha256)
      && serviceWorkerControls.some((use) => use.operation === "compileStreaming" && use.sha256 === expectedForeignWasmSha256)
      && serviceWorkerControls.some((use) => use.operation === "instantiateStreaming" && use.sha256 === expectedForeignWasmSha256),
    `the service worker's probe identifies known foreign module bytes at every API: ${JSON.stringify(serviceWorkerUses)}`).toBe(true);
    expect(serviceWorkerControls.some((use) => use.operation === "Instance" && use.unknownBytes && use.sha256 === null),
      `unknown service-worker module bytes fail closed: ${JSON.stringify(serviceWorkerUses)}`).toBe(true);
    expect(serviceWorkerControls.every((use) => use.operation !== "negative-control-error"),
      `service-worker controls complete without hiding API failures: ${JSON.stringify(serviceWorkerUses)}`).toBe(true);

    const workerUrl = new URL("/apps/browser/decode-worker.js", page.url()).href;
    const workletUrl = new URL("/apps/browser/audio-worklet.js", page.url()).href;
    const workers = frames.flatMap((frame) => frame.workers);
    const sharedWorkers = frames.flatMap((frame) => frame.sharedWorkers);
    const workletLoads = frames.flatMap((frame) => frame.workletLoads);
    expect(workers.length, "the production decode worker and its explicit control are covered").toBeGreaterThan(0);
    expect(workers.every((worker) => worker.resourceUrl === workerUrl && worker.executionUrl.startsWith("blob:")),
      `all player workers must map to the exact production decode worker: ${evidence}`).toBe(true);
    expect(sharedWorkers, "no uninstrumented SharedWorker may execute Wasm").toEqual([]);
    const isSuccessfulProductionWorkletLoad = (load: { readonly url: string; readonly error: string | null }): boolean =>
      new URL(load.url, page.url()).href === workletUrl && load.error === null;
    expect(workletLoads.some(isSuccessfulProductionWorkletLoad)
      && workletLoads.every(isSuccessfulProductionWorkletLoad),
    `the shipped player loads only the exact production AudioWorklet module: ${evidence}`).toBe(true);
    await Promise.all(responseScans);
    expect(rawWasmResponses, "no raw Wasm module is fetched as a network response").toEqual([]);
  } finally {
    page.context().off("response", onResponse);
  }
});

test("provenance instrumentation captures foreign Wasm APIs including Promise<Response> streaming inputs", async ({ page }) => {
  await page.context().addInitScript(installWasmProvenance);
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
test("the shipped CSP reports SF3 decoder failure and the production player still plays uncompressed SF2", async ({ page }) => {
  test.setTimeout(120_000);
  const sf3 = audioFixture("sf3");
  const sf2 = audioFixture("sf2");
  await servePackage(page, sf3);
  await servePackage(page, sf2);
  await page.context().addInitScript(installWasmProvenance);
  await page.context().addInitScript(installProductionAudioProbe);
  await instrumentProductionAudioAssets(page);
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
    };
  });
  expect(sf3Failure.error, "the actual SF3 session reports its decoder failure").toMatch(/decoder|WebAssembly|Content Security Policy/i);
  expect(sf3Failure.reportHidden, "the actual player exposes the audio failure in its report").toBe(false);
  expect(sf3Failure.reportText, "visible report names the audio failure").toMatch(/audio:/i);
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
    await servePackage(sf2Page, sf2);
    await sf2Context.addInitScript(installWasmProvenance);
    await sf2Context.addInitScript(installProductionAudioProbe);
    await instrumentProductionAudioAssets(sf2Page);
    await removeWasmEvalFromPlayerCsp(sf2Page);
    await launchProductionPlayer(sf2Page, sf2);
    await waitForPlayerAudio(sf2Page);
    const sf2Evidence = await sf2Page.evaluate(async () => {
      await Promise.all(window.__tkrAudioBankPending ?? []);
      return {
        error: window.__session?.audioError() ?? null,
        banks: window.__tkrAudioBankLoads ?? [],
      };
    });
    expect(sf2Evidence.banks.some((bank) => bank.id.toLowerCase().includes(sf2.bankPath.toLowerCase())
      && bank.sha256 === sf2.bankSha256 && bank.byteLength > 0),
    `the actual SF2 session loads the exact uncompressed package bank: ${JSON.stringify(sf2Evidence.banks)}`).toBe(true);
    expect(sf2Evidence.error, "an uncompressed SF2 player session remains free of decoder failures").toBeNull();
  } finally {
    await sf2Context.close();
  }
});
test("the production player clears a visible audio failure when the session recovers", async ({ page }) => {
  test.setTimeout(90_000);
  const fixture = audioFixture("sf2");
  await servePackage(page, fixture);
  await launchProductionPlayer(page, fixture);

  await page.evaluate(() => {
    const session = window.__session;
    if (session === undefined) throw new Error("the production session is unavailable");
    let current: string | null = null;
    Object.defineProperty(session, "audioError", { configurable: true, value: () => current });
    const control = { set(detail: string | null) { current = detail; } };
    window.__tkrAudioErrorControl = control;
    control.set("SF3 decoder failed");
  });
  const report = page.locator("#report");
  await expect(report).toBeVisible();
  await expect(report).toContainText("audio: SF3 decoder failed");
  await page.evaluate(() => window.__tkrAudioErrorControl?.set(null));
  await expect(report).toBeHidden();
});
