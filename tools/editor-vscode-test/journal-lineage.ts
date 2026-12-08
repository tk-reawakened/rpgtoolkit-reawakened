export interface JournalEdge {
  readonly id: string;
  readonly parent: string | null;
}

/** Follow persisted immutable metadata, not append notifications that can be lost on reload. */
export function isJournalDescendant(id: string, ancestor: string, edges: readonly JournalEdge[]): boolean {
  const parents = new Map(edges.map((edge) => [edge.id, edge.parent]));
  const seen = new Set<string>();
  let current: string | null | undefined = id;
  while (current !== null && current !== undefined && !seen.has(current)) {
    if (current === ancestor) return true;
    seen.add(current);
    current = parents.get(current);
  }
  return false;
}
