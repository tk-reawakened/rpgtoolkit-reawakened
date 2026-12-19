import { expect, test, type ElectronApplication, type FrameLocator, type Page } from "@playwright/test";
import { spawn } from "node:child_process";
import { createHash } from "node:crypto";
import { chmodSync, cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

import { newProjectMainFile, writeMainFile } from "@tk-reawakened/core";
import { CREATOR_TEST_CASE_NAME, CREATOR_TEST_SPEC_PATH, createCreatorTestFiles } from "@tk-reawakened/editor-vscode-test";
import { declaredProjectLayoutOfMainFromBytes } from "@tk-reawakened/editor-model";

import { createProjectFiles, type EditorBridge } from "@tk-reawakened/host-desktop/testing";
import { finishEditor, launchEditor } from "./editor-app.ts";

function mainBytes(gameTitle: string, projectPath = ""): Uint8Array {
  const written = writeMainFile({ ...newProjectMainFile(), gameTitle, projectPath });
  if (!written.ok) throw new Error("the fixture main file did not serialize");
  return written.value;
}

/** Answer the next save windows with `path` (`null` cancels), and count the windows asked for and the refusals shown. */
async function chooseInSaveWindow(app: ElectronApplication, path: string | null): Promise<void> {
  await app.evaluate(({ dialog }, chosen) => {
    const log = globalThis as unknown as { asked?: number; refusals?: number };
    log.asked ??= 0;
    log.refusals ??= 0;
    dialog.showSaveDialog = (async () => {
      log.asked = (log.asked ?? 0) + 1;
      return { canceled: chosen === null, filePath: chosen ?? "" };
    }) as typeof dialog.showSaveDialog;
    dialog.showMessageBox = (async () => {
      log.refusals = (log.refusals ?? 0) + 1;
      return { response: 0, checkboxChecked: false };
    }) as typeof dialog.showMessageBox;
  }, path);
}

async function saveAs(page: Page): Promise<void> {
  await page.keyboard.press("Control+Shift+P");
  await page.keyboard.type("Save Active Document As");
  await page.keyboard.press("Enter");
}
// CDP DragData.files produces trusted Chromium file-drop events with real local paths; synthetic DOM drops are ignored.
async function dropPaths(page: Page, paths: readonly string[]): Promise<void> {
  await page.locator("#open-project").scrollIntoViewIfNeeded();
  const target = await page.locator("#open-project").boundingBox();
  if (target === null) throw new Error("Open Project drop target is not visible.");

  const cdp = await page.context().newCDPSession(page);
  try {
    const data = { items: [], files: [...paths], dragOperationsMask: 1 };
    const x = target.x + target.width / 2;
    const y = target.y + target.height / 2;
    for (const type of ["dragEnter", "dragOver", "drop"] as const) {
      await cdp.send("Input.dispatchDragEvent", { type, x, y, data });
    }
  } finally {
    await cdp.detach();
  }
}

async function exerciseFirstWindowFailureCleanup(failRemoval: boolean): Promise<void> {
  const base = mkdtempSync(join(tmpdir(), "tkr-editor-first-window-"));
  const userData = join(base, "user-data");
  mkdirSync(userData);
  const child = spawn(process.execPath, ["-e", "setInterval(() => {}, 1_000)"], { stdio: "ignore" });
  let app: ElectronApplication | null = null;
  let primaryFailure: unknown;
  let cleanupStarted = false;
  let releaseShutdown!: () => void;
  let cleanupAttempts = 0;
  let childExitedWhenRemovalCalled = false;
  const shutdownGate = new Promise<void>((resolve) => { releaseShutdown = resolve; });

  try {
    await new Promise<void>((resolve, reject) => {
      child.once("spawn", () => resolve());
      child.once("error", reject);
    });
    const launchError = new Error("first window unavailable");
    app = {
      firstWindow: async () => { throw launchError; },
      process: () => child,
      evaluate: async () => {
        cleanupStarted = true;
        await shutdownGate;
        child.kill();
      },
      close: async () => { child.kill(); },
    } as unknown as ElectronApplication;
    const launch = async () => app!;
    const removeTemp: typeof rmSync = () => {
      cleanupAttempts++;
      childExitedWhenRemovalCalled = child.exitCode !== null || child.signalCode !== null;
      throw new Error("synthetic cleanup failure");
    };
    const overrides = failRemoval ? { launch, removeTemp } : { launch };
    let launchSettled = false;
    const launchPromise = launchEditor(null, userData, undefined, overrides);
    void launchPromise.then(
      () => { launchSettled = true; },
      () => { launchSettled = true; },
    );

    await expect.poll(() => cleanupStarted, { timeout: 2_000 }).toBe(true);
    // Flush promise reactions, not elapsed time: a fire-and-forget rejection would now be observable.
    await Promise.resolve();
    expect(launchSettled).toBe(false);
    releaseShutdown();
    await expect(launchPromise).rejects.toBe(launchError);

    expect(child.exitCode !== null || child.signalCode !== null).toBe(true);
    if (failRemoval) {
      expect(cleanupAttempts).toBe(1);
      expect(childExitedWhenRemovalCalled).toBe(true);
      expect(existsSync(userData)).toBe(true);
    } else {
      expect(existsSync(userData)).toBe(false);
    }
    primaryFailure = launchError;
  } catch (error) {
    primaryFailure = error;
    throw error;
  } finally {
    releaseShutdown();
    await finishEditor(app, userData, primaryFailure);
    await finishEditor(null, base, primaryFailure);
  }
  expect(existsSync(base)).toBe(false);
}

test("failed first-window launch awaits successful cleanup before rejection", async () => {
  await exerciseFirstWindowFailureCleanup(false);
});

test("failed first-window launch preserves its error when cleanup fails", async () => {
  await exerciseFirstWindowFailureCleanup(true);
});

// Run-preview proofs (#5098). Each flow gets its own small project and a fresh editor, so a stall fails the one flow that
// stalled, close to where it stalled, instead of a single long test that only reports its overall timeout. Every Electron
// process, including the second editor window, is shut down through `finishEditor`, which is bounded.
//
// fast-test exception (AGENTS.md "Tests stay fast"): each boots the real desktop editor, which no pure-function test covers,
// so each takes about 2-5 s, mostly Electron start-up. Splitting the former 11-18 s test is what keeps them this short.
type RunProject = {
  base: string;
  program: string;
  programFixture: string;
  page: Page;
  playerErrors: string[];
};

/** A copy of the spec example game with a startup program, a fixture program and the creator test files, open in an editor. */
async function withRunProject(name: string, body: (run: RunProject) => Promise<void>): Promise<void> {
  const base = realpathSync(mkdtempSync(join(tmpdir(), `tkr-editor-${name}-`)));
  const project = join(base, "project");
  cpSync(fileURLToPath(new URL("../../docs/spec/examples/game/", import.meta.url)), project, { recursive: true });
  const program = join(project, "Game", "Example", "Prg", "start.prg");
  const programFixture = join(project, "Game", "Example", "Prg", "fixture.prg");
  writeFileSync(program, 'mwin("Program fixture before edit")\nwait()\nmwincls()\n');
  writeFileSync(programFixture, 'mwin("Distinct program fixture result")\nwait()\nmwincls()\n');
  for (const file of createCreatorTestFiles()) {
    const path = join(project, ...file.path.split("/"));
    mkdirSync(join(path, ".."), { recursive: true });
    writeFileSync(path, file.bytes);
  }
  let running: ElectronApplication | null = null;
  let primaryFailure: unknown;
  try {
    const { app, page } = await launchEditor(project, join(base, "user-data"));
    running = app;
    const playerErrors: string[] = [];
    page.on("console", (message) => { if (message.type() === "error") playerErrors.push(message.text()); });
    page.on("pageerror", (error) => playerErrors.push(error.message));
    page.on("requestfailed", (request) => playerErrors.push(`${request.url()}: ${request.failure()?.errorText ?? "request failed"}`));
    await expect(page.getByLabel("Game title")).toBeVisible();
    await body({ base, program, programFixture, page, playerErrors });
  } catch (error) {
    primaryFailure = error;
    throw error;
  } finally {
    await finishEditor(running, base, primaryFailure);
  }
}

/** The text commands in the running game's current draw list. */
async function playerText(player: FrameLocator): Promise<string> {
  const text = await player.locator("#screen").evaluate(() => {
    const session = Reflect.get(window, "__session") as { engine: { drawList(): { commands: Array<{ kind: string; text?: string }> } } } | undefined;
    return session?.engine.drawList().commands.filter((command) => command.kind === "text").map((command) => command.text ?? "") ?? [];
  });
  return text.join(" ");
}

async function stopRun(page: Page): Promise<void> {
  await page.getByRole("group", { name: "Run", exact: true }).getByRole("button", { name: "Stop", exact: true }).click();
  await expect(page.locator('iframe[title="Running game"]')).toHaveCount(0);
}

test("a desktop run keeps its captured game revision while a second editor window saves the startup program", async () => {
  await withRunProject("run-freeze", async ({ base, program, page, playerErrors }) => {
    await page.getByRole("button", { name: "Run", exact: true }).click();
    const player = page.frameLocator('iframe[title="Running game"]');
    try {
      await expect(player.getByLabel("Game screen")).toBeVisible();
    } catch (error) {
      throw new Error(`${error instanceof Error ? error.message : String(error)}\n${playerErrors.join("\n")}`);
    }
    const isolatedFrame = page.frames().find((frame) => frame.url().startsWith("app://player/"));
    expect(isolatedFrame).toBeDefined();
    expect(await isolatedFrame!.evaluate(() => ({ origin: location.origin, editorBridge: typeof Reflect.get(window, "tkrEditor") })))
      .toEqual({ origin: "app://player", editorBridge: "undefined" });

    await expect(page.getByLabel("Current run")).toContainText("Running");
    const runSnapshot = page.getByLabel("Run snapshot");
    await expect(runSnapshot).toContainText("Main/example.gam");
    await expect.poll(() => playerText(player), { timeout: 5_000 }).toContain("Program fixture before edit");
    const gameRevision = runSnapshot.locator("dd").filter({ hasText: /^SHA-256 / });
    expect(await gameRevision.getAttribute("title")).toMatch(/^[0-9a-f]{64}$/);
    const manifestRevision = runSnapshot.locator("dd").filter({ hasText: /files, manifest/ });
    const originalManifest = await manifestRevision.getAttribute("title");
    expect(originalManifest).toMatch(/^[0-9a-f]{64}$/);

    // The editor's run surface replaces its workbench. A second real desktop editor window saves the same startup file
    // while this player remains live, exercising the disk-backed handoff without mutating its captured run snapshot.
    const editorUserData = join(base, "editor-user-data");
    const { app: editorApp, page: editorPage } = await launchEditor(join(base, "project"), editorUserData);
    let editingFailure: unknown;
    try {
      const game = editorPage.getByRole("complementary", { name: "Game", exact: true });
      await game.getByRole("button", { name: /start\.prg$/ }).click();
      const programTab = editorPage.getByRole("tab", { name: /start\.prg/ });
      await expect(programTab).toBeVisible();
      await programTab.click();
      await expect(editorPage.locator(".monaco-editor .view-lines")).toBeVisible();
      const programEditor = editorPage.getByRole("textbox", { name: /^Program text/ }).first();
      await programEditor.focus();
      await expect(programEditor).toBeFocused();
      await editorPage.keyboard.press("ControlOrMeta+A");
      await editorPage.keyboard.insertText('mwin("Program fixture after edit")\nwait()\nmwincls()\n');
      await editorPage.keyboard.press("ControlOrMeta+S");
      try {
        await expect.poll(() => readFileSync(program, "utf8")).toBe('mwin("Program fixture after edit")\nwait()\nmwincls()\n');
      } catch (error) {
        // What the editor itself says about the save, which the bytes on disk cannot tell.
        const state = await editorPage.locator(".tkr-program-state").allTextContents();
        const alerts = await editorPage.getByRole("alert").allTextContents();
        const text = await editorPage.locator(".monaco-editor .view-lines").first().textContent();
        throw new Error(`${error instanceof Error ? error.message : String(error)}\neditor state=${JSON.stringify(state)}\nalerts=${JSON.stringify(alerts)}\ntext=${JSON.stringify(text)}`);
      }
    } catch (error) {
      editingFailure = error;
      throw error;
    } finally {
      await finishEditor(editorApp, editorUserData, editingFailure);
    }

    await expect(manifestRevision).toHaveAttribute("title", originalManifest!);
    await expect(page.locator('iframe[title="Running game"]')).toHaveCount(1);
    await expect(player.getByLabel("Game screen")).toBeVisible();
    await expect.poll(() => playerText(player), { timeout: 5_000 }).toContain("Program fixture before edit");
    await stopRun(page);
  });
});

test("a desktop test-program run records the fixture revision it ran", async () => {
  await withRunProject("program-run", async ({ programFixture, page, playerErrors }) => {
    await page.getByRole("button", { name: "New run setup", exact: true }).click();
    const setup = page.getByRole("dialog", { name: "New run setup", exact: true });
    await setup.getByRole("tab", { name: "Test program", exact: true }).click();
    await setup.getByRole("combobox", { name: "Program", exact: true }).selectOption("Game/Example/Prg/fixture.prg");
    await setup.getByRole("combobox", { name: "Start board", exact: true }).selectOption("Game/Example/Boards/village.brd");
    await setup.getByRole("listbox", { name: "Party", exact: true }).selectOption("Game/Example/Chrs/ada.tem");
    await setup.getByRole("button", { name: "Test program", exact: true }).click();
    const programPlayer = page.frameLocator('iframe[title="Running game"]');
    await expect(programPlayer.getByLabel("Game screen")).toBeVisible();
    const snapshot = page.getByLabel("Run snapshot");
    await expect(snapshot).toContainText("Game/Example/Prg/fixture.prg");
    await expect(snapshot).toContainText("Game/Example/Boards/village.brd");
    const programRevision = snapshot.locator("dt").filter({ hasText: "Game/Example/Prg/fixture.prg" }).locator("xpath=following-sibling::dd[1]");
    await expect(programRevision).toContainText(/^SHA-256 [0-9a-f]{12}$/);
    expect(await programRevision.getAttribute("title")).toBe(createHash("sha256").update(readFileSync(programFixture)).digest("hex"));
    try {
      await expect.poll(() => playerText(programPlayer), { timeout: 5_000 }).toContain("Distinct program fixture result");
    } catch (error) {
      throw new Error(`${error instanceof Error ? error.message : String(error)}\nstatus=${await page.getByLabel("Current run").textContent()}\nframe=${await programPlayer.locator("#report").textContent()}\nerrors=${playerErrors.join("\n")}`);
    }
    await stopRun(page);
  });
});

test("a saved RPGCode test report keeps the source revision it ran, and a rerun reports the edited one", async () => {
  await withRunProject("saved-tests", async ({ page }) => {
    const testsButton = page.getByRole("button", { name: /^\W*Tests$/ });
    await expect(testsButton).toBeVisible();
    await testsButton.click();
    const tests = page.getByRole("region", { name: "Saved RPGCode tests" });
    await tests.getByRole("textbox", { name: "Case name contains" }).fill(CREATOR_TEST_CASE_NAME);
    await tests.getByRole("button", { name: "Run saved tests", exact: true }).click();
    await expect(tests.getByRole("status")).toContainText("Passed: 1 passing cases, 0 failing cases, 0 skipped cases.");
    const results = tests.getByRole("heading", { name: `Pass: ${CREATOR_TEST_CASE_NAME}`, exact: true }).locator("xpath=..");
    const creatorSnapshot = results.locator("details").filter({ hasText: "Saved run snapshot and fixture" }).locator("pre");
    const initialResult = await creatorSnapshot.textContent();
    expect(initialResult).toContain(CREATOR_TEST_SPEC_PATH);
    expect(initialResult).toContain('"fixture"');

    // A later RPGCode edit cannot rewrite a completed report. Rerunning the deliberately wrong expectation must produce
    // a visible failure tied to the new source revision.
    const sources = tests.locator("details").filter({ hasText: "Saved file revisions supplied to the framework" }).locator("pre");
    await expect(sources).toContainText(CREATOR_TEST_SPEC_PATH);
    const originalSources = await sources.textContent();
    await tests.getByRole("button", { name: CREATOR_TEST_SPEC_PATH, exact: true }).click();
    const specEditor = page.getByRole("textbox", { name: /^Program text/ }).first();
    await expect(page.locator("#settings .monaco-editor:visible .view-lines")).toBeVisible();
    await specEditor.focus();
    await expect(specEditor).toBeFocused();
    await page.keyboard.press("Backspace");
    const tileAssertion = page.locator("#settings .monaco-editor:visible .view-line")
      .filter({ hasText: 'expect(specValue("player.tileX")).toBe(2)' });
    await expect(tileAssertion).toBeVisible();
    await tileAssertion.click();
    await expect.poll(async () => {
      const lineTop = await tileAssertion.evaluate((element) => element.getBoundingClientRect().top);
      const caretTop = await page.locator("#settings .monaco-editor:visible .cursors-layer .cursor").first().evaluate((element) => element.getBoundingClientRect().top);
      return Math.abs(lineTop - caretTop);
    }).toBeLessThan(2);
    await page.keyboard.press("End");
    await page.keyboard.press("ArrowLeft");
    await page.keyboard.press("Backspace");
    await page.keyboard.insertText("3");
    await expect(page.locator("#settings .monaco-editor:visible .view-line")
      .filter({ hasText: 'expect(specValue("player.tileX")).toBe(3)' })).toBeVisible();
    await expect(page.getByRole("tab", { name: `${CREATOR_TEST_SPEC_PATH}, unsaved changes`, exact: true })).toBeVisible();
    await expect(creatorSnapshot).toHaveText(initialResult!);
    expect(await sources.textContent()).toBe(originalSources);

    await tests.getByRole("button", { name: "Run saved tests", exact: true }).click();
    await expect(tests.getByRole("status")).toContainText("Failed: 0 passing cases, 1 failing cases, 0 skipped cases.");
    const failedResult = tests.getByRole("heading", { name: `Fail: ${CREATOR_TEST_CASE_NAME}`, exact: true }).locator("xpath=..");
    await expect(failedResult.locator("tr[data-outcome='fail']")).toHaveCount(1);
    await expect(failedResult.locator("tr[data-outcome='fail'] td").nth(2)).toHaveText("3");
    await expect(failedResult.locator("tr[data-outcome='fail'] td").nth(3)).toHaveText("2");
    await expect(sources).toContainText(CREATOR_TEST_SPEC_PATH);
    expect(await sources.textContent()).not.toBe(originalSources);
  });
});

test("a saved desktop board-test setup runs at its board position", async () => {
  await withRunProject("board-run", async ({ page }) => {
    await page.getByRole("button", { name: "New run setup", exact: true }).click();
    const boardSetup = page.getByRole("dialog", { name: "New run setup", exact: true });
    await boardSetup.getByRole("tab", { name: "Test board", exact: true }).click();
    await boardSetup.getByRole("combobox", { name: "Board", exact: true }).selectOption("Game/Example/Boards/village.brd");
    await boardSetup.getByRole("listbox", { name: "Party", exact: true }).selectOption("Game/Example/Chrs/ada.tem");
    await boardSetup.getByRole("spinbutton", { name: "Column", exact: true }).fill("2");
    await boardSetup.getByRole("spinbutton", { name: "Row", exact: true }).fill("3");
    await boardSetup.getByRole("spinbutton", { name: "Layer", exact: true }).fill("1");
    await boardSetup.getByRole("textbox", { name: "Setup name", exact: true }).fill("Desktop board test");
    await boardSetup.getByRole("button", { name: "Save and run", exact: true }).click();
    await expect(boardSetup).toHaveCount(0);
    const boardPlayer = page.frameLocator('iframe[title="Running game"]');
    await expect(boardPlayer.getByLabel("Game screen")).toBeVisible();
    await expect(page.getByLabel("Run snapshot")).toContainText("Board test at Game/Example/Boards/village.brd (2, 3, layer 1)");
  });
});

test("a player without WebGL reports launch failure to the desktop editor", async () => {
  const base = realpathSync(mkdtempSync(join(tmpdir(), "tkr-editor-no-webgl-")));
  const project = join(base, "project");
  cpSync(fileURLToPath(new URL("../../docs/spec/examples/game/", import.meta.url)), project, { recursive: true });
  let running: ElectronApplication | null = null;
  try {
    const { app, page } = await launchEditor(project, join(base, "user-data"));
    running = app;
    await page.addInitScript(() => {
      if (location.origin !== "app://player") return;
      Object.defineProperty(HTMLCanvasElement.prototype, "getContext", { configurable: true, value: () => null });
    });
    await page.getByRole("button", { name: "Run", exact: true }).click();
    await expect(page.getByLabel("Current run")).toContainText("Failed", { timeout: 5_000 });
    await expect(page.getByLabel("Current run")).toContainText("WebGL2");
    await expect(page.locator('iframe[title="Running game"]')).toHaveCount(0);
  } finally {
    await finishEditor(running, base);
  }
});

test("outside changes are seen at once, and Save As stays inside the project", async () => {
  const base = realpathSync(mkdtempSync(join(tmpdir(), "tkr-editor-lifecycle-")));
  const project = join(base, "project");
  mkdirSync(join(project, "Main"), { recursive: true });
  const gam = join(project, "Main", "game.gam");
  writeFileSync(gam, mainBytes("Before"));
  let running: ElectronApplication | null = null;
  try {
    const { app, page } = await launchEditor(project, join(base, "user-data"));
    running = app;
    const errors: string[] = [];
    page.on("pageerror", (error) => errors.push(error.message));
    const title = page.getByLabel("Game title");
    await expect(title).toHaveValue("Before");

    // A document with nothing unsaved follows the file.
    writeFileSync(gam, mainBytes("Moved on"));
    await expect(title).toHaveValue("Moved on");
    await expect(page.locator(".tkr-settings-conflict")).toHaveCount(0);

    // Unsaved work is kept, the other version stays on disk, and the choice is offered.
    await title.fill("Mine");
    await page.getByLabel("Game title").press("Tab");
    writeFileSync(gam, mainBytes("Theirs"));
    await expect(page.locator(".tkr-settings-conflict")).toBeVisible();
    await expect(title).toHaveValue("Mine");
    expect(new Uint8Array(readFileSync(gam))).toEqual(mainBytes("Theirs"));

    // A cancelled save window writes nothing; a place outside the project is refused.
    await chooseInSaveWindow(app, null);
    await saveAs(page);
    // The next answer is set only once this window has been asked for, so each Save As gets its own.
    await expect.poll(() => app.evaluate(() => (globalThis as unknown as { asked: number }).asked)).toBe(1);
    expect(new Uint8Array(readFileSync(gam))).toEqual(mainBytes("Theirs"));
    const outside = join(base, "outside.gam");
    await chooseInSaveWindow(app, outside);
    await saveAs(page);
    await expect.poll(() => app.evaluate(() => (globalThis as unknown as { refusals: number }).refusals)).toBe(1);
    expect(existsSync(outside)).toBe(false);
    await expect(title).toHaveValue("Mine");

    // Inside the project the copy holds the unsaved work and the other program's file is left alone.
    const copy = join(project, "Main", "copy.gam");
    await chooseInSaveWindow(app, copy);
    await saveAs(page);
    await expect.poll(() => existsSync(copy)).toBe(true);
    await expect.poll(() => new Uint8Array(readFileSync(copy))).toEqual(mainBytes("Mine"));
    expect(new Uint8Array(readFileSync(gam))).toEqual(mainBytes("Theirs"));
    expect(errors).toEqual([]);
  } finally {
    await finishEditor(running, base);
  }
});
test("launching a .gam path opens its containing project without an OS association", async () => {
  const base = realpathSync(mkdtempSync(join(tmpdir(), "tkr-editor-game-launch-")));
  const project = join(base, "project");
  mkdirSync(join(project, "Main"), { recursive: true });
  const gam = join(project, "Main", "game.gam");
  writeFileSync(gam, mainBytes("Opened from file"));
  writeFileSync(join(project, "Main", "sibling.gam"), mainBytes("Wrong sibling"));
  const unreadable = join(project, "Assets", "unreadable");
  mkdirSync(unreadable, { recursive: true });
  writeFileSync(join(unreadable, "file.bin"), "not a project main");
  if (process.platform === "linux") chmodSync(unreadable, 0);
  let running: ElectronApplication | null = null;
  try {
    const { app, page } = await launchEditor(project, join(base, "user-data"), gam);
    running = app;
    const errors: string[] = [];
    page.on("pageerror", (error) => errors.push(error.message));
    await expect(page.getByLabel("Game title")).toHaveValue("Opened from file");
    expect(errors).toEqual([]);
  } finally {
    try { chmodSync(unreadable, 0o755); } catch { /* The folder may not exist if setup failed. */ }
    await finishEditor(running, base);
  }
});

test("launching a .gam path validates its declared Toolkit project folder", async () => {
  const base = realpathSync(mkdtempSync(join(tmpdir(), "tkr-editor-toolkit-launch-")));
  const project = join(base, "project");
  mkdirSync(join(project, "Main"), { recursive: true });
  mkdirSync(join(project, "Game", "demo", "Boards"), { recursive: true });
  writeFileSync(join(project, "Game", "demo", "Boards", "layout-proof.txt"), "asset belongs to the declared Toolkit layout");
  const gam = join(project, "Main", "start.gam");
  writeFileSync(gam, mainBytes("Toolkit layout", "demo"));
  let running: ElectronApplication | null = null;
  try {
    const files = await createProjectFiles(project);
    const layout = await declaredProjectLayoutOfMainFromBytes(files, mainBytes("Toolkit layout", "demo"), "Main/start.gam");
    expect(layout).toEqual({ projectFolder: "Game/demo" });
    const assets = await files.list("Game/demo/Boards");
    if (!assets.ok) throw new Error("the declared Toolkit board folder could not be listed");
    expect(assets.value.map(({ name }) => name)).toEqual(["layout-proof.txt"]);

    const { app, page } = await launchEditor(project, join(base, "user-data"), gam);
    running = app;
    await expect(page.getByLabel("Game title")).toHaveValue("Toolkit layout");
  } finally {
    await finishEditor(running, base);
  }
});

test("a later exact Finder entry preempts an earlier multi-game chooser", async () => {
  const base = realpathSync(mkdtempSync(join(tmpdir(), "tkr-editor-entry-priority-")));
  const project = join(base, "project");
  mkdirSync(join(project, "Main"), { recursive: true });
  const exactMain = join(project, "Main", "exact.gam");
  writeFileSync(join(project, "Main", "first.gam"), mainBytes("Folder first"));
  writeFileSync(join(project, "Main", "second.gam"), mainBytes("Folder second"));
  writeFileSync(exactMain, mainBytes("Exact Finder game"));
  let running: ElectronApplication | null = null;
  try {
    const { app, page } = await launchEditor(project, join(base, "user-data"));
    running = app;
    await expect(page.locator("#project-game")).toBeVisible();
    await app.evaluate(({ app }, path) => {
      app.emit("open-file", { preventDefault: () => {} }, path);
    }, exactMain);
    await expect(page.locator("#project-game")).toBeHidden();
    await expect(page.getByLabel("Game title")).toHaveValue("Exact Finder game");
  } finally {
    await finishEditor(running, base);
  }
});

test("reopening another main in the same root keeps its new filesystem watch", async () => {
  const base = realpathSync(mkdtempSync(join(tmpdir(), "tkr-editor-watch-lease-")));
  const project = join(base, "project");
  mkdirSync(join(project, "Main"), { recursive: true });
  const firstMain = join(project, "Main", "first.gam");
  const secondMain = join(project, "Main", "second.gam");
  writeFileSync(firstMain, mainBytes("First game"));
  writeFileSync(secondMain, mainBytes("Second before"));
  let running: ElectronApplication | null = null;
  try {
    const { app, page } = await launchEditor(project, join(base, "user-data"));
    running = app;
    await expect(page.locator("#project-game")).toBeVisible();
    await page.locator("#project-game").selectOption("Main/first.gam");
    await page.getByRole("button", { name: "Open selected game" }).click();
    const title = page.getByLabel("Game title");
    await expect(title).toHaveValue("First game");
    await app.evaluate(({ app }, path) => {
      app.emit("open-file", { preventDefault: () => {} }, path);
    }, secondMain);
    await expect(title).toHaveValue("Second before");
    writeFileSync(secondMain, mainBytes("Second after"));
    await expect(title).toHaveValue("Second after");
  } finally {
    await finishEditor(running, base);
  }
});

test("discarding a candidate while activation is being rechecked cannot switch projects", async () => {
  const base = realpathSync(mkdtempSync(join(tmpdir(), "tkr-editor-activation-race-")));
  const project = join(base, "current");
  const candidate = join(base, "candidate");
  mkdirSync(join(project, "Main"), { recursive: true });
  mkdirSync(join(candidate, "Main"), { recursive: true });
  writeFileSync(join(project, "Main", "current.gam"), mainBytes("Current project"));
  const candidateMain = join(candidate, "Main", "candidate.gam");
  writeFileSync(candidateMain, mainBytes("Discarded project"));
  let running: ElectronApplication | null = null;
  try {
    const { app, page } = await launchEditor(project, join(base, "user-data"));
    running = app;
    await expect(page.getByLabel("Game title")).toHaveValue("Current project");
    await app.evaluate(({ dialog }, folder) => {
      dialog.showOpenDialog = (async () => ({ canceled: false, filePaths: [folder] })) as typeof dialog.showOpenDialog;
    }, candidate);
    const activation = await page.evaluate(async () => {
      const bridge = (globalThis as unknown as { readonly tkrEditor: EditorBridge }).tkrEditor;
      const staged = await bridge.openProject();
      if (!staged.ok) throw new Error(staged.error.message);
      const mainPath = staged.value.mainPaths[0];
      if (mainPath === undefined) throw new Error("the candidate has no main path");
      const verified = await bridge.verifyProjectEntry({ candidateId: staged.value.candidateId, mainPath });
      if (!verified.ok) throw new Error(verified.error.message);
      const pending = bridge.activateProject({ candidateId: staged.value.candidateId, mainPath, digest: verified.value.digest });
      const discarded = await bridge.discardProjectEntry({ candidateId: staged.value.candidateId });
      if (!discarded.ok) throw new Error(discarded.error.message);
      return await pending;
    });
    expect(activation.ok).toBe(false);
    await expect(page.getByLabel("Game title")).toHaveValue("Current project");
  } finally {
    await finishEditor(running, base);
  }
});

test("a newer activation supersedes an earlier in-flight activation", async () => {
  const base = realpathSync(mkdtempSync(join(tmpdir(), "tkr-editor-activation-order-")));
  const project = join(base, "current");
  const earlier = join(base, "earlier");
  const latest = join(base, "latest");
  for (const folder of [project, earlier, latest]) mkdirSync(join(folder, "Main"), { recursive: true });
  writeFileSync(join(project, "Main", "current.gam"), mainBytes("Current project"));
  writeFileSync(join(earlier, "Main", "game.gam"), mainBytes("Earlier candidate"));
  writeFileSync(join(latest, "Main", "game.gam"), mainBytes("Latest candidate"));
  let running: ElectronApplication | null = null;
  try {
    const { app, page } = await launchEditor(project, join(base, "user-data"));
    running = app;
    await app.evaluate(({ dialog }, folders) => {
      let next = 0;
      dialog.showOpenDialog = (async () => ({ canceled: false, filePaths: [folders[next++]!] })) as typeof dialog.showOpenDialog;
    }, [earlier, latest]);
    const activationResults = await page.evaluate(async () => {
      const bridge = (globalThis as unknown as { readonly tkrEditor: EditorBridge }).tkrEditor;
      const original = await bridge.initialProject();
      if (original === null || !original.ok) throw new Error("the original project could not be staged");
      const originalProjectId = original.value.project.id;
      const requests: Array<{ candidateId: string; mainPath: string; digest: string; projectId: string }> = [];
      for (let index = 0; index < 2; index += 1) {
        const staged = await bridge.openProject();
        if (!staged.ok) throw new Error(staged.error.message);
        const mainPath = staged.value.mainPaths[0];
        if (mainPath === undefined) throw new Error("the candidate has no main path");
        const verified = await bridge.verifyProjectEntry({ candidateId: staged.value.candidateId, mainPath });
        if (!verified.ok) throw new Error(verified.error.message);
        requests.push({
          candidateId: staged.value.candidateId,
          mainPath,
          digest: verified.value.digest,
          projectId: staged.value.project.id,
        });
      }
      const first = bridge.activateProject({
        candidateId: requests[0]!.candidateId,
        mainPath: requests[0]!.mainPath,
        digest: requests[0]!.digest,
      });
      const second = bridge.activateProject({
        candidateId: requests[1]!.candidateId,
        mainPath: requests[1]!.mainPath,
        digest: requests[1]!.digest,
      });
      const [firstResult, secondResult] = await Promise.all([first, second]);
      const earlierWrite = await bridge.fs({
        op: "write",
        projectId: requests[0]!.projectId,
        path: "activation-proof.txt",
        bytes: Uint8Array.of(1),
      });
      const latestWrite = await bridge.fs({
        op: "write",
        projectId: requests[1]!.projectId,
        path: "activation-proof.txt",
        bytes: Uint8Array.of(1),
      });
      const originalWrite = await bridge.fs({
        op: "write",
        projectId: originalProjectId,
        path: "activation-proof.txt",
        bytes: Uint8Array.of(1),
      });
      return {
        first: firstResult.ok,
        firstError: firstResult.ok ? null : firstResult.error.code,
        second: secondResult.ok,
        latestHandleMatches: secondResult.ok && secondResult.value.id === requests[1]!.projectId,
        earlierAuthority: earlierWrite.ok ? "allowed" : earlierWrite.error.code,
        latestAuthority: latestWrite.ok ? "allowed" : latestWrite.error.code,
        originalAuthority: originalWrite.ok ? "allowed" : originalWrite.error.code,
      };
    });
    expect(activationResults).toEqual({
      first: false,
      firstError: "invalid-request",
      second: true,
      latestHandleMatches: true,
      earlierAuthority: "permission-denied",
      latestAuthority: "allowed",
      originalAuthority: "permission-denied",
    });
    expect(existsSync(join(earlier, "activation-proof.txt"))).toBe(false);
    expect(existsSync(join(latest, "activation-proof.txt"))).toBe(true);
    expect(existsSync(join(project, "activation-proof.txt"))).toBe(false);
  } finally {
    await finishEditor(running, base);
  }
});

test("an invalid later activation does not cancel an earlier valid switch", async () => {
  const base = realpathSync(mkdtempSync(join(tmpdir(), "tkr-editor-activation-invalid-")));
  const project = join(base, "current");
  const valid = join(base, "valid");
  const invalid = join(base, "invalid");
  for (const folder of [project, valid, invalid]) mkdirSync(join(folder, "Main"), { recursive: true });
  writeFileSync(join(project, "Main", "current.gam"), mainBytes("Current project"));
  writeFileSync(join(valid, "Main", "game.gam"), mainBytes("Valid candidate"));
  writeFileSync(join(invalid, "Main", "game.gam"), mainBytes("Candidate before change"));
  let running: ElectronApplication | null = null;
  try {
    const { app, page } = await launchEditor(project, join(base, "user-data"));
    running = app;
    await app.evaluate(({ dialog }, folders) => {
      let next = 0;
      dialog.showOpenDialog = (async () => ({ canceled: false, filePaths: [folders[next++]!] })) as typeof dialog.showOpenDialog;
    }, [valid, invalid]);
    const requests = await page.evaluate(async () => {
      const bridge = (globalThis as unknown as { readonly tkrEditor: EditorBridge }).tkrEditor;
      const original = await bridge.initialProject();
      if (original === null || !original.ok) throw new Error("the original project could not be staged");
      const originalProjectId = original.value.project.id;
      const candidates: Array<{ candidateId: string; mainPath: string; digest: string; projectId: string }> = [];
      for (let index = 0; index < 2; index += 1) {
        const staged = await bridge.openProject();
        if (!staged.ok) throw new Error(staged.error.message);
        const mainPath = staged.value.mainPaths[0];
        if (mainPath === undefined) throw new Error("the candidate has no main path");
        const verified = await bridge.verifyProjectEntry({ candidateId: staged.value.candidateId, mainPath });
        if (!verified.ok) throw new Error(verified.error.message);
        candidates.push({
          candidateId: staged.value.candidateId,
          mainPath,
          digest: verified.value.digest,
          projectId: staged.value.project.id,
        });
      }
      return { candidates, originalProjectId };
    });
    writeFileSync(join(invalid, "Main", "game.gam"), mainBytes("Candidate changed after verification"));
    const activationResults = await page.evaluate(async ({ candidates, originalProjectId }) => {
      const bridge = (globalThis as unknown as { readonly tkrEditor: EditorBridge }).tkrEditor;
      const [validResult, invalidResult] = await Promise.all([
        bridge.activateProject({
          candidateId: candidates[0]!.candidateId,
          mainPath: candidates[0]!.mainPath,
          digest: candidates[0]!.digest,
        }),
        bridge.activateProject({
          candidateId: candidates[1]!.candidateId,
          mainPath: candidates[1]!.mainPath,
          digest: candidates[1]!.digest,
        }),
      ]);
      const validWrite = await bridge.fs({
        op: "write",
        projectId: candidates[0]!.projectId,
        path: "activation-proof.txt",
        bytes: Uint8Array.of(1),
      });
      const invalidWrite = await bridge.fs({
        op: "write",
        projectId: candidates[1]!.projectId,
        path: "activation-proof.txt",
        bytes: Uint8Array.of(1),
      });
      const originalWrite = await bridge.fs({
        op: "write",
        projectId: originalProjectId,
        path: "activation-proof.txt",
        bytes: Uint8Array.of(1),
      });
      return {
        valid: validResult.ok,
        validHandleId: validResult.ok ? validResult.value.id : null,
        invalid: invalidResult.ok,
        invalidError: invalidResult.ok ? null : invalidResult.error.code,
        validAuthority: validWrite.ok ? "allowed" : validWrite.error.code,
        invalidAuthority: invalidWrite.ok ? "allowed" : invalidWrite.error.code,
        originalAuthority: originalWrite.ok ? "allowed" : originalWrite.error.code,
      };
    }, requests);
    expect(activationResults).toEqual({
      valid: true,
      validHandleId: requests.candidates[0]!.projectId,
      invalid: false,
      invalidError: "unavailable",
      validAuthority: "allowed",
      invalidAuthority: "permission-denied",
      originalAuthority: "permission-denied",
    });
    expect(existsSync(join(valid, "activation-proof.txt"))).toBe(true);
    expect(existsSync(join(invalid, "activation-proof.txt"))).toBe(false);
    expect(existsSync(join(project, "activation-proof.txt"))).toBe(false);
  } finally {
    await finishEditor(running, base);
  }
});

test("trusted folder drops let the creator choose a game", async () => {
  const base = realpathSync(mkdtempSync(join(tmpdir(), "tkr-editor-folder-drop-")));
  const folder = join(base, "folder");
  mkdirSync(join(folder, "Main"), { recursive: true });
  writeFileSync(join(folder, "Main", "one.gam"), mainBytes("Folder first"));
  writeFileSync(join(folder, "Main", "two.gam"), mainBytes("Folder choice"));
  let running: ElectronApplication | null = null;
  try {
    const { app, page } = await launchEditor(null, join(base, "user-data"));
    running = app;
    await dropPaths(page, [folder]);
    await expect(page.getByRole("button", { name: "Open selected game" })).toBeVisible();
    await page.locator("#project-game").selectOption("Main/two.gam");
    await page.getByRole("button", { name: "Open selected game" }).click();
    await expect(page.getByLabel("Game title")).toHaveValue("Folder choice");
  } finally {
    await finishEditor(running, base);
  }
});

test("trusted .gam drops open the exact game and reject multiple paths", async () => {
  const base = realpathSync(mkdtempSync(join(tmpdir(), "tkr-editor-game-drop-")));
  const direct = join(base, "direct");
  mkdirSync(join(direct, "Main"), { recursive: true });
  const selectedMain = join(direct, "Main", "selected.gam");
  const siblingMain = join(direct, "Main", "sibling.gam");
  writeFileSync(selectedMain, mainBytes("Dropped exact game"));
  writeFileSync(siblingMain, mainBytes("Wrong sibling"));
  let running: ElectronApplication | null = null;
  try {
    const { app, page } = await launchEditor(null, join(base, "user-data"));
    running = app;
    await dropPaths(page, [selectedMain, siblingMain]);
    await expect(page.locator("#host-status")).toContainText("Drop exactly one project folder or one .gam file.");
    await dropPaths(page, [selectedMain]);
    await expect(page.getByLabel("Game title")).toHaveValue("Dropped exact game");
  } finally {
    await finishEditor(running, base);
  }
});

test("Finder open-file recreates a window that was closed while the app stayed open", async () => {
  test.skip(process.platform !== "darwin", "macOS keeps the app running after its last window closes.");
  const base = realpathSync(mkdtempSync(join(tmpdir(), "tkr-editor-open-file-")));
  const project = join(base, "project");
  const candidate = join(base, "candidate");
  mkdirSync(join(project, "Main"), { recursive: true });
  mkdirSync(join(candidate, "Main"), { recursive: true });
  writeFileSync(join(project, "Main", "current.gam"), mainBytes("current"));
  const candidateMain = join(candidate, "Main", "candidate.gam");
  writeFileSync(candidateMain, mainBytes("opened from Finder"));
  let running: ElectronApplication | null = null;
  try {
    const { app, page } = await launchEditor(project, join(base, "user-data"));
    running = app;
    await app.evaluate(({ dialog }, folder) => {
      dialog.showOpenDialog = (async () => ({ canceled: false, filePaths: [folder] })) as typeof dialog.showOpenDialog;
    }, candidate);
    const staleRequest = await page.evaluate(async () => {
      const bridge = (globalThis as unknown as { readonly tkrEditor: EditorBridge }).tkrEditor;
      const staged = await bridge.openProject();
      if (!staged.ok) throw new Error(staged.error.message);
      const mainPath = staged.value.mainPaths[0];
      if (mainPath === undefined) throw new Error("the candidate has no main path");
      const verified = await bridge.verifyProjectEntry({ candidateId: staged.value.candidateId, mainPath });
      if (!verified.ok) throw new Error(verified.error.message);
      return { candidateId: staged.value.candidateId, mainPath, digest: verified.value.digest };
    });
    await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0]!.close());
    await expect.poll(() => app.windows().length).toBe(0);
    await app.evaluate(({ app }, path) => {
      app.emit("open-file", { preventDefault: () => {} }, path);
    }, candidateMain);
    await expect.poll(() => app.windows().length).toBe(1);
    const reopened = app.windows()[0]!;
    await expect(reopened.getByLabel("Game title")).toHaveValue("opened from Finder");
    const staleActivation = await reopened.evaluate(async (request) => {
      const bridge = (globalThis as unknown as { readonly tkrEditor: EditorBridge }).tkrEditor;
      return bridge.activateProject(request);
    }, staleRequest);
    expect(staleActivation.ok).toBe(false);
    await expect(reopened.getByLabel("Game title")).toHaveValue("opened from Finder");
  } finally {
    await finishEditor(running, base);
  }
});

