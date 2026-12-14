// The Worker on editor.tk-reawakened.com until v1.0 (#5117). That address belongs to the release channel, which does not
// exist yet, so every page temporarily redirects to the canary at the same path.
//
// The canary was first published on this address, so browsers may still hold its offline copy, which would answer before
// any redirect. Browsers refuse a redirected service-worker script, so this Worker serves one that retires the copy.
//
// Export only the handler: the Workers runtime refuses to start a module that exports a plain value.

const CANARY_HOST = "editor-canary.tk-reawakened.com";

const EDITOR_WORKER_PATH = "/tools/browser/editor-web/service-worker.js";

/**
 * Replaces the editor's offline worker, then removes its cached pages and itself. It deliberately does not call
 * `skipWaiting`: an open editor keeps its files, and any unsaved work, until its tabs are closed. Saved projects and the
 * player's caches are not touched.
 */
const RETIRE_EDITOR_WORKER = `self.addEventListener("activate", (event) => {
  event.waitUntil(caches.keys()
    .then((names) => Promise.all(names.filter((name) => name.startsWith("tkr-editor-shell-")).map((name) => caches.delete(name))))
    .then(() => self.registration.unregister()));
});
`;

export default {
  fetch(request) {
    if (request.method !== "GET" && request.method !== "HEAD") {
      return new Response("Method not allowed", { status: 405, headers: { allow: "GET, HEAD" } });
    }
    const url = new URL(request.url);
    if (url.pathname === EDITOR_WORKER_PATH) {
      return new Response(request.method === "HEAD" ? null : RETIRE_EDITOR_WORKER, {
        headers: {
          "content-type": "text/javascript; charset=utf-8",
          "cache-control": "no-store",
          "x-content-type-options": "nosniff",
        },
      });
    }
    url.protocol = "https:";
    url.host = CANARY_HOST;
    // Temporary and never stored, so the release can take this address over at once.
    return new Response(null, { status: 302, headers: { location: url.href, "cache-control": "no-store" } });
  },
};
