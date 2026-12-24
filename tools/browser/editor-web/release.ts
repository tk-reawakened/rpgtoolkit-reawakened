import type { CommandRegistry } from "@tk-reawakened/editor-model";
import { editorUpdateCheckIntervalMs } from "./update-lifecycle.ts";

// The shell's own address, not a mutable selector or network request, identifies an installed/offline build.
const stableVersion = /^(?:0|[1-9]\d*)\.(?:0|[1-9]\d*)\.(?:0|[1-9]\d*)$/;
export function runningVersion(path: string): string | undefined {
  const version = /^\/builds\/([^/]+)\/tools\/browser\/editor-web\/index\.html$/.exec(path)?.[1];
  return version !== undefined && stableVersion.test(version) ? version : undefined;
}

function newerStable(record: unknown, running: string): string | null {
  if (typeof record !== "object" || record === null || !("available" in record) || record.available !== true
    || !("version" in record) || typeof record.version !== "string" || !stableVersion.test(record.version)) return null;
  const current = running.split(".");
  for (const [i, part] of record.version.split(".").entries()) {
    if (part !== current[i]) return BigInt(part) > BigInt(current[i]!) ? record.version : null;
  }
  return null;
}

/** Stable and preview channels can offer a new tab without invoking the worker's replace-this-shell action. */
export function releaseInvitation(badge: HTMLElement, commands: CommandRegistry, destination: string) {
  const notice = document.createElement("span");
  notice.setAttribute("aria-live", "polite");
  badge.append(notice);
  let unregister: (() => void) | undefined;
  let offered: string | null = null;
  return (label: string | null): void => {
    if (offered === label) return;
    offered = label;
    unregister?.();
    notice.replaceChildren();
    if (label === null) return;
    const id = "help.openNewerEditor";
    const description = "Open the newer editor in another tab. Your work stays in this tab.";
    unregister = commands.register({ id, category: "Help", label, description,
      run: () => { window.open(destination, "_blank", "noopener,noreferrer"); },
    });
    const button = document.createElement("button");
    button.type = "button";
    button.textContent = label;
    button.title = description;
    button.addEventListener("click", () => { commands.execute(id); });
    notice.append(" · ", button);
  };
}

export function showRelease(version: string, commands: CommandRegistry): void {
  const badge = document.getElementById("build-badge")!;
  badge.textContent = `Editor ${version}`;
  const offer = releaseInvitation(badge, commands, "/");
  let checking = false;
  async function check(): Promise<void> {
    if (checking || document.hidden) return;
    checking = true;
    let latest: string | null = null;
    try {
      const response = await fetch("/release.json", { cache: "no-store", signal: AbortSignal.timeout(10_000) });
      if (response.ok) latest = newerStable(await response.json(), version);
    } catch (error) {
      // An installed shell can start without a network or while deployment metadata is unavailable.
      if (!(error instanceof TypeError || error instanceof SyntaxError || error instanceof DOMException)) throw error;
    } finally {
      checking = false;
    }
    // Always resolve the current selector on click; never navigate to an address taken from the response.
    offer(latest === null ? null : `Open stable ${latest} in a new tab`);
  }
  window.addEventListener("online", check);
  window.addEventListener("focus", check);
  document.addEventListener("visibilitychange", check);
  window.setInterval(check, editorUpdateCheckIntervalMs);
  void check();
}
