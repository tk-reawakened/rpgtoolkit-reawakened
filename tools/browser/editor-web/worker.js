// The build injects a content-derived version and the exact editor shell URLs.
// Project files never pass through this allowlist. The player owns different caches.
const scope = new URL(self.registration.scope);
// A leading path puts pinned caches outside the cleanup prefix used by older bare editor workers.
const scopePrefix = scope.pathname.startsWith("/builds/") ? scope.pathname : "";
const cachePrefix = `${scopePrefix}tkr-editor-shell-`;
const cacheName = `${scopePrefix}tkr-editor-shell-${__EDITOR_VERSION__}`;
const cacheLifecycleLockName = `${cachePrefix}cache-lifecycle`;
const cacheLocks = self.navigator?.locks;
const urls = __EDITOR_SHELL__.map((path) => new URL(path, self.location.href).href);
const shell = new Set(urls);

self.addEventListener("install", (event) => {
  const installShell = () => caches.open(cacheName).then((cache) => cache.addAll(urls));
  event.waitUntil(cacheLocks === undefined
    ? installShell()
    : cacheLocks.request(cacheLifecycleLockName, installShell));
});

async function deleteOlderShellCaches() {
  const names = await caches.keys();
  await Promise.all(names.filter((name) => name.startsWith(cachePrefix) && name !== cacheName)
    .map((name) => caches.delete(name)));
}

function isEditorClient(client) {
  if (client === null || typeof client !== "object" || !("id" in client) || !("url" in client)) return false;
  try {
    const url = new URL(client.url);
    return url.origin === scope.origin && url.pathname.startsWith(scope.pathname);
  } catch {
    return false;
  }
}

async function editorWindows() {
  const windows = await self.clients.matchAll({ type: "window", includeUncontrolled: true });
  return windows.filter(isEditorClient);
}

async function cleanupOlderShellCachesIfUnused(sourceId) {
  // Without a cross-worker lock, an install can create its cache after the registration check and before deletion.
  if (cacheLocks === undefined) return false;
  return cacheLocks.request(cacheLifecycleLockName, async () => {
    // Installation takes the same lock before creating its cache, so this check and deletion are atomic with respect to installs.
    if (self.registration.installing !== null || self.registration.waiting !== null) return false;
    const windows = await editorWindows();
    if (sourceId === null ? windows.length !== 0 : windows.length !== 1 || windows[0]?.id !== sourceId) return false;
    await deleteOlderShellCaches();
    return true;
  });
}

self.addEventListener("activate", (event) => {
  // An old editor page may still be using its versioned shell cache after this worker activates.
  event.waitUntil(cleanupOlderShellCachesIfUnused(null).catch((error) => {
    console.error("Could not clean up old editor shell caches.", error);
  }));
});

self.addEventListener("message", (event) => {
  const type = event.data?.type;
  const source = event.source;
  const port = event.ports[0];
  const respond = (response) => port?.postMessage(response);

  if (type === "GET_EDITOR_CACHE_VERSION") {
    respond({ type: "EDITOR_CACHE_VERSION", version: cacheName });
    return;
  }

  if (type === "CLEANUP_EDITOR_CACHES") {
    event.waitUntil((async () => {
      if (!isEditorClient(source) || !(await cleanupOlderShellCachesIfUnused(source.id))) {
        respond({ type: "EDITOR_CACHE_CLEANUP_SKIPPED" });
        return;
      }
      respond({ type: "EDITOR_CACHE_CLEANUP_COMPLETE" });
    })().catch((error) => {
      console.error("Could not clean up old editor shell caches.", error);
      respond({ type: "EDITOR_CACHE_CLEANUP_FAILED" });
    }));
  }
});

self.addEventListener("fetch", (event) => {
  if (event.request.method !== "GET" || !shell.has(event.request.url)) return;
  // A pinned editor can be withdrawn. An online HTTP response (including refusal) wins over the installation.
  // Only a network failure can fall back to a saved shell. Never change the contents of a running tab.
  if (scopePrefix && event.request.mode === "navigate") {
    event.respondWith(fetch(event.request, { cache: "no-store" }).catch(async (error) => {
      const cached = await (await caches.open(cacheName)).match(event.request);
      if (cached) return cached;
      throw error;
    }));
    return;
  }
  event.respondWith(caches.open(cacheName).then(async (cache) => {
    const saved = await cache.match(event.request);
    return saved ?? fetch(event.request);
  }));
});
