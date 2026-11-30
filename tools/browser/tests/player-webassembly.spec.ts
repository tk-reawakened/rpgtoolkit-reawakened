import { build } from "esbuild";
import { expect, test } from "@playwright/test";
import { createVscodePlayerHtml } from "../../../packages/host-vscode/src/player-html.ts";

/**
 * ADR 0047 permits the bundled decoder's WebAssembly under the live browser player's narrow CSP.
 * This probe verifies actual SF3 audio and SF2 fallback, with runtime module instantiation sources.
 */

let vscodePlayer = "";
let vscodeWorklet = "";
let vscodeProbe = "";

test.beforeAll(async () => {
  vscodePlayer = (await build({
    entryPoints: ["packages/runner-web/app/main.ts"],
    bundle: true,
    format: "iife",
    platform: "browser",
    target: "es2022",
    write: false,
    logLevel: "silent",
  })).outputFiles[0]?.text ?? "";
  vscodeWorklet = (await build({
    entryPoints: ["packages/runner-web/src/audio-worklet.ts"],
    bundle: true,
    format: "iife",
    platform: "browser",
    target: "es2022",
    write: false,
    logLevel: "silent",
  })).outputFiles[0]?.text ?? "";
  vscodeProbe = (await build({
    entryPoints: ["packages/runner-web/test/worklet-decoder-probe.mjs"],
    bundle: true,
    format: "iife",
    globalName: "VscodeAudioProbe",
    platform: "browser",
    target: "chrome120",
    write: false,
    logLevel: "silent",
  })).outputFiles[0]?.text ?? "";
  if (vscodePlayer === "" || vscodeWorklet === "" || vscodeProbe === "") {
    throw new Error("SF3 browser and VS Code proof inputs are missing");
  }
});

type WasmUse = { readonly instantiate: number; readonly compile: number; readonly instance: number; readonly sources: string[] };

declare global {
  interface Window {
    __wasm?: WasmUse;
    __live?: { readonly tick: number };
  }
}

