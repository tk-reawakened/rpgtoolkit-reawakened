import type { RunStatus } from "@tk-reawakened/platform-services";

/** What VS Code's status bar says about a run. */
export function runStatusText(status: RunStatus, label: string): string {
  switch (status.state) {
    case "running": return `$(play) ${label} tick ${status.tick}`;
    case "paused": return "$(debug-pause) Paused · Click the game";
    case "stalled": return `$(loading~spin) Waiting for ${status.stalledOn ?? "an asset"}`;
    case "ended": return "$(check) Run ended";
    case "failed": return "$(error) Run failed";
    default: return "$(play) Starting run";
  }
}
