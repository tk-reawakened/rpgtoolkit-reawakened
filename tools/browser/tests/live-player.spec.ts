import { createHash, randomUUID } from "node:crypto";
import { readFileSync, unlinkSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { expect, test, type Page } from "@playwright/test";
import {
  BinaryReader,
  createEmptyBoard,
  createEmptyCharacter,
  createEmptyMainFile,
  decodeAudioPlaybackInfo,
  deriveGameId,
  derivePackageIdentity,
  loadPackage,
  readDistributionManifest,
  readMainFile,
  writeBoard,
  writeCharacter,
  writeDistributionPackage,
  writeMainFile,
  type MainFile,
} from "@tk-reawakened/core";
import { runMatchingHeadlessPackage } from "./host-audio-headless.ts";
import { advanceHostAudioSession, findOutputCaptureGaps, installHostAudioProbe, readHostAudioProbe } from "./host-audio-probe.ts";
import { decodeAuthoredHostAudioReference, HOST_AUDIO_FORMATS, HOST_AUDIO_LOSSY_MAX_ERROR, HOST_AUDIO_MP3_MAX_ERROR, HOST_AUDIO_REFERENCE_TICKS, HOST_AUDIO_RESAMPLING_MAX_ERROR, makeHostAudioPackage, maximumPcmError, shiftPcmFrames } from "./host-audio-package.ts";
import { createWorkletTapAsset } from "./host-audio-worklet-tap.ts";

const root = resolve(fileURLToPath(new URL("../../../", import.meta.url)));

declare global {
  interface Window {
    liveAnalyser?: AnalyserNode;
    __session?: {
      tick(): number;
      viewSize(): { readonly width: number; readonly height: number };
      displayGeometry(): {
        readonly content: { readonly width: number; readonly height: number };
        readonly game: { readonly x: number; readonly y: number; readonly width: number; readonly height: number };
      };
      advance(ticks: number, inputs?: readonly {
        tick: number;
        event: { kind: "key"; name: string; code: string; char: null; down: boolean };
      }[]): Promise<void>;
    };
  }
}

type LiveReport = {
  tick: number; stateHash: string; drawHash: string; player: { x: number; y: number } | null; board: string | null; error?: string;
  /** The engine's located diagnostics so far, so a probe can assert a report by code. */
  diagnostics?: readonly { code: string; file: string; line: number; message: string }[];
};
type LiveFixture = { readonly name: string; readonly packageBytes: Uint8Array; readonly descriptor: Record<string, unknown> };

/**
 * The generated demo package with its main file rewritten to carry no start-up program, so nothing can add a player
 * during step 7 and only the initial-character step can
 * (docs/spec/engine/main-loop-and-startup.md#reawakened-boot-sequence steps 6 and 8).
 */
function packageWithoutStartupProgram(
  name: string,
  pixelMovement?: number,
  startupProgram?: string,
  movement?: Pick<MainFile, "movementControls" | "movementScanCodes" | "useJoystick">,
  switchToJoystick = false,
): LiveFixture {
  const loaded = loadPackage({ kind: "tpk", name: "demo.tpk", bytes: new Uint8Array(readFileSync("fixtures/packages/demo.tpk")) });
  if (!loaded.ok) throw new Error(loaded.error.message);
  const manifest = readDistributionManifest(loaded.value);
  if (!manifest.ok) throw new Error(manifest.error.message);
  const main = manifest.value.main;
  const files = loaded.value.files.filter((file) => file.path !== "manifest.json").map((file) => ({ path: file.path, bytes: file.bytes }));
  const gameMain = files.find((file) => file.path === main);
  if (gameMain === undefined) throw new Error(`the demo package has no ${main}`);
  const parsed = readMainFile(new BinaryReader(gameMain.bytes, main));
  if (!parsed.ok) throw new Error(parsed.error.message);
  const startupPath = startupProgram === undefined ? "" : "host-resize.prg";
  const mainModel = { ...parsed.value, startupPrg: startupPath, pixelMovement: pixelMovement ?? parsed.value.pixelMovement, ...movement };
  const cleared = writeMainFile(mainModel);
  if (!cleared.ok) throw new Error(cleared.error.message);
  const tree = files.map((file) => (file.path === main ? { path: file.path, bytes: cleared.value } : file));
  if (startupProgram !== undefined) tree.push({ path: `Prg/${startupPath}`, bytes: new TextEncoder().encode(startupProgram) });
  if (switchToJoystick) {
    const alternate = writeMainFile({ ...mainModel, startupPrg: "", useJoystick: 1 });
    if (!alternate.ok) throw new Error(alternate.error.message);
    tree.push({ path: "controller.gam", bytes: alternate.value });
  }
  const written = writeDistributionPackage({ files: tree, manifest: { schema: manifest.value.schema, main, index: tree.map((file) => file.path) } });
  if (!written.ok) throw new Error(written.error.message);
  return {
    name,
    packageBytes: written.value,
    descriptor: {
      schema: 1,
      file: name,
      sha256: createHash("sha256").update(written.value).digest("hex"),
      size: written.value.length,
      gameId: deriveGameId(cleared.value, derivePackageIdentity(tree)),
      title: startupProgram === undefined ? "Empty start-up" : "Host resize test",
      version: "1",
    },
  };
}

/** Serve one generated package and its install descriptor where the player page asks for them. */
async function servePackage(page: Page, fixture: LiveFixture): Promise<void> {
  await page.route(`**/fixtures/packages/${fixture.name}`, (route) => {
    const bytes = fixture.packageBytes;
    const range = route.request().headers()["range"];
    const match = range === undefined ? null : /^bytes=(\d+)-(\d+)$/.exec(range);
    if (match === null) {
      return route.fulfill({ status: 200, contentType: "application/octet-stream", headers: { "content-length": String(bytes.length), "accept-ranges": "bytes" }, body: Buffer.from(bytes) });
    }
    const start = Number(match[1]);
    const end = Math.min(Number(match[2]), bytes.length - 1);
    const slice = bytes.subarray(start, end + 1);
    return route.fulfill({ status: 206, contentType: "application/octet-stream", headers: { "content-range": `bytes ${start}-${end}/${bytes.length}`, "content-length": String(slice.length) }, body: Buffer.from(slice) });
  });
  await page.route(`**/fixtures/packages/${fixture.name}.json`, (route) =>
    route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify(fixture.descriptor) }));
}

function triggerPhaseFixture(
  name: string,
  boards: { readonly path: string; readonly regions: readonly { readonly program: string; readonly activationType: number }[] }[],
  programs: Record<string, string> = {},
): LiveFixture {
  const emptyBoard = createEmptyBoard();
  const boardBytes = (regions: readonly { readonly program: string; readonly activationType: number }[]): Uint8Array => {
    const cells = 8 * 8;
    const written = writeBoard({
      ...emptyBoard,
      sizeX: 8,
      sizeY: 8,
      sizeL: 1,
      tileMatrix: Array.from({ length: cells }, () => 0),
      tileRuns: [{ lutIndex: 0, count: cells, marker: true }],
      threads: [],
      layerTitles: ["", ""],
      programs: regions.map(({ program, activationType }, index) => {
        // One closed 128x64 region around the start tile (2, 2) at (64, 64): the player's 30x15
        // collision base stays inside it until roughly 40 px of walking takes it out.
        const points = [{ x: 16, y: 31 }, { x: 80, y: 31 }, { x: 80, y: 95 }, { x: 16, y: 95 }];
        return {
          program,
          graphic: "",
          initialVar: "",
          initialValue: "",
          finalVar: "",
          finalValue: "",
          activate: 0,
          activationType,
          repeatDistance: 0,
          layer: 1,
          points,
          closed: 1,
          handle: `region-${name}-${index}`,
        };
      }),
      properties: {
        ...emptyBoard.properties,
        enterPrg: "",
        start: { x: 64, y: 64, layer: 1 },
      },
    });
    if (!written.ok) throw new Error(written.error.message);
    return written.value;
  };
  const main = {
    ...createEmptyMainFile(),
    major: 2,
    minor: 9,
    startupPrg: "wait-for-start.prg",
    movementControls: 7,
    movementScanCodes: [0xcd, 0, 0xd0, 0, 0xcb, 0, 0xc8, 0],
    useJoystick: 1,
    initBoard: "start.brd",
    initChar: "hero.tem",
  };
  const writtenMain = writeMainFile(main);
  if (!writtenMain.ok) throw new Error(writtenMain.error.message);
  const writtenCharacter = writeCharacter({
    ...createEmptyCharacter(),
    minor: 5,
    name: "Hero",
    movementAnimations: Array(8).fill(""),
    battleStances: Array(6).fill(""),
  });
  if (!writtenCharacter.ok) throw new Error(writtenCharacter.error.message);
  const tree = [
    { path: "Main/test.gam", bytes: writtenMain.value },
    ...boards.map((board) => ({ path: `Boards/${board.path}`, bytes: boardBytes(board.regions) })),
    { path: "Prg/wait-for-start.prg", bytes: new TextEncoder().encode("wait()\nend()\n") },
    { path: "Prg/send-third.prg", bytes: new TextEncoder().encode('send("third.brd", 2, 2, 1)\nend()\n') },
    ...Object.entries(programs).map(([file, text]) => ({ path: `Prg/${file}`, bytes: new TextEncoder().encode(text) })),
    { path: "Chrs/hero.tem", bytes: writtenCharacter.value },
  ];
  const writtenPackage = writeDistributionPackage({
    files: tree,
    manifest: { schema: 1, main: "Main/test.gam", index: tree.map((file) => file.path) },
  });
  if (!writtenPackage.ok) throw new Error(writtenPackage.error.message);
  return {
    name,
    packageBytes: writtenPackage.value,
    descriptor: {
      schema: 1,
      file: name,
      sha256: createHash("sha256").update(writtenPackage.value).digest("hex"),
      size: writtenPackage.value.length,
      gameId: deriveGameId(writtenMain.value, derivePackageIdentity(tree)),
      title: "Trigger phase probe",
      version: "1",
    },
  };
}

test("the demo cursor-map hand is visible and follows the selected menu row", async ({ page }) => {
  await page.goto("/packages/runner-web/app/index.html?package=fixtures/packages/demo.tpk");
  await page.waitForFunction(() => (window.__live?.tick ?? 0) > 30, undefined, { timeout: 45_000 });
  const handPixels = () => page.evaluate(() => {
    const canvas = document.querySelector<HTMLCanvasElement>("#screen");
    const session = window.__session;
    const gl = canvas?.getContext("webgl2");
    if (canvas === null || session === undefined || gl === null || gl === undefined) {
      throw new Error("live player canvas, WebGL context, or session is unavailable");
    }
    const view = session.viewSize();
    const { game } = session.displayGeometry();
    const scaleX = game.width / view.width;
    const scaleY = game.height / view.height;
    const pixelEdge = (gameOffset: number, logicalOffset: number, scale: number): number =>
      Math.ceil(gameOffset + logicalOffset * scale - 0.5);
    const count = (logicalY: number): number => {
      const left = pixelEdge(game.x, 255, scaleX);
      const right = pixelEdge(game.x, 287, scaleX);
      const top = pixelEdge(game.y, logicalY, scaleY);
      const bottom = pixelEdge(game.y, logicalY + 20, scaleY);
      const width = right - left;
      const height = bottom - top;
      const pixels = new Uint8Array(width * height * 4);
      gl.readPixels(left, canvas.height - bottom, width, height, gl.RGBA, gl.UNSIGNED_BYTE, pixels);
      let bright = 0;
      for (let i = 0; i < pixels.length; i += 4) {
        if (pixels[i]! > 150 && pixels[i + 1]! > 150 && pixels[i + 2]! > 150) bright += 1;
      }
      return bright;
    };
    return { first: count(170), second: count(210) };
  });
  await expect.poll(async () => (await handPixels()).first).toBeGreaterThan(10);
  expect((await handPixels()).second).toBe(0);
  await page.locator("#screen").focus();
  await page.keyboard.press("ArrowDown");
  await expect.poll(async () => (await handPixels()).second).toBeGreaterThan(10);
  expect((await handPixels()).first).toBe(0);
});

for (const mode of [0, 1, 2] as const) {
  test(`live player uses main-file movement mode ${mode}`, async ({ page }) => {
    const fixture = packageWithoutStartupProgram(`movement-mode-${mode}.tpk`, mode);
    await servePackage(page, fixture);
    await page.goto(`/packages/runner-web/app/index.html?package=fixtures/packages/${fixture.name}`);
    await page.waitForFunction(() => window.__live?.player != null && (window.__live?.tick ?? 0) > 30, undefined, { timeout: 45_000 });
    const initial = await page.evaluate(() => window.__live as LiveReport);
    if (initial.player === null) throw new Error("live player did not appear");
    await page.evaluate(async () => {
      // Pin key-down and key-up to adjacent simulation ticks in the actual live session. The
      // browser frame loop may run between host calls, but session.advance serializes those
      // calls; there is no wall-clock hold interval to affect how many movement steps are queued.
      const session = window.__session;
      if (session === undefined) throw new Error("live session was not exposed");
      await session.advance(0);
      let tick = session.tick();
      await session.advance(1, [{
        tick,
        event: { kind: "key", name: "ARROWRIGHT", code: "ArrowRight", char: null, down: true },
      }]);
      tick = session.tick();
      await session.advance(1, [{
        tick,
        event: { kind: "key", name: "ARROWRIGHT", code: "ArrowRight", char: null, down: false },
      }]);
      await session.advance(120);
    });
    const expectedDistance = mode === 0 ? 32 : 4;
    await page.waitForFunction(({ x, distance }) => window.__live?.player?.x === x + distance, {
      x: initial.player.x,
      distance: expectedDistance,
    }, { timeout: 10_000 });
    const final = await page.evaluate(() => window.__live as LiveReport);
    expect(final.player?.y).toBe(initial.player.y);
    expect(final.player?.x).toBe(initial.player.x + expectedDistance);
  });
}

