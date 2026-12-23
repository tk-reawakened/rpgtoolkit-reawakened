import {
  bindCommands,
  createCommandRegistry,
  matchesKeys,
  type CommandRegistry,
  type CommandSet,
  type WorkbenchCommand,
} from "@tk-reawakened/editor-model";
import { createContext, Fragment, h, type ComponentChildren, type JSX } from "preact";
import { useContext, useEffect, useLayoutEffect, useMemo, useRef, useState } from "preact/hooks";
import { IconAction, IconGlyph, isIconName } from "./icon-action.tsx";

/**
 * The editor command toolkit (ADR 0038 as amended 2026-12-01; story 11.31, #3746).
 *
 *   const commands = useEditorCommands(historyCommands, context);
 *   <CommandScope commands={commands} as="section" class="tkr-history">
 *     <CommandButton command="history.restoreSelected" />
 *   </CommandScope>
 *
 * Each editor keeps its own small registry, so its buttons and shortcuts work in every host, including a VS Code webview
 * with no workbench palette. The browser workbench finds the focused scope through `commandScopeRegistry` and lists its
 * commands in the palette (`editor-commands.ts`).
 */

/** Marks the element of a command scope, so the workbench can find the focused one. */
export const COMMAND_SCOPE_ATTRIBUTE = "data-tkr-command-scope";
/** Marks a control drawn from a command, so the DOM-reading adapter does not register it a second time. */
export const COMMAND_CONTROL_ATTRIBUTE = "data-command";

const scopes = new WeakMap<Element, CommandRegistry>();
let disabledReasonsMade = 0;

/** The registry of a mounted command scope element, if it is one. */
export function commandScopeRegistry(element: Element): CommandRegistry | undefined {
  return scopes.get(element);
}

/** The commands a control can reach: its nearest scope or provider first, then the ones around it. */
interface ScopeChain { readonly registry: CommandRegistry; readonly parent: ScopeChain | null }
const ScopeContext = createContext<ScopeChain | null>(null);

function findCommand(chain: ScopeChain | null, id: string): { readonly registry: CommandRegistry; readonly command: WorkbenchCommand } | null {
  for (let link = chain; link !== null; link = link.parent) {
    const command = link.registry.getCommand(id);
    if (command !== undefined) return { registry: link.registry, command };
  }
  return null;
}

function signatureOf(commands: readonly WorkbenchCommand[]): string {
  return commands.map((command) => `${command.id}\u0000${command.label}\u0000${command.disabled === true ? command.disabledReason ?? "" : "\u0001"}`).join("\u0002");
}

/**
 * Bind an editor's command set to its current state and return the editor's registry. `enabled` is re-evaluated after
 * every render, and the registry publishes only when a label or enabled state changed. Commands always read the latest
 * `context` when they run.
 */
export function useEditorCommands<Context>(set: CommandSet<Context>, context: Context): CommandRegistry {
  const contextRef = useRef(context);
  contextRef.current = context;
  const binding = useMemo(() => {
    // A changed set must also be present before its new controls render, not just on initial mount.
    const registry = createCommandRegistry();
    const bound = bindCommands(set, () => contextRef.current);
    registry.registerMany(bound);
    return { registry, signature: signatureOf(bound) };
  }, [set]);
  const { registry } = binding;
  useLayoutEffect(() => {
    const bound = bindCommands(set, () => contextRef.current);
    const signature = signatureOf(bound);
    if (binding.signature === signature) return;
    registry.registerMany(bound);
    binding.signature = signature;
  });
  return registry;
}

const TEXT_ENTRY = "textarea, select, [contenteditable=''], [contenteditable='true'], .monaco-editor, "
  + "input:not([type=checkbox]):not([type=radio]):not([type=button]):not([type=submit]):not([type=reset]):not([type=range]):not([type=color])";

