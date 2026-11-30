import { expect, test, _electron as electron } from "@playwright/test";
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";

import { deriveGameId, derivePackageIdentity, writeDistributionPackage } from "@tk-reawakened/core";
import { decodeExpectedHostPcm, HOST_AUDIO_FORMATS, makeHostAudioPackage } from "./host-audio-package.ts";
import { advanceHostAudioSession, findOutputCaptureGaps, installHostAudioProbe, readHostAudioProbe, type HostAudioProbe, type LiveHostAudioResult } from "./host-audio-probe.ts";
import { runMatchingHeadlessPackage } from "./host-audio-headless.ts";
import { electronBinary } from "../../desktop/electron-binary.mjs";

/**
 * Entry 9.10's two acceptance limbs that need a real host:
 *
 * 1. the same draw list renders the same frame in the PWA build and in the player, within the D-7 bound of one unit per
 *    channel — measured channel by channel, not by a hash; and
 * 2. a cold start with nothing configured shows the installed games and opens the one a person picks.
 */

const here = dirname(fileURLToPath(import.meta.url));
const root = resolve(here, "..", "..", "..");

type Frame = {
  readonly width: number;
  readonly height: number;
  readonly worst: number;
  readonly rgba: string;
};

type ParityFrame = Frame & { readonly tick: number; readonly stateHash: string; readonly drawHash: string; readonly error?: string };

type LiveState = { readonly tick: number; readonly stateHash: string; readonly board: string | null; readonly error?: string; readonly diagnostics?: readonly { code: string; file: string; line: number; message: string }[] };

declare global {
  interface Window {
    __frame?: Frame | null;
    __parity?: ParityFrame;
    __live?: LiveState;
    desktop?: { openPackage(gameId: string): Promise<{ name: string; bytes: Uint8Array; descriptor: unknown } | null> };
  }
}

/** The committed baseline for the demo board at tick 120: the launch step must not change what is drawn. */
function demoBoard(): { readonly tick: number; readonly stateHash: string; readonly drawHash: string } {
  const baseline = JSON.parse(readFileSync(join(root, "golden/regression/closing.json"), "utf8")) as {
    games: Record<string, { frames: readonly { label: string; tick: number; stateHash: string; drawHash: string }[] }>;
  };
  const frame = baseline.games["demo"]?.frames.find((candidate) => candidate.label === "board" && candidate.tick === 120);
  if (frame === undefined) throw new Error("golden/regression/closing.json has no demo board frame at tick 120");
  return frame;
}

/** Launch the built player against the served workspace, with a data directory of its own. */
async function launchPlayer(page: string, dataDir: string, game: string | null) {
  return electron.launch({
    executablePath: electronBinary(),
    args: [
      join(root, "packages/runner-desktop/dist"),
      ...(process.platform === "linux" ? ["--enable-unsafe-swiftshader"] : []),
      "--serve", root,
      "--user-data-dir", dataDir,
      ...(game === null ? [] : ["--game", game]),
      "--page", page,
    ],
    env: {
      ...process.env,
      ELECTRON_ENABLE_LOGGING: "0",
      ...(process.platform === "linux" ? { ELECTRON_DISABLE_SANDBOX: "1" } : {}),
    },
  });
}

function bytesOf(frame: Frame): Buffer {
  return Buffer.from(frame.rgba, "base64");
}

/**
 * Answer the player's native file picker from the test. The player's own Install button, IPC handler, validation and
 * registration still run for real; only the OS dialog is replaced, because Playwright cannot drive a native dialog.
 */
async function chooseSetupFile(
  app: Awaited<ReturnType<typeof launchPlayer>>,
  choice: { readonly canceled: boolean; readonly filePaths: string[] },
): Promise<void> {
  await app.evaluate(({ dialog }, next) => {
    (dialog as unknown as { showOpenDialog: () => Promise<unknown> }).showOpenDialog = async () => next;
  }, choice);
}

