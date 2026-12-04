function describeBytes(bytes: number): string {
  const mib = 1024 * 1024;
  return bytes % mib === 0 ? `${bytes / mib} MiB` : `${bytes} bytes`;
}

/** Internal staged-input budget; path keys are already canonicalized by the caller. */
export function createArtworkSourcePreviewBudget(totalLimitBytes: number, fileLimitBytes: number) {
  let consumedBytes = 0;
  const stagedPaths = new Set<string>();
  const remainingBytes = (): number => totalLimitBytes - consumedBytes;
  const totalLimitError = (): Error => new Error(`Artwork image inputs exceed the ${describeBytes(totalLimitBytes)} total encoded preview budget (managed and ordinary images).`);
  const fileLimitError = (path: string): Error => new Error(`Artwork image ${path} exceeds the per-image ${describeBytes(fileLimitBytes)} encoded preview limit.`);
  return {
    get consumedBytes(): number { return consumedBytes; },
    get remainingBytes(): number { return remainingBytes(); },
    get nextReadLimit(): number { return Math.min(fileLimitBytes, remainingBytes()); },
    record(pathKey: string, path: string, bytes: number): boolean {
      if (stagedPaths.has(pathKey)) return false;
      if (bytes > remainingBytes()) throw totalLimitError();
      if (bytes > fileLimitBytes) throw fileLimitError(path);
      stagedPaths.add(pathKey);
      consumedBytes += bytes;
      return true;
    },
    boundedReadError(path: string): Error {
      return remainingBytes() < fileLimitBytes ? totalLimitError() : fileLimitError(path);
    },
    totalLimitError,
  };
}