/** Run a matching command unless a dialog or text-entry control owns the key. */
export function dispatchCommandKeys(registry: CommandRegistry, event: KeyboardEvent): boolean {
  if (event.defaultPrevented || event.isComposing) return false;
  const target = event.target instanceof Element ? event.target : null;
  const command = registry.getCommands().find((candidate) => candidate.keys !== undefined && matchesKeys(candidate.keys, event));
  if (command === undefined || command.disabled === true) return false;
  if (target !== null) {
    if (target.closest("dialog[open]") !== null) return false;
    if (target.closest(TEXT_ENTRY) !== null) return false;
  }
  event.preventDefault();
  event.stopPropagation();
  return registry.execute(command.id);
}

type ScopeProps = Omit<JSX.IntrinsicElements["div"], "ref" | "onKeyDown"> & {
  /** A form's own validation is turned off where the view reports problems beside each field. */
  readonly noValidate?: boolean;
  /** Return false when this key belongs to a control outside the view's shortcut surface. */
  readonly onKeyDown?: (event: KeyboardEvent) => void | false;
  readonly commands: CommandRegistry;
  /** The element the scope renders, so it can be the view's own root rather than an extra wrapper. */
  readonly as?: keyof JSX.IntrinsicElements;
  readonly children?: ComponentChildren;
};

/** The element that owns an editor's commands: it provides them to its controls, dispatches their keys, and is how the workbench finds them. */
export function CommandScope({ commands, as = "div", children, onKeyDown, ...rest }: ScopeProps) {
  const element = useRef<HTMLElement>(null);
  useLayoutEffect(() => {
    const target = element.current;
    if (target === null) return undefined;
    scopes.set(target, commands);
    return () => { scopes.delete(target); };
  }, [commands]);
  const keyDown = (event: KeyboardEvent): void => {
    if (onKeyDown?.(event) !== false) dispatchCommandKeys(commands, event);
  };
  const parent = useContext(ScopeContext);
  const chain = useMemo(() => ({ registry: commands, parent }), [commands, parent]);
  return <ScopeContext.Provider value={chain}>
    {h(as, { ...rest, ref: element, [COMMAND_SCOPE_ATTRIBUTE]: "", onKeyDown: keyDown } as Record<string, unknown>, children)}
  </ScopeContext.Provider>;
}

/**
 * Commands for the controls inside, with no element, focus scope or keys of their own: for commands that are available
 * everywhere in the workbench, such as the New menu's. The workbench lists them in its palette separately.
 */
export function CommandProvider({ commands, children }: { readonly commands: CommandRegistry; readonly children?: ComponentChildren }) {
  const parent = useContext(ScopeContext);
  const chain = useMemo(() => ({ registry: commands, parent }), [commands, parent]);
  return <ScopeContext.Provider value={chain}>{children}</ScopeContext.Provider>;
}

/** Re-render when any registry in the chain publishes. */
function useChainSnapshot(chain: ScopeChain | null): void {
  const [, setVersion] = useState(0);
  useLayoutEffect(() => {
    const stops: (() => void)[] = [];
    for (let link = chain; link !== null; link = link.parent) stops.push(link.registry.subscribe(() => setVersion((version) => version + 1)));
    return () => { for (const stop of stops) stop(); };
  }, [chain]);
}

/** Whether a control here could reach a command: for a view that shows a control only where its command exists. */
export function useCommandAvailable(id: string): boolean {
  const chain = useContext(ScopeContext);
  useChainSnapshot(chain);
  return findCommand(chain, id) !== null;
}

function useScopeCommand(id: string): { readonly registry: CommandRegistry; readonly command: WorkbenchCommand } {
  const chain = useContext(ScopeContext);
  if (chain === null) throw new Error(`Command control "${id}" is not inside a CommandScope.`);
  useChainSnapshot(chain);
  const found = findCommand(chain, id);
  if (found === null) throw new Error(`Command "${id}" is not defined in this scope.`);
  return found;
}

function tooltipOf(command: WorkbenchCommand): string | undefined {
  if (command.disabled === true && command.disabledReason !== undefined) return command.disabledReason;
  return command.shortcut === undefined ? undefined : `${command.label} (${command.shortcut})`;
}

