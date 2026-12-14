import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { expect, test, type Page } from "@playwright/test";

const example = (path: string): number[] => Array.from(readFileSync(new URL(`../../../docs/spec/examples/game/${path}`, import.meta.url)));

interface ProofWindow extends Window { __tkrChromeTestFolder?: FileSystemDirectoryHandle }

async function openBoard(page: Page): Promise<void> {
  const files = [
    { path: "Main/example.gam", bytes: example("Main/example.gam") },
    { path: "Boards/village.brd", bytes: example("Game/Example/Boards/village.brd") },
    { path: "Tiles/village.tst", bytes: example("Game/Example/Tiles/village.tst") },
    { path: "Tiles/water.tan", bytes: example("Game/Example/Tiles/water.tan") },
  ];
  await page.addInitScript(async ({ inputs, name }) => {
    const root = await (await navigator.storage.getDirectory()).getDirectoryHandle(name, { create: true });
    for (const input of inputs) {
      let parent = root;
      const parts = input.path.split("/");
      for (const part of parts.slice(0, -1)) parent = await parent.getDirectoryHandle(part, { create: true });
      const file = await parent.getFileHandle(parts.at(-1)!, { create: true });
      if ((await file.getFile()).size > 0) continue;
      const writable = await file.createWritable();
      await writable.write(new Uint8Array(input.bytes));
      await writable.close();
    }
    Object.defineProperty(window, "showDirectoryPicker", { configurable: true, value: async () => root });
    (window as ProofWindow).__tkrChromeTestFolder = root;
  }, { inputs: files, name: `TkrWorkbenchChrome-${randomUUID()}` });
  await page.goto("/tools/browser/editor-web/index.html");
  await page.waitForFunction(() => (window as ProofWindow).__tkrChromeTestFolder !== undefined);
  await page.getByRole("button", { name: "Open project folder" }).click();
  await expect(page.getByLabel("Game title")).toBeVisible();
  await page.getByRole("button", { name: "Files", exact: true }).click();
  await page.getByRole("treeitem", { name: /^Boards, folder/ }).dblclick();
  await page.getByRole("treeitem", { name: /^village\.brd,/ }).dblclick();
}

test("split editor is disabled with no open editor", async ({ page }) => {
  await openBoard(page);
  await page.getByRole("button", { name: "Close Boards/village.brd", exact: true }).click();
  await page.getByRole("button", { name: "Close Main/example.gam", exact: true }).click();
  const split = page.getByRole("button", { name: "Split editor", exact: true });
  await expect(split).toBeVisible();
  await expect(split).toHaveAccessibleName("Split editor");
  await expect(split).toBeDisabled();
  await expect(page.getByRole("combobox", { name: "Document in second pane", exact: true })).toHaveCount(0);
});

