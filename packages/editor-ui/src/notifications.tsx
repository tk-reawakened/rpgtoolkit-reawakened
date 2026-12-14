import type { CommandRegistry, WorkbenchCommand, LayoutModel, SessionNotificationCenter } from "@tk-reawakened/editor-model";
import { useEffect, useLayoutEffect, useRef, useState } from "preact/hooks";
import { CommandButton, CommandProvider } from "./command-scope.tsx";

export interface NotificationFocusReturn {
  current: HTMLElement | null;
  focusPopover: (() => void) | null;
  focusOutput: ((workbenchElement: HTMLElement, getCurrentWorkbenchElement: () => HTMLElement | null) => void) | null;
}

export interface NotificationsViewProps {
  readonly center: SessionNotificationCenter;
  readonly commands: CommandRegistry;
  readonly focusReturn: NotificationFocusReturn;
}

const COMMANDS = {
  show: "view.showNotifications",
  openOutput: "view.openOutput",
  clear: "view.clearNotifications",
} as const;

/** Stable host commands for the shared status-bar notification view. */
export function createNotificationCommands(
  center: SessionNotificationCenter,
  getLayout: () => LayoutModel | null,
  focusReturn: NotificationFocusReturn,
  getWorkbenchElement: () => HTMLElement | null,
): readonly WorkbenchCommand[] {
  return [
    {
      id: COMMANDS.show,
      category: "View",
      label: "Show notifications",
      description: "Show recent warnings and errors. Opens the status-bar notification list and resets its unread count.",
      icon: "bell",
      run: () => {
        const activeElement = document.activeElement;
        focusReturn.current = activeElement instanceof HTMLElement ? activeElement : null;
        center.show();
        focusReturn.focusPopover?.();
      },
    },
    createOpenOutputCommand(getLayout, center, focusReturn, getWorkbenchElement),
    {
      id: COMMANDS.clear,
      category: "View",
      label: "Clear notifications",
      description: "Clear notifications. Removes only the notification list and unread count; it keeps the Output message log.",
      run: () => center.clear(),
    },
  ];
}

export function createOpenOutputCommand(
  getLayout: () => LayoutModel | null,
  center: SessionNotificationCenter,
  focusReturn: NotificationFocusReturn,
  getWorkbenchElement: () => HTMLElement | null,
): WorkbenchCommand {
  const layout = getLayout();
  return {
    id: COMMANDS.openOutput,
    category: "View",
    label: "Open Output",
    description: "Show session messages. Opens the Output panel for the current project.",
    ...(layout === null ? { disabled: true, disabledReason: "Open a project first." } : {}),
    run: () => {
      const currentLayout = getLayout();
      if (currentLayout === null) return;
      const workbenchElement = getWorkbenchElement();
      currentLayout.show("output");
      center.close();
      if (workbenchElement !== null) focusReturn.focusOutput?.(workbenchElement, getWorkbenchElement);
    },
  };
}

function NotificationsBell({ center, focusReturn }: { readonly center: SessionNotificationCenter; readonly focusReturn: NotificationFocusReturn }) {
  const [snapshot, setSnapshot] = useState(center.getSnapshot());
  const root = useRef<HTMLDivElement>(null);
  const popover = useRef<HTMLDivElement>(null);
  const focusBell = (): void => {
    root.current?.querySelector<HTMLButtonElement>(`button[data-command="${COMMANDS.show}"]`)?.focus();
  };

  useEffect(() => center.subscribe(() => setSnapshot(center.getSnapshot())), [center]);
  useLayoutEffect(() => {
    const element = popover.current;
    if (element === null) return;
    focusReturn.focusPopover = () => {
      if (element.matches(":popover-open")) {
        root.current?.querySelector<HTMLButtonElement>(`button[data-command="${COMMANDS.clear}"]`)?.focus();
      }
    };
    focusReturn.focusOutput = (workbenchElement, getCurrentWorkbenchElement) => {
      requestAnimationFrame(() => {
        if (!workbenchElement.isConnected
          || workbenchElement.closest("[hidden]") !== null
          || getCurrentWorkbenchElement() !== workbenchElement) return;
        const output = workbenchElement.querySelector<HTMLElement>(".tkr-output");
        if (output !== null && output.closest("[hidden]") === null) output.focus();
      });
    };
    if (snapshot.open) {
      if (!element.matches(":popover-open")) element.showPopover();
      focusReturn.focusPopover();
    } else if (element.matches(":popover-open")) {
      element.hidePopover();
    }
    return () => {
      focusReturn.focusPopover = null;
      focusReturn.focusOutput = null;
    };
  }, [snapshot.open, focusReturn]);

  const unreadDescription = snapshot.unreadCount === 1
    ? "1 unread notification"
    : `${snapshot.unreadCount} unread notifications`;
  const unreadBadge = snapshot.unreadCount > 99 ? "99+" : String(snapshot.unreadCount);
  return (
    <div class="tkr-notifications" ref={root}>
      <CommandButton command={COMMANDS.show} display="icon" class="tkr-notifications-bell"
        aria-haspopup="dialog" aria-expanded={snapshot.open} aria-controls="tkr-notifications-popover"
        aria-describedby="tkr-notifications-unread" />
      {snapshot.unreadCount === 0 ? null : <span class="tkr-notifications-badge" aria-hidden="true">{unreadBadge}</span>}
      <span id="tkr-notifications-unread" class="tkr-visually-hidden" aria-live="polite" aria-atomic="true">{unreadDescription}</span>
      <div id="tkr-notifications-popover" ref={popover} class="tkr-notifications-popover" popover="auto"
        role="dialog" aria-modal="false" aria-labelledby="tkr-notifications-title"
        onToggle={(event) => { if (!(event.currentTarget as HTMLDivElement).matches(":popover-open")) center.close(); }}
        onKeyDown={(event) => {
          if (event.key !== "Escape") return;
          event.preventDefault();
          const target = focusReturn.current;
          center.close();
          if (target !== null && target.isConnected) target.focus();
          else focusBell();
        }}>
        <header class="tkr-notifications-header">
          <h2 id="tkr-notifications-title">Notifications</h2>
          <span>{snapshot.unreadCount === 0 ? "All caught up" : unreadDescription}</span>
        </header>
        {snapshot.messages.length === 0
          ? <p class="tkr-notifications-empty">No notifications.</p>
          : <ol class="tkr-notifications-list" aria-label="Recent warnings and errors">
            {snapshot.messages.map((message, index) => (
              <li key={`${message.time}-${index}`} data-severity={message.severity}>
                <div class="tkr-notifications-message-meta">
                  <time dateTime={new Date(message.time).toISOString()}>{new Date(message.time).toLocaleTimeString()}</time>
                  <span class="tkr-notifications-severity">{message.severity}</span>
                  <span class="tkr-notifications-source">{message.source}</span>
                </div>
                <p>{message.text}</p>
              </li>
            ))}
          </ol>}
        <footer class="tkr-notifications-actions">
          <CommandButton command={COMMANDS.clear}>Clear notifications</CommandButton>
          <CommandButton command={COMMANDS.openOutput}>Open Output</CommandButton>
        </footer>
      </div>
    </div>
  );
}

/** Mount the shared notification bell into a host-owned status-bar slot. */
export function NotificationsView({ center, commands, focusReturn }: NotificationsViewProps) {
  return <CommandProvider commands={commands}><NotificationsBell center={center} focusReturn={focusReturn} /></CommandProvider>;
}
