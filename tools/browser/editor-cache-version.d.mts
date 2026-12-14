import type { Buffer } from "node:buffer";

export function editorCacheVersion(
  shellPaths: string[],
  readShellAsset: (path: string) => Buffer,
  workerTemplate: Buffer,
): string;