test("the same draw list renders the same frame in the PWA build and in the player", async ({ page }) => {
  test.setTimeout(180_000);
  const baseline = demoBoard();

  await page.goto("/packages/runner-web/app/parity.html");
  await page.waitForFunction(() => window.__parity !== undefined, undefined, { timeout: 120_000 });
  const pwa = await page.evaluate(() => window.__parity);
  expect(pwa).toBeDefined();
  if (pwa === undefined) throw new Error("the PWA parity page published no frame");
  expect(pwa.error ?? null).toBeNull();
  expect(pwa.tick).toBe(baseline.tick);
  expect(pwa.stateHash).toBe(baseline.stateHash);
  expect(pwa.drawHash).toBe(baseline.drawHash);
  // The PWA build agrees with its own reference rasteriser exactly before it is compared with the player.
  expect(pwa.worst).toBe(0);

  const packagePath = join(root, "fixtures/packages/demo.tpk");
  const dataDir = mkdtempSync(join(tmpdir(), "tkr-parity-"));
  const player = await launchPlayer("packages/runner-desktop/app/player-measure.html?capture", dataDir, packagePath);
  try {
    const window = await player.firstWindow();
    window.on("console", (message) => console.log(`player[${message.type()}]: ${message.text()}`));
    // The measurement page resolves its game from the main process; the page's query only asks for pixels.
    await window.waitForFunction(() => window.__frame != null, undefined, { timeout: 120_000 });
    const presented = await window.evaluate(() => window.__frame);
    if (presented === null || presented === undefined) throw new Error("the player published no frame");

    expect(presented.width).toBe(pwa.width);
    expect(presented.height).toBe(pwa.height);
    const playerBytes = bytesOf(presented);
    const pwaBytes = bytesOf(pwa);
    expect(playerBytes.length).toBe(pwaBytes.length);
    let worst = 0;
    let at = "";
    for (let index = 0; index < playerBytes.length; index += 1) {
      const delta = Math.abs(playerBytes[index]! - pwaBytes[index]!);
      if (delta > worst) {
        worst = delta;
        at = `channel ${index % 4} of pixel ${Math.floor(index / 4)}`;
      }
    }
    console.log(`PWA vs player: worst channel delta ${worst}${worst === 0 ? "" : ` at ${at}`}`);
    // D-7: exact for colour key and tint, at most one unit per channel for blend arithmetic.
    expect(worst, `worst channel delta ${worst}${worst === 0 ? "" : ` at ${at}`}`).toBeLessThanOrEqual(1);
  } finally {
    await player.close();
    rmSync(dataDir, { recursive: true, force: true });
  }
});

test("a cold start with nothing configured lists the installed games and opens the one that is picked", async () => {
  test.setTimeout(180_000);
  const packagePath = join(root, "fixtures/packages/demo.tpk");
  const bytes = readFileSync(packagePath);
  const descriptor = JSON.parse(readFileSync(`${packagePath}.json`, "utf8")) as { gameId: string; title: string; version: string };
  const dataDir = mkdtempSync(join(tmpdir(), "tkr-library-"));
  writeFileSync(join(dataDir, "library.json"), JSON.stringify({
    schema: 1,
    defaultGameId: descriptor.gameId,
    entries: [{
      gameId: descriptor.gameId,
      title: descriptor.title,
      version: descriptor.version,
      sha256: createHash("sha256").update(bytes).digest("hex"),
      size: bytes.length,
      packageLocation: packagePath,
      installedAt: "2026-11-10T00:00:00.000Z",
      lastPlayedAt: null,
    }],
  }, null, 2));

  const player = await launchPlayer("packages/runner-desktop/app/player.html", dataDir, null);
  try {
    const window = await player.firstWindow();
    // The fallback is not a blank window: it says why, and offers what is installed.
    await expect(window.locator("#live-status")).toContainText("No game was named", { timeout: 60_000 });
    const offered = window.getByRole("button", { name: `${descriptor.title} (${descriptor.version})` });
    await expect(offered).toBeVisible();

    await offered.click();
    // Opening the picked entry takes the same session path a configured launch does: one engine, ticking under the
    // injected clock. The demo sits on its title screens for the first several hundred ticks, so a board is not the
    // signal here — a running session with a state hash is.
    // Outside diagnostics mode `__live.stateHash` is computed when read and reads "" once a later advance has started
    // (docs/spec/engine/runners.md#diagnostics-mode), so the reading that passed the wait is the one checked.
    const reading = await window.waitForFunction(() => {
      const live = window.__live;
      const stateHash = live?.stateHash ?? "";
      return live !== undefined && live.error === undefined && live.tick > 30 && stateHash !== "" ? { ...live, stateHash } : false;
    }, undefined, { timeout: 120_000 });
    const live = await reading.jsonValue();
    if (live === undefined) throw new Error("the player published no live state");
    expect(live.error ?? null).toBeNull();
    expect(live.stateHash).not.toBe("");
    expect(live.tick).toBeGreaterThan(30);
  } finally {
    await player.close();
    rmSync(dataDir, { recursive: true, force: true });
  }
});
test("host output capture rejects timestamp gaps and reordered blocks", () => {
  const sampleRateHz = 44_100;
  const frames = 256;
  const blocks = [
    { firstSample: 0, inputTimeSeconds: 1, frames },
    { firstSample: 256, inputTimeSeconds: 1 + frames / sampleRateHz, frames },
    { firstSample: 512, inputTimeSeconds: 1 + (frames * 2) / sampleRateHz, frames },
  ];
  expect(findOutputCaptureGaps(blocks, sampleRateHz)).toEqual([]);
  expect(findOutputCaptureGaps([
    blocks[0]!,
    blocks[1]!,
    { ...blocks[2]!, inputTimeSeconds: blocks[2]!.inputTimeSeconds + frames / sampleRateHz },
  ], sampleRateHz)).toMatchObject([{ blockIndex: 2, expectedFirstSample: 512, actualFirstSample: 512, expectedTimeFrames: 256, actualTimeFrames: 512 }]);
  expect(findOutputCaptureGaps([
    blocks[0]!,
    { ...blocks[1]!, inputTimeSeconds: blocks[0]!.inputTimeSeconds - frames / sampleRateHz },
    blocks[2]!,
  ], sampleRateHz)).not.toEqual([]);
});

