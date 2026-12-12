import type { CommandRegistry, WorkbenchCommand } from "@tk-reawakened/editor-model";

export function resolvePublishedNativeMenuCommand(
  id: string,
  revision: number,
  publishedRevision: number,
  publishedCommands: ReadonlyMap<string, WorkbenchCommand>,
  registry: CommandRegistry,
): WorkbenchCommand | null {
  if (revision !== publishedRevision) return null;
  const published = publishedCommands.get(id);
  if (published === undefined) return null;
  const current = registry.getCommand(id);
  return current === published && current.disabled !== true ? current : null;
}