test("the packaged demo opens the stock menu with Enter", async ({ page }) => {
  await page.goto("/packages/runner-web/app/index.html?package=fixtures/packages/demo.tpk");
  await page.waitForFunction(() => (window.__live?.tick ?? 0) > 30, undefined, { timeout: 45_000 });
  for (const tick of [30, 60]) {
    await page.waitForFunction((point) => (window.__live?.tick ?? 0) >= point, tick, { timeout: 45_000 });
    await page.keyboard.press("Enter");
  }
  await page.waitForFunction(() => window.__live?.board !== null && window.__live?.player !== null, undefined, { timeout: 45_000 });
  // The main screen's initial Items selection fills its first row with the stock blue focus bar.
  // Sample the middle of that exact row, not just any blue pixel elsewhere in the game.
  const itemsFocused = () => page.evaluate(() => {
    const canvas = document.querySelector<HTMLCanvasElement>("#screen");
    const gl = canvas?.getContext("webgl2");
    if (canvas === null || canvas === undefined || gl === null || gl === undefined) return false;
    const scale = Math.floor(Math.min(canvas.width / 640, canvas.height / 480));
    if (scale < 1) return false;
    const y = Math.floor((canvas.height - 480 * scale) / 2 + (480 - 179 + 12) * scale);
    const pixel = new Uint8Array(4);
    gl.readPixels(Math.floor(canvas.width / 2), canvas.height - y, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, pixel);
    return pixel[0] === 40 && pixel[1] === 64 && pixel[2] === 140;
  });
  expect(await itemsFocused()).toBe(false);
  await page.keyboard.press("Enter");
  await expect.poll(itemsFocused, { timeout: 45_000 }).toBe(true);
  await page.keyboard.press("Escape");
  await expect.poll(itemsFocused, { timeout: 45_000 }).toBe(false);
  const report = await page.evaluate(() => window.__live as LiveReport);
  expect(report.diagnostics ?? []).toEqual([]);
});

test("live demo attaches a board canvas and movement changes the player and presented frame", async ({ page }) => {
  await page.goto("/packages/runner-web/app/index.html?package=fixtures/packages/demo.tpk");
  await page.waitForFunction(() => window.__live !== undefined && window.__live.tick > 30, undefined, { timeout: 45_000 });
  for (const tick of [30, 60]) {
    await page.waitForFunction((point) => (window.__live?.tick ?? 0) >= point, tick, { timeout: 45_000 });
    await page.keyboard.press("Enter");
  }
  await page.waitForFunction(
    () => ((window.__live?.tick ?? 0) >= 120 && window.__live?.board !== null) || window.__live?.error !== undefined,
    undefined,
    { timeout: 45_000 },
  );
  const first = await page.evaluate(() => window.__live as LiveReport);
  expect(first.error).toBeUndefined();
  if (first.player === null) throw new Error("live demo did not expose the selected player position");
  const readCanvas = () => page.evaluate(() => {
    const canvas = document.querySelector<HTMLCanvasElement>("#screen");
    const session = window.__session;
    if (canvas === null || !document.contains(canvas) || session === undefined) return null;
    const gl = canvas.getContext("webgl2");
    if (gl === null) return null;
    const pixels = new Uint8Array(canvas.width * canvas.height * 4);
    gl.readPixels(0, 0, canvas.width, canvas.height, gl.RGBA, gl.UNSIGNED_BYTE, pixels);
    let nonBlack = 0;
    let frameHash = 2166136261;
    for (let i = 0; i < pixels.length; i += 1) {
      frameHash = Math.imul(frameHash ^ pixels[i]!, 16777619);
      if (i % 4 === 0 && (pixels[i] !== 0 || pixels[i + 1] !== 0 || pixels[i + 2] !== 0)) nonBlack += 1;
    }
    return {
      width: canvas.width,
      height: canvas.height,
      logical: session.viewSize(),
      content: session.displayGeometry().content,
      nonBlack,
      frameHash,
    };
  });
  const canvasInfo = await readCanvas();
  expect(canvasInfo).not.toBeNull();
  expect(canvasInfo?.logical).toEqual({ width: 640, height: 480 });
  expect(canvasInfo?.width).toBe(Math.ceil(canvasInfo?.content.width ?? 0));
  expect(canvasInfo?.height).toBe(Math.ceil(canvasInfo?.content.height ?? 0));
  expect(canvasInfo?.nonBlack ?? 0).toBeGreaterThan(1000);
  await page.locator("#screen").focus();

  // Holding a direction key must walk continuously, not stop after one tile. Hold long enough
  // for at least two 32-pixel tiles (the exact one-tile tap behaviour is covered by the core
  // unit test; here we prove the real browser runner keeps queueing steps while held).
  await page.keyboard.down("ArrowRight");
  try {
    await page.waitForFunction((initial) => {
      const player = window.__live?.player;
      return player !== null && player !== undefined && player.x >= initial.x + 64;
    }, first.player, { timeout: 10_000 });
  } finally {
    await page.keyboard.up("ArrowRight");
  }
  const moved = await page.evaluate(() => window.__live as LiveReport);
  expect(moved.error).toBeUndefined();
  expect(moved.player).not.toBeNull();
  expect(moved.player!.x).toBeGreaterThanOrEqual(first.player.x + 64);
  expect(moved.player!.y).toBe(first.player.y);

  const movedFrame = await readCanvas();
  expect(movedFrame?.frameHash).not.toBe(canvasInfo?.frameHash);
});

test.describe("packaged movement policy", () => {
  test.use({ serviceWorkers: "block" });

  test("the remapped key steps east and the old arrow is inert", async ({ page }) => {
    const fixture = packageWithoutStartupProgram("remapped-east.tpk", undefined, undefined, {
      movementControls: 5, movementScanCodes: [0x26, 0, 0xd0, 0, 0xcb, 0, 0xc8, 0], useJoystick: 0,
    });
    await servePackage(page, fixture);
    await page.goto(`/packages/runner-web/app/index.html?package=fixtures/packages/${fixture.name}`);
    await page.waitForFunction(() => window.__live?.player != null && window.__live.tick > 30);
    const start = await page.evaluate(() => ({ tick: window.__live!.tick, player: window.__live!.player }));
    await page.keyboard.down("ArrowRight");
    try {
      await page.waitForFunction((tick) => (window.__live?.tick ?? 0) >= tick + 8, start.tick);
      expect(await page.evaluate(() => window.__live?.player)).toEqual(start.player);
    } finally {
      await page.keyboard.up("ArrowRight");
    }
    await page.keyboard.down("l");
    try {
      await page.waitForFunction(({ x, y }) => {
        const player = window.__live?.player;
        return player != null && player.x >= x + 32 && player.y === y;
      }, start.player!);
    } finally {
      await page.keyboard.up("l");
    }
  });

  for (const source of ["pointer", "keyboard"] as const) {
    test(`only the enabled ${source} moves the packaged player`, async ({ page }) => {
      const fixture = packageWithoutStartupProgram(`movement-${source}.tpk`, undefined, undefined, {
        movementControls: source === "pointer" ? 2 : 1,
        movementScanCodes: [0xcd, 0, 0xd0, 0, 0xcb, 0, 0xc8, 0],
        useJoystick: 0,
      });
      await servePackage(page, fixture);
      await page.goto(`/packages/runner-web/app/index.html?package=fixtures/packages/${fixture.name}`);
      await page.waitForFunction(() => window.__live?.player != null && window.__live.tick > 30);
      const start = await page.evaluate(() => window.__live!.player!);
      const view = await page.evaluate(() => window.__session!.viewSize());
      const screen = await page.locator("#screen").boundingBox();
      if (screen === null) throw new Error("live canvas has no layout box");
      const goal = { x: screen.x + (start.x + 32) * screen.width / view.width, y: screen.y + start.y * screen.height / view.height };
      const tick = await page.evaluate(() => window.__live!.tick);
      if (source === "pointer") await page.keyboard.down("ArrowRight");
      else await page.mouse.click(goal.x, goal.y);
      try {
        await page.waitForFunction((at) => (window.__live?.tick ?? 0) >= at + 8, tick);
        expect(await page.evaluate(() => window.__live!.player)).toEqual(start);
      } finally {
        if (source === "pointer") await page.keyboard.up("ArrowRight");
      }
      if (source === "pointer") await page.mouse.click(goal.x, goal.y);
      else await page.keyboard.down("ArrowRight");
      try {
        await page.waitForFunction(({ x, y }) => {
          const player = window.__live?.player;
          return player != null && (player.x !== x || player.y !== y);
        }, start);
      } finally {
        if (source === "keyboard") await page.keyboard.up("ArrowRight");
      }
    });
  }

  test("a replacement main file records a fresh sample even when both games enable controllers", async ({ page }) => {
    await page.addInitScript(() => {
      const pad = {
        id: "stationary controller", index: 0, connected: true, mapping: "standard",
        axes: [0, 0], buttons: Array.from({ length: 17 }, () => ({ pressed: false })),
      };
      Object.defineProperty(navigator, "getGamepads", { configurable: true, value: () => [pad] });
    });
    const fixture = packageWithoutStartupProgram(
      "controller-replacement.tpk", undefined, 'wait()\nmainfile("controller.gam")\nend()',
      { movementControls: 0, movementScanCodes: Array(8).fill(0), useJoystick: 1 }, true,
    );
    await servePackage(page, fixture);
    await page.goto(`/packages/runner-web/app/index.html?package=fixtures/packages/${fixture.name}`);
    await page.waitForFunction(() => (window.__live?.tick ?? 0) >= 8);
    await page.evaluate(() => {
      type Probe = Window & {
        __session?: {
          engine: {
            gamepadPolicy(): { file: string } | null;
            advance(...args: unknown[]): { consumed: readonly { event: { kind: string; devices?: readonly { device: number }[] } }[] };
          };
        };
        __replacementPadSample?: boolean;
      };
      const probe = window as Probe;
      const engine = probe.__session?.engine;
      if (engine === undefined) throw new Error("live engine did not initialize");
      const advance = engine.advance.bind(engine);
      engine.advance = (...args) => {
        const report = advance(...args);
        if (engine.gamepadPolicy()?.file === "controller.gam" && report.consumed.some(({ event }) =>
          event.kind === "host.gamepads" && event.devices?.some(({ device }) => device === 0))) {
          probe.__replacementPadSample = true;
        }
        return report;
      };
    });
    await page.keyboard.press("q");
    await page.waitForFunction(() => window.__live?.board != null &&
      (window as Window & { __replacementPadSample?: boolean }).__replacementPadSample === true);
  });

  for (const controller of ["a stationary pad", "no connected pad", "no host API"] as const) {
    test(`MainFile enables controller policy with ${controller}`, async ({ page }) => {
      await page.addInitScript((controller) => {
        const pad = {
          id: "stationary controller", index: 0, connected: true, mapping: "standard",
          axes: [1, 0], buttons: Array.from({ length: 17 }, () => ({ pressed: false })),
        };
        Object.defineProperty(navigator, "getGamepads", { configurable: true, value: controller === "no host API" ? undefined : () => controller === "a stationary pad" ? [pad] : [] });
      }, controller);
      const fixture = packageWithoutStartupProgram(
        "controller-switch.tpk", undefined, 'wait()\nmainfile("controller.gam")\nend()',
        { movementControls: 0, movementScanCodes: Array(8).fill(0), useJoystick: 0 }, true,
      );
      await servePackage(page, fixture);
      await page.goto(`/packages/runner-web/app/index.html?package=fixtures/packages/${fixture.name}`);
      await page.waitForFunction(() => (window.__live?.tick ?? 0) >= 8);
      expect(await page.evaluate(() => window.__live?.diagnostics?.some(({ code }) => code === "input.gamepad-api-unavailable"))).toBeFalsy();
      // This full-player proof takes several seconds because it starts, reloads, and advances a real browser session.
      // Service workers are blocked for this group so they cannot bypass the generated package's Playwright routes.
      await page.reload();
      await page.waitForFunction(() => (window.__live?.tick ?? 0) >= 8);
      expect(await page.evaluate(() => window.__live?.diagnostics?.some(({ code }) => code === "input.gamepad-api-unavailable"))).toBeFalsy();

      await page.keyboard.press("q");
      if (controller === "a stationary pad") {
        await page.waitForFunction(() => window.__live?.board != null && window.__live.player != null);
        const start = await page.evaluate(() => window.__live!.player!.x);
        await page.waitForFunction((x) => (window.__live?.player?.x ?? 0) >= x + 32, start);
      } else if (controller === "no connected pad") {
        await page.waitForFunction(() => window.__live?.board != null);
        expect(await page.evaluate(() => window.__live?.diagnostics?.some(({ code }) => code === "input.gamepad-api-unavailable"))).toBeFalsy();
      } else {
        await page.waitForFunction(() => window.__live?.diagnostics?.some(({ code, file }) =>
          code === "input.gamepad-api-unavailable" && file === "controller.gam"));
      }
    });
  }
});

