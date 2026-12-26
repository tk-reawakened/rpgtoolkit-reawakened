// Verified staging builds and isolated beta launches. See docs/web-editor-staging.md#rehearse-opt-in-betas.
import { hash } from "node:crypto";
import { once } from "node:events";
import { createServer } from "node:http";
import {
  accessSync, closeSync, constants, existsSync, fsyncSync, linkSync, lstatSync, mkdirSync, mkdtempSync, openSync, readFileSync,
  readdirSync, realpathSync, renameSync, rmSync, statSync, writeFileSync,
} from "node:fs";
import { userInfo } from "node:os";
import { dirname, join, resolve } from "node:path";
import { createInterface } from "node:readline";
import { pathToFileURL } from "node:url";
import { serveAsset } from "./serve.mjs";

const EDITOR_PATH = "/tools/browser/editor-web/index.html";
const PLAYER = "/packages/runner-web/app/index.html";
const SCRIPT = "apps/browser/player.js";
const LAYOUT_MARKER = "tools/browser/staging-layout.json";
const LAYOUT_CAPABILITY = '{"assetPrefix":"build-version","onlineLaunch":true}';
const RECOVERY_SCRIPT = "tools/browser/beta-recovery.js";
const LOOPBACK = "127.0.0.1";
const TAG = /^v(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)(?:-beta\.([1-9]\d*))?$/;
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

function writable(directory) {
  try {
    accessSync(directory, constants.W_OK);
    return true;
  } catch {
    return false;
  }
}

// Persist the archive's entry and every parent this or an interrupted earlier publish may have created. Those are all ours,
// so the walk ends after the first directory owned by someone else: it holds the topmost entry we could have added.
function syncParents(archive) {
  for (let child = realpathSync(archive), parent = dirname(child); parent !== child; child = parent, parent = dirname(child)) {
    const foreign = statSync(parent).uid !== process.getuid();
    try {
      syncDirectory(parent);
    } catch (error) {
      // We created nothing in a directory we may not write, so one we cannot open or flush holds nothing of ours.
      if (!foreign || !["EACCES", "EPERM", "EINVAL", "ENOTSUP"].includes(error.code) || writable(parent)) throw error;
    }
    if (foreign) return;
  }
}

function checkArchive(archive) {
  const stat = lstatSync(archive);
  if (!stat.isDirectory() || (stat.mode & 0o077) !== 0 || stat.uid !== process.getuid?.()) {
    throw new Error("The archive must be an owner-only directory (chmod 700)");
  }
}

function tagParts(tag) {
  const match = TAG.exec(tag);
  if (!match) throw new Error("Expected staging tag vMAJOR.MINOR.PATCH or named beta vMAJOR.MINOR.PATCH-beta.N");
  return match;
}

