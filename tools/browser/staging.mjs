// One staging origin, with a verified editor + player pair for every admitted build. See docs/web-editor-staging.md.
import { hash } from "node:crypto";
import { createServer } from "node:http";
import {
  closeSync, existsSync, fsyncSync, linkSync, lstatSync, mkdirSync, mkdtempSync, openSync, readFileSync, readdirSync, realpathSync,
  renameSync, rmSync, writeFileSync,
} from "node:fs";
import { dirname, join, resolve } from "node:path";
import { createInterface } from "node:readline";
import { pathToFileURL } from "node:url";
import { serveAsset } from "./serve.mjs";

const EDITOR_PATH = "/tools/browser/editor-web/index.html";
const PLAYER = "/packages/runner-web/app/index.html";
const SCRIPT = "apps/browser/player.js";
const LAYOUT_MARKER = "tools/browser/staging-layout.json";
const LAYOUT_CAPABILITY = '{"assetPrefix":"build-version"}';
const TAG = /^v(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)$/;
const sha256 = (bytes) => hash("sha256", bytes);

function syncDirectory(path) {
  const fd = openSync(path, "r");
  try {
    fsyncSync(fd);
  } finally {
    closeSync(fd);
  }
}

// File flushes do not make the directory entries durable. Persist children before parents.
function syncTree(directory) {
  for (const entry of readdirSync(directory, { withFileTypes: true })) {
    if (entry.isDirectory()) syncTree(join(directory, entry.name));
  }
  syncDirectory(directory);
}

function checkArchive(archive) {
  const stat = lstatSync(archive);
  if (!stat.isDirectory() || (stat.mode & 0o077) !== 0 || stat.uid !== process.getuid?.()) {
    throw new Error("The archive must be an owner-only directory (chmod 700)");
  }
}

function tagFile(archive, tag) {
  if (!TAG.test(tag)) throw new Error("Expected staging tag vMAJOR.MINOR.PATCH");
  return join(archive, tag);
}

// The inventory comes from the trusted build. Never walk an upload directory or serve unlisted neighbours.
function verifyAssets(root, assets, destination) {
  for (const path of [EDITOR_PATH.slice(1), "tools/browser/editor-web/dist/editor-web.js", "tools/browser/editor-web/service-worker.js",
    PLAYER.slice(1), SCRIPT, "apps/service-worker.js", "LICENSE", "THIRD_PARTY_NOTICES"]) {
    if (!Object.hasOwn(assets, path)) throw new Error(`Incomplete build: missing ${path}`);
  }
  const base = realpathSync(root);
  for (const [path, digest] of Object.entries(assets)) {
    if (path.includes("\\") || path.split("/").some((part) => !part || part === "." || part === "..")) {
      throw new Error(`Invalid asset path: ${path}`);
    }
    const source = join(base, path);
    if (realpathSync(source) !== source) throw new Error(`Linked asset: ${path}`);
    const bytes = readFileSync(source);
    if (sha256(bytes) !== digest) throw new Error(`Changed asset: ${path}`);
    if (destination) {
      const target = join(destination, path);
      mkdirSync(dirname(target), { recursive: true });
      writeFileSync(target, bytes, { flag: "wx", flush: true });
    }
  }
}

export function publish(root, archive, tag) {
  if (!existsSync(archive)) {
    mkdirSync(archive, { mode: 0o700 });
    syncDirectory(dirname(resolve(archive)));
  }
  checkArchive(archive);
  const label = tagFile(archive, tag);
  if (existsSync(label)) throw new Error(`Tag already published: ${tag}`);
  const assets = JSON.parse(readFileSync(join(root, "inventory.json"), "utf8"));
  const manifest = JSON.stringify({ tag, channel: "staging", assets });
  const digest = sha256(manifest);
  const release = join(archive, digest);
  const upload = mkdtempSync(join(archive, ".upload-"));
  try {
    verifyAssets(root, assets, join(upload, "assets"));
    writeFileSync(join(upload, "manifest.json"), manifest, { mode: 0o400, flush: true });
    syncTree(upload);
    // No tag points at a partial copy. An interrupted publish after rename can resume by digest.
    if (existsSync(release)) {
      if (sha256(readFileSync(join(release, "manifest.json"))) !== digest) throw new Error("Damaged release manifest");
      verifyAssets(join(release, "assets"), assets);
    } else {
      renameSync(upload, release);
    }
    syncDirectory(archive);
    // link is atomic and never overwrites a winning publisher's tag.
    linkSync(join(release, "manifest.json"), label);
    syncDirectory(archive);
    return digest;
  } finally {
    rmSync(upload, { recursive: true, force: true });
  }
}

function releaseByDigest(archive, digest) {
  checkArchive(archive);
  if (!/^[a-f0-9]{64}$/.test(digest)) throw new Error("Expected a SHA-256 release digest");
  const directory = join(archive, digest);
  const bytes = readFileSync(join(directory, "manifest.json"));
  if (sha256(bytes) !== digest) throw new Error("Damaged release manifest");
  const manifest = JSON.parse(bytes);
  if (sha256(readFileSync(tagFile(archive, manifest.tag))) !== digest) throw new Error("Release not promoted");
  return { ...manifest, root: join(directory, "assets") };
}

