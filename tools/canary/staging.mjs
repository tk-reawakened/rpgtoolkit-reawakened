// One staging origin, one verified editor + player pair. See docs/web-editor-staging.md.
import { hash } from "node:crypto";
import { createServer } from "node:http";
import {
  closeSync, existsSync, fsyncSync, linkSync, lstatSync, mkdirSync, mkdtempSync, openSync, readFileSync, readdirSync, realpathSync,
  renameSync, rmSync, writeFileSync,
} from "node:fs";
import { dirname, join, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { EDITOR_PATH } from "./assemble.mjs";

const PLAYER = "/packages/runner-web/app/index.html";
const SCRIPT = "apps/browser/player.js";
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

export async function stage(archive, tag) {
  checkArchive(archive);
  const digest = sha256(readFileSync(tagFile(archive, tag)));
  const release = releaseByDigest(archive, digest);
  if (release.tag !== tag) throw new Error("Staging tag mismatch");
  const { root, assets, channel } = release;
  verifyAssets(root, assets);
  const version = tag.slice(1);
  const minor = `/${version.slice(0, version.lastIndexOf("."))}/`;
  const record = {
    tag, version, channel, minor, digest, available: true,
    editor: EDITOR_PATH,
    player: { entry: PLAYER, script: `/${SCRIPT}`, sha256: assets[SCRIPT] },
    docs: { snapshot: `fixture-${tag}`, href: `/help/${tag}/` },
  };
  const { serveAsset } = await import("../browser/serve.mjs");
  const server = createServer((request, response) => {
    response.setHeader("cache-control", "no-store");
    response.setHeader("x-content-type-options", "nosniff");
    response.setHeader("referrer-policy", "no-referrer");
    if (!["GET", "HEAD"].includes(request.method)) return response.writeHead(405, { allow: "GET, HEAD" }).end();
    let path;
    try {
      path = decodeURIComponent(new URL(request.url, "http://localhost").pathname);
    } catch {
      return response.writeHead(400).end();
    }
    if (path === minor) return response.writeHead(302, { location: record.editor }).end();
    if (path === "/release.json") return response.writeHead(200, { "content-type": "application/json" }).end(JSON.stringify(record));
    if (path === record.docs.href) return response.writeHead(200, { "content-type": "text/plain; charset=utf-8" }).end(`Help fixture for ${version}`);
    const relative = path.slice(1);
    if (!Object.hasOwn(assets, relative)) return response.writeHead(404).end();
    if (path === "/LICENSE" || path === "/THIRD_PARTY_NOTICES") {
      return response.writeHead(200, { "content-type": "text/plain; charset=utf-8" }).end(readFileSync(join(root, relative)));
    }
    serveAsset(request, response, relative, join(root, relative));
  });
  return { server, minor };
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  const [, , command, archive, key, out] = process.argv;
  if (command === "publish") console.log(publish(resolve("dist/web-release"), archive, key));
  else if (command === "restore") restore(archive, key, out);
  else if (command === "serve") {
    const { server, minor } = await stage(archive, key);
    server.listen(0, "127.0.0.1", () => console.log(`http://127.0.0.1:${server.address().port}${minor}`));
  } else throw new Error("Expected publish, restore or serve; see docs/web-editor-staging.md");
}
