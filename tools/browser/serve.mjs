// The tracer's static host: serves the page, the bundles, the committed plan/vectors, and a game folder as one payload.
//
//   node tools/browser/serve.mjs [--port 4173]
//
// Only these roots are served — `apps/`, `fixtures/`, `golden/`, `media/`, `tools/` — so the server cannot be talked into
// reading anything else. A game folder comes back as one JSON payload (`/api/game`), which is the whole-package load the
// tracer proves; the streaming modes of D-4 are entry 9.9's.
//
// `dev.mjs` (#3744) reuses `handleRequest`, `servedFile` and `pageHeaders`; run directly, this file only listens.

import { createReadStream, existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { createServer } from "node:http";
import { extname, join, normalize, resolve, sep } from "node:path";
import { pathToFileURL } from "node:url";
import { installWasmProvenance } from "@tk-reawakened/runner-web/testing";

// `docs`, `packages/core/test/fixtures`, and `packages/synth/test/fixtures` carry examples, audio oracles and the SF3
// decoder probe bank; nothing else outside these roots is reachable.
const ROOTS = ["apps", "docs", "fixtures", "golden", "media", "stock", "tools", "packages/core/test/fixtures", "packages/synth/test/fixtures", "packages/runner-mobile/app", "packages/runner-web/app"];
const TYPES = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".webmanifest": "application/manifest+json; charset=utf-8",
  ".png": "image/png",
  ".css": "text/css; charset=utf-8",
  ".ttf": "font/ttf",
};

const root = resolve(process.cwd());
const port = Number(process.argv[process.argv.indexOf("--port") + 1]) || 4173;
// Playwright opts in only on the exact production AudioWorklet request; ordinary browser serving is uninstrumented.
const WORKLET_PROVENANCE_FLAG = "__tkr_test_audio_worklet_provenance";
const workletProvenanceBanner = process.argv.includes("--test-audio-worklet-provenance")
  ? Buffer.from(`(${installWasmProvenance.toString()})("worklet");\n`)
  : null;

function inside(relative) {
  const resolved = resolve(root, relative);
  return resolved === root || resolved.startsWith(root + sep) ? resolved : null;
}

function filesUnder(relativeRoot) {
  const directory = inside(relativeRoot);
  if (directory === null || !existsSync(directory)) return [];
  const files = [];
  for (const entry of readdirSync(directory, { recursive: true, encoding: "utf8" }).map((path) => path.split("\\").join("/")).sort()) {
    const full = join(directory, entry);
    if (statSync(full).isFile()) files.push({ path: entry, bytes: readFileSync(full).toString("base64") });
  }
  return files;
}

function allowed(relative) {
  return ROOTS.some((root) => relative === root || relative.startsWith(`${root}/`));
}

/** One `bytes=a-b` | `bytes=a-` | `bytes=-n` range against a file of `size` bytes; null when unsupported or unsatisfiable. */
function parseRange(header, size) {
  const match = /^bytes=(\d*)-(\d*)$/.exec(header.trim());
  if (match === null || (match[1] === "" && match[2] === "")) return null;
  if (size === 0) return null;
  if (match[1] === "") {
    const length = Number(match[2]);
    if (!Number.isSafeInteger(length) || length === 0) return null;
    return { start: Math.max(0, size - length), end: size - 1 };
  }
  const start = Number(match[1]);
  const end = match[2] === "" ? size - 1 : Number(match[2]);
  if (!Number.isSafeInteger(start) || !Number.isSafeInteger(end) || start > end || start >= size) return null;
  return { start, end: Math.min(end, size - 1) };
}

/** The file a request path names, as `{ relative, full }`, or null when it is outside the served roots or missing. */
export function servedFile(pathname) {
  const relative = normalize(decodeURIComponent(pathname)).replaceAll("\\", "/").replace(/^\/+/, "");
  if (relative === "" || !allowed(relative)) return null;
  const full = inside(relative);
  if (full === null || !existsSync(full) || !statSync(full).isFile()) return null;
  return { relative, full };
}