// Full integration proof: a service worker must install and control a real package on the next launch.
test("controller policy survives a service-worker-controlled player reload", async ({ page }) => {
  await page.addInitScript(() => {
    Object.defineProperty(navigator, "getGamepads", { configurable: true, value: () => [] });
  });
  const fixture = packageWithoutStartupProgram(
    `controller-reload-${randomUUID()}.tpk`, undefined, 'wait()\nmainfile("controller.gam")\nend()',
    { movementControls: 0, movementScanCodes: Array(8).fill(0), useJoystick: 0 }, true,
  );
  const packagePath = resolve("fixtures/packages", fixture.name);
  const descriptorPath = `${packagePath}.json`;
  writeFileSync(packagePath, fixture.packageBytes);
  try {
    writeFileSync(descriptorPath, JSON.stringify(fixture.descriptor));
    await page.goto(`/packages/runner-web/app/index.html?package=fixtures/packages/${fixture.name}`);
    await page.waitForFunction(() => (window.__live?.tick ?? 0) >= 8);
    await page.evaluate(async () => { await navigator.serviceWorker.ready; });
    await page.reload();
    await page.waitForFunction(() => navigator.serviceWorker.controller !== null && (window.__live?.tick ?? 0) >= 8);
    expect(await page.evaluate(() => window.__live?.diagnostics?.some(({ code }) => code === "input.gamepad-api-unavailable"))).toBeFalsy();
    await page.keyboard.press("q");
    await page.waitForFunction(() => {
      const probe = window as Window & { __session?: { engine: { gamepadPolicy(): { file: string } | null } } };
      return probe.__session?.engine.gamepadPolicy()?.file === "controller.gam";
    });
    expect(await page.evaluate(() => window.__live?.diagnostics?.some(({ code }) => code === "input.gamepad-api-unavailable"))).toBeFalsy();
  } finally {
    unlinkSync(packagePath);
    try { unlinkSync(descriptorPath); } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
    }
  }
});

test("live session flushes GPU surface cache after loading a same-id/revision save", async ({ page }) => {
  const script = [
    "rendernow(1)",
    "screen = cnvrendernow",
    "colorrgb(255, 0, 0)",
    "fillrect(0, 0, 640, 480, screen)",
    'Save("slot")',
    "wait()",
    'Load("slot")',
    "end()",
  ].join("\n");
  const fixture = packageWithoutStartupProgram("surface-restore-cache.tpk", undefined, script);
  await servePackage(page, fixture);
  await page.goto(`/packages/runner-web/app/index.html?package=fixtures/packages/${fixture.name}`);
  await page.waitForFunction(() => (window.__session?.tick() ?? 0) > 10 || window.__live?.error !== undefined, undefined, { timeout: 45_000 });
  const saveState = await page.evaluate(async () => {
    const session = window.__session!;
    const host = window.__blobHost!;
    return { tick: session.tick(), live: window.__live, paths: await host.list("saves", session.gameId) };
  });
  const savePath = saveState.paths.find((path) => path.toLowerCase().includes("slot"));
  if (savePath === undefined) throw new Error(`startup did not save the collision fixture: ${JSON.stringify(saveState)}`);
  const saved = await page.evaluate(async (path) => {
    const session = window.__session!;
    const host = window.__blobHost!;
    const bytes = await host.read("saves", session.gameId, path);
    if (bytes === null) throw new Error("saved surface snapshot is absent");
    const engine = session.engine;
    const command = engine.drawList().commands.find((entry) =>
      entry.kind === "blit" && typeof entry.source === "object" && entry.source !== null && "surface" in entry.source);
    if (command === undefined || command.kind !== "blit" || !("surface" in command.source)) {
      throw new Error("startup did not publish a surface-backed draw command");
    }
    const source = command.source;
    const state = JSON.parse(new TextDecoder().decode(bytes)) as {
      surfaces?: { entries?: Record<string, { rev: number; bitmap: { w: number; h: number; b64: string } }> };
    };
    const surface = state.surfaces?.entries?.[String(source.surface)];
    if (surface === undefined || surface.rev !== source.rev) {
      throw new Error(`save and live draw disagree on surface revision ${String(source.surface)}@${source.rev}`);
    }
    const binary = atob(surface.bitmap.b64);
    const rgba = new Uint8Array(binary.length);
    for (let index = 0; index < rgba.length; index += 4) {
      rgba[index] = 0;
      rgba[index + 1] = 255;
      rgba[index + 2] = 0;
      rgba[index + 3] = 255;
    }
    let encoded = "";
    for (const byte of rgba) encoded += String.fromCharCode(byte);
    surface.bitmap.b64 = btoa(encoded);
    const changed = new TextEncoder().encode(JSON.stringify(state));
    const read = host.read.bind(host);
    let matchingReads = 0;
    host.read = async (area, gameId, requestedPath) => {
      const result = await read(area, gameId, requestedPath);
      if (area === "saves" && gameId === session.gameId && requestedPath === path && result !== null) {
        matchingReads += 1;
        return changed;
      }
      return result;
    };
    Object.assign(window, { __surfaceRestoreReadCount: () => matchingReads });
    return { surfaceId: String(source.surface), revision: source.rev, epoch: engine.surfaceCacheEpoch(), savedBytes: bytes.length };
  }, savePath);
  expect(saved.savedBytes).toBeGreaterThan(0);
  const initialRed = await page.waitForFunction(() => {
    const canvas = document.querySelector<HTMLCanvasElement>("#screen");
    const gl = canvas?.getContext("webgl2");
    if (canvas === null || canvas === undefined || gl === null || gl === undefined) return false;
    const pixels = new Uint8Array(gl.drawingBufferWidth * gl.drawingBufferHeight * 4);
    gl.readPixels(0, 0, gl.drawingBufferWidth, gl.drawingBufferHeight, gl.RGBA, gl.UNSIGNED_BYTE, pixels);
    let red = 0;
    for (let index = 0; index < pixels.length; index += 4) {
      if (pixels[index]! > pixels[index + 1]! * 2 && pixels[index]! > 80) red += 1;
    }
    return red > 1_000 ? red : false;
  }, undefined, { timeout: 45_000 }).then((handle) => handle.jsonValue());
  expect(initialRed).toBeGreaterThan(1_000);

  await page.locator("#screen").focus();
  await page.keyboard.press("Enter");
  await page.waitForFunction((before) => {
    const session = window.__session;
    return session !== undefined && session.engine.surfaceCacheEpoch() > before.epoch;
  }, saved, { timeout: 45_000 });
  const restored = await page.waitForFunction((before) => {
    const session = window.__session;
    const canvas = document.querySelector<HTMLCanvasElement>("#screen");
    const gl = canvas?.getContext("webgl2");
    if (session === undefined || canvas === null || gl === null || gl === undefined) return false;
    const list = session.engine.drawList();
    const sameSurface = list.commands.some((command) =>
      command.kind === "blit" && typeof command.source === "object" && command.source !== null &&
      "surface" in command.source && String(command.source.surface) === before.surfaceId && command.source.rev === before.revision);
    const pixels = new Uint8Array(gl.drawingBufferWidth * gl.drawingBufferHeight * 4);
    gl.readPixels(0, 0, gl.drawingBufferWidth, gl.drawingBufferHeight, gl.RGBA, gl.UNSIGNED_BYTE, pixels);
    let green = 0;
    let red = 0;
    for (let index = 0; index < pixels.length; index += 4) {
      if (pixels[index + 1]! > pixels[index]! * 2 && pixels[index + 1]! > 80) green += 1;
      if (pixels[index]! > pixels[index + 1]! * 2 && pixels[index]! > 80) red += 1;
    }
    return sameSurface && green > 1_000 && green > red ? { sameSurface, green, red, epoch: session.engine.surfaceCacheEpoch() } : false;
  }, saved, { timeout: 45_000 }).then((handle) => handle.jsonValue());
  expect(restored.sameSurface).toBe(true);
  expect(restored.green).toBeGreaterThan(1_000);
  expect(restored.green).toBeGreaterThan(restored.red);
  expect(restored.epoch).toBeGreaterThan(saved.epoch);
  const readCount = await page.evaluate(() =>
    (window as Window & { __surfaceRestoreReadCount?: () => number }).__surfaceRestoreReadCount?.() ?? 0);
  expect(readCount).toBeGreaterThan(0);
});

test("web runner consumes resize and device transitions and dispatches normalized script events", async ({ page }) => {
  await page.addInitScript(() => {
    let connected = false;
    const pad = {
      id: "host transition proof", index: 0, connected: true, mapping: "standard",
      axes: [0, 0], buttons: Array.from({ length: 17 }, () => ({ pressed: false, touched: false, value: 0 })), timestamp: 0,
    };
    Object.defineProperty(navigator, "getGamepads", { configurable: true, value: () => connected ? [pad] : [] });
    (window as Window & { __setHostTestGamepad?: (value: boolean) => void }).__setHostTestGamepad = (value) => { connected = value; };
  });
  const script = `
viewportResizeCount = 0
connectedCount = 0
disconnectedCount = 0
on(game, "viewportResized", (event) => {
  leftMargin = marginWidth("left")
  topInset = safeAreaInset("top")
  rightInset = safeAreaInset("right")
  bottomInset = safeAreaInset("bottom")
  leftInset = safeAreaInset("left")
  if (leftMargin == event.detail.marginLeft && leftMargin == 180 && topInset == event.detail.safeAreaTop && rightInset == event.detail.safeAreaRight && bottomInset == event.detail.safeAreaBottom && leftInset == event.detail.safeAreaLeft) {
    viewportResizeCount = viewportResizeCount + 1
    send("start.brd", 128, 128, 1)
  }
})
on(game, "device.connected", (event) => {
  if (event.detail.type == "gamepad") {
    connectedCount = connectedCount + 1
    send("start.brd", 192, 160, 1)
  }
})
on(game, "device.disconnected", (event) => {
  if (event.detail.type == "gamepad") {
    disconnectedCount = disconnectedCount + 1
    send("start.brd", 224, 160, 1)
  }
})
`;
  const fixture = packageWithoutStartupProgram("host-metrics.tpk", undefined, script);
  await servePackage(page, fixture);
  await page.goto(`/packages/runner-web/app/index.html?package=fixtures/packages/${fixture.name}`);
  await page.waitForFunction(() => window.__session !== undefined && window.__live !== undefined, undefined, { timeout: 45_000 });
  const initial = await page.evaluate(() => {
    type Consumed = { tick: number; event: { kind: string; connected?: boolean; geometry?: { content: { width: number; height: number }; game: { x: number; y: number; width: number; height: number }; safeArea: object } } };
    type Session = {
      hostState: { geometry: { content: { width: number; height: number }; game: { x: number; y: number; width: number; height: number }; safeArea: object } } | null;
      engine: object;
      tick: () => number;
      advance: (ticks: number, inputs?: readonly unknown[]) => Promise<unknown>;
    };
    type Probe = Window & {
      __session?: Session;
      __hostConsumed?: Consumed[];
      __heldTick?: number;
      __releaseHeldAdvance?: () => void;
    };
    const probe = window as Probe;
    const session = probe.__session;
    if (session === undefined || session.hostState === null) throw new Error("host geometry was not initialized");
    const engine = session.engine as { advance: (ticks: number, inputs: readonly unknown[]) => { consumed: readonly Consumed[] } };
    const advanceEngine = engine.advance.bind(engine);
    engine.advance = (ticks, inputs) => {
      const report = advanceEngine(ticks, inputs);
      probe.__hostConsumed = [...(probe.__hostConsumed ?? []), ...report.consumed];
      return report;
    };
    const advanceSession = session.advance.bind(session);
    let holdNextAdvance = true;
    session.advance = (ticks, inputs) => {
      if (!holdNextAdvance) return advanceSession(ticks, inputs);
      holdNextAdvance = false;
      probe.__heldTick = session.tick();
      return new Promise((resolve, reject) => {
        probe.__releaseHeldAdvance = () => {
          void advanceSession(ticks + 8, inputs).then(resolve, reject);
        };
      });
    };
    return session.hostState.geometry;
  });
  await page.waitForFunction(() => (window as Window & { __releaseHeldAdvance?: () => void }).__releaseHeldAdvance !== undefined, undefined, { timeout: 15_000 });
  const heldTick = await page.evaluate(() => (window as Window & { __heldTick?: number }).__heldTick ?? -1);
  await page.setViewportSize({ width: 390, height: 844 });
  await page.evaluate(() => {
    (window as Window & { __setHostTestGamepad?: (value: boolean) => void }).__setHostTestGamepad?.(true);
    const event = new Event("gamepadconnected");
    Object.defineProperty(event, "gamepad", { value: { index: 0 } });
    window.dispatchEvent(event);
  });
  await page.evaluate(() => (window as Window & { __releaseHeldAdvance?: () => void }).__releaseHeldAdvance?.());

  await page.waitForFunction(() => {
    const records = (window as Window & { __hostConsumed?: readonly { tick: number; event: { kind: string; connected?: boolean } }[] }).__hostConsumed;
    return records?.some((record) => record.event.kind === "gamepad" && record.event.connected === true) === true;
  }, undefined, { timeout: 15_000 });

  await page.waitForFunction(() => {
    const records = (window as Window & { __hostConsumed?: readonly { event: { kind: string; geometry?: { content: { width: number } } } }[] }).__hostConsumed;
    return records?.some((record) => record.event.kind === "host.display" && record.event.geometry?.content.width === 390) === true;
  }, undefined, { timeout: 15_000 });
  const deferredHostTicks = await page.evaluate(() => {
    const records = (window as Window & { __hostConsumed?: readonly { tick: number; event: { kind: string; connected?: boolean; geometry?: { content: { width: number } } } }[] }).__hostConsumed ?? [];
    return records.filter((record) => (record.event.kind === "gamepad" && record.event.connected === true) || (record.event.kind === "host.display" && record.event.geometry?.content.width === 390)).map((record) => record.tick);
  });
  expect(heldTick).toBeGreaterThanOrEqual(0);
  expect(deferredHostTicks.length).toBeGreaterThanOrEqual(2);
  expect(deferredHostTicks.every((tick) => tick > heldTick)).toBe(true);
  await page.waitForFunction(() => (window.__live?.player?.x ?? 0) === 192, undefined, { timeout: 15_000 });
  const narrow = await page.evaluate(() => {
    const stage = document.querySelector<HTMLElement>("#stage")!;
    const canvas = document.querySelector<HTMLCanvasElement>("#screen")!;
    return {
      stageWidth: stage.getBoundingClientRect().width,
      canvasWidth: canvas.getBoundingClientRect().width,
      viewportWidth: document.documentElement.clientWidth,
      scrollWidth: document.documentElement.scrollWidth,
    };
  });
  expect(narrow.stageWidth).toBeLessThanOrEqual(390);
  expect(narrow.canvasWidth).toBeLessThanOrEqual(narrow.stageWidth);
  expect(narrow.scrollWidth).toBeLessThanOrEqual(narrow.viewportWidth);
  const longReport = await page.evaluate(() => {
    const report = document.querySelector<HTMLElement>("#report")!;
    const previous = report.textContent;
    report.textContent = "x".repeat(90);
    const measured = { stage: document.querySelector<HTMLElement>("#stage")!.getBoundingClientRect().width, scroll: document.documentElement.scrollWidth };
    report.textContent = previous;
    return measured;
  });
  expect(longReport.stage).toBeLessThanOrEqual(390);
  expect(longReport.scroll).toBeLessThanOrEqual(390);

  await page.evaluate(() => { document.querySelector<HTMLElement>("#stage")!.style.display = "none"; });
  await page.waitForTimeout(100);
  const hidden = await page.evaluate(() => ({
    hostDisplayCount: (window as Window & { __hostConsumed?: readonly { event: { kind: string; geometry?: { content: { width: number; height: number } } } }[] }).__hostConsumed?.filter((record) => record.event.kind === "host.display" && record.event.geometry?.content.width === 0).length ?? 0,
    error: window.__live?.error,
  }));
  expect(hidden.hostDisplayCount).toBe(0);
  expect(hidden.error).toBeUndefined();
  await page.evaluate(() => { document.querySelector<HTMLElement>("#stage")!.style.display = ""; });

  await page.setViewportSize({ width: 1000, height: 800 });
  await page.waitForFunction(() => {
    const records = (window as Window & { __hostConsumed?: readonly { event: { kind: string; geometry?: { content: { width: number } } } }[] }).__hostConsumed;
    return records?.some((record) => record.event.kind === "host.display" && record.event.geometry?.content.width === 1000) === true;
  }, undefined, { timeout: 15_000 });
  await page.waitForFunction(() => (window.__live?.player?.x ?? 0) === 128, undefined, { timeout: 15_000 });
  const resized = await page.evaluate(() => {
    type Probe = Window & {
      __hostConsumed?: readonly { tick: number; event: { kind: string; geometry?: { content: { width: number; height: number }; game: { x: number; y: number; width: number; height: number }; safeArea: object } } }[];
      viewportResizeCount?: number;
    };
    const probe = window as Probe;
    const event = probe.__hostConsumed?.filter((record) => record.event.kind === "host.display" && record.event.geometry?.content.width === 1000).at(-1);
    return { event, marginWidth: Math.floor((event?.event.geometry?.game.x ?? 0) / ((event?.event.geometry?.game.width ?? 640) / 640)), player: window.__live?.player };
  });
  expect(resized.event).toBeDefined();
  expect(resized.event?.tick).toBeGreaterThan(0);
  expect(resized.event?.event.geometry?.content.width).toBe(1000);
  expect(resized.marginWidth).toBe(180);
  expect(resized.player).toEqual({ x: 128, y: 128 });
  expect(resized.event?.event.geometry?.content.width).not.toBe(initial.content.width);

  await page.evaluate(() => {
    (window as Window & { __setHostTestGamepad?: (value: boolean) => void }).__setHostTestGamepad?.(false);
    const event = new Event("gamepaddisconnected");
    Object.defineProperty(event, "gamepad", { value: { index: 0 } });
    window.dispatchEvent(event);
  });
  await page.waitForFunction(() => (window.__live?.player?.x ?? 0) === 224, undefined, { timeout: 15_000 });
  const transitions = await page.evaluate(() => (window as Window & {
    __hostConsumed?: readonly { tick: number; event: { kind: string; connected?: boolean } }[];
  }).__hostConsumed?.filter((record) => record.event.kind === "gamepad") ?? []);
  expect(transitions.some((record) => record.event.connected === true && record.tick > 0)).toBe(true);
  expect(transitions.some((record) => record.event.connected === false && record.tick > 0)).toBe(true);
  await page.keyboard.press("Shift");
  await page.waitForFunction(() => {
    const records = (window as Window & { __hostConsumed?: readonly { event: { kind: string; features?: { keyboard: boolean } } }[] }).__hostConsumed ?? [];
    return records.some((record) => record.event.kind === "host.features" && record.event.features?.keyboard === true);
  }, undefined, { timeout: 15_000 });
});

