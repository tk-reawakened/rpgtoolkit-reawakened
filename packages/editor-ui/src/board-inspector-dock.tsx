import { BOARD_INSPECTOR_DOCK_COMMANDS } from "@tk-reawakened/editor-model";
import { render } from "preact";
import { useLayoutEffect, useRef } from "preact/hooks";
import { CommandButton, CommandScope, useEditorCommands } from "./command-scope.tsx";

interface DockProps {
  readonly target: HTMLElement | null;
  readonly hide: () => void;
  readonly notice: string | null;
  readonly showHideButton: boolean;
}

function Dock({ target, hide, notice, showHideButton }: DockProps) {
  const outlet = useRef<HTMLDivElement>(null);
  const commands = useEditorCommands(BOARD_INSPECTOR_DOCK_COMMANDS, { hide });
  useLayoutEffect(() => {
    const slot = outlet.current;
    if (slot === null || target === null) return undefined;
    slot.append(target);
    return () => { if (target.parentNode === slot) target.remove(); };
  }, [target]);
  return <CommandScope commands={commands} class="tkr-board-inspector-dock">
    {showHideButton ? <div class="tkr-board-inspector-dock-bar">
      <CommandButton command="board.hideInspector" display="icon" />
    </div> : null}
    {notice === null ? null : <p class="tkr-board-inspector-hint" role="alert">{notice}</p>}
    <div ref={outlet} />
    {target === null ? <p class="tkr-board-inspector-hint" role="status">Focus a board to inspect it.</p> : null}
  </CommandScope>;
}

/** Mount only the collapsible chrome; the active board supplies its own, independently retained inspector DOM. */
export interface BoardInspectorDock {
  setTarget(next: HTMLElement | null, boardVisible: boolean): void;
  reportNotice(message: string): boolean;
  reveal(): void;
  toggle(): void;
  dispose(): void;
}

export function mountBoardInspectorDock(element: HTMLElement, { showHideButton = true }: { readonly showHideButton?: boolean } = {}): BoardInspectorDock {
  let target: HTMLElement | null = null;
  let boardVisible = false;
  let previousFocus: HTMLElement | null = null;
  let notice: string | null = null;
  let opened = false;
  let hasShown = false;
  const display = (): void => {
    element.hidden = !opened || !boardVisible;
    render(<Dock target={target} hide={hide} notice={notice} showHideButton={showHideButton} />, element);
  };
  const hide = (): void => {
    const workbench = element.closest(".tkr-browser-authoring") ?? element.ownerDocument;
    const activePane = workbench.querySelector<HTMLElement>('.tkr-editor-slot[data-active-editor-pane="true"]');
    if (activePane !== null) {
      const previous = previousFocus !== null && activePane.contains(previousFocus) && previousFocus.closest("[hidden]") === null
        ? previousFocus : null;
      const controls = activePane.querySelectorAll<HTMLElement>(
        '.tkr-board-open-inspector, [data-tkr-editor] :is(button, input, select, textarea):not(:disabled), [data-tkr-editor] [tabindex]:not([tabindex="-1"])',
      );
      (previous ?? Array.from(controls).find((control) => control.closest("[hidden]") === null))?.focus();
      if (!activePane.contains(element.ownerDocument.activeElement)) activePane.focus();
    }
    opened = false;
    display();
  };
  const reveal = (): void => {
    const focused = element.ownerDocument.activeElement;
    if (focused instanceof HTMLElement && !element.contains(focused)) previousFocus = focused;
    hasShown = opened = true;
    display();
    const control = element.querySelector<HTMLElement>(".tkr-board-properties summary, [data-command='board.hideInspector']");
    control?.focus();
  };
  display();
  return {
    setTarget(next: HTMLElement | null, visible: boolean): void {
      if (next === target && visible === boardVisible) return;
      target = next;
      boardVisible = visible;
      if (next !== null && !hasShown) { opened = true; hasShown = true; }
      display();
    },
    reportNotice(message: string): boolean {
      if (element.hidden || !element.isConnected) return false;
      notice = message;
      display();
      element.scrollTop = 0;
      return true;
    },
    reveal,
    toggle(): void {
      if (opened) hide();
      else reveal();
    },
    dispose(): void { render(null, element); },
  };
}
