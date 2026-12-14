import { randomUUID } from "node:crypto";
import { readFileSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import { expect, test, type BrowserContext, type Page } from "@playwright/test";
import { editorCacheVersion } from "../editor-cache-version.mjs";
import { editorUpdateCheckIntervalMs } from "../editor-web/update-lifecycle.ts";

const editorUrl = "/tools/browser/editor-web/index.html";
const workerPath = resolve("tools/browser/editor-web/service-worker.js");
const programPath = "Prg/intro.prg";
const programSource = "// Update safety test\nfunction greet(name) {\n    mwin(name)\n}\n";
const mainFile = Array.from(readFileSync("docs/spec/examples/game/Main/example.gam"));
const programFile = Array.from(Buffer.from(programSource, "utf8"));

interface UpdateTestWindow extends Window {
  __tkrTestFolder?: FileSystemDirectoryHandle;
  __tkrBlockNextWrite?: boolean;
  __tkrWriteStarted?: boolean;
  __tkrReleaseWrite?: (() => void) | null;
  __tkrUpdateProbe?: { readonly calls: number; readonly lastUpdate: Promise<void> };
}

async function openControlledEditor(page: Page): Promise<void> {
  await page.goto(editorUrl);
  await page.waitForFunction(async () => {
    const registration = await navigator.serviceWorker.getRegistration();
    return registration !== undefined
      && (registration.installing !== null || registration.waiting !== null || registration.active !== null);
  });
  await page.evaluate(async () => {
    const registration = await navigator.serviceWorker.getRegistration();
    if (registration === undefined) throw new Error("The editor service-worker registration is missing.");
    if (registration.active?.state === "activated") return;
    const worker = registration.installing ?? registration.waiting ?? registration.active;
    if (worker === null) throw new Error("The editor registration has no worker to activate.");
    await new Promise<void>((resolve, reject) => {
      const finish = () => {
        if (worker.state === "activated") {
          worker.removeEventListener("statechange", finish);
          resolve();
        } else if (worker.state === "redundant") {
          worker.removeEventListener("statechange", finish);
          reject(new Error("The editor worker became redundant."));
        }
      };
      worker.addEventListener("statechange", finish);
      finish();
    });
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
    void navigator.serviceWorker.getRegistration().then((registration) => {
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
async function askActiveWorker(page: Page, type: string): Promise<{ readonly type?: string }> {
  return page.evaluate((messageType) => new Promise<{ readonly type?: string }>((resolve, reject) => {
    void navigator.serviceWorker.getRegistration().then((registration) => {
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
  const fetchAnchor = "      return saved ?? fetch(event.request);";
  const messageAnchor = "    const respond = (response) => port?.postMessage(response);";
  let instrumented = worker.replace(shellAnchor, `${shellAnchor}
  let tkrTestHoldCacheCleanup = false;
  let tkrTestReleaseCacheCleanup = null;
  let tkrTestHoldCacheMiss = false;
  let tkrTestReleaseCacheMiss = null;`);
  instrumented = instrumented.replace(cleanupAnchor, `    if (tkrTestHoldCacheCleanup) {
      for (const client of await self.clients.matchAll({ type: "window", includeUncontrolled: true })) {
        client.postMessage({ type: "TST_CACHE_CLEANUP_PAUSED" });
      }
      await new Promise((resolve) => { tkrTestReleaseCacheCleanup = resolve; });
      tkrTestHoldCacheCleanup = false;
      tkrTestReleaseCacheCleanup = null;
    }
${cleanupAnchor}`);
  instrumented = instrumented.replace(fetchAnchor, `      if (saved !== undefined) return saved;
      if (tkrTestHoldCacheMiss) {
        const client = await self.clients.get(event.clientId);
        client?.postMessage({ type: "TST_CACHE_MISS_FETCH_PAUSED" });
        await new Promise((resolve) => { tkrTestReleaseCacheMiss = resolve; });
        tkrTestHoldCacheMiss = false;
        tkrTestReleaseCacheMiss = null;
      }
      return fetch(event.request);`);
  instrumented = instrumented.replace(messageAnchor, `${messageAnchor}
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
    if (type === "TST_HOLD_CACHE_MISS") {
      tkrTestHoldCacheMiss = true;
      respond({ type: "TST_CACHE_MISS_HELD" });
      return;
    }
    if (type === "TST_RELEASE_CACHE_MISS") {
      tkrTestReleaseCacheMiss?.();
      respond({ type: "TST_CACHE_MISS_RELEASED" });
      return;
    }`);
  if (!instrumented.includes("TST_CACHE_MISS_FETCH_PAUSED")
    || !instrumented.includes("TST_CACHE_CLEANUP_PAUSED")) {
    throw new Error("The built editor worker did not match the lifecycle-test injection anchors.");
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
    Object.defineProperty(window, "showDirectoryPicker", { configurable: true, value: async () => root });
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

test("buffered program typing blocks reload before it becomes dirty", async ({ page }) => {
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
    await expect(page.getByRole("button", { name: "Reload editor" })).toBeVisible();
    await focusProgramEnd(page);
    await page.keyboard.type("// buffered update draft");
    await expect(page.locator(".tkr-program-state")).toHaveText("Unsaved changes");
    const loadsBeforeReload = loadCount;

    // Preserve Monaco focus so its debounce-buffered draft reaches the reload guard before the blur flush.
    await page.locator("#editor-update-button").evaluate((button: HTMLButtonElement) => button.click());
    await expect(page.getByText("Save, finish, or discard pending editor changes before updating.")).toBeVisible();
    await expect(page.locator(".monaco-editor .view-lines")).toContainText("buffered update draft");
    expect(loadCount).toBe(loadsBeforeReload);
    expect(await getWorkerCacheVersion(page, "active")).toBe(oldCache);
    expect(await getWorkerCacheVersion(page, "waiting")).toBe(newCache);
  } finally {
    writeFileSync(workerPath, originalWorker);
  }
});

test("an asynchronous save blocks reload until the write settles", async ({ page }) => {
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
    await expect(page.getByRole("button", { name: "Reload editor" })).toBeVisible();
    await focusProgramEnd(page);
    await page.keyboard.type("// pending save");
    await expect(page.locator(".tkr-program-state")).toHaveText("Unsaved changes");
    await page.evaluate(() => { (window as UpdateTestWindow).__tkrBlockNextWrite = true; });
    await page.keyboard.press(process.platform === "darwin" ? "Meta+s" : "Control+s");
    await page.waitForFunction(() => (window as UpdateTestWindow).__tkrWriteStarted === true);
    await expect(page.locator(".tkr-program-state")).toHaveText("Saving…");
    const loadsBeforeReload = loadCount;

    await page.getByRole("button", { name: "Reload editor" }).click();
    await expect(page.getByText("Save, finish, or discard pending editor changes before updating.")).toBeVisible();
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

test("a clean source Save As blocks an editor update until its copy is written", async ({ page }) => {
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
    await expect(page.getByRole("button", { name: "Reload editor" })).toBeVisible();
    await page.evaluate(() => { (window as UpdateTestWindow).__tkrBlockNextWrite = true; });
    await page.getByRole("button", { name: "Application menu" }).click();
    await page.getByRole("menuitem", { name: /Save Active Document As/i }).click();
    const saveDialog = page.getByRole("dialog", { name: `Save ${programPath} as` });
    await saveDialog.getByLabel(`Save ${programPath} as`).fill("Prg/copy.prg");
    await saveDialog.getByRole("button", { name: "Save", exact: true }).click();
    await page.waitForFunction(() => (window as UpdateTestWindow).__tkrWriteStarted === true);
    const loadsBeforeReload = loadCount;

    await page.getByRole("button", { name: "Reload editor" }).click();
    await expect(page.getByText("Save, finish, or discard pending editor changes before updating.")).toBeVisible();
    expect(loadCount).toBe(loadsBeforeReload);
    expect(await getWorkerCacheVersion(page, "active")).toBe(oldCache);

    await page.evaluate(() => (window as UpdateTestWindow).__tkrReleaseWrite?.());
    await expect(page.getByRole("tab", { name: "Prg/copy.prg", exact: true })).toBeVisible();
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

test("an ambiguous activation timeout keeps the editor locked until the old worker finishes its fetch", async ({ page }) => {
  const originalWorker = readFileSync(workerPath, "utf8");
  const instrumentedWorker = instrumentWorkerWithLifecycleGates(originalWorker);
  let loadCount = 0;
  page.on("load", () => { loadCount += 1; });
  let pendingFetch: Promise<number> | null = null;
  let fetchReleased = false;
  try {
    writeFileSync(workerPath, instrumentedWorker);
    await page.clock.install();
    await openControlledEditor(page);
    const oldVersion = await getWorkerCacheVersion(page, "active");
    await page.evaluate(async (cacheName) => {
      const cache = await caches.open(cacheName);
      await cache.delete(location.href);
    }, oldVersion);
    expect((await askActiveWorker(page, "TST_HOLD_CACHE_MISS")).type).toBe("TST_CACHE_MISS_HELD");
    const fetchStarted = waitForServiceWorkerMessage(page, "TST_CACHE_MISS_FETCH_PAUSED");
    pendingFetch = page.evaluate(async () => (await fetch(location.href, { cache: "reload" })).status);
    await fetchStarted;

    const { newCache } = await stageUpdate(page, originalWorker);
    await page.getByRole("button", { name: "Prepare editor update" }).click();
    await expect(page.getByRole("button", { name: "Reload editor" })).toBeVisible();
    const loadsBeforeReload = loadCount;
    await page.getByRole("button", { name: "Reload editor" }).click();
    await page.clock.fastForward(10_001);

    expect(await page.locator("html").getAttribute("aria-busy")).toBe("true");
    expect(await page.evaluate(() => document.documentElement.inert)).toBe(true);
    expect(loadCount).toBe(loadsBeforeReload);
    await expect(page.getByText("Update activation is still finishing. This tab will reload as soon as it is ready.")).toBeVisible();

    expect((await askActiveWorker(page, "TST_RELEASE_CACHE_MISS")).type).toBe("TST_CACHE_MISS_RELEASED");
    fetchReleased = true;
    await expect.poll(() => loadCount).toBe(loadsBeforeReload + 1);
    await expect.poll(() => getWorkerCacheVersion(page, "active")).toBe(newCache);
  } finally {
    if (!fetchReleased) await askActiveWorker(page, "TST_RELEASE_CACHE_MISS").catch(() => undefined);
    if (pendingFetch !== null) await pendingFetch.catch(() => undefined);
    writeFileSync(workerPath, originalWorker);
  }
});

test("a waiting update cache survives old-worker cleanup and reloads its shell offline", async ({ page, context }) => {
  const originalWorker = readFileSync(workerPath, "utf8");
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
    await context.setOffline(true);

    await page.getByRole("button", { name: "Prepare editor update" }).click();
    await expect(page.getByRole("button", { name: "Reload editor" })).toBeVisible();
    expect(await getWorkerCacheVersion(page, "active")).toBe(oldCache);
    expect(await getWorkerCacheVersion(page, "waiting")).toBe(newCache);
    await page.getByRole("button", { name: "Reload editor" }).click();
    await expect(page.locator("title")).toHaveAttribute("data-cache-version", newVersion);
    await expect.poll(() => getWorkerCacheVersion(page, "active")).toBe(newCache);
  } finally {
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

test("unrelated same-origin windows do not block update activation or cache cleanup", async ({ page, context }) => {
  const originalWorker = readFileSync(workerPath, "utf8");
  let unrelatedPage: Page | null = null;
  let loadCount = 0;
  page.on("load", () => { loadCount += 1; });
  try {
    await openControlledEditor(page);
    unrelatedPage = await context.newPage();
    await unrelatedPage.goto("/");
    const { oldCache } = await stageUpdate(page, originalWorker);
    const loadsBeforeReload = loadCount;

    await page.getByRole("button", { name: "Prepare editor update" }).click();
    await expect(page.getByRole("button", { name: "Reload editor" })).toBeVisible();
    await page.getByRole("button", { name: "Reload editor" }).click();
    await expect.poll(() => loadCount).toBe(loadsBeforeReload + 1);
    await expect.poll(() => page.evaluate((name) => caches.keys().then((keys) => !keys.includes(name)), oldCache)).toBe(true);
    expect(await unrelatedPage.evaluate(() => location.origin)).toBe(await page.evaluate(() => location.origin));
  } finally {
    await unrelatedPage?.close();
    writeFileSync(workerPath, originalWorker);
  }
});

test("editor update rechecks other editor tabs before activation, then reloads only on request", async ({ page, context }) => {
  const originalWorker = readFileSync(workerPath, "utf8");
  let loadCount = 0;
  page.on("load", () => { loadCount += 1; });
  let otherPage: Page | null = null;
  try {
    await openControlledEditor(page);
    otherPage = await openSecondEditor(context);
    const { oldCache, newCache } = await stageUpdate(page, originalWorker);
    const loadsBeforePrepare = loadCount;

    await page.getByRole("button", { name: "Prepare editor update" }).click();
    await expect(page.getByText("Close other editor windows before preparing this update.")).toBeVisible();
    expect(loadCount).toBe(loadsBeforePrepare);
    expect(await getWorkerCacheVersion(page, "active")).toBe(oldCache);

    await otherPage.close();
    otherPage = null;
    await page.getByRole("button", { name: "Prepare editor update" }).click();
    await expect(page.getByRole("button", { name: "Reload editor" })).toBeVisible();
    expect(loadCount).toBe(loadsBeforePrepare);
    expect(await getWorkerCacheVersion(page, "active")).toBe(oldCache);
    expect(await getWorkerCacheVersion(page, "waiting")).toBe(newCache);

    otherPage = await openSecondEditor(context);
    await page.getByRole("button", { name: "Reload editor" }).click();
    await expect(page.getByText("Close other editor windows before updating.")).toBeVisible();
    expect(loadCount).toBe(loadsBeforePrepare);
    expect(await getWorkerCacheVersion(page, "active")).toBe(oldCache);
    expect(await page.evaluate(async (name) => (await caches.keys()).includes(name), oldCache)).toBe(true);

    await otherPage.close();
    otherPage = null;
    await page.getByRole("button", { name: "Prepare editor update" }).click();
    await expect(page.getByRole("button", { name: "Reload editor" })).toBeVisible();
    await page.getByRole("button", { name: "Reload editor" }).click();
    await expect.poll(() => loadCount).toBe(loadsBeforePrepare + 1);
    await expect.poll(() => getWorkerCacheVersion(page, "active")).toBe(newCache);
    await expect.poll(() => page.evaluate((name) => caches.keys().then((keys) => !keys.includes(name)), oldCache)).toBe(true);
  } finally {
    await otherPage?.close();
    writeFileSync(workerPath, originalWorker);
  }
});
