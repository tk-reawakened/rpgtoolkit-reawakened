import type { expect as playwrightExpect, Page } from "@playwright/test";

type Expect = typeof playwrightExpect;

/** Start opening the exact workspace URI through the probe, leaving any recovery choice to the caller. */
export async function beginNativeQuickOpenFile(page: Page, expect: Expect, path: string): Promise<void> {
  await page.bringToFront();
  await page.locator(".monaco-workbench").click({ position: { x: 5, y: 5 } });
  await page.waitForTimeout(100);
  await page.keyboard.press("ControlOrMeta+Shift+P");
  const widget = page.locator(".quick-input-widget");
  const input = widget.locator("input:visible");
  await expect(input).toHaveCount(1);
  await input.fill(">Test: Open Proof Project File");
  const command = page.getByRole("option", { name: /^Test: Open Proof Project File(?:,|$)/ });
  await expect(command).toHaveCount(1);
  // Accept the filtered palette's highlighted row with the keyboard. A pointer click can time out for the full 30 s
  // while the row's count is already 1 (a transient overlay or list animation leaves it unclickable); the keyboard
  // selection is the palette's own contract and the next assertion still proves the command was accepted (#4945).
  await input.press("Enter");
  await expect(widget).toContainText("Workspace-relative proof file path");
  await input.fill(path);
  await input.press("Enter");
}

/** Open and pin the exact workspace URI through the probe's native vscode.open command. */
export async function openNativeQuickOpenFile(page: Page, expect: Expect, path: string): Promise<void> {
  await beginNativeQuickOpenFile(page, expect, path);
  await expect(page.locator(".quick-input-widget")).toBeHidden();
}
