import { createHash, randomUUID } from "node:crypto";
import { readFileSync, rmSync, writeFileSync } from "node:fs";
import { basename, dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..", "..", "..");
const maxCaptureFrames = 96_000;
const maxCaptureBlocks = 2_048;
const maxPlayControls = 32;

export type WorkletHost = "browser" | "desktop";

export type WorkletTapAsset = {
  readonly productionPath: string;
  readonly productionSha256: string;
  readonly testPath: string;
  readonly testSha256: string;
  cleanup(): void;
};

function sha256(bytes: Uint8Array): string {
  return createHash("sha256").update(bytes).digest("hex");
}

function replaceOnce(source: string, anchor: string, replacement: string, label: string): string {
  const first = source.indexOf(anchor);
  if (first < 0 || source.indexOf(anchor, first + anchor.length) !== -1) {
    throw new Error(`expected exactly one ${label} anchor in the built AudioWorklet`);
  }
  return source.slice(0, first) + replacement + source.slice(first + anchor.length);
}

function instrumentBuiltWorklet(source: string): string {
  if (/__tkrTestTap|capture\.start|capture\.snapshot|workletCapture/.test(source)) {
    throw new Error("the production AudioWorklet already contains capture instrumentation");
  }
  if (!source.includes('registerProcessor("tkr-pcm-processor", TkrPcmProcessor);')) {
    throw new Error("built AudioWorklet has no expected production processor registration");
  }

  let instrumented = replaceOnce(
    source,
    "var TkrPcmProcessor = class extends AudioWorkletProcessor {\n",
    "var TkrPcmProcessor = class extends AudioWorkletProcessor {\n    __tkrTestTap = null;\n",
    "production processor class",
  );

  const messageAnchor = "      this.port.onmessage = (event) => {\n        const data = event.data;\n";
  const messageInstrumentation = `      this.port.onmessage = (event) => {
        const data = event.data;
        if (data.kind === "__tkrTestTap.start") {
          if (!Number.isSafeInteger(data.requestId) || !Number.isSafeInteger(data.maxFrames) || !Number.isSafeInteger(data.loopFrames)) return;
          const maxFrames = Math.min(${maxCaptureFrames}, Math.max(1, data.maxFrames));
          const loopFrames = data.loopFrames;
          if (loopFrames < 1 || loopFrames * 2 >= maxFrames) return;
          this.__tkrTestTap = {
            requestId: data.requestId,
            startedFrame: currentFrame,
            maxFrames,
            loopFrames,
            left: new Float32Array(maxFrames),
            right: new Float32Array(maxFrames),
            blocks: [],
            playControls: [],
            cursor: 0,
            processCalls: 0,
            outputChannelCount: 0,
            outputFrameCount: 0,
            overflow: false,
            complete: false,
            done: false,
            playFrame: null
          };
          this.port.postMessage({ kind: "__tkrTestTap.started", requestId: data.requestId, currentFrame, sampleRate });
          return;
        }
        if (data.kind === "__tkrTestTap.snapshot") {
          const tap = this.__tkrTestTap;
          if (tap === null || tap.requestId !== data.requestId) return;
          const left = tap.left.slice(0, tap.cursor);
          const right = tap.right.slice(0, tap.cursor);
          this.__tkrTestTap = null;
          this.port.postMessage({
            kind: "__tkrTestTap.snapshot",
            requestId: tap.requestId,
            startedFrame: tap.startedFrame,
            playFrame: tap.playFrame,
            processCalls: tap.processCalls,
            outputChannelCount: tap.outputChannelCount,
            outputFrameCount: tap.outputFrameCount,
            blocks: tap.blocks,
            playControls: tap.playControls,
            left,
            right,
            overflow: tap.overflow,
            complete: tap.complete,
            done: tap.done
          }, [left.buffer, right.buffer]);
          return;
        }
        const activeTap = this.__tkrTestTap;
        if (data.kind === "message" && data.message?.kind === "play" && activeTap !== null && !activeTap.done) {
          if (activeTap.playControls.length >= ${maxPlayControls}) activeTap.overflow = true;
          else activeTap.playControls.push({ voice: data.message.voice, positionTicks: data.message.positionTicks, currentFrame });
          if (activeTap.playFrame === null) activeTap.playFrame = currentFrame;
        }
`;
  instrumented = replaceOnce(instrumented, messageAnchor, messageInstrumentation, "worklet message handler");

  const renderAnchor = "      this.sink.render(left, right, left.length);\n      return true;";
  const renderInstrumentation = `      this.sink.render(left, right, left.length);
      const tap = this.__tkrTestTap;
      if (tap !== null && !tap.done) {
        tap.processCalls += 1;
        tap.outputChannelCount = output7.length;
        tap.outputFrameCount = output7[0].length;
        const endFrame = tap.playFrame === null ? null : tap.playFrame + tap.loopFrames * 2;
        const framesToTarget = endFrame === null ? left.length : Math.max(0, endFrame - currentFrame);
        const frames = Math.min(left.length, tap.maxFrames - tap.cursor, framesToTarget);
        if (tap.blocks.length >= ${maxCaptureBlocks} && frames > 0) tap.overflow = true;
        else if (frames > 0) {
          tap.blocks.push({ firstSample: tap.cursor, contextFrame: currentFrame, frames });
          tap.left.set(left.subarray(0, frames), tap.cursor);
          tap.right.set(right.subarray(0, frames), tap.cursor);
          tap.cursor += frames;
        }
        if (endFrame !== null && currentFrame + frames >= endFrame) tap.complete = true;
        if (!tap.complete && (tap.cursor >= tap.maxFrames || tap.overflow)) tap.overflow = true;
        if (tap.complete || tap.overflow) {
          tap.done = true;
          this.port.postMessage({ kind: "__tkrTestTap.finished", requestId: tap.requestId, complete: tap.complete, overflow: tap.overflow, startedFrame: tap.startedFrame, playFrame: tap.playFrame, processCalls: tap.processCalls, outputChannelCount: tap.outputChannelCount, outputFrameCount: tap.outputFrameCount });
        }
      }
      return true;`;
  return replaceOnce(instrumented, renderAnchor, renderInstrumentation, "render call");
}

export function createWorkletTapAsset(host: WorkletHost): WorkletTapAsset {
  const assetName = "audio-worklet.js";
  const productionFile = join(root, "apps", host, assetName);
  const productionBytes = new Uint8Array(readFileSync(productionFile));
  const productionSource = new TextDecoder().decode(productionBytes);
  const productionSha256 = sha256(productionBytes);
  const instrumentedBytes = new TextEncoder().encode(instrumentBuiltWorklet(productionSource));
  const testFileName = `__host-audio-worklet-tap-${randomUUID().replaceAll("-", "")}.js`;
  const testFile = join(root, "apps", host, testFileName);
  writeFileSync(testFile, instrumentedBytes, { flag: "wx" });
  return {
    productionPath: `/apps/${host}/${assetName}`,
    productionSha256,
    testPath: `/apps/${host}/${basename(testFile)}`,
    testSha256: sha256(instrumentedBytes),
    cleanup: () => rmSync(testFile, { force: true }),
  };
}
