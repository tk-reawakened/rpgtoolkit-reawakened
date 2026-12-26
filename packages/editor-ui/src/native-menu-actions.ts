import type { CommandRegistry, WorkbenchCommand } from "@tk-reawakened/editor-model";

/** Whether two commands read the same: every field but `run`. */
function sameFields(left: WorkbenchCommand, right: WorkbenchCommand): boolean {
  return (Object.keys(right) as (keyof WorkbenchCommand)[]).every((field) => field === "run" || left[field] === right[field])
    && Object.keys(left).length === Object.keys(right).length;
}

/**
 * The command bar's own commands, one object per id for as long as its fields and what it acts on stay the same. A bar
 * that rebuilds its registry then registers the object it published before, so a native menu click published just
 * before still names it (#5419). `target` lists everything the command's `run` reaches; when any of it changes the new
 * object is kept, and a click from an older menu is refused rather than retargeted.
 */
export function createKeptCommands(): (command: WorkbenchCommand, target: readonly unknown[]) => WorkbenchCommand {
  const kept = new Map<string, { readonly command: WorkbenchCommand; readonly target: readonly unknown[] }>();
  return (command, target) => {
    const earlier = kept.get(command.id);
    if (earlier !== undefined && earlier.target.length === target.length
      && earlier.target.every((value, at) => value === target[at]) && sameFields(earlier.command, command)) return earlier.command;
    kept.set(command.id, { command, target });
    return command;
  };
}

/**
 * The command bar's copy of a command another registry offers, run through that registry. One copy per offered
 * command: a bar that rebuilds its own registry, as opening a project does, then binds the same object, and a native
 * menu click published just before still names it (#5263). A command its source replaced, or one whose fields have
 * since changed, gets a new copy, so a click from an older menu never retargets it.
 */
export function createForwardedCommands(): (source: CommandRegistry, offered: WorkbenchCommand) => WorkbenchCommand {
  const copies = new WeakMap<WorkbenchCommand, { readonly source: CommandRegistry; readonly copy: WorkbenchCommand }>();
  return (source, offered) => {
    const id = offered.id;
    const copy: WorkbenchCommand = { ...offered, run: () => { source.execute(id); } };
    const earlier = copies.get(offered);
    if (earlier !== undefined && earlier.source === source && sameFields(earlier.copy, copy)) return earlier.copy;
    copies.set(offered, { source, copy });
    return copy;
  };
}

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
