import { expect, test } from "@playwright/test";

test.use({ actionTimeout: 10_000 });

test("typed text goes in when its field is left, and text the file cannot store can be discarded (#5013)", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.addInitScript(() => { Reflect.deleteProperty(window, "showDirectoryPicker"); });
  await page.goto("/tools/browser/editor-web/index.html");
  await page.getByRole("button", { name: "New project…" }).press("Enter");
  const wizard = page.getByRole("dialog", { name: "New project" });
  await wizard.getByLabel("Game name").fill("Drafts");
  await wizard.getByRole("button", { name: "Create project" }).press("Enter");
  const title = page.getByLabel("Game title");
  await expect(title).toHaveValue("Drafts", { timeout: 30_000 });
  const unsaved = page.getByRole("tab", { name: /Drafts\.gam, unsaved changes$/ });
  const save = page.getByRole("button", { name: "Save", exact: true });

  // Real keys, so the browser redraws the form between them.
  await title.click();
  await title.press("End");
  await title.pressSequentially(" kept");
  await expect(title).toHaveValue("Drafts kept");
  await expect(unsaved, "nothing is in the document while the box is being typed in").toHaveCount(0);
  await title.press("Tab");
  await expect(unsaved).toBeVisible();
  await page.getByRole("tab", { name: "Project", exact: true }).focus();
  await page.keyboard.press("ControlOrMeta+z");
  await expect(title, "one undo step takes all of it back").toHaveValue("Drafts");
  await expect(unsaved).toHaveCount(0);

  // Ctrl+S keeps the keyboard in the box: what is typed so far is saved.
  await title.fill("Drafts typed");
  await expect(save).toBeEnabled();
  await page.keyboard.press("ControlOrMeta+s");
  await expect(save, "the save took the typed text, so there is nothing left to write").toBeDisabled();
  await expect(unsaved).toHaveCount(0);
  await expect(page.getByRole("status").filter({ hasText: "All changes saved" })).toBeVisible();
  await expect(title).toBeFocused();
  await expect(title).toHaveValue("Drafts typed");

  // Typed back to what the box held on arrival, so the browser sends no change event; the file holds the other text.
  await title.press("Tab");
  await title.click();
  await title.press("End");
  await title.pressSequentially("x");
  await page.keyboard.press("ControlOrMeta+s");
  await expect(save).toBeDisabled();
  await title.press("Backspace");
  await title.press("Tab");
  await expect(unsaved, "the text put back is an edit of its own").toBeVisible();

  await title.fill("Drafts saved");
  await page.getByRole("tab", { name: /^Startup/ }).click();
  const speed = page.getByLabel(/^Game speed/);
  const stored = await speed.inputValue();
  await speed.fill("12");
  await speed.press("Tab");
  const discard = page.getByRole("button", { name: "Discard unapplied text", exact: true });
  await expect(discard).toHaveAccessibleDescription(/enter a whole number/);
  await save.click();
  await expect(page.getByText(/correct it or discard it/).first()).toBeVisible();
  await expect(speed).toHaveValue("12");
  await discard.click();
  await expect(speed).toHaveValue(stored);
  await expect(speed).toBeFocused();
  await expect(discard).toHaveCount(0);
  await save.click();
  await expect(unsaved, "with the text gone the save goes through").toHaveCount(0);
  await page.getByRole("tab", { name: "Project", exact: true }).click();
  await expect(title).toHaveValue("Drafts saved");
});

test("Undo in a field takes back typing first, then the document's last change (#5020)", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.addInitScript(() => { Reflect.deleteProperty(window, "showDirectoryPicker"); });
  await page.goto("/tools/browser/editor-web/index.html");
  await page.getByRole("button", { name: "New project…" }).press("Enter");
  const wizard = page.getByRole("dialog", { name: "New project" });
  await wizard.getByLabel("Game name").fill("Undo");
  await wizard.getByRole("button", { name: "Create project" }).press("Enter");
  const title = page.getByLabel("Game title");
  await expect(title).toHaveValue("Undo", { timeout: 30_000 });
  const unsaved = page.getByRole("tab", { name: /Undo\.gam, unsaved changes$/ });

  await title.click();
  await title.press("End");
  await title.pressSequentially(" one");
  await title.press("Tab");
  await expect(unsaved).toBeVisible();
  await title.click();
  await title.press("End");
  await title.pressSequentially("x");
  await page.keyboard.press("ControlOrMeta+z");
  await expect(title, "the typing alone").toHaveValue("Undo one");
  await expect(unsaved).toBeVisible();
  await page.keyboard.press("ControlOrMeta+z");
  await expect(title, "nothing typed is left, so the document's change").toHaveValue("Undo");
  await expect(unsaved).toHaveCount(0);
  await expect(title).toBeFocused();
  await page.keyboard.press("ControlOrMeta+Shift+z");
  await expect(title).toHaveValue("Undo one");

  // A save takes the text with the field still focused: from then on it is the document's change.
  await title.press("End");
  await title.pressSequentially(" two");
  await page.keyboard.press("ControlOrMeta+s");
  await expect(unsaved).toHaveCount(0);
  await expect(title).toHaveValue("Undo one two");
  await page.keyboard.press("ControlOrMeta+z");
  await expect(title).toHaveValue("Undo one");
  await expect(unsaved).toBeVisible();

  // Refused text, left and come back to: the first Undo takes it back, the next one is the document's.
  await page.getByRole("tab", { name: /^Startup/ }).click();
  const speed = page.getByLabel(/^Game speed/);
  const original = await speed.inputValue();
  await speed.click();
  await speed.press("ControlOrMeta+a");
  await speed.pressSequentially("9");
  await speed.press("Tab");
  await expect(speed).toHaveAttribute("aria-invalid", "true");
  await speed.click();
  await page.keyboard.press("ControlOrMeta+z");
  await expect(speed).toHaveValue(original);
  await page.keyboard.press("ControlOrMeta+z");
  await page.getByRole("tab", { name: "Project", exact: true }).click();
  await expect(title, "the document's change").toHaveValue("Undo");
});