test("live standard gamepad input drives the title action and gameplay movement", async ({ page }) => {
  await page.addInitScript(() => {
    const axes = [0, 0];
    const buttons = Array.from({ length: 17 }, () => ({ pressed: false, touched: false, value: 0 }));
    const gamepad = { id: "standard input proof", index: 0, connected: true, mapping: "standard", axes, buttons, timestamp: 0 };
    Object.defineProperty(navigator, "getGamepads", { configurable: true, value: () => [gamepad] });
    (window as Window & { __setGamepad?: (axisX: number, buttonA: boolean) => void }).__setGamepad = (axisX, buttonA) => {
      axes[0] = axisX;
      buttons[0]!.pressed = buttonA;
      buttons[0]!.value = buttonA ? 1 : 0;
      gamepad.timestamp += 1;
    };
  });
  await page.goto("/packages/runner-web/app/index.html?package=fixtures/packages/demo.tpk");
  await page.waitForFunction(() => window.__live !== undefined && window.__live.tick > 30, undefined, { timeout: 45_000 });
  await page.evaluate(() => {
    type Consumed = { tick: number; event: { kind: string; connected?: boolean; axes?: { x: number; y: number }; buttons?: number } };
    type Probe = Window & {
      __session?: { engine: { advance: (ticks: number, inputs: readonly unknown[]) => { consumed: readonly Consumed[] } } };
      __gamepadConsumed?: Consumed[];
    };
    const probe = window as Probe;
    const engine = probe.__session?.engine;
    if (engine === undefined) throw new Error("live engine was not initialized");
    const advance = engine.advance.bind(engine);
    engine.advance = (ticks, inputs) => {
      const report = advance(ticks, inputs);
      probe.__gamepadConsumed = [...(probe.__gamepadConsumed ?? []), ...report.consumed.filter(({ event }) => event.kind === "gamepad")];
      return report;
    };
  });

  for (let index = 0; index < 3; index += 1) {
    for (const pressed of [true, false]) {
      const offset = await page.evaluate((buttonA) => {
        const target = window as Window & {
          __gamepadConsumed?: readonly unknown[];
          __setGamepad?: (axisX: number, buttonA: boolean) => void;
        };
        if (target.__setGamepad === undefined) throw new Error("gamepad test control is unavailable");
        const consumed = target.__gamepadConsumed?.length ?? 0;
        target.__setGamepad(0, buttonA);
        return consumed;
      }, pressed);
      await page.waitForFunction(({ offset, buttons }) =>
        (window as Window & { __gamepadConsumed?: readonly { event: { buttons?: number } }[] })
          .__gamepadConsumed?.slice(offset).some((input) => input.event.buttons === buttons) === true,
      { offset, buttons: pressed ? 1 : 0 }, { timeout: 15_000 });
    }
  }
  await page.waitForFunction(() => window.__live?.board !== null && window.__live?.board !== undefined, undefined, { timeout: 45_000 });
  const initial = await page.evaluate(() => window.__live as LiveReport);
  expect(initial.player).not.toBeNull();
  if (initial.player === null) throw new Error("live player did not reach gameplay");

  const beforeMovement = await page.evaluate(() => {
    const target = window as Window & {
      __gamepadConsumed?: readonly unknown[];
      __setGamepad?: (axisX: number, buttonA: boolean) => void;
    };
    const boundary = { tick: window.__session?.tick() ?? 0, consumed: target.__gamepadConsumed?.length ?? 0 };
    target.__setGamepad?.(1, false);
    return boundary;
  });
  await page.waitForFunction(({ x, y }) => {
    const player = window.__live?.player;
    return player !== null && player !== undefined && player.x >= x + 32 && player.y === y;
  }, initial.player, { timeout: 15_000 });
  await page.evaluate(() => (window as Window & { __setGamepad?: (axisX: number, buttonA: boolean) => void }).__setGamepad?.(0, false));
  await page.waitForFunction(({ tick, consumed }) =>
    // The next advance consumes AT the current tick. The log offset proves this is a new sample, not an older hold.
    (window as Window & { __gamepadConsumed?: readonly { tick: number; event: { axes?: { x: number } } }[] }).__gamepadConsumed?.slice(consumed).some((input) => input.tick >= tick && input.event.axes?.x === 1000) === true,
  beforeMovement, { timeout: 15_000 });
  const result = await page.evaluate(() => ({
    live: window.__live as LiveReport,
    inputs: (window as Window & { __gamepadConsumed?: readonly { tick: number; event: { connected?: boolean; axes?: { x: number }; buttons?: number } }[] }).__gamepadConsumed ?? [],
  }));
  expect(result.live.error).toBeUndefined();
  expect(result.live.player?.x).toBeGreaterThanOrEqual(initial.player.x + 32);
  expect(result.inputs.some(({ event }) => event.buttons === 1)).toBe(true);
  expect(result.inputs.some(({ event }) => event.axes?.x === 1000)).toBe(true);
  expect(result.inputs.every(({ tick }) => tick >= 0)).toBe(true);
});

test("an interactive package with an initial character and no start-up program reaches its board", async ({ page }) => {

  const fixture = packageWithoutStartupProgram("empty-startup.tpk");
  await servePackage(page, fixture);
  await page.goto(`/packages/runner-web/app/index.html?package=fixtures/packages/${fixture.name}`);
  await page.waitForFunction(() => window.__live !== undefined, undefined, { timeout: 45_000 });
  await page.waitForFunction(() => (window.__live?.tick ?? 0) > 0 || window.__live?.error !== undefined, undefined, { timeout: 45_000 });
  const live = await page.evaluate(() => window.__live as LiveReport);
  expect(live.error).toBeUndefined();
  // A refused presence check stops the engine during boot, which runs no ticks and reports no player, so ticks
  // advancing with a selected player is this package reaching its initial board with only E-02's initial character.
  expect(live.tick).toBeGreaterThan(0);
  expect(live.player).not.toBeNull();
});

test("focus loss pauses live ticks and focus gain resumes them", async ({ page }) => {
  await page.goto("/packages/runner-web/app/index.html?package=fixtures/packages/demo.tpk");
  await page.waitForFunction(() => window.__live !== undefined && window.__live.tick > 30, undefined, { timeout: 45_000 });
  await page.evaluate(() => window.dispatchEvent(new Event("blur")));
  await page.waitForTimeout(500);
  const pausedTick = await page.evaluate(() => window.__live?.tick ?? -1);
  await page.waitForTimeout(250);
  expect(await page.evaluate(() => window.__live?.tick ?? -2)).toBe(pausedTick);
  await page.evaluate(() => window.dispatchEvent(new Event("focus")));
  await page.waitForFunction((tick) => (window.__live?.tick ?? -1) > tick, pausedTick, { timeout: 5_000 });
});


test("a game that loses focus while a save loads stays paused until focus returns (#5330)", async ({ page }) => {
  const script = ['Save("slot")', "wait()", 'Load("slot")', "end()"].join("\n");
  const fixture = packageWithoutStartupProgram("focus-during-load.tpk", undefined, script);
  await servePackage(page, fixture);
  await page.goto(`/packages/runner-web/app/index.html?package=fixtures/packages/${fixture.name}`);
  await page.waitForFunction(() => (window.__session?.tick() ?? 0) > 10 || window.__live?.error !== undefined, undefined, { timeout: 45_000 });
  // The window loses focus while the save's bytes are on their way.
  await page.evaluate(() => {
    const host = window.__blobHost!;
    const read = host.read.bind(host);
    host.read = async (area, gameId, path) => {
      const bytes = await read(area, gameId, path);
      window.dispatchEvent(new Event("blur"));
      Object.assign(window, { __loadedWhileBlurred: bytes !== null });
      return bytes;
    };
  });
  const before = await page.evaluate(() => window.__session!.tick());
  await page.locator("#screen").focus();
  await page.keyboard.press("Enter");
  await page.waitForFunction(() => (window as Window & { __loadedWhileBlurred?: boolean }).__loadedWhileBlurred === true, undefined, { timeout: 45_000 });
  // The save was made earlier, so loading it moves the tick back.
  const paused = await page.waitForFunction((tick) => {
    const now = window.__session!.tick();
    return now < tick ? { tick: now } : false;
  }, before, { timeout: 45_000 }).then(async (handle) => (await handle.jsonValue() as { tick: number }).tick);
  const later = await page.evaluate(async () => {
    for (let frame = 0; frame < 20; frame += 1) await new Promise(requestAnimationFrame);
    return window.__session!.tick();
  });
  expect(later).toBe(paused);
  await page.evaluate(() => window.dispatchEvent(new Event("focus")));
  await page.waitForFunction((tick) => window.__session!.tick() > tick, paused, { timeout: 5_000 });
});

