import { expect, test, _electron as electron, type Page } from "@playwright/test";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import type { LiveSession } from "@tk-reawakened/runner-web/live-session";
import { bootPublishedPackage } from "@tk-reawakened/editor-vscode-test/package-playback";
import { createTitleProject, exportTitleProject } from "@tk-reawakened/editor-vscode-test/title-project";
import { electronBinary } from "../../desktop/electron-binary.mjs";

// #5163: a player names a save in the exported Demo with an ordinary keyboard, and finds it again after a restart. It
// needs the shipping pages: the engine's prompt draws no text field, so only a page's own field can take the name, and
// only the host's storage can bring the save back.

const root = fileURLToPath(new URL("../../../", import.meta.url));

// Each test starts the real exported game twice, with up to 25 s allowed for each start.
test.describe.configure({ timeout: 120_000 });

type PlayerWindow = Window & { __session?: LiveSession; __live?: { readonly error?: string }; __tkrDiagnostics?: () => boolean; __padButtons?: number[] };

/** What the player can act on now. The stock menu draws on a surface, so its state is read from the running script. */
function game(page: Page) {
  return page.evaluate(() => {
    const { __session: session, __live: live } = window as PlayerWindow;
    if (live?.error !== undefined) throw new Error(live.error);
    if (session === undefined) return null;
    const { engine } = session;
    const { threads, globals } = engine.debugView();
    const thread = threads.find((item) => item.frames.length > 0);
    const read = (expression: string) => (thread === undefined ? null : engine.evaluate(expression, thread.id).value);
    return {
      board: session.boardKey(),
      openingDone: globals.find((item) => item.name.toLowerCase() === "demo_opening_done")?.value === 1,
      titleFocus: engine.accessibilityTree().flatMap((surface) => surface.children.filter((item) => item.focused).map((item) => item.label)),
      scripts: threads.reduce((count, item) => count + item.frames.length, 0),
      waitingFor: thread?.wait?.kind ?? null,
      menuScreens: read("stockMenu.context.menu.screens.length"),
      menuRow: read("stockMenu.context.menu.screens[0].selection"),
      menuMessage: read("stockMenu.message"),
      firstSave: read("stockMenu.saveNames[0]"),
      prompt: engine.activeTextPrompt()?.question ?? null,
      drawnText: engine.drawList(0).commands.flatMap((command) => (command.kind === "text" ? [command.text] : [])),
    };
  });
}

/** The menu drops a key that arrives before it listens, so each menu step also waits until it does. */
const LISTENING = { waitingFor: "input.key" } as const;

type Game = NonNullable<Awaited<ReturnType<typeof game>>>;

/** Presses a key as a person does: long enough for a 60 Hz tick to see it. Then waits for what it should cause. */
async function press(page: Page, key: string, expected: Partial<Game>): Promise<void> {
  await page.keyboard.press(key, { delay: 60 });
  await expect.poll(() => game(page), { message: `after ${key}` }).toMatchObject(expected);
}

const exportDemo = async () => exportTitleProject(await createTitleProject());

/** New Game, then Save, with New save selected. */
async function reachNewSave(page: Page): Promise<void> {
  await expect.poll(() => game(page), { timeout: 25_000 }).toMatchObject({ titleFocus: ["New Game"] });
  await press(page, "Enter", { board: "boards/home.brd" });
  // Read through the opening's messages until the player is free to act.
  await expect(async () => {
    if ((await game(page))?.openingDone !== true) await page.keyboard.press("Enter", { delay: 60 });
    expect(await game(page)).toMatchObject({ openingDone: true, scripts: 0 });
  }).toPass({ timeout: 20_000, intervals: [250] });

  await press(page, "Enter", { ...LISTENING, menuScreens: 1, menuRow: 0 });
  for (const menuRow of [1, 2, 3]) await press(page, "ArrowDown", { ...LISTENING, menuRow });
  // The list of saves takes over the menu's cursor, so it starts again at the first row.
  await press(page, "Enter", { ...LISTENING, menuRow: 0 });
}

/** A new game saved with a typed name, confirmed with Enter in the field or Space on its OK button. */
async function saveWithName(page: Page, confirm: "Enter" | "Space"): Promise<void> {
  await reachNewSave(page);
  // Enter is still held, and repeating, when the field opens. That must not answer it, and the game must see the release.
  await page.evaluate(() => { window.addEventListener("keyup", (event) => { document.body.dataset["released"] = event.key; }); });
  await page.keyboard.down("Enter");
  const field = page.getByRole("dialog").getByRole("textbox", { name: "Save name" });
  await expect(field).toBeFocused();
  await page.keyboard.down("Enter");
  await page.keyboard.up("Enter");
  expect(await page.evaluate(() => document.body.dataset["released"])).toBe("Enter");
  // The on-screen confirm button carries no text, so it would throw the name away.
  await expect(page.getByRole("button", { name: "Confirm" })).toBeHidden();
  await page.keyboard.type("My save 1");
  await expect(field).toHaveValue("My save 1");
  if (confirm === "Space") await page.getByRole("dialog").getByRole("button", { name: "OK" }).focus();
  await press(page, confirm, { prompt: null, menuMessage: "Saved My save 1" });
  await expect(field).toHaveCount(0);
}

