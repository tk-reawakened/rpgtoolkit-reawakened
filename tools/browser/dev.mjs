// The browser host's watch loop (#3744): rebuild the editor and the runner on every change and reload open pages.
//
//   pnpm browser:dev [--port 4173] [--host 127.0.0.1]
//
// It runs `tsc -b --watch` beside one esbuild watch context per bundle in `bundles.mjs`, the same list the release
// build uses. The workspace packages reach the bundles through their compiled `dist/`, so a change under `src/` passes
// through tsc first and esbuild picks up the rewritten `dist/` file.
//
// The server is `serve.mjs`'s, with three changes for development only:
//   - every response carries `cache-control: no-store`;
//   - both service-worker scripts are replaced by one that deletes its caches and unregisters itself, so neither app's
//     offline shell can serve an old bundle (the production page code is unchanged);
//   - every HTML page gets a same-origin `/__dev/reload.js`, which listens on `/__dev/events` and reloads the top-level
//     page after a rebuild. Both pages' CSP already allows a same-origin script and connection.
//
// It makes no service worker, precache manifest or content version and skips the no-WebAssembly bundle check: those are
// release steps, and `pnpm browser:build` remains the build that CI and releases use.

import { spawn, spawnSync } from "node:child_process";
import { copyFileSync, readFileSync, watch } from "node:fs";
import { createServer } from "node:http";
import { dirname, join, resolve } from "node:path";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";
import { context } from "esbuild";
import { copyDeferredPayloads, copyEditorStatics, editorBundles, editorWebDist, runnerBundles } from "./bundles.mjs";
import { handleRequest, pageHeaders, servedFile } from "./serve.mjs";
import { assertNoBuildOutputCollisions } from "../build-outputs.mjs";

const here = dirname(fileURLToPath(import.meta.url));
const root = resolve(here, "../..");
if (resolve(process.cwd()) !== root) {
  console.error(`browser:dev serves files relative to the repository root; run it from ${root}.`);
  process.exit(1);
}
assertNoBuildOutputCollisions();

function option(name, fallback) {
  const at = process.argv.indexOf(name);
  return at === -1 || process.argv[at + 1] === undefined ? fallback : process.argv[at + 1];
}
const port = Number(option("--port", "4173")) || 4173;
const host = option("--host", "127.0.0.1");

// The repository's tsc (`pnpm build` runs the same one), started under this node so no shell or `pnpm exec` wrapper sits
// between this process and the compiler. tsc starts its own native compiler, so stopping kills the whole tree.
const tscScript = join(dirname(createRequire(join(root, "package.json")).resolve("@typescript/native/package.json")), "bin", "tsc");

function killTree(child) {
  if (child.exitCode !== null || child.pid === undefined) return;
  if (process.platform === "win32") spawnSync("taskkill", ["/pid", String(child.pid), "/T", "/F"], { stdio: "ignore" });
  else {
    try {
      process.kill(-child.pid, "SIGTERM");
    } catch {
      child.kill("SIGTERM");
    }
  }
}

// --- reload channel ---------------------------------------------------------------------------------------------------

const listeners = new Set();
function broadcastReload() {
  for (const response of listeners) response.write("event: reload\ndata: {}\n\n");
}

// Many bundles rebuild after one change to a shared package. Reload once, after the last of them finishes cleanly.
let building = 0;
let failed = false;
let reloadTimer;
const reloadPlugin = (label) => ({
  name: "tkr-dev-reload",
  setup(build) {
    build.onStart(() => {
      building += 1;
      clearTimeout(reloadTimer);
    });
    build.onEnd((result) => {
      building -= 1;
      if (result.errors.length > 0) {
        failed = true;
        console.log(`[dev] ${label} failed; pages keep the last good build`);
      }
      if (building > 0) return;
      const anyFailed = failed;
      failed = false;
      if (!ready || anyFailed) return;
      reloadTimer = setTimeout(() => {
        console.log(`[dev] rebuilt; reloading ${listeners.size} page${listeners.size === 1 ? "" : "s"}`);
        broadcastReload();
      }, 150);
    });
  },
});

const RELOAD_SCRIPT = `// browser:dev only (#3744): reload the top-level page after a rebuild.
if (window.top === window) {
  const events = new EventSource("/__dev/events");
  events.addEventListener("reload", () => location.reload());
}
`;