test("a linked project root is rejected without losing the current project's file authority", async () => {
  test.skip(process.platform === "win32", "Windows symlink creation is not guaranteed in CI.");
  const base = realpathSync(mkdtempSync(join(tmpdir(), "tkr-editor-linked-entry-")));
  const project = join(base, "project");
  const linked = join(base, "linked-project");
  mkdirSync(join(project, "Main"), { recursive: true });
  const currentMain = join(project, "Main", "current.gam");
  writeFileSync(currentMain, mainBytes("current"));
  symlinkSync(project, linked, "dir");
  let running: ElectronApplication | null = null;
  try {
    const { app, page } = await launchEditor(project, join(base, "user-data"));
    running = app;
    const title = page.getByLabel("Game title");
    await title.fill("still here");
    await title.press("Tab");
    await app.evaluate(({ dialog }, folder) => {
      dialog.showOpenDialog = (async () => ({ canceled: false, filePaths: [folder] })) as typeof dialog.showOpenDialog;
    }, linked);
    await page.keyboard.press("Control+Shift+P");
    await page.keyboard.type("Open Project Folder");
    await page.keyboard.press("Enter");
    await expect(page.locator("#host-status")).toContainText("link");
    await expect(title).toHaveValue("still here");
    await page.locator(".tkr-workbench-save").click();
    await expect(page.locator(".tkr-settings-state")).toHaveText("All changes saved");
    expect(new Uint8Array(readFileSync(currentMain))).toEqual(mainBytes("still here"));
  } finally {
    await finishEditor(running, base);
  }
});
test("picker and game-choice cancellation preserve an unapplied field draft", async () => {
  const base = realpathSync(mkdtempSync(join(tmpdir(), "tkr-editor-entry-cancel-")));
  const project = join(base, "project");
  const candidate = join(base, "candidate");
  mkdirSync(join(project, "Main"), { recursive: true });
  mkdirSync(join(candidate, "Main"), { recursive: true });
  const currentMain = join(project, "Main", "current.gam");
  writeFileSync(currentMain, mainBytes("current"));
  writeFileSync(join(candidate, "Main", "one.gam"), mainBytes("one"));
  writeFileSync(join(candidate, "Main", "two.gam"), mainBytes("two"));
  let running: ElectronApplication | null = null;
  try {
    const { app, page } = await launchEditor(project, join(base, "user-data"));
    running = app;
    const title = page.getByLabel("Game title");
    await title.fill("Draft kept");
    const openProject = async (): Promise<void> => {
      await page.getByRole("button", { name: "Command palette" }).click();
      await page.keyboard.type("Open Project");
      await page.keyboard.press("Enter");
    };

    await app.evaluate(({ dialog }) => {
      dialog.showOpenDialog = (async () => ({ canceled: true, filePaths: [] })) as typeof dialog.showOpenDialog;
    });
    await openProject();
    await expect(title).toHaveValue("Draft kept");

    await app.evaluate(({ dialog }, folder) => {
      dialog.showOpenDialog = (async () => ({ canceled: false, filePaths: [folder] })) as typeof dialog.showOpenDialog;
    }, candidate);
    await openProject();
    await expect(page.locator("#project-game")).toBeVisible();
    await page.locator("#cancel-game-choice").click();
    await expect(page.locator("#host-status")).toContainText("cancelled");
    await expect(title).toHaveValue("Draft kept");

    await title.press("Tab");
    await page.locator(".tkr-workbench-save").click();
    await expect(page.locator(".tkr-settings-state")).toHaveText("All changes saved");
    expect(new Uint8Array(readFileSync(currentMain))).toEqual(mainBytes("Draft kept"));
  } finally {
    await finishEditor(running, base);
  }
});
test("a broken recent-projects file does not deny an explicitly opened project", async () => {
  const base = realpathSync(mkdtempSync(join(tmpdir(), "tkr-editor-profile-")));
  const project = join(base, "Game");
  const userData = join(base, "user-data");
  const game = join(project, "Main", "game.gam");
  mkdirSync(join(project, "Main"), { recursive: true });
  mkdirSync(userData, { recursive: true });
  writeFileSync(game, mainBytes("Profile-proof game"));
  // A directory where the recent-projects file belongs fails both reading it and writing it.
  mkdirSync(join(userData, "recent-projects.json"));
  let running: ElectronApplication | null = null;
  try {
    const opened = await launchEditor(project, userData);
    running = opened.app;
    await expect(opened.page.getByLabel("Game title")).toHaveValue("Profile-proof game");
    await opened.app.close();
    running = null;

    // Launching without a project must still reach the editor; the unreadable list only means none opens by itself.
    const bare = await launchEditor(null, userData);
    running = bare.app;
    await expect(bare.page.getByLabel("Game title")).toHaveCount(0);
    await expect(bare.page.locator("#open-project")).toBeVisible();
  } finally {
    await finishEditor(running, base);
  }
});


