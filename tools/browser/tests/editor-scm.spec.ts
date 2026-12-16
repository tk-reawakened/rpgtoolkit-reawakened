import { execFileSync } from "node:child_process";
import { mkdtempSync, mkdirSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, relative } from "node:path";
import { expect, test } from "@playwright/test";

interface ScmProofWindow extends Window {
  __tkrScmFolder?: FileSystemDirectoryHandle;
}

function filesUnder(root: string): Record<string, number[]> {
  const files: Record<string, number[]> = {};
  const visit = (directory: string): void => {
    for (const name of readdirSync(directory)) {
      const path = join(directory, name);
      if (statSync(path).isDirectory()) visit(path);
      else files[relative(root, path).split("\\").join("/")] = [...readFileSync(path)];
    }
  };
  visit(root);
  return files;
}

test("SCM uses the explicitly selected browser folder and keeps sibling bytes untouched", async ({ page }) => {
  const base = mkdtempSync(join(tmpdir(), "tkr-browser-scm-"));
  const project = join(base, "project");
  const folderName = `ScmProof-${crypto.randomUUID()}`;
  mkdirSync(join(project, "Main"), { recursive: true });
  writeFileSync(join(project, "Main", "example.gam"), readFileSync(new URL("../../../docs/spec/examples/game/Main/example.gam", import.meta.url)));
  writeFileSync(join(project, "notes.txt"), "selected browser folder bytes\n");
  execFileSync("git", ["init", "--quiet", project]);
  execFileSync("git", ["-C", project, "config", "user.name", "Browser SCM proof"]);
  execFileSync("git", ["-C", project, "config", "user.email", "browser-scm@example.invalid"]);
  execFileSync("git", ["-C", project, "config", "commit.gpgsign", "false"]);
  execFileSync("git", ["-C", project, "add", "Main/example.gam"]);
  execFileSync("git", ["-C", project, "commit", "--quiet", "-m", "initial"]);
  const files = filesUnder(project);
  const sibling = "outside selected folder";
  await page.addInitScript(async ({ folderName: name, files: contents, siblingBytes }) => {
    const storage = await navigator.storage.getDirectory();
    const folder = await storage.getDirectoryHandle(name, { create: true });
    const write = async (root: FileSystemDirectoryHandle, path: string, bytes: number[]): Promise<void> => {
      const parts = path.split("/");
      const filename = parts.pop()!;
      let parent = root;
      for (const part of parts) parent = await parent.getDirectoryHandle(part, { create: true });
      const writable = await (await parent.getFileHandle(filename, { create: true })).createWritable();
      await writable.write(new Uint8Array(bytes));
      await writable.close();
    };
    for (const [path, bytes] of Object.entries(contents)) await write(folder, path, bytes);
    await write(storage, "scm-sibling.txt", [...new TextEncoder().encode(siblingBytes)]);
    Object.defineProperty(window, "showDirectoryPicker", { configurable: true, value: async () => folder });
    const proof = window as ScmProofWindow;
    proof.__tkrScmFolder = folder;
  }, { folderName, files, siblingBytes: sibling });

  try {
    await page.goto("/tools/browser/editor-web/index.html");
    await page.waitForFunction(() => (window as ScmProofWindow).__tkrScmFolder !== undefined);
    await page.getByRole("button", { name: "Open project folder", exact: true }).click();
    await expect(page.getByLabel("Game title")).toBeVisible();
    await page.getByRole("button", { name: "Expand bottom panel" }).click();
    await page.getByRole("button", { name: "Source Control", exact: true }).click();
    await expect(page.getByRole("region", { name: "Source control" })).toBeVisible();
    await expect(page.getByRole("button", { name: "notes.txt", exact: true })).toBeVisible();
    await page.getByRole("button", { name: "notes.txt", exact: true }).click();
    await expect(page.getByLabel("Unstaged text diff for notes.txt")).toContainText("selected browser folder bytes");
    await page.getByRole("button", { name: "Stage notes.txt", exact: true }).click();
    await expect(page.getByRole("button", { name: "Stage notes.txt", exact: true })).toHaveCount(0);
    await page.evaluate(async () => {
      const folder = (window as ScmProofWindow).__tkrScmFolder!;
      const writable = await (await folder.getFileHandle("notes.txt")).createWritable();
      await writable.write("working tree after stage\\n");
      await writable.close();
    });
    await page.getByRole("button", { name: "Refresh source control" }).click();
    await page.getByRole("button", { name: "notes.txt", exact: true }).click();
    await expect(page.getByLabel("Staged text diff for notes.txt")).toContainText("selected browser folder bytes");
    await expect(page.getByLabel("Unstaged text diff for notes.txt")).toContainText("working tree after stage");

    await page.getByLabel("Commit message").fill("selected-folder browser commit");
    await page.getByRole("button", { name: "Commit staged changes" }).click();
    await expect(page.getByText(/selected-folder browser commit/)).toBeVisible();
    await expect(page.getByRole("button", { name: "notes.txt", exact: true })).toBeVisible();
    const bytes = await page.evaluate(async () => {
      const folder = (window as ScmProofWindow).__tkrScmFolder!;
      const read = async (root: FileSystemDirectoryHandle, name: string): Promise<number[]> =>
        [...new Uint8Array(await (await (await root.getFileHandle(name)).getFile()).arrayBuffer())];
      return {
        note: await read(folder, "notes.txt"),
        sibling: await read(await navigator.storage.getDirectory(), "scm-sibling.txt"),
      };
    });
    expect(new TextDecoder().decode(new Uint8Array(bytes.note))).toBe("working tree after stage\\n");
    expect(new TextDecoder().decode(new Uint8Array(bytes.sibling))).toBe(sibling);
  } finally {
    await page.evaluate(async (name) => {
      await (await navigator.storage.getDirectory()).removeEntry(name, { recursive: true });
      await (await navigator.storage.getDirectory()).removeEntry("scm-sibling.txt");
    }, folderName).catch(() => undefined);
    rmSync(base, { recursive: true, force: true });
  }
});
