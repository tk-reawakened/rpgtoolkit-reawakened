import type { NativeMenuService, NativeMenuSnapshot } from "@tk-reawakened/platform-services";

import type { NativeMenuBridge, NativeMenuInvocation } from "./native-menu-ipc.ts";

let nextHostRevision = 0;

/**
 * How many of this renderer's recent publications a menu click may name. The main process builds the visible menu
 * from the last publication it has received, so a click can name one the renderer has already replaced while the
 * newer one is still crossing IPC (#5073). The renderer still runs only the exact command object it published.
 */
export const NATIVE_MENU_RECENT_REVISIONS = 16;

export interface ManagedNativeMenuService extends NativeMenuService {
  activate(): void;
  deactivate(): void;
}

export function createNativeMenuService(bridge: NativeMenuBridge, initiallyActive = true): ManagedNativeMenuService {
  let active = initiallyActive;
  // Host revision -> the renderer's own revision, oldest first, at most NATIVE_MENU_RECENT_REVISIONS entries.
  const recent = new Map<number, number>();
  let pending: NativeMenuSnapshot | null = null;

  const publish = (snapshot: NativeMenuSnapshot): void => {
    const revision = ++nextHostRevision;
    recent.set(revision, snapshot.revision);
    for (const host of recent.keys()) {
      if (recent.size <= NATIVE_MENU_RECENT_REVISIONS) break;
      recent.delete(host);
    }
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
        recent.clear();
        return;
      }
      active = false;
      pending = null;
      recent.clear();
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
        const local = active ? recent.get(invocation.revision) : undefined;
        if (local !== undefined) listener({ id: invocation.id, revision: local });
      });
    },
  };
}