export function restore(archive, digest, destination) {
  const { root, assets } = releaseByDigest(archive, digest);
  mkdirSync(destination, { mode: 0o700 });
  try {
    verifyAssets(root, assets, destination);
  } catch (error) {
    rmSync(destination, { recursive: true, force: true });
    throw error;
  }
}

function newer(candidate, current) {
  if (!current) return true;
  for (let i = 0; i < candidate.parts.length; i++) {
    if (candidate.parts[i] !== current.parts[i]) return candidate.parts[i] > current.parts[i];
  }
  return false;
}

export async function stage(archive, tag, ...moreTags) {
  const builds = new Map();
  const pins = new Map();
  let latest;

  function promote(tag) {
    checkArchive(archive);
    const label = tagFile(archive, tag);
    const version = tag.slice(1);
    if (builds.has(version)) throw new Error(`Tag already selected: ${tag}`);
    const digest = sha256(readFileSync(label));
    const { tag: archivedTag, root, assets, channel } = releaseByDigest(archive, digest);
    if (archivedTag !== tag || channel !== "staging") throw new Error("Staging tag or channel mismatch");
    verifyAssets(root, assets);
    if (!Object.hasOwn(assets, LAYOUT_MARKER) || readFileSync(join(root, LAYOUT_MARKER), "utf8") !== LAYOUT_CAPABILITY) {
      throw new Error("Release does not support version-prefixed staging layout");
    }

    const minor = `/${version.slice(0, version.lastIndexOf("."))}/`;
    const prefix = `/builds/${version}`;
    const record = {
      tag, version, channel, minor, digest, available: true,
      editor: prefix + EDITOR_PATH,
      player: { entry: prefix + PLAYER, script: `${prefix}/${SCRIPT}`, sha256: assets[SCRIPT] },
      docs: { snapshot: `fixture-${tag}`, href: `/help/${tag}/` },
    };
    const build = { record, json: JSON.stringify(record), parts: version.split(".").map(BigInt), prefix, root, assets };

    // Commit the admission and selectors together only after the complete release has been verified.
    builds.set(version, build);
    if (newer(build, pins.get(minor))) pins.set(minor, build);
    if (newer(build, latest)) latest = build;
    return minor;
  }

  const minor = promote(tag);
  for (const extra of moreTags) promote(extra);
  const server = createServer((request, response) => {
    response.setHeader("cache-control", "no-store");
    response.setHeader("x-content-type-options", "nosniff");
    response.setHeader("referrer-policy", "no-referrer");
    if (!["GET", "HEAD"].includes(request.method)) return response.writeHead(405, { allow: "GET, HEAD" }).end();
    let path;
    try {
      // Do not normalize dot segments: requests into one exact build must never resolve into another.
      const query = request.url.indexOf("?");
      path = decodeURIComponent(query === -1 ? request.url : request.url.slice(0, query));
    } catch {
      return response.writeHead(400).end();
    }
    if (path === "/release.json" || path.endsWith("/release.json")) {
      const selected = path === "/release.json" ? latest : pins.get(path.slice(0, -"release.json".length));
      if (selected) return response.writeHead(200, { "content-type": "application/json" }).end(selected.json);
    }

    const selected = path === "/" ? latest : pins.get(path);
    if (selected) return response.writeHead(302, { location: selected.record.editor }).end();

    const help = /^\/help\/v([^/]+)\/$/.exec(path);
    if (help && builds.has(help[1])) {
      return response.writeHead(200, { "content-type": "text/plain; charset=utf-8" }).end(`Help fixture for ${help[1]}`);
    }

    const exact = /^\/builds\/([^/]+)\/(.+)$/s.exec(path);
    const build = exact && builds.get(exact[1]);
    if (!build) return response.writeHead(404).end();
    const relative = exact[2];
    if (relative === "release.json") return response.writeHead(200, { "content-type": "application/json" }).end(build.json);
    if (!Object.hasOwn(build.assets, relative)) return response.writeHead(404).end();
    if (relative === "LICENSE" || relative === "THIRD_PARTY_NOTICES") {
      return response.writeHead(200, { "content-type": "text/plain; charset=utf-8" }).end(readFileSync(join(build.root, relative)));
    }
    serveAsset(request, response, relative, join(build.root, relative), null, build.prefix);
  });
  return { server, minor, promote };
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  const [, , command, archive, key, out] = process.argv;
  if (command === "publish") console.log(publish(resolve("dist/web-release"), archive, key));
  else if (command === "restore") restore(archive, key, out);
  else if (command === "serve") {
    const { server, minor, promote } = await stage(archive, key, ...process.argv.slice(5));
    server.listen(0, "127.0.0.1", () => {
      console.log(`http://127.0.0.1:${server.address().port}${minor}`);
      createInterface({ input: process.stdin, crlfDelay: Infinity }).on("line", (line) => {
        const tag = line.trim();
        try {
          promote(tag);
          console.log(`Selected ${tag}`);
        } catch (error) {
          console.log(`Refused ${tag}: ${error.message}`);
        }
      });
    });
  } else throw new Error("Expected publish, restore or serve; see docs/web-editor-staging.md");
}
