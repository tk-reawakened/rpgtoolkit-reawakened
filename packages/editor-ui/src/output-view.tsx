import type { SessionMessageLog } from "@tk-reawakened/editor-model";
import { useDocumentSnapshot } from "./use-document.ts";

/** The session's plain-data status log, in the order messages were reported. */
export function OutputView({ log }: { readonly log: SessionMessageLog }) {
  const messages = useDocumentSnapshot({ getSnapshot: () => log.getSnapshot(), subscribe: (listener) => log.subscribe(listener) });
  return (
    <section class="tkr-output" aria-label="Output messages" aria-live="polite" tabIndex={-1}>
      <h2>Output</h2>
      {messages.length === 0
        ? <p class="tkr-output-empty">No messages yet.</p>
        : <ol>{messages.map((message, index) => (
          <li key={index} data-severity={message.severity}>
            <time dateTime={new Date(message.time).toISOString()}>{new Date(message.time).toLocaleTimeString()}</time>
            <span class="tkr-output-severity">{message.severity}</span>
            <span class="tkr-output-source">{message.source}</span>
            <span class="tkr-output-text">{message.text}</span>
          </li>
        ))}</ol>}
    </section>
  );
}
