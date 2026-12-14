import { defineCommands, type CommandDefinition, type Tabs } from "@tk-reawakened/editor-model";
import { useEffect, useMemo, useRef, useState } from "preact/hooks";
import { commandPart } from "./command-id.ts";
import { CommandButton, CommandProvider, useEditorCommands } from "./command-scope.tsx";
import { useDocumentSnapshot } from "./use-document.ts";

export interface TabStripProps {
  readonly tabs: Tabs;
  /** Called when closing a tab did not close it (the user cancelled, or a save failed), to say so. */
  readonly onCloseRefused?: (path: string, reason: string) => void;
}

interface TabCommandContext {
  close(key: string, path: string): void;
}

/** A stable command id for one tab, encoded so a path cannot break the `<area>.<action>` shape. */
function closeCommandId(key: string): string {
  return `tabs.close.${commandPart(key)}`;
}

/**
 * The document tabs (T-01). The strip is one tab stop; Left, Right, Home and End move between tabs (and open the one
 * moved to), and Delete closes the focused tab through the workspace, which asks about unsaved work. A tab shows `•`
 * while its document has unsaved changes, in its accessible name as well as its text.
 */
export function TabStrip({ tabs, onCloseRefused }: TabStripProps) {
  const snapshot = useDocumentSnapshot(tabs);
  const [notice, setNotice] = useState<string | null>(null);
  const strip = useRef<HTMLDivElement>(null);
  const focus = useRef(false);

  useEffect(() => {
    if (!focus.current) return;
    focus.current = false;
    strip.current?.querySelector<HTMLElement>('[aria-selected="true"]')?.focus();
  });

  const close = (key: string, path: string): void => {
    void tabs.close(key).then((result) => {
      if (result.closed) {
        setNotice(null);
        return;
      }
      const reason = result.reason === "cancelled" ? `${path} was not closed.` : `${path} was not closed: ${result.failure.message}`;
      setNotice(reason);
      onCloseRefused?.(path, reason);
    });
  };
  const go = (index: number): void => {
    const target = snapshot.tabs[Math.max(0, Math.min(snapshot.tabs.length - 1, index))];
    if (target === undefined) return;
    focus.current = true;
    tabs.activate(target.key);
  };

  const definitions = useMemo(() => snapshot.tabs.map((tab): CommandDefinition<TabCommandContext> => ({
    id: closeCommandId(tab.key),
    label: `Close ${tab.path}`,
    description: `Close this document's tab. Asks about unsaved work through the workspace, so a cancelled close keeps the tab open.`,
    category: "File",
    run: (context) => context.close(tab.key, tab.path),
  })), [snapshot.tabs]);
  const commands = useEditorCommands(useMemo(() => defineCommands(definitions), [definitions]), { close });

  return (
    <CommandProvider commands={commands}><div class="tkr-tabs">
      <div ref={strip} class="tkr-tabs-strip" role="tablist" aria-label="Open documents">
        {snapshot.tabs.map((tab, index) => (
          <div key={tab.key} class="tkr-tab-wrap">
            <button
              type="button"
              role="tab"
              class={tab.key === snapshot.active ? "tkr-tab tkr-tab-active" : "tkr-tab"}
              aria-selected={tab.key === snapshot.active}
              tabIndex={tab.key === snapshot.active ? 0 : -1}
              aria-label={`${tab.path}${tab.dirty ? ", unsaved changes" : ""}`}
              data-editor-commands="exclude"
              data-run-tab={tab.kind === "run" ? "true" : undefined}
              onClick={() => tabs.activate(tab.key)}
              onKeyDown={(event) => {
                if (event.key === "ArrowRight") { event.preventDefault(); go(index + 1 >= snapshot.tabs.length ? 0 : index + 1); }
                else if (event.key === "ArrowLeft") { event.preventDefault(); go(index === 0 ? snapshot.tabs.length - 1 : index - 1); }
                else if (event.key === "Home") { event.preventDefault(); go(0); }
                else if (event.key === "End") { event.preventDefault(); go(snapshot.tabs.length - 1); }
                else if (event.key === "Delete") { event.preventDefault(); commands.execute(closeCommandId(tab.key)); }
              }}
            >
              {tab.path.slice(tab.path.lastIndexOf("/") + 1)}
              {tab.dirty ? " •" : ""}
            </button>
            <CommandButton command={closeCommandId(tab.key)} class="tkr-tab-close" aria-label={`Close ${tab.path}`}>×</CommandButton>
          </div>
        ))}
      </div>
      {notice === null ? null : <p class="tkr-tabs-notice" role="status">{notice}</p>}
    </div></CommandProvider>
  );
}
