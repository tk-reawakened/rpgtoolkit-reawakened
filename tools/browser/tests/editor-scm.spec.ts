import { createHash } from "node:crypto";
import { execFileSync } from "node:child_process";
import { chmodSync, mkdtempSync, mkdirSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, relative } from "node:path";
import { expect, test } from "@playwright/test";
import { evaluateStoredRead } from "./support/stored-file.ts";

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
  mkdirSync(join(project, "nested"), { recursive: true });
  writeFileSync(join(project, "Main", "example.gam"), readFileSync(new URL("../../../docs/spec/examples/game/Main/example.gam", import.meta.url)));
  writeFileSync(join(project, "nested", "child.txt"), "tracked before replacement\n");
  writeFileSync(join(project, "notes.txt"), "selected browser folder bytes\n");
  writeFileSync(join(project, "tool.sh"), "#!/bin/sh\necho initial\n");
  chmodSync(join(project, "tool.sh"), 0o755);
  execFileSync("git", ["init", "--quiet", project]);
  execFileSync("git", ["-C", project, "config", "user.name", "Browser SCM proof"]);
  execFileSync("git", ["-C", project, "config", "user.email", "browser-scm@example.invalid"]);
  execFileSync("git", ["-C", project, "config", "commit.gpgsign", "false"]);
  execFileSync("git", ["-C", project, "add", "Main/example.gam", "nested/child.txt", "tool.sh"]);
  execFileSync("git", ["-C", project, "commit", "--quiet", "-m", "initial"]);
  const files = filesUnder(project);
  const sibling = "outside selected folder";
  const changedToolBytes = new TextEncoder().encode("#!/bin/sh\necho changed\n");
  const changedToolOid = createHash("sha1").update(`blob ${changedToolBytes.byteLength}\0`).update(changedToolBytes).digest("hex");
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
    await page.locator(".tkr-panel-group-tab[data-command='view.show.history']").click();
    await page.getByRole("button", { name: "Source Control", exact: true }).click();
    await expect(page.getByRole("region", { name: "Source control" })).toBeVisible();
    await expect(page.getByRole("button", { name: "Stage tool.sh", exact: true })).toHaveCount(0);
    await page.evaluate(async (bytes: number[]) => {
      const folder = (window as ScmProofWindow).__tkrScmFolder!;
      const writable = await (await folder.getFileHandle("tool.sh")).createWritable();
      await writable.write(new Uint8Array(bytes));
      await writable.close();
    }, [...changedToolBytes]);
    await page.getByRole("button", { name: "Refresh source control" }).click();
    await expect(page.getByRole("button", { name: "Stage tool.sh", exact: true })).toBeEnabled();
    await page.getByRole("button", { name: "tool.sh", exact: true }).click();
    await expect(page.getByLabel("Unstaged text diff for tool.sh", { exact: true })).toContainText("initial");
    await page.getByRole("button", { name: "Stage tool.sh", exact: true }).click();
    await expect(page.getByRole("button", { name: "Stage tool.sh", exact: true })).toHaveCount(0);
    const stagedTool = await evaluateStoredRead(page, async () => {
      const folder = (window as ScmProofWindow).__tkrScmFolder!;
      const gitDirectory = await folder.getDirectoryHandle(".git");
      const index = new Uint8Array(await (await (await gitDirectory.getFileHandle("index")).getFile()).arrayBuffer());
      const view = new DataView(index.buffer, index.byteOffset, index.byteLength);
      let offset = 12;
      for (let entry = 0; entry < view.getUint32(8); entry += 1) {
        const mode = view.getUint32(offset + 24);
        const flags = view.getUint16(offset + 60);
        let cursor = offset + 62 + ((flags & 0x4000) === 0 ? 0 : 2);
        let end = cursor;
        while (end < index.byteLength && index[end] !== 0) end += 1;
        if (new TextDecoder().decode(index.subarray(cursor, end)) === "tool.sh") {
          const oid = [...index.subarray(offset + 40, offset + 60)].map((byte) => byte.toString(16).padStart(2, "0")).join("");
          return { mode, oid };
        }
        offset += Math.ceil((end - offset + 1) / 8) * 8;
      }
      return null;
    });
    await expect(page.getByLabel("Staged text diff for tool.sh", { exact: true })).toContainText("changed");
    expect(stagedTool).toEqual({ mode: 0o100755, oid: changedToolOid });
    await expect(page.getByRole("button", { name: "Stage notes.txt", exact: true })).toBeEnabled();
    await page.getByRole("button", { name: "notes.txt", exact: true }).click();
    await expect(page.getByLabel("Unstaged text diff for notes.txt", { exact: true })).toContainText("selected browser folder bytes");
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
    await expect(page.getByLabel("Staged text diff for notes.txt", { exact: true })).toContainText("selected browser folder bytes");
    await expect(page.getByLabel("Unstaged text diff for notes.txt", { exact: true })).toContainText("working tree after stage");

    await page.getByLabel("Commit message").fill("selected-folder browser commit");
    await page.getByRole("button", { name: "Commit staged changes" }).click();
    await expect(page.getByText(/selected-folder browser commit/)).toBeVisible();
    await expect(page.getByRole("button", { name: "notes.txt", exact: true })).toBeVisible();
    const committedTool = await evaluateStoredRead(page, async () => {
      const folder = (window as ScmProofWindow).__tkrScmFolder!;
      const read = async (path: string): Promise<Uint8Array> => {
        const parts = path.split("/");
        const filename = parts.pop()!;
        let directory = folder;
        for (const part of parts) directory = await directory.getDirectoryHandle(part);
        return new Uint8Array(await (await directory.getFileHandle(filename)).getFile().then((file) => file.arrayBuffer()));
      };
      const readObject = async (oid: string): Promise<Uint8Array> => {
        const compressed = await read(`.git/objects/${oid.slice(0, 2)}/${oid.slice(2)}`);
        const stream = new Blob([compressed]).stream().pipeThrough(new DecompressionStream("deflate"));
        const expanded = new Uint8Array(await new Response(stream).arrayBuffer());
        const headerEnd = expanded.indexOf(0);
        if (headerEnd < 0) throw new Error(`Invalid Git object ${oid}`);
        return expanded.subarray(headerEnd + 1);
      };
      const head = new TextDecoder().decode(await read(".git/HEAD"));
      const refPath = /^ref: (.+)$/m.exec(head)?.[1];
      if (!refPath) throw new Error("Selected-folder HEAD is detached.");
      const commitOid = new TextDecoder().decode(await read(`.git/${refPath}`)).trim();
      const commit = new TextDecoder().decode(await readObject(commitOid));
      const treeOid = /^tree ([0-9a-f]{40})$/m.exec(commit)?.[1];
      if (!treeOid) throw new Error("Selected-folder commit has no tree.");
      const tree = await readObject(treeOid);
      let offset = 0;
      while (offset < tree.length) {
        const modeEnd = tree.indexOf(0x20, offset);
        const nameEnd = tree.indexOf(0, modeEnd + 1);
        const name = new TextDecoder().decode(tree.subarray(modeEnd + 1, nameEnd));
        const mode = Number.parseInt(new TextDecoder().decode(tree.subarray(offset, modeEnd)), 8);
        const oid = [...tree.subarray(nameEnd + 1, nameEnd + 21)].map((byte) => byte.toString(16).padStart(2, "0")).join("");
        if (name === "tool.sh") return { mode, oid };
        offset = nameEnd + 21;
      }
      return null;
    });
    expect(committedTool).toEqual({ mode: 0o100755, oid: changedToolOid });
    const bytes = await evaluateStoredRead(page, async () => {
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

    await page.evaluate(async () => {
      const folder = (window as ScmProofWindow).__tkrScmFolder!;
      await folder.removeEntry("nested", { recursive: true });
      const writable = await (await folder.getFileHandle("nested", { create: true })).createWritable();
      await writable.write("replacement file\n");
      await writable.close();
    });
    await page.getByRole("button", { name: "Refresh source control" }).click();
    await expect(page.getByRole("button", { name: "Stage nested/child.txt", exact: true })).toBeVisible();
    await expect(page.getByRole("button", { name: "Stage nested", exact: true })).toBeVisible();
    await page.getByRole("button", { name: "Stage nested", exact: true }).click();
    await expect(page.getByRole("button", { name: "Stage nested", exact: true })).toHaveCount(0);
    const stagedPaths = await evaluateStoredRead(page, async () => {
      const folder = (window as ScmProofWindow).__tkrScmFolder!;
      const index = new Uint8Array(await (await (await folder.getDirectoryHandle(".git")).getFileHandle("index")).getFile().then((file) => file.arrayBuffer()));
      const view = new DataView(index.buffer, index.byteOffset, index.byteLength);
      const paths: string[] = [];
      let offset = 12;
      for (let entry = 0; entry < view.getUint32(8); entry += 1) {
        const flags = view.getUint16(offset + 60);
        let end = offset + 62 + ((flags & 0x4000) === 0 ? 0 : 2);
        while (end < index.length && index[end] !== 0) end += 1;
        paths.push(new TextDecoder().decode(index.subarray(offset + 62 + ((flags & 0x4000) === 0 ? 0 : 2), end)));
        offset += Math.ceil((end - offset + 1) / 8) * 8;
      }
      return paths;
    });
    expect(stagedPaths).toContain("nested");
    expect(stagedPaths).not.toContain("nested/child.txt");
    await expect(page.getByRole("button", { name: "Stage nested/child.txt", exact: true })).toHaveCount(0);
    await page.getByLabel("Commit message").fill("browser directory replacement");
    await page.getByRole("button", { name: "Commit staged changes" }).click();
    await expect(page.getByText(/browser directory replacement/)).toBeVisible();
  } finally {
    await page.evaluate(async (name) => {
      await (await navigator.storage.getDirectory()).removeEntry(name, { recursive: true });
      await (await navigator.storage.getDirectory()).removeEntry("scm-sibling.txt");
    }, folderName).catch(() => undefined);
    rmSync(base, { recursive: true, force: true });
  }
});