function electronOutputMatchesNamedVoice(probe: HostAudioProbe, asset: string): boolean {
  const prepared = probe.prepared.find((entry) => entry.asset === asset);
  if (prepared === undefined || prepared.channels < 1 || probe.hostPlayTimeSeconds === null) return false;
  const play = probe.plays.find((entry) => entry.voice === prepared.voice);
  const period = prepared.samples.length / prepared.channels;
  const firstBlock = probe.outputBlocks[0];
  if (play === undefined || !Number.isInteger(period) || period < 512 || firstBlock === undefined || probe.outputSamples.length < period * 2) return false;
  const captureGaps = findOutputCaptureGaps(probe.outputBlocks, probe.sampleRateHz);

  const sampleFrames = new Int32Array(probe.outputSamples.length);
  const previousByPhase = new Float32Array(period);
  const seenPhase = new Uint8Array(period);
  const initialFrame = Math.floor(play.positionTicks * probe.sampleRateHz / 60) % period;
  const startTime = probe.hostPlayTimeSeconds;
  let priorBlock: HostAudioProbe["outputBlocks"][number] | null = null;
  let priorElapsed = 0;
  let capturedFrames = 0;
  let lastElapsed = 0;

  for (let index = 0; index < probe.outputBlocks.length; index += 1) {
    const block = probe.outputBlocks[index];
    if (block === undefined) continue;
    let elapsed = Math.max(0, Math.round((block.inputTimeSeconds - startTime) * probe.sampleRateHz));
    if (priorBlock !== null) {
      const sequential = priorElapsed + block.firstSample - priorBlock.firstSample;
      elapsed = Math.max(elapsed, sequential);
    }
    const next = probe.outputBlocks[index + 1];
    const end = Math.min(probe.outputSamples.length, next?.firstSample ?? probe.outputSamples.length);
    for (let sampleIndex = block.firstSample; sampleIndex < end; sampleIndex += 1) {
      const frame = elapsed + sampleIndex - block.firstSample;
      sampleFrames[sampleIndex] = frame;
      if (frame >= probe.sampleRateHz / 2) {
        capturedFrames += 1;
        lastElapsed = Math.max(lastElapsed, frame);
      }
    }
    priorBlock = block;
    priorElapsed = elapsed;
  }
  if (capturedFrames < period * 2 || lastElapsed < period * 2) {
    console.error("Electron timestamp coverage failed", { capturedFrames, period, lastElapsed, blocks: probe.outputBlocks.length });
    return false;
  }

  let bestOffset = -1;
  let bestRms = Number.POSITIVE_INFINITY;
  let bestGain = 0;
  for (let offset = 0; offset <= 512; offset += 1) {
    let dot = 0;
    let energy = 0;
    let count = 0;
    for (let sampleIndex = 0; sampleIndex < probe.outputSamples.length; sampleIndex += 8) {
      const elapsed = sampleFrames[sampleIndex] ?? -1;
      if (elapsed < probe.sampleRateHz / 2) continue;
      const phase = (initialFrame + offset + elapsed) % period;
      const expected = prepared.samples[phase * prepared.channels] ?? 0;
      dot += expected * (probe.outputSamples[sampleIndex] ?? 0);
      energy += expected * expected;
      count += 1;
    }
    if (energy < 0.01 || count === 0) continue;
    const gain = dot / energy;
    if (gain <= 0) continue;
    let squaredError = 0;
    for (let sampleIndex = 0; sampleIndex < probe.outputSamples.length; sampleIndex += 8) {
      const elapsed = sampleFrames[sampleIndex] ?? -1;
      if (elapsed < probe.sampleRateHz / 2) continue;
      const phase = (initialFrame + offset + elapsed) % period;
      const expected = (prepared.samples[phase * prepared.channels] ?? 0) * gain;
      const actual = probe.outputSamples[sampleIndex] ?? 0;
      squaredError += (actual - expected) ** 2;
    }
    const rms = Math.sqrt(squaredError / count);
    if (rms < bestRms) {
      bestOffset = offset;
      bestRms = rms;
      bestGain = gain;
    }
  }
  if (bestOffset < 0 || bestRms > 0.001 || bestGain <= 0) {
    const quantumFrames = probe.workletQuantumFrames ?? 128;
    const phaseWindows: { readonly firstSample: number; readonly frameStart: number; readonly phase: number; readonly gain: number; readonly rms: number; readonly scheduledOffset: number; readonly captureOffset: number }[] = [];
    let anchor: { readonly phase: number; readonly gain: number; readonly elapsed: number; readonly firstSample: number; readonly rms: number } | null = null;
    let lastWindowFrame = Number.NEGATIVE_INFINITY;
    for (let blockIndex = 0; blockIndex + 3 < probe.outputBlocks.length && phaseWindows.length < 3; blockIndex += 1) {
      const block = probe.outputBlocks[blockIndex];
      if (block === undefined || block.firstSample + quantumFrames * 8 > probe.outputSamples.length) continue;
      const frameStart = sampleFrames[block.firstSample] ?? -1;
      if (frameStart < probe.sampleRateHz / 2 || frameStart < lastWindowFrame + period / 2) continue;
      const contiguous = [0, 1, 2, 3].every((offset) => {
        const current = probe.outputBlocks[blockIndex + offset];
        return current !== undefined
          && current.firstSample === block.firstSample + offset * 256
          && sampleFrames[current.firstSample] === frameStart + offset * 256;
      });
      if (!contiguous) continue;
      let peak = 0;
      for (let frame = 0; frame < quantumFrames * 8; frame += 1) {
        peak = Math.max(peak, Math.abs(probe.outputSamples[block.firstSample + frame] ?? 0), Math.abs(probe.outputSamplesRight[block.firstSample + frame] ?? 0));
      }
      if (peak < 0.01) continue;
      let localPhase = -1;
      let localGain = 0;
      let localRms = Number.POSITIVE_INFINITY;
      for (let phase = 0; phase < period; phase += 1) {
        let dot = 0;
        let energy = 0;
        for (let frame = 0; frame < quantumFrames * 8; frame += 8) {
          for (let channel = 0; channel < prepared.channels; channel += 1) {
            const expected = prepared.samples[((phase + frame) % period) * prepared.channels + channel] ?? 0;
            const output = channel === 0 ? probe.outputSamples : probe.outputSamplesRight;
            dot += expected * (output[block.firstSample + frame] ?? 0);
            energy += expected * expected;
          }
        }
        if (energy < 0.01) continue;
        const gain = dot / energy;
        if (gain < 0.05 || gain > 2) continue;
        let squaredError = 0;
        for (let frame = 0; frame < quantumFrames * 8; frame += 8) {
          for (let channel = 0; channel < prepared.channels; channel += 1) {
            const expected = (prepared.samples[((phase + frame) % period) * prepared.channels + channel] ?? 0) * gain;
            const output = channel === 0 ? probe.outputSamples : probe.outputSamplesRight;
            squaredError += ((output[block.firstSample + frame] ?? 0) - expected) ** 2;
          }
        }
        const rms = Math.sqrt(squaredError / (128 * prepared.channels));
        if (rms < localRms) {
          localPhase = phase;
          localGain = gain;
          localRms = rms;
        }
      }
      if (localPhase < 0) continue;
      phaseWindows.push({
        firstSample: block.firstSample,
        frameStart,
        phase: localPhase,
        gain: localGain,
        rms: localRms,
        scheduledOffset: ((localPhase - initialFrame - frameStart + period / 2) % period + period) % period - period / 2,
        captureOffset: ((localPhase - block.firstSample + period / 2) % period + period) % period - period / 2,
      });
      if (anchor === null || localRms < anchor.rms) anchor = { phase: localPhase, gain: localGain, elapsed: frameStart, firstSample: block.firstSample, rms: localRms };
      lastWindowFrame = frameStart;
    }
    const exactAnchor = phaseWindows.find((window) => window.rms <= 0.001);
    if (exactAnchor !== undefined) {
      anchor = {
        phase: exactAnchor.phase,
        gain: exactAnchor.gain,
        elapsed: exactAnchor.frameStart,
        firstSample: exactAnchor.firstSample,
        rms: exactAnchor.rms,
      };
    }
    const badQuanta: { readonly firstSample: number; readonly elapsed: number; readonly rms: number; readonly maxError: number }[] = [];
    let badQuantumCount = 0;
    if (anchor !== null) {
      for (let firstSample = 0; firstSample + quantumFrames <= probe.outputSamples.length; firstSample += quantumFrames) {
        const elapsed = sampleFrames[firstSample] ?? -1;
        if (elapsed < probe.sampleRateHz / 2) continue;
        let squaredError = 0;
        let maxError = 0;
        for (let frame = 0; frame < quantumFrames; frame += 1) {
          const phase = (anchor.phase + elapsed - anchor.elapsed + frame) % period;
          for (let channel = 0; channel < prepared.channels; channel += 1) {
            const output = channel === 0 ? probe.outputSamples : probe.outputSamplesRight;
            const expected = (prepared.samples[phase * prepared.channels + channel] ?? 0) * anchor.gain;
            const error = Math.abs((output[firstSample + frame] ?? 0) - expected);
            squaredError += error * error;
            maxError = Math.max(maxError, error);
          }
        }
        if (maxError > 0.001) {
          badQuantumCount += 1;
          if (badQuanta.length < 8) badQuanta.push({ firstSample, elapsed, rms: Math.sqrt(squaredError / (quantumFrames * prepared.channels)), maxError });
        }
      }
    }
    const badCaptureQuanta: { readonly firstSample: number; readonly rms: number; readonly maxError: number }[] = [];
    let badCaptureQuantumCount = 0;
    if (anchor !== null) {
      for (let firstSample = 0; firstSample + quantumFrames <= probe.outputSamples.length; firstSample += quantumFrames) {
        if (firstSample < anchor.firstSample) continue;
        let squaredError = 0;
        let maxError = 0;
        for (let frame = 0; frame < quantumFrames; frame += 1) {
          const phase = (anchor.phase + firstSample - anchor.firstSample + frame) % period;
          for (let channel = 0; channel < prepared.channels; channel += 1) {
            const output = channel === 0 ? probe.outputSamples : probe.outputSamplesRight;
            const expected = (prepared.samples[phase * prepared.channels + channel] ?? 0) * anchor.gain;
            const error = Math.abs((output[firstSample + frame] ?? 0) - expected);
            squaredError += error * error;
            maxError = Math.max(maxError, error);
          }
        }
        if (maxError > 0.001) {
          badCaptureQuantumCount += 1;
          if (badCaptureQuanta.length < 8) badCaptureQuanta.push({ firstSample, rms: Math.sqrt(squaredError / (quantumFrames * prepared.channels)), maxError });
        }
      }
    }
    console.error("Electron timestamp PCM mismatch", {
      bestOffset,
      bestRms,
      bestGain,
      capturedFrames,
      lastElapsed,
      period,
      hostPlayTimeSeconds: probe.hostPlayTimeSeconds,
      firstOutputBlock: probe.outputBlocks[0],
      outputPeaks: [probe.outputSamples, probe.outputSamplesRight].map((samples) => samples.reduce((peak, sample) => Math.max(peak, Math.abs(sample)), 0)),
      workletQuantumFrames: probe.workletQuantumFrames,
      contextBaseLatencySeconds: probe.contextBaseLatencySeconds,
      contextOutputLatencySeconds: probe.contextOutputLatencySeconds,
      workletCommands: probe.workletCommands,
      captureGaps,
      phaseWindows,
      anchor,
      badCaptureQuantumCount,
      badCaptureQuanta,
      badQuantumCount,
      badQuanta,
    });
    return false;
  }

  let maximumSampleError = 0;
  let maximumRepeatError = 0;
  for (let sampleIndex = 0; sampleIndex < probe.outputSamples.length; sampleIndex += 1) {
    const elapsed = sampleFrames[sampleIndex] ?? -1;
    if (elapsed < probe.sampleRateHz / 2) continue;
    const phase = (initialFrame + bestOffset + elapsed) % period;
    const actual = probe.outputSamples[sampleIndex] ?? 0;
    const expected = (prepared.samples[phase * prepared.channels] ?? 0) * bestGain;
    maximumSampleError = Math.max(maximumSampleError, Math.abs(actual - expected));
    if (seenPhase[phase] === 0) {
      seenPhase[phase] = 1;
      previousByPhase[phase] = actual;
    } else {
      maximumRepeatError = Math.max(maximumRepeatError, Math.abs(actual - (previousByPhase[phase] ?? 0)));
    }
  }
  const matches = maximumSampleError <= 0.001 && maximumRepeatError <= 0.00001;
  if (!matches) console.error("Electron timestamp PCM errors", { maximumSampleError, maximumRepeatError, bestOffset, bestGain });
  if (captureGaps.length > 0) console.error("Electron capture discontinuities invalidate full-loop proof", captureGaps);
  return matches && captureGaps.length === 0;
}

test("make-package Electron player renders named host music through its real worklet loop", async () => {
  test.setTimeout(360_000);
  for (const format of HOST_AUDIO_FORMATS) {
    const fixture = makeHostAudioPackage(format);
    const dataDir = mkdtempSync(join(tmpdir(), "tkr-host-audio-electron-"));
    try {
      const player = await launchPlayer("packages/runner-desktop/app/player.html", dataDir, fixture.packagePath);
      try {
        const window = await player.firstWindow();
        await installHostAudioProbe(window);
        await window.reload();
        const live = await advanceHostAudioSession(window, 95);
        expect(live.tick, format).toBe(95);
        expect(live.board, format).toBe("boards/start.brd");
        const headless = runMatchingHeadlessPackage({
          name: fixture.name,
          packageBytes: fixture.packageBytes,
          viewSize: live.viewSize,
          hostFeatures: live.hostFeatures,
          displayGeometry: live.displayGeometry,
        }, root, 95);
        expect(live.gameId, `${format} package identity`).toBe(headless.gameId);
        expect(live.checkpoints, `${format} same-package headless state-hash checkpoints`).toEqual(headless.checkpoints);
        const asset = `media/${format}`;
        const playCue = headless.audioCues.find((cue) => cue.kind === "media.play" && cue.asset === asset);
        expect(playCue, `${format} headless play cue`).toBeDefined();
        expect(playCue?.loop, format).toBe(true);
        expect(playCue?.positionTicks, format).toBe(0);
        await window.waitForFunction((key) => window.__hostAudioProbe?.prepared.some((entry) => entry.asset === key) === true, asset, { polling: 100, timeout: 30_000 });
        await window.waitForFunction((key) => {
          const session = (window as unknown as { __session?: { audioState(): { readonly open: readonly { readonly asset: string }[] } } }).__session;
          return session?.audioState().open.some((voice) => voice.asset === key) === true;
        }, asset, { polling: 100, timeout: 30_000 });
        const audio = await window.evaluate(() => (window as unknown as { __session: { audioState(): LiveHostAudioResult["audio"] } }).__session.audioState());
        const liveVoice = audio.open.find((voice) => voice.asset === asset);
        expect(liveVoice, `${format} live named voice`).toBeDefined();
        const scheduled = audio.scheduled.find((entry) => entry.voice === liveVoice?.id);
        const expectedPositionTicks = (live.tick - (playCue?.tick ?? live.tick) + (playCue?.positionTicks ?? 0)) % 30;
        expect(scheduled, `${format} exact scheduled trim position and loop length`).toMatchObject({
          track: playCue?.track,
          positionTicks: expectedPositionTicks,
          loop: true,
          lengthTicks: 30,
        });
        const probe = await readHostAudioProbe(window);
        expect(probe.audioCues, `${format} same-package headless audio cue stream`).toEqual(headless.audioCues);
        const prepared = probe.prepared.find((entry) => entry.asset === asset);
        expect(prepared, `${format} named voice has prepared PCM`).toBeDefined();
        if (prepared === undefined) throw new Error(`${asset} was not prepared`);
        expect(prepared.lengthTicks, format).toBe(30);
        expect(prepared.outputRateHz, format).toBe(probe.sampleRateHz);
        const expected = await decodeExpectedHostPcm(window, fixture.assetBytes);
        expect(probe.sampleRateHz, format).toBe(expected.rate);
        expect(prepared.channels, format).toBe(expected.channels);
        expect(prepared.samples.length, format).toBe(expected.samples.length);
        let trimAndTickError = 0;
        for (let index = 0; index < expected.samples.length; index += 1) {
          trimAndTickError = Math.max(trimAndTickError, Math.abs((prepared.samples[index] ?? 0) - (expected.samples[index] ?? 0)));
        }
        expect(trimAndTickError, `${format} post-trim PCM matches independently decoded tick-length reference`).toBe(0);
        await window.waitForFunction(() => {
          const probe = window.__hostAudioProbe as (typeof window.__hostAudioProbe & { workletCaptureRequestId?: number }) | undefined;
          return (probe?.workletCaptureRequestId ?? 0) > 0;
        }, undefined, { polling: 100, timeout: 15_000 });
        await window.waitForTimeout(1800);
        const outputProbe = await readHostAudioProbe(window);
        expect(outputProbe.workletAssetPath, `${format} exact packaged worklet identity`).toBe("/apps/desktop/audio-worklet.js");
        expect(outputProbe.workletCaptureOverflow, `${format} bounded worklet capture did not overflow`).toBe(false);
        expect(outputProbe.outputSamples.length, `${format} three complete output loops`).toBeGreaterThanOrEqual(prepared.samples.length / prepared.channels * 3);
        const matches = electronOutputMatchesNamedVoice(outputProbe, asset);
        if (!matches) {
          console.error("Electron audio voices", JSON.stringify({
            open: audio.open,
            scheduled: audio.scheduled,
            plays: outputProbe.plays,
            audioCues: outputProbe.audioCues,
            sampleRateHz: outputProbe.sampleRateHz,
            hostPlayTimeSeconds: outputProbe.hostPlayTimeSeconds,
            outputCount: outputProbe.outputSamples.length,
            outputBlocks: outputProbe.outputBlocks.length,
            outputHead: outputProbe.outputSamples.slice(0, 12),
            prepared: outputProbe.prepared.map(({ asset: key, voice, lengthTicks, channels, samples }) => ({ asset: key, voice, lengthTicks, channels, sampleCount: samples.length })),
          }));
        }
        if (format === HOST_AUDIO_FORMATS[0]) {
          const silence = { ...outputProbe, outputSamples: new Array<number>(outputProbe.outputSamples.length).fill(0) };
          expect(electronOutputMatchesNamedVoice(silence, asset), "silence cannot satisfy the named-voice output proof").toBe(false);
          const shiftedSamples = new Array<number>(prepared.samples.length).fill(0);
          const shift = Math.floor(probe.sampleRateHz * 6 / 60) * prepared.channels;
          for (let index = 0; index < shiftedSamples.length - shift; index += 1) shiftedSamples[index] = prepared.samples[index + shift] ?? 0;
          const wronglyTrimmed = {
            ...outputProbe,
            prepared: outputProbe.prepared.map((entry) => entry.asset === asset ? { ...entry, samples: shiftedSamples } : entry),
          };
          expect(electronOutputMatchesNamedVoice(wronglyTrimmed, asset), "six ticks of incorrect leading trim cannot satisfy the output proof").toBe(false);
        }
        expect(matches, `${format} prepared PCM reaches the worklet and loops at the exact named-voice period`).toBe(true);
      } finally {
        await player.close();
      }
    } finally {
      rmSync(dataDir, { recursive: true, force: true });
      fixture.cleanup();
    }
  }
});

