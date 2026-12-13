// The editor canary's Worker (#5070). Cloudflare serves every ordinary static asset directly and calls this script only
// for paths that are not assets: it redirects `/` to the editor, joins the parts of a file stored split by
// `assemble.mjs` (Cloudflare's 25 MiB per-asset limit), and leaves everything else to the asset 404.

const EDITOR_PATH = "/tools/browser/editor-web/index.html";
const MANIFEST_PATH = "/_canary/large-files.json";

const TYPES = {
  ".js": "text/javascript; charset=utf-8",
  ".mp4": "video/mp4",
  ".json": "application/json; charset=utf-8",
  ".wasm": "application/wasm",
};

function contentType(path) {
  const dot = path.lastIndexOf(".");
  return (dot === -1 ? undefined : TYPES[path.slice(dot).toLowerCase()]) ?? "application/octet-stream";
}

function matchesIfNoneMatch(header, etag) {
  if (header === null) return false;
  if (header.trim() === "*") return true;
  return header.split(",").some((candidate) => candidate.trim().replace(/^W\//, "") === etag);
}

let manifest;

async function largeFiles(env, url) {
  if (manifest === undefined) {
    const response = await env.ASSETS.fetch(new URL(MANIFEST_PATH, url));
    if (!response.ok) throw new Error(`canary: ${MANIFEST_PATH} answered ${response.status}`);
    manifest = await response.json();
  }
  return manifest;
}

/** Stream the parts of one split file, in order, into `writable`; aborts it if any part is missing. */
async function pump(env, url, parts, writable) {
  try {
    for (const part of parts) {
      const response = await env.ASSETS.fetch(new URL(part, url));
      if (!response.ok || response.body === null) throw new Error(`canary: part ${part} answered ${response.status}`);
      await response.body.pipeTo(writable, { preventClose: true });
    }
    await writable.close();
  } catch (error) {
    await writable.abort(error);
  }
}

export default {
  async fetch(request, env, ctx) {
    const url = new URL(request.url);
    if (request.method !== "GET" && request.method !== "HEAD") {
      return new Response("Method not allowed", { status: 405, headers: { allow: "GET, HEAD" } });
    }
    if (url.pathname === "/") return Response.redirect(new URL(EDITOR_PATH, url).toString(), 302);
    const entry = (await largeFiles(env, url))[url.pathname];
    if (entry === undefined) return env.ASSETS.fetch(request);

    const etag = `"${entry.sha256}"`;
    const headers = {
      "content-type": contentType(url.pathname),
      "cache-control": "public, max-age=0, must-revalidate",
      etag,
      "x-content-type-options": "nosniff",
      "referrer-policy": "no-referrer",
    };
    if (matchesIfNoneMatch(request.headers.get("if-none-match"), etag)) return new Response(null, { status: 304, headers });
    headers["content-length"] = String(entry.size);
    if (request.method === "HEAD") return new Response(null, { status: 200, headers });

    const { readable, writable } = new FixedLengthStream(entry.size);
    ctx.waitUntil(pump(env, url, entry.parts, writable));
    return new Response(readable, { status: 200, headers });
  },
};
