import type { NativeMenuService, NativeMenuSnapshot } from "@tk-reawakened/platform-services";

import type { NativeMenuBridge, NativeMenuInvocation } from "./native-menu-ipc.ts";

let nextHostRevision = 0;

export interface ManagedNativeMenuService extends NativeMenuService {
  activate(): void;
  deactivate(): void;
}

export function createNativeMenuService(bridge: NativeMenuBridge, initiallyActive = true): ManagedNativeMenuService {
  let active = initiallyActive;
  let latest: { readonly host: number; readonly local: number } | null = null;
  let pending: NativeMenuSnapshot | null = null;

  const publish = (snapshot: NativeMenuSnapshot): void => {
    const revision = ++nextHostRevision;
    latest = { host: revision, local: snapshot.revision };
    bridge.publish({ ...snapshot, revision });
  };

  return {
    activate() {
      if (active) return;
      active = true;
      const snapshot = pending;
      pending = null;
      if (snapshot !== null) publish(snapshot);
    },
    deactivate() {
      if (!active) {
        pending = null;
        latest = null;
        return;
      }
      active = false;
      pending = null;
      latest = null;
      bridge.publish({ revision: ++nextHostRevision, commands: [] });
    },
    publish(snapshot: NativeMenuSnapshot) {
      if (!active) {
        pending = snapshot;
        return;
      }
      publish(snapshot);
    },
    onCommand(listener) {
      return bridge.onCommand((invocation: NativeMenuInvocation) => {
        if (active && latest?.host === invocation.revision) listener({ id: invocation.id, revision: latest.local });
      });
    },
  };
}
