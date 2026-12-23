import { expect, test, type Page } from "@playwright/test";
import type { LiveSession } from "@tk-reawakened/runner-web/live-session";
import { bootPublishedPackage } from "@tk-reawakened/editor-vscode-test/package-playback";
import { createTitleProject, exportTitleProject } from "@tk-reawakened/editor-vscode-test/title-project";

// #5163: a player names a save in the exported Demo with an ordinary keyboard, and finds it again after a reload. It
// needs the shipping page: the engine's prompt draws no text field, so only the page's own field can take the name, and
// only the page's storage can bring the save back.

type PlayerWindow = Window & { __session?: LiveSession; __live?: { readonly error?: string } };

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
      menuScreens: read("stockMenu.context.menu.screens.length"),
      menuRow: read("stockMenu.context.menu.screens[0].selection"),
      menuMessage: read("stockMenu.message"),
      firstSave: read("stockMenu.saveNames[0]"),
      prompt: engine.activeTextPrompt()?.question ?? null,
      drawnText: engine.drawList(0).commands.flatMap((command) => (command.kind === "text" ? [command.text] : [])),
    };
  });
}

type Game = NonNullable<Awaited<ReturnType<typeof game>>>;

/** Presses a key as a person does: long enough for a 60 Hz tick to see it. Then waits for what it should cause. */
async function press(page: Page, key: string, expected: Partial<Game>): Promise<void> {
  await page.keyboard.press(key, { delay: 60 });
  await expect.poll(() => game(page), { message: `after ${key}` }).toMatchObject(expected);
}

// The package is served by `page.route`, which cannot answer the player's service worker.
test.use({ serviceWorkers: "block" });

test("a player names a save, and Continue finds it after a reload", async ({ page }) => {
  const exported = await exportTitleProject(await createTitleProject());
  await bootPublishedPackage(page, expect, {
    archiveName: exported.package.fileName, archive: exported.package.bytes, descriptor: exported.descriptor.bytes,
  }, "/packages/runner-web/app/index.html?mode=streaming");
  await expect.poll(() => game(page), { timeout: 25_000 }).toMatchObject({ titleFocus: ["New Game"] });
  await press(page, "Enter", { board: "boards/home.brd" });
  // Read through the opening's messages until the player is free to act.
  await expect(async () => {
    if ((await game(page))?.scripts !== 0) await page.keyboard.press("Enter", { delay: 60 });
    expect(await game(page)).toMatchObject({ openingDone: true, scripts: 0 });
  }).toPass({ timeout: 20_000, intervals: [250] });

  await press(page, "Enter", { menuScreens: 1, menuRow: 0 });
  for (const menuRow of [1, 2, 3]) await press(page, "ArrowDown", { menuRow });
  // The list of saves takes over the menu's cursor, so it starts again at the first row.
  await press(page, "Enter", { menuRow: 0 });
  await press(page, "Enter", { prompt: "Save name" });

  const field = page.getByRole("dialog").getByRole("textbox", { name: "Save name" });
  await expect(field).toBeFocused();
  await page.keyboard.type("My save 1");
  await expect(field).toHaveValue("My save 1");
  await press(page, "Enter", { prompt: null, menuMessage: "Saved My save 1" });
  await expect(field).toHaveCount(0);

  await page.reload();
  await expect.poll(() => game(page), { timeout: 25_000 }).toMatchObject({ titleFocus: ["New Game"] });
  await press(page, "ArrowRight", { titleFocus: ["Continue"] });
  await press(page, "Enter", { firstSave: "my save 1" });
  // The save was made inside the menu, so the menu comes back, without the answered prompt over it.
  await press(page, "Enter", { board: "boards/home.brd", openingDone: true, menuMessage: "Saved My save 1", prompt: null, drawnText: [] });
  await expect(field).toHaveCount(0);
});