type ButtonProps = Omit<JSX.IntrinsicElements["button"], "onClick" | "disabled" | "type" | "ref"> & {
  readonly command: string;
  /** `icon` shows the command's icon with its label as the name and tooltip; without a known icon it shows text. */
  readonly display?: "text" | "icon";
  /** Text for this place in the view, such as a confirmation step; the palette keeps the command's label. */
  readonly children?: ComponentChildren;
  /** Keep a disabled button focusable only when its reason must remain directly available. */
  readonly focusableWhenDisabled?: boolean;
};

/** A button drawn from a command: label, icon, tooltip, shortcut and enabled state all come from its definition. */
export function CommandButton({ command: id, display = "text", children, focusableWhenDisabled = false, ...rest }: ButtonProps) {
  const { registry, command } = useScopeCommand(id);
  const run = (): void => { registry.execute(id); };
  const disabledWithReason = focusableWhenDisabled && command.disabled === true && command.disabledReason !== undefined;
  const [reasonId] = useState(() => `tkr-command-disabled-reason-${++disabledReasonsMade}`);
  const describedBy = disabledWithReason
    ? [rest["aria-describedby"], reasonId].filter(Boolean).join(" ")
    : rest["aria-describedby"];
  const shared = {
    [COMMAND_CONTROL_ATTRIBUTE]: id,
    ...(command.disabled === true ? disabledWithReason ? { "aria-disabled": true } : { disabled: true } : {}),
  } as const;
  const keys = command.keys?.replace(/\bCtrl\+/g, "Control+");
  return <Fragment>
    {display === "icon" && command.icon !== undefined && isIconName(command.icon)
      ? <IconAction {...rest} {...shared} aria-describedby={describedBy} icon={command.icon} label={command.label} {...(keys === undefined ? {} : { shortcut: keys })} onClick={run} />
      : <button {...rest} {...shared} aria-describedby={describedBy} type="button" aria-keyshortcuts={keys} title={typeof rest.title === "string" ? rest.title : tooltipOf(command)} onClick={run}>
        {children ?? command.label}
      </button>}
    {disabledWithReason ? <span id={reasonId} class="tkr-visually-hidden">{command.disabledReason}</span> : null}
  </Fragment>;
}

/** A menu item drawn from a command, for a `CommandMenu` or any `role="menu"` container. */
/**
 * How a menu shows on/off state (story 30.3). `radio`: one item is the current choice, such as the board mode, and
 * choosing closes the menu. `checkbox`: each item is a switch, such as an overlay, and the menu stays open so several
 * can be changed in turn. The state comes from the caller; the command still does the work.
 */
export interface CommandMenuChecks {
  readonly role: "radio" | "checkbox";
  readonly isChecked: (id: string) => boolean;
  /** Text shown in the menu in place of the command's palette label, such as "Walls" for "Show Walls Guides". */
  readonly itemLabel?: (id: string) => string | undefined;
  /** Extra attributes for an item, such as a stable data attribute for tests and styling. */
  readonly itemAttributes?: (id: string) => Readonly<Record<string, string>>;
  /** A heading shown above an item, starting a group, such as "Regions". */
  readonly headingBefore?: (id: string) => string | undefined;
}

