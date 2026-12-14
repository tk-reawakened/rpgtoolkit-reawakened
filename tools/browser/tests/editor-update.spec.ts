import { readFileSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import { expect, test, type BrowserContext, type Page } from "@playwright/test";
import { editorCacheVersion } from "../editor-cache-version.mjs";

const editorUrl = "/tools/browser/editor-web/index.html";
const workerPath = resolve("tools/browser/editor-web/service-worker.js");

async function openControlledEditor(page: Page): Promise<void> {
  await page.goto(editorUrl);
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

async function stageUpdate(page: Page, originalWorker: string): Promise<{ oldCache: string; newCache: string }> {
  const versionMatch = /tkr-editor-shell-\$\{"([0-9a-f]{16})"\}/.exec(originalWorker);
  if (versionMatch === null) throw new Error("The editor worker version token was not present.");
  const oldCache = `tkr-editor-shell-${versionMatch[1]}`;
  const cacheExists = await page.evaluate(async (cacheName) =>
    (await caches.keys()).includes(cacheName), oldCache);
  if (!cacheExists) throw new Error("The active editor shell cache was not present.");
  const newVersion = Date.now().toString(16).padStart(16, "0");
  const newCache = `tkr-editor-shell-${newVersion}`;
  const oldVersionToken = "${" + JSON.stringify(versionMatch[1]) + "}";
  const newVersionToken = "${" + JSON.stringify(newVersion) + "}";
  const updatedWorker = originalWorker.replace(oldVersionToken, newVersionToken);
  if (updatedWorker === originalWorker) throw new Error("The editor worker version token did not change.");
  writeFileSync(workerPath, updatedWorker);

  await page.evaluate(async () => {
    const registration = await navigator.serviceWorker.getRegistration();
    if (registration === undefined) throw new Error("The editor service-worker registration is missing.");
    await registration.update();
  });
  await page.waitForFunction(async () =>
    (await navigator.serviceWorker.getRegistration())?.waiting?.state === "installed");
  await page.waitForFunction((name) => caches.keys().then((keys) => keys.includes(name)), newCache);
  await expect(page.getByRole("button", { name: "Apply editor update" })).toBeVisible();
  return { oldCache, newCache };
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

test("dirty editor work blocks update activation without reloading or losing the edit", async ({ page }) => {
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
    const loadsBeforeApply = loadCount;

    await page.getByRole("button", { name: "Apply editor update" }).click();
    await expect(page.getByText("Save or discard unsaved editor changes before applying this update.")).toBeVisible();
    await expect(title).toHaveValue("Unsaved editor update guard");
    expect(loadCount).toBe(loadsBeforeApply);
    expect(await page.evaluate(async () =>
      (await navigator.serviceWorker.getRegistration())?.waiting !== null)).toBe(true);
    expect(await page.evaluate(async (cacheName) =>
      (await caches.keys()).includes(cacheName), oldCache)).toBe(true);
  } finally {
    writeFileSync(workerPath, originalWorker);
  }
});

test("editor update waits for other tabs, then activates and reloads only on explicit request", async ({ page, context }) => {
  const originalWorker = readFileSync(workerPath, "utf8");
  let loadCount = 0;
  page.on("load", () => { loadCount += 1; });
  let otherPage: Page | null = null;
  try {
    await openControlledEditor(page);
    otherPage = await openSecondEditor(context);
    const { oldCache, newCache } = await stageUpdate(page, originalWorker);
    const loadsBeforeApply = loadCount;

    await page.getByRole("button", { name: "Apply editor update" }).click();
    await expect(page.getByText("Close other editor windows before applying this update.")).toBeVisible();
    expect(await page.evaluate(async () =>
      (await navigator.serviceWorker.getRegistration())?.waiting !== null)).toBe(true);
    expect(loadCount).toBe(loadsBeforeApply);
    expect(await page.evaluate(async (cacheName) =>
      (await caches.keys()).includes(cacheName), oldCache)).toBe(true);

    await otherPage.close();
    otherPage = null;
    await page.getByRole("button", { name: "Apply editor update" }).click();
    await expect(page.getByRole("button", { name: "Reload editor" })).toBeVisible();
    expect(loadCount).toBe(loadsBeforeApply);
    expect(await page.evaluate(async (cacheName) =>
      (await caches.keys()).includes(cacheName), oldCache)).toBe(true);

    otherPage = await openSecondEditor(context);
    expect(await page.evaluate(async (cacheName) =>
      (await caches.keys()).includes(cacheName), oldCache)).toBe(true);

    await page.getByRole("button", { name: "Reload editor" }).click();
    await expect.poll(() => loadCount).toBe(loadsBeforeApply + 1);
    await page.waitForFunction(async (names) => {
      const cachesPresent = await caches.keys();
      return cachesPresent.includes(names.newCache) && cachesPresent.includes(names.oldCache);
    }, { oldCache, newCache });
    await expect(page.getByRole("button", { name: "Apply editor update" })).toBeHidden();
    await expect(page.getByRole("button", { name: "Reload editor" })).toBeHidden();

    await otherPage.close();
    otherPage = null;
    await page.bringToFront();
    await page.waitForFunction(async (cacheName) => !(await caches.keys()).includes(cacheName), oldCache);
  } finally {
    await otherPage?.close();
    writeFileSync(workerPath, originalWorker);
  }
});
