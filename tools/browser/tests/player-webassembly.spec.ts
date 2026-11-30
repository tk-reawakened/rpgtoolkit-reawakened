import { expect, test } from "@playwright/test";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { installWasmProvenance } from "@tk-reawakened/runner-web/testing";

/**
 * ADR 0047 permits only the bundled decoder's WebAssembly under the live browser player's narrow CSP.
 * This probe checks the exact runtime module bytes, playback, and SF2 fallback.
 */

const synthRequire = createRequire(new URL("../../../packages/synth/package.json", import.meta.url));
const decoderModulePath = createRequire(synthRequire.resolve("spessasynth_core")).resolve("stb-vorbis");
const decoderSource = readFileSync(decoderModulePath, "utf8");
const decoderWasm = decoderSource.match(/var y="([^"]+)"/)?.[1];
if (decoderWasm === undefined) throw new Error(`bundled stb-vorbis module was not found in ${decoderModulePath}`);
const expectedDecoderWasmSha256 = createHash("sha256").update(Buffer.from(decoderWasm, "base64")).digest("hex");
const expectedForeignWasmSha256 = createHash("sha256").update(Buffer.from([0, 97, 115, 109, 1, 0, 0, 0])).digest("hex");
const workerWasmBanner = readFileSync(new URL("../../../packages/runner-web/test/worker-wasm-source-banner.js", import.meta.url), "utf8");

type WasmUse = { readonly operation: string; readonly source: string; readonly byteLength: number | null; readonly sha256: string | null; readonly resourceUrl: string | null; readonly executionUrl: string | null; readonly realm: string; readonly negativeControl: boolean; readonly unknownBytes: boolean };
type WasmProvenance = { readonly uses: WasmUse[]; readonly flush: () => Promise<void>; readonly probeWorker: (resourceUrl: string) => Promise<void> };

declare global {
  interface Window {
    __tkrWasmProvenance?: WasmProvenance;
    __live?: { readonly tick: number };
  }
}

test("the shipped browser player initializes the bundled decoder under its CSP", async ({ page }) => {
  test.setTimeout(120_000);
  const errors: string[] = [];
  page.on("pageerror", (error) => errors.push(error.message));

  await page.addInitScript(installWasmProvenance);
  await page.route("**/apps/browser/decode-worker.js", async (route) => {
    const response = await route.fetch();
    const headers = { ...response.headers() };
    delete headers["content-length"];
    await route.fulfill({
      status: response.status(),
      headers,
      body: `${workerWasmBanner}\n${await response.text()}`,
    });
  });
  // Prefix only the test response; the player still fetches the exact production worker URL and remainder.

  // The live player with its bundled SoundFont, under the page's own CSP.
  await page.goto("/packages/runner-web/app/index.html?package=fixtures/packages/demo.tpk");
  await page.waitForFunction(() => (window.__live?.tick ?? 0) > 30, undefined, { timeout: 90_000 });

  const workerUrl = new URL("/apps/browser/decode-worker.js", page.url()).href;
  const uses = await page.evaluate(async (resourceUrl) => {
    const provenance = window.__tkrWasmProvenance;
    await provenance?.probeWorker(resourceUrl);
    await provenance?.flush();
    return provenance?.uses ?? [];
  }, workerUrl);
  const evidence = JSON.stringify(uses);
  const decoderUses = uses.filter((use) => !use.negativeControl);
  const negativeControlUses = uses.filter((use) => use.negativeControl);
  expect(decoderUses.length, "runtime WebAssembly uses must be instrumented").toBeGreaterThan(0);
  expect(decoderUses.every((use) => use.sha256 === expectedDecoderWasmSha256),
    `every real instantiated, compiled, streaming, Module, Instance, page, and worker source must be the bundled stb-vorbis decoder (${expectedDecoderWasmSha256}): ${evidence}`).toBe(true);
  expect(decoderUses.every((use) => use.realm === "page"
    ? use.source.includes("player.js") && !use.source.includes("probe.js") && !use.source.includes("audio-worklet.js")
    : use.realm === "worker" && use.resourceUrl === workerUrl
      && use.executionUrl !== null && use.executionUrl.startsWith("blob:")),
  `every runtime Wasm callsite must belong to the shipped player or exact decode worker: ${evidence}`).toBe(true);
  expect(decoderUses.some((use) => use.realm === "page" && use.source.includes("player.js")),
    `decoder bytes must originate in the shipped browser player: ${evidence}`).toBe(true);
  expect(negativeControlUses.length, "the exact worker reports the negative control").toBeGreaterThan(0);
  expect(negativeControlUses.every((use) => use.resourceUrl === workerUrl && use.executionUrl?.startsWith("blob:")
    && use.sha256 === expectedForeignWasmSha256),
  `the exact worker must report the exact foreign module to the reject path: ${evidence}`).toBe(true);
  expect(errors.filter((message) => /WebAssembly|Content Security Policy/i.test(message)), "page errors").toEqual([]);
});
test("Wasm provenance instrumentation detects a foreign module through every public entry point", async ({ page }) => {
  await page.addInitScript(installWasmProvenance);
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
    const wasmResponse = () => new Response(bytes, { headers: { "Content-Type": "application/wasm" } });
    await WebAssembly.instantiateStreaming(wasmResponse(), {});
    await WebAssembly.compileStreaming(wasmResponse());
    const provenance = window.__tkrWasmProvenance;
    await provenance?.flush();
    return provenance?.uses ?? [];
  });
  const operations = new Set(uses.map((use) => use.operation));
  for (const operation of ["Module", "Instance", "instantiate", "compile", "instantiateStreaming", "compileStreaming"]) {
    expect(operations.has(operation), `foreign Wasm capture covers ${operation}`).toBe(true);
  }
  expect(uses.length, "every foreign-module API call is captured").toBeGreaterThan(0);
  expect(uses.every((use) => use.sha256 === expectedForeignWasmSha256),
    "the exact foreign module bytes are captured at every public WebAssembly entry point").toBe(true);
});

