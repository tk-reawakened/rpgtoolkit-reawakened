import { expect, test } from "@playwright/test";

interface Size { readonly content: { readonly width: number; readonly height: number } }
interface Session {
  tick(): number;
  stateHash(): string;
  advance(ticks: number, inputs?: unknown): Promise<void>;
  displayGeometry(): Size;
}
interface Status { readonly state: string; readonly tick: number; readonly stateHash: string }
interface Watch { asked: number; last: Promise<void>; readonly posted: Status[] }

test("a run says Paused while the game is out of focus, even with its tab hidden, and Running again after (#5159)", async ({ page }) => {
  test.setTimeout(90_000);
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.addInitScript(() => { Reflect.deleteProperty(window, "showDirectoryPicker"); });
  await page.goto("/tools/browser/editor-web/index.html");
  await page.getByRole("button", { name: "New project…" }).press("Enter");
  const wizard = page.getByRole("dialog", { name: "New project" });
  await wizard.getByLabel("Game name").fill("Paused");
  for (const starter of ["Start-up program", "Empty start board", "Empty first character"]) await wizard.getByLabel(starter).check();
  await wizard.getByRole("button", { name: "Create project" }).press("Enter");
  await expect(page.getByLabel("Game title")).toBeVisible({ timeout: 30_000 });
  await page.getByRole("button", { name: "Run", exact: true }).click();

  const state = page.getByLabel("Current run").locator(".tkr-run-state");
  const game = page.frameLocator('iframe[title="Running game"]').locator("#screen");
  /** How far the game gets while its loop asks for 30 ticks. */
  const ticksOfThirty = async (): Promise<number> => {
    const from = await game.evaluate(() => {
      const watch = Reflect.get(window, "__watch") as Watch;
      return { asked: watch.asked, tick: (Reflect.get(window, "__session") as Session).tick() };
    });
    await expect.poll(() => game.evaluate(() => (Reflect.get(window, "__watch") as Watch).asked)).toBeGreaterThanOrEqual(from.asked + 30);
    return game.evaluate(async (_element, before) => {
      await (Reflect.get(window, "__watch") as Watch).last;
      return (Reflect.get(window, "__session") as Session).tick() - before;
    }, from.tick);
  };
  /** Keep the browser from giving the game frames, and let the one under way end. */
  const holdFrames = (): Promise<void> => game.evaluate(async () => {
    const request = window.requestAnimationFrame.bind(window);
    const held: FrameRequestCallback[] = [];
    await new Promise<void>((resolve) => {
      window.requestAnimationFrame = (callback) => { held.push(callback); resolve(); return 0; };
    });
    await (Reflect.get(window, "__watch") as Watch).last;
    Reflect.set(window, "__heldFrames", held);
    Reflect.set(window, "__releaseFrames", () => { window.requestAnimationFrame = request; for (const callback of held.splice(0)) request(callback); });
  });
  const releaseFrames = (): Promise<void> => game.evaluate(() => { (Reflect.get(window, "__releaseFrames") as () => void)(); });

  await game.click();
  await expect(state).toHaveText(/^Running \(tick/, { timeout: 30_000 });

  // The loop is followed by the ticks it asks for, so a halted game is told from a slow one without a clock.
  await game.evaluate(() => {
    const session = Reflect.get(window, "__session") as Session;
    const advance = session.advance.bind(session);
    const watch: Watch = { asked: 0, last: Promise.resolve(), posted: [] };
    session.advance = (ticks, inputs) => { watch.asked += ticks; return watch.last = advance(ticks, inputs); };
    const post = MessagePort.prototype.postMessage;
    MessagePort.prototype.postMessage = function (this: MessagePort, message: unknown, ...rest: unknown[]) {
      // Sound goes through a port as well; only the run's status has a state and a tick.
      if (typeof message === "object" && message !== null && "state" in message && "tick" in message) watch.posted.push(message as Status);
      Reflect.apply(post, this, [message, ...rest]);
    } as typeof post;
    Reflect.set(window, "__watch", watch);
  });
  await expect.poll(ticksOfThirty).toBeGreaterThan(0);

  // Out of focus with the game still on screen.
  await page.getByLabel("Current run").locator("summary, button").first().focus();
  await expect(state).toHaveText(/^Paused · Click the game \(tick/);
  expect(await ticksOfThirty()).toBe(0);

  await game.click();
  await expect(state).toHaveText(/^Running \(tick/);
  await expect.poll(ticksOfThirty).toBeGreaterThan(0);

  // Out of focus because another tab covers the game. A browser may stop a hidden page's frames at once, so hold them.
  await holdFrames();
  await page.getByRole("tab", { name: /paused\.gam$/i }).click();
  await expect(page.locator('iframe[title="Running game"]')).toBeHidden();
  await expect(state).toHaveText(/^Paused · Click the game \(tick/);

  await releaseFrames();
  await page.getByRole("tab", { name: "Running game" }).click();
  await game.click();
  await expect(state).toHaveText(/^Running \(tick/);
  await expect.poll(ticksOfThirty).toBeGreaterThan(0);

  // An advance after which the screen's size must be sent again ends without a report. A focus change right then still
  // tells the tick and the state that the game is at (#5333).
  await holdFrames();
  const told = await game.evaluate(async () => {
    const session = Reflect.get(window, "__session") as Session;
    const watch = Reflect.get(window, "__watch") as Watch;
    const geometry = session.displayGeometry();
    session.displayGeometry = () => ({ ...geometry, content: { width: geometry.content.width + 1, height: geometry.content.height } });
    const from = session.tick();
    const posted = watch.posted.length;
    for (const callback of (Reflect.get(window, "__heldFrames") as FrameRequestCallback[]).splice(0)) callback(performance.now() + 100);
    await watch.last;
    await Promise.resolve();
    const silent = watch.posted.length === posted;
    window.dispatchEvent(new Event("blur"));
    return { silent, moved: session.tick() > from, status: watch.posted.at(-1)!, tick: session.tick(), hash: session.stateHash() };
  });
  expect(told.silent && told.moved, "the advance moved the game and told nothing").toBe(true);
  expect({ state: told.status.state, tick: told.status.tick, stateHash: told.status.stateHash }).toEqual({ state: "paused", tick: told.tick, stateHash: told.hash });
});
