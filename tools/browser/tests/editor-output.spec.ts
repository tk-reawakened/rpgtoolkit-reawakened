import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { expect, test } from "@playwright/test";

interface OutputWindow extends Window {
  __outputFolder?: FileSystemDirectoryHandle;
}
const mainGame = [...readFileSync(new URL("../../../docs/spec/examples/game/Main/example.gam", import.meta.url))];

test("the Output panel keeps the message from opening a project", async ({ page }, testInfo) => {
  page.setDefaultTimeout(10_000);
  await page.addInitScript(async ({ bytes, name }) => {
    const root = await (await navigator.storage.getDirectory()).getDirectoryHandle(name, { create: true });
    const main = await root.getDirectoryHandle("Main", { create: true });
    const game = await main.getFileHandle("example.gam", { create: true });
    const writer = await game.createWritable();
    await writer.write(new Uint8Array(bytes));
    await writer.close();
    (window as OutputWindow).__outputFolder = root;
    Object.defineProperty(window, "showDirectoryPicker", { configurable: true, value: async () => root });
  }, { bytes: mainGame, name: `TkrOutput-${randomUUID()}` });

  await page.goto("/tools/browser/editor-web/index.html");
  await page.waitForFunction(() => (window as OutputWindow).__outputFolder !== undefined);
  await page.getByRole("button", { name: "Open project folder", exact: true }).click();
  await expect(page.locator("#host-status")).toContainText("Opened Main/example.gam.");
  await page.getByRole("button", { name: "Expand bottom panel" }).click();
  // The drawer is one tabbed panel (TOOL-13): Output is a tab, and switching away and back keeps its messages.
  const outputTab = page.locator(".tkr-panel-group-tab[data-command='view.show.output']");
  await outputTab.click();
  const output = page.getByLabel("Output messages");
  await expect(output).toContainText("Opened Main/example.gam.");
  await page.locator(".tkr-panel-group-tab[data-command='view.show.history']").click();
  await expect(output).toBeHidden();
  await outputTab.click();
  await expect(output).toContainText("Opened Main/example.gam.");
  await page.screenshot({ path: testInfo.outputPath("editor-output.png"), fullPage: false });
});
