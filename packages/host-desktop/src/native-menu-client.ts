import type { NativeMenuService, NativeMenuSnapshot } from "@tk-reawakened/platform-services";

import type { NativeMenuBridge, NativeMenuInvocation } from "./native-menu-ipc.ts";

let nextHostRevision = 0;

export function createNativeMenuService(bridge: NativeMenuBridge): NativeMenuService {
  let latest: { readonly host: number; readonly local: number } | null = null;
  return {
    publish(snapshot: NativeMenuSnapshot) {
      const revision = ++nextHostRevision;
      latest = { host: revision, local: snapshot.revision };
      bridge.publish({ ...snapshot, revision });
    },
    onCommand(listener) {
      return bridge.onCommand((invocation: NativeMenuInvocation) => {
        if (latest?.host === invocation.revision) listener({ id: invocation.id, revision: latest.local });
      });
    },
  };
}
