import type { CommandRegistry, WorkbenchCommand } from "@tk-reawakened/editor-model";
import { COMMAND_CONTROL_ATTRIBUTE, COMMAND_SCOPE_ATTRIBUTE, commandScopeRegistry } from "./command-scope.tsx";

const SURFACE = "[data-tkr-editor]";
const SCOPE = `[${COMMAND_SCOPE_ATTRIBUTE}]`;
const BOARD_SHELF = ".tkr-workbench-inspector";
const ACTIVE_EDITOR_PANE = ".tkr-editor-slot[data-active-editor-pane='true']";
const CONTROLS = "button, select, input[type=checkbox], input[type=radio], input[type=color], summary";

function available(element: HTMLElement): boolean {
  if (!element.isConnected || element.closest('[hidden], [inert], [aria-hidden="true"]')) return false;
  for (let parent: HTMLElement | null = element; parent !== null; parent = parent.parentElement) {
    const computed = getComputedStyle(parent);
    if (computed.display === "none" || computed.visibility === "hidden") return false;
  }
  return true;
}

function disabled(element: HTMLElement): boolean {
  return element.matches(':disabled') || element.closest('[aria-disabled="true"]') !== null;
}

function nameOf(element: HTMLElement): string {
  const labelled = element.getAttribute("aria-labelledby")?.split(/\s+/).map((id) => element.ownerDocument.getElementById(id)?.textContent ?? "").join(" ");
  const labels = element instanceof HTMLInputElement || element instanceof HTMLSelectElement
    ? Array.from(element.labels ?? []).map((label) => label.textContent).join(" ") : "";
  return (labelled || element.getAttribute("aria-label") || labels || element.textContent || "").replace(/\s+/g, " ").trim();
}

/**
 * List the focused editor's commands in the workbench registry.
 *
 * Declared commands (ADR 0038 amendment, story 11.31) come from the `CommandScope` elements of the focused editor, or
 * from a focused scope outside any editor tab, such as the history panel. Until every editor is converted, the focused
 * editor's other accessible controls are also adapted to commands that click them (#2936); a control drawn from a
 * declared command is skipped, so nothing is listed twice. Data cells and asset choices are not commands. A field
 * command reveals/focuses its native picker.
 * docs/editor-features.md#focused-editor-actions
 */