/** From a fresh title screen, Continue lists the save by name and loads it. */
async function continueSave(page: Page): Promise<void> {
  await expect.poll(() => game(page), { timeout: 25_000 }).toMatchObject({ titleFocus: ["New Game"] });
  await press(page, "ArrowRight", { titleFocus: ["Continue"] });
  await press(page, "Enter", { ...LISTENING, firstSave: "my save 1" });
  // The save was made inside the menu, so the menu comes back, without the answered prompt over it.
  await press(page, "Enter", { board: "boards/home.brd", openingDone: true, menuMessage: "Saved My save 1", prompt: null, drawnText: [] });
  await expect(page.getByRole("dialog")).toHaveCount(0);
}

test.describe("browser player", () => {
  // The package is served by `page.route`, which cannot answer the player's service worker.
  test.use({ serviceWorkers: "block", hasTouch: true });

  test("a player names a save, and Continue finds it after a reload", async ({ page }) => {
    const exported = await exportDemo();
    await bootPublishedPackage(page, expect, {
      archiveName: exported.package.fileName, archive: exported.package.bytes, descriptor: exported.descriptor.bytes,
    }, "/packages/runner-web/app/index.html?mode=streaming");
    await saveWithName(page, "Space");
    await expect(page.getByRole("button", { name: "Confirm" }), "the touch buttons come back").toBeVisible();
    await page.reload();
    await continueSave(page);
  });

  test("a controller confirms or cancels the typed name, and a held key types nothing (#5325)", async ({ page }) => {
    await page.addInitScript(() => {
      const view = window as PlayerWindow;
      view.__padButtons = [];
      navigator.getGamepads = () => [{
        index: 0, connected: true, mapping: "standard", axes: [0, 0],
        buttons: Array.from({ length: 17 }, (_, index) => ({ pressed: view.__padButtons!.includes(index) })),
      } as unknown as Gamepad];
    });
    const button = async (index: number): Promise<void> => {
      await page.evaluate((pressed) => { (window as PlayerWindow).__padButtons = [pressed]; }, index);
      // Held for several frames, as a thumb does; the release must not answer anything either.
      await page.evaluate(() => new Promise<void>((resolve) => { let left = 6; const step = () => { left -= 1; if (left === 0) resolve(); else requestAnimationFrame(step); }; step(); }));
      await page.evaluate(() => { (window as PlayerWindow).__padButtons = []; });
    };
    const exported = await exportDemo();
    await bootPublishedPackage(page, expect, {
      archiveName: exported.package.fileName, archive: exported.package.bytes, descriptor: exported.descriptor.bytes,
    }, "/packages/runner-web/app/index.html?mode=streaming");
    await reachNewSave(page);
    const field = page.getByRole("dialog").getByRole("textbox", { name: "Save name" });
    await page.keyboard.down("Space");
    await expect(field).toBeFocused();
    await page.keyboard.down("Space");
    await page.keyboard.up("Space");
    await expect(field).toHaveValue("");
    await page.keyboard.type("A b");
    await expect(field, "a Space pressed in the field is typed").toHaveValue("A b");
    const diagnostics = (): Promise<boolean | undefined> => page.evaluate(() => (window as PlayerWindow).__tkrDiagnostics?.());
    expect(await diagnostics()).toBe(false);
    await page.keyboard.press("F3");
    expect(await diagnostics()).toBe(true);
    await page.keyboard.press("F3");

    await button(1);
    await expect(field).toHaveCount(0);
    await expect.poll(() => game(page)).toMatchObject({ ...LISTENING, prompt: null, menuRow: 3 });
    expect((await game(page))?.menuMessage).not.toContain("Saved");

    // Cancelling goes back to the menu, with Save still selected.
    await press(page, "Enter", { ...LISTENING, menuRow: 0 });
    await press(page, "Enter", { prompt: "Save name" });
    await expect(field).toBeFocused();
    await page.keyboard.type("Pad save");
    await button(0);
    await expect.poll(() => game(page)).toMatchObject({ prompt: null, menuMessage: "Saved Pad save" });
    await expect(field).toHaveCount(0);
  });
});

test("a desktop player names a save, and Continue finds it after a restart (#5318)", async () => {
  const exported = await exportDemo();
  const dataDir = mkdtempSync(join(tmpdir(), "tkr-save-name-"));
  const packagePath = join(dataDir, exported.package.fileName);
  writeFileSync(packagePath, exported.package.bytes);
  writeFileSync(`${packagePath}.json`, exported.descriptor.bytes);
  const play = async (steps: (page: Page) => Promise<void>): Promise<void> => {
    const player = await electron.launch({
      executablePath: electronBinary(),
      args: [
        join(root, "packages/runner-desktop/dist"),
        ...(process.platform === "linux" ? ["--enable-unsafe-swiftshader"] : []),
        "--serve", root, "--user-data-dir", join(dataDir, "user"), "--game", packagePath, "--page", "packages/runner-desktop/app/player.html",
      ],
      env: { ...process.env, ...(process.platform === "linux" ? { ELECTRON_DISABLE_SANDBOX: "1" } : {}) },
    });
    try {
      await steps(await player.firstWindow());
    } finally {
      await player.close();
    }
  };
  try {
    await play((page) => saveWithName(page, "Enter"));
    await play(continueSave);
  } finally {
    rmSync(dataDir, { recursive: true, force: true });
  }
});