test("web live player cancels a departed primary pointer and suppresses it on re-entry", async ({ page }) => {
  await page.goto("/packages/runner-web/app/index.html?package=fixtures/packages/demo.tpk");
  await page.waitForFunction(() => window.__live !== undefined && window.__live.tick > 30, undefined, { timeout: 45_000 });
  await page.evaluate(() => {
    const hostWindow = window as Window & {
      __session?: {
        advance: (ticks: number, inputs?: readonly { readonly tick: number; readonly event: { readonly kind: string; readonly buttons?: number } }[]) => Promise<void>;
        capturedPointerInputs?: { readonly kind: string; readonly buttons?: number }[];
      };
    };
    const session = hostWindow.__session;
    if (session === undefined) throw new Error("live session is not exposed");
    const advance = session.advance.bind(session);
    session.capturedPointerInputs = [];
    session.advance = (ticks, inputs) => {
      session.capturedPointerInputs?.push(...(inputs ?? []).flatMap(({ event }) =>
        event.kind === "pointer" || event.kind === "pointer.cancel" ? [event] : [],
      ));
      return advance(ticks, inputs);
    };
  });
  const box = await page.locator("#screen").boundingBox();
  if (box === null) throw new Error("live canvas has no layout box");
  const x = box.x + Math.min(30, box.width / 2);
  const y = box.y + Math.min(30, box.height / 2);
  await page.mouse.move(x, y);
  await page.mouse.down({ button: "left" });
  await page.mouse.down({ button: "right" });
  await page.mouse.move(box.x + box.width + 20, y);
  await page.mouse.move(x, y);
  await page.waitForTimeout(100);
  const mouseRouted = await page.evaluate(() => (window as Window & {
    __session?: { capturedPointerInputs?: { readonly kind: string; readonly buttons?: number }[] };
  }).__session?.capturedPointerInputs ?? []);
  const mouseCancel = mouseRouted.findIndex((event) => event.kind === "pointer.cancel");
  expect(mouseCancel).toBeGreaterThanOrEqual(0);
  const afterMouseCancel = mouseRouted.slice(mouseCancel + 1).filter((event) => event.kind === "pointer");
  expect(afterMouseCancel.some((event) => ((event.buttons ?? 0) & 1) === 0)).toBe(true);
  expect(afterMouseCancel.some((event) => ((event.buttons ?? 0) & 2) !== 0)).toBe(true);
  await page.mouse.up({ button: "left" });
  await page.mouse.up({ button: "right" });
  const beforeChord = await page.evaluate(() => (window as Window & {
    __session?: { capturedPointerInputs?: { readonly kind: string; readonly buttons?: number }[] };
  }).__session?.capturedPointerInputs?.length ?? 0);
  await page.mouse.down({ button: "right" });
  await page.mouse.down({ button: "left" });
  await page.waitForTimeout(100);
  const afterChord = await page.evaluate(() => (window as Window & {
    __session?: { capturedPointerInputs?: { readonly kind: string; readonly buttons?: number }[] };
  }).__session?.capturedPointerInputs ?? []);
  expect(afterChord.slice(beforeChord).some((event) => event.kind === "pointer" && ((event.buttons ?? 0) & 3) === 3)).toBe(true);
  await page.mouse.up({ button: "left" });
  await page.mouse.up({ button: "right" });
  const beforeFreshClick = await page.evaluate(() => (window as Window & {
    __session?: { capturedPointerInputs?: { readonly kind: string; readonly buttons?: number }[] };
  }).__session?.capturedPointerInputs?.length ?? 0);
  await page.mouse.click(x, y);
  await page.waitForTimeout(100);
  const afterFreshClick = await page.evaluate(() => (window as Window & {
    __session?: { capturedPointerInputs?: { readonly kind: string; readonly buttons?: number }[] };
  }).__session?.capturedPointerInputs ?? []);
  const freshClickEvents = afterFreshClick.slice(beforeFreshClick).filter((event) => event.kind === "pointer");
  const freshClickDown = freshClickEvents.findIndex((event) => ((event.buttons ?? 0) & 1) !== 0);
  expect(freshClickDown).toBeGreaterThanOrEqual(0);
  expect(freshClickEvents.slice(freshClickDown + 1).some((event) => ((event.buttons ?? 0) & 1) === 0)).toBe(true);
  const beforeSynthetic = await page.evaluate(() => (window as Window & {
    __session?: { capturedPointerInputs?: { readonly kind: string; readonly buttons?: number }[] };
  }).__session?.capturedPointerInputs?.length ?? 0);

  await page.evaluate(() => {
    const canvas = document.querySelector<HTMLCanvasElement>("#screen");
    if (canvas === null) throw new Error("live canvas is absent");
    const rect = canvas.getBoundingClientRect();
    const clientX = rect.left + rect.width / 2;
    const clientY = rect.top + rect.height / 2;
    const send = (type: string, pointerId: number, x: number, buttons: number, button = 0, pointerType = "touch"): void => {
      canvas.dispatchEvent(new PointerEvent(type, {
        bubbles: true,
        pointerId,
        pointerType,
        button,
        buttons,
        clientX: x,
        clientY,
      }));
    };
    send("pointerdown", 41, clientX, 1);
    send("pointermove", 41, clientX, 3);
    // Captured touch moves outside, releasing the secondary button without an out-of-bounds click.
    send("pointermove", 41, rect.right + 10, 1);
    send("pointermove", 41, clientX, 1);
    send("pointerup", 41, clientX, 0);

    // A chord move from the mouse has primary set without a primary pointerdown.
    send("pointerdown", 51, clientX, 2, 2, "mouse");
    send("pointermove", 51, clientX, 3, 0, "mouse");
    send("pointerdown", 52, clientX, 1, 0);
    send("pointerup", 52, clientX, 0, 0);
    send("pointermove", 51, clientX, 1);
    // Release outside without an intervening move; the held primary must still be canceled.
    send("pointerup", 51, rect.right + 10, 0, 0);
    send("pointerdown", 61, clientX, 1, 0);
    send("pointerdown", 62, clientX, 1, 0);
    send("pointercancel", 62, clientX, 0, 0);
    send("pointermove", 61, clientX, 1);
    send("pointerup", 61, clientX, 0, 0);
    // A pen barrel button followed by the tip may report the primary transition as pointermove too.
    send("pointerdown", 81, clientX, 2, 2, "pen");
    send("pointermove", 81, clientX, 3, 0, "pen");
    send("pointerup", 81, clientX, 0, 0, "pen");
  });
  await page.waitForTimeout(100);
  const routed = await page.evaluate(() => (window as Window & {
    __session?: { capturedPointerInputs?: { readonly kind: string; readonly buttons?: number }[] };
  }).__session?.capturedPointerInputs ?? []);
  const syntheticRouted = routed.slice(beforeSynthetic);
  expect(syntheticRouted.filter((event) => event.kind === "pointer.cancel")).toHaveLength(2);
  const touchMoveCancel = syntheticRouted.findIndex((event) => event.kind === "pointer.cancel");
  expect(touchMoveCancel).toBeGreaterThanOrEqual(0);
  expect(syntheticRouted[touchMoveCancel + 1]?.kind).toBe("pointer");
  expect(syntheticRouted[touchMoveCancel + 1]?.buttons).toBe(0);
  expect(syntheticRouted.some((event) => event.kind === "pointer" && ((event.buttons ?? 0) & 3) === 3)).toBe(true);
  expect(syntheticRouted.some((event) => event.kind === "pointer" && (event.buttons ?? 0) === 1)).toBe(true);
  expect(syntheticRouted.filter((event) => event.kind === "pointer").slice(-3).map((event) => event.buttons)).toEqual([2, 3, 0]);
  const beforeForeign = await page.evaluate(() => (window as Window & {
    __session?: { capturedPointerInputs?: { readonly kind: string; readonly buttons?: number }[] };
  }).__session?.capturedPointerInputs?.length ?? 0);
  await page.evaluate(() => {
    const canvas = document.querySelector<HTMLCanvasElement>("#screen");
    if (canvas === null) throw new Error("live canvas is absent");
    const rect = canvas.getBoundingClientRect();
    const y = rect.top + rect.height / 2;
    const send = (pointerId: number, x: number, buttons: number): void => {
      canvas.dispatchEvent(new PointerEvent("pointermove", {
        bubbles: true,
        pointerId,
        pointerType: "touch",
        buttons,
        clientX: x,
        clientY: y,
      }));
    };
    canvas.dispatchEvent(new PointerEvent("pointerdown", {
      bubbles: true,
      pointerId: 71,
      pointerType: "touch",
      button: 0,
      buttons: 3,
      clientX: rect.left + rect.width / 2,
      clientY: y,
    }));
    send(72, rect.right + 10, 0);
  });
  await page.waitForTimeout(100);
  const afterForeign = await page.evaluate(() => (window as Window & {
    __session?: { capturedPointerInputs?: { readonly kind: string; readonly buttons?: number }[] };
  }).__session?.capturedPointerInputs ?? []);
  const foreignEvents = afterForeign.slice(beforeForeign);
  expect(foreignEvents).toHaveLength(2);
  expect(foreignEvents[0]?.kind).toBe("pointer");
  expect(foreignEvents[0]?.buttons).toBe(3);
  expect(foreignEvents[1]?.kind).toBe("pointer");
  expect(foreignEvents[1]?.buttons).toBe(1);
  await page.evaluate(() => {
    const canvas = document.querySelector<HTMLCanvasElement>("#screen");
    if (canvas === null) throw new Error("live canvas is absent");
    const rect = canvas.getBoundingClientRect();
    const x = rect.left + rect.width / 2;
    const y = rect.top + rect.height / 2;
    canvas.dispatchEvent(new PointerEvent("pointercancel", { bubbles: true, pointerId: 72, pointerType: "touch", clientX: rect.right + 10, clientY: y }));
    canvas.dispatchEvent(new PointerEvent("pointerup", { bubbles: true, pointerId: 71, pointerType: "touch", button: 0, buttons: 0, clientX: x, clientY: y }));
  });
});

test("foreign pointer motion cannot move the owner’s active primary gesture", async ({ page }) => {
  await page.goto("/packages/runner-web/app/index.html?package=fixtures/packages/demo.tpk");
  await page.waitForFunction(() => window.__live !== undefined && window.__live.tick > 30, undefined, { timeout: 45_000 });
  await page.evaluate(() => {
    const hostWindow = window as Window & {
      __session?: {
        advance: (ticks: number, inputs?: readonly { readonly tick: number; readonly event: { readonly kind: string; readonly buttons?: number } }[]) => Promise<void>;
        capturedPointerInputs?: { readonly kind: string; readonly x?: number; readonly y?: number; readonly buttons?: number }[];
      };
    };
    const session = hostWindow.__session;
    if (session === undefined) throw new Error("live session is not exposed");
    const advance = session.advance.bind(session);
    session.capturedPointerInputs = [];
    session.advance = (ticks, inputs) => {
      session.capturedPointerInputs?.push(...(inputs ?? []).flatMap(({ event }) =>
        event.kind === "pointer" || event.kind === "pointer.cancel" ? [event] : [],
      ));
      return advance(ticks, inputs);
    };
  });
  await page.evaluate(() => {
    const canvas = document.querySelector<HTMLCanvasElement>("#screen");
    if (canvas === null) throw new Error("live canvas is absent");
    const rect = canvas.getBoundingClientRect();
    const y = rect.top + rect.height / 2;
    canvas.dispatchEvent(new PointerEvent("pointerdown", {
      bubbles: true, pointerId: 81, pointerType: "touch", button: 0, buttons: 1,
      clientX: rect.left + rect.width * 0.25, clientY: y,
    }));
    canvas.dispatchEvent(new PointerEvent("pointermove", {
      bubbles: true, pointerId: 82, pointerType: "touch", button: -1, buttons: 1,
      clientX: rect.left + rect.width * 0.75, clientY: y,
    }));
  });
  await page.waitForTimeout(100);
  const routed = await page.evaluate(() => (window as Window & {
    __session?: { capturedPointerInputs?: { readonly kind: string; readonly x?: number; readonly y?: number; readonly buttons?: number }[] };
  }).__session?.capturedPointerInputs ?? []);
  expect(routed).toHaveLength(1);
  expect(routed[0]?.kind).toBe("pointer");
  expect(routed[0]?.buttons).toBe(1);
  await page.evaluate(() => {
    const canvas = document.querySelector<HTMLCanvasElement>("#screen");
    if (canvas === null) throw new Error("live canvas is absent");
    const rect = canvas.getBoundingClientRect();
    canvas.dispatchEvent(new PointerEvent("pointerup", {
      bubbles: true, pointerId: 81, pointerType: "touch", button: 0, buttons: 0,
      clientX: rect.left + rect.width * 0.25, clientY: rect.top + rect.height / 2,
    }));
  });
});

