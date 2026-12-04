import { readFileSync } from "node:fs";
import { extname, posix, resolve } from "node:path";

export const APPLE_PROOF_ASSET_PATHS = Object.freeze([
  "index.html",
  "apps/mobile/apple-host-audio-proof-bootstrap.js",
  "apps/mobile/apple-host-audio-proof.json",
  "apps/mobile/audio-worklet.js",
  "apps/mobile/audio-worklet.provenance.json",
  "apps/mobile/player-mobile.js",
  "apps/mobile/player-mobile.original.js",
  "public/demo.tpk",
]);

const proofAssetPathKeys = new Set(APPLE_PROOF_ASSET_PATHS.map((path) => canonicalPath(path)));
const contentTypes = new Map([
  [".html", "text/html; charset=utf-8"], [".js", "text/javascript; charset=utf-8"],
  [".mjs", "text/javascript; charset=utf-8"], [".json", "application/json; charset=utf-8"],
  [".wasm", "application/wasm"], [".tpk", "application/octet-stream"],
]);

function canonicalPath(path) {
  return posix.normalize(path.replaceAll("\\", "/")).replace(/^\/+/, "").toLowerCase();
}

/** Capture every proof-critical resource once; a missing member fails the run before serving begins. */
export function readAppleProofAssetSnapshot(root) {
  const snapshot = new Map();
  for (const relativePath of APPLE_PROOF_ASSET_PATHS) {
    try {
      snapshot.set(canonicalPath(relativePath), readFileSync(resolve(root, relativePath)));
    } catch (error) {
      if (error?.code === "ENOENT") {
        throw new Error(`proof-critical asset is missing from the run snapshot: ${relativePath}`, { cause: error });
      }
      throw error;
    }
  }
  return snapshot;
}

/** Serve a captured proof resource, returning false only for ordinary non-proof assets. */
export function serveAppleProofSnapshotAsset(response, relativePath, snapshot) {
  const key = canonicalPath(relativePath);
  if (!proofAssetPathKeys.has(key)) return false;
  const bytes = snapshot.get(key);
  if (bytes === undefined) throw new Error(`proof-critical asset was not captured: ${key}`);
  response.writeHead(200, {
    "Content-Type": contentTypes.get(extname(key)) ?? "application/octet-stream",
    "Cache-Control": "no-store",
    "Content-Length": bytes.byteLength,
    "X-TKR-Proof-Delivery": "run-snapshot",
  });
  response.end(bytes);
  return true;
}
