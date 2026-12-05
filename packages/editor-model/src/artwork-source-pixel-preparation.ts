import type { ReadSignal } from "@tk-reawakened/platform-services";
import type { ArtworkSourceDocument } from "./artwork-source-document.ts";
import { ARTWORK_PIXEL_MAX_RGBA_BYTES, pixelSpanAllocation, type PixelRaster } from "./artwork-source-pixel-raster.ts";

export interface ArtworkPixelPreparationLimits {
  readonly cachedBytes: number;
  readonly borrowedBytes: number;
  readonly workingBytes: number;
}
export const ARTWORK_PIXEL_PREPARATION_LIMITS: ArtworkPixelPreparationLimits = Object.freeze({
  cachedBytes: 2 * ARTWORK_PIXEL_MAX_RGBA_BYTES,
  borrowedBytes: 2 * ARTWORK_PIXEL_MAX_RGBA_BYTES,
  workingBytes: 4 * ARTWORK_PIXEL_MAX_RGBA_BYTES,
});
interface CachedRaster { readonly raster: PixelRaster; users: number }
interface Allocation { readonly bytes: number; references: number }
interface SharedPreparation {
  readonly limits: ArtworkPixelPreparationLimits;
  readonly cache: Map<string, CachedRaster>;
  readonly allocations: Map<object, Allocation>;
  readonly wake: Set<() => void>;
  readonly unsubscribe: () => void;
  revision: number;
  sessions: number;
  cachedBytes: number;
  active: ArtworkPixelPreparationLease | null;
}
const preparations = new WeakMap<ArtworkSourceDocument, SharedPreparation>();

export interface ArtworkPixelPreparationLease {
  readonly borrowedBytes: number;
  readonly workingBytes: number;
  borrow(rasters: Iterable<PixelRaster>): boolean;
  reserveWorking(bytes: number): boolean;
  release(): void;
}
export interface ArtworkPixelPreparationSession {
  cached(key: string): PixelRaster | null;
  retain(key: string, raster: PixelRaster): boolean;
  release(key: string): void;
  tryAcquire(): ArtworkPixelPreparationLease | null;
  acquire(signal: ReadSignal): Promise<ArtworkPixelPreparationLease | null>;
  close(): void;
}

function notify(state: SharedPreparation): void {
  for (const wake of state.wake) wake();
}
function retire(document: ArtworkSourceDocument, state: SharedPreparation): void {
  if (state.sessions !== 0 || state.active !== null) return;
  state.unsubscribe();
  preparations.delete(document);
}
function releaseRaster(state: SharedPreparation, key: string): void {
  const entry = state.cache.get(key);
  if (entry === undefined || --entry.users !== 0) return;
  state.cache.delete(key);
  for (const span of entry.raster.spans.values()) {
    const resource = pixelSpanAllocation(span);
    const allocation = state.allocations.get(resource.identity)!;
    if (--allocation.references !== 0) continue;
    state.cachedBytes -= allocation.bytes;
    state.allocations.delete(resource.identity);
  }
}