test("blur keeps a held primary suppressed until physical release", async ({ page }) => {
  await page.goto("/packages/runner-web/app/index.html?package=fixtures/packages/demo.tpk");
  await page.waitForFunction(() => window.__live !== undefined && window.__live.tick > 30, undefined, { timeout: 45_000 });
  await page.evaluate(() => {
    const hostWindow = window as Window & {
      __session?: {
        advance: (ticks: number, inputs?: readonly { readonly tick: number; readonly event: { readonly kind: string; readonly buttons?: number } }[]) => Promise<void>;
        capturedPointerInputs?: { readonly kind: string; readonly buttons?: number }[];
      };
    };
    const session = hostWindow.__session;
    if (session === undefined) throw new Error("live session is not exposed");
    const advance = session.advance.bind(session);
    session.capturedPointerInputs = [];
    session.advance = (ticks, inputs) => {
      session.capturedPointerInputs?.push(...(inputs ?? []).flatMap(({ event }) =>
        event.kind === "pointer" || event.kind === "pointer.cancel" ? [event] : [],
      ));
      return advance(ticks, inputs);
    };
  });
  await page.evaluate(() => {
    (window as Window & {
      __session?: { capturedPointerInputs?: { readonly kind: string; readonly buttons?: number }[] };
    }).__session!.capturedPointerInputs = [];
  });
  await page.evaluate(() => {
    const canvas = document.querySelector<HTMLCanvasElement>("#screen");
    if (canvas === null) throw new Error("live canvas is absent");
    const rect = canvas.getBoundingClientRect();
    const init = {
      bubbles: true, pointerId: 90, pointerType: "mouse", button: 0,
      clientX: rect.left + rect.width / 2, clientY: rect.top + rect.height / 2,
    };
    canvas.dispatchEvent(new PointerEvent("pointerdown", { ...init, buttons: 1 }));
    window.dispatchEvent(new Event("blur"));
    window.dispatchEvent(new Event("focus"));
    canvas.dispatchEvent(new PointerEvent("pointerup", { ...init, buttons: 0 }));
  });
  await page.waitForTimeout(100);
  const beforePhysicalHold = await page.evaluate(() => (window as Window & {
    __session?: { capturedPointerInputs?: { readonly kind: string; readonly buttons?: number }[] };
  }).__session?.capturedPointerInputs ?? []);
  expect(beforePhysicalHold.map(({ kind, buttons }) => kind === "pointer" ? { kind, buttons } : { kind })).toEqual([
    { kind: "pointer", buttons: 1 },
    { kind: "pointer.cancel" },
    { kind: "pointer", buttons: 0 },
  ]);
  const box = await page.locator("#screen").boundingBox();
  if (box === null) throw new Error("live canvas has no layout box");
  const x = box.x + box.width / 2;
  const y = box.y + box.height / 2;
  await page.mouse.move(x, y);
  await page.mouse.down({ button: "left" });
  await page.waitForTimeout(100);
  const beforeBlur = await page.evaluate(() => (window as Window & {
    __session?: { capturedPointerInputs?: { readonly kind: string; readonly buttons?: number }[] };
  }).__session?.capturedPointerInputs?.length ?? 0);
  await page.evaluate(() => {
    window.dispatchEvent(new Event("blur"));
    window.dispatchEvent(new Event("focus"));
  });
  await page.mouse.move(x + 1, y);
  await page.waitForTimeout(100);
  const afterBlurMove = await page.evaluate(() => (window as Window & {
    __session?: { capturedPointerInputs?: { readonly kind: string; readonly buttons?: number }[] };
  }).__session?.capturedPointerInputs ?? []);
  expect(afterBlurMove.slice(beforeBlur).some((event) => event.kind === "pointer" && ((event.buttons ?? 0) & 1) !== 0)).toBe(false);
  await page.mouse.up({ button: "left" });
  await page.waitForTimeout(100);
  const beforeFreshClick = await page.evaluate(() => (window as Window & {
    __session?: { capturedPointerInputs?: { readonly kind: string; readonly buttons?: number }[] };
  }).__session?.capturedPointerInputs?.length ?? 0);
  await page.mouse.click(x, y);
  await page.waitForTimeout(100);
  const afterFreshClick = await page.evaluate(() => (window as Window & {
    __session?: { capturedPointerInputs?: { readonly kind: string; readonly buttons?: number }[] };
  }).__session?.capturedPointerInputs ?? []);
  expect(afterFreshClick.slice(beforeFreshClick).some((event) => event.kind === "pointer" && ((event.buttons ?? 0) & 1) !== 0)).toBe(true);
});
test("the live player sends title music to the Web Audio graph", async ({ page }) => {
  await page.addInitScript(() => {
    const original = AudioNode.prototype.connect;
    AudioNode.prototype.connect = function (destination, output, input) {
      if ((this instanceof AudioWorkletNode || this instanceof ScriptProcessorNode) && window.liveAnalyser === undefined) {
        const analyser = this.context.createAnalyser();
        analyser.fftSize = 2048;
        original.call(this, analyser);
        window.liveAnalyser = analyser;
      }
      return original.call(this, destination, output, input);
    };
  });
  await page.goto("/packages/runner-web/app/index.html?package=fixtures/packages/demo.tpk");
  await page.keyboard.press("Enter");
  await page.waitForFunction(() => {
    const analyser = window.liveAnalyser;
    if (analyser === undefined) return false;
    const samples = new Float32Array(analyser.fftSize);
    analyser.getFloatTimeDomainData(samples);
    return samples.some((sample) => Math.abs(sample) > 0.001);
  }, undefined, { timeout: 45_000 });
});

