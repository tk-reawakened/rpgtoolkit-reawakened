import { execFileSync, spawn } from "node:child_process";
import { hash, randomUUID } from "node:crypto";
import { once } from "node:events";
import { createInterface } from "node:readline";
import { constants, cpSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { expect, test, type BrowserContext, type Download, type Page } from "@playwright/test";
import { editorCacheVersion } from "../editor-cache-version.mjs";
import { editorUpdateCheckIntervalMs } from "../editor-web/update-lifecycle.ts";
import { evaluateStoredRead, readStoredBytes } from "./support/stored-file.ts";
import { expectSaved, expectUnsaved } from "./support/document-state.ts";

const editorUrl = "/tools/browser/editor-web/index.html";
const workerPath = resolve("tools/browser/editor-web/service-worker.js");
const programPath = "Prg/intro.prg";
const programSource = "// Update safety test\nfunction greet(name) {\n    mwin(name)\n}\n";
const mainFile = Array.from(readFileSync("docs/spec/examples/game/Main/example.gam"));
const programFile = Array.from(Buffer.from(programSource, "utf8"));

// A worker torn down mid-proof skips `finally`; the owner process notices and collects the listener and its directory.
const serveStaging = (directory: string, ...args: string[]) => spawn(process.execPath,
  ["tools/browser/tests/support/owned-server.mjs", directory, "tools/browser/staging.mjs", ...args], { stdio: ["pipe", "pipe", "inherit"] });

// Publish the separate staging snapshot, not the workers replaced by the live update tests.
test("a tagged minor serves the saved project in its own player and restores by digest", async ({ page, request }) => {
  const temp = mkdtempSync(join(tmpdir(), "editor-stage-"));
  const archive = join(temp, "private");
  const out = join(temp, "restored");
  try {
    const cli = "tools/browser/staging.mjs";
    const digest = execFileSync(process.execPath, [cli, "publish", archive, "v1.2.3"], { encoding: "utf8" }).trim();
    const server = serveStaging(temp, "serve", archive, "v1.2.3");
    const closed = once(server, "close");
    try {
      const lines = createInterface({ input: server.stdout });
      const first = await lines[Symbol.asyncIterator]().next();
      if (first.done) throw new Error("The staging process exited without a link");
      const { origin, pathname: minor } = new URL(first.value);
      expect(minor).toBe("/1.2/");
      const record = await (await request.get(`${origin}/release.json`)).json();
      expect(record).toMatchObject({ version: "1.2.3", tag: "v1.2.3", channel: "staging", minor, available: true, digest });
      expect((await request.get(`${origin}/1.3/`)).status()).toBe(404);
      for (const path of [`/${digest}/manifest.json`, `/private/${digest}/assets/apps/browser/player.js`, "/v1.2.3", "/api/game"]) {
        expect((await request.get(origin + path)).status(), path).toBe(404);
      }
      expect(await (await request.get(origin + record.docs.href)).text()).toBe("Help fixture for 1.2.3");
      const prefix = "/builds/1.2.3";
      for (const name of ["LICENSE", "THIRD_PARTY_NOTICES"]) {
        const notice = await request.get(`${origin}${prefix}/${name}`);
        expect(notice.headers()["content-type"]).toBe("text/plain; charset=utf-8");
        expect((await notice.body()).equals(readFileSync(name))).toBe(true);
      }
      const worker = await request.get(`${origin}${prefix}/apps/service-worker.js`);
      expect(worker.status()).toBe(200);
      expect(worker.headers()["service-worker-allowed"]).toBe(`${prefix}/packages/runner-web/app/`);
      expect((await worker.body()).equals(readFileSync("dist/web-release/apps/service-worker.js"))).toBe(true);

      await page.setViewportSize({ width: 1440, height: 900 });
      await page.addInitScript(() => { Reflect.deleteProperty(window, "showDirectoryPicker"); });
      const response = await page.goto(origin + minor);
      expect(response?.headers()["x-frame-options"]).toBe("DENY");
      await expect(page).toHaveURL(origin + prefix + editorUrl);
      await expect(page.locator("#build-badge")).toHaveText("Editor 1.2.3");
      await page.getByRole("button", { name: "New project…" }).press("Enter");
      const wizard = page.getByRole("dialog", { name: "New project" });
      await wizard.getByLabel("Game name").fill("Staging Quest");
      for (const starter of ["Start-up program", "Empty start board", "Empty first character"]) await wizard.getByLabel(starter).check();
      await wizard.getByRole("button", { name: "Create project" }).click();
      const title = page.getByLabel("Game title");
      await title.fill("Saved on staging");
      await title.press("Tab");
      await expectUnsaved(page);
      await page.getByRole("button", { name: "Save", exact: true }).click();
      await expectSaved(page);
      await page.goto(origin + minor);
      await page.getByRole("button", { name: "Reopen project" }).press("Enter");
      await expect(title).toHaveValue("Saved on staging");
      const loaded = page.waitForResponse(origin + record.player.script);
      await page.getByRole("button", { name: "Run", exact: true }).click();
      expect(hash("sha256", await (await loaded).body())).toBe(record.player.sha256);
      const game = page.frameLocator('iframe[title="Running game"]').locator("#screen");
      const polling = { intervals: [100, 250, 500, 1000], timeout: 15_000 };
      await expect.poll(() => game.evaluate(() => {
        const session = Reflect.get(window, "__session") as { engine: { drawList(): { commands: { kind: string; text?: string }[] } } } | undefined;
        return session?.engine.drawList().commands.filter((command) => command.kind === "text").map((command) => command.text).join(" ");
      }), polling).toContain("Welcome to your new game!");
      await game.press("Enter");
      await expect.poll(() => game.evaluate(() =>
        (Reflect.get(window, "__live") as { board?: string } | undefined)?.board), polling).toBe("boards/start.brd");
      expect(await game.evaluate(() => location.origin + location.pathname)).toBe(origin + record.player.entry);
    } finally {
      server.kill();
      await closed;
    }

    execFileSync(process.execPath, [cli, "restore", archive, digest, out]);
    const files = readdirSync(out, { recursive: true, withFileTypes: true }).filter((file) => file.isFile());
    const actual = Object.fromEntries(files.map((file) => {
      const path = join(file.parentPath, file.name);
      return [path.slice(out.length + 1), hash("sha256", readFileSync(path))];
    }));
    expect(actual["apps/service-worker.js"]).toBe(hash("sha256", readFileSync("dist/web-release/apps/service-worker.js")));
    expect(actual).toEqual(JSON.parse(readFileSync("dist/web-release/inventory.json", "utf8")));
  } finally {
    rmSync(temp, { recursive: true, force: true });
  }
});

// docs/web-editor-staging.md#withdraw-an-unsafe-hosted-build
test("an installed release honors online withdrawal without losing browser projects", async ({ page, context }) => {
  const archive = mkdtempSync(join(tmpdir(), "editor-withdrawal-"));
  const cli = "tools/browser/staging.mjs";
  const publish = (tag: string) => execFileSync(process.execPath, [cli, "publish", archive, tag]);
  try {
    publish("v1.2.3");
    publish("v1.3.0");
    const server = serveStaging(archive, "serve", archive, "v1.3.0", "v1.2.3");
    const closed = once(server, "close");
    try {
      const lines = createInterface({ input: server.stdout })[Symbol.asyncIterator]();
      const first = await lines.next();
      if (first.done) throw new Error("Missing initial staging link");
      const { origin } = new URL(first.value);
      const pin = `${origin}/1.3/`;
      const exact = `${origin}/builds/1.3.0${editorUrl}`;

      // Force the browser-storage wizard path, without requiring a directory picker or any game assets.
      await context.addInitScript(() => { Reflect.deleteProperty(window, "showDirectoryPicker"); });
      await openControlledEditor(page, `${origin}/`);
      await expect(page).toHaveURL(exact);
      await expect(page.locator("#build-badge")).toHaveText("Editor 1.3.0");
      const openedAt = await page.evaluate(() => performance.timeOrigin);
      await page.getByRole("button", { name: "New project…" }).press("Enter");
      const wizard = page.getByRole("dialog", { name: "New project" });
      await wizard.getByLabel("Game name").fill("Withdrawal");
      await wizard.getByRole("button", { name: "Create project" }).click();
      const title = page.getByLabel("Game title");
      await expect(title).toHaveValue("Withdrawal");
      const recent = page.locator("#recent-project");
      await expect(recent).toHaveValue(/^browser:.+/);
      const file = {
        folderName: "tkr-editor-browser-projects",
        path: `${(await recent.inputValue()).slice("browser:".length)}/Main/Withdrawal.gam`,
      };
      const savedTitle = "Saved before withdrawal";
      await title.fill(savedTitle);
      await title.press("Tab");
      await expectUnsaved(page);
      await page.getByRole("button", { name: "Save", exact: true }).click();
      await expectSaved(page);
      const savedBytes = await readStoredBytes(page, file);
      expect(savedBytes).not.toBeNull();
      const pendingTitle = "Unsaved in the open editor";
      await title.fill(pendingTitle);
      await title.press("Tab");
      await expectUnsaved(page);

      execFileSync(process.execPath, [cli, "withdraw", archive, "v1.3.0", "INC-42: incompatible save"]);
      const unavailable = await page.request.get(`${origin}/builds/1.3.0/release.json`);
      expect(unavailable.status()).toBe(200);
      expect(await unavailable.json()).toMatchObject({ version: "1.3.0", available: false });
      expect((await page.request.get(`${origin}/help/v1.3.0/`)).status()).toBe(200);

      const returning = await context.newPage();
      await context.setOffline(true);
      try {
        const offline = await returning.goto(exact);
        expect(offline?.status()).toBe(200);
        expect(offline?.fromServiceWorker()).toBe(true);
        await expect(returning.locator("#build-badge")).toHaveText("Editor 1.3.0");
        await expect(returning.getByRole("button", { name: "Reopen project" })).toBeVisible();
      } finally {
        await context.setOffline(false);
      }

      // Reload the installed copy in the same tab and origin. An HTTP refusal is not an offline cache miss.
      expect((await returning.reload())?.status()).toBe(410);
      await expect(returning).toHaveURL(exact);
      await expect(returning.getByText(/withdrawn for safety/i)).toBeVisible();

      expect((await returning.goto(pin))?.status()).toBe(410);
      await expect(returning).toHaveURL(pin);
      const safe = returning.getByRole("link", { name: "Open the safe stable editor" });
      await expect(safe).toHaveAttribute("href", "/");
      await safe.click();
      await expect(returning).toHaveURL(`${origin}/builds/1.2.3${editorUrl}`);
      const badge = returning.locator("#build-badge");
      await expect(badge).toContainText("Editor 1.2.3");
      await expect(badge).toContainText("A newer stable release was withdrawn.");

      publish("v1.3.1");
      server.stdin.write("v1.3.1\n");
      expect((await lines.next()).value).toBe("Selected v1.3.1");
      await returning.goto(pin);
      await expect(returning).toHaveURL(`${origin}/builds/1.3.1${editorUrl}`);
      await expect(badge).toHaveText("Editor 1.3.1");
      await returning.getByRole("button", { name: "Reopen project" }).press("Enter");
      await expect(returning.getByLabel("Game title")).toHaveValue(savedTitle);
      expect(await readStoredBytes(returning, file)).toEqual(savedBytes);

      await expect(page).toHaveURL(exact);
      expect(await page.evaluate(() => performance.timeOrigin)).toBe(openedAt);
      await expect(title).toHaveValue(pendingTitle);
      await expectUnsaved(page);
    } finally {
      server.kill();
      await closed;
    }
  } finally {
    rmSync(archive, { recursive: true, force: true });
  }
});

// Make the new minor observably different. Identical shell hashes would hide cross-version cache eviction.
function publishNewMinor(cli: string, archive: string): void {
  const source = "dist/web-release";
  const cwd = mkdtempSync(join(tmpdir(), "editor-promotion-"));
  try {
    const root = join(cwd, source);
    cpSync(source, root, { recursive: true, mode: constants.COPYFILE_FICLONE });
    const inventoryPath = join(root, "inventory.json");
    const inventory = JSON.parse(readFileSync(inventoryPath, "utf8")) as Record<string, string>;
    const replace = (file: string, change: (old: string) => string): string => {
      const path = `tools/browser/editor-web/${file}`;
      const before = readFileSync(join(root, path), "utf8");
      const after = change(before);
      expect(after !== before).toBe(true);
      writeFileSync(join(root, path), after);
      inventory[path] = hash("sha256", after);
      return inventory[path];
    };
    const fingerprint = replace("index.html", (html) => html.replace("</head>", '<meta name="fixture-minor" content="1.3"></head>'));
    replace("service-worker.js", (worker) => worker.replace(/(tkr-editor-shell-\$\{")[0-9a-f]{16}/, (_, start: string) => start + fingerprint.slice(0, 16)));
    writeFileSync(inventoryPath, JSON.stringify(inventory));
    execFileSync(process.execPath, [resolve(cli), "publish", archive, "v1.3.0"], { cwd });
  } finally {
    rmSync(cwd, { recursive: true, force: true });
  }
}

for (const storage of ["folder", "browser storage"] as const) {
  test(`stable minor updates preserve an open editor and refuse incompatible writes in ${storage}`, async ({ context, page }) => {
    test.setTimeout(120_000);
    const archive = mkdtempSync(join(tmpdir(), "editor-pins-"));
    const cli = "tools/browser/staging.mjs";
    const folder = `PinTest-${randomUUID()}`;
    const main = "Main/PinTest.gam";
    const dirty = "My pending title";
    const badge = page.locator("#build-badge");
    const title = page.getByLabel("Game title");
    const save = page.getByRole("button", { name: "Save", exact: true });
    const polling = { intervals: [100, 250, 500, 1000], timeout: 15_000 };
    // Only the OS folder picker is substituted. Both modes write real files and persist the host's recent-project entry.
    await context.addInitScript(({ storage, folder }) => {
      if (storage === "browser storage") Reflect.deleteProperty(window, "showDirectoryPicker");
      else Object.defineProperty(window, "showDirectoryPicker", {
        configurable: true,
        value: async () => (await navigator.storage.getDirectory()).getDirectoryHandle(folder, { create: true }),
      });
    }, { storage, folder });
    try {
      for (const tag of ["v1.2.3", "v1.2.4"]) execFileSync(process.execPath, [cli, "publish", archive, tag]);
      publishNewMinor(cli, archive);
      const server = serveStaging(archive, "serve", archive, "v1.2.3");
      const closed = once(server, "close");
      try {
        const lines = createInterface({ input: server.stdout })[Symbol.asyncIterator]();
        const first = await lines.next();
        if (first.done) throw new Error("Missing initial staging link");
        const { origin } = new URL(first.value);
        await page.goto(`${origin}/`);
        await expect(badge).toHaveText("Editor 1.2.3");
        await expect.poll(() => page.evaluate(async () => (await navigator.serviceWorker.getRegistration())?.active?.state), polling).toBe("activated");
        await page.reload();
        await expect.poll(() => page.evaluate(() => navigator.serviceWorker.controller?.scriptURL), polling)
          .toBe(`${origin}/builds/1.2.3/tools/browser/editor-web/service-worker.js`);
        await page.getByRole("button", { name: "New project…" }).press("Enter");
        const wizard = page.getByRole("dialog", { name: "New project" });
        await wizard.getByLabel("Game name").fill("Pin Test");
        for (const starter of ["Start-up program", "Empty start board", "Empty first character"]) await wizard.getByLabel(starter).check();
        if (storage === "folder") await wizard.getByRole("button", { name: "Choose folder…" }).click();
        await wizard.getByRole("button", { name: "Create project" }).click();
        await expect(title).toHaveValue("Pin Test");
        const project = await page.locator("#recent-project").inputValue();
        const directory = storage === "folder" ? folder : `tkr-editor-browser-projects/${project.slice("browser:".length)}`;
        const [folderName, ...nested] = directory.split("/");
        const file = { folderName: folderName!, path: [...nested, main].join("/") };
        const readBack = async () => {
          const bytes = await readStoredBytes(page, file);
          if (bytes === null) throw new Error(`Missing ${main}`);
          return Array.from(bytes);
        };
        const original = await readBack();
        await title.fill(dirty);
        await title.press("Tab");
        await expect(page.getByRole("tab", { name: `${main}, unsaved changes` })).toBeVisible();

        for (const tag of ["v1.2.4", "v1.3.0"]) {
          server.stdin.write(`${tag}\n`);
          expect((await lines.next()).value).toBe(`Selected ${tag}`);
        }
        const pin = await context.newPage();
        await pin.goto(`${origin}/1.2/`);
        await expect(pin.locator("#build-badge")).toContainText("Editor 1.2.4");
        await expect(pin).toHaveURL(`${origin}/builds/1.2.4${editorUrl}`);
        await expect.poll(() => pin.evaluate(async () => (await navigator.serviceWorker.getRegistration())?.active?.state), polling).toBe("activated");
        const next = context.waitForEvent("page");
        await pin.getByRole("button", { name: "Open stable 1.3.0 in a new tab" }).click();
        const current = await next;
        await expect(current.locator("#build-badge")).toHaveText("Editor 1.3.0");
        await expect(current).toHaveURL(`${origin}/builds/1.3.0${editorUrl}`);
        await expect(current.locator('meta[name="fixture-minor"]')).toHaveAttribute("content", "1.3");
        await expect.poll(() => current.evaluate(async () => (await navigator.serviceWorker.getRegistration())?.active?.state), polling).toBe("activated");
        const caches = await Promise.all([page, pin, current].map((tab) => getWorkerCacheVersion(tab, "active", tab.url())));
        expect(new Set(caches).size).toBe(3);
        await expect(pin).toHaveURL(`${origin}/builds/1.2.4${editorUrl}`);
        await page.bringToFront();
        await expect(badge).toContainText("Editor 1.2.3");
        await expect(title).toHaveValue(dirty);
        expect(await readBack()).toEqual(original);
        // Running intentionally saves this tab's pending change. Promotion must not substitute the latest player's assets.
        const script = page.waitForResponse((response) => response.url().endsWith("/apps/browser/player.js"));
        await page.getByRole("button", { name: "Run", exact: true }).click();
        expect((await script).url()).toBe(`${origin}/builds/1.2.3/apps/browser/player.js`);
        const screen = page.frameLocator('iframe[title="Running game"]').locator("#screen");
        await expect.poll(() => screen.evaluate(() => Reflect.has(window, "__session")), polling).toBe(true);
        await page.getByRole("group", { name: "Run", exact: true }).getByRole("button", { name: "Stop" }).click();

        for (const [editor, before, after] of [[current, dirty, "Saved from new"], [pin, "Saved from new", "Saved from pin"]] as const) {
          await editor.bringToFront();
          await editor.getByRole("button", { name: "Reopen project" }).press("Enter");
          const field = editor.getByLabel("Game title");
          await expect(field).toHaveValue(before);
          await field.fill(after);
          await field.press("Tab");
          await editor.getByRole("button", { name: "Save", exact: true }).click();
          await expect(editor.getByRole("tab", { name: main, exact: true })).toBeVisible();
          expect((await readBack()).slice(14, 18)).toEqual(original.slice(14, 18));
        }
        await page.reload();
        await page.getByRole("button", { name: "Reopen project" }).press("Enter");
        await expect(title).toHaveValue("Saved from pin");
        await title.fill(dirty);
        await title.press("Tab");
        // Follow the notice from the dirty tab itself. The opened editor, not the fixture, replaces the backing file.
        const opened = context.waitForEvent("page");
        await page.getByRole("button", { name: "Open stable 1.3.0 in a new tab" }).click();
        const replacement = await opened;
        await expect(replacement.locator("#build-badge")).toHaveText("Editor 1.3.0");
        await expect(title).toHaveValue(dirty);
        await expect(page.getByRole("tab", { name: `${main}, unsaved changes` })).toBeVisible();
        // A readable minor-9 file whose list bounds cannot be reproduced by this writer (ADR 0022 D2.1).
        const incompatible = Array.from(readFileSync("docs/spec/examples/versions/main/main_minor9.gam"));
        incompatible[1820] = 0;
        await replacement.evaluate(async ({ directory, incompatible }) => {
          let root = await navigator.storage.getDirectory();
          for (const part of directory.split("/")) root = await root.getDirectoryHandle(part);
          const main = await root.getDirectoryHandle("Main");
          const file = await main.getFileHandle("incoming.gam", { create: true });
          const writer = await file.createWritable();
          await writer.write(Uint8Array.from(incompatible));
          await writer.close();
        }, { directory, incompatible });
        await replacement.getByRole("button", { name: "Reopen project" }).press("Enter");
        await replacement.getByLabel("Game in project").selectOption("Main/incoming.gam");
        await replacement.getByRole("button", { name: "Open selected game" }).click();
        await expect(replacement.getByLabel("Game title")).toBeDisabled();
        await replacement.getByRole("button", { name: "Application menu" }).click();
        await replacement.getByRole("menuitem", { name: /Save As/i }).click();
        const copy = replacement.getByRole("dialog", { name: "Save Main/incoming.gam as" });
        await copy.getByRole("textbox").fill(main);
        await copy.getByRole("button", { name: "Save", exact: true }).click();
        await replacement.getByRole("button", { name: "Replace", exact: true }).click();
        await expect.poll(readBack, polling).toEqual(incompatible);

        await page.bringToFront();
        await save.click();
        const conflict = page.getByRole("group", { name: "Changed on disk" });
        await conflict.getByRole("button", { name: /^(Save|Keep) my version$/ }).click();
        await expect(conflict).toContainText(/writer|reproduce|read.only/i);
        await expect(title).toHaveValue(dirty);
        await expect(page.getByRole("tab", { name: `${main}, unsaved changes` })).toBeVisible();
        expect(await readBack()).toEqual(incompatible);

        await pin.reload();
        await pin.getByRole("button", { name: "Reopen project" }).press("Enter");
        await pin.getByLabel("Game in project").selectOption(main);
        await pin.getByRole("button", { name: "Open selected game" }).click();
        await expect(pin.getByLabel("Game title")).toBeDisabled();
        await expect(pin.getByText(/does not reproduce this main file/)).toBeVisible();
        expect(await readBack()).toEqual(incompatible);

        // The newer worker must not have purged this installation's shell.
        await context.setOffline(true);
        await pin.reload();
        await expect(pin.locator("#build-badge")).toHaveText("Editor 1.2.4");
        await expect(pin.locator('meta[name="fixture-minor"]')).toHaveCount(0);
        await expect(pin.getByRole("button", { name: "Reopen project" })).toBeVisible();
        await expect(title).toHaveValue(dirty);
      } finally {
        server.kill();
        await closed;
      }
    } finally {
      rmSync(archive, { recursive: true, force: true });
    }
  });
}

async function rehearseBeta(run: (links: { stable: string; beta: string; promote: (tag: string) => Promise<void> }) => Promise<void>): Promise<void> {
  const archive = mkdtempSync(join(tmpdir(), "editor-beta-"));
  const cli = "tools/browser/staging.mjs";
  const publish = (tag: string) => execFileSync(process.execPath, [cli, "publish", archive, tag]);
  try {
    publish("v1.2.3");
    publish("v1.3.0-beta.1");
    const server = serveStaging(archive, "serve-channels", archive, "v1.2.3", "v1.3.0-beta.1");
    const closed = once(server, "close");
    try {
      const lines = createInterface({ input: server.stdout })[Symbol.asyncIterator]();
      const read = async (): Promise<string> => {
        const line = await lines.next();
        if (line.done) throw new Error("Staging channels closed unexpectedly");
        return line.value;
      };
      const stable = new URL(await read()).origin;
      const beta = await read();
      expect(new URL(beta).origin).not.toBe(stable);
      expect(new URL(beta).pathname).toBe(`/builds/1.3.0-beta.1${editorUrl}`);
      await run({ stable, beta, promote: async (tag) => {
        publish(tag);
        server.stdin.write(`${tag}\n`);
        expect(await read()).toBe(`Selected ${tag}`);
      } });
    } finally {
      server.kill();
      await closed;
    }
  } finally {
    rmSync(archive, { recursive: true, force: true });
  }
}

const betaEventTimeout = 10_000;

async function importProjectZip(page: Page, zip: Download): Promise<void> {
  const [chooser] = await Promise.all([
    page.waitForEvent("filechooser", { timeout: betaEventTimeout }),
    page.getByRole("button", { name: "Import project ZIP…", exact: true }).click(),
  ]);
  await chooser.setFiles({
    name: zip.suggestedFilename(), mimeType: "application/zip", buffer: readFileSync(await zip.path()),
  });
}

test("named betas isolate copies, keep a dirty tab pinned and recover the saved ZIP after retirement", async ({ page, context, request }) => {
  test.setTimeout(120_000);
  await rehearseBeta(async ({ stable, beta, promote }) => {
    await page.addInitScript(() => { Reflect.deleteProperty(window, "showDirectoryPicker"); });
    await page.goto(stable);
    await page.getByRole("button", { name: "New project…" }).press("Enter");
    const wizard = page.getByRole("dialog", { name: "New project" });
    await wizard.getByLabel("Game name").fill("Stable Quest");
    for (const starter of ["Start-up program", "Empty start board", "Empty first character"]) await wizard.getByLabel(starter).check();
    await wizard.getByRole("button", { name: "Create project" }).click();
    await expect(page.getByLabel("Game title")).toHaveValue("Stable Quest");
    await expect(page.locator("#recent-project option")).toHaveText(["Stable Quest (browser storage)"]);
    const original = { folderName: "tkr-editor-browser-projects", path: `${(await page.locator("#recent-project").inputValue()).slice("browser:".length)}/Main/StableQuest.gam` };
    const bytes = await readStoredBytes(page, original);
    expect(bytes).not.toBeNull();
    await page.getByRole("button", { name: "Reawakened Editor Application menu", exact: true }).click();
    await page.getByRole("menuitem", { name: "File", exact: true }).click();
    const [zip] = await Promise.all([
      page.waitForEvent("download", { timeout: betaEventTimeout }),
      page.getByRole("menuitem", { name: "Download Project ZIP" }).click(),
    ]);
    const preview = await context.newPage();
    await preview.clock.install();
    await preview.bringToFront();
    const [initialRelease] = await Promise.all([
      preview.waitForResponse(new URL("/release.json", beta).href, { timeout: betaEventTimeout }),
      preview.goto(beta),
    ]);
    await initialRelease.finished();
    const badge = preview.locator("#build-badge");
    await expect(badge).toHaveText("Editor 1.3.0-beta.1");
    await expect(preview.getByText(/Try a copy first/)).toBeVisible();
    await expect(preview.getByRole("button", { name: "Check original folder…" })).toBeVisible();
    await importProjectZip(preview, zip);
    const title = preview.getByLabel("Game title");
    await expect(title).toHaveValue("Stable Quest");
    await expect(preview.locator("#recent-project option")).toHaveText(["Stable Quest (beta copy) (browser storage)"]);
    await title.fill("Beta changes");
    await title.press("Tab");
    await expectUnsaved(preview);
    await promote("v1.3.0-beta.2");
    // The release check skips hidden tabs; activate this one before running its timer.
    await preview.bringToFront();
    await preview.clock.fastForward(editorUpdateCheckIntervalMs);
    const invitation = preview.getByRole("button", { name: "Open beta 1.3.0-beta.2 in a new tab", exact: true });
    await expect(invitation).toBeVisible();
    const [newer] = await Promise.all([
      context.waitForEvent("page", { timeout: betaEventTimeout }),
      invitation.press("Enter"),
    ]);
    await expect(newer.locator("#build-badge")).toHaveText("Editor 1.3.0-beta.2");
    await expect(newer).toHaveURL(beta.replace("-beta.1", "-beta.2"));
    await newer.getByRole("button", { name: "New project…" }).press("Enter");
    await expect(newer.getByRole("dialog", { name: "New project" }).getByText("Browser storage", { exact: true })).toBeVisible();
    await newer.close();
    await preview.bringToFront();
    await expect(preview).toHaveURL(beta);
    await expect(title).toHaveValue("Beta changes");
    await expectUnsaved(preview);
    expect((await request.get(stable)).url()).toBe(`${stable}/builds/1.2.3${editorUrl}`);
    await preview.getByRole("button", { name: "Save", exact: true }).click();
    await expectSaved(preview);
    const [script] = await Promise.all([
      preview.waitForResponse((response) => response.url().endsWith("/apps/browser/player.js"), { timeout: betaEventTimeout }),
      preview.getByRole("button", { name: "Run", exact: true }).click(),
    ]);
    expect(script.url()).toBe(`${new URL(beta).origin}/builds/1.3.0-beta.1/apps/browser/player.js`);
    const screen = preview.frameLocator('iframe[title="Running game"]').locator("#screen");
    await expect.poll(() => screen.evaluate(() => Reflect.has(window, "__session")), { intervals: [100, 250, 500, 1000], timeout: 15_000 }).toBe(true);
    await preview.getByRole("group", { name: "Run", exact: true }).getByRole("button", { name: "Stop" }).click();
    expect(await readStoredBytes(page, original)).toEqual(bytes);
    expect(await preview.evaluate(async () => (await navigator.serviceWorker.getRegistrations()).map((r) => r.scope))).toEqual([]);
    await preview.getByRole("tab", { name: "Main/StableQuest.gam", exact: true }).click();
    await expect(title).toBeVisible();
    await title.fill("Pending at retirement");
    await title.press("Tab");
    await expectUnsaved(preview);
    await promote("v1.3.0");
    const retired = await context.newPage();
    expect((await retired.goto(beta))?.status()).toBe(410);
    await expect(retired.getByRole("link", { name: /stable/i })).toHaveAttribute("href", `${stable}/`);
    await expect(retired.getByText(/Extract it into a new folder/)).toBeVisible();
    const recoverSaved = retired.getByRole("button", { name: "Download Stable Quest (beta copy) as ZIP", exact: true });
    await expect(recoverSaved).toBeVisible();
    const [restored] = await Promise.all([
      retired.waitForEvent("download", { timeout: betaEventTimeout }),
      recoverSaved.click(),
    ]);
    await preview.bringToFront();
    await preview.clock.fastForward(editorUpdateCheckIntervalMs);
    await expect(badge).toHaveText("Editor 1.3.0-beta.1");
    await expect(preview).toHaveURL(beta);
    await expect(title).toHaveValue("Pending at retirement");
    await expectUnsaved(preview);
    await page.goto(stable);
    await expect(page.locator("#build-badge")).toHaveText("Editor 1.3.0");
    await expect(page.locator("#recent-project option")).toHaveText(["Stable Quest (browser storage)"]);
    await importProjectZip(page, restored);
    await expect(page.getByLabel("Game title")).toHaveValue("Beta changes");
    expect(await readStoredBytes(page, original)).toEqual(bytes);
  });
});

test("a beta original needs a compatible folder, per-open consent and a write grant", async ({ page, context }) => {
  await rehearseBeta(async ({ stable, beta }) => {
    const folderName = "My Original";
    const main = "Main/Original.gam";
    // The native chooser cannot run headless. Use a real directory in each origin, with identical starting bytes.
    await page.addInitScript((name) => {
      Object.defineProperty(window, "showDirectoryPicker", { value: async () =>
        (await navigator.storage.getDirectory()).getDirectoryHandle(name, { create: true }) });
    }, folderName);
    await page.goto(stable);
    await page.getByRole("button", { name: "New project…" }).press("Enter");
    const wizard = page.getByRole("dialog", { name: "New project" });
    await wizard.getByLabel("Game name").fill("Original");
    await wizard.getByRole("button", { name: "Choose folder…" }).click();
    await wizard.getByRole("button", { name: "Create project" }).click();
    await expect(page.getByLabel("Game title")).toHaveValue("Original");
    await expect(page.locator("#recent-project option")).toHaveText([folderName]);
    const bytes = await readStoredBytes(page, { folderName, path: main });
    if (!bytes) throw new Error("Stable did not create the original game");

    const preview = await context.newPage();
    await preview.addInitScript((name) => {
      Object.defineProperty(window, "showDirectoryPicker", { value: async ({ mode }: { mode: string }) => {
        if (mode !== "read") throw new Error("Original requested write access before verification");
        const root = await (await navigator.storage.getDirectory()).getDirectoryHandle(name);
        Object.defineProperty(root, "requestPermission", { value: async ({ mode }: { mode: string }) => {
          if (mode !== "readwrite" || !navigator.userActivation.isActive) throw new Error("Missing explicit write request");
          const attempts = Number(sessionStorage.getItem("grants")) + 1;
          sessionStorage.setItem("grants", String(attempts));
          return attempts === 1 ? "denied" : "granted";
        } });
        return root;
      } });
    }, folderName);
    await preview.goto(beta);
    await preview.evaluate(async ({ folderName, bytes }) => {
      const root = await (await navigator.storage.getDirectory()).getDirectoryHandle(folderName, { create: true });
      const folder = await root.getDirectoryHandle("Main", { create: true });
      const file = await folder.getFileHandle("Original.gam", { create: true });
      const writer = await file.createWritable();
      await writer.write(Uint8Array.from(bytes));
      await writer.close();
      await root.getFileHandle("other.unknown", { create: true });
    }, { folderName, bytes: [...bytes] });
    const check = preview.getByRole("button", { name: "Check original folder…" });
    const status = preview.locator("#host-status");
    const confirm = preview.getByRole("button", { name: "Edit Original Folder", exact: true });
    const read = () => readStoredBytes(preview, { folderName, path: main });
    await check.click();
    await expect(status).toContainText("other.unknown");
    await expect(confirm).toHaveCount(0);
    await preview.evaluate(async (name) => {
      const root = await (await navigator.storage.getDirectory()).getDirectoryHandle(name);
      await root.removeEntry("other.unknown");
    }, folderName);
    await check.click();
    await expect(preview.getByRole("dialog")).toContainText(folderName);
    await preview.getByRole("button", { name: "Cancel", exact: true }).click();
    await expect(status).toContainText("No original opened");
    expect(await preview.evaluate(() => sessionStorage.getItem("grants"))).toBeNull();
    await check.click();
    await confirm.click();
    await expect(status).toContainText("was not granted");
    expect(await read()).toEqual(bytes);
    await expect(preview.locator("#recent-project option")).toHaveCount(0);
    await check.click();
    await confirm.click();
    const title = preview.getByLabel("Game title");
    await expect(title).toHaveValue("Original");
    await title.fill("Verified edit");
    await title.press("Tab");
    await expectUnsaved(preview);
    await preview.getByRole("button", { name: "Save", exact: true }).click();
    await expectSaved(preview);
    const changed = await read();
    expect(changed).not.toBeNull();
    expect(changed).not.toEqual(bytes);
    await preview.reload();
    await check.click();
    await expect(confirm).toBeVisible();
    await expect(preview.locator("#recent-project option")).toHaveCount(0);
    await confirm.click();
    await expect(title).toHaveValue("Verified edit");
    expect(await readStoredBytes(page, { folderName, path: main })).toEqual(bytes);
  });
});

interface UpdateTestWindow extends Window {
  __tkrTestFolder?: FileSystemDirectoryHandle;
  __tkrNextFolder?: FileSystemDirectoryHandle;
  __tkrBlockNextWrite?: boolean;
  __tkrWriteStarted?: boolean;
  __tkrReleaseWrite?: (() => void) | null;
  __tkrUpdateProbe?: { readonly calls: number; readonly lastUpdate: Promise<void> };
  __tkrWaitingWorkerActivation?: Promise<void>;
}

async function openControlledEditor(page: Page, url = editorUrl): Promise<void> {
  await page.goto(url);
  await page.waitForFunction(async () => {
    const registration = await navigator.serviceWorker.ready;
    return registration.active?.state === "activated";
  });
  await page.reload();
  await page.waitForFunction(() => navigator.serviceWorker.controller !== null);
}

async function openSecondEditor(context: BrowserContext): Promise<Page> {
  const page = await context.newPage();
  await page.goto(editorUrl);
  await page.waitForFunction(() => navigator.serviceWorker.controller !== null);
  return page;
}

async function writeUpdatedWorker(page: Page, originalWorker: string): Promise<{ oldCache: string; newCache: string; newVersion: string }> {
  const versionMatch = /tkr-editor-shell-\$\{"([0-9a-f]{16})"\}/.exec(originalWorker);
  if (versionMatch === null) throw new Error("The editor worker version token was not present.");
  const oldCache = `tkr-editor-shell-${versionMatch[1]}`;
  const cacheExists = await page.evaluate(async (cacheName) =>
    (await caches.keys()).includes(cacheName), oldCache);
  if (!cacheExists) throw new Error("The active editor shell cache was not present.");
  const newVersion = (Date.now() + 1).toString(16).padStart(16, "0");
  const newCache = `tkr-editor-shell-${newVersion}`;
  const oldVersionToken = "${" + JSON.stringify(versionMatch[1]) + "}";
  const newVersionToken = "${" + JSON.stringify(newVersion) + "}";
  const updatedWorker = originalWorker.replace(oldVersionToken, newVersionToken);
  if (updatedWorker === originalWorker) throw new Error("The editor worker version token did not change.");
  writeFileSync(workerPath, updatedWorker);
  return { oldCache, newCache, newVersion };
}

async function waitForWaitingWorker(page: Page, cacheName: string): Promise<void> {
  await page.waitForFunction(() =>
    navigator.serviceWorker.getRegistration().then((registration) => registration?.waiting?.state === "installed"));
  await page.waitForFunction((name) => caches.keys().then((keys) => keys.includes(name)), cacheName);
  await expect(page.getByRole("button", { name: "Prepare editor update" })).toBeVisible();
}

async function stageUpdate(page: Page, originalWorker: string): Promise<{ oldCache: string; newCache: string; newVersion: string }> {
  const update = await writeUpdatedWorker(page, originalWorker);
  await page.evaluate(async () => {
    const registration = await navigator.serviceWorker.getRegistration();
    if (registration === undefined) throw new Error("The editor service-worker registration is missing.");
    await registration.update();
  });
  await waitForWaitingWorker(page, update.newCache);
  return update;
}

async function getWorkerCacheVersion(page: Page, kind: "active" | "waiting", clientUrl = editorUrl): Promise<string> {
  return page.evaluate(async ({ workerKind, clientUrl }) => {
    const registration = await navigator.serviceWorker.getRegistration(clientUrl);
    const worker = registration?.[workerKind];
    if (!worker) throw new Error(`The editor ${workerKind} worker is missing.`);
    const channel = new MessageChannel();
    let timeout: number | undefined;
    try {
      return await new Promise<string>((resolve, reject) => {
        timeout = window.setTimeout(() => reject(new Error("The worker cache-version reply timed out.")), 5_000);
        channel.port1.onmessage = (event: MessageEvent<{ readonly type?: string; readonly version?: string }>) => {
          const data = event.data;
          if (data.type !== "EDITOR_CACHE_VERSION" || data.version === undefined) {
            reject(new Error("The worker returned no cache version."));
          } else resolve(data.version);
        };
        worker.postMessage({ type: "GET_EDITOR_CACHE_VERSION" }, [channel.port2]);
      });
    } finally {
      window.clearTimeout(timeout);
      channel.port1.close();
    }
  }, { workerKind: kind, clientUrl });
}
async function watchWaitingWorkerActivation(page: Page): Promise<void> {
  await page.evaluate(async () => {
    const registration = await navigator.serviceWorker.getRegistration("/tools/browser/editor-web/index.html");
    const worker = registration?.waiting;
    if (registration === undefined || worker === null || worker === undefined) {
      throw new Error("The editor has no waiting worker to observe.");
    }

    (window as UpdateTestWindow).__tkrWaitingWorkerActivation = new Promise<void>((resolve, reject) => {
      const timeout = window.setTimeout(() => {
        worker.removeEventListener("statechange", onStateChange);
        reject(new Error("The waiting editor worker did not activate within 30 seconds."));
      }, 30_000);
      const onStateChange = () => {
        if (worker.state === "activated" && registration.active === worker && registration.waiting === null) {
          window.clearTimeout(timeout);
          worker.removeEventListener("statechange", onStateChange);
          resolve();
        } else if (worker.state === "redundant") {
          window.clearTimeout(timeout);
          worker.removeEventListener("statechange", onStateChange);
          reject(new Error("The waiting editor worker became redundant."));
        }
      };
      worker.addEventListener("statechange", onStateChange);
      onStateChange();
    });
  });
}

async function waitForWaitingWorkerActivation(page: Page, cacheName: string): Promise<void> {
  await page.evaluate(async () => {
    const win = window as UpdateTestWindow;
    const activation = win.__tkrWaitingWorkerActivation;
    if (activation === undefined) throw new Error("The waiting editor worker was not observed.");
    await activation;
    delete win.__tkrWaitingWorkerActivation;
  });
  expect(await getWorkerCacheVersion(page, "active")).toBe(cacheName);
}
async function askActiveWorker(page: Page, type: string): Promise<{ readonly type?: string }> {
  return page.evaluate((messageType) => new Promise<{ readonly type?: string }>((resolve, reject) => {
    void navigator.serviceWorker.getRegistration("/tools/browser/editor-web/index.html").then((registration) => {
      const worker = registration?.active;
      if (worker === null || worker === undefined) {
        reject(new Error("The active editor worker is missing."));
        return;
      }
      const channel = new MessageChannel();
      const timeout = window.setTimeout(() => reject(new Error("The active worker reply timed out.")), 5_000);
      channel.port1.onmessage = (event: MessageEvent<{ readonly type?: string }>) => {
        window.clearTimeout(timeout);
        channel.port1.close();
        resolve(event.data);
      };
      worker.postMessage({ type: messageType }, [channel.port2]);
    }).catch(reject);
  }), type);
}

function instrumentWorkerWithLifecycleGates(worker: string): string {
  const shellAnchor = "var shell = new Set(urls);";
  const cleanupAnchor = "    await deleteOlderShellCaches();";
  const messageAnchor = "    const respond = (response) => port?.postMessage(response);";
  let instrumented = worker.replace(shellAnchor, `${shellAnchor}
  let tkrTestHoldCacheCleanup = false;
  let tkrTestReleaseCacheCleanup = null;
  let tkrTestReleaseOldEvent = null;`);
  instrumented = instrumented.replace(cleanupAnchor, `    if (tkrTestHoldCacheCleanup) {
      for (const client of await self.clients.matchAll({ type: "window", includeUncontrolled: true })) {
        client.postMessage({ type: "TST_CACHE_CLEANUP_PAUSED" });
      }
      await new Promise((resolve) => { tkrTestReleaseCacheCleanup = resolve; });
      tkrTestHoldCacheCleanup = false;
      tkrTestReleaseCacheCleanup = null;
    }
${cleanupAnchor}`);
  instrumented = instrumented.replace(messageAnchor, `${messageAnchor}
    if (type === "TST_HOLD_OLD_EVENT") {
      event.waitUntil(new Promise((resolve) => { tkrTestReleaseOldEvent = resolve; }));
      respond({ type: "TST_OLD_EVENT_HELD" });
      return;
    }
    if (type === "TST_RELEASE_OLD_EVENT") {
      tkrTestReleaseOldEvent?.();
      tkrTestReleaseOldEvent = null;
      respond({ type: "TST_OLD_EVENT_RELEASED" });
      return;
    }
    if (type === "TST_HOLD_CACHE_CLEANUP") {
      tkrTestHoldCacheCleanup = true;
      respond({ type: "TST_CACHE_CLEANUP_HELD" });
      return;
    }
    if (type === "TST_RELEASE_CACHE_CLEANUP") {
      tkrTestReleaseCacheCleanup?.();
      respond({ type: "TST_CACHE_CLEANUP_RELEASED" });
      return;
    }

`);
  if (!instrumented.includes("TST_CACHE_CLEANUP_PAUSED")) {
    throw new Error("The built editor worker did not match the lifecycle-test injection anchors.");
  }
  if (!instrumented.includes("TST_HOLD_OLD_EVENT")) {
    throw new Error("The built editor worker did not match the old-event test injection anchors.");
  }
  return instrumented;
}

async function waitForServiceWorkerMessage(page: Page, type: string): Promise<void> {
  await page.evaluate((expectedType) => new Promise<void>((resolve, reject) => {
    const timeout = window.setTimeout(() => {
      navigator.serviceWorker.removeEventListener("message", receive);
      reject(new Error(`The service worker did not send ${expectedType}.`));
    }, 5_000);
    const receive = (event: MessageEvent<{ readonly type?: string }>): void => {
      if (event.data.type !== expectedType) return;
      window.clearTimeout(timeout);
      navigator.serviceWorker.removeEventListener("message", receive);
      resolve();
    };
    navigator.serviceWorker.addEventListener("message", receive);
  }), type);
}

async function installEditorProject(page: Page): Promise<void> {
  const folderName = `TkrUpdate-${randomUUID()}`;
  await page.addInitScript(async ({ name, files }: {
    readonly name: string;
    readonly files: readonly { readonly path: string; readonly bytes: readonly number[] }[];
  }) => {
    const root = await (await navigator.storage.getDirectory()).getDirectoryHandle(name, { create: true });
    for (const input of files) {
      const parts = input.path.split("/");
      let parent = root;
      for (const part of parts.slice(0, -1)) parent = await parent.getDirectoryHandle(part, { create: true });
      const file = await parent.getFileHandle(parts.at(-1)!, { create: true });
      if ((await file.getFile()).size > 0) continue;
      const writable = await file.createWritable();
      await writable.write(new Uint8Array(input.bytes));
      await writable.close();
    }
    Object.defineProperty(window, "showDirectoryPicker", {
      configurable: true,
      value: async () => {
        const testWindow = window as UpdateTestWindow;
        const next = testWindow.__tkrNextFolder;
        delete testWindow.__tkrNextFolder;
        return next ?? root;
      },
    });
    (window as UpdateTestWindow).__tkrTestFolder = root;
  }, {
    name: folderName,
    files: [
      { path: "Main/example.gam", bytes: mainFile },
      { path: programPath, bytes: programFile },
    ],
  });
}

async function openProgram(page: Page): Promise<void> {
  await page.goto(editorUrl);
  await page.waitForFunction(() => (window as UpdateTestWindow).__tkrTestFolder !== undefined);
  await page.getByRole("button", { name: "Open project folder" }).click();
  await expect(page.getByLabel("Game title")).toBeVisible();
  await page.getByRole("button", { name: "Files", exact: true }).click();
  await page.getByRole("treeitem", { name: "Prg, folder, closed", exact: true }).press("ArrowRight");
  await page.getByRole("treeitem", { name: /^intro\.prg, program editor/ }).dblclick();
  await expect(page.getByRole("tab", { name: programPath, exact: true })).toBeVisible();
  await expect(page.locator(".monaco-editor .view-lines")).toBeVisible();
}

async function focusProgramEnd(page: Page): Promise<void> {
  await page.locator(".monaco-editor .view-line").first().click();
  await page.keyboard.press(process.platform === "darwin" ? "Meta+ArrowDown" : "Control+End");
}

test("editor shell cache fingerprint changes when the worker or shell changes", () => {
  const shell = ["index.html"];
  const asset = Buffer.from("same shell asset");
  const readAsset = (path: string): Buffer => {
    if (path !== "index.html") throw new Error(`Unexpected editor shell asset: ${path}`);
    return asset;
  };
  const firstVersion = editorCacheVersion(shell, readAsset, Buffer.from("worker version one"));
  const changedWorkerVersion = editorCacheVersion(shell, readAsset, Buffer.from("worker version two"));
  const changedShellVersion = editorCacheVersion(
    shell,
    () => Buffer.from("changed shell asset"),
    Buffer.from("worker version one"),
  );
  expect(changedWorkerVersion).not.toBe(firstVersion);
  expect(changedShellVersion).not.toBe(firstVersion);
});

test("dirty project work blocks update preparation without reloading or losing the edit", async ({ page }) => {
  const originalWorker = readFileSync(workerPath, "utf8");
  let loadCount = 0;
  page.on("load", () => { loadCount += 1; });
  try {
    await openControlledEditor(page);
    const { oldCache } = await stageUpdate(page, originalWorker);

    const title = page.getByLabel("Game title");
    await page.locator("#open-session").setInputFiles("docs/spec/examples/game/Main/example.gam");
    await title.fill("Unsaved editor update guard");
    await title.press("Tab");
    const loadsBeforePrepare = loadCount;

    await page.getByRole("button", { name: "Prepare editor update" }).click();
    await expect(page.getByText("Save, finish, or discard pending editor changes before preparing this update.")).toBeVisible();
    await expect(title).toHaveValue("Unsaved editor update guard");
    expect(loadCount).toBe(loadsBeforePrepare);
    expect(await getWorkerCacheVersion(page, "active")).toBe(oldCache);
    expect(await page.evaluate(async () => (await navigator.serviceWorker.getRegistration())?.waiting !== null)).toBe(true);
  } finally {
    writeFileSync(workerPath, originalWorker);
  }
});

test("buffered program typing blocks update preparation before it becomes dirty", async ({ page }) => {
  const originalWorker = readFileSync(workerPath, "utf8");
  let loadCount = 0;
  page.on("load", () => { loadCount += 1; });
  try {
    await page.clock.install();
    await installEditorProject(page);
    await openControlledEditor(page);
    await openProgram(page);
    const { oldCache, newCache } = await stageUpdate(page, originalWorker);
    await page.getByRole("button", { name: "Prepare editor update" }).click();
    await expect(page.getByRole("button", { name: "Check this tab" })).toBeVisible();
    await focusProgramEnd(page);
    await page.keyboard.type("// buffered update draft");
    await expect(page.locator(".monaco-editor .view-lines")).toContainText("buffered update draft");
    const loadsBeforeReload = loadCount;

    // Preserve Monaco focus so its debounce-buffered draft reaches the update guard before the blur flush.
    await page.locator("#editor-update-button").evaluate((button: HTMLButtonElement) => button.click());
    await expect(page.getByText("Save, finish, or discard pending editor changes before preparing this update.")).toBeVisible();
    await expect(page.locator(".monaco-editor .view-lines")).toContainText("buffered update draft");
    expect(loadCount).toBe(loadsBeforeReload);
    expect(await getWorkerCacheVersion(page, "active")).toBe(oldCache);
    expect(await getWorkerCacheVersion(page, "waiting")).toBe(newCache);
  } finally {
    writeFileSync(workerPath, originalWorker);
  }
});

test("an asynchronous save blocks update preparation until the write settles", async ({ page }) => {
  const originalWorker = readFileSync(workerPath, "utf8");
  let loadCount = 0;
  page.on("load", () => { loadCount += 1; });
  try {
    await installEditorProject(page);
    await page.addInitScript(() => {
      const originalClose = FileSystemWritableFileStream.prototype.close;
      FileSystemWritableFileStream.prototype.close = function () {
        const testWindow = window as UpdateTestWindow;
        if (!testWindow.__tkrBlockNextWrite) return originalClose.call(this);
        testWindow.__tkrBlockNextWrite = false;
        testWindow.__tkrWriteStarted = true;
        return new Promise<void>((resolve, reject) => {
          testWindow.__tkrReleaseWrite = () => { void originalClose.call(this).then(resolve, reject); };
        });
      };
    });
    await openControlledEditor(page);
    await openProgram(page);
    const { oldCache, newCache } = await stageUpdate(page, originalWorker);
    await page.getByRole("button", { name: "Prepare editor update" }).click();
    await expect(page.getByRole("button", { name: "Check this tab" })).toBeVisible();
    await focusProgramEnd(page);
    await page.keyboard.type("// pending save");
    await expectUnsaved(page);
    await page.evaluate(() => { (window as UpdateTestWindow).__tkrBlockNextWrite = true; });
    await page.keyboard.press(process.platform === "darwin" ? "Meta+s" : "Control+s");
    await page.waitForFunction(() => (window as UpdateTestWindow).__tkrWriteStarted === true);
    await expect(page.locator(".tkr-program-state")).toHaveText("Saving…");
    const loadsBeforeReload = loadCount;

    await page.getByRole("button", { name: "Check this tab" }).click();
    await expect(page.getByText("Save, finish, or discard pending editor changes before preparing this update.")).toBeVisible();
    expect(loadCount).toBe(loadsBeforeReload);
    expect(await getWorkerCacheVersion(page, "active")).toBe(oldCache);
    expect(await getWorkerCacheVersion(page, "waiting")).toBe(newCache);

    await page.evaluate(() => (window as UpdateTestWindow).__tkrReleaseWrite?.());
    await expectSaved(page);
  } finally {
    await page.evaluate(() => (window as UpdateTestWindow).__tkrReleaseWrite?.()).catch(() => undefined);
    writeFileSync(workerPath, originalWorker);
  }
});

test("a clean source Save As blocks tab closing and project switching until its copy is written", async ({ page }) => {
  const originalWorker = readFileSync(workerPath, "utf8");
  let loadCount = 0;
  page.on("load", () => { loadCount += 1; });
  try {
    await installEditorProject(page);
    await page.addInitScript(() => {
      const originalClose = FileSystemWritableFileStream.prototype.close;
      FileSystemWritableFileStream.prototype.close = function () {
        const testWindow = window as UpdateTestWindow;
        if (!testWindow.__tkrBlockNextWrite) return originalClose.call(this);
        testWindow.__tkrBlockNextWrite = false;
        testWindow.__tkrWriteStarted = true;
        return new Promise<void>((resolve, reject) => {
          testWindow.__tkrReleaseWrite = () => { void originalClose.call(this).then(resolve, reject); };
        });
      };
    });
    await openControlledEditor(page);
    await openProgram(page);
    const { oldCache } = await stageUpdate(page, originalWorker);
    await page.getByRole("button", { name: "Prepare editor update" }).click();
    await expect(page.getByRole("button", { name: "Check this tab" })).toBeVisible();
    await page.evaluate(() => { (window as UpdateTestWindow).__tkrBlockNextWrite = true; });
    await page.getByRole("button", { name: "Application menu" }).click();
    await page.getByRole("menuitem", { name: /Save As/i }).click();
    const saveDialog = page.getByRole("dialog", { name: `Save ${programPath} as` });
    await saveDialog.getByLabel(`Save ${programPath} as`).fill("Prg/copy.prg");
    await saveDialog.getByRole("button", { name: "Save", exact: true }).click();
    await page.waitForFunction(() => (window as UpdateTestWindow).__tkrWriteStarted === true);
    const loadsBeforeClose = loadCount;

    await page.getByRole("button", { name: `Close ${programPath}` }).click();
    await expect(page.getByRole("tab", { name: programPath, exact: true })).toBeVisible();
    expect(await getWorkerCacheVersion(page, "active")).toBe(oldCache);
    expect(loadCount).toBe(loadsBeforeClose);

    await page.evaluate(async (bytes) => {
      const root = await (await navigator.storage.getDirectory()).getDirectoryHandle(`TkrNext-${crypto.randomUUID()}`, { create: true });
      const main = await root.getDirectoryHandle("Main", { create: true });
      const file = await main.getFileHandle("example.gam", { create: true });
      const writable = await file.createWritable();
      await writable.write(new Uint8Array(bytes));
      await writable.close();
      (window as UpdateTestWindow).__tkrNextFolder = root;
    }, mainFile);
    await page.keyboard.press("Control+Shift+P");
    const palette = page.getByRole("dialog", { name: "Command palette" });
    const commandSearch = palette.getByRole("combobox", { name: "Search commands and files" });
    await commandSearch.fill("Open project folder");
    await commandSearch.press("Enter");
    await expect.poll(() => page.evaluate(() =>
      (window as UpdateTestWindow).__tkrNextFolder === undefined), { timeout: 5_000 }).toBe(true);
    // Release the write only after the switch is refused: once the copy is written, the other project may open (#5343).
    await expect(page.getByText(`${programPath} is still open; Main/example.gam was not opened.`)).toBeVisible({ timeout: 20_000 });
    await expect(page.getByRole("tab", { name: programPath, exact: true })).toBeVisible();
    expect(loadCount).toBe(loadsBeforeClose);

    await page.evaluate(() => (window as UpdateTestWindow).__tkrReleaseWrite?.());
    await expect(page.getByRole("tab", { name: "Prg/copy.prg", exact: true })).toBeVisible();
    const copiedBytes = await evaluateStoredRead(page, async () => {
      const root = (window as UpdateTestWindow).__tkrTestFolder;
      if (root === undefined) throw new Error("The test project folder is missing.");
      const file = await (await root.getDirectoryHandle("Prg")).getFileHandle("copy.prg");
      return Array.from(new Uint8Array(await (await file.getFile()).arrayBuffer()));
    });
    expect(copiedBytes).toEqual(programFile);
  } finally {
    await page.evaluate(() => (window as UpdateTestWindow).__tkrReleaseWrite?.()).catch(() => undefined);
    writeFileSync(workerPath, originalWorker);
  }
});

test("an installing worker cannot have its cache deleted by an older worker's cleanup", async ({ page }) => {
  const originalWorker = readFileSync(workerPath, "utf8");
  const instrumentedWorker = instrumentWorkerWithLifecycleGates(originalWorker);
  try {
    writeFileSync(workerPath, instrumentedWorker);
    await openControlledEditor(page);
    expect((await askActiveWorker(page, "TST_HOLD_CACHE_CLEANUP")).type).toBe("TST_CACHE_CLEANUP_HELD");

    const cleanupPaused = waitForServiceWorkerMessage(page, "TST_CACHE_CLEANUP_PAUSED");
    const cleanup = askActiveWorker(page, "CLEANUP_EDITOR_CACHES");
    await cleanupPaused;

    const update = await writeUpdatedWorker(page, instrumentedWorker);
    const installing = page.evaluate(async () => {
      const registration = await navigator.serviceWorker.getRegistration();
      if (registration === undefined) throw new Error("The editor service-worker registration is missing.");
      await registration.update();
    });
    await page.waitForFunction(() => navigator.serviceWorker.getRegistration()
      .then((registration) => registration?.installing !== null));
    expect(await page.evaluate((name) => caches.keys().then((keys) => keys.includes(name)), update.newCache)).toBe(false);

    expect((await askActiveWorker(page, "TST_RELEASE_CACHE_CLEANUP")).type).toBe("TST_CACHE_CLEANUP_RELEASED");
    expect((await cleanup).type).toBe("EDITOR_CACHE_CLEANUP_COMPLETE");
    await installing;
    await waitForWaitingWorker(page, update.newCache);
    expect(await page.evaluate((name) => caches.keys().then((keys) => keys.includes(name)), update.newCache)).toBe(true);
  } finally {
    await askActiveWorker(page, "TST_RELEASE_CACHE_CLEANUP").catch(() => undefined);
    writeFileSync(workerPath, originalWorker);
  }
});

test("an immediately reopened old shell explains how to retry while the previous worker finishes its event", async ({ page, context }) => {
  const originalWorker = readFileSync(workerPath, "utf8");
  const instrumentedWorker = instrumentWorkerWithLifecycleGates(originalWorker);
  let observer: Page | null = null;
  let reopened: Page | null = null;
  try {
    writeFileSync(workerPath, instrumentedWorker);
    await openControlledEditor(page);
    const { oldCache, newCache } = await stageUpdate(page, instrumentedWorker);
    expect((await askActiveWorker(page, "TST_HOLD_OLD_EVENT")).type).toBe("TST_OLD_EVENT_HELD");
    await page.close();

    observer = await context.newPage();
    await observer.goto("/");
    expect(await getWorkerCacheVersion(observer, "active")).toBe(oldCache);
    expect(await getWorkerCacheVersion(observer, "waiting")).toBe(newCache);

    reopened = await openSecondEditor(context);
    expect(await getWorkerCacheVersion(reopened, "active")).toBe(oldCache);
    expect(await getWorkerCacheVersion(reopened, "waiting")).toBe(newCache);
    await expect(reopened.getByText(/this tab still runs the old shell.*close all editor tabs.*reopen.*notice returns.*close the editor again and retry/i)).toBeVisible();
    await reopened.getByRole("button", { name: "Prepare editor update" }).click();
    await expect(reopened.getByText(/if the old-shell update notice returns, close all editor tabs and reopen again after activation finishes/i)).toBeVisible();

    await reopened.close();
    reopened = null;
    expect((await askActiveWorker(observer, "TST_RELEASE_OLD_EVENT")).type).toBe("TST_OLD_EVENT_RELEASED");
  } finally {
    await reopened?.close();
    await askActiveWorker(observer ?? page, "TST_RELEASE_OLD_EVENT").catch(() => undefined);
    await observer?.close();
    writeFileSync(workerPath, originalWorker);
  }
});

test("a waiting update activates naturally only after every old and newly opened editor tab closes", async ({ page, context }) => {
  const originalWorker = readFileSync(workerPath, "utf8");
  let otherPage: Page | null = null;
  let latePage: Page | null = null;
  let observer: Page | null = null;
  try {
    await openControlledEditor(page);
    const { oldCache, newCache } = await stageUpdate(page, originalWorker);
    otherPage = await openSecondEditor(context);
    expect(await getWorkerCacheVersion(otherPage, "active")).toBe(oldCache);
    expect(await getWorkerCacheVersion(otherPage, "waiting")).toBe(newCache);

    await page.getByRole("button", { name: "Prepare editor update" }).click();
    await expect(page.getByRole("button", { name: "Check this tab" })).toBeVisible();
    await expect(page.getByText(/close all editor windows/)).toBeVisible();
    expect(await getWorkerCacheVersion(page, "active")).toBe(oldCache);

    await page.close();
    expect(await getWorkerCacheVersion(otherPage, "active")).toBe(oldCache);

    latePage = await openSecondEditor(context);
    expect(await getWorkerCacheVersion(latePage, "active")).toBe(oldCache);
    expect(await getWorkerCacheVersion(latePage, "waiting")).toBe(newCache);

    await otherPage.close();
    otherPage = null;
    expect(await getWorkerCacheVersion(latePage, "active")).toBe(oldCache);
    observer = await context.newPage();
    await observer.goto("/");
    expect(await observer.evaluate(() => navigator.serviceWorker.controller === null)).toBe(true);
    await watchWaitingWorkerActivation(observer);

    await latePage.close();
    latePage = null;
    await waitForWaitingWorkerActivation(observer, newCache);

    const reopened = await context.newPage();
    await reopened.goto(editorUrl);
    await reopened.waitForFunction(() => navigator.serviceWorker.controller !== null);
    expect(await getWorkerCacheVersion(reopened, "active")).toBe(newCache);
  } finally {
    await otherPage?.close();
    await latePage?.close();
    await observer?.close();
    writeFileSync(workerPath, originalWorker);
  }
});

test("a waiting update can be activated and reopened from its shell cache offline", async ({ page, context }) => {
  const originalWorker = readFileSync(workerPath, "utf8");
  let observer: Page | null = null;
  try {
    await openControlledEditor(page);
    const { oldCache, newCache, newVersion } = await stageUpdate(page, originalWorker);

    const cleanup = await askActiveWorker(page, "CLEANUP_EDITOR_CACHES");
    expect(cleanup.type).toBe("EDITOR_CACHE_CLEANUP_SKIPPED");
    expect(await page.evaluate((name) => caches.keys().then((keys) => keys.includes(name)), newCache)).toBe(true);
    await page.evaluate(async ({ cacheName, version }) => {
      const cache = await caches.open(cacheName);
      const request = new Request(new URL("index.html", location.href).href);
      const response = await cache.match(request);
      if (response === undefined) throw new Error("The waiting worker did not cache index.html.");
      const html = (await response.text()).replace("<title>", `<title data-cache-version="${version}">`);
      await cache.put(request, new Response(html, { headers: response.headers }));
    }, { cacheName: newCache, version: newVersion });
    expect(await page.evaluate((name) => caches.keys().then((keys) => keys.includes(name)), oldCache)).toBe(true);

    await page.getByRole("button", { name: "Prepare editor update" }).click();
    await expect(page.getByRole("button", { name: "Check this tab" })).toBeVisible();
    expect(await getWorkerCacheVersion(page, "active")).toBe(oldCache);
    expect(await getWorkerCacheVersion(page, "waiting")).toBe(newCache);
    observer = await context.newPage();
    await observer.goto("/");
    await watchWaitingWorkerActivation(observer);
    await context.setOffline(true);
    await page.close();

    await waitForWaitingWorkerActivation(observer, newCache);
    const reopened = await context.newPage();
    await reopened.goto(editorUrl);
    await reopened.waitForFunction(() => navigator.serviceWorker.controller !== null);
    await expect(reopened.locator("title")).toHaveAttribute("data-cache-version", newVersion);
    expect(await getWorkerCacheVersion(reopened, "active")).toBe(newCache);
  } finally {
    await observer?.close();
    writeFileSync(workerPath, originalWorker);
  }
});

test("a continuously open editor discovers a deployment on its periodic check", async ({ page }) => {
  const originalWorker = readFileSync(workerPath, "utf8");
  try {
    await page.clock.install();
    await page.addInitScript(() => {
      const originalUpdate = ServiceWorkerRegistration.prototype.update;
      let calls = 0;
      let lastUpdate: Promise<void> = Promise.resolve();

      Object.defineProperty(window, "__tkrUpdateProbe", {
        configurable: true,
        get: () => ({ calls, lastUpdate }),
      });
      ServiceWorkerRegistration.prototype.update = function () {
        calls += 1;
        const update = originalUpdate.call(this);
        lastUpdate = update.then(() => undefined);
        return update;
      };
    });
    await openControlledEditor(page);
    await page.evaluate(async () => {
      const probe = (window as UpdateTestWindow).__tkrUpdateProbe;
      await probe?.lastUpdate;
    });
    const callsBefore = await page.evaluate(() => (window as UpdateTestWindow).__tkrUpdateProbe?.calls ?? 0);
    const { newCache } = await writeUpdatedWorker(page, originalWorker);
    await page.clock.fastForward(editorUpdateCheckIntervalMs);
    await expect.poll(() => page.evaluate(() => (window as UpdateTestWindow).__tkrUpdateProbe?.calls ?? 0)).toBeGreaterThan(callsBefore);
    await page.evaluate(async () => {
      await (window as UpdateTestWindow).__tkrUpdateProbe?.lastUpdate;
    });
    await waitForWaitingWorker(page, newCache);
  } finally {
    writeFileSync(workerPath, originalWorker);
  }
});

test("a BFCache pagehide preserves the waiting update command", async ({ page }) => {
  const originalWorker = readFileSync(workerPath, "utf8");
  try {
    await openControlledEditor(page);
    await stageUpdate(page, originalWorker);
    await expect(page.locator("#editor-update-message")).toContainText("An editor update is waiting");

    await page.evaluate(() => window.dispatchEvent(new PageTransitionEvent("pagehide", { persisted: true })));
    await page.evaluate(() => window.dispatchEvent(new PageTransitionEvent("pageshow", { persisted: true })));
    await page.getByRole("button", { name: "Prepare editor update" }).click();
    await expect(page.getByRole("button", { name: "Check this tab" })).toBeVisible();
    await expect(page.locator("#editor-update-message")).toContainText("This tab has no pending work");
  } finally {
    writeFileSync(workerPath, originalWorker);
  }
});

test("a BFCache restore resumes discovering editor deployments", async ({ page }) => {
  const originalWorker = readFileSync(workerPath, "utf8");
  try {
    await page.addInitScript(() => {
      const originalUpdate = ServiceWorkerRegistration.prototype.update;
      let calls = 0;
      let lastUpdate: Promise<void> = Promise.resolve();

      Object.defineProperty(window, "__tkrUpdateProbe", {
        configurable: true,
        get: () => ({ calls, lastUpdate }),
      });
      ServiceWorkerRegistration.prototype.update = function () {
        calls += 1;
        const update = originalUpdate.call(this);
        lastUpdate = update.then(() => undefined);
        return update;
      };
    });
    await openControlledEditor(page);
    await page.evaluate(async () => {
      await (window as UpdateTestWindow).__tkrUpdateProbe?.lastUpdate;
    });
    const callsBefore = await page.evaluate(() => (window as UpdateTestWindow).__tkrUpdateProbe?.calls ?? 0);

    await page.evaluate(() => window.dispatchEvent(new PageTransitionEvent("pagehide", { persisted: true })));
    const { newCache } = await writeUpdatedWorker(page, originalWorker);
    await page.evaluate(() => window.dispatchEvent(new PageTransitionEvent("pageshow", { persisted: true })));
    await expect.poll(() => page.evaluate(() => (window as UpdateTestWindow).__tkrUpdateProbe?.calls ?? 0)).toBeGreaterThan(callsBefore);
    await page.evaluate(async () => {
      await (window as UpdateTestWindow).__tkrUpdateProbe?.lastUpdate;
    });
    await waitForWaitingWorker(page, newCache);
  } finally {
    writeFileSync(workerPath, originalWorker);
  }
});

test("an unrelated same-origin window does not delay natural editor update activation", async ({ page, context }) => {
  const originalWorker = readFileSync(workerPath, "utf8");
  let unrelatedPage: Page | null = null;
  try {
    await openControlledEditor(page);
    const { newCache } = await stageUpdate(page, originalWorker);
    unrelatedPage = await context.newPage();
    await unrelatedPage.goto("/");
    await page.getByRole("button", { name: "Prepare editor update" }).click();
    await expect(page.getByRole("button", { name: "Check this tab" })).toBeVisible();
    await watchWaitingWorkerActivation(unrelatedPage);

    await page.close();
    await waitForWaitingWorkerActivation(unrelatedPage, newCache);
    expect(await unrelatedPage.evaluate(() => location.origin)).toMatch(/^http/);
  } finally {
    await unrelatedPage?.close();
    writeFileSync(workerPath, originalWorker);
  }
});