export function CommandMenuItem({ command: id, onRan, checks }: { readonly command: string; readonly onRan?: () => void; readonly checks?: CommandMenuChecks }) {
  const { registry, command } = useScopeCommand(id);
  const role = checks === undefined ? "menuitem" : checks.role === "radio" ? "menuitemradio" : "menuitemcheckbox";
  const disabledWithReason = command.disabled === true && command.disabledReason !== undefined;
  const [reasonId] = useState(() => `tkr-command-disabled-reason-${++disabledReasonsMade}`);
  return <Fragment>
    <button type="button" role={role} class="tkr-command-menu-item" {...{ [COMMAND_CONTROL_ATTRIBUTE]: id }}
      {...(checks?.itemAttributes?.(id) ?? {})}
      aria-checked={checks === undefined ? undefined : checks.isChecked(id)}
      {...(disabledWithReason ? { "aria-disabled": true, "aria-describedby": reasonId } : { disabled: command.disabled === true })}
      aria-keyshortcuts={command.keys}
      title={disabledWithReason ? command.disabledReason : command.description ?? tooltipOf(command)}
      onClick={() => { if (registry.execute(id) && checks?.role !== "checkbox") onRan?.(); }}>
      {checks === undefined ? null : <span class="tkr-command-menu-check" aria-hidden="true">{checks.isChecked(id) ? (checks.role === "radio" ? "●" : "✓") : ""}</span>}
      <span>{checks?.itemLabel?.(id) ?? command.label}</span>
      {command.shortcut === undefined ? null : <kbd class="tkr-command-kbd">{command.shortcut}</kbd>}
    </button>
    {disabledWithReason ? <span id={reasonId} class="tkr-visually-hidden">{command.disabledReason}</span> : null}
  </Fragment>;
}

/**
 * A menu of commands, used as a dropdown or a right-click menu. Arrow keys move between items, Home and End jump, and
 * Escape or running an item closes it and hands focus back.
 */
export function CommandMenu({ commands: ids, label, onClose, context = false, checks }: {
  readonly commands: readonly string[];
  readonly label: string;
  readonly onClose: () => void;
  /** A right-click menu, anchored to its element by the stylesheet (inline positions are forbidden by the CSP). */
  readonly context?: boolean;
  readonly checks?: CommandMenuChecks;
}) {
  const menu = useRef<HTMLDivElement>(null);
  // Before the first paint, so the menu is never drawn clipped.
  useLayoutEffect(() => {
    // The top layer draws the menu above every pane, so a drawer that hides its overflow cannot clip it. The stylesheet
    // places it by its button; without anchor positioning it stays an ordinary dropdown.
    const element = menu.current;
    if (context && element !== null && typeof element.showPopover === "function" && typeof CSS !== "undefined" && CSS.supports("anchor-name", "--tkr-menu") && element.parentElement?.matches(".tkr-command-menu-button") === true) {
      element.popover = "manual";
      element.showPopover();
    }
  }, []);
  // Also before the first paint: a key pressed as soon as the menu shows must not reach another item, or the element behind it.
  useLayoutEffect(() => {
    const items = menu.current?.querySelectorAll<HTMLButtonElement>("[role^=menuitem]:not(:disabled)");
    // A choice menu opens on the current choice, like a native select.
    const current = [...(items ?? [])].find((item) => item.getAttribute("aria-checked") === "true" && checks?.role === "radio");
    (current ?? items?.[0])?.focus();
  }, []);
  const onKeyDown = (event: KeyboardEvent): void => {
    const items = Array.from(menu.current?.querySelectorAll<HTMLButtonElement>("[role^=menuitem]:not(:disabled)") ?? []);
    const index = items.indexOf(document.activeElement as HTMLButtonElement);
    const move = (to: number): void => { event.preventDefault(); items[(to + items.length) % items.length]?.focus(); };
    if (event.key === "ArrowDown") move(index + 1);
    else if (event.key === "ArrowUp") move(index - 1);
    else if (event.key === "Home") move(0);
    else if (event.key === "End") move(items.length - 1);
    else if (event.key === "Escape") { event.preventDefault(); event.stopPropagation(); onClose(); }
  };
  return <div ref={menu} role="menu" aria-label={label} class={context ? "tkr-command-menu tkr-command-context-menu" : "tkr-command-menu"} onKeyDown={onKeyDown}>
    {ids.map((id) => {
      const heading = checks?.headingBefore?.(id);
      const item = <CommandMenuItem key={id} command={id} onRan={onClose} {...(checks === undefined ? {} : { checks })} />;
      return heading === undefined ? item : <Fragment key={id}><div class="tkr-command-menu-heading" role="presentation">{heading}</div>{item}</Fragment>;
    })}
  </div>;
}

