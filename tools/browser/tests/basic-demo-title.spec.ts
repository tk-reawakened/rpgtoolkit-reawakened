import { expect, test, type Locator, type Page } from "@playwright/test";
import { writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { decodeTexture } from "@tk-reawakened/core";
import type { LiveSession } from "../../../packages/runner-web/src/live-session.ts";
import { bootPublishedPackage } from "@tk-reawakened/editor-vscode-test/package-playback";
import { createDraftTitleProject, exportDraftTitleProject } from "../../content/basic-demo-title/draft-project.ts";

const VIEWPORT = { width: 640, height: 480 };
const BUTTONS = [16, 169, 322, 475].map((x) => ({ x, y: 431, width: 148, height: 19 }));
const DISABLED_BUTTONS = BUTTONS.slice(1, 3);
const OWNER_CLIP = fileURLToPath(new URL("../../../docs/design/basic-demo-title/BASIC-DEMO-Classic.mp4", import.meta.url));

type ProofWindow = Window & { __session?: LiveSession; titleAudioProbe?: AnalyserNode; setTitlePadX?: (value: number) => void };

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
async function sourceFrame(page: Page): Promise<Buffer> {
  const reference = await page.context().newPage();
  try {
    const src = new URL("/approved-title-original.mp4", page.url()).href;
    await reference.route(src, (route) => route.fulfill({ path: OWNER_CLIP, contentType: "video/mp4" }));
    await reference.goto(new URL("/health", page.url()).href);
    await reference.setContent(`<style>body{background:black}</style>
      <div id="crop" style="position:fixed;inset:23px auto auto 0;
      width:640px;height:434px;overflow:hidden;background:black"></div>`);
    await reference.evaluate(async (source) => {
      const original = await fetch(source);
      if (!original.ok) throw new Error(`could not read the approved clip (${original.status})`);
      const video = document.createElement("video");
      video.muted = true;
      video.width = 1254;
      video.height = 1254;
      const scale = 640 / 1228;
      const y = (434 - 832 * scale) / 2 - 83 * scale;
      video.style.cssText = `position:absolute;left:0;top:0;transform-origin:0 0;
        transform:translate(${-13 * scale}px,${y}px) scale(${scale})`;
      video.src = URL.createObjectURL(await original.blob());
      document.querySelector("#crop")!.append(video);
    }, src);
    const video = reference.locator("video");
    await expect.poll(() => video.evaluate((el: HTMLVideoElement) => el.readyState)).toBeGreaterThan(0);
    await seekFrame(video, 46);
    return await reference.screenshot();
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

test.use({ viewport: VIEWPORT, deviceScaleFactor: 1, reducedMotion: "no-preference" });

test("the exact owner clip and mix play beneath the usable draft Demo title", async ({ page }, info) => {
  // Browser integration proof: test the wizard's ordinary export in the shipping player, not a standalone video tag.
  const exported = await exportDraftTitleProject(await createDraftTitleProject());
  await page.addInitScript(() => {
    const axes = [0, 0];
    const buttons = Array.from({ length: 17 }, () => ({ pressed: false, touched: false, value: 0 }));
    const pad = { id: "title proof", index: 0, connected: true, mapping: "standard", axes, buttons, timestamp: 0 };
    Object.defineProperty(navigator, "getGamepads", { configurable: true, value: () => [pad] });
    (window as ProofWindow).setTitlePadX = (value) => { axes[0] = value; pad.timestamp += 1; };
    // Model a browser requiring a fresh click after delayed media readiness. Only the policy response is injected.
    let permissionGranted = false;
    const play = HTMLMediaElement.prototype.play;
    HTMLMediaElement.prototype.play = function (this: HTMLMediaElement) {
      if (!permissionGranted && this instanceof HTMLVideoElement && this.closest("#stage") !== null) {
        const event = window.event;
        const control = event?.target;
        if (event?.type !== "click" || !event.isTrusted || !(control instanceof HTMLButtonElement) || control.textContent !== "Play background video") {
          return Promise.reject(new DOMException("A fresh gesture is required", "NotAllowedError"));
        }
        permissionGranted = true;
      }
      return play.call(this);
    };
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
  await page.bringToFront();
  const video = page.locator("#stage video");
  await expect(video).toHaveCount(1);
  await page.waitForFunction(() => (window as ProofWindow).__session?.engine.accessibilityTree()
    .some((surface) => surface.children.some((item) => item.label === "New Game" && item.focused)));
  expect(await video.evaluate((el: HTMLVideoElement) => [el.paused, el.currentTime])).toEqual([true, 0]);
  expect(await page.evaluate(audioPlaying)).toBe(false);
  const disabledButtons = await Promise.all(DISABLED_BUTTONS.map((clip) => page.screenshot({ clip })));
  expect(await video.getAttribute("src")).toBeNull();

  await page.locator("#screen").focus();
  await page.keyboard.press("ArrowRight");
  await page.waitForFunction(() => (window as ProofWindow).__session?.engine.accessibilityTree()
    .some((surface) => surface.children.some((item) => item.label === "Quit" && item.focused)));
  const play = page.getByRole("button", { name: "Play background video" });
  await expect(play).toBeVisible({ timeout: 25_000 });
  expect(await video.evaluate((el: HTMLVideoElement) => [el.paused, el.currentTime])).toEqual([true, 0]);
  await expect(page.locator("#stage img")).toBeVisible();
  expect(await page.evaluate(audioPlaying)).toBe(false);
  await play.press("Enter");
  await expect(play).toHaveCount(0);
  await expect(page.locator("#screen")).toBeFocused();
  await expect.poll(() => video.evaluate((el: HTMLVideoElement) => !el.paused && el.currentTime > 0)).toBe(true);
  await expect.poll(() => page.evaluate(audioPlaying)).toBe(true);
  expect(await video.evaluate((el: HTMLVideoElement) => [el.videoWidth, el.videoHeight, el.loop, el.controls])).toEqual([1254, 1254, true, false]);
  expect(await video.evaluate((el: HTMLVideoElement) => el.duration)).toBeCloseTo(123.17, 1);
  expect(await page.evaluate(() => (window as ProofWindow).__session?.audioState().scheduled)).toEqual([]);

  await page.evaluate(() => (window as ProofWindow).setTitlePadX?.(-1));
  await page.waitForFunction(() => (window as ProofWindow).__session?.engine.accessibilityTree()
    .some((surface) => surface.children.some((item) => item.label === "New Game" && item.focused)));
  await page.evaluate(() => (window as ProofWindow).setTitlePadX?.(0));

  // Chromium automation keeps every page focused. Exercise the player's DOM focus boundary and observe native media.
  await page.evaluate(() => window.dispatchEvent(new FocusEvent("blur")));
  await expect.poll(() => video.evaluate((el: HTMLVideoElement) => el.paused)).toBe(true);
  const heldAt = await video.evaluate((el: HTMLVideoElement) => el.currentTime);
  expect(heldAt).toBeGreaterThan(0);
  await expect.poll(() => page.evaluate(audioPlaying)).toBe(false);
  expect(await video.evaluate((el: HTMLVideoElement) => el.currentTime)).toBe(heldAt);
  await page.evaluate(() => window.dispatchEvent(new FocusEvent("focus")));
  await expect.poll(() => video.evaluate((el: HTMLVideoElement) => !el.paused)).toBe(true);
  await expect.poll(() => video.evaluate((el: HTMLVideoElement) => el.currentTime)).toBeGreaterThan(heldAt);

  await expect(video).toBeVisible();
  await seekFrame(video, 46);
  const framePath = info.outputPath("live-title-screen-46s.png");
  const composedPng = await page.screenshot({ path: framePath });
  await info.attach("live-title-screen-46s", { path: framePath, contentType: "image/png" });
  const sourcePng = await sourceFrame(page);
  const expected = pixels(sourcePng);
  const actual = pixels(composedPng);
  const ep = info.outputPath("approved-frame-46s.png");
  writeFileSync(ep, sourcePng);
  await info.attach("approved-frame-46s", { path: ep, contentType: "image/png" });
  // Compare every uncovered pixel, including the complete rim, the text and the gaps between buttons.
  let start = 0;
  for (let y = 431; y < 450; y += 1) {
    for (const button of BUTTONS) {
      const end = (y * VIEWPORT.width + button.x) * 4;
      expect(Buffer.compare(actual.subarray(start, end), expected.subarray(start, end)), `uncovered pixels before (${button.x},${y})`).toBe(0);
      start = end + button.width * 4;
    }
  }
  expect(Buffer.compare(actual.subarray(start), expected.subarray(start)), "lower rim and letterbox").toBe(0);
  expect(await Promise.all(DISABLED_BUTTONS.map((clip) => page.screenshot({ clip })))).toEqual(disabledButtons);
  expect(await page.evaluate(() => document.elementFromPoint(320, 150)?.id)).toBe("screen");

  await page.emulateMedia({ reducedMotion: "reduce" });
  await expect(video).not.toBeVisible();
  await expect(page.locator("#stage img")).toBeVisible();
  await page.mouse.click(90, 440);
  await expect.poll(() => page.evaluate(() => (window as ProofWindow).__session?.boardKey())).toBe("boards/home.brd");
  await expect(video).toHaveCount(0);
  expect(await page.evaluate(() => (window as ProofWindow).__session?.diagnostics())).toEqual([]);
});