/** The headers a served file carries besides its type and length. */
export function pageHeaders(relative, prefix = "") {
  const extraHeaders = {};
  if (relative.toLowerCase() === "tools/browser/editor-web/index.html") {
    // `frame-ancestors` is ignored in meta-delivered CSP; keep this page's framing restriction in a response header.
    extraHeaders["content-security-policy"] = "frame-ancestors 'none'";
    extraHeaders["x-frame-options"] = "DENY";
  }
  if (relative === "apps/service-worker.js") {
    // Keep the registered script URL stable so existing PWA installs can update to this build.
    extraHeaders["service-worker-allowed"] = `${prefix}/packages/runner-web/app/`;
  }
  return extraHeaders;
}

export function handleRequest(request, response) {
  const url = new URL(request.url ?? "/", "http://localhost");
  const hasWorkletProvenanceFlag = url.searchParams.has(WORKLET_PROVENANCE_FLAG);
  if (hasWorkletProvenanceFlag && (workletProvenanceBanner === null
    || url.pathname !== "/apps/browser/audio-worklet.js"
    || url.searchParams.get(WORKLET_PROVENANCE_FLAG) !== "1"
    || url.searchParams.size !== 1)) {
    response.writeHead(400).end("test provenance is only valid on the exact AudioWorklet asset");
    return;
  }
  if (url.pathname === "/health") {
    response.writeHead(200, { "content-type": "text/plain" }).end("ok");
    return;
  }
  if (url.pathname === "/api/game" || url.pathname === "/api/bundled") {
    const requested =
      url.pathname === "/api/game"
        ? [url.searchParams.get("root") ?? ""]
        : (url.searchParams.get("folders") ?? "").split(",").filter((folder) => folder !== "");
    if (requested.length === 0 || requested.some((entry) => entry === "" || !allowed(entry))) {
      response.writeHead(400).end("bad root");
      return;
    }
    const files = requested.flatMap((entry) =>
      url.pathname === "/api/game"
        ? filesUnder(entry)
        : filesUnder(entry).map((file) => ({ path: `${entry}/${file.path}`, bytes: file.bytes })),
    );
    response.writeHead(200, { "content-type": "application/json" }).end(JSON.stringify({ files }));
    return;
  }
  const served = servedFile(url.pathname);
  if (served === null) {
    response.writeHead(404).end("not found");
    return;
  }
  const { relative, full } = served;
  const instrumentedWorklet = relative === "apps/browser/audio-worklet.js" && hasWorkletProvenanceFlag && workletProvenanceBanner !== null;
  const servedBytes = instrumentedWorklet
    ? Buffer.concat([workletProvenanceBanner, Buffer.from("\n"), readFileSync(full)])
    : null;
  serveAsset(request, response, relative, full, servedBytes);
}

/** Serve an already selected file. Each host owns its allowlist and root. */
export function serveAsset(request, response, relative, full, servedBytes = null, prefix = "") {
  const type = TYPES[extname(full)] ?? "application/octet-stream";
  const size = servedBytes?.byteLength ?? statSync(full).size;
  const header = request.headers.range;
  const extraHeaders = pageHeaders(relative, prefix);
  if (header === undefined || request.headers["if-range"] !== undefined) {
    // No validators (ETag / Last-Modified) are issued, so a conditional If-Range can never match: serve the whole file.
    response.writeHead(200, { "content-type": type, "content-length": size, "accept-ranges": "bytes", ...extraHeaders });
    if (servedBytes === null) createReadStream(full).pipe(response);
    else response.end(servedBytes);
    return;
  }
  const range = parseRange(header, size);
  if (range === null) {
    // Unsupported unit, multiple ranges, malformed spec, or outside the file: rejected, never silently served in full.
    response.writeHead(416, { "content-range": `bytes */${size}`, "accept-ranges": "bytes", "content-length": 0, ...extraHeaders }).end();
    return;
  }
  response.writeHead(206, {
    "content-type": type,
    "content-range": `bytes ${range.start}-${range.end}/${size}`,
    "content-length": range.end - range.start + 1,
    "accept-ranges": "bytes",
    ...extraHeaders,
  });
  if (servedBytes === null) createReadStream(full, { start: range.start, end: range.end }).pipe(response);
  else response.end(servedBytes.subarray(range.start, range.end + 1));
}

if (process.argv[1] !== undefined && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  createServer(handleRequest).listen(port, "127.0.0.1", () => {
    console.log(`browser host on http://127.0.0.1:${port}/packages/runner-web/app/index.html`);
  });
}