/**
 * A button that opens a dropdown menu of commands, such as a New menu. Opening the menu is not itself
 * an action; each item is a command. Escape, running an item or a click elsewhere closes it and hands focus back.
 */
export function CommandMenuButton({ commands: ids, label, children, class: className, icon, title, checks }: {
  readonly commands: readonly string[];
  /** The menu's name, and the button's accessible name when it shows an icon. */
  readonly label: string;
  /** Visible button content; defaults to the label. */
  readonly children?: ComponentChildren;
  readonly class?: string;
  /** Show this icon from the editor icon set instead of text. */
  readonly icon?: string;
  /** The button's tooltip; an icon button shows its label when this is absent. */
  readonly title?: string;
  readonly checks?: CommandMenuChecks;
}) {
  const [open, setOpen] = useState(false);
  const wrap = useRef<HTMLSpanElement>(null);
  const button = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    if (!open) return undefined;
    const outside = (event: MouseEvent): void => {
      if (event.target instanceof Node && wrap.current !== null && !wrap.current.contains(event.target)) setOpen(false);
    };
    document.addEventListener("mousedown", outside);
    return () => document.removeEventListener("mousedown", outside);
  }, [open]);
  const close = (): void => {
    setOpen(false);
    queueMicrotask(() => {
      // The command may have moved the keyboard itself, for example into a field it opened: leave it there.
      const active = document.activeElement;
      if (active === null || active === document.body || wrap.current?.contains(active) === true) button.current?.focus();
    });
  };
  const iconName = icon !== undefined && isIconName(icon) ? icon : null;
  return <span ref={wrap} class={className === undefined ? "tkr-command-menu-button" : `tkr-command-menu-button ${className}`}>
    <button ref={button} type="button" aria-haspopup="menu" aria-expanded={open} aria-label={label}
      title={title ?? (iconName === null ? undefined : label)}
      onClick={() => setOpen((current) => !current)}
      onKeyDown={(event) => {
        if (event.key === "ArrowDown") { event.preventDefault(); setOpen(true); return; }
        // Escape must dismiss the menu even before its focus effect has moved focus inside it; otherwise the next
        // click on this button closes the menu instead of opening it.
        if (event.key === "Escape" && open) { event.preventDefault(); event.stopPropagation(); close(); }
      }}>
      {iconName === null ? children ?? label : <IconGlyph icon={iconName} />}
    </button>
    {open ? <CommandMenu commands={ids} label={label} onClose={close} context {...(checks === undefined ? {} : { checks })} /> : null}
  </span>;
}

/**
 * A right-click menu for an element: spread `onContextMenu` on it and render `menu` (null while closed) inside a
 * positioned container next to it. The menu opens for a right click or the context-menu key, anchored to the element
 * rather than the pointer (the strict CSP forbids inline positions), and closes on Escape, on running an item or on a
 * click elsewhere, handing focus back to the element.
 */
export function useCommandContextMenu(ids: readonly string[], label: string): {
  readonly onContextMenu: (event: MouseEvent) => void;
  readonly menu: JSX.Element | null;
} {
  const [invoker, setInvoker] = useState<HTMLElement | null | undefined>(undefined);
  const close = (): void => {
    const target = invoker ?? null;
    setInvoker(undefined);
    if (target !== null && target.isConnected) queueMicrotask(() => target.focus());
  };
  useEffect(() => {
    if (invoker === undefined) return undefined;
    const outside = (event: MouseEvent): void => {
      if (event.target instanceof Element && event.target.closest(".tkr-command-context-menu") === null) setInvoker(undefined);
    };
    document.addEventListener("mousedown", outside);
    return () => document.removeEventListener("mousedown", outside);
  }, [invoker]);
  return {
    onContextMenu: (event) => {
      event.preventDefault();
      setInvoker(event.currentTarget instanceof HTMLElement ? event.currentTarget : null);
    },
    menu: invoker === undefined ? null : <CommandMenu commands={ids} label={label} onClose={close} context />,
  };
}
