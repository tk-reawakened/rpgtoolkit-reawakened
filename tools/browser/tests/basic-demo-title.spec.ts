import { expect, test, type Locator, type Page } from "@playwright/test";
import { writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { decodeTexture } from "@tk-reawakened/core";
import type { BlobHost } from "@tk-reawakened/runner-web/blob-host";
import type { LiveSession } from "@tk-reawakened/runner-web/live-session";
import { bootPublishedPackage } from "@tk-reawakened/editor-vscode-test/package-playback";
import { createTitleProject, exportTitleProject } from "@tk-reawakened/editor-vscode-test/title-project";

const VIEWPORT = { width: 640, height: 480 };
const BUTTONS = [16, 169, 322, 475].map((x) => ({ x, y: 431, width: x === 322 ? 77 : 148, height: 19 }));
const CONTINUE_BUTTON = BUTTONS[1]!;
/** The movie the pack ships, already trimmed to the rainbow. */
const SHIPPED_CLIP = { path: fileURLToPath(new URL("../../../content/basic-demo/title/files/Media/movies/basic-demo-classic.mp4", import.meta.url)), width: 1228, height: 832, x: 0, y: 0 };
/** The owner's supplied movie, and where its rainbow square starts. */
const OWNER_CLIP = { path: fileURLToPath(new URL("../../../docs/design/basic-demo-title/BASIC-DEMO-Classic.mp4", import.meta.url)), width: 1254, height: 1254, x: 13, y: 83 };
const STARTUP_BUDGET_MS = 25_000;

type ProofWindow = Window & {
  __session?: LiveSession;
  __blobHost?: BlobHost;
  __live?: { readonly tick: number; readonly drawHash: string; readonly error?: string };
  __report?: { readonly error?: string };
  titleStartup?: { blocking: string | null; release: () => void };
  titleAudioProbe?: AnalyserNode;
  titleAudioGain?: GainNode;
  setTitlePadX?: (value: number) => void;
  titlePlayback?: { held: boolean; attempts: number; release: () => void; denyNextStart: () => void };
  titlePointers?: number;
  titleCancels?: number;
  titleReadyAttempts?: number;
  touchGameInputs?: number;
  touchQuitRequests?: number;
  retryCrossing?: { capturedBy: string; hit: string | null; held: boolean };
};

function observeTitleStartup(page: Page) {
  return page.evaluate(() => {
    const { __session: session, __live: live, __report: report } = window as ProofWindow;
    return {
      error: live?.error ?? report?.error ?? null,
      tick: session?.tick() ?? live?.tick ?? null,
      blocking: session?.loadState().blocking?.key ?? null,
      diagnostics: session?.diagnostics() ?? [],
      drawn: !!live?.drawHash,
      backdrop: session?.engine.videoBackdrop()?.asset ?? null,
      focused: session?.engine.accessibilityTree()
        .some(({ children }) => children.some((item) => item.label === "New Game" && item.focused)) ?? false,
    };
  });
}

/** A loaded player page may still be streaming the script that publishes the title. */
async function waitForTitle(
  page: Page, timeout = STARTUP_BUDGET_MS, observe = observeTitleStartup,
): Promise<Locator> {
  await page.bringToFront();
  const message = "the exported project declares its backdrop and draws the initial menu";
  let last: Awaited<ReturnType<typeof observe>> | undefined;
  let observationFailed = false;
  try {
    await expect.poll(async () => {
      try {
        last = await observe(page);
      } catch (error) {
        observationFailed = true;
        throw error;
      }
      if (last.error !== null) throw new Error(`the packaged title player failed before the title was drawn: ${last.error}`);
      return last;
    }, { message, timeout }).toMatchObject({
      drawn: true,
      backdrop: "media/movies/basic-demo-classic.mp4",
      focused: true,
    });
  } catch (cause) {
    if (observationFailed || last === undefined || last.error !== null) throw cause;
    // A partial-object matcher omits fields that describe the stall but are not readiness requirements.
    throw new Error(`${message}\nLast startup snapshot: ${JSON.stringify(last)}`, { cause });
  }
  const video = page.locator("#stage video");
  // After the declaration and frame, a missing native element is a presentation failure, not boot readiness.
  await expect(video).toHaveCount(1);
  return video;
}

async function waitForFocus(page: Page, label: string): Promise<void> {
  await page.waitForFunction((name) => (window as ProofWindow).__session?.engine.accessibilityTree()
    .some((surface) => surface.children.some((item) => item.label === name && item.focused)), label);
}

function pixels(bytes: Uint8Array) {
  const decoded = decodeTexture(bytes, "title.png");
  if (!decoded.ok) throw new Error(decoded.error.message);
  return decoded.value.rgba;
}

function pixelAt(image: Uint8Array, x: number, y: number): number[] {
  const start = (y * VIEWPORT.width + x) * 4;
  return [...image.subarray(start, start + 3)];
}

type Sample = readonly [x: number, y: number, rgb: readonly number[]];

/**
 * Capture until the sampled pixels are the expected ones: a change is drawn on a later frame than the engine applies it.
 * A screen that stays wrong still fails, showing what it drew, and leaves its last capture at `path`.
 */
async function expectPixels(page: Page, path: string, samples: readonly Sample[]): Promise<void> {
  await expect.poll(async () => {
    const image = pixels(await page.screenshot({ path }));
    return samples.map(([x, y]) => ({ x, y, rgb: pixelAt(image, x, y) }));
    // One capture can outlast the default five seconds on a loaded host.
  }, { timeout: 25_000 }).toEqual(samples.map(([x, y, rgb]) => ({ x, y, rgb })));
}

/** Each overlay occupies the same row; the intervening and surrounding source pixels must be unchanged. */
function expectUncoveredPixels(actual: Uint8Array, expected: Uint8Array, width: number, slots: readonly (typeof BUTTONS)[number][]): void {
  const { y, height } = slots[0]!;
  let start = 0;
  for (let row = Math.floor(y); row < Math.ceil(y + height); row += 1) {
    for (const slot of slots) {
      const end = (row * width + Math.floor(slot.x)) * 4;
      expect(Buffer.compare(actual.subarray(start, end), expected.subarray(start, end)), `uncovered pixels before (${slot.x},${row})`).toBe(0);
      start = (row * width + Math.ceil(slot.x + slot.width)) * 4;
    }
  }
  expect(Buffer.compare(actual.subarray(start), expected.subarray(start)), "uncovered lower edge").toBe(0);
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

/** Native reference for a clip's rainbow square, at the same device scale and without game drawing. */
async function sourceFrame(page: Page, clip: typeof OWNER_CLIP): Promise<Buffer> {
  const reference = await page.context().newPage();
  try {
    const src = new URL("/approved-title-reference.mp4", page.url()).href;
    await reference.route(src, (route) => route.fulfill({ path: clip.path, contentType: "video/mp4" }));
    await reference.goto(new URL("/health", page.url()).href);
    await reference.setContent(`<style>body{background:black}</style>
      <div id="crop" style="position:fixed;inset:23px auto auto 0;
      width:640px;height:434px;overflow:hidden;background:black"></div>`);
    await reference.evaluate(async ({ source, width, height, left, top }) => {
      const original = await fetch(source);
      if (!original.ok) throw new Error(`could not read the approved clip (${original.status})`);
      const video = document.createElement("video");
      video.muted = true;
      video.width = width;
      video.height = height;
      const scale = 640 / 1228;
      const y = (434 - 832 * scale) / 2 - top * scale;
      video.style.cssText = `position:absolute;left:0;top:0;transform-origin:0 0;
        transform:translate(${-left * scale}px,${y}px) scale(${scale})`;
      video.src = URL.createObjectURL(await original.blob());
      document.querySelector("#crop")!.append(video);
    }, { source: src, width: clip.width, height: clip.height, left: clip.x, top: clip.y });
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

test("the approved clip and mix play beneath the usable draft Demo title", async ({ page }, info) => {
  // Over the default minute, so a wrong pixel or trim can spend its own poll and report what it drew.
  test.setTimeout(100_000);
  // Browser integration proof: test the wizard's ordinary export in the shipping player, not a standalone video tag.
  const exported = await exportTitleProject(await createTitleProject());
  await page.setViewportSize({ width: 320, height: 240 });
  await page.addInitScript((archiveName) => {
    const axes = [0, 0];
    const buttons = Array.from({ length: 17 }, () => ({ pressed: false, touched: false, value: 0 }));
    const pad = { id: "title proof", index: 0, connected: true, mapping: "standard", axes, buttons, timestamp: 0 };
    Object.defineProperty(navigator, "getGamepads", { configurable: true, value: () => [pad] });
    (window as ProofWindow).setTitlePadX = (value) => { axes[0] = value; pad.timestamp += 1; };
    // Model a browser requiring a fresh click after delayed media readiness. Only the policy response is injected.
    let permissionGranted = false;
    const gate = Promise.withResolvers<void>();
    const proof = { held: false, attempts: 0, release: gate.resolve, denyNextStart: () => { permissionGranted = false; } };
    (window as ProofWindow).titlePlayback = proof;
    const fetchPackage = window.fetch;
    window.fetch = async (input, init) => {
      if (typeof input === "string" && input === `/${archiveName}` && document.querySelector("#stage video") !== null) {
        const range = /^bytes=(\d+)-(\d+)$/.exec(new Headers(init?.headers).get("range") ?? "");
        // In streaming mode the native backdrop reads the whole movie as one entry after mounting.
        if (range !== null && Number(range[2]) - Number(range[1]) > 8 * 1024 * 1024) {
          proof.held = true;
          await gate.promise;
        }
      }
      return fetchPackage.call(window, input, init);
    };
    const play = HTMLMediaElement.prototype.play;
    HTMLMediaElement.prototype.play = function (this: HTMLMediaElement) {
      const backdrop = this instanceof HTMLVideoElement && this.closest("#stage") !== null;
      if (backdrop) proof.attempts += 1;
      if (!permissionGranted && backdrop) {
        const event = window.event;
        const control = event?.target;
        if (event?.type !== "click" || !event.isTrusted || !(control instanceof HTMLButtonElement) || control.getAttribute("aria-label") !== "Play video") {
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
      const connect = source.connect.bind(source);
      source.connect = ((node: AudioNode, output?: number, input?: number) => {
        if (node instanceof GainNode) (window as ProofWindow).titleAudioGain = node;
        return connect(node, output, input);
      }) as typeof source.connect;
      connect(analyser);
      (window as ProofWindow).titleAudioProbe = analyser;
      return source;
    };
  }, exported.package.fileName);
  await bootPublishedPackage(page, expect, {
    archiveName: exported.package.fileName, archive: exported.package.bytes, descriptor: exported.descriptor.bytes,
  }, "/packages/runner-web/app/index.html?mode=streaming");
  const video = await waitForTitle(page);
  expect(await video.evaluate((el: HTMLVideoElement) => [el.paused, el.currentTime])).toEqual([true, 0]);
  expect(await page.evaluate(audioPlaying)).toBe(false);
  await page.waitForFunction(() => (window as ProofWindow).titlePlayback?.held === true);
  expect(await page.evaluate(() => (window as ProofWindow).titlePlayback?.attempts)).toBe(0);

  await page.locator("#screen").focus();
  await page.keyboard.press("ArrowRight");
  await waitForFocus(page, "Settings");
  await page.keyboard.press("ArrowRight");
  await waitForFocus(page, "Quit");
  expect(await video.getAttribute("src")).toBeNull();
  expect(await page.evaluate(() => (window as ProofWindow).titlePlayback?.attempts)).toBe(0);
  await expect(page.locator("#stage img")).toBeVisible();
  const posterAt320 = pixels(await page.screenshot());
  await page.evaluate(() => (window as ProofWindow).titlePlayback?.release());
  const play = page.getByRole("button", { name: "Play video", exact: true });
  await expect(play).toBeVisible({ timeout: 25_000 });
  expect(await video.evaluate((el: HTMLVideoElement) => [el.paused, el.currentTime])).toEqual([true, 0]);
  await expect(page.locator("#stage img")).toBeVisible();
  expect(await page.evaluate(audioPlaying)).toBe(false);
  expect(await page.evaluate(() => (window as ProofWindow).titlePlayback?.attempts)).toBe(1);
  await page.evaluate(() => {
    const proof = window as ProofWindow;
    const engine = proof.__session!.engine;
    const advance = engine.advance.bind(engine);
    proof.titlePointers = 0;
    proof.titleCancels = 0;
    engine.advance = (ticks, inputs, maxTicks) => {
      const report = advance(ticks, inputs, maxTicks);
      for (const record of report.consumed) {
        if (record.event.kind === "pointer") proof.titlePointers! += 1;
        if (record.event.kind === "pointer.cancel") proof.titleCancels! += 1;
      }
      return report;
    };
  });
  const retryBounds = (await play.boundingBox())!;
  const retrySlot = { x: 202, y: 215.5, width: 33, height: 9.5 };
  expect(retryBounds).toEqual(retrySlot);
  const retryPath = info.outputPath("retry-320x240.png");
  expectUncoveredPixels(pixels(await page.screenshot({ path: retryPath })), posterAt320, 320, [retrySlot]);
  await info.attach("retry-320x240", { path: retryPath, contentType: "image/png" });
  await page.mouse.move(219, 220);
  await page.mouse.down();
  await page.mouse.move(290, 220); // Over the in-game Quit button while still holding the host control's press.
  await page.mouse.up();
  await expect(play).toBeVisible();
  expect(await page.evaluate(() => (window as ProofWindow).titlePointers)).toBe(0);
  expect(await page.evaluate(() => (window as ProofWindow).titleCancels)).toBe(0);

  // A game-owned press must cancel when it crosses into the native slot, even if it releases back on Quit.
  await page.mouse.move(290, 220);
  await page.mouse.down();
  await page.mouse.move(219, 220);
  await page.mouse.move(290, 220);
  await page.mouse.up();
  await expect.poll(() => page.evaluate(() => (window as ProofWindow).titleCancels)).toBe(1);
  await expect(play).toBeVisible();

  // A native touch cancellation terminates the game press without activating Quit.
  const cdp = await page.context().newCDPSession(page);
  await cdp.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: [{ x: 290, y: 220 }] });
  await cdp.send("Input.dispatchTouchEvent", { type: "touchCancel", touchPoints: [] });
  await cdp.detach();
  await expect.poll(() => page.evaluate(() => (window as ProofWindow).titleCancels)).toBe(2);

  // Exercise actual DOM capture/loss while the mouse stays over Quit.
  await page.locator("#screen").evaluate((screen) => {
    screen.addEventListener("pointerdown", (event) => {
      screen.setPointerCapture(event.pointerId);
      screen.addEventListener("gotpointercapture", () => screen.releasePointerCapture(event.pointerId), { once: true });
    }, { once: true });
  });
  await page.mouse.move(290, 220);
  await page.mouse.down();
  await page.mouse.move(291, 220);
  await page.mouse.move(292, 220);
  await page.mouse.up();
  await expect.poll(() => page.evaluate(() => (window as ProofWindow).titleCancels)).toBe(3);
  await expect(play).toBeVisible();
  const gameplayPointers = await page.evaluate(() => (window as ProofWindow).titlePointers);
  await play.click();
  await expect(play).toHaveCount(0);
  await expect.poll(() => video.evaluate((el: HTMLVideoElement) => !el.paused && el.currentTime > 0)).toBe(true);
  await expect.poll(() => page.evaluate(audioPlaying)).toBe(true);
  expect(await page.evaluate(() => (window as ProofWindow).titlePlayback?.attempts)).toBe(2);
  expect(await page.evaluate(() => (window as ProofWindow).titlePointers)).toBe(gameplayPointers);
  expect(await page.evaluate(() => (window as ProofWindow).__session?.boardKey())).toBeNull();
  await page.waitForFunction(() => (window as ProofWindow).__session?.engine.accessibilityTree()
    .some((surface) => surface.children.some((item) => item.label === "Quit" && item.focused)));
  await page.setViewportSize(VIEWPORT);
  const disabledContinue = await page.screenshot({ clip: CONTINUE_BUTTON });
  expect(await video.evaluate((el: HTMLVideoElement) => [el.videoWidth, el.videoHeight, el.loop, el.controls])).toEqual([1228, 832, true, false]);
  expect(await video.evaluate((el: HTMLVideoElement) => el.duration)).toBeCloseTo(123.17, 1);
  expect(await page.evaluate(() => (window as ProofWindow).__session?.audioState().scheduled)).toEqual([]);

  await page.evaluate(() => (window as ProofWindow).setTitlePadX?.(-1));
  await waitForFocus(page, "Settings");
  await page.evaluate(() => (window as ProofWindow).setTitlePadX?.(0));

  // Chromium automation keeps every page focused. Exercise the player's DOM focus boundary and observe native media.
  await page.evaluate(() => window.dispatchEvent(new FocusEvent("blur")));
  await expect.poll(() => video.evaluate((el: HTMLVideoElement) => el.paused)).toBe(true);
  const heldAt = await video.evaluate((el: HTMLVideoElement) => el.currentTime);
  expect(heldAt).toBeGreaterThan(0);
  await expect.poll(() => page.evaluate(audioPlaying)).toBe(false);
  expect(await video.evaluate((el: HTMLVideoElement) => el.currentTime)).toBe(heldAt);
  await page.evaluate(() => {
    (window as ProofWindow).titlePlayback?.denyNextStart();
    window.dispatchEvent(new FocusEvent("focus"));
  });
  await expect(play).toBeVisible();
  await play.press("Enter");
  await expect(play).toHaveCount(0);
  await expect(page.locator("#screen")).toBeFocused();
  await expect.poll(() => video.evaluate((el: HTMLVideoElement) => !el.paused)).toBe(true);
  await expect.poll(() => video.evaluate((el: HTMLVideoElement) => el.currentTime)).toBeGreaterThan(heldAt);

  const movieSource = await video.getAttribute("src");
  await page.mouse.click(360, 440);
  await waitForFocus(page, "Reduce Motion");
  await page.keyboard.press("Enter");
  await expect(video).not.toBeVisible();
  await expect(page.locator("#stage img")).toBeVisible();
  await expect.poll(() => page.evaluate(audioPlaying)).toBe(true);
  await page.mouse.click(397, 111);
  await expect.poll(() => page.evaluate(() => (window as ProofWindow).titleAudioGain?.gain.value)).toBeCloseTo(0.9, 5);
  await page.mouse.move(200, 83);
  await waitForFocus(page, "Reduce Motion");
  await expectPixels(page, info.outputPath("live-title-settings.png"), [
    [120, 80, [18, 19, 28]], [136, 83, [31, 33, 45]], [200, 72, [0, 0, 0]],
  ]);

  // One click at a time, each applied before the next: the menu keeps only the last of two releases in one tick.
  const preference = () => page.evaluate(() => (window as ProofWindow).__session!.engine.settings().preferences);
  await page.mouse.click(200, 139); // Large Cursor
  await expect.poll(async () => (await preference()).largeCursor).toBe(true);
  await page.mouse.click(200, 167); // Focus Scale: 1.5x
  await expect.poll(async () => (await preference()).focusScale).toBe("1.5x");
  await page.mouse.click(200, 167); // Focus Scale: 2x
  await expect.poll(async () => (await preference()).focusScale).toBe("2x");
  await page.mouse.click(200, 195); // Contrast
  await expect.poll(async () => (await preference()).contrast).toBe("high");
  await page.mouse.move(200, 83);
  await waitForFocus(page, "Reduce Motion");
  const settingsPath = info.outputPath("live-title-settings-high-contrast.png");
  await expectPixels(page, settingsPath, [
    [120, 80, [0, 0, 0]], [136, 83, [0, 0, 0]], [130, 83, [255, 255, 255]], [140, 71, [255, 255, 255]],
    [200, 71, [255, 216, 77]], [200, 72, [255, 216, 77]], [200, 73, [0, 0, 0]], [200, 74, [0, 0, 0]],
  ]);
  await info.attach("live-title-settings-high-contrast", { path: settingsPath, contentType: "image/png" });
  await page.keyboard.press("Escape");
  await waitForFocus(page, "Settings");
  const menuPath = info.outputPath("high-contrast-title-controls.png");
  await expectPixels(page, menuPath, [[322, 440, [255, 255, 255]], [331, 431, [255, 255, 255]], [480, 447, [0, 0, 0]]]);
  await info.attach("high-contrast-title-controls", { path: menuPath, contentType: "image/png" });

  await page.keyboard.press("Enter");
  await waitForFocus(page, "Reduce Motion");
  await page.mouse.click(220, 226); // Reset to Defaults
  await expect(video).toBeVisible();
  expect(await video.getAttribute("src")).toBe(movieSource);
  await page.keyboard.press("Escape");
  await waitForFocus(page, "Settings");
  await page.keyboard.press("ArrowLeft");
  await waitForFocus(page, "New Game");

  await expect(video).toBeVisible();
  await seekFrame(video, 46);
  const framePath = info.outputPath("live-title-screen-46s.png");
  const composedPng = await page.screenshot({ path: framePath });
  await info.attach("live-title-screen-46s", { path: framePath, contentType: "image/png" });
  const sourcePng = await sourceFrame(page, SHIPPED_CLIP);
  const expected = pixels(sourcePng);
  const actual = pixels(composedPng);
  const ep = info.outputPath("approved-frame-46s.png");
  writeFileSync(ep, sourcePng);
  await info.attach("approved-frame-46s", { path: ep, contentType: "image/png" });
  // Compare every uncovered pixel, including the complete rim, the text and the gaps between buttons.
  expectUncoveredPixels(actual, expected, VIEWPORT.width, BUTTONS);
  // The shipped movie is a re-encode, so it is close to the owner's picture rather than equal to it: about 2.7 here.
  // Chrome snaps the scaled movie to whole screen pixels, so this catches a trim off by one screen pixel, about two
  // source pixels. `derive.mjs` fixes the exact source rectangle.
  // A loaded host can capture the reference before its seek is drawn, so capture again; a wrong trim stays wrong.
  await expect.poll(async () => {
    const owner = pixels(await sourceFrame(page, OWNER_CLIP));
    let difference = 0;
    for (let index = 0; index < owner.length; index += 1) difference += Math.abs(owner[index]! - expected[index]!);
    console.log(`title movie difference from the owner's clip: ${(difference / owner.length).toFixed(3)} per channel`);
    return difference / owner.length;
  }, { timeout: 25_000 }).toBeLessThan(3.5);
  expect(await page.screenshot({ clip: CONTINUE_BUTTON })).toEqual(disabledContinue);
  expect(await page.evaluate(() => document.elementFromPoint(320, 150)?.id)).toBe("screen");

  await page.emulateMedia({ reducedMotion: "reduce" });
  await expect(video).not.toBeVisible();
  await expect(page.locator("#stage img")).toBeVisible();
  await page.mouse.click(90, 440);
  await expect.poll(() => page.evaluate(() => (window as ProofWindow).__session?.boardKey())).toBe("boards/home.brd");
  await expect(video).toHaveCount(0);
  expect(await page.evaluate(() => (window as ProofWindow).__session?.diagnostics())).toEqual([]);
});

test.describe("touch player at 320×240", () => {
  test.use({ hasTouch: true, viewport: { width: 320, height: 240 } });

  test("a ready movie stays silent, and touching retry never confirms Quit", async ({ page }, info) => {
    const exported = await exportTitleProject(await createTitleProject());
    await page.addInitScript((archiveName) => {
      const proof = window as ProofWindow;
      const gate = Promise.withResolvers<void>();
      const startup = { blocking: null as string | null, release: gate.resolve };
      proof.titleStartup = startup;
      const fetchPackage = window.fetch;
      window.fetch = async (input, init) => {
        const session = proof.__session;
        const blocking = session?.loadState().blocking?.key;
        if (input === `/${archiveName}` && blocking !== undefined && session?.engine.videoBackdrop() === null) {
          startup.blocking ??= blocking;
          await gate.promise;
        }
        return fetchPackage.call(window, input, init);
      };
      proof.titleReadyAttempts = 0;
      const play = HTMLMediaElement.prototype.play;
      HTMLMediaElement.prototype.play = function (this: HTMLMediaElement) {
        if (this instanceof HTMLVideoElement && this.closest("#stage") !== null) {
          proof.titleReadyAttempts! += 1;
          if (proof.titleReadyAttempts === 1) return Promise.reject(new DOMException("A fresh gesture is required", "NotAllowedError"));
        }
        return play.call(this);
      };
    }, exported.package.fileName);
    await bootPublishedPackage(page, expect, {
      archiveName: exported.package.fileName, archive: exported.package.bytes, descriptor: exported.descriptor.bytes,
    }, "/packages/runner-web/app/index.html?mode=streaming");
    // Recreate the CI snapshot deterministically: the touch shell is up, but streamed startup has not declared a video.
    await expect.poll(() => page.evaluate(() => {
      const proof = window as ProofWindow;
      const error = proof.__live?.error ?? proof.__report?.error;
      if (error !== undefined) throw new Error(`the player failed during startup: ${error}`);
      return proof.titleStartup?.blocking;
    }), {
      message: "the runner reaches an actual streamed boot request before publishing the title",
      timeout: STARTUP_BUDGET_MS,
    }).toEqual(expect.any(String));
    await expect(page.getByRole("button", { name: "Confirm", exact: true })).toBeVisible();
    await expect(page.locator("#stage video")).toHaveCount(0);
    const blocking = await page.evaluate(() => (window as ProofWindow).__session?.loadState().blocking?.key);
    expect(blocking).toEqual(expect.any(String));
    // A failed browser observation after a valid sample must not pass as a timeout with the previous snapshot.
    let sampled = false;
    let observationFailure: unknown;
    const interrupted = await waitForTitle(page, 1_500, (observedPage) => {
      if (!sampled) {
        sampled = true;
        return observeTitleStartup(observedPage);
      }
      return observedPage.evaluate(() => { throw new Error("injected title startup observation failure"); }).catch((error: unknown) => {
        observationFailure = error;
        throw error;
      });
    }).then(() => null, (error: unknown) => error);
    expect(observationFailure).toBeInstanceOf(Error);
    expect(interrupted).toBe(observationFailure);

    const probeBudget = 350;
    const timedOut = await waitForTitle(page, probeBudget).then(() => null, (error: unknown) => error);
    if (!(timedOut instanceof Error) || !(timedOut.cause instanceof Error)) {
      throw new Error("the held startup range must cause a Playwright matcher timeout", { cause: timedOut });
    }
    expect(timedOut.cause.message).toContain(`Timeout ${probeBudget}ms exceeded while waiting on the predicate`);
    expect(timedOut.message).toContain(`"blocking":${JSON.stringify(blocking)}`);
    expect(timedOut.message).toMatch(/"tick":\d+/);
    expect(timedOut.message).toContain('"diagnostics":');
    const timeoutPath = info.outputPath("streamed-startup-timeout.txt");
    writeFileSync(timeoutPath, `${timedOut.message}\n\nCause: ${timedOut.cause.message}\n`);
    await info.attach("streamed-startup-timeout", { path: timeoutPath, contentType: "text/plain" });
    await page.evaluate(() => (window as ProofWindow).titleStartup?.release());
    const video = await waitForTitle(page);
    await expect.poll(() => video.evaluate((element: HTMLVideoElement) => element.readyState), { timeout: 25_000 }).toBeGreaterThanOrEqual(2);
    expect(await page.evaluate(() => (window as ProofWindow).titleReadyAttempts)).toBe(0);
    expect(await video.evaluate((element: HTMLVideoElement) => [element.paused, element.currentTime])).toEqual([true, 0]);

    await page.locator("#screen").focus();
    await page.keyboard.press("ArrowRight");
    await waitForFocus(page, "Settings");
    await page.keyboard.press("ArrowRight");
    await waitForFocus(page, "Quit");
    const retry = page.getByRole("button", { name: "Play video", exact: true });
    await expect(retry).toBeVisible();
    await expect(retry).toHaveText("Play");
    expect(await retry.evaluate((el) => {
      const text = document.createRange();
      text.selectNodeContents(el);
      const inline = text.getBoundingClientRect();
      const box = el.getBoundingClientRect();
      return inline.left >= box.left + 1 && inline.right <= box.right - 1;
    })).toBe(true);
    expect(await page.evaluate(() => (window as ProofWindow).titleReadyAttempts)).toBe(1);

    const point = { x: 225, y: 220 };
    const hits = await page.evaluate(({ x, y }) => document.elementsFromPoint(x, y)
      .flatMap((el) => el instanceof HTMLButtonElement ? [el.getAttribute("aria-label") ?? el.textContent] : []), point);
    expect(hits).toEqual(["Play video", "Confirm"]);
    const screenshot = info.outputPath("touch-retry-320x240.png");
    await page.screenshot({ path: screenshot });
    await info.attach("touch-retry-320x240", { path: screenshot, contentType: "image/png" });
    await page.evaluate(({ x, y }) => {
      const proof = window as ProofWindow;
      const session = proof.__session!;
      const advance = session.engine.advance.bind(session.engine);
      proof.touchGameInputs = 0;
      proof.titleCancels = 0;
      proof.touchQuitRequests = 0;
      window.addEventListener("pointermove", (event) => {
        if (event.pointerType !== "touch" || event.clientX !== x || event.clientY !== y || !(event.target instanceof Element)) return;
        proof.retryCrossing = {
          capturedBy: event.target.id,
          hit: document.elementFromPoint(x, y)?.closest("button")?.getAttribute("aria-label") ?? null,
          held: event.target.hasPointerCapture(event.pointerId),
        };
      }, true);
      session.engine.advance = (ticks, inputs, maxTicks) => {
        const report = advance(ticks, inputs, maxTicks);
        for (const { event } of report.consumed) {
          if (event.kind === "pointer" || event.kind === "pointer.cancel" || (event.kind === "action" && event.action === "confirm")) {
            proof.touchGameInputs! += 1;
          }
          if (event.kind === "pointer.cancel") proof.titleCancels! += 1;
        }
        if (report.requests.some(({ kind }) => kind === "quit")) proof.touchQuitRequests! += 1;
        return report;
      };
    }, point);

    // Start on the canvas between the two fallback action buttons, in the underlying Quit item.
    const quitPoint = { x: 260, y: 220 };
    expect(await page.evaluate(({ x, y }) => document.elementFromPoint(x, y)?.id, quitPoint)).toBe("screen");
    const touch = await page.context().newCDPSession(page);
    try {
      await touch.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: [quitPoint] });
      await expect.poll(() => page.evaluate(() => (window as ProofWindow).touchGameInputs ?? 0)).toBeGreaterThan(0);
      await touch.send("Input.dispatchTouchEvent", { type: "touchMove", touchPoints: [point] });
      await touch.send("Input.dispatchTouchEvent", { type: "touchMove", touchPoints: [quitPoint] });
      await touch.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
    } finally {
      await touch.detach();
    }
    expect(await page.evaluate(() => (window as ProofWindow).retryCrossing)).toEqual({
      capturedBy: "screen", hit: "Play video", held: true,
    });
    await expect.poll(() => page.evaluate(() => (window as ProofWindow).titleCancels)).toBe(1);
    const dragEndedAt = await page.evaluate(() => (window as ProofWindow).__session!.tick());
    await page.waitForFunction((tick) => ((window as ProofWindow).__session?.tick() ?? 0) > tick + 2, dragEndedAt);
    expect(await page.evaluate(() => (window as ProofWindow).titleCancels)).toBe(1);
    expect(await page.evaluate(() => (window as ProofWindow).touchQuitRequests)).toBe(0);
    expect(await page.evaluate(() => (window as ProofWindow).titleReadyAttempts)).toBe(1);
    await expect(retry).toBeVisible();

    const before = await page.evaluate(() => {
      const proof = window as ProofWindow;
      return { tick: proof.__session!.tick(), gameInputs: proof.touchGameInputs };
    });
    await page.touchscreen.tap(point.x, point.y);
    await expect(retry).toHaveCount(0);
    await expect.poll(() => video.evaluate((element: HTMLVideoElement) => !element.paused && element.currentTime > 0)).toBe(true);
    await page.waitForFunction((tick) => ((window as ProofWindow).__session?.tick() ?? 0) > tick + 2, before.tick);
    expect(await page.evaluate(() => (window as ProofWindow).titleReadyAttempts)).toBe(2);
    expect(await page.evaluate(() => (window as ProofWindow).touchGameInputs)).toBe(before.gameInputs);
    expect(await page.evaluate(() => (window as ProofWindow).__session?.boardKey())).toBeNull();
    expect(await page.evaluate(() => (window as ProofWindow).__session?.engine.accessibilityTree()
      .some((surface) => surface.children.some((item) => item.label === "Quit" && item.focused)))).toBe(true);

    await page.touchscreen.tap(180, 220); // The game-drawn title Settings control.
    await waitForFocus(page, "Reduce Motion");
    await page.touchscreen.tap(200, 83.5); // Focus Scale, so moving up should focus Large Cursor, not wrap.
    await waitForFocus(page, "Focus Scale");
    const touchSettingsPath = info.outputPath("touch-settings-320x240.png");
    await page.screenshot({ path: touchSettingsPath });
    await info.attach("touch-settings-320x240", { path: touchSettingsPath, contentType: "image/png" });
    await page.getByRole("button", { name: "Move up", exact: true }).tap();
    await waitForFocus(page, "Large Cursor");
    expect(await page.evaluate(() => (window as ProofWindow).__session?.engine.settings().preferences.contrast)).toBe("default");
  });
});

// Over one second because it boots the exported title twice in the shipping player: only there do the player's own save
// store, Quit's restart and the picker meet.
test("the player offers a stored save through Continue and refuses one it cannot read without losing it", async ({ page }, info) => {
  const exported = await exportTitleProject(await createTitleProject());
  await bootPublishedPackage(page, expect, {
    archiveName: exported.package.fileName, archive: exported.package.bytes, descriptor: exported.descriptor.bytes,
  }, "/packages/runner-web/app/index.html?mode=streaming");
  const continueItem = () => page.evaluate(() => (window as ProofWindow).__session?.engine.accessibilityTree()
    .flatMap((surface) => surface.children).find((item) => item.label === "Continue"));
  await waitForTitle(page);
  expect(await continueItem()).toMatchObject({ value: "no saved game", state: { disabled: true } });

  // A save from a newer engine, in the player's own save store. Quit returns this host to its start, which lists it.
  const incompatible = '{"schema":{"schema":999}}';
  expect(await page.evaluate(async (json) => {
    const proof = window as ProofWindow;
    return await proof.__blobHost!.write("saves", proof.__session!.gameId, "saved/newer.sav", new TextEncoder().encode(json));
  }, incompatible)).toBe(true);
  await page.mouse.click(550, 440); // Quit
  await expect.poll(async () => (await continueItem())?.state.disabled, { timeout: STARTUP_BUDGET_MS }).toBe(false);
  await waitForTitle(page);
  // Listing the candidate loaded nothing: a probe load would have reported the refusal already.
  expect(await page.evaluate(() => (window as ProofWindow).__session?.diagnostics())).toEqual([]);

  await page.mouse.click(243, 440); // Continue
  await page.waitForFunction(() => (window as ProofWindow).__session?.engine.accessibilityTree()
    .every((surface) => surface.children.every((item) => item.label !== "Continue")));
  await page.locator("#screen").press("Enter");
  await expect.poll(() => page.evaluate(() => (window as ProofWindow).__session?.diagnostics() ?? []))
    .toContainEqual(expect.objectContaining({ code: "restore.shape", message: expect.stringContaining("schema version 999 is newer") }));
  await expect.poll(async () => (await continueItem())?.state.disabled).toBe(false);
  expect(await page.evaluate(() => (window as ProofWindow).__session?.boardKey())).toBeNull();
  expect(await page.evaluate(async () => {
    const proof = window as ProofWindow;
    const bytes = await proof.__blobHost!.read("saves", proof.__session!.gameId, "saved/newer.sav");
    return bytes === null ? null : new TextDecoder().decode(bytes);
  })).toBe(incompatible);
  const refusedPath = info.outputPath("title-refused-save.png");
  await page.screenshot({ path: refusedPath });
  await info.attach("title-refused-save", { path: refusedPath, contentType: "image/png" });

  await page.mouse.click(90, 440); // New Game still works.
  await expect.poll(() => page.evaluate(() => (window as ProofWindow).__session?.boardKey())).toBe("boards/home.brd");
});

test("the mobile player's game canvas accepts programmatic focus", async ({ page }) => {
  await page.goto("/packages/runner-mobile/app/player.html", { waitUntil: "domcontentloaded" });
  const canvas = page.locator("canvas#screen");
  await canvas.focus();
  await expect(canvas).toBeFocused();
});
