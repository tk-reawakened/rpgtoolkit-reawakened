// The demo site's Worker (#5162). Cloudflare serves every ordinary static asset directly and calls this script only for
// paths that are not assets. The one such path is the packaged Demo, which `assemble.mjs` stores as 1 MiB parts.
//
// Why a script at all: Cloudflare's static assets answer a `Range` request with the whole file and status 200, and the
// player refuses a package from a server that does that (packages/runner-web/src/package-source.ts: "Ranges are a
// contract"). It reads the package's index and each entry by byte range, and accepts only an exact `206`. This Worker
// answers those requests from the parts it needs, so a read near the end of the 15 MB package costs one or two parts.

const MANIFEST_PATH = "/_demo/parts.json";

// One read of the manifest per deployed set of assets: the binding is the same object for the life of an isolate.
const manifests = new WeakMap();

async function packages(env, url) {
  let manifest = manifests.get(env.ASSETS);
  if (manifest === undefined) {
    const response = await env.ASSETS.fetch(new URL(MANIFEST_PATH, url));
    if (!response.ok) throw new Error(`demo: ${MANIFEST_PATH} answered ${response.status}`);
    manifest = await response.json();
    manifests.set(env.ASSETS, manifest);
  }
  return manifest;
}

/**
 * The inclusive byte range a `Range` header asks for, `null` for no header, or `"unsatisfiable"`. Only one `bytes=`
 * range is understood; any other form is answered with the whole file, which the HTTP rules allow.
 */
export function parseRange(header, size) {
  if (header === null) return null;
  const match = /^bytes=(\d*)-(\d*)$/.exec(header.trim());
  if (match === null || (match[1] === "" && match[2] === "")) return null;
  let start;
  let end;
  if (match[1] === "") {
    const length = Number(match[2]);
    if (length === 0) return "unsatisfiable";
    start = Math.max(0, size - length);
    end = size - 1;
  } else {
    start = Number(match[1]);
    end = match[2] === "" ? size - 1 : Math.min(Number(match[2]), size - 1);
  }
  if (start >= size || start > end) return "unsatisfiable";
  return { start, end };
}

/** Stream bytes `start`..`end` (inclusive) of the file stored as `entry.parts`, one part in memory at a time. */
async function pump(env, url, entry, start, end, writable) {
  const writer = writable.getWriter();
  try {
    for (let index = Math.floor(start / entry.chunk); index <= Math.floor(end / entry.chunk); index += 1) {
      const response = await env.ASSETS.fetch(new URL(entry.parts[index], url));
      if (!response.ok) throw new Error(`demo: part ${entry.parts[index]} answered ${response.status}`);
      const bytes = new Uint8Array(await response.arrayBuffer());
      const first = index * entry.chunk;
      await writer.write(bytes.subarray(Math.max(start - first, 0), Math.min(end - first + 1, bytes.length)));
    }
    await writer.close();
  } catch (error) {
    await writer.abort(error);
  }
}

export default {
  async fetch(request, env, ctx) {
    const url = new URL(request.url);
    if (request.method !== "GET" && request.method !== "HEAD") {
      return new Response("Method not allowed", { status: 405, headers: { allow: "GET, HEAD" } });
    }
    const entry = (await packages(env, url))[url.pathname];
    if (entry === undefined) return env.ASSETS.fetch(request);

    const etag = `"${entry.sha256}"`;
    const headers = {
      "content-type": "application/octet-stream",
      // No compression: the player checks the byte count of each range against its `Content-Range`.
      "cache-control": "public, max-age=0, must-revalidate, no-transform",
      "accept-ranges": "bytes",
      etag,
      "x-content-type-options": "nosniff",
      "referrer-policy": "no-referrer",
    };
    const range = parseRange(request.headers.get("range"), entry.size);
    if (range === "unsatisfiable") {
      return new Response(null, { status: 416, headers: { ...headers, "content-range": `bytes */${entry.size}` } });
    }
    // If-Range names the validator the client's partial copy has; a different one means "send everything".
    const ifRange = request.headers.get("if-range");
    const partial = range !== null && (ifRange === null || ifRange === etag);
    const { start, end } = partial ? range : { start: 0, end: entry.size - 1 };
    if (partial) headers["content-range"] = `bytes ${start}-${end}/${entry.size}`;
    headers["content-length"] = String(end - start + 1);
    const status = partial ? 206 : 200;
    if (request.method === "HEAD") return new Response(null, { status, headers });

    const { readable, writable } = new FixedLengthStream(end - start + 1);
    ctx.waitUntil(pump(env, url, entry, start, end, writable));
    return new Response(readable, { status, headers });
  },
};
