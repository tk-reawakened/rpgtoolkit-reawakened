import { expect, type Page } from "@playwright/test";

/** The active tab is the one place the workbench says whether a document has unsaved changes (story 35.10). */
const activeTab = (page: Page) => page.locator(".tkr-tab-active");

export async function expectSaved(page: Page, options: { readonly timeout?: number } = {}): Promise<void> {
  await expect(activeTab(page)).toHaveCount(1, options);
  await expect(activeTab(page), "the active tab shows no unsaved changes").not.toHaveAccessibleName(/, unsaved changes$/, options);
}

export async function expectUnsaved(page: Page, options: { readonly timeout?: number } = {}): Promise<void> {
  await expect(activeTab(page), "the active tab shows unsaved changes").toHaveAccessibleName(/, unsaved changes$/, options);
}