test("the shipped browser player initializes the bundled decoder under its CSP", async ({ page }) => {
  test.setTimeout(120_000);
  const errors: string[] = [];
  page.on("pageerror", (error) => errors.push(error.message));

  await page.addInitScript(() => {
    const use = { instantiate: 0, compile: 0, instance: 0, sources: [] as string[] };
    window.__wasm = use;
    const instantiate = WebAssembly.instantiate.bind(WebAssembly);
    const compile = WebAssembly.compile.bind(WebAssembly);
    const OriginalInstance = WebAssembly.Instance;
    WebAssembly.instantiate = ((...args: Parameters<typeof instantiate>) => {
      use.instantiate += 1;
      use.sources.push(new Error("WebAssembly.instantiate source").stack ?? "");
      return instantiate(...args);
    }) as typeof WebAssembly.instantiate;
    WebAssembly.compile = ((...args: Parameters<typeof compile>) => {
      use.compile += 1;
      use.sources.push(new Error("WebAssembly.compile source").stack ?? "");
      return compile(...args);
    }) as typeof WebAssembly.compile;
    WebAssembly.Instance = class extends OriginalInstance {
      constructor(...args: ConstructorParameters<typeof OriginalInstance>) {
        use.instance += 1;
        use.sources.push(new Error("WebAssembly.Instance source").stack ?? "");
        super(...args);
      }
    } as typeof WebAssembly.Instance;
  });

  // The live player with its bundled SoundFont, under the page's own CSP.
  await page.goto("/packages/runner-web/app/index.html?package=fixtures/packages/demo.tpk");
  await page.waitForFunction(() => (window.__live?.tick ?? 0) > 30, undefined, { timeout: 90_000 });

  const use = await page.evaluate(() => window.__wasm);
  expect(use, "the instrumentation must still be in place").toBeDefined();
  expect((use?.instantiate ?? 0) + (use?.compile ?? 0) + (use?.instance ?? 0), "bundled decoder must initialize WebAssembly").toBeGreaterThan(0);
  expect(errors.filter((message) => /WebAssembly|Content Security Policy/i.test(message)), "page errors").toEqual([]);
});
test("the shipped browser AudioWorklet plays SF3 and an uncompressed SF2", async ({ page }) => {
  test.setTimeout(120_000);
  await page.goto("/packages/runner-web/app/index.html?package=fixtures/packages/demo.tpk");
  await page.waitForFunction(() => (window.__live?.tick ?? 0) > 30, undefined, { timeout: 90_000 });

  const playback = await page.evaluate(async () => {
    const context = new AudioContext();
    try {
      await context.resume();
      await context.audioWorklet.addModule("/apps/browser/audio-worklet.js");
      const processor = new AudioWorkletNode(context, "tkr-pcm-processor", { outputChannelCount: [2] });
      const analyser = context.createAnalyser();
      processor.connect(analyser);
      analyser.connect(context.destination);
      const waitFor = (kind: string) => new Promise<{ kind: string; detail?: string }>((resolve, reject) => {
        const timer = setTimeout(() => reject(new Error(`worklet did not report ${kind}`)), 10_000);
        const handler = (event: MessageEvent<{ kind: string; detail?: string }>) => {
          if (event.data.kind !== kind) return;
          clearTimeout(timer);
          processor.port.removeEventListener("message", handler);
          resolve(event.data);
        };
        processor.port.addEventListener("message", handler);
        processor.port.start();
      });
      const fetchBytes = async (path: string) => new Uint8Array(await (await fetch(path)).arrayBuffer());
      const midi = await fetchBytes("/packages/core/test/fixtures/audio/files/midi0-480-default-tempo.mid");
      const setBank = async (id: string, bankBytes: Uint8Array) => {
        const accepted = waitFor("bank.accepted");
        processor.port.postMessage({ kind: "message", message: { kind: "setBank", bankKind: "soundfont", bank: { source: "bundled", id, sha256: null }, bankBytes, bankSha: id } });
        await accepted;
      };
      const play = async (voice: number) => {
        const ready = waitFor("ready");
        processor.port.postMessage({ kind: "message", message: { kind: "load", voice, track: "music", asset: `media/test-${voice}.mid`, data: midi } });
        await ready;
        processor.port.postMessage({ kind: "message", message: { kind: "play", voice, cue: voice, loop: true, volume: 100, positionTicks: 0 } });
        let peak = 0;
        for (let attempt = 0; attempt < 20 && peak === 0; attempt++) {
          await new Promise((resolve) => setTimeout(resolve, 50));
          const samples = new Float32Array(analyser.fftSize);
          analyser.getFloatTimeDomainData(samples);
          for (const sample of samples) peak = Math.max(peak, Math.abs(sample));
        }
        return peak;
      };
      await setBank("sf3", await fetchBytes("/packages/synth/test/fixtures/test-minimal.sf3"));
      const sf3Peak = await play(1);
      await setBank("tk16", await fetchBytes("/media/soundfonts/TK-16.sf2"));
      const sf2Peak = await play(2);
      return { sf3Peak, sf2Peak };
    } finally {
      await context.close();
    }
  });
  expect(playback.sf3Peak, "compressed SF3 bank must render MIDI through the shipped worklet").toBeGreaterThan(0.0001);
  expect(playback.sf2Peak, "uncompressed SF2 bank must render MIDI through the shipped worklet").toBeGreaterThan(0.0001);
});
test("a browser CSP that blocks WebAssembly reports SF3 failure but keeps SF2 audible", async ({ page }) => {
  await page.route("**/__sf3-blocked-csp.html", (route) =>
    route.fulfill({
      contentType: "text/html",
      headers: { "Content-Security-Policy": "default-src 'self'; script-src 'self'; connect-src 'self'; worker-src 'self' blob:; media-src 'self' blob:" },
      body: "<!doctype html><html><head><meta charset=utf-8></head><body></body></html>",
    }));
  await page.goto("/__sf3-blocked-csp.html");
  const result = await page.evaluate(async () => {
    const context = new AudioContext();
    try {
      await context.resume();
      await context.audioWorklet.addModule("/apps/browser/audio-worklet.js");
      const processor = new AudioWorkletNode(context, "tkr-pcm-processor", { outputChannelCount: [2] });
      const analyser = context.createAnalyser();
      processor.connect(analyser);
      analyser.connect(context.destination);
      const waitFor = (kind: string) => new Promise<{ kind: string; detail?: string }>((resolve, reject) => {
        const timer = setTimeout(() => reject(new Error(`worklet did not report ${kind}`)), 8_000);
        const handler = (event: MessageEvent<{ kind: string; detail?: string }>) => {
          if (event.data.kind !== kind) return;
          clearTimeout(timer);
          processor.port.removeEventListener("message", handler);
          resolve(event.data);
        };
        processor.port.addEventListener("message", handler);
        processor.port.start();
      });
      const fetchBytes = async (path: string) => new Uint8Array(await (await fetch(path)).arrayBuffer());
      const sf2 = await fetchBytes("/media/soundfonts/TK-16.sf2");
      const accepted = waitFor("bank.accepted");
      processor.port.postMessage({ kind: "message", message: { kind: "setBank", bankKind: "soundfont", bank: { source: "bundled", id: "sf2", sha256: null }, bankBytes: sf2, bankSha: "sf2" } });
      await accepted;
      const midi = await fetchBytes("/packages/core/test/fixtures/audio/files/midi0-480-default-tempo.mid");
      const ready = waitFor("ready");
      processor.port.postMessage({ kind: "message", message: { kind: "load", voice: 1, track: "music", asset: "media/test.mid", data: midi } });
      await ready;
      const sf3 = await fetchBytes("/packages/synth/test/fixtures/test-minimal.sf3");
      const blocked = waitFor("decoder.error");
      processor.port.postMessage({ kind: "message", message: { kind: "setBank", bankKind: "soundfont", bank: { source: "bundled", id: "sf3", sha256: null }, bankBytes: sf3, bankSha: "sf3" } });
      const failure = await blocked;
      processor.port.postMessage({ kind: "message", message: { kind: "play", voice: 1, cue: 1, loop: true, volume: 100, positionTicks: 0 } });
      await new Promise((resolve) => setTimeout(resolve, 250));
      const samples = new Float32Array(analyser.fftSize);
      analyser.getFloatTimeDomainData(samples);
      let peak = 0;
      for (const sample of samples) peak = Math.max(peak, Math.abs(sample));
      return { failure: failure.detail ?? "", peak };
    } finally {
      await context.close();
    }
  });
  expect(result.failure, "WebAssembly-blocked host must report that the compressed bank cannot load").toMatch(/decoder|WebAssembly|Content Security Policy/i);
  expect(result.peak, "SF2 already loaded before the failure remains audible under the blocked policy").toBeGreaterThan(0.0001);
});
test("the generated VS Code player webview uses the production audio sink path", async ({ page }) => {
  test.setTimeout(120_000);
  const webviewConsole: string[] = [];
  page.on("console", (message) => webviewConsole.push(`${message.type()}: ${message.text()}`));
  await page.addInitScript(() => {
    const sources: string[] = [];
    const violations: { readonly blockedURI: string; readonly effectiveDirective: string; readonly violatedDirective: string; readonly originalPolicy: string }[] = [];
    const instantiate = WebAssembly.instantiate.bind(WebAssembly);
    WebAssembly.instantiate = ((...args: Parameters<typeof instantiate>) => {
      sources.push(new Error("WebAssembly.instantiate source").stack ?? "");
      return instantiate(...args);
    }) as typeof WebAssembly.instantiate;
    Object.defineProperty(window, "__vscodeWasmSources", { value: sources });
    Object.defineProperty(window, "__vscodeCspViolations", { value: violations });
    window.addEventListener("securitypolicyviolation", (event) => violations.push({
      blockedURI: event.blockedURI,
      effectiveDirective: event.effectiveDirective,
      violatedDirective: event.violatedDirective,
      originalPolicy: event.originalPolicy,
    }));
  });
  await page.route("**/__vscode-player.html", (route) => {
    const html = createVscodePlayerHtml("'self'", "/__vscode-player.js", "sf3-vscode-nonce");
    const probeScript = `<script nonce="sf3-vscode-nonce">${vscodeProbe};window.__vscodeSinkProbe=VscodeAudioProbe.probeProductionAudioSink({workletUrl:"/__vscode-worklet.js",sf3Url:"/packages/synth/test/fixtures/test-minimal.sf3",sf2Url:"/media/soundfonts/TK-16.sf2",midiUrl:"/packages/core/test/fixtures/audio/files/midi0-480-default-tempo.mid"});</script>`;
    return route.fulfill({ contentType: "text/html", body: html.replace("</body>", `${probeScript}</body>`) });
  });
  await page.route("**/__vscode-player.js", (route) =>
    route.fulfill({ contentType: "text/javascript", body: vscodePlayer }));
  await page.route("**/__vscode-worklet.js", (route) =>
    route.fulfill({ contentType: "text/javascript", body: vscodeWorklet }));

  await page.goto("/__vscode-player.html");
  const pageSources = await page.evaluate(() => (window as Window & { __vscodeWasmSources?: string[] }).__vscodeWasmSources ?? []);
  expect(pageSources.some((source) => source.includes("/__vscode-player.js")), "VS Code player WebAssembly starts from its shipped player bundle").toBe(true);
  const proof = await page.evaluate(async () => {
    const host = window as Window & {
      __vscodeSinkProbe?: Promise<{
        readonly nodeType: string;
        readonly sf3: { readonly result: { readonly kind: string; readonly code?: string; readonly detail?: string }; readonly peak: number };
        readonly sf2: { readonly result: { readonly kind: string; readonly code?: string; readonly detail?: string }; readonly peak: number };
        readonly events: readonly { readonly kind: string; readonly code?: string; readonly detail?: string }[];
      }>;
      __vscodeCspViolations?: readonly { readonly blockedURI: string; readonly effectiveDirective: string; readonly violatedDirective: string; readonly originalPolicy: string }[];
    };
    if (host.__vscodeSinkProbe === undefined) throw new Error("production audio-sink probe did not start");
    return { playback: await host.__vscodeSinkProbe, violations: host.__vscodeCspViolations ?? [] };
  });
  const diagnostic = JSON.stringify({ sf3: proof.playback.sf3.result, events: proof.playback.events, violations: proof.violations, console: webviewConsole });
  expect(proof.playback.nodeType, "the generated webview CSP exercises the production AudioWorklet loader and its failure fallback").toBe("ScriptProcessorNode");
  expect(proof.playback.sf3.result.kind, diagnostic).toBe("ready");
  expect(proof.playback.sf3.peak, diagnostic).toBeGreaterThan(0.0001);
  expect(proof.playback.sf2.result.kind, JSON.stringify({ sf2: proof.playback.sf2.result, violations: proof.violations, console: webviewConsole })).toBe("ready");
  expect(proof.playback.sf2.peak, "uncompressed SF2 playback in the production fallback").toBeGreaterThan(0.0001);
});
