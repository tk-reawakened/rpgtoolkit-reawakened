import { defineCommands, PANEL_SIZE_STEP, type LayoutModel, type PanelState } from "@tk-reawakened/editor-model";
import { Fragment, type ComponentChildren } from "preact";
import { useLayoutEffect, useMemo, useRef, useState } from "preact/hooks";
import { commandPart } from "./command-id.ts";
import { CommandButton, CommandScope, useCommandAvailable, useEditorCommands } from "./command-scope.tsx";
import { useDocumentSnapshot } from "./use-document.ts";

/** How far one arrow key moves a panel's edge, and how far with Shift held. */
const STEP = 16;
const BIG_STEP = 64;

/** One separator for both the dock panels and the editor-owned inspector. */
export function PanelResizeHandle({ layout, panel, controls, title = panel.title, onHide }: {
  readonly layout: LayoutModel;
  readonly panel: PanelState;
  readonly controls: string;
  readonly title?: string;
  readonly onHide?: () => void;
}) {
  const drag = useRef<{ pointer: number; start: number; size: number } | null>(null);
  const bottom = panel.side === "bottom";
  const sign = panel.side === "left" ? 1 : -1;
  // The stylesheet limits the bottom panel to part of the window, so the stored size can be larger than what is shown.
  // Resizing starts from what is shown; otherwise the first steps back would change nothing on screen.
  const shownPanel = (): Element | null => bottom ? document.getElementById(controls)?.closest(".tkr-panel") ?? null : null;
  const limited = (): boolean => {
    const height = shownPanel()?.getBoundingClientRect().height ?? 0;
    return height > 0 && height < panel.size - 0.5;
  };
  // The nearest whole step, so the first step back is seen and is never about two steps.
  const shownSize = (): number => limited() ? Math.min(panel.size, Math.round(shownPanel()!.getBoundingClientRect().height / STEP) * STEP) : panel.size;
  // What the divider tells a screen reader is the size on screen, which also changes with the window.
  const [limit, setLimit] = useState<number | null>(null);
  useLayoutEffect(() => {
    const measure = (): void => setLimit(limited() ? shownSize() : null);
    measure();
    const element = shownPanel();
    if (element === null || typeof ResizeObserver === "undefined") return undefined;
    const observer = new ResizeObserver(measure);
    observer.observe(element);
    return () => observer.disconnect();
  }, [panel.size, controls, bottom]);
  const hide = (handle: HTMLElement): void => {
    // Hiding the panel removes this divider and the focus with it. The toggle that brings the panel back takes the focus.
    // The desktop app draws no such toggle for an inspector; there the editor takes it.
    const workbench = handle.closest(".tkr-workbench");
    const toggle = workbench?.querySelector<HTMLElement>(`[data-command="workbench.collapseSide.${panel.side}"]`)
      ?? workbench?.querySelector<HTMLElement>('[data-active-editor-pane="true"]') ?? workbench?.querySelector<HTMLElement>(".tkr-editor-slot");
    if (onHide !== undefined) {
      onHide();
      toggle?.focus();
      return;
    }
    layout.hide(panel.id);
    // The divider stays when the side still shows another panel.
    queueMicrotask(() => { if (!handle.isConnected) toggle?.focus(); });
  };
  const position = (event: PointerEvent) => bottom ? event.clientY : event.clientX;
  return <div class="tkr-separator" data-side={panel.side} role="separator" tabIndex={0}
    aria-orientation={bottom ? "horizontal" : "vertical"} aria-label={`Resize ${title}`}
    aria-controls={controls} aria-valuemin={Math.min(panel.minSize, limit ?? panel.minSize)} aria-valuemax={limit ?? panel.maxSize} aria-valuenow={limit ?? panel.size}
    onPointerDown={(event) => {
      if (event.button !== 0 || drag.current !== null) return;
      event.preventDefault();
      event.currentTarget.focus({ preventScroll: true });
      event.currentTarget.setPointerCapture(event.pointerId);
      drag.current = { pointer: event.pointerId, start: position(event), size: shownSize() };
    }}
    onPointerMove={(event) => {
      const active = drag.current;
      if (active === null || active.pointer !== event.pointerId) return;
      const current = layout.getPanels().find(({ id }) => id === panel.id);
      if (current !== undefined) layout.resize(panel.id, active.size + sign * (position(event) - active.start) - current.size);
    }}
    onLostPointerCapture={(event) => { if (drag.current?.pointer === event.pointerId) drag.current = null; }}
    onKeyDown={(event) => {
      const decrease = bottom ? "ArrowDown" : panel.side === "left" ? "ArrowLeft" : "ArrowRight";
      const increase = bottom ? "ArrowUp" : panel.side === "left" ? "ArrowRight" : "ArrowLeft";
      if (event.key === increase || event.key === decrease) {
        event.preventDefault();
        const from = shownSize();
        // At the visible limit there is nothing to grow into.
        if (event.key === increase && limited()) return;
        layout.resize(panel.id, from - panel.size + (event.key === increase ? 1 : -1) * (event.shiftKey ? BIG_STEP : STEP));
      } else if (event.key === "Enter" || event.key === "Escape") {
        event.preventDefault();
        hide(event.currentTarget);
      }
    }} />;
}

