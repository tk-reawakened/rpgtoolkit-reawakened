import type { CommandRegistry } from "@tk-reawakened/editor-model";
import { editorUpdateCheckIntervalMs } from "./update-lifecycle.ts";

const buildVersion = /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)(?:-beta\.([1-9]\d*))?$/;

function editorBuildPath(version: string): string {
  return `/builds/${version}/tools/browser/editor-web/index.html`;
}

export function isBetaVersion(version: string | undefined): boolean {
  return version !== undefined && buildVersion.exec(version)?.[4] !== undefined;
}

// The shell's own address, not a mutable selector or network request, identifies the running build.
export function runningVersion(path: string): string | undefined {
  const version = /^\/builds\/([^/]+)\//.exec(path)?.[1];
  return version !== undefined && buildVersion.test(version) && path === editorBuildPath(version) ? version : undefined;
}

type ReleaseOffer = { readonly label: string; readonly destination: string };

function isNewerVersion(candidate: RegExpExecArray, running: RegExpExecArray): boolean {
  // Both versions are in the same channel, so either both matches have a beta ordinal or neither does.
  for (let i = 1; i < candidate.length; i++) {
    if (candidate[i] !== running[i]) return BigInt(candidate[i]!) > BigInt(running[i]!);
  }
  return false;
}

function newerRelease(record: unknown, running: RegExpExecArray): ReleaseOffer | null {
  if (typeof record !== "object" || record === null || !("available" in record) || record.available !== true
    || !("version" in record) || typeof record.version !== "string") return null;
  const beta = running[4] !== undefined;
  const candidate = buildVersion.exec(record.version);
  if (candidate === null || (candidate[4] !== undefined) !== beta || !isNewerVersion(candidate, running)) return null;
  if (!beta) {
    // Resolve the current stable selector on click, independent of the metadata's editor address.
    return { label: `Open stable ${record.version} in a new tab`, destination: "/" };
  }
  const destination = editorBuildPath(record.version);
  if (!("channel" in record) || record.channel !== "beta" || !("editor" in record) || record.editor !== destination) return null;
  return { label: `Open beta ${record.version} in a new tab`, destination };
}

/** Stable and beta builds can offer a new tab without invoking the worker's replace-this-shell action. */
export function releaseInvitation(badge: HTMLElement, commands: CommandRegistry) {
  const notice = document.createElement("span");
  notice.setAttribute("aria-live", "polite");
  badge.append(notice);
  let unregister: (() => void) | undefined;
  let offered: ReleaseOffer | null = null;
  return (invitation: ReleaseOffer | null): void => {
    if (offered?.label === invitation?.label && offered?.destination === invitation?.destination) return;
    offered = invitation;
    unregister?.();
    notice.replaceChildren();
    if (invitation === null) return;
    const { label, destination } = invitation;
    const id = "help.openNewerEditor";
    const description = "Open the newer editor in another tab. Your work stays in this tab.";
    unregister = commands.register({ id, category: "Help", label, description,
      run: () => { window.open(new URL(destination, window.location.origin).href, "_blank", "noopener,noreferrer"); },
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
  const offer = releaseInvitation(badge, commands);
  const running = buildVersion.exec(version)!;
  const fallback = document.createElement("span");
  fallback.setAttribute("role", "status");
  badge.append(fallback);
  let checking = false;
  async function check(): Promise<void> {
    if (checking || document.hidden) return;
    checking = true;
    let latest: ReleaseOffer | null = null;
    try {
      const response = await fetch("/release.json", { cache: "no-store", signal: AbortSignal.timeout(10_000) });
      if (response.ok) {
        const record: unknown = await response.json();
        latest = newerRelease(record, running);
        const older = !running[4] && typeof record === "object" && record !== null && "fallback" in record && record.fallback === true
          && "version" in record && record.version === version;
        fallback.textContent = older ? " · A newer stable release was withdrawn." : "";
      }
    } catch (error) {
      // An installed shell can start without a network or while deployment metadata is unavailable.
      if (!(error instanceof TypeError || error instanceof SyntaxError || error instanceof DOMException)) throw error;
    } finally {
      checking = false;
    }
    offer(latest);
  }
  window.addEventListener("online", check);
  window.addEventListener("focus", check);
  document.addEventListener("visibilitychange", check);
  window.setInterval(check, editorUpdateCheckIntervalMs);
  void check();
}
