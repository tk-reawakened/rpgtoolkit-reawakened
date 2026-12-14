// The build injects a content-derived version and the exact editor shell URLs.
// Project files never pass through this allowlist. The player owns different caches.
const cacheName = `tkr-editor-shell-${__EDITOR_VERSION__}`;
const urls = __EDITOR_SHELL__.map((path) => new URL(path, self.location.href).href);
const shell = new Set(urls);

self.addEventListener("install", (event) => {
  event.waitUntil(caches.open(cacheName).then((cache) => cache.addAll(urls)));
});

async function deleteOlderShellCaches() {
  const names = await caches.keys();
  await Promise.all(names.filter((name) => name.startsWith("tkr-editor-shell-") && name !== cacheName)
    .map((name) => caches.delete(name)));
}

async function cleanupOlderShellCachesIfUnused(sourceId) {
  const windows = await self.clients.matchAll({ type: "window", includeUncontrolled: true });
  if (sourceId === null ? windows.length !== 0 : windows.length !== 1 || windows[0].id !== sourceId) return;
  await deleteOlderShellCaches();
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

  if (type === "ACTIVATE_EDITOR_UPDATE") {
    event.waitUntil((async () => {
      const windows = await self.clients.matchAll({ type: "window", includeUncontrolled: true });
      if (source === null || windows.length !== 1 || windows[0].id !== source.id) {
        respond({ type: "EDITOR_UPDATE_BLOCKED", reason: "other-editor-windows" });
        return;
      }
      try {
        await self.skipWaiting();
        respond({ type: "EDITOR_UPDATE_ACCEPTED" });
      } catch (error) {
        console.error("Could not activate the requested editor update.", error);
        respond({ type: "EDITOR_UPDATE_FAILED" });
      }
    })());
    return;
  }

  if (type === "CLEANUP_EDITOR_CACHES") {
    event.waitUntil(cleanupOlderShellCachesIfUnused(source?.id ?? null).catch((error) => {
      console.error("Could not clean up old editor shell caches.", error);
    }));
  }
});

self.addEventListener("fetch", (event) => {
  if (event.request.method !== "GET" || !shell.has(event.request.url)) return;
  event.respondWith(caches.open(cacheName).then(async (cache) => {
    const saved = await cache.match(event.request);
    return saved ?? fetch(event.request);
  }));
});