test.describe("make-package audio playback", () => {
  test.use({ serviceWorkers: "block" });


function outputMatchesPreparedLoop(
  output: readonly number[],
  outputRight: readonly number[],
  outputBlocks: readonly { readonly firstSample: number; readonly inputTimeSeconds: number; readonly frames: number }[],
  samples: readonly number[],
  channels: number,
  rateHz: number,
  positionTicks: number,
  workletPlayFrame: number,
): { readonly periodFrames: number; readonly maximumError: number; readonly maximumSampleError: number } {
  const periodFrames = samples.length / channels;
  const firstBlock = outputBlocks[0];
  if (!Number.isInteger(periodFrames) || periodFrames < 512 || firstBlock === undefined || firstBlock.firstSample !== 0) {
    throw new Error("the host audio graph did not capture timestamped loop output from sample zero");
  }
  const captureStartFrame = Math.round(firstBlock.inputTimeSeconds * rateHz);
  const playSample = workletPlayFrame - captureStartFrame;
  if (!Number.isSafeInteger(playSample) || playSample < 0
    || output.length < playSample + periodFrames * 2 || outputRight.length < playSample + periodFrames * 2) {
    throw new Error("the host audio graph did not capture two complete loop periods after the worklet play command");
  }
  const initialFrame = Math.floor(positionTicks * rateHz / 60) % periodFrames;
  let dot = 0;
  let energy = 0;
  for (let frame = 0; frame < periodFrames; frame += 1) {
    const expected = samples[((initialFrame + frame) % periodFrames) * channels] ?? 0;
    const actual = output[playSample + frame] ?? 0;
    dot += expected * actual;
    energy += expected * expected;
  }
  const gain = energy === 0 ? 0 : dot / energy;
  if (!Number.isFinite(gain) || gain <= 0) {
    throw new Error(`no scheduled named-voice PCM fingerprint reached the graph output (gain ${gain}, playSample ${playSample})`);
  }
  let maximumError = 0;
  let maximumSampleError = 0;
  let maximumSampleFrame = 0;
  for (let frame = 0; frame < periodFrames; frame += 1) {
    for (let channel = 0; channel < channels; channel += 1) {
      const expected = (samples[((initialFrame + frame) % periodFrames) * channels + channel] ?? 0) * gain;
      const outputChannel = channel === 0 ? output : outputRight;
      const first = outputChannel[playSample + frame] ?? 0;
      const repeated = outputChannel[playSample + periodFrames + frame] ?? 0;
      maximumError = Math.max(maximumError, Math.abs(repeated - first));
      const sampleError = Math.abs(first - expected);
      if (sampleError > maximumSampleError) {
        maximumSampleError = sampleError;
        maximumSampleFrame = frame;
      }
    }
  }
  if (maximumSampleError > 0.001) {
    throw new Error(`matched voice does not match its scheduled full PCM period (max error ${maximumSampleError} at ${maximumSampleFrame}, playSample ${playSample}, gain ${gain})`);
  }
  return { periodFrames, maximumError, maximumSampleError };
}

test("make-package live player renders named host music with exact trim, tick length, and loop boundaries", async ({ page }) => {
  test.setTimeout(360_000);
  const tapAsset = createWorkletTapAsset("browser");
  const parityMismatches: string[] = [];
  try {
    await installHostAudioProbe(page, tapAsset);
    for (const format of HOST_AUDIO_FORMATS) {
    const fixture = makeHostAudioPackage(format);
    try {
      await servePackage(page, fixture);
      await page.goto(`/packages/runner-web/app/index.html?package=fixtures/packages/${fixture.name}`);
      await page.evaluate((targetAsset) => {
        (window as Window & { __tkrAudioCueObserverTargetAsset?: string }).__tkrAudioCueObserverTargetAsset = targetAsset;
      }, `media/${format}`);
      const live = await advanceHostAudioSession(page, 95);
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
      expect(headless.audioCues[0], `${format} tick-zero boot cue`).toMatchObject({
        cueId: 1,
        tick: 0,
        kind: "soundfont.set",
      });
      if (JSON.stringify(live.checkpoints) !== JSON.stringify(headless.checkpoints)) {
        parityMismatches.push(`${format} live/headless checkpoints: live=${JSON.stringify(live.checkpoints)} headless=${JSON.stringify(headless.checkpoints)}`);
      }
      const liveAudioCues = (await readHostAudioProbe(page)).audioCues;
      if (JSON.stringify(liveAudioCues) !== JSON.stringify(headless.audioCues)) {
        parityMismatches.push(`${format} live/headless audio cues: live=${JSON.stringify(liveAudioCues)} headless=${JSON.stringify(headless.audioCues)}`);
      }
      if (format === HOST_AUDIO_FORMATS[0]) {
        const parityInput = {
          name: fixture.name,
          packageBytes: fixture.packageBytes,
          viewSize: live.viewSize,
          hostFeatures: live.hostFeatures,
          displayGeometry: live.displayGeometry,
        };
        const omittedInteractiveProfile = runMatchingHeadlessPackage(parityInput, root, 95, { interactive: false });
        expect(omittedInteractiveProfile.checkpoints, "omitting the interactive phase profile cannot satisfy live state-hash parity")
          .not.toEqual(live.checkpoints);
        const changedFeatures = runMatchingHeadlessPackage({
          ...parityInput,
          hostFeatures: { ...live.hostFeatures, touch: !live.hostFeatures.touch },
        }, root, 95);
        expect(changedFeatures.checkpoints, "changed initial host features cannot satisfy live state-hash parity")
          .not.toEqual(live.checkpoints);
        expect(headless.audioCues.slice(1), "dropping the boot cue cannot satisfy raw cue parity")
          .not.toEqual(liveAudioCues);
      }
      const asset = `media/${format}`;
      const playCue = headless.audioCues.find((cue) => cue.kind === "media.play" && cue.asset === asset);
      expect(playCue, `${format} headless play cue for the packaged asset`).toBeDefined();
      expect(playCue?.loop, format).toBe(true);
      expect(playCue?.positionTicks, format).toBe(0);

      await page.waitForFunction((key) => window.__hostAudioProbe?.prepared.some((entry) => entry.asset === key) === true, asset, { polling: 100, timeout: 30_000 });
      await page.waitForFunction((key) => {
        const session = (window as unknown as { __session?: { audioState(): { readonly open: readonly { readonly asset: string }[] } } }).__session;
        return session?.audioState().open.some((voice) => voice.asset === key) === true;
      }, asset, { polling: 100, timeout: 30_000 });
      const audio = await page.evaluate(() => (window as unknown as { __session: { audioState(): LiveHostAudioResult["audio"] } }).__session.audioState());
      const voice = audio.open.find((entry) => entry.asset === asset);
      expect(voice, `${format} voice opened for ${asset}`).toBeDefined();
      const scheduled = audio.scheduled.find((entry) => entry.voice === voice?.id);
      const position = audio.positions.find((entry) => entry.id === voice?.id);
      expect(position, `${format} live position for the opened voice`).toBeDefined();
      // The play record holds the position the voice started at; a voice that was already loaded when its cue arrived
      // starts at the cue's own tick, while one that waited for `ready` starts late. The live position at this read
      // follows from that start tick, so it must not be confused with the start position the record carries.
      const readyTick = position?.positionTick ?? live.tick;
      const scheduledPositionTicks = ((playCue?.positionTicks ?? 0) + Math.max(0, readyTick - (playCue?.tick ?? readyTick))) % 30;
      const expectedPositionTicks = (live.tick - (playCue?.tick ?? live.tick) + (playCue?.positionTicks ?? 0)) % 30;
      expect(scheduled).toMatchObject({
        track: playCue?.track,
        positionTicks: scheduledPositionTicks,
        loop: playCue?.loop,
        lengthTicks: 30,
      });
      expect(position?.position, `${format} live loop position at tick ${live.tick}`).toBe(expectedPositionTicks);

      const probe = await readHostAudioProbe(page);
      const observedPlayCue = probe.audioCues.find((cue) => cue.kind === "media.play" && cue.asset === asset);
      expect(observedPlayCue, `${format} observer retained the original media.play asset`).toBeDefined();
      expect(probe.observerMutatedPlayAsset, `${format} observer perturbed the target cue`).toBe(asset);
      expect(probe.workletCommands, `${format} worklet receives the unmutated media.play asset`)
        .toContainEqual(expect.objectContaining({ kind: "prepared", asset }));
      const prepared = probe.prepared.find((entry) => entry.asset === asset && entry.voice === voice?.id);
      expect(prepared, `${format} host-prepared PCM belongs to the named voice`).toBeDefined();
      const reference = await decodeAuthoredHostAudioReference(page);
      expect(reference.frames, `${format} authored PCM source has the declared tick duration`).toBe(Math.floor(reference.rate * HOST_AUDIO_REFERENCE_TICKS / 60));
      expect(probe.sampleRateHz, format).toBe(reference.rate);
      expect(prepared?.outputRateHz, format).toBe(reference.rate);
      expect(prepared?.channels, format).toBe(reference.channels);
      expect(prepared?.lengthTicks, format).toBe(HOST_AUDIO_REFERENCE_TICKS);
      expect(prepared?.samples.length, format).toBe(reference.samples.length);
      if (prepared === undefined) throw new Error(`${format} host PCM was not prepared`);
      const trimAndTickError = maximumPcmError(prepared.samples, reference.samples);
      const pcmTolerance = format.endsWith(".mp3") ? HOST_AUDIO_MP3_MAX_ERROR
        : format.endsWith(".ogg") ? HOST_AUDIO_LOSSY_MAX_ERROR : HOST_AUDIO_RESAMPLING_MAX_ERROR;
      expect(trimAndTickError, `${format} prepared PCM keeps the authored frame-zero boundary and exact tick length`).toBeLessThanOrEqual(pcmTolerance);
      for (const shift of format.endsWith(".mp3") ? [-1, 1] : [1]) {
        const wrongFirstSample = shiftPcmFrames(prepared.samples, prepared.channels, shift);
        expect(maximumPcmError(wrongFirstSample, reference.samples), `${format} a ${shift}-frame wrong-leading-trim mutation is rejected`).toBeGreaterThan(pcmTolerance);
      }

      const outputProbe = await readHostAudioProbe(page);
      expect(outputProbe.workletAssetPath, `${format} exact packaged worklet identity`).toBe(tapAsset.productionPath);
      expect(outputProbe.workletAssetSha256, `${format} exact packaged AudioWorklet bytes`).toBe(tapAsset.productionSha256);
      expect(outputProbe.workletTapAssetPath, `${format} same-origin test-only instrumented worklet`).toBe(tapAsset.testPath);
      expect(outputProbe.workletTapAssetSha256, `${format} exact test tap bytes`).toBe(tapAsset.testSha256);
      if (outputProbe.outputSamples.length === 0) {
        console.error("AudioWorklet zero-frame capture diagnostics", JSON.stringify({
          contextState: outputProbe.contextState,
          assetPath: outputProbe.workletAssetPath,
          captureStartSentAtSeconds: outputProbe.workletCaptureStartSentAtSeconds,
          captureStartedFrame: outputProbe.workletCaptureStartedFrame,
          processCalls: outputProbe.workletCaptureProcessCalls,
          outputChannelCount: outputProbe.workletOutputChannelCount,
          outputFrameCount: outputProbe.workletOutputFrameCount,
          outputConnected: outputProbe.workletOutputConnected,
          workletQuantumFrames: outputProbe.workletQuantumFrames,
          workletCommands: outputProbe.workletCommands,
        }));
      }
      expect(outputProbe.workletOutputConnected, `${format} selected worklet output port is connected to destination`).toBe(true);
      expect(outputProbe.workletCaptureStartedFrame, `${format} capture-start control reached the worklet`).not.toBeNull();
      expect(outputProbe.workletCaptureProcessCalls, `${format} selected worklet processed quanta after capture start`).toBeGreaterThan(0);
      expect(outputProbe.workletOutputChannelCount, `${format} selected worklet emitted output channels`).toBeGreaterThanOrEqual(2);
      expect(outputProbe.workletCaptureDone, `${format} bounded worklet capture reached a terminal result`).toBe(true);
      expect(outputProbe.workletCaptureComplete, `${format} exact requested two-loop window was captured`).toBe(true);
      expect(outputProbe.workletCaptureOverflow, `${format} bounded worklet capture did not overflow`).toBe(false);
      expect(outputProbe.outputSamples.length, `${format} complete output capture`).toBeGreaterThanOrEqual(reference.frames * 2);
      const workletPlay = outputProbe.plays.find((entry) => entry.voice === voice?.id);
      expect(workletPlay, `${format} named voice reached the real worklet`).toMatchObject({
        loop: true,
        positionTicks: scheduledPositionTicks,
      });
      const workletPlayControl = outputProbe.workletPlayControls.find((entry) =>
        entry.voice === voice?.id && entry.positionTicks === scheduledPositionTicks);
      if (workletPlayControl === undefined) throw new Error(`${format} named play control did not reach the captured worklet`);
      const captureStartedFrame = outputProbe.workletCaptureStartedFrame;
      expect(captureStartedFrame, `${format} capture start was acknowledged at a worklet frame`).not.toBeNull();
      expect(workletPlayControl.currentFrame, `${format} play arrived after capture start`).toBeGreaterThanOrEqual(captureStartedFrame!);
      const sentPlayFrame = Math.round((outputProbe.hostPlayTimeSeconds ?? 0) * reference.rate);
      const workletCommandDelay = workletPlayControl.currentFrame - sentPlayFrame;
      expect(workletCommandDelay, `${format} worklet control does not precede its main-thread cue send`).toBeGreaterThanOrEqual(0);
      expect(
        findOutputCaptureGaps(outputProbe.outputBlocks, outputProbe.sampleRateHz),
        `${format} graph capture has no missing or reordered timestamped blocks`,
      ).toEqual([]);
      if (format === HOST_AUDIO_FORMATS[0]) {
        const silence = new Array<number>(outputProbe.outputSamples.length).fill(0);
        expect(() => outputMatchesPreparedLoop(silence, silence, outputProbe.outputBlocks, prepared.samples, prepared.channels, reference.rate, workletPlayControl.positionTicks, workletPlayControl.currentFrame), "silence cannot satisfy the prepared-PCM output proof")
          .toThrow(/no scheduled named-voice PCM fingerprint/);
        const wronglyTrimmed = shiftPcmFrames(prepared.samples, prepared.channels, Math.floor(reference.rate * 6 / 60));
        expect(() => outputMatchesPreparedLoop(outputProbe.outputSamples, outputProbe.outputSamplesRight, outputProbe.outputBlocks, wronglyTrimmed, prepared.channels, reference.rate, workletPlayControl.positionTicks, workletPlayControl.currentFrame), "a six-tick wrongly trimmed reference cannot pass worklet sample selection")
          .toThrow(/no scheduled named-voice PCM fingerprint|does not match its scheduled full PCM period/);
        expect(() => outputMatchesPreparedLoop(outputProbe.outputSamples, outputProbe.outputSamplesRight, outputProbe.outputBlocks, prepared.samples, prepared.channels, reference.rate, workletPlayControl.positionTicks, workletPlayControl.currentFrame + (outputProbe.workletQuantumFrames ?? 128)), "a one-quantum late control frame cannot pass exact cue alignment")
          .toThrow(/no scheduled named-voice PCM fingerprint|does not match its scheduled full PCM period|did not capture two complete loop periods/);
      }
      if (format === HOST_AUDIO_FORMATS[0]) {
        console.error("AudioWorklet PCM capture summary", JSON.stringify({
          state: outputProbe.contextState,
          captureStartSentAtSeconds: outputProbe.workletCaptureStartSentAtSeconds,
          captureStartedFrame: outputProbe.workletCaptureStartedFrame,
          processCalls: outputProbe.workletCaptureProcessCalls,
          outputChannelCount: outputProbe.workletOutputChannelCount,
          outputFrameCount: outputProbe.workletOutputFrameCount,
          outputConnected: outputProbe.workletOutputConnected,
          sampleCount: outputProbe.outputSamples.length,
          peak: outputProbe.outputSamples.reduce((maximum, sample) => Math.max(maximum, Math.abs(sample)), 0),
          firstSamples: outputProbe.outputSamples.slice(0, 32),
          expectedSamples: reference.samples.slice(0, 32),
          gaps: findOutputCaptureGaps(outputProbe.outputBlocks, outputProbe.sampleRateHz),
          commands: outputProbe.workletCommands,
          playControls: outputProbe.workletPlayControls,
        }));
      }
      const rendered = outputMatchesPreparedLoop(outputProbe.outputSamples, outputProbe.outputSamplesRight, outputProbe.outputBlocks, prepared.samples, prepared.channels, reference.rate, workletPlayControl.positionTicks, workletPlayControl.currentFrame);
      expect(rendered.periodFrames, format).toBe(Math.floor(reference.rate * HOST_AUDIO_REFERENCE_TICKS / 60));
      expect(rendered.maximumSampleError, `${format} worklet output matches the prepared PCM through the full loop period`).toBeLessThan(0.001);
      const graphPeak = outputProbe.outputSamples.reduce((peak, sample) => Math.max(peak, Math.abs(sample)), 0);
      expect(rendered.maximumError, `${format} worklet output peak=${graphPeak} repeats the prepared voice at its exact loop boundary`).toBeLessThan(0.00001);
    } finally {
      fixture.cleanup();
    }
  }
    expect(parityMismatches, "raw same-package live/headless checkpoint and audio-cue parity").toEqual([]);
  } finally {
    tapAsset.cleanup();
  }
});

test("Chromium MP3 preserves samples across Xing counts and a one-frame stream at both mixer rates", async ({ page }) => {
  const original = readFileSync(resolve(root, "tools/browser/fixtures/host-audio/host-mp3.mp3"));
  const metadata = decodeAudioPlaybackInfo(original);
  if (metadata === null || !metadata.ok || metadata.value.mp3Audio === null) throw new Error("fixture has no MP3 information frame");
  const { startByte } = metadata.value.mp3Audio;
  const xing = original.indexOf("Xing");
  const encoder = original.indexOf("Lavc", xing + 8);
  expect(xing).toBeGreaterThanOrEqual(0);
  expect(encoder).toBeGreaterThan(xing + 8);
  expect(encoder + 36).toBeLessThanOrEqual(startByte);
  expect(original.readUInt32BE(xing + 4) & 1).toBe(1);
  const variants = [{ name: "counted", bytes: original }];
  for (const flags of [0, 2]) {
    const withoutCount = Buffer.from(original);
    withoutCount.fill(0, xing + 4, startByte);
    withoutCount.writeUInt32BE(flags, xing + 4);
    original.copy(withoutCount, xing + (flags === 0 ? 8 : 12), encoder, encoder + 36);
    variants.push({ name: flags === 0 ? "omitted" : "zero-byte-count", bytes: withoutCount });
  }

  const sampleRate = 48_000;
  const decodeReference = async (source: Uint8Array) => page.evaluate(async ({ bytes, rate }) => {
    const context = new OfflineAudioContext(2, 1, rate);
    const result = await context.decodeAudioData(Uint8Array.from(bytes).buffer);
    return Array.from({ length: result.numberOfChannels }, (_, channel) => Array.from(result.getChannelData(channel)));
  }, { bytes: [...source], rate: sampleRate });
  const [left, right] = await decodeReference(original);
  if (left === undefined || right === undefined) throw new Error("fixture did not decode as stereo");
  expect(left.length).toBe(24_000);
  const expected = left.flatMap((sample, frame) => [sample, right[frame]!]);
  const cases = variants.map((variant) => ({ variant, expected, lengthTicks: 30, audibleFrames: 24_000, mixerRate: sampleRate }));

  // Two independently authored 48 kHz stereo MPEG-1 frames (FFmpeg/libmp3lame, 64 kbit/s, no bit reservoir).
  // The oracle uses the distinct next frame, not a copy of the frame under test.
  const pair = Buffer.from(
    "//tUBAADARoJSsMb8Qok4OhQY/0TRGgpNIz3RjCYA2T0n2hOAAaAAJt2Fhy/gBKbsGWopvnMZfbHACoDBwEKnTc4Am5ivgJSKQAgZR4eYCiApGDJOKh2UYGwYEkAKiwdjIChUEDASXwg740DBEAAJ3vIu6j9s0X8a0Jrf2Jt2VxykZjwSAFYzkw9S9q0wb2AAEB4CANhABpCTAikMYEyfRt0gHIQufH4kQR0o7L/R//p/2///SmIKaimhcYAAAAA"
    + "//tUBAADAPAK0iMcYYwhINk2M9oThIwrNIz3JjCtg6Ox7eDOTQAToGq7sLnZQj20gQtMRTkzUCAGloKS0enzvwtVSAABALlolAAo9GBIrYbUoCSNLnSWVEENGN///////9P0ggAAsXCnchd7OEVzECPF82+Qg6EHc91AEKoM11/n9jWNNLbWsAAAKigViEahlylMTABAQMFq0g8RQRgcBK30dcIRSZH/ItT6//+/+vX//9SYgpqKaFxgAAAAAAAA",
    "base64",
  );
  const frameBytes = 192;
  expect(pair.length).toBe(frameBytes * 2);
  const single = Buffer.alloc(frameBytes * 2);
  pair.copy(single, 0, 0, 4);
  single.write("Info", 36);
  single.write("LAME3.100", 44);
  single.writeUIntBE(112 << 12, 65, 3); // Encoder delay 112, padding zero.
  pair.copy(single, frameBytes, 0, frameBytes);
  const [singleLeft, singleRight] = await decodeReference(pair);
  if (singleLeft === undefined || singleRight === undefined) throw new Error("one-frame reference did not decode as stereo");
  expect(singleLeft.length).toBe(2_304);
  const authoredSingle = singleLeft.slice(641, 1_152).flatMap((sample, frame) => [sample, singleRight[641 + frame]!]);
  expect(authoredSingle[0]).not.toBe(0);
  expect(authoredSingle.at(-1)).not.toBe(0);
  const expectedSingle = authoredSingle.concat(new Array<number>((800 - 511) * 2).fill(0));
  cases.push({ variant: { name: "single-mpeg-frame", bytes: single }, expected: expectedSingle, lengthTicks: 1, audibleFrames: 511, mixerRate: sampleRate });
  // At 2x, keep each authored sample, insert its midpoint with the next, and repeat the last at the boundary.
  const expectedDoubled: number[] = [];
  for (let frame = 0; frame < 511; frame += 1) {
    const current = authoredSingle.slice(2 * frame, 2 * frame + 2);
    const next = frame === 510 ? current : authoredSingle.slice(2 * frame + 2, 2 * frame + 4);
    expectedDoubled.push(...current, ...current.map((sample, channel) => Math.fround((sample + next[channel]!) / 2)));
  }
  expectedDoubled.push(...new Array<number>((1_600 - 1_022) * 2).fill(0));
  cases.push({
    variant: { name: "single-mpeg-frame-upsampled", bytes: single },
    expected: expectedDoubled, lengthTicks: 1, audibleFrames: 1_022, mixerRate: 96_000,
  });
  await page.addInitScript(() => {
    const rate = Number(new URLSearchParams(location.search).get("testMixerRate"));
    const NativeAudioContext = window.AudioContext;
    window.AudioContext = class extends NativeAudioContext {
      constructor(options?: AudioContextOptions) {
        super({ ...options, sampleRate: rate });
      }
    };
  });
  const tapAsset = createWorkletTapAsset("browser");
  const asset = "media/host-mp3.mp3";
  try {
    await installHostAudioProbe(page, tapAsset);
    for (const { variant, expected: reference, lengthTicks, audibleFrames, mixerRate } of cases) {
      const fixture = makeHostAudioPackage("host-mp3.mp3", variant);
      try {
        await servePackage(page, fixture);
        await page.goto(`/packages/runner-web/app/index.html?package=fixtures/packages/${fixture.name}&testMixerRate=${mixerRate}`);
        await advanceHostAudioSession(page, 95);
        await page.waitForFunction((key) => window.__hostAudioProbe?.prepared.some((entry) => entry.asset === key), asset);
        const prepared = await page.evaluate((key) => window.__hostAudioProbe?.prepared.find((entry) => entry.asset === key), asset);
        if (prepared === undefined) throw new Error(`no prepared MP3 for ${variant.name}`);
        expect(prepared.outputRateHz, variant.name).toBe(mixerRate);
        expect(prepared.channels, variant.name).toBe(2);
        expect(prepared.lengthTicks, variant.name).toBe(lengthTicks);
        const last = audibleFrames * 2;
        expect(prepared.samples.slice(0, 2), variant.name).toEqual(reference.slice(0, 2));
        expect(prepared.samples.slice(last - 2, last), variant.name).toEqual(reference.slice(last - 2, last));
        expect(maximumPcmError(prepared.samples, reference), variant.name).toBe(0);
      } finally {
        fixture.cleanup();
      }
    }
  } finally {
    tapAsset.cleanup();
  }
});

test("make-package live host format failures retain a located audio diagnostic", async ({ page }) => {
  const fixture = makeHostAudioPackage("host-opus.ogg");
  try {
    await page.addInitScript(() => {
      AudioContext.prototype.decodeAudioData = function () {
        return Promise.reject(new DOMException("host decoder probe failure", "NotSupportedError"));
      };
    });
    await servePackage(page, fixture);
    await page.goto(`/packages/runner-web/app/index.html?package=fixtures/packages/${fixture.name}&diagnostics`);
    await page.waitForFunction(() => (window.__live?.tick ?? 0) > 30, undefined, { timeout: 45_000 });
    for (const tick of [30, 60]) {
      await page.waitForFunction((point) => (window.__live?.tick ?? 0) >= point, tick, { timeout: 45_000 });
      await page.keyboard.press("Enter");
    }
    await page.waitForFunction(() => window.__live?.board !== null && window.__live?.player !== null, undefined, { timeout: 45_000 });
    await page.waitForFunction(
      () => window.__live?.diagnostics?.some((diagnostic) => diagnostic.code === "format.unsupported" && diagnostic.file === "media/host-opus.ogg") === true,
      undefined,
      { timeout: 45_000 },
    );
    const failedAt = await page.evaluate(() => window.__live?.tick ?? 0);
    await page.waitForFunction((tick) => (window.__live?.tick ?? 0) > tick, failedAt, { timeout: 10_000 });
    const report = await page.evaluate(() => window.__live as LiveReport);
    expect(report.error ?? null).toBeNull();
    expect(report.diagnostics?.some((diagnostic) => diagnostic.code === "format.unsupported" && diagnostic.file === "media/host-opus.ogg")).toBe(true);
  } finally {
    fixture.cleanup();
  }
});
});

