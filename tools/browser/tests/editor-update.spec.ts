import { execFileSync, spawn } from "node:child_process";
import { hash, randomUUID } from "node:crypto";
import { once } from "node:events";
import { createInterface } from "node:readline";
import { mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { expect, test, type BrowserContext, type Page } from "@playwright/test";
import { editorCacheVersion } from "../editor-cache-version.mjs";
import { editorUpdateCheckIntervalMs } from "../editor-web/update-lifecycle.ts";
import { evaluateStoredRead } from "./support/stored-file.ts";

const editorUrl = "/tools/browser/editor-web/index.html";
const workerPath = resolve("tools/browser/editor-web/service-worker.js");
const programPath = "Prg/intro.prg";
const programSource = "// Update safety test\nfunction greet(name) {\n    mwin(name)\n}\n";
const mainFile = Array.from(readFileSync("docs/spec/examples/game/Main/example.gam"));
const programFile = Array.from(Buffer.from(programSource, "utf8"));

// Publish the separate staging snapshot, not the workers replaced by the live update tests.
test("a tagged minor serves the saved project in its own player and restores by digest", async ({ page, request }) => {
  const temp = mkdtempSync(join(tmpdir(), "editor-stage-"));
  const archive = join(temp, "private");
  const out = join(temp, "restored");
  try {
    const cli = "tools/browser/staging.mjs";
    const digest = execFileSync(process.execPath, [cli, "publish", archive, "v1.2.3"], { encoding: "utf8" }).trim();
    const server = spawn(process.execPath, [cli, "serve", archive, "v1.2.3"], { stdio: ["ignore", "pipe", "inherit"] });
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
      for (const name of ["LICENSE", "THIRD_PARTY_NOTICES"]) {
        const notice = await request.get(`${origin}/${name}`);
        expect(notice.headers()["content-type"]).toBe("text/plain; charset=utf-8");
        expect((await notice.body()).equals(readFileSync(name))).toBe(true);
      }
      const worker = await request.get(`${origin}/apps/service-worker.js`);
      expect(worker.status()).toBe(200);
      expect(worker.headers()["service-worker-allowed"]).toBe("/packages/runner-web/app/");
      expect((await worker.body()).equals(readFileSync("dist/web-release/apps/service-worker.js"))).toBe(true);

      await page.setViewportSize({ width: 1440, height: 900 });
      await page.addInitScript(() => { Reflect.deleteProperty(window, "showDirectoryPicker"); });
      const response = await page.goto(origin + minor);
      expect(response?.headers()["x-frame-options"]).toBe("DENY");
      await expect(page).toHaveURL(origin + editorUrl);
      await page.getByRole("button", { name: "New project…" }).press("Enter");
      const wizard = page.getByRole("dialog", { name: "New project" });
      await wizard.getByLabel("Game name").fill("Staging Quest");
      for (const starter of ["Start-up program", "Empty start board", "Empty first character"]) await wizard.getByLabel(starter).check();
      await wizard.getByRole("button", { name: "Create project" }).click();
      const title = page.getByLabel("Game title");
      await title.fill("Saved on staging");
      await title.press("Tab");
      await page.getByRole("button", { name: "Save", exact: true }).click();
      await expect(page.getByRole("status").filter({ hasText: "All changes saved" })).toBeVisible();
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

interface UpdateTestWindow extends Window {
  __tkrTestFolder?: FileSystemDirectoryHandle;
  __tkrNextFolder?: FileSystemDirectoryHandle;
  __tkrBlockNextWrite?: boolean;
  __tkrWriteStarted?: boolean;
  __tkrReleaseWrite?: (() => void) | null;
  __tkrUpdateProbe?: { readonly calls: number; readonly lastUpdate: Promise<void> };
  __tkrWaitingWorkerActivation?: Promise<void>;
}

async function openControlledEditor(page: Page): Promise<void> {
  await page.goto(editorUrl);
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

async function getWorkerCacheVersion(page: Page, kind: "active" | "waiting"): Promise<string> {
  return page.evaluate((workerKind) => new Promise<string>((resolve, reject) => {
    void navigator.serviceWorker.getRegistration("/tools/browser/editor-web/index.html").then((registration) => {
      const worker = registration?.[workerKind];
      if (worker === null || worker === undefined) {
        reject(new Error(`The editor ${workerKind} worker is missing.`));
        return;
      }
      const channel = new MessageChannel();
      const timeout = window.setTimeout(() => reject(new Error("The worker cache-version reply timed out.")), 5_000);
      channel.port1.onmessage = (event: MessageEvent<{ readonly type?: string; readonly version?: string }>) => {
        window.clearTimeout(timeout);
        channel.port1.close();
        const data = event.data;
        if (data.type !== "EDITOR_CACHE_VERSION" || data.version === undefined) {
          reject(new Error("The worker returned no cache version."));
          return;
        }
        resolve(data.version);
      };
      worker.postMessage({ type: "GET_EDITOR_CACHE_VERSION" }, [channel.port2]);
    }).catch(reject);
  }), kind);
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
    await expect(page.locator(".tkr-program-state")).toHaveText("Unsaved changes");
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
    await expect(page.locator(".tkr-program-state")).toHaveText("Unsaved changes");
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
    await expect(page.locator(".tkr-program-state")).toHaveText("All changes saved");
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