export function connectEditorCommands(scope: HTMLElement, registry: CommandRegistry): () => void {
  let active: HTMLElement | null = null;
  let activeDocument: HTMLElement | null = null;
  let unregister = (): void => {};
  let previous: { element: HTMLElement; label: string; disabled: boolean; shortcut: string | null; commandId: string | null }[] = [];
  let sequence = 0;
  let initialized = false;
  const ids = new WeakMap<HTMLElement, number>();
  let disposed = false;
  let previousDeclared = "";
  let previousRoot: HTMLElement | null = null;
  const watched = new Map<CommandRegistry, () => void>();
  // A command whose inputs did not change keeps its object, so a native menu click published with it still matches
  // the registered command after an unrelated control changes (#5073).
  const declaredCache = new WeakMap<WorkbenchCommand, { readonly element: HTMLElement; readonly root: HTMLElement | null; readonly shelf: HTMLElement | null; readonly command: WorkbenchCommand }>();
  const adaptedCache = new WeakMap<HTMLElement, { readonly key: string; readonly owner: HTMLElement | null; readonly command: WorkbenchCommand }>();
  const noSave: WorkbenchCommand = { id: "file.save", category: "File", label: "Save", shortcut: "Ctrl+S", disabled: true, run: () => {} };
  // The editor tab, or a command scope outside any tab, that a focused element belongs to.
  const rootOf = (element: Element): HTMLElement | null => {
    const root = element.closest<HTMLElement>(SURFACE) ?? element.closest<HTMLElement>(BOARD_SHELF) ?? element.closest<HTMLElement>(SCOPE);
    return root !== null && scope.contains(root) ? root : null;
  };

  const refresh = (): void => {
    if (disposed) return;
    const activePane = scope.querySelector<HTMLElement>(ACTIVE_EDITOR_PANE);
    if (activePane !== null) {
      const elected = Array.from(activePane.querySelectorAll<HTMLElement>(SURFACE)).find(available) ?? null;
      if (activeDocument !== elected) {
        if (active === activeDocument || active?.closest(".tkr-editor-slot") != null || active?.matches(BOARD_SHELF) === true) active = elected;
        activeDocument = elected;
      }
    } else if (activeDocument === null || !scope.contains(activeDocument) || !available(activeDocument)) {
      activeDocument = Array.from(scope.querySelectorAll<HTMLElement>(`.tkr-editor-slot ${SURFACE}`)).find(available) ?? null;
    }
    if (active === null || !scope.contains(active) || !available(active)) active = activeDocument;
    const root = active;
    const title = root?.getAttribute("data-tkr-editor") ?? "Editor";
    const surface = root !== null && root.matches(SURFACE);
    // Declared commands of this root's scopes: the root itself when it is a scope, and the scopes inside it that no
    // nested editor tab owns.
    const ownScopes = root === null ? [] : [root, ...Array.from(root.querySelectorAll<HTMLElement>(SCOPE))]
      .filter((element) => element.matches(SCOPE) && element.closest(SURFACE) === (surface ? root : null));
    const visibleBoardShelf = root !== null && root === activeDocument && root.getAttribute("data-tkr-editor") === "Board"
      ? scope.querySelector<HTMLElement>(`${BOARD_SHELF}:not([hidden])`) : null;
    // Nested editor surfaces inherit declared scopes from their own active document, nearest ancestor first.
    const inheritedScopes: HTMLElement[] = [];
    if (root !== null && !surface && root.matches(SCOPE)) {
      for (let parent = root.parentElement; parent !== null; parent = parent.parentElement) {
        if (parent.matches(SCOPE)) inheritedScopes.push(parent);
        if (parent.matches(SURFACE) || parent.matches(BOARD_SHELF)) break;
      }
    }
    if (root !== null && activeDocument !== null && activeDocument !== root && activeDocument.contains(root)) {
      for (let parent = root.parentElement; parent !== null; parent = parent.parentElement) {
        if (parent.matches(SCOPE) && !inheritedScopes.includes(parent)) inheritedScopes.push(parent);
        if (parent === activeDocument) break;
      }
    }
    const scopeElements = [...(visibleBoardShelf === null ? ownScopes : [...ownScopes, ...visibleBoardShelf.querySelectorAll<HTMLElement>(SCOPE)]), ...inheritedScopes];
    const declared: { readonly element: HTMLElement; readonly registry: CommandRegistry; readonly command: WorkbenchCommand }[] = [];
    const declaredIds = new Set<string>();
    // The focused document's marked Save control is File → Save, so its own command is not listed a second time.
    const saveIds = new Set(Array.from(activeDocument?.querySelectorAll("[data-editor-save]") ?? [], (control) => control.getAttribute(COMMAND_CONTROL_ATTRIBUTE)));
    for (const element of scopeElements) {
      const local = commandScopeRegistry(element);
      if (local === undefined) continue;
      for (const command of local.getCommands()) {
        if (saveIds.has(command.id)) continue;
        if (declaredIds.has(command.id)) continue;
        declaredIds.add(command.id);
        declared.push({ element, registry: local, command });
      }
    }
    const registries = new Set(declared.map((entry) => entry.registry));
    for (const [local, stop] of watched) if (!registries.has(local)) { stop(); watched.delete(local); }
    for (const local of registries) if (!watched.has(local)) watched.set(local, local.subscribe(refresh));
    const declaredSignature = declared.map(({ command }) =>
      `${command.id}\u0000${command.label}\u0000${command.disabled === true ? command.disabledReason ?? "" : "\u0001"}`).join("\u0002");
    const controls = surface ? Array.from(root.querySelectorAll<HTMLElement>(CONTROLS)) : [];
    // Auxiliary scopes own their focused commands, not the document's Save action.
    if (activeDocument !== null && activeDocument !== root) {
      for (const control of activeDocument.querySelectorAll<HTMLElement>("[data-editor-save]")) controls.push(control);
    }
    const next = controls
      .filter((element) => element.closest(SURFACE) === (element.hasAttribute("data-editor-save") ? activeDocument : root)
        && (element.hasAttribute("data-editor-save") || !element.hasAttribute(COMMAND_CONTROL_ATTRIBUTE))
        && element.closest('[role=grid], [role=listbox], [role=tree], [data-editor-commands="exclude"]') === null
        && (element.hasAttribute("data-editor-save") || available(element)))
      .map((element) => ({ element, label: nameOf(element), disabled: disabled(element), shortcut: element.getAttribute("aria-keyshortcuts"), commandId: element.getAttribute("data-editor-command-id") }))
      .filter((entry) => entry.label !== "");
    if (initialized && previousRoot === root && declaredSignature === previousDeclared && next.length === previous.length && next.every((entry, i) => {
      const old = previous[i]!;
      return entry.element === old.element && entry.label === old.label && entry.disabled === old.disabled
        && entry.shortcut === old.shortcut && entry.commandId === old.commandId;
    })) return;
    initialized = true;
    previous = next;
    previousDeclared = declaredSignature;
    previousRoot = root;
    unregister();
    const declaredCommand = (element: HTMLElement, command: WorkbenchCommand): WorkbenchCommand => ({
      ...command,
      // Commands captured before a focus/tab change can never act on a scope that is no longer the focused one.
      run: () => {
        if (disposed || active !== root || root === null || !scope.contains(element)
          || !(root.contains(element) || element.contains(root) || visibleBoardShelf?.contains(element) === true
            || (activeDocument !== null && activeDocument.contains(element) && element.contains(root))) || !available(element)) return;
        commandScopeRegistry(element)?.execute(command.id);
      },
    });
    const declaredCommands = declared.map(({ element, command }): WorkbenchCommand => {
      const cached = declaredCache.get(command);
      if (cached !== undefined && cached.element === element && cached.root === root && cached.shelf === visibleBoardShelf) return cached.command;
      const wrapped = declaredCommand(element, command);
      declaredCache.set(command, { element, root, shelf: visibleBoardShelf, command: wrapped });
      return wrapped;
    });
    const adapted = next.filter((entry) => !declaredIds.has(entry.commandId ?? "")).map((entry): WorkbenchCommand => {
      const { element } = entry;
      if (!ids.has(element)) ids.set(element, ++sequence);
      const save = element.hasAttribute("data-editor-save");
      const owner = save ? activeDocument : root;
      const field = element instanceof HTMLSelectElement || (element instanceof HTMLInputElement && element.type === "color");
      const id = save ? "file.save" : entry.commandId ?? `editor.action.${ids.get(element)}`;
      const label = save ? "Save" : `${title}: ${field ? "Change " : ""}${entry.label}${field ? "…" : ""}`;
      const shortcut = save ? "Ctrl+S" : entry.shortcut;
      const key = [id, label, entry.disabled ? "1" : "0", shortcut ?? "\u0001", field ? "1" : "0"].join("\u0000");
      const cached = adaptedCache.get(element);
      if (cached !== undefined && cached.key === key && cached.owner === owner) return cached.command;
      const command: WorkbenchCommand = {
        id,
        category: save ? "File" : "Edit",
        label,
        disabled: entry.disabled,
        ...(shortcut === null ? {} : { shortcut }),
        run: () => {
          // A captured Save follows the document, while other adapted actions require their scope to retain focus.
          if (disposed || (save ? activeDocument : active) !== owner || owner === null || !scope.contains(owner)
              || !owner.contains(element) || !(save ? available(owner) : available(element)) || disabled(element)) return;
          for (let parent = element.parentElement; parent !== null && parent !== owner; parent = parent.parentElement) {
            if (parent instanceof HTMLDetailsElement) parent.open = true;
          }
          if (!save) element.focus();
          if (!field) element.click();
        },
      };
      adaptedCache.set(element, { key, owner, command });
      return command;
    });
    const commands = [...declaredCommands, ...adapted];
    if (!commands.some((command) => command.id === "file.save")) commands.push(noSave);
    unregister = registry.registerMany(commands);
  };
  const onFocus = (event: Event): void => {
    const root = event.target instanceof Element ? rootOf(event.target) : null;
    if (root !== null) {
      active = root;
      const slot = root.closest(".tkr-editor-slot");
      if (slot !== null && root.matches(SURFACE)) {
        // A nested editor (for example, a script's test fixtures) may have commands but owns no tab Save.
        activeDocument = root;
        for (let parent = root.parentElement; parent !== null && parent !== slot; parent = parent.parentElement) {
          if (parent.matches(SURFACE)) activeDocument = parent;
        }
      }
      refresh();
    } else if (event.target instanceof Element && event.target.closest('[role="tab"]')) {
      active = null;
      refresh();
    }
  };
  scope.addEventListener("focusin", onFocus);
  scope.addEventListener("pointerdown", onFocus);
  const observer = new MutationObserver(refresh);
  observer.observe(scope, { subtree: true, childList: true, characterData: true, attributes: true,
    attributeFilter: ["disabled", "hidden", "inert", "aria-disabled", "aria-hidden", "aria-label", "aria-labelledby", "aria-keyshortcuts", "class", "style", "data-active-editor-pane", "data-tkr-editor", "data-editor-command-id", COMMAND_SCOPE_ATTRIBUTE, COMMAND_CONTROL_ATTRIBUTE] });
  refresh();
  return () => {
    disposed = true;
    observer.disconnect();
    for (const stop of watched.values()) stop();
    watched.clear();
    scope.removeEventListener("focusin", onFocus);
    scope.removeEventListener("pointerdown", onFocus);
    unregister();
  };
}
