// The deferred content payload: files a released pack is too large to embed in the editor's startup bundle.
// `tools/content/generate.mjs` writes `content/payload-index.json`; every host build copies the named pack files to its
// own payload root with `copyPayloads`, and its runtime reads them on demand through the catalog's `readDeferred`.
//
//   copyPayloads(root, destination)  → asset names, verified against the index before they are written
import { createHash } from "node:crypto";
import { copyFileSync, existsSync, mkdirSync, readFileSync, readdirSync, rmSync, statSync } from "node:fs";
import { dirname, join } from "node:path";

export const PAYLOAD_INDEX_PATH = "content/payload-index.json";
export const PAYLOAD_SCHEMA = "tkr.content-payload-index";

const sha256 = (bytes) => createHash("sha256").update(bytes).digest("hex");

/** The generated payload index, checked for its shape so a host cannot copy from a stale or hand-edited file. */
export function readPayloadIndex(root) {
  const path = join(root, PAYLOAD_INDEX_PATH);
  const parsed = JSON.parse(readFileSync(path, "utf8"));
  if (parsed?.schema !== PAYLOAD_SCHEMA || parsed.schemaVersion !== 1 || !Array.isArray(parsed.files)) {
    throw new Error(`${PAYLOAD_INDEX_PATH} is not a ${PAYLOAD_SCHEMA} version 1 file; run node tools/content/generate.mjs`);
  }
  for (const entry of parsed.files) {
    if (typeof entry.pack !== "string" || typeof entry.path !== "string" || typeof entry.asset !== "string" || !Number.isSafeInteger(entry.bytes) || !/^[0-9a-f]{64}$/.test(entry.sha256)) {
      throw new Error(`${PAYLOAD_INDEX_PATH} has an invalid entry: ${JSON.stringify(entry)}`);
    }
    const parts = [...entry.pack.split("/"), ...entry.path.split("/")];
    if (entry.pack === "" || entry.path === "" || parts.some((part) => part === "" || part === "." || part === ".." || part.includes("\\")) || entry.path.startsWith("/") || entry.asset !== `${entry.pack}/${entry.path}`) {
      throw new Error(`${PAYLOAD_INDEX_PATH} has an unsafe entry: ${JSON.stringify(entry)}`);
    }
  }
  return parsed;
}

/** The committed directory of a pack id, found from the manifests (a pack id need not match its folder name). */
function packDirectory(root, packId) {
  for (const group of readdirSync(join(root, "content"), { withFileTypes: true })) {
    if (!group.isDirectory()) continue;
    for (const pack of readdirSync(join(root, "content", group.name), { withFileTypes: true })) {
      if (!pack.isDirectory()) continue;
      const manifest = join(root, "content", group.name, pack.name, "pack.json");
      if (!existsSync(manifest)) continue;
      try {
        if (JSON.parse(readFileSync(manifest, "utf8")).id === packId) return join(root, "content", group.name, pack.name);
      } catch {
        // A malformed manifest is the generator's problem; skip it here.
      }
    }
  }
  throw new Error(`the payload index names pack ${packId}, which is not under content/`);
}

/** The committed pack file a payload entry comes from. */
export function payloadSourcePath(root, entry) {
  return join(packDirectory(root, entry.pack), "files", ...entry.path.split("/"));
}

/**
 * Copy every deferred file to `destination/<asset>`, checking size and SHA-256 first. A missing, short or changed source
 * stops the build rather than shipping a payload that would fail installation later. Returns the copied asset names.
 */
export function copyPayloads(root, destination) {
  const index = readPayloadIndex(root);
  const copied = [];
  for (const entry of index.files) {
    const source = payloadSourcePath(root, entry);
    const stat = statSync(source);
    if (!stat.isFile() || stat.size !== entry.bytes) throw new Error(`${entry.pack}/${entry.path} is not the ${entry.bytes}-byte file the payload index records`);
    if (sha256(readFileSync(source)) !== entry.sha256) throw new Error(`${entry.pack}/${entry.path} does not match the SHA-256 the payload index records`);
    const target = join(destination, ...entry.asset.split("/"));
    mkdirSync(dirname(target), { recursive: true });
    copyFileSync(source, target);
    // Read the copy back: a source that changed between the hash and the copy must not ship.
    const written = readFileSync(target);
    if (written.byteLength !== entry.bytes || sha256(written) !== entry.sha256) {
      rmSync(target, { force: true });
      throw new Error(`${entry.pack}/${entry.path} changed while it was copied; remove it and run the build again`);
    }
    copied.push(entry.asset);
  }
  return copied;
}
