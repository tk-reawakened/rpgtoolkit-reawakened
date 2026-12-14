import { createHash } from "node:crypto";

/**
 * Fingerprint every input that can change the editor's versioned shell cache.
 * The worker template is supplied before build-time constants are injected, so
 * its own versioned output cannot recursively affect the fingerprint.
 *
 * @param {string[]} shellPaths
 * @param {(path: string) => Buffer} readShellAsset
 * @param {Buffer} workerTemplate
 */
export function editorCacheVersion(shellPaths, readShellAsset, workerTemplate) {
  const hash = createHash("sha256");
  for (const path of shellPaths) {
    hash.update(path);
    hash.update(readShellAsset(path));
  }
  hash.update("worker.js");
  hash.update(workerTemplate);
  return hash.digest("hex").slice(0, 16);
}
