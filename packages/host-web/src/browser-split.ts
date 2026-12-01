export interface BrowserSplitSnapshot {
  /** The live mounted view identity. A newly mounted view always receives a new key. */
  readonly viewKey: string;
  readonly documentKey: string;
}

/** Host-local state for the optional second browser editor pane; it never owns or mutates a document. */
export interface BrowserSplitState {
  getSnapshot(): BrowserSplitSnapshot | null;
  subscribe(listener: () => void): () => void;
  open(documentKey: string): BrowserSplitSnapshot;
  close(): void;
}

export function createBrowserSplitState(): BrowserSplitState {
  const listeners = new Set<() => void>();
  let snapshot: BrowserSplitSnapshot | null = null;
  let nextViewId = 1;
  const publish = (): void => { for (const listener of [...listeners]) listener(); };
  return {
    getSnapshot: () => snapshot,
    subscribe(listener) { listeners.add(listener); return () => void listeners.delete(listener); },
    open(documentKey) {
      snapshot = { viewKey: `browser-pane:${nextViewId++}`, documentKey };
      publish();
      return snapshot;
    },
    close() {
      if (snapshot === null) return;
      snapshot = null;
      publish();
    },
  };
}
