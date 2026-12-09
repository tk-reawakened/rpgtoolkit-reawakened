import { expect, test } from "@playwright/test";
import type { Page } from "@playwright/test";

/** #4881: a browser with neither folder nor file picker still brings an outside file into a browser-storage project. */
interface ProofWindow extends Window {
  __tkrCspViolations?: string[];
}

const AVATAR = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==",
  "base64",
);

/** The bytes of `Bitmap/avatar.png` in whichever browser-storage project exists, or none while it is still being written. */
async function storedAvatar(page: Page): Promise<number[]> {
  return page.evaluate(async () => {
    const projects = await (await navigator.storage.getDirectory()).getDirectoryHandle("tkr-editor-browser-projects");
    for await (const [, handle] of projects.entries()) {
      if (handle.kind !== "directory") continue;
      const directory = handle as FileSystemDirectoryHandle;
      for (let attempt = 0; attempt < 6; attempt += 1) {
        try {
          const pictures = await directory.getDirectoryHandle("Bitmap");
          const file = await (await pictures.getFileHandle("avatar.png")).getFile();
          return Array.from(new Uint8Array(await file.arrayBuffer()));
        } catch (error) {
          if (!(error instanceof DOMException && (error.name === "NotFoundError" || error.name === "NotReadableError")) || attempt === 5) break;
          await new Promise((settle) => setTimeout(settle, 50 * (attempt + 1)));
        }
      }
    }
    return [];
  });
}

test("without a native picker an outside image is chosen with the file input and copied into a browser-storage project", async ({ page }) => {
  await page.addInitScript(() => {
    delete (window as { showDirectoryPicker?: unknown }).showDirectoryPicker;
    delete (window as { showOpenFilePicker?: unknown }).showOpenFilePicker;
    window.addEventListener("securitypolicyviolation", (event) => {
      ((window as ProofWindow).__tkrCspViolations ??= []).push(event.effectiveDirective);
    });
  });
  await page.goto("/tools/browser/editor-web/index.html");
  await expect(page.getByRole("button", { name: /New project/ })).toBeVisible();

  await page.getByRole("button", { name: /New project/ }).click();
  const wizard = page.getByRole("dialog", { name: "New project" });
  await wizard.getByLabel("Game name").fill("Picker Proof");
  await wizard.getByLabel("Empty first character").check();
  await wizard.getByRole("button", { name: "Create project" }).click();
  await expect(page.getByLabel("Game title")).toBeVisible();

  await page.getByRole("button", { name: "Files", exact: true }).click();
  await page.getByRole("treeitem", { name: "Chrs, folder, closed", exact: true }).press("ArrowRight");
  await page.getByRole("treeitem", { name: /start\.tem, character editor/ }).dblclick();
  const authoring = page.getByRole("region", { name: "Character authoring" });
  await expect(authoring.getByLabel("Profile picture reference")).toBeVisible();

  await authoring.getByRole("button", { name: /Choose profile bitmap/ }).click();
  const picker = page.getByRole("dialog", { name: "Choose the character's profile picture" });
  await expect(picker).toBeVisible();

  const chooser = page.waitForEvent("filechooser");
  await picker.getByRole("button", { name: /Choose a file from outside the project/ }).click();
  const chosen = await chooser;
  expect(chosen.isMultiple()).toBe(false);
  await chosen.setFiles({ name: "avatar.png", mimeType: "image/png", buffer: AVATAR });

  await page.getByRole("button", { name: "Copy and use" }).click();
  await expect(authoring.getByLabel("Profile picture reference")).toHaveValue("avatar.png");
  await expect.poll(() => storedAvatar(page)).toEqual(Array.from(AVATAR));

  expect(await page.evaluate(() => (window as ProofWindow).__tkrCspViolations ?? [])).toEqual([]);
});
