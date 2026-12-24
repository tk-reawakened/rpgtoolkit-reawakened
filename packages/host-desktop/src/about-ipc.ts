import { platformError, platformOk, type PlatformResult } from "@tk-reawakened/platform-services";

import { isAllowedAboutLink } from "./security.ts";
import { isAllowedSpecLink } from "./help-links.ts";

export interface AboutIpcDependencies<Event> {
  readonly isTrusted: (event: Event) => boolean;
  readonly getVersion: () => string;
  readonly openExternal: (url: string) => Promise<void>;
}

/** Keep About IPC authorization and its side effect in one testable boundary. */
export function createAboutIpcHandlers<Event>(dependencies: AboutIpcDependencies<Event>): {
  readonly version: (event: Event) => PlatformResult<string>;
  readonly openLink: (event: Event, value: unknown) => Promise<PlatformResult<void>>;
} {
  const refused = (): PlatformResult<never> => platformError("permission-denied", "The request did not come from the editor.");

  return {
    version(event) {
      if (!dependencies.isTrusted(event)) return refused();
      return platformOk(dependencies.getVersion());
    },
    async openLink(event, value) {
      if (!dependencies.isTrusted(event)) return refused();
      if (!isAllowedAboutLink(value) && !isAllowedSpecLink(value)) return platformError("invalid-request", "That external link is not approved.");
      try {
        await dependencies.openExternal(value);
        return platformOk(undefined);
      } catch {
        return platformError("unavailable", "The About link could not be opened.");
      }
    },
  };
}