const RETIRE_WORKER = `// browser:dev only (#3744): delete this app's caches and unregister, so the network always answers.
self.addEventListener("install", () => self.skipWaiting());
self.addEventListener("activate", (event) => {
  event.waitUntil((async () => {
    for (const key of await caches.keys()) await caches.delete(key);
    await self.registration.unregister();
  })());
});
`;
const SERVICE_WORKERS = new Set(["/tools/browser/editor-web/service-worker.js", "/apps/service-worker.js"]);

// --- server -----------------------------------------------------------------------------------------------------------

const server = createServer((request, response) => {
  const writeHead = response.writeHead.bind(response);
  response.writeHead = (status, ...rest) => {
    response.setHeader("cache-control", "no-store");
    return writeHead(status, ...rest);
  };
  const url = new URL(request.url ?? "/", "http://localhost");
  if (url.pathname === "/__dev/events") {
    response.writeHead(200, { "content-type": "text/event-stream", connection: "keep-alive" });
    response.write(": connected\n\n");
    listeners.add(response);
    request.on("close", () => listeners.delete(response));
    return;
  }
  if (url.pathname === "/__dev/reload.js") {
    response.writeHead(200, { "content-type": "text/javascript; charset=utf-8" }).end(RELOAD_SCRIPT);
    return;
  }
  if (SERVICE_WORKERS.has(url.pathname)) {
    const headers = pageHeaders(url.pathname.slice(1));
    response.writeHead(200, { "content-type": "text/javascript; charset=utf-8", ...headers }).end(RETIRE_WORKER);
    return;
  }
  const served = url.pathname.endsWith(".html") ? servedFile(url.pathname) : null;
  if (served !== null) {
    const html = readFileSync(served.full, "utf8");
    const tag = `<script src="/__dev/reload.js"></script>`;
    const body = html.includes("</body>") ? html.replace("</body>", `${tag}\n</body>`) : `${html}\n${tag}\n`;
    response.writeHead(200, { "content-type": "text/html; charset=utf-8", ...pageHeaders(served.relative) }).end(body);
    return;
  }
  handleRequest(request, response);
});

// --- watchers ---------------------------------------------------------------------------------------------------------

let ready = false;

console.log("[dev] tsc -b (first pass)");
if (spawnSync(process.execPath, [tscScript, "-b"], { cwd: root, stdio: "inherit" }).status !== 0) {
  console.log("[dev] tsc reported errors; watching anyway, and the bundles use whatever compiled");
}

// Its own process group on POSIX, so `killTree` reaches the native compiler too.
const tsc = spawn(process.execPath, [tscScript, "-b", "--watch", "--preserveWatchOutput"], {
  cwd: root,
  stdio: "inherit",
  detached: process.platform !== "win32",
});

const statics = copyEditorStatics(root);
// A released large pack is served from dist/content on demand; copy it once so the title is installable in dev too.
copyDeferredPayloads(root);
const staticWatchers = statics.map((path) =>
  watch(join(root, path), () => {
    try {
      copyFileSync(join(root, path), join(editorWebDist, path.slice(path.lastIndexOf("/") + 1)));
      if (ready) broadcastReload();
    } catch {
      // An editor saving by rename briefly removes the file; the next event copies it.
    }
  }),
);

const bundles = [...runnerBundles(root), ...editorBundles(root)];
const contexts = await Promise.all(bundles.map((bundle) => context({ ...bundle.options, plugins: [reloadPlugin(bundle.label)] })));
await Promise.all(contexts.map((ctx) => ctx.watch()));
ready = true;

server.listen(port, host, () => {
  const origin = `http://${host === "0.0.0.0" ? "localhost" : host}:${port}`;
  console.log(`[dev] watching ${bundles.length} bundles`);
  console.log(`[dev] editor: ${origin}/tools/browser/editor-web/index.html`);
  console.log(`[dev] player: ${origin}/packages/runner-web/app/index.html`);
});

let stopping = false;
async function stop() {
  if (stopping) return;
  stopping = true;
  for (const watcher of staticWatchers) watcher.close();
  for (const response of listeners) response.end();
  killTree(tsc);
  await Promise.all(contexts.map((ctx) => ctx.dispose()));
  server.close();
  process.exit(0);
}
// tsc is outside the terminal's process group, so make sure it never outlives this process.
process.on("exit", () => killTree(tsc));
process.on("SIGINT", stop);
process.on("SIGTERM", stop);
tsc.on("exit", (code) => {
  if (!stopping) {
    console.error(`[dev] tsc --watch exited (${code}); stopping`);
    void stop();
  }
});