export interface WorkbenchProps {
  readonly layout: LayoutModel;
  /** The content of each panel, by the panel's identifier. A panel with no content here is not drawn (it may be a build that does not have it). */
  readonly panels: Readonly<Record<string, ComponentChildren>>;
  /** The tab strip, shown above the editor area. */
  readonly tabs: ComponentChildren;
  /** Optional IDE application menu and command palette bar rendered in the workbench header strip. */
  readonly headerBar?: ComponentChildren;
  /** Put all available dock visibility controls in the header, as the browser workbench does. */
  readonly showPanelTogglesInHeader?: boolean;
  /** When the active editor owns the right inspector outside the panel layout, toggle that inspector instead. */
  readonly rightInspector?: {
    readonly visible: boolean;
    readonly toggle: () => void;
    readonly controls: string;
  };
  /** Actions shown beside a panel group's switch, by group name, such as the navigator's New menu (story 11.30). */
  readonly groupActions?: Readonly<Record<string, ComponentChildren>>;
  /** The group actions that still make sense while its drawer is collapsed to a rail, by group name. */
  readonly railActions?: Readonly<Record<string, ComponentChildren>>;
  /** The active editor. */
  readonly children: ComponentChildren;
}

/**
 * A panel's size is a class, `tkr-size-<n>` for `n × 16` pixels: a style attribute is not allowed under the strict policy
 * and the CSS object model would write one back into the markup (ADR 0025 decision 6). The host's stylesheet defines the
 * classes; the layout keeps every size a whole multiple of 16.
 */
function Sized({ panel, children }: { readonly panel: PanelState; readonly children: ComponentChildren }) {
  return (
    <aside class={`tkr-panel tkr-panel-${panel.side} tkr-size-${panel.size / PANEL_SIZE_STEP}`} id={`tkr-panel-${panel.id}`} aria-label={panel.title}>
      {children}
    </aside>
  );
}

/**
 * One member of a panel group's switch. It runs the member's `view.show.<id>` command, so the switch, the palette and any
 * shortcut agree (ADR 0038); without that command it only names the member.
 */
function GroupTab({ panel }: { readonly panel: PanelState }) {
  const command = `view.show.${panel.id}`;
  return useCommandAvailable(command)
    ? <CommandButton command={command} class="tkr-panel-group-tab" aria-pressed={panel.visible} aria-controls={`tkr-panel-${panel.id}`}>{panel.title}</CommandButton>
    : <span class="tkr-panel-group-tab" aria-current={panel.visible ? "true" : undefined}>{panel.title}</span>;
}

/**
 * A panel group shown as one place in the dock: a switch between its members, the group's actions, and every member's
 * view kept mounted (the hidden ones `hidden`), so switching keeps each view's expansion, selection and scroll.
 */
