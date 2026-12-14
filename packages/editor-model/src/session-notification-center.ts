import type { SessionMessage, SessionMessageLog } from "./session-message-log.ts";

export interface SessionNotificationSnapshot {
  readonly open: boolean;
  readonly messages: readonly SessionMessage[];
  readonly unreadCount: number;
}

/** A page-session view of warning and error messages, independent of the Output log's clear action. */
export interface SessionNotificationCenter {
  getSnapshot(): SessionNotificationSnapshot;
  subscribe(listener: () => void): () => void;
  show(): void;
  close(): void;
  clear(): void;
}

/** Collect warning and error messages as they enter the page-session log. Clearing either view never clears the other. */
export function createSessionNotificationCenter(log: SessionMessageLog): SessionNotificationCenter {
  const listeners = new Set<() => void>();
  let consumed = 0;
  let snapshot: SessionNotificationSnapshot = { open: false, messages: [], unreadCount: 0 };

  function publish(): void {
    for (const listener of [...listeners]) listener();
  }

  function observeLog(): void {
    const messages = log.getSnapshot();
    const start = messages.length < consumed ? 0 : consumed;
    consumed = messages.length;
    let additions: SessionMessage[] | undefined;
    for (let index = start; index < messages.length; index++) {
      const message = messages[index]!;
      if (message.severity === "info") continue;
      (additions ??= []).push(message);
    }
    if (additions === undefined) return;
    snapshot = {
      ...snapshot,
      messages: [...snapshot.messages, ...additions],
      unreadCount: snapshot.unreadCount + additions.length,
    };
    publish();
  }

  log.subscribe(observeLog);
  observeLog();

  return {
    getSnapshot: () => snapshot,
    subscribe(listener) {
      listeners.add(listener);
      return () => { listeners.delete(listener); };
    },
    show() {
      if (snapshot.open && snapshot.unreadCount === 0) return;
      snapshot = { ...snapshot, open: true, unreadCount: 0 };
      publish();
    },
    close() {
      if (!snapshot.open) return;
      snapshot = { ...snapshot, open: false };
      publish();
    },
    clear() {
      if (snapshot.messages.length === 0 && snapshot.unreadCount === 0) return;
      snapshot = { ...snapshot, messages: [], unreadCount: 0 };
      publish();
    },
  };
}