test("browser workbench chrome keeps the brand, drawer controls and source affordance usable", async ({ page }, testInfo) => {
  await page.setViewportSize({ width: 1280, height: 900 });
  await openBoard(page);

  const menu = page.getByRole("button", { name: "Reawakened Editor Application menu", exact: true });
  await expect(menu).toBeVisible();
  await expect(menu).toHaveAccessibleName("Reawakened Editor Application menu");
  await expect(page.getByRole("button", { name: "Application menu" })).toHaveCount(1);
  await expect(page.getByText("Reawakened Editor", { exact: true })).toBeVisible();
  await expect(page.locator(".tkr-app-menu-indicator")).toBeVisible();

  const controls = page.getByRole("group", { name: "Panel visibility" });
  await expect(controls).toBeVisible();
  await expect(controls.getByRole("button")).toHaveCount(3);
  const left = controls.locator('[data-command="workbench.collapseSide.left"]');
  const right = controls.locator('[data-command="workbench.collapseSide.right"]');
  const bottom = controls.locator('[data-command="workbench.collapseSide.bottom"]');
  const inspector = page.getByRole("complementary", { name: "Board inspector", exact: true });
  const inspectorId = await inspector.getAttribute("id");
  expect(inspectorId).toBeTruthy();
  await expect(right).toHaveAttribute("aria-pressed", "true");
  await expect(right).toHaveAttribute("aria-controls", inspectorId!);
  await expect(inspector.getByRole("button", { name: "Hide Board Inspector", exact: true })).toHaveCount(0);
  await expect(page.locator(".tkr-dock-right")).toHaveCount(0);
  await expect(page.locator(".tkr-workbench-inspector")).toBeVisible();
  await right.click();
  await expect(right).toHaveAttribute("aria-pressed", "false");
  await expect(page.locator(".tkr-workbench-inspector")).toBeHidden();
  await right.click();
  await expect(right).toHaveAttribute("aria-pressed", "true");
  await expect(page.locator(".tkr-workbench-inspector")).toBeVisible();
  await expect(left).toHaveAttribute("aria-pressed", "true");
  await left.click();
  await expect(left).toHaveAttribute("aria-pressed", "false");
  await left.click();
  await expect(left).toHaveAttribute("aria-pressed", "true");
  await expect(bottom).toHaveAttribute("aria-pressed", "false");
  await bottom.click();
  await expect(bottom).toHaveAttribute("aria-pressed", "true");
  await expect(page.locator(".tkr-dock-bottom")).toBeVisible();
  await bottom.click();
  await expect(bottom).toHaveAttribute("aria-pressed", "false");

  await expect(page.getByRole("button", { name: "Split editor", exact: true })).toBeEnabled();
  const source = page.getByRole("combobox", { name: "Source" });
  await expect(source).toBeVisible();
  const sourceInsets = await source.evaluate((element) => {
    const select = element.getBoundingClientRect();
    const arrow = element.parentElement?.querySelector<SVGSVGElement>(".tkr-tileset-source-arrow")?.getBoundingClientRect();
    return {
      left: Number.parseFloat(getComputedStyle(element).paddingInlineStart),
      right: arrow === undefined ? Number.NaN : select.right - arrow.right,
    };
  });
  expect(Number.isFinite(sourceInsets.right)).toBe(true);
  expect(Math.abs(sourceInsets.left - sourceInsets.right)).toBeLessThanOrEqual(1);

  await page.mouse.move(0, 0);
  await page.screenshot({ path: testInfo.outputPath("browser-workbench-chrome-desktop.png"), fullPage: true });

  await page.setViewportSize({ width: 320, height: 900 });
  const header = page.locator(".tkr-panel-toggles");
  await expect(header).toBeVisible();
  await expect(page.getByText("Reawakened Editor", { exact: true })).toBeVisible();
  const outsideViewport = await header.evaluate((element) => [...element.querySelectorAll("button, select, input")].flatMap((control) => {
    const rect = control.getBoundingClientRect();
    return rect.width > 0 && (rect.left < -0.5 || rect.right > document.documentElement.clientWidth + 0.5)
      ? [{ label: control.getAttribute("aria-label") ?? control.textContent?.trim() ?? control.tagName, left: rect.left, right: rect.right }]
      : [];
  }));
  await page.mouse.move(0, 0);
  await page.screenshot({ path: testInfo.outputPath("browser-workbench-chrome-320.png") });
  expect(outsideViewport).toEqual([]);
  await expect(controls.getByRole("button")).toHaveCount(3);

  await page.setViewportSize({ width: 1280, height: 900 });
  await page.locator('[data-command="browser.splitView"]').click();
  await expect(page.getByRole("combobox", { name: "Document in second pane", exact: true })).toBeVisible();
  await expect(page.getByRole("button", { name: "Split editor", exact: true })).toBeDisabled();
  const mainTab = page.getByRole("tablist", { name: "Open documents" }).getByRole("tab", { name: "Main/example.gam", exact: true });
  await mainTab.click();
  await expect(page.locator('[data-tkr-editor="Game settings"]')).toBeVisible();
  const primaryPane = page.locator(".tkr-editor-slot-primary");
  const tilesetDock = page.locator(".tkr-dock-right");
  await expect(primaryPane).toHaveAttribute("data-active-editor-pane", "true");
  await expect(page.locator(".tkr-workbench-inspector")).toBeHidden();
  await expect(tilesetDock).toBeVisible();
  await expect(tilesetDock).toHaveAttribute("data-collapsed", "false");
  await expect(right).toHaveAttribute("aria-pressed", "true");
  await expect(right).not.toHaveAttribute("aria-controls", inspectorId!);
  await right.click();
  await expect(right).toHaveAttribute("aria-pressed", "false");
  await expect(tilesetDock).toHaveAttribute("data-collapsed", "true");
  await expect(page.locator(".tkr-workbench-inspector")).toBeHidden();
  await right.click();
  await expect(tilesetDock).toHaveAttribute("data-collapsed", "false");

  const splitBoard = page.locator(".tkr-editor-slot-split .tkr-board");
  await splitBoard.locator(".tkr-board-mode-menu > button").click();
  await splitBoard.locator('[role="menuitemradio"][data-board-mode="sprites"]').click();
  await expect(page.locator(".tkr-editor-slot-split")).toHaveAttribute("data-active-editor-pane", "true");
  await expect(page.locator(".tkr-workbench-inspector")).toBeVisible();
  await expect(page.locator(".tkr-dock-right")).toHaveCount(0);
  await expect(right).toHaveAttribute("aria-pressed", "true");
  await expect(right).toHaveAttribute("aria-controls", inspectorId!);
  await right.click();
  await expect(right).toHaveAttribute("aria-pressed", "false");
  await expect(page.locator(".tkr-workbench-inspector")).toBeHidden();
  await expect(page.locator(".tkr-dock-right")).toHaveCount(0);
  await expect(page.locator(".tkr-editor-slot-split :focus")).toHaveCount(1);
  await right.click();
  await expect(right).toHaveAttribute("aria-pressed", "true");
  await expect(page.locator(".tkr-workbench-inspector")).toBeVisible();
  await expect(page.locator(".tkr-dock-right")).toHaveCount(0);
  await expect(page.locator(".tkr-workbench-inspector :focus")).toHaveCount(1);
  await page.mouse.move(0, 0);
  await page.screenshot({ path: testInfo.outputPath("browser-workbench-chrome-split-board.png"), fullPage: true });

  await primaryPane.focus();
  await expect(primaryPane).toHaveAttribute("data-active-editor-pane", "true");
  await expect(page.locator('[data-tkr-editor="Game settings"]')).toBeVisible();
  await expect(page.locator(".tkr-workbench-inspector")).toBeHidden();
  await expect(tilesetDock).toBeVisible();
  await expect(right).toHaveAttribute("aria-pressed", "true");
  await expect(right).not.toHaveAttribute("aria-controls", inspectorId!);
  await right.click();
  await expect(right).toHaveAttribute("aria-pressed", "false");
  await expect(tilesetDock).toHaveAttribute("data-collapsed", "true");
  await expect(page.locator(".tkr-workbench-inspector")).toBeHidden();
  await right.click();
  await expect(right).toHaveAttribute("aria-pressed", "true");
  await expect(tilesetDock).toHaveAttribute("data-collapsed", "false");
  await expect(page.locator(".tkr-workbench-inspector")).toBeHidden();

  await page.locator(".tkr-editor-slot-split").focus();
  await expect(page.locator(".tkr-editor-slot-split")).toHaveAttribute("data-active-editor-pane", "true");
  await expect(page.locator(".tkr-workbench-inspector")).toBeVisible();
  await expect(page.locator(".tkr-dock-right")).toHaveCount(0);
  await expect(right).toHaveAttribute("aria-controls", inspectorId!);
});