function Group({ name, members, panels, actions }: {
  readonly name: string;
  readonly members: readonly PanelState[];
  readonly panels: Readonly<Record<string, ComponentChildren>>;
  readonly actions?: ComponentChildren;
}) {
  const shown = members.find((panel) => panel.visible)!;
  return (
    <aside class={`tkr-panel tkr-panel-${shown.side} tkr-panel-group tkr-size-${shown.size / PANEL_SIZE_STEP}`} id={`tkr-panel-group-${name}`} aria-label={shown.title}>
      <div class="tkr-panel-group-header">
        <div class="tkr-panel-group-switch" role="group" aria-label={`${members.map((panel) => panel.title).join(" or ")}`}>
          {members.map((panel) => <GroupTab key={panel.id} panel={panel} />)}
        </div>
        {actions === undefined ? null : <div class="tkr-panel-group-actions" role="toolbar" aria-label={`${shown.title} actions`}>{actions}</div>}
      </div>
      {members.map((panel) => (
        <div key={panel.id} class="tkr-panel-group-body" id={`tkr-panel-${panel.id}`} hidden={!panel.visible}>{panels[panel.id]}</div>
      ))}
    </aside>
  );
}

/** Compact 16×16 drawer toggle icons (left sidebar, right inspector, bottom panel). */
function DockCollapseIcon({ side }: { readonly side: PanelState["side"] }) {
  if (side === "left") {
    return (
      <svg class="tkr-dock-icon" width="16" height="16" viewBox="0 0 16 16" aria-hidden="true">
        <rect x="1.5" y="2.5" width="13" height="11" rx="1.5" fill="none" stroke="currentColor" stroke-width="1.25" />
        <rect x="2.5" y="3.5" width="4" height="9" rx="0.5" fill="currentColor" />
      </svg>
    );
  }
  if (side === "right") {
    return (
      <svg class="tkr-dock-icon" width="16" height="16" viewBox="0 0 16 16" aria-hidden="true">
        <rect x="1.5" y="2.5" width="13" height="11" rx="1.5" fill="none" stroke="currentColor" stroke-width="1.25" />
        <rect x="9.5" y="3.5" width="4" height="9" rx="0.5" fill="currentColor" />
      </svg>
    );
  }
  return (
    <svg class="tkr-dock-icon" width="16" height="16" viewBox="0 0 16 16" aria-hidden="true">
      <rect x="1.5" y="2.5" width="13" height="11" rx="1.5" fill="none" stroke="currentColor" stroke-width="1.25" />
      <rect x="2.5" y="8.5" width="11" height="4" rx="0.5" fill="currentColor" />
    </svg>
  );
}

/** The rail icon of each panel a collapsed drawer can show; a panel without one shows its title. */
const PANEL_ICONS: Readonly<Record<string, string>> = { game: "gamepad", files: "folder", tests: "checklist", tileset: "grid" };

interface WorkbenchCommandContext {
  show(panel: string): void;
  toggleSide(side: PanelState["side"]): void;
}

const SIDES: readonly PanelState["side"][] = ["left", "right", "bottom"];
const SIDE_WORDS = { left: "left sidebar", right: "right inspector", bottom: "bottom panel" } as const;

/**
 * The browser and desktop workbench (T-01, T-02): panels docked to the sides and bottom, per-drawer collapse icon
 * buttons, and a separator between each panel and the editors that Left and Right (or Up and Down for the bottom)
 * resize and Enter hides. The keyboard does everything the pointer can. Panels hold views; hiding a panel removes its
 * view and nothing else (ADR 0022 D7.1): the layout holds no document.
 */
