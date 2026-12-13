import type { CommandRegistry, WorkbenchCommand } from "@tk-reawakened/editor-model";

/**
 * How many recent menu publications a native menu click may name. The host builds its visible menu from the last
 * publication it received, so a click can name a revision the page has already replaced while the newer one is still
 * on its way to the host (#5073).
 */
export const NATIVE_MENU_RECENT_PUBLICATIONS = 16;

/** The commands of the page's recent native menu publications, by revision, oldest first. */
export interface PublishedNativeMenus {
  record(revision: number, commands: ReadonlyMap<string, WorkbenchCommand>): void;
  get(revision: number): ReadonlyMap<string, WorkbenchCommand> | undefined;
}

export function createPublishedNativeMenus(limit = NATIVE_MENU_RECENT_PUBLICATIONS): PublishedNativeMenus {
  const published = new Map<number, ReadonlyMap<string, WorkbenchCommand>>();
  return {
    record(revision, commands) {
      published.set(revision, commands);
      for (const old of published.keys()) {
        if (published.size <= limit) break;
        published.delete(old);
      }
    },
    get: (revision) => published.get(revision),
  };
}

/**
 * The command a native menu click may run: the exact command object published in the revision the click names, while
 * the registry still holds that same object and it is enabled. A command rebound since (another view, document or
 * project) is a different object, so a click from an older menu never retargets it.
 */
export function resolvePublishedNativeMenuCommand(
  id: string,
  revision: number,
  published: PublishedNativeMenus,
  registry: CommandRegistry,
): WorkbenchCommand | null {
  const command = published.get(revision)?.get(id);
  if (command === undefined) return null;
  const current = registry.getCommand(id);
  return current === command && current.disabled !== true ? current : null;
}
