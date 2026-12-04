export interface NativeArtworkSourceInitialization<Session, Snapshot> {
  readonly session: Session;
  readonly snapshot: Snapshot | null;
  readonly revision: number;
}

/** Resolve asynchronous session ownership before taking the synchronous document snapshot/version pair. */
export async function initializeNativeArtworkSource<Session, Snapshot>(
  lookupSession: () => Promise<Session>,
  isCurrent: () => boolean,
  capture: () => { readonly snapshot: Snapshot | null; readonly revision: number },
): Promise<NativeArtworkSourceInitialization<Session, Snapshot> | null> {
  const session = await lookupSession();
  if (!isCurrent()) return null;
  const { snapshot, revision } = capture();
  return { session, snapshot, revision };
}
