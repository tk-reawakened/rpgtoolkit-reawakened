import { BOARD_INSPECTOR_DOCK_COMMANDS } from "@tk-reawakened/editor-model";
import { render } from "preact";
import { useLayoutEffect, useRef } from "preact/hooks";
import { CommandButton, CommandScope, useEditorCommands } from "./command-scope.tsx";

interface DockProps {
  readonly target: HTMLElement | null;
  readonly hide: () => void;
  readonly notice: string | null;
}

function Dock({ target, hide, notice }: DockProps) {
  const outlet = useRef<HTMLDivElement>(null);
  const commands = useEditorCommands(BOARD_INSPECTOR_DOCK_COMMANDS, { hide });
  useLayoutEffect(() => {
    const slot = outlet.current;
    if (slot === null || target === null) return undefined;
    slot.append(target);
    return () => { if (target.parentNode === slot) target.remove(); };
  }, [target]);
  return <CommandScope commands={commands} class="tkr-board-inspector-dock">
    <div class="tkr-board-inspector-dock-bar">
      <CommandButton command="board.hideInspector" display="icon" />
    </div>
    {notice === null ? null : <p class="tkr-board-inspector-hint" role="alert">{notice}</p>}
    <div ref={outlet} />
    {target === null ? <p class="tkr-board-inspector-hint" role="status">Focus a board to inspect it.</p> : null}
  </CommandScope>;
}

/** Mount only the collapsible chrome; the active board supplies its own, independently retained inspector DOM. */
export interface BoardInspectorDock {
  setTarget(next: HTMLElement | null): void;
  reportNotice(message: string): boolean;
  reveal(): void;
  dispose(): void;
}

export function mountBoardInspectorDock(element: HTMLElement): BoardInspectorDock {
  let target: HTMLElement | null = null;
  let previousFocus: HTMLElement | null = null;
  let notice: string | null = null;
  let opened = false;
  let hasShown = false;
  const display = (): void => {
    element.hidden = !opened;
    render(<Dock target={target} hide={hide} notice={notice} />, element);
  };
  const hide = (): void => {
    const activePane = element.ownerDocument.querySelector<HTMLElement>('.tkr-editor-slot[data-active-editor-pane="true"]');
    const previousPane = previousFocus?.closest('[data-active-editor-pane="true"]');
    const returnFocus = previousPane !== null && previousPane !== undefined && previousFocus?.closest("[hidden]") === null
      ? previousFocus
      : activePane?.querySelector<HTMLElement>(
        '.tkr-board-open-inspector, [data-tkr-editor] button:not(:disabled), [data-tkr-editor] input:not(:disabled), [data-tkr-editor] select:not(:disabled), [data-tkr-editor] textarea:not(:disabled), [data-tkr-editor] [tabindex]:not([tabindex="-1"])',
      ) ?? activePane;
    returnFocus?.focus();
    opened = false;
    display();
  };
  display();
  return {
    setTarget(next: HTMLElement | null): void {
      if (next === target) return;
      target = next;
      if (next !== null && !hasShown) { opened = true; hasShown = true; }
      display();
    },
    reportNotice(message: string): boolean {
      if (!opened || !element.isConnected) return false;
      notice = message;
      display();
      element.scrollTop = 0;
      return true;
    },
    reveal(): void {
      const focused = element.ownerDocument.activeElement;
      if (focused instanceof HTMLElement && !element.contains(focused)) previousFocus = focused;
      hasShown = opened = true;
      display();
      const control = element.querySelector<HTMLElement>(".tkr-board-properties summary, [data-command='board.hideInspector']");
      control?.focus();
    },
    dispose(): void { render(null, element); },
  };
}