const HELD_KEY_BOARDS = [
  // An inline region program (board format field 26 allows inline RPGCode): the held boot key must run it.
  { path: "start.brd", regions: [{ program: 'send("second.brd", 2, 2, 1)\nend()', activationType: 1 }] },
  { path: "second.brd", regions: [{ program: "send-third.prg", activationType: 1 }] },
  { path: "third.brd", regions: [] },
];

/** Hold `key` until the player's reported x passes `target` (right: x >= target, left: x <= target). */
async function walkTo(page: Page, key: "ArrowRight" | "ArrowLeft", target: number): Promise<LiveReport> {
  await page.keyboard.down(key);
  try {
    await page.waitForFunction(({ key: which, target: bound }) => {
      const live = window.__live;
      if (live === undefined) return false;
      if (live.error !== undefined) return true;
      if (live.player === null) return false;
      return which === "ArrowRight" ? live.player.x >= bound : live.player.x <= bound;
    }, { key, target }, { timeout: 20_000 });
  } finally {
    await page.keyboard.up(key);
  }
  return await page.evaluate(() => window.__live as LiveReport);
}

const expectNoError = (report: LiveReport): void => {
  if (report.error !== undefined) throw new Error(report.error);
};

test("live session runs a held boot-key region program and deactivates send arrivals", async ({ page }) => {
  const fixture = triggerPhaseFixture("trigger-phase.tpk", HELD_KEY_BOARDS);
  await servePackage(page, fixture);
  await page.goto(`/packages/runner-web/app/index.html?package=fixtures/packages/${fixture.name}`);
  await page.waitForFunction(() => {
    const live = window.__live;
    return live !== undefined && (live.error !== undefined || (live.tick >= 5 && live.board === null));
  }, undefined, { timeout: 15_000 });
  const waiting = await page.evaluate(() => window.__live as LiveReport);
  expect(waiting.error).toBeUndefined();
  expect(waiting.board).toBeNull();
  // The startup `wait()` consumes Start's key; keeping Enter down through board entry exercises #1176's first-free-roam poll,
  // here against an inline region program: indexed-file-only resolution would report program.missing before this line.
  await page.keyboard.down("Enter");
  let firstArrival: LiveReport;
  try {
    await page.waitForFunction(
      () => window.__live?.board === "boards/second.brd" || window.__live?.error !== undefined,
      undefined,
      { timeout: 10_000 },
    );
    firstArrival = await page.evaluate(() => window.__live as LiveReport);
  } finally {
    await page.keyboard.up("Enter");
  }
  expect(firstArrival.error).toBeUndefined();
  expect(firstArrival.board).toBe("boards/second.brd");
  // Let the send arrival finish before sampling the tick the negative assertion starts from.
  await page.waitForFunction(
    (tick) => window.__live?.error !== undefined || (window.__live?.tick ?? 0) >= tick + 5,
    firstArrival.tick,
    { timeout: 10_000 },
  );
  const settledArrival = await page.evaluate(() => window.__live as LiveReport);
  expectNoError(settledArrival);
  expect(settledArrival.board).toBe("boards/second.brd");
  // Negative assertion, re-anchored to a tick sampled after the press itself: the key was delivered to a live
  // engine state at or before this sample, so waiting five ticks the sample does not cover return the press's
  // own outcome. The send arrival's deactivation must suppress the region the player arrived on, so a fresh
  // Enter fires nothing here.
  await page.keyboard.press("Enter");
  const sampledAfterPress = await page.evaluate(() => window.__live as LiveReport);
  await page.waitForFunction(
    (tick) => {
      const live = window.__live;
      return live !== undefined && (live.error !== undefined || live.tick >= tick + 5);
    },
    sampledAfterPress.tick,
    { timeout: 10_000 },
  );
  const afterPress = await page.evaluate(() => window.__live as LiveReport);
  expectNoError(afterPress);
  expect(afterPress.board).toBe("boards/second.brd");
  // The player's 30px collision base leaves the 16..80 region only past x = 96: walk out and back in
  // (E-40 re-arms the region on leaving), then press the activation key again. The same destination
  // program must now run and deliver the player to the third board — the positive control for the negative.
  const walkedOut = await walkTo(page, "ArrowRight", 96);
  expectNoError(walkedOut);
  expect(walkedOut.board).toBe("boards/second.brd");
  await walkTo(page, "ArrowLeft", 60);
  await page.keyboard.press("Enter");
  await page.waitForFunction(
    () => window.__live?.board === "boards/third.brd" || window.__live?.error !== undefined,
    undefined,
    { timeout: 10_000 },
  );
  const resumed = await page.evaluate(() => window.__live as LiveReport);
  expect(resumed.error).toBeUndefined();
  expect(resumed.board).toBe("boards/third.brd");
});

const MISSING_PRG_BOARDS = [
  { path: "start.brd", regions: [{ program: 'send("second.brd", 2, 2, 1)\nend()', activationType: 1 }] },
  // The activation region names a program the package does not carry: one located program.missing
  // diagnostic, no thread, and the shipped player keeps ticking.
  { path: "second.brd", regions: [{ program: "does-not-exist.prg", activationType: 1 }] },
  { path: "third.brd", regions: [] },
];

test("a missing region program is a diagnostic and the live player keeps ticking", async ({ page }) => {
  const fixture = triggerPhaseFixture("missing-prg.tpk", MISSING_PRG_BOARDS);
  await servePackage(page, fixture);
  await page.goto(`/packages/runner-web/app/index.html?package=fixtures/packages/${fixture.name}`);
  await page.waitForFunction(() => {
    const live = window.__live;
    return live !== undefined && (live.error !== undefined || (live.tick >= 5 && live.board === null));
  }, undefined, { timeout: 15_000 });
  await page.keyboard.down("Enter");
  let firstArrival: LiveReport;
  try {
    await page.waitForFunction(
      () => window.__live?.board === "boards/second.brd" || window.__live?.error !== undefined,
      undefined,
      { timeout: 10_000 },
    );
    firstArrival = await page.evaluate(() => window.__live as LiveReport);
  } finally {
    await page.keyboard.up("Enter");
  }
  expect(firstArrival.error).toBeUndefined();
  expect(firstArrival.board).toBe("boards/second.brd");
  // The arrival suppresses the region; walk out and back so it re-arms, then press the activation key:
  // the missing program is reported, the tick goes on and the board stays playable.
  await walkTo(page, "ArrowRight", 96);
  await walkTo(page, "ArrowLeft", 60);
  await page.keyboard.press("Enter");
  const afterPress = await page.evaluate(() => window.__live as LiveReport);
  await page.waitForFunction(
    (tick) => {
      const live = window.__live;
      return live !== undefined && (live.error !== undefined || live.tick >= tick + 15);
    },
    afterPress.tick,
    { timeout: 10_000 },
  );
  const report = await page.evaluate(() => window.__live as LiveReport);
  expect(report.error).toBeUndefined();
  expect(report.board).toBe("boards/second.brd");
  expect(report.tick).toBeGreaterThan(afterPress.tick + 10);
  // The missing program is the reported diagnostic itself, not a vacuously quiet session.
  expect(report.diagnostics?.some((diagnostic) => diagnostic.code === "program.missing" && diagnostic.message.includes("does-not-exist.prg"))).toBe(true);
  // The player still controls the game: walking is possible after the diagnostic.
  const walkedAfter = await walkTo(page, "ArrowRight", 96);
  expectNoError(walkedAfter);
  expect(walkedAfter.board).toBe("boards/second.brd");
});


const STEP_REGION_BOARDS = [
  { path: "start.brd", regions: [{ program: "send-second.prg", activationType: 1 }] },
  // The step-on region covers the arrival tile itself: without arrival deactivation or without the
  // re-arm-on-leaving rule the player could never walk off and onto it again, which is exactly what
  // #1175 asks the live player to regress.
  { path: "second.brd", regions: [{ program: "send-third.prg", activationType: 0 }] },
  { path: "third.brd", regions: [] },
];

test("a live step-on region stays silent through a send arrival and fires after the player leaves and re-enters", async ({ page }) => {
  const fixture = triggerPhaseFixture("step-region.tpk", STEP_REGION_BOARDS, { "send-second.prg": 'send("second.brd", 2, 2, 1)\nend()\n' });
  await servePackage(page, fixture);
  await page.goto(`/packages/runner-web/app/index.html?package=fixtures/packages/${fixture.name}`);
  await page.waitForFunction(() => {
    const live = window.__live;
    return live !== undefined && (live.error !== undefined || (live.tick >= 5 && live.board === null));
  }, undefined, { timeout: 15_000 });
  await page.keyboard.down("Enter");
  let firstArrival: LiveReport;
  try {
    await page.waitForFunction(
      () => window.__live?.board === "boards/second.brd" || window.__live?.error !== undefined,
      undefined,
      { timeout: 10_000 },
    );
    firstArrival = await page.evaluate(() => window.__live as LiveReport);
  } finally {
    await page.keyboard.up("Enter");
  }
  expect(firstArrival.error).toBeUndefined();
  expect(firstArrival.board).toBe("boards/second.brd");
  // The step-on region sits under the arrival tile: idling on it must not run it (E-19 deactivation);
  // a broken resolver would turn the region's file program into a live error here instead.
  await page.waitForFunction(
    (tick) => window.__live?.error !== undefined || (window.__live?.tick ?? 0) >= tick + 5,
    firstArrival.tick,
    { timeout: 10_000 },
  );
  const settledArrival = await page.evaluate(() => window.__live as LiveReport);
  expectNoError(settledArrival);
  expect(settledArrival.board).toBe("boards/second.brd");
  // Walk out of the region (E-40 re-arms on leaving) and back in: the step-on region now fires on a step
  // and the destination program delivers the player to the third board.
  const walkedOut = await walkTo(page, "ArrowRight", 96);
  expectNoError(walkedOut);
  expect(walkedOut.board).toBe("boards/second.brd");
  await walkTo(page, "ArrowLeft", 60);
  await page.waitForFunction(
    () => window.__live?.board === "boards/third.brd" || window.__live?.error !== undefined,
    undefined,
    { timeout: 10_000 },
  );
  const entered = await page.evaluate(() => window.__live as LiveReport);
  expect(entered.error).toBeUndefined();
  expect(entered.board).toBe("boards/third.brd");
});