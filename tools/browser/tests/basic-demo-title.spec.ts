import { expect, test, type Locator, type Page } from "@playwright/test";
import { writeFileSync } from "node:fs";
import { decodeTexture } from "@tk-reawakened/core";
import type { LiveSession } from "../../../packages/runner-web/src/live-session.ts";
import { bootPublishedPackage } from "@tk-reawakened/editor-vscode-test/package-playback";
import { createDraftTitleProject, exportDraftTitleProject } from "../../content/basic-demo-title/draft-project.ts";

const ART = { x: 64, y: 0, width: 511, height: 346 };
const PANEL = { x: 64, y: 348, width: 511, height: 60 };

type ProofWindow = Window & { __session?: LiveSession; titleAudioProbe?: AnalyserNode };

function pixels(bytes: Uint8Array) {
  const decoded = decodeTexture(bytes, "title.png");
  if (!decoded.ok) throw new Error(decoded.error.message);
  return decoded.value.rgba;
}

/** Wait for the requested frame to reach the compositor, not just the media playhead. */
async function seekFrame(video: Locator, seconds: number): Promise<void> {
  await video.evaluate(async (element, time) => {
    const video = element as HTMLVideoElement;
    video.pause();
    const { promise: sought, resolve } = Promise.withResolvers<void>();
    video.addEventListener("seeked", () => resolve(), { once: true });
    const { promise: presented, resolve: frameReady } = Promise.withResolvers<void>();
    const frameAtTime = (_now: number, frame: VideoFrameCallbackMetadata): void => {
      if (Math.abs(frame.mediaTime - time) < 0.04) frameReady();
      else video.requestVideoFrameCallback(frameAtTime);
    };
    video.requestVideoFrameCallback(frameAtTime);
    video.currentTime = time;
    await Promise.all([sought, presented]);
  }, seconds);
}

/** Native reference for the specified source crop, at the same device scale and without game drawing. */
async function sourceFrame(page: Page, src: string): Promise<Buffer> {
  const reference = await page.context().newPage();
  try {
    await reference.goto(new URL("/health", page.url()).href);
    await reference.setContent(`<div id="crop" style="position:fixed;inset:0 auto auto 0;
      width:511px;height:346px;overflow:hidden;background:black"></div>`);
    await reference.evaluate((source) => {
      const video = document.createElement("video");
      video.muted = true;
      video.width = 1254;
      video.height = 1254;
      const scale = 511 / 1228;
      const y = (346 - 832 * scale) / 2 - 83 * scale;
      video.style.cssText = `position:absolute;left:0;top:0;transform-origin:0 0;
        transform:translate(${-13 * scale}px,${y}px) scale(${scale})`;
      video.src = source;
      document.querySelector("#crop")!.append(video);
    }, src);
    const video = reference.locator("video");
    await expect.poll(() => video.evaluate((el: HTMLVideoElement) => el.readyState)).toBeGreaterThan(0);
    await seekFrame(video, 46);
    return await reference.screenshot({ clip: { ...ART, x: 0 } });
  } finally {
    await reference.close();
    await page.bringToFront();
  }
}

async function audioPlaying() {
  const recording = (window as ProofWindow).titleAudioProbe;
  if (recording === undefined) return false;
  const waveform = new Float32Array(recording.fftSize);
  recording.getFloatTimeDomainData(waveform);
  return waveform.some((sample) => Math.abs(sample) > 0.001);
}

test.use({ viewport: { width: 640, height: 480 }, deviceScaleFactor: 1, reducedMotion: "no-preference" });

test("the exact owner clip and mix play beneath the usable draft Demo title", async ({ page }, info) => {
  // Browser integration proof: test the wizard's ordinary export in the shipping player, not a standalone video tag.
  const exported = await exportDraftTitleProject(await createDraftTitleProject());
  await page.addInitScript(() => {
    const attach = AudioContext.prototype.createMediaElementSource;
    AudioContext.prototype.createMediaElementSource = function (this: AudioContext, media: HTMLMediaElement) {
      const source = attach.call(this, media);
      const analyser = this.createAnalyser();
      source.connect(analyser);
      (window as ProofWindow).titleAudioProbe = analyser;
      return source;
    };
  });
  await bootPublishedPackage(page, expect, {
    archiveName: exported.package.fileName, archive: exported.package.bytes, descriptor: exported.descriptor.bytes,
  });
  const video = page.locator("#stage video");
  await expect(video).toHaveCount(1);
  await page.waitForFunction(() => (window as ProofWindow).__session?.engine.accessibilityTree()
    .some((surface) => surface.children.some((item) => item.label === "New Game" && item.focused)));
  expect(await video.evaluate((el: HTMLVideoElement) => [el.paused, el.currentTime])).toEqual([true, 0]);
  expect(await page.evaluate(audioPlaying)).toBe(false);
  const panel = await page.screenshot({ clip: PANEL });

  await page.locator("#screen").focus();
  await page.keyboard.press("ArrowRight");
  await page.waitForFunction(() => (window as ProofWindow).__session?.engine.accessibilityTree()
    .some((surface) => surface.children.some((item) => item.label === "Quit" && item.focused)));
  await expect.poll(() => video.evaluate((el: HTMLVideoElement) => {
    const diagnostics = (window as ProofWindow).__session?.diagnostics();
    if (diagnostics?.length) throw new Error(JSON.stringify(diagnostics));
    if (el.error !== null) throw new Error(`native video ${el.error.code}: ${el.error.message}`);
    return JSON.stringify({
      playing: !el.paused && el.currentTime > 0, paused: el.paused, state: el.readyState, network: el.networkState,
      src: el.getAttribute("src"), poster: document.querySelector("#stage img")?.getAttribute("src"),
      activation: navigator.userActivation.hasBeenActive, width: el.videoWidth,
      load: (window as ProofWindow).__session?.loadState(),
    });
  }), { timeout: 16_000 }).toContain('"playing":true');
  await expect.poll(() => page.evaluate(audioPlaying)).toBe(true);
  expect(await video.evaluate((el: HTMLVideoElement) => [el.videoWidth, el.videoHeight, el.loop, el.controls])).toEqual([1254, 1254, true, false]);
  expect(await video.evaluate((el: HTMLVideoElement) => el.duration)).toBeCloseTo(123.17, 1);
  expect(await page.evaluate(() => (window as ProofWindow).__session?.audioState().scheduled)).toEqual([]);

  await expect(video).toBeVisible();
  await seekFrame(video, 46);
  const composedPng = await page.screenshot({ clip: ART });
  const fullTitle = await page.screenshot({ path: info.outputPath("live-title-screen-46s.png") });
  await info.attach("live-title-screen-46s", { body: fullTitle, contentType: "image/png" });
  const sourcePng = await sourceFrame(page, await video.evaluate((el: HTMLVideoElement) => el.currentSrc));
  const expected = pixels(sourcePng);
  const actual = pixels(composedPng);
  const ap = info.outputPath("composed-frame-46s.png");
  const ep = info.outputPath("approved-frame-46s.png");
  writeFileSync(ap, composedPng);
  writeFileSync(ep, sourcePng);
  await info.attach("composed-frame-46s", { path: ap, contentType: "image/png" });
  await info.attach("approved-frame-46s", { path: ep, contentType: "image/png" });
  let difference = 0;
  for (let i = 0; i < actual.length; i += 4) {
    for (let channel = 0; channel < 3; channel += 1) difference += Math.abs(actual[i + channel]! - expected[i + channel]!);
  }
  // The source and game are sampled by the same native compositor; both use the specified spatial crop.
  expect(difference / (ART.width * ART.height * 3)).toBeLessThan(1);
  expect(await page.screenshot({ clip: PANEL })).toEqual(panel);
  expect(await page.evaluate(() => document.elementFromPoint(320, 150)?.id)).toBe("screen");

  await page.emulateMedia({ reducedMotion: "reduce" });
  await expect(video).not.toBeVisible();
  await expect(page.locator("#stage img")).toBeVisible();
  await page.mouse.click(120, 445);
  await expect.poll(() => page.evaluate(() => (window as ProofWindow).__session?.boardKey())).toBe("boards/home.brd");
  await expect(video).toHaveCount(0);
  expect(await page.evaluate(() => (window as ProofWindow).__session?.diagnostics())).toEqual([]);
});
