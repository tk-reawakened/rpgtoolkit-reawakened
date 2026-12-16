import { expect, test, type ElectronApplication } from "@playwright/test";
import { execFileSync } from "node:child_process";
import { chmodSync, mkdtempSync, mkdirSync, readFileSync, realpathSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { newProjectMainFile, writeMainFile } from "@tk-reawakened/core";
import { finishEditor, launchEditor } from "./editor-app.ts";

test("SCM operates on the selected Electron project folder and commits only staged content", async () => {
  const base = realpathSync(mkdtempSync(join(tmpdir(), "tkr-editor-scm-")));
  const project = join(base, "project");
  const userData = join(base, "user-data");
  const outside = join(base, "outside");
  mkdirSync(join(project, "Main"), { recursive: true });
  mkdirSync(outside);
  writeFileSync(join(outside, "secret.txt"), "must not be read through the link");
  const main = writeMainFile({ ...newProjectMainFile(), gameTitle: "SCM proof" });
  if (!main.ok) throw new Error("the fixture main file did not serialize");
  writeFileSync(join(project, "Main", "demo.gam"), main.value);
  writeFileSync(join(project, "notes.txt"), "selected folder bytes\n");
  writeFileSync(join(project, "tool.sh"), "#!/bin/sh\n");
  symlinkSync("../outside/secret.txt", join(project, "notes-link.txt"));
  execFileSync("git", ["init", "--quiet", project]);
  execFileSync("git", ["-C", project, "config", "user.name", "SCM Proof"]);
  execFileSync("git", ["-C", project, "config", "user.email", "scm-proof@example.invalid"]);
  execFileSync("git", ["-C", project, "config", "commit.gpgsign", "false"]);
  execFileSync("git", ["-C", project, "add", "Main/demo.gam", "tool.sh"]);
  execFileSync("git", ["-C", project, "commit", "--quiet", "-m", "initial"]);
  chmodSync(join(project, "tool.sh"), 0o755);
  const before = readFileSync(join(project, "notes.txt"));
  let app: ElectronApplication | null = null;
  let failure: unknown;
  try {
    const opened = await launchEditor(project, userData);
    app = opened.app;
    const { page } = opened;
    await expect(page.getByLabel("Game title")).toHaveValue("SCM proof");
    await page.getByRole("button", { name: "Expand bottom" }).click();
    await expect(page.getByRole("complementary", { name: "History" })).toBeVisible();
    await page.getByRole("button", { name: "Source Control" }).click();
    await expect(page.getByRole("region", { name: "Source control" })).toBeVisible();
    await expect(page.getByRole("button", { name: "notes.txt", exact: true })).toBeVisible();
    await expect(page.getByRole("button", { name: "notes-link.txt", exact: true })).toBeVisible();
    await page.getByRole("button", { name: "notes.txt", exact: true }).click();
    await expect(page.getByLabel("Unstaged text diff for notes.txt")).toContainText("selected folder bytes");

    await page.getByLabel("Game title").fill("Saved after source control opened");
    await page.getByRole("heading", { name: "Game settings" }).click();
    await page.getByRole("button", { name: "Save active editor" }).click();
    await expect(page.getByRole("button", { name: "Save active editor" })).toBeDisabled();
    await expect(page.getByRole("button", { name: "Stage Main/demo.gam", exact: true })).toBeVisible();
    await page.getByRole("button", { name: "Main/demo.gam", exact: true }).click();
    const previewTitle = page.getByLabel("Unstaged next content").getByLabel("Game title");
    await expect(previewTitle).toHaveValue("Saved after source control opened");

    await page.getByRole("button", { name: "Stage Main/demo.gam", exact: true }).click();
    await expect(page.getByRole("button", { name: "Stage Main/demo.gam", exact: true })).toHaveCount(0);
    await expect(page.getByLabel("Staged next content").getByLabel("Game title")).toHaveValue("Saved after source control opened");

    await expect(page.getByRole("button", { name: "Stage tool.sh", exact: true })).toBeVisible();
    await page.getByRole("button", { name: "tool.sh", exact: true }).click();
    await expect(page.getByText(/Unstaged file mode change: 100644 → 100755/)).toBeVisible();
    await page.getByRole("button", { name: "Stage tool.sh", exact: true }).click();
    await expect(page.getByRole("button", { name: "Stage tool.sh", exact: true })).toHaveCount(0);
    await page.getByRole("button", { name: "Stage notes-link.txt", exact: true }).click();
    await expect(page.getByRole("button", { name: "Stage notes-link.txt", exact: true })).toHaveCount(0);

    await page.getByRole("button", { name: "Stage notes.txt", exact: true }).click();
    await expect(page.getByRole("button", { name: "Stage notes.txt", exact: true })).toHaveCount(0);
    await page.getByRole("button", { name: "notes.txt", exact: true }).click();
    await expect(page.getByLabel("Staged text diff for notes.txt")).toContainText("selected folder bytes");
    writeFileSync(join(project, "notes.txt"), "working tree after stage\n");
    await page.getByRole("button", { name: "Refresh source control" }).click();
    await expect(page.getByLabel("Unstaged text diff for notes.txt")).toContainText("working tree after stage");

    await page.getByLabel("Commit message").fill("selected-folder commit");
    await page.getByRole("button", { name: "Commit staged changes" }).click();
    await expect(page.getByText(/selected-folder commit/)).toBeVisible();
    expect(readFileSync(join(project, "notes.txt"), "utf8")).toBe("working tree after stage\n");
    expect(execFileSync("git", ["-C", project, "show", "--format=", "HEAD:notes.txt"], { encoding: "utf8" })).toBe("selected folder bytes\n");
    expect(execFileSync("git", ["-C", project, "show", "--format=", "HEAD:Main/demo.gam"], { encoding: "buffer" })).not.toEqual(main.value);
    expect(execFileSync("git", ["-C", project, "ls-tree", "HEAD", "tool.sh"], { encoding: "utf8" })).toMatch(/^100755 blob /);
    expect(execFileSync("git", ["-C", project, "ls-tree", "HEAD", "notes-link.txt"], { encoding: "utf8" })).toMatch(/^120000 blob /);
    expect(readFileSync(join(outside, "secret.txt"), "utf8")).toBe("must not be read through the link");
  } catch (error) {
    failure = error;
    throw error;
  } finally {
    await finishEditor(app, base, failure);
    rmSync(base, { recursive: true, force: true });
  }
});