/** A document, not a mounted view, owns the single outstanding preparation. */
export function attachArtworkPixelPreparation(
  document: ArtworkSourceDocument,
  limits: ArtworkPixelPreparationLimits = ARTWORK_PIXEL_PREPARATION_LIMITS,
): ArtworkPixelPreparationSession {
  let shared = preparations.get(document);
  if (shared === undefined) {
    const state: SharedPreparation = {
      limits, cache: new Map(), allocations: new Map(), wake: new Set(),
      revision: document.editRevision, sessions: 0, cachedBytes: 0, active: null,
      unsubscribe: document.subscribe(() => {
        if (state.revision === document.editRevision) return;
        state.revision = document.editRevision;
        state.cache.clear();
        state.allocations.clear();
        state.cachedBytes = 0;
      }),
    };
    preparations.set(document, state);
    shared = state;
  }
  const state = shared;
  state.sessions += 1;
  const retained = new Map<string, number>();
  const waiting = new Set<() => void>();
  let closed = false;
  const session: ArtworkPixelPreparationSession = {
    cached(key) { return closed ? null : state.cache.get(key)?.raster ?? null; },
    retain(key, raster) {
      if (closed) return false;
      const previous = retained.get(key);
      if (previous === state.revision) return state.cache.get(key)?.raster === raster;
      retained.delete(key);
      let entry = state.cache.get(key);
      if (entry !== undefined) {
        if (entry.raster !== raster) return false;
        entry.users += 1;
      } else {
        const additions = new Map<object, Allocation>();
        let bytes = 0;
        for (const span of raster.spans.values()) {
          const resource = pixelSpanAllocation(span);
          const prior = additions.get(resource.identity);
          if (prior !== undefined) { prior.references += 1; continue; }
          additions.set(resource.identity, { bytes: resource.byteLength, references: 1 });
          if (!state.allocations.has(resource.identity)) bytes += resource.byteLength;
        }
        if (state.cachedBytes + bytes > state.limits.cachedBytes) return false;
        for (const [identity, allocation] of additions) {
          const prior = state.allocations.get(identity);
          if (prior === undefined) state.allocations.set(identity, allocation);
          else prior.references += allocation.references;
        }
        state.cachedBytes += bytes;
        entry = { raster, users: 1 };
        state.cache.set(key, entry);
      }
      retained.set(key, state.revision);
      return true;
    },
    release(key) {
      const entry = retained.get(key);
      retained.delete(key);
      if (entry === state.revision) releaseRaster(state, key);
    },
    tryAcquire() {
      if (closed || state.active !== null) return null;
      let released = false;
      let borrowedBytes = 0;
      let workingBytes = 0;
      const lease: ArtworkPixelPreparationLease = {
        get borrowedBytes() { return borrowedBytes; },
        get workingBytes() { return workingBytes; },
        borrow(rasters) {
          if (released) return false;
          const seen = new Set<object>();
          let bytes = 0;
          for (const raster of rasters) for (const span of raster.spans.values()) {
            const resource = pixelSpanAllocation(span);
            if (seen.has(resource.identity)) continue;
            seen.add(resource.identity);
            bytes += resource.byteLength;
            if (bytes > state.limits.borrowedBytes) return false;
          }
          borrowedBytes = Math.max(borrowedBytes, bytes);
          return true;
        },
        reserveWorking(bytes) {
          if (released || !Number.isSafeInteger(bytes) || bytes < 0 || bytes > state.limits.workingBytes) return false;
          workingBytes = Math.max(workingBytes, bytes);
          return true;
        },
        release() {
          if (released) return;
          released = true;
          state.active = null;
          notify(state);
          retire(document, state);
        },
      };
      state.active = lease;
      return lease;
    },
    async acquire(signal) {
      while (!closed && !signal.aborted) {
        const lease = session.tryAcquire();
        if (lease !== null) return lease;
        await new Promise<void>((resolve) => {
          const wake = (): void => {
            state.wake.delete(wake);
            waiting.delete(wake);
            signal.removeEventListener("abort", wake);
            resolve();
          };
          state.wake.add(wake);
          waiting.add(wake);
          signal.addEventListener("abort", wake);
        });
      }
      return null;
    },
    close() {
      if (closed) return;
      closed = true;
      for (const key of retained.keys()) session.release(key);
      for (const wake of waiting) wake();
      state.sessions -= 1;
      retire(document, state);
    },
  };
  return session;
}

/** Internal diagnostics for the same admission accounting used by production preparations. */
export function artworkPixelPreparationUsage(document: ArtworkSourceDocument): {
  readonly active: boolean; readonly cachedBytes: number; readonly borrowedBytes: number; readonly workingBytes: number;
} {
  const state = preparations.get(document);
  return {
    active: state !== undefined && state.active !== null,
    cachedBytes: state?.cachedBytes ?? 0,
    borrowedBytes: state?.active?.borrowedBytes ?? 0,
    workingBytes: state?.active?.workingBytes ?? 0,
  };
}
