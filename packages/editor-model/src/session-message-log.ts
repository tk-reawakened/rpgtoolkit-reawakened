export type MessageSeverity = "info" | "warning" | "error";

export interface SessionMessage {
  readonly time: number;
  readonly text: string;
  readonly severity: MessageSeverity;
  readonly source: string;
}

export interface SessionMessageInput {
  readonly text: string;
  readonly severity: MessageSeverity;
  readonly source: string;
}

/** In-memory messages for one editor page session; this store never reads or writes project files. */
export interface SessionMessageLog {
  getSnapshot(): readonly SessionMessage[];
  subscribe(listener: () => void): () => void;
  append(message: SessionMessageInput): void;
  clear(): void;
}

export function createSessionMessageLog(now: () => number = Date.now): SessionMessageLog {
  let messages: readonly SessionMessage[] = [];
  const listeners = new Set<() => void>();
  return {
    getSnapshot: () => messages,
    subscribe(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    append(message) {
      messages = [...messages, { ...message, time: now() }];
      for (const listener of listeners) listener();
    },
    clear() {
      if (messages.length === 0) return;
      messages = [];
      for (const listener of listeners) listener();
    },
  };
}
