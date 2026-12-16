import { expect, test, type ElectronApplication } from "@playwright/test";
import { execFileSync } from "node:child_process";
import { mkdtempSync, mkdirSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { newProjectMainFile, writeMainFile } from "@tk-reawakened/core";
import { finishEditor, launchEditor } from "./editor-app.ts";

test("SCM operates on the selected Electron project folder and commits only staged content", async () => {
  const base = realpathSync(mkdtempSync(join(tmpdir(), "tkr-editor-scm-")));
  const project = join(base, "project");
  const userData = join(base, "user-data");
  mkdirSync(join(project, "Main"), { recursive: true });
  const main = writeMainFile({ ...newProjectMainFile(), gameTitle: "SCM proof" });
  if (!main.ok) throw new Error("the fixture main file did not serialize");
  writeFileSync(join(project, "Main", "demo.gam"), main.value);
  writeFileSync(join(project, "notes.txt"), "selected folder bytes\n");
  execFileSync("git", ["init", "--quiet", project]);
  execFileSync("git", ["-C", project, "config", "user.name", "SCM Proof"]);
  execFileSync("git", ["-C", project, "config", "user.email", "scm-proof@example.invalid"]);
  execFileSync("git", ["-C", project, "config", "commit.gpgsign", "false"]);
  execFileSync("git", ["-C", project, "add", "Main/demo.gam"]);
  execFileSync("git", ["-C", project, "commit", "--quiet", "-m", "initial"]);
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
    await expect(page.getByRole("button", { name: "notes.txt" })).toBeVisible();
    await page.getByRole("button", { name: "notes.txt" }).click();
    await expect(page.getByLabel("Text diff for notes.txt")).toContainText("selected folder bytes");
    await page.getByRole("button", { name: "Stage", exact: true }).click();
    await page.getByLabel("Commit message").fill("selected-folder commit");
    await page.getByRole("button", { name: "Commit staged changes" }).click();
    await expect(page.getByText(/selected-folder commit/)).toBeVisible();
    expect(readFileSync(join(project, "notes.txt"))).toEqual(before);
    expect(execFileSync("git", ["-C", project, "show", "--format=", "HEAD:notes.txt"], { encoding: "utf8" })).toBe("selected folder bytes\n");
    expect(execFileSync("git", ["-C", project, "show", "--format=", "HEAD:Main/demo.gam"], { encoding: "buffer" })).toEqual(main.value);
  } catch (error) {
    failure = error;
    throw error;
  } finally {
    await finishEditor(app, base, failure);
    rmSync(base, { recursive: true, force: true });
  }
});