export function Workbench({ layout, panels, tabs, headerBar, showPanelTogglesInHeader = false, groupActions, railActions, rightInspector, children }: WorkbenchProps) {
  const states = useDocumentSnapshot({ getSnapshot: () => layout.getPanels(), subscribe: (listener) => layout.subscribe(listener) });
  const available = (side: PanelState["side"]): PanelState[] =>
    states.filter((panel) => panel.side === side && panels[panel.id] !== undefined && panels[panel.id] !== null);
  const shown = (side: PanelState["side"]): PanelState[] => available(side).filter((panel) => panel.visible);
  const tilesetHidden = layout.isVisibilityExplicit("tileset") && states.some((panel) => panel.id === "tileset" && !panel.visible);
  /** The member each group showed last, so collapsing and expanding a side returns to the same tab. */
  const lastInGroup = useRef(new Map<string, string>());
  for (const panel of states) if (panel.group !== undefined && panel.visible) lastInGroup.current.set(panel.group, panel.id);
  const toggleSide = (side: PanelState["side"]): void => {
    if (side === "right" && rightInspector !== undefined) {
      rightInspector.toggle();
      return;
    }
    const sidePanels = available(side);
    if (sidePanels.length === 0) return;
    const anyVisible = sidePanels.some((panel) => panel.visible);
    const reopened = new Set<string>();
    for (const panel of sidePanels) {
      if (anyVisible && panel.visible) layout.hide(panel.id);
      else if (!anyVisible && !panel.visible) {
        if (panel.group === undefined) {
          layout.show(panel.id);
          continue;
        }
        // A group reopens on the tab shown last, or its first tab, as VS Code's panel does.
        if (reopened.has(panel.group)) continue;
        reopened.add(panel.group);
        const remembered = lastInGroup.current.get(panel.group);
        layout.show(sidePanels.some((member) => member.id === remembered && member.group === panel.group) ? remembered! : panel.id);
      }
    }
  };
  const collapseSideButton = (side: PanelState["side"], inDockHeader: boolean) => {
    const sidePanels = available(side);
    const activeRightInspector = side === "right" ? rightInspector : undefined;
    if (sidePanels.length === 0 && activeRightInspector === undefined) return null;
    const expanded = activeRightInspector?.visible ?? sidePanels.some((panel) => panel.visible);
    const label = `${expanded ? "Collapse" : "Expand"} ${SIDE_WORDS[side]}`;
    const title = inDockHeader
      ? label
      : expanded
        ? `Hide the ${SIDE_WORDS[side]}`
        : `Show the ${SIDE_WORDS[side]}${sidePanels.length === 0 ? "" : ` (${sidePanels.map((panel) => panel.title).join(", ")})`}`;
    return (
      <CommandButton
        command={`workbench.collapseSide.${side}`}
        class="tkr-dock-collapse-btn"
        aria-label={label}
        aria-pressed={expanded}
        {...(activeRightInspector === undefined ? {} : { "aria-controls": activeRightInspector.controls })}
        title={title}
      >
        <DockCollapseIcon side={side} />
      </CommandButton>
    );
  };
  const definitions = useMemo(() => [
    ...[...new Map(states.filter((panel) => panels[panel.id] !== undefined && panels[panel.id] !== null && !panel.visible).map((panel) => [panel.id, panel])).values()].map((panel) => ({
      id: `workbench.showPanel.${commandPart(panel.id)}`,
      label: `Show ${panel.title} panel`,
      description: `Show the ${panel.title} panel without changing anything else in the layout.`,
      category: "View" as const,
      ...(PANEL_ICONS[panel.id] === undefined ? {} : { icon: PANEL_ICONS[panel.id]! }),
      run: (context: WorkbenchCommandContext) => context.show(panel.id),
    })),
    ...SIDES.map((side) => ({
      id: `workbench.collapseSide.${side}`,
      label: `Toggle ${SIDE_WORDS[side]}`,
      description: `Show or hide every panel in the ${SIDE_WORDS[side]}; the active editor and selection stay open.`,
      category: "View" as const,
      run: (context: WorkbenchCommandContext) => context.toggleSide(side),
    })),
  ], [states, panels, rightInspector]);
  const commands = useEditorCommands(useMemo(() => defineCommands(definitions), [definitions]), {
    show: (panel) => layout.show(panel),
    toggleSide,
  });
  const dock = (side: PanelState["side"]) => {
    const drawn = new Set<string>();
    return shown(side).flatMap((panel) => {
      let content;
      if (panel.group === undefined) content = <Sized key={panel.id} panel={panel}>{panels[panel.id]}</Sized>;
      else {
        if (drawn.has(panel.group)) return [];
        drawn.add(panel.group);
        const members = available(side).filter((member) => member.group === panel.group);
        content = <Group key={`group-${panel.group}`} name={panel.group} members={members} panels={panels} actions={groupActions?.[panel.group]} />;
      }
      const handle = <PanelResizeHandle key={`resize-${side}`} layout={layout} panel={panel} controls={`tkr-panel-${panel.id}`} />;
      return panel === shown(side)[0] ? [handle, content] : [content];
    });
  };
  const dockHeader = (side: PanelState["side"]) => {
    const sidePanels = available(side);
    if (sidePanels.length === 0) return null;
    const toShow = sidePanels.filter((panel) => !panel.visible && (panel.group === undefined || !sidePanels.some((other) => other.group === panel.group && other.visible)));
    // The last child of both the header and the rail: the same element stays in place, so it keeps the keyboard focus.
    const collapseHere = showPanelTogglesInHeader ? null : collapseSideButton(side, true);
    if (side !== "bottom" && !sidePanels.some((panel) => panel.visible)) {
      const groups = [...new Set(sidePanels.flatMap((panel) => panel.group === undefined ? [] : [panel.group]))];
      return (
        <CommandScope commands={commands} as="div" class="tkr-dock-rail" role="group" aria-label={`Collapsed ${SIDE_WORDS[side]}`}>
          {toShow.map((panel) => <CommandButton key={`show-${panel.id}`} command={`workbench.showPanel.${commandPart(panel.id)}`} display="icon" class="tkr-dock-show-btn" />)}
          {groups.map((group) => <Fragment key={group}>{railActions?.[group]}</Fragment>)}
          {collapseHere}
        </CommandScope>
      );
    }
    // A side that is one tabbed group (the bottom panel) names its tabs in the group's own switch, and with the toggles in
    // the header bar there is nothing else to put here.
    const oneGroup = sidePanels.every((panel) => panel.group !== undefined && panel.group === sidePanels[0]!.group);
    if (showPanelTogglesInHeader && (oneGroup || (side !== "bottom" && toShow.length === 0))) return null;
    return (
      <CommandScope commands={commands} as="div" class={`tkr-dock-header tkr-dock-header-${side}`}>
        {side === "bottom" ? <span class="tkr-dock-header-title">{sidePanels.map((p) => p.title).join(" / ")}</span> : null}
        {/* Each hidden panel can be shown on its own, so a restored layout can never make one unreachable (#2849). */}
        {toShow.map((panel) => (
          <CommandButton key={`show-${panel.id}`} command={`workbench.showPanel.${commandPart(panel.id)}`} class="tkr-dock-show-btn" aria-label={`Show ${panel.title} panel`}>
            {panel.title}
          </CommandButton>
        ))}
        {collapseHere}
      </CommandScope>
    );
  };

  const leftAvailable = available("left").length > 0;
  const leftExpanded = shown("left").length > 0;
  const rightAvailable = available("right").length > 0;
  const rightExpanded = shown("right").length > 0;
  const bottomAvailable = available("bottom").length > 0;
  const bottomExpanded = shown("bottom").length > 0;

  return (
    <div class="tkr-workbench" data-tileset-hidden={tilesetHidden ? "true" : undefined}>
      <div class="tkr-panel-toggles" role="toolbar" aria-label="Workbench bar">
        {headerBar}
        {showPanelTogglesInHeader && (SIDES.some((side) => available(side).length > 0) || rightInspector !== undefined) ? (
          <CommandScope commands={commands} as="div" class="tkr-panel-visibility-controls" role="group" aria-label="Panel visibility">
            {SIDES.map((side) => collapseSideButton(side, false))}
          </CommandScope>
        ) : null}
        {/* The bottom drawer is optional: collapsed, it takes no room at all, and this toggle brings it back. */}
        {!showPanelTogglesInHeader && bottomAvailable ? (
          <CommandScope commands={commands} as="div" class="tkr-bottom-panel-toggle">
            {collapseSideButton("bottom", false)}
          </CommandScope>
        ) : null}
      </div>
      <div class="tkr-workbench-body">
        {leftAvailable ? (
          <div class={`tkr-dock tkr-dock-left${leftExpanded ? ` tkr-size-${shown("left")[0]!.size / PANEL_SIZE_STEP}` : ""}`} data-collapsed={leftExpanded ? "false" : "true"}>
            {dockHeader("left")}
            {dock("left")}
          </div>
        ) : null}
        <main class="tkr-editor-area">
          {tabs}
          <div class="tkr-editor">{children}</div>
          {bottomExpanded ? (
            <div class="tkr-dock tkr-dock-bottom" data-collapsed="false">
              {dockHeader("bottom")}
              {dock("bottom")}
            </div>
          ) : null}
        </main>
        {rightAvailable ? (
          <div class={`tkr-dock tkr-dock-right${rightExpanded ? ` tkr-size-${shown("right")[0]!.size / PANEL_SIZE_STEP}` : ""}`} data-collapsed={rightExpanded ? "false" : "true"}>
            {dockHeader("right")}
            {dock("right")}
          </div>
        ) : null}
      </div>
    </div>
  );
}