function requireRecovery(assets) {
  if (!Object.hasOwn(assets, RECOVERY_SCRIPT)) throw new Error(`Incomplete build: missing ${RECOVERY_SCRIPT}`);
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

function verifyRelease(release, digest, assets) {
  if (sha256(readFileSync(join(release, "manifest.json"))) !== digest) throw new Error("Damaged release manifest");
  verifyAssets(join(release, "assets"), assets);
}

export function publish(root, archive, tag) {
  mkdirSync(archive, { recursive: true, mode: 0o700 });
  checkArchive(archive);
  // Existence is no proof of durability: an earlier attempt may have created these and then failed to flush them.
  syncParents(archive);
  const beta = tagParts(tag)[4] !== undefined;
  const label = join(archive, tag);
  const assets = JSON.parse(readFileSync(join(root, "inventory.json"), "utf8"));
  if (beta) requireRecovery(assets);
  const manifest = JSON.stringify({ tag, channel: beta ? "beta" : "staging", assets });
  const digest = sha256(manifest);
  const release = join(archive, digest);
  if (existsSync(label)) {
    // A failed last flush leaves the tag bound without returning its digest. The same bytes may finish that publish;
    // anything else reuses the tag. Neither writes the label or the release.
    if (sha256(readFileSync(label)) !== digest) throw new Error(`Tag already published: ${tag}`);
    try {
      verifyAssets(root, assets);
      verifyRelease(release, digest, assets);
    } catch (error) {
      throw new Error(`Tag already published: ${tag} (${error.message})`);
    }
    syncTree(release);
    syncDirectory(archive);
    if (lstatSync(withdrawalPath(archive, tag), { throwIfNoEntry: false })) {
      console.error(`${tag} is withdrawn and stays blocked. Publish a new version to restore service.`);
    }
    return digest;
  }
  const upload = mkdtempSync(join(archive, ".upload-"));
  try {
    verifyAssets(root, assets, join(upload, "assets"));
    writeFileSync(join(upload, "manifest.json"), manifest, { mode: 0o400, flush: true });
    syncTree(upload);
    // No tag points at a partial copy. An interrupted publish after rename can resume by digest.
    if (existsSync(release)) verifyRelease(release, digest, assets);
    else renameSync(upload, release);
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
  tagParts(manifest.tag);
  if (sha256(readFileSync(join(archive, manifest.tag))) !== digest) throw new Error("Release not promoted");
  return { ...manifest, root: join(directory, "assets") };
}

function withdrawalPath(archive, tag) {
  return join(archive, `withdrawn-${tag}.json`);
}

// The identity admitted under a tag is the release directory publish() hard-linked its label to. The label's content alone
// is not it: a damaged label hashes to a digest no build ever had. Returns null when no binding survives.
function admittedDigest(archive, tag) {
  const label = join(archive, tag);
  const tagged = lstatSync(label, { bigint: true, throwIfNoEntry: false });
  const releases = readdirSync(archive).filter((name) => /^[a-f0-9]{64}$/.test(name));
  const manifestOf = (digest) => join(archive, digest, "manifest.json");
  // The digest of a readable manifest for this tag, else null.
  const naming = (path) => {
    try {
      const bytes = readFileSync(path);
      return JSON.parse(bytes).tag === tag ? sha256(bytes) : null;
    } catch {
      return null;
    }
  };
  if (!tagged) {
    // The label is gone. A release that still names the tag shows it was published, so this is not a mistyped tag.
    const named = releases.filter((name) => naming(manifestOf(name)) === name);
    if (!named.length) throw new Error(`Tag not published: ${tag}`);
    return named.length === 1 ? named[0] : null;
  }
  const linked = releases.find((name) => {
    try {
      const manifest = lstatSync(manifestOf(name), { bigint: true });
      return manifest.ino === tagged.ino && manifest.dev === tagged.dev;
    } catch {
      return false; // A damaged neighbour must not stop a withdrawal.
    }
  });
  if (linked) return linked;
  // A copied archive has no hard links, and a release may have lost its manifest: an intact label still names it.
  const digest = naming(label);
  return releases.includes(digest) ? digest : null;
}

// The receipt is the switch. Commit the complete record once; a repeat cannot rewrite the audit trail.
// Identification needs no intact release: damaged records must be stoppable too.
export function withdraw(archive, tag, reason) {
  checkArchive(archive);
  tagParts(tag);
  if (!reason?.trim()) throw new Error("Supply a reason for withdrawing the build");
  const digest = admittedDigest(archive, tag);
  const receipt = { tag, digest, operator: userInfo().username, at: new Date().toISOString(), reason: reason.trim() };
  const temp = mkdtempSync(join(archive, ".withdraw-"));
  try {
    const file = join(temp, "receipt.json");
    writeFileSync(file, JSON.stringify(receipt), { flag: "wx", mode: 0o400, flush: true });
    linkSync(file, withdrawalPath(archive, tag));
    syncDirectory(archive);
  } finally {
    rmSync(temp, { recursive: true, force: true });
  }
  return receipt;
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

function newest(builds, accepts) {
  let selected;
  for (const candidate of builds) if (accepts(candidate) && newer(candidate, selected)) selected = candidate;
  return selected;
}

// The receipt's verified identity, for a withdrawn build whose own records can no longer be read.
function withdrawnDigest(archive, tag) {
  try {
    return JSON.parse(readFileSync(withdrawalPath(archive, tag))).digest;
  } catch {
    return null;
  }
}

function admittedRelease(archive, tag, channel) {
  const digest = sha256(readFileSync(join(archive, tag)));
  const release = releaseByDigest(archive, digest);
  if (release.tag !== tag || release.channel !== channel) throw new Error("Staging tag or channel mismatch");
  return { digest, root: release.root, assets: release.assets };
}

function newer(candidate, current, components = candidate.parts.length) {
  if (!current) return true;
  for (let i = 0; i < components; i++) {
    if (candidate.parts[i] !== current.parts[i]) return candidate.parts[i] > current.parts[i];
  }
  return false;
}

function loopbackOrigin(server) {
  const address = server.address();
  return address && `http://${LOOPBACK}:${address.port}`;
}

function retiredEditor(response, version, stableOrigin) {
  response.writeHead(410, {
    "content-type": "text/html; charset=utf-8",
    "content-security-policy": "default-src 'none'; script-src 'self'; base-uri 'none'; frame-ancestors 'none'",
    "x-frame-options": "DENY",
  }).end(`<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <title>Beta ${version} retired</title>
  <script defer src="/recover.js"></script>
</head>
<body>
<main>
  <h1>Beta ${version} retired</h1>
  <p>The target stable release has shipped. This beta no longer starts.</p>
  <p>If you still have the beta open, download your project ZIP before closing that tab.</p>
  <p>This page does not change other open tabs, local projects or archived builds. Keep the beta documentation and private artifacts.</p>
  <p>To recover a saved beta copy, download its Project ZIP below. Extract it into a new folder and open that folder in the
  ${stableOrigin ? `<a href="${stableOrigin}/" target="_blank" rel="noopener noreferrer">stable editor</a>` : "stable editor once it is available"}.
  If your browser uses browser storage instead of folders, choose Import project ZIP in stable. Do not overwrite your original.</p>
  <section id="beta-recovery"></section>
</main>
</body>
</html>`);
}

function unavailable(response, label, safeOrigin, recover) {
  response.writeHead(410, {
    "content-type": "text/html; charset=utf-8",
    "content-security-policy": "default-src 'none'; script-src 'self'; base-uri 'none'; frame-ancestors 'none'",
    "x-frame-options": "DENY",
  }).end(`<!DOCTYPE html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>Editor unavailable</title></head><body><main>
<h1>${label} is unavailable</h1>
<p>This release was withdrawn for safety. Your local projects have not been deleted. Keep a backup before switching versions.</p>
${safeOrigin ? `<p><a href="${safeOrigin}">Open the safe stable editor</a></p>` : "<p>No safe stable release is available right now.</p>"}
${recover ? '<p>Download saved beta copies here before moving to stable.</p><section id="beta-recovery"></section><script defer src="/recover.js"></script>' : ""}
</main></body></html>`);
}

function prepareStage(archive, tag, moreTags, withBeta) {
  const stableBuilds = new Map();
  const betaBuilds = withBeta ? new Map() : null;
  const pins = new Map();
  let latestStable;
  let latestBeta;

  // Expiry follows the highest admitted stable, not the current fallback. Never resurrect an expired beta.
  const retired = (build) => !newer(build, latestStable, 3);
  const hasReceipt = (tag) => lstatSync(withdrawalPath(archive, tag), { throwIfNoEntry: false }) !== undefined;
  const withdrawn = (build) => build.blockedAtStartup || hasReceipt(build.record.tag);
  function safe(preferred, builds, minor) {
    if (!preferred || !withdrawn(preferred)) return preferred;
    return newest(builds.values(), (candidate) => (!minor || candidate.record.minor === minor) && !withdrawn(candidate));
  }
  const activeStable = () => safe(latestStable, stableBuilds);
  const recoverySource = () => {
    const stable = activeStable();
    if (stable && Object.hasOwn(stable.assets, RECOVERY_SCRIPT)) return stable;
    // An expired beta may supply its standalone exporter even without a safe stable, and failing that an older stable
    // that has one. Withdrawn assets never may.
    return safe(latestBeta, betaBuilds)
      ?? newest(stableBuilds.values(), (build) => !withdrawn(build) && Object.hasOwn(build.assets, RECOVERY_SCRIPT));
  };
  const activeBeta = () => {
    const build = safe(latestBeta, betaBuilds);
    return build && !retired(build) ? build : undefined;
  };

  function promote(tag) {
    checkArchive(archive);
    const [, major, minorVersion, patch, sequence] = tagParts(tag);
    const beta = sequence !== undefined;
    if (beta && !withBeta) throw new Error("Beta tags require serve-channels");
    const builds = beta ? betaBuilds : stableBuilds;
    const version = tag.slice(1);
    if (builds.has(version)) throw new Error(`Tag already selected: ${tag}`);
    const channel = beta ? "beta" : "staging";
    const blockedAtStartup = hasReceipt(tag);
    let release;
    try {
      release = admittedRelease(archive, tag, channel);
    } catch (error) {
      // The receipt already refuses this build, so its damaged records must not stop the healthy ones from starting.
      if (!blockedAtStartup) throw error;
      console.error(`Withdrawn release ${tag} has unreadable records:`, error.message);
    }
    // Without records there is no asset list; such a build refuses every one of its addresses.
    const { digest, root, assets } = release ?? { digest: withdrawnDigest(archive, tag) };
    // Retain verified metadata for refusal pages, Help and beta expiry even when damage prompted withdrawal.
    if (!blockedAtStartup) {
      if (beta) requireRecovery(assets);
      verifyAssets(root, assets);
    }
    if (assets && assets[LAYOUT_MARKER] !== sha256(LAYOUT_CAPABILITY)) {
      throw new Error("Release does not support version-prefixed staging layout with online launch checks");
    }

    const minor = beta ? undefined : `/${major}.${minorVersion}/`;
    const prefix = `/builds/${version}`;
    const record = {
      tag, version, channel, minor, digest, available: !blockedAtStartup,
      editor: prefix + EDITOR_PATH,
      player: { entry: prefix + PLAYER, script: `${prefix}/${SCRIPT}`, sha256: assets?.[SCRIPT] },
      docs: { snapshot: `fixture-${tag}`, href: `/help/${tag}/` },
    };
    const parts = [BigInt(major), BigInt(minorVersion), BigInt(patch)];
    if (beta) parts.push(BigInt(sequence));
    const build = { record, json: JSON.stringify(record), parts, prefix, root, assets, blockedAtStartup };

    // A blocked record participates in version ordering, but can never serve executable assets.
    builds.set(version, build);
    if (beta) {
      if (newer(build, latestBeta)) latestBeta = build;
      return record.editor;
    }
    if (newer(build, pins.get(minor))) pins.set(minor, build);
    if (newer(build, latestStable)) latestStable = build;
    return minor;
  }

  if (withBeta && tagParts(tag)[4] !== undefined) throw new Error("The first tag must be a stable staging tag");
  const minor = promote(tag);
  for (const extra of moreTags) promote(extra);

  function openChannel(beta, builds) {
    function serve(request, response) {
      response.setHeader("cache-control", "no-store");
      response.setHeader("x-content-type-options", "nosniff");
      response.setHeader("referrer-policy", "no-referrer");
      if (!["GET", "HEAD"].includes(request.method)) return response.writeHead(405, { allow: "GET, HEAD" }).end();
      const query = request.url.indexOf("?");
      const rawPath = query === -1 ? request.url : request.url.slice(0, query);
      let path;
      try {
        // Do not normalize dot segments: requests into one exact build must never resolve into another.
        path = decodeURIComponent(rawPath);
      } catch {
        return response.writeHead(400).end();
      }
      const metadata = path.endsWith("/release.json");
      const route = metadata ? path.slice(0, -"release.json".length) : path;
      const preferred = route === "/" ? latestStable : pins.get(route);
      const json = (body) => response.writeHead(200, { "content-type": "application/json" }).end(body);
      const stableLink = () => activeStable() && (beta ? `${loopbackOrigin(server)}/` : "/");
      if (!beta && preferred) {
        const selected = route === "/" ? activeStable() : safe(preferred, stableBuilds, route);
        if (metadata) {
          if (!selected) return json(JSON.stringify({ ...preferred.record, available: false }));
          return json(selected === preferred ? selected.json : JSON.stringify({ ...selected.record, fallback: true }));
        }
        if (!selected) return unavailable(response, route === "/" ? "Stable" : `Editor ${route.slice(1, -1)}`, stableLink(), false);
        return response.writeHead(302, { location: selected.record.editor }).end();
      }
      if (beta && path === "/release.json") {
        const selected = activeBeta();
        if (selected) return json(selected.json);
      }
      if (beta && path === "/recover.js") {
        const source = recoverySource();
        if (!source) return response.writeHead(410).end();
        return serveAsset(request, response, RECOVERY_SCRIPT, join(source.root, RECOVERY_SCRIPT));
      }

      const help = /^\/help\/v([^/]+)\/$/.exec(path);
      if (help && builds.has(help[1])) {
        return response.writeHead(200, { "content-type": "text/plain; charset=utf-8" }).end(`Help fixture for ${help[1]}`);
      }

      const exact = /^\/builds\/([^/]+)\/(.+)$/s.exec(path);
      const build = exact && builds.get(exact[1]);
      if (!build) return response.writeHead(404).end();
      const relative = exact[2];
      const disabled = withdrawn(build);
      if (relative === "release.json") {
        return json(disabled || (beta && retired(build)) ? JSON.stringify({ ...build.record, available: false }) : build.json);
      }
      if (build.assets && !Object.hasOwn(build.assets, relative)) return response.writeHead(404).end();
      if (disabled) {
        if (path === build.record.editor || path === build.record.player.entry) {
          return unavailable(response, `Editor ${build.record.version}`, stableLink(), beta && recoverySource());
        }
        return response.writeHead(410).end();
      }
      if (path === build.record.editor) {
        if (rawPath !== path) return response.writeHead(404).end();
        if (beta && retired(build)) return retiredEditor(response, build.record.version, activeStable() && loopbackOrigin(server));
      }
      if (relative === "LICENSE" || relative === "THIRD_PARTY_NOTICES") {
        return response.writeHead(200, { "content-type": "text/plain; charset=utf-8" }).end(readFileSync(join(build.root, relative)));
      }
      serveAsset(request, response, relative, join(build.root, relative), null, build.prefix);
    }
    return createServer((request, response) => {
      try {
        serve(request, response);
      } catch (error) {
        // Never turn an unreadable withdrawal state into permission to serve.
        if (!error.code) throw error;
        console.error("Staging archive unavailable:", error.message);
        response.writeHead(503).end();
      }
    });
  }

  const server = openChannel(false, stableBuilds);
  const betaServer = withBeta ? openChannel(true, betaBuilds) : undefined;
  return { server, minor, promote, betaServer, activeBeta };
}

export async function stage(archive, tag, ...moreTags) {
  const { server, minor, promote } = prepareStage(archive, tag, moreTags, false);
  return { server, minor, promote };
}

export async function stageChannels(archive, stableTag, ...moreTags) {
  const { server, minor, promote, betaServer } = prepareStage(archive, stableTag, moreTags, true);
  return { server, minor, promote, betaServer };
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  const [, , command, archive, key, out] = process.argv;
  if (command === "publish") console.log(publish(resolve("dist/web-release"), archive, key));
  else if (command === "restore") restore(archive, key, out);
  else if (command === "withdraw") console.log(JSON.stringify(withdraw(archive, key, out)));
  else if (command === "serve" || command === "serve-channels") {
    const { server, minor, promote, betaServer, activeBeta } = prepareStage(archive, key, process.argv.slice(5), command === "serve-channels");
    await Promise.all((betaServer ? [server, betaServer] : [server]).map((listener) => once(listener.listen(0, LOOPBACK), "listening")));
    console.log(loopbackOrigin(server) + minor);
    if (betaServer) console.log(loopbackOrigin(betaServer) + (activeBeta()?.record.editor ?? ""));
    createInterface({ input: process.stdin, crlfDelay: Infinity }).on("line", (line) => {
      const tag = line.trim();
      try {
        promote(tag);
        console.log(`Selected ${tag}`);
      } catch (error) {
        console.log(`Refused ${tag}: ${error.message}`);
      }
    });
  } else throw new Error("Expected publish, restore, withdraw, serve or serve-channels; see docs/web-editor-staging.md");
}