test("the shipped browser AudioWorklet plays SF3 and uncompressed SF2 without cross-voice masking", async ({ page }) => {
  test.setTimeout(120_000);
  await page.goto("/packages/runner-web/app/index.html?package=fixtures/packages/demo.tpk");
  await page.waitForFunction(() => (window.__live?.tick ?? 0) > 30, undefined, { timeout: 90_000 });

  const playback = await page.evaluate(async () => {
    const context = new AudioContext();
    try {
      await context.resume();
      await context.audioWorklet.addModule("/apps/browser/audio-worklet.js");
      const workletProbe = new AudioWorkletNode(context, "tkr-wasm-source-probe");
      workletProbe.connect(context.destination);
      const waitForWorkletProbe = (message: "foreign-complete" | "sources") => new Promise<unknown>((resolve, reject) => {
        const timer = setTimeout(() => reject(new Error(`worklet provenance probe did not report ${message}`)), 10_000);
        const handler = (event: MessageEvent<unknown>) => {
          const matches = message === "sources" ? Array.isArray(event.data) : event.data === message;
          if (!matches) return;
          clearTimeout(timer);
          workletProbe.port.removeEventListener("message", handler);
          resolve(event.data);
        };
        workletProbe.port.addEventListener("message", handler);
        workletProbe.port.start();
      });
      const foreignControl = waitForWorkletProbe("foreign-complete");
      workletProbe.port.postMessage("foreign");
      await foreignControl;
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
      // Repeated notes keep the prior SF3 voice audibly active while the silent second voice is measured.
      const sustainedTrack = [
        0, 0xc0, 0,
        ...Array.from({ length: 50 }, () => [0, 0x90, 60, 100, 0x81, 0x70, 0x80, 60, 0]).flat(),
        0, 0xff, 0x2f, 0,
      ];
      const sustainedMidi = new Uint8Array([
        0x4d, 0x54, 0x68, 0x64, 0, 0, 0, 6, 0, 0, 0, 1, 1, 0xe0,
        0x4d, 0x54, 0x72, 0x6b,
        (sustainedTrack.length >>> 24) & 0xff,
        (sustainedTrack.length >>> 16) & 0xff,
        (sustainedTrack.length >>> 8) & 0xff,
        sustainedTrack.length & 0xff,
        ...sustainedTrack,
      ]);
      const silentMidi = new Uint8Array([
        0x4d, 0x54, 0x68, 0x64, 0, 0, 0, 6, 0, 0, 0, 1, 1, 0xe0,
        0x4d, 0x54, 0x72, 0x6b, 0, 0, 0, 4, 0, 0xff, 0x2f, 0,
      ]);
      const setBank = async (id: string, bankBytes: Uint8Array) => {
        const accepted = waitFor("bank.accepted");
        processor.port.postMessage({ kind: "message", message: { kind: "setBank", bankKind: "soundfont", bank: { source: "bundled", id, sha256: null }, bankBytes, bankSha: id } });
        await accepted;
      };
      const readPeak = () => {
        const samples = new Float32Array(analyser.fftSize);
        analyser.getFloatTimeDomainData(samples);
        let peak = 0;
        for (const sample of samples) peak = Math.max(peak, Math.abs(sample));
        return peak;
      };
      const play = async (voice: number, voiceMidi = midi) => {
        const ready = waitFor("ready");
        processor.port.postMessage({ kind: "message", message: { kind: "load", voice, track: "music", asset: `media/test-${voice}.mid`, data: voiceMidi } });
        await ready;
        processor.port.postMessage({ kind: "message", message: { kind: "play", voice, cue: voice, loop: true, volume: 100, positionTicks: 0 } });
        let peak = 0;
        for (let attempt = 0; attempt < 20 && peak === 0; attempt++) {
          await new Promise((resolve) => setTimeout(resolve, 50));
          peak = readPeak();
        }
        return peak;
      };
      const stopAndMeasureSilence = async (voice: number) => {
        processor.port.postMessage({ kind: "message", message: { kind: "stop", voice } });
        let quietWindows = 0;
        let peak = 0;
        let finalPeak = Number.POSITIVE_INFINITY;
        for (let attempt = 0; attempt < 20 && quietWindows < 3; attempt++) {
          await new Promise((resolve) => setTimeout(resolve, 50));
          const current = readPeak();
          peak = Math.max(peak, current);
          finalPeak = current;
          quietWindows = current <= 0.00001 ? quietWindows + 1 : 0;
        }
        return { peak, finalPeak, quietWindows };
      };
      await setBank("sf3", await fetchBytes("/packages/synth/test/fixtures/test-minimal.sf3"));
      const sf3Peak = await play(1, sustainedMidi);
      const maskedSilentMeasurementPeak = await play(2, silentMidi);
      processor.port.postMessage({ kind: "message", message: { kind: "stop", voice: 2 } });
      const sf3Silence = await stopAndMeasureSilence(1);
      await setBank("tk16", await fetchBytes("/media/soundfonts/TK-16.sf2"));
      const sf2Peak = await play(3);
      const workletSources = waitForWorkletProbe("sources") as Promise<Array<{ operation: string; source: string; bytes: Uint8Array | null; negativeControl: boolean }>>;
      workletProbe.port.postMessage("sources");
      const capturedWorkletUses = await workletSources;
      const workletUses = await Promise.all(capturedWorkletUses.map(async (use) => {
        const bytes = use.bytes === null ? null : new Uint8Array(use.bytes);
        const sha256 = bytes === null ? null : [...new Uint8Array(await crypto.subtle.digest("SHA-256", bytes))].map((byte) => byte.toString(16).padStart(2, "0")).join("");
        return { operation: use.operation, source: use.source, byteLength: bytes?.byteLength ?? null, sha256, negativeControl: use.negativeControl };
      }));
      return { sf3Peak, maskedSilentMeasurementPeak, sf3Silence, sf2Peak, workletUses };
    } finally {
      await context.close();
    }
  });
  expect(playback.sf3Peak, "compressed SF3 bank must render MIDI through the shipped worklet").toBeGreaterThan(0.0001);
  expect(playback.maskedSilentMeasurementPeak, "the negative control proves an un-stopped SF3 loop masks a silent measurement").toBeGreaterThan(0.0001);
  expect(playback.sf3Silence.quietWindows, "SF3 voice must be stopped and three output windows silent before SF2 is measured").toBe(3);
  expect(playback.sf3Silence.finalPeak, "SF2 measurement starts only after the final audio window is silent").toBeLessThanOrEqual(0.00001);
  expect(playback.sf2Peak, "uncompressed SF2 bank must render MIDI through the shipped worklet").toBeGreaterThan(0.0001);
  const realWorkletUses = playback.workletUses.filter((use) => !use.negativeControl);
  const workletControls = playback.workletUses.filter((use) => use.negativeControl);
  const workletEvidence = JSON.stringify(playback.workletUses);
  expect(realWorkletUses.length, "the real browser AudioWorklet must instantiate or compile Wasm for SF3").toBeGreaterThan(0);
  expect(realWorkletUses.every((use) => use.sha256 === expectedDecoderWasmSha256 && use.source.includes("audio-worklet.js")),
    `every real shipped AudioWorklet Wasm use must be the bundled decoder from audio-worklet.js: ${workletEvidence}`).toBe(true);
  expect(workletControls.some((use) => use.operation === "Module") && workletControls.some((use) => use.operation === "Instance"),
    `the real AudioWorklet realm must capture the foreign-module negative control: ${workletEvidence}`).toBe(true);
  expect(workletControls.every((use) => use.sha256 === expectedForeignWasmSha256),
    `the AudioWorklet must report exact foreign module bytes: ${workletEvidence}`).toBe(true);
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
