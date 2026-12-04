import type { ProjectLayoutOwner } from "@tk-reawakened/editor-model";

const resolvers = new WeakMap<object, (path: string) => Promise<ProjectLayoutOwner | null>>();

/** Register the workbench's declared-project resolver for host operations that outlive a view callback. */
export function registerDeclaredProjectOwnerResolver(
  project: object,
  resolve: (path: string) => Promise<ProjectLayoutOwner | null>,
): void {
  resolvers.set(project, resolve);
}

/** Resolve a path through the active workbench's declared-game inventory; no path-shape fallback is authority. */
export async function declaredProjectOwnerForPath(project: object, path: string): Promise<ProjectLayoutOwner | null> {
  return await resolvers.get(project)?.(path) ?? null;
}