test("a clean setup recipient installs, plays, and removes through the player UI without deleting saves", async () => {
  test.setTimeout(240_000);
  const sourceRoot = join(root, "docs/spec/examples/game");
  const files: { path: string; bytes: Uint8Array }[] = [];
  const collect = (directory: string): void => {
    for (const entry of readdirSync(directory, { withFileTypes: true })) {
      const absolute = join(directory, entry.name);
      const sourcePath = absolute.slice(sourceRoot.length + 1).split(sep).join("/");
      const path = sourcePath.startsWith("Game/Example/") ? sourcePath.slice("Game/Example/".length) : sourcePath;
      if (entry.isDirectory()) {
        if (path !== "Saved" && !path.startsWith("Saved/") && path !== ".tkr-history" && !path.startsWith(".tkr-history/")) collect(absolute);
      } else if (entry.isFile()) files.push({ path, bytes: new Uint8Array(readFileSync(absolute)) });
    }
  };
  collect(sourceRoot);
  files.sort((left, right) => left.path < right.path ? -1 : left.path > right.path ? 1 : 0);
  const game = writeDistributionPackage({
    files,
    manifest: { schema: 1, main: "Main/example.gam", index: files.map(({ path }) => path) },
  });
  expect(game.ok).toBe(true);
  if (!game.ok) throw new Error(game.error.message);
  const mainBytes = files.find((file) => file.path === "Main/example.gam")?.bytes;
  if (mainBytes === undefined) throw new Error("the recipient fixture has no example main program");
  const gameId = deriveGameId(mainBytes, derivePackageIdentity(files));
  const descriptor = new TextEncoder().encode(JSON.stringify({
    schema: 1,
    file: "Recipient-Proof.tpk",
    sha256: createHash("sha256").update(game.value).digest("hex"),
    size: game.value.length,
    gameId,
    title: "Recipient Proof",
    version: "1.0",
  }));
  // The ZIP is built by the editor's own setup builder, from the reviewed package and descriptor.
  const setup = prepareGameSetup({
    package: { fileName: "Recipient-Proof.tpk", bytes: game.value },
    descriptor: { fileName: "Recipient-Proof.tpk.json", bytes: descriptor },
    includedFiles: files.map(({ path }) => path),
    excludedFiles: [],
  });
  expect(setup.ok).toBe(true);
  if (!setup.ok) throw new Error(setup.message);

  const dataDir = mkdtempSync(join(tmpdir(), "tkr-setup-recipient-"));
  const setupPath = join(dataDir, setup.value.artifact.fileName);
  writeFileSync(setupPath, setup.value.artifact.bytes);
  const savePath = join(dataDir, "saves", gameId, "slot.sav");
  const saveBytes = Buffer.from([9, 8, 7]);
  mkdirSync(dirname(savePath), { recursive: true });
  writeFileSync(savePath, saveBytes);
  const installedPackage = join(dataDir, "games", `${gameId}.tpk`);
  let player: Awaited<ReturnType<typeof launchPlayer>> | undefined;
  try {
    player = await launchPlayer("packages/runner-desktop/app/player.html", dataDir, null);
    let window = await player.firstWindow();
    await expect(window.locator("#live-status")).toContainText("No game was chosen", { timeout: 60_000 });
    const installButton = window.getByRole("button", { name: "Install setup ZIP…" });
    await expect(installButton).toBeVisible();

    // Cancelling the native picker installs nothing and leaves the library untouched.
    await chooseSetupFile(player, { canceled: true, filePaths: [] });
    await installButton.click();
    await expect(window.locator("#live-status")).toContainText("Installation cancelled; nothing changed.");
    expect(existsSync(join(dataDir, "library.json"))).toBe(false);
    expect(existsSync(join(dataDir, "games"))).toBe(false);

    // The Install button runs the real IPC: validate, register, and copy the verified package.
    await chooseSetupFile(player, { canceled: false, filePaths: [setupPath] });
    await installButton.click();
    await expect(window.locator("#live-status")).toContainText("Saves are preserved.", { timeout: 60_000 });
    expect(readFileSync(installedPackage)).toEqual(Buffer.from(game.value));
    expect(readFileSync(savePath)).toEqual(saveBytes);

    // Play runs the installed game in a live session, not just a metadata lookup.
    await window.getByRole("button", { name: "Play Recipient Proof (1.0)" }).click();
    await window.waitForFunction(() => window.__live !== undefined, undefined, { timeout: 120_000 });
    // The example's startup program waits for a key before the first board loads; a ticking startup state is not play.
    await expect.poll(async () => {
      const live = await window.evaluate(() => window.__live ?? null);
      if (live?.error !== undefined) throw new Error(live.error);
      if (live?.board !== "boards/village.brd") await window.keyboard.press("Enter");
      return live?.board ?? null;
    }, { timeout: 30_000, intervals: [100, 250, 500, 1_000] }).toBe("boards/village.brd");
    const reading = await window.waitForFunction(() => {
      const live = window.__live;
      const stateHash = live?.stateHash ?? "";
      return live !== undefined && live.error === undefined && live.board === "boards/village.brd"
        && live.tick > 30 && stateHash !== "" ? { ...live, stateHash } : false;
    }, undefined, { timeout: 120_000 });
    const live = await reading.jsonValue();
    if (live === undefined) throw new Error("the player published no live state");
    expect(live.error ?? null).toBeNull();
    expect(live.stateHash).not.toBe("");
    expect(live.tick).toBeGreaterThan(30);

    await player.close();
    player = await launchPlayer("packages/runner-desktop/app/player.html", dataDir, null);
    window = await player.firstWindow();
    window.on("dialog", (dialog) => dialog.accept());
    const remove = window.getByRole("button", { name: "Remove Recipient Proof" });
    await expect(remove).toBeVisible({ timeout: 60_000 });
    await remove.click();
    await expect(window.locator("#live-status")).toContainText("Saved games were kept.", { timeout: 60_000 });
    expect(existsSync(installedPackage)).toBe(false);
    expect(JSON.parse(readFileSync(join(dataDir, "library.json"), "utf8")).entries).toEqual([]);
    expect(readFileSync(savePath)).toEqual(saveBytes);
  } finally {
    await player?.close();
    rmSync(dataDir, { recursive: true, force: true });
  }
});
