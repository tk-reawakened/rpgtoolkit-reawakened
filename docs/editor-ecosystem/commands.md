# Adding an editor command

* **Rule:** [ADR 0038](../adr/0038-every-editor-action-is-a-registered-command.md), accepted 2026-12-01 with its amendment (decisions 8 to 10). Delivered by story 11.31 ([#3746](https://github.com/tk-reawakened/rpgtoolkit-reawakened/issues/3746)).
* **Code:** `packages/editor-model/src/command-definitions.ts` (definitions), `packages/editor-ui/src/command-scope.tsx` (controls, menus, keys), `packages/editor-ui/src/editor-commands.ts` (the workbench palette bridge), `tools/editor-ui-toolchain/command-check.mjs` (the check).
* **Worked example:** the History panel, `packages/editor-model/src/history-commands.ts` and `packages/editor-ui/src/document-history-view.tsx`.

## In plain terms

Anything a creator can make the editor do is a **command**. You write the command once: its name, what it does, when it is available and the action itself. The button, the menu item, the keyboard shortcut and the command palette entry are all drawn from that one definition. A button cannot disagree with the palette, and moving an action from a text button to an icon or a menu changes only the layout.

An editor's commands are in the palette while that editor has focus, and leave when it loses focus or closes.

## 1. Define the commands

Put the definitions in `editor-model`, next to the editor's model, so they need no DOM and can be tested in plain Node tests. The context type is what the commands read and call; it can be the editor's model or a small interface over the view's state.

```ts
// packages/editor-model/src/shelf-commands.ts
import { defineCommands } from "./command-definitions.ts";

export interface ShelfCommandContext {
  readonly items: number;
  readonly add: () => void;
}

export const SHELF_COMMANDS = defineCommands<ShelfCommandContext>([
  {
    id: "shelf.add",                       // stable: <area>.<action>, lower camel case, never reused
    label: "Add Item to Shelf",            // shown on buttons, menus and in the palette
    description: "Puts one more item on the shelf. The count goes up by one at once; nothing is saved.",
    category: "Edit",                      // File, Edit, Selection, View, Go, Run or Help
    keys: "Ctrl+Shift+A",                  // optional; Ctrl also means Cmd on macOS
    icon: "plus",                          // optional; a name from the editor icon set
    enabled: (shelf) => shelf.items < 9 || "The shelf is full",
    run: (shelf) => shelf.add(),
  },
]);
```

Export the set from `packages/editor-model/src/index.ts`.

* **`description`** is required and follows the help-text rule in `AGENTS.md`: first what it does in plain words, then exactly what happens (what changes, whether anything is saved, whether it asks first).
* **`enabled`** returns `true` or the reason the command is unavailable. The reason is shown in the palette and as the disabled button's tooltip. A command with nothing to act on is disabled, not hidden (ADR 0038 decision 4).
* **`run`** checks `enabled` again before acting, so a command captured earlier cannot act on a state that no longer allows it.
* `defineCommands` throws when the module loads if an id is malformed or repeated, a label or description is empty, the category is unknown or the key binding cannot be parsed.

## 2. Use them in the view

```tsx
import { SHELF_COMMANDS, type ShelfCommandContext } from "@tk-reawakened/editor-model";
import { CommandButton, CommandScope, useEditorCommands } from "./command-scope.tsx";

export function ShelfView() {
  const [items, setItems] = useState(0);
  const commands = useEditorCommands<ShelfCommandContext>(SHELF_COMMANDS, { items, add: () => setItems((n) => n + 1) });
  return <CommandScope commands={commands} as="section" class="tkr-shelf" aria-label="Shelf">
    <CommandButton command="shelf.add" />                 {/* text button with the label */}
    <CommandButton command="shelf.add" display="icon" />  {/* icon; label as name and tooltip */}
    <CommandButton command="shelf.add">Add one</CommandButton> {/* wording for this place */}
  </CommandScope>;
}
```

* **`useEditorCommands`** binds the set to the view's current state and re-checks `enabled` after each render.
* **`CommandScope`** renders the view's own root element (`as`), so it adds no wrapper. It provides the commands to the controls inside it, runs their key bindings, and is how the workbench finds them.
* **`CommandButton`** takes its label, icon, tooltip, shortcut and enabled state from the command. Children change only the text in this place; the palette keeps the command's label.
* **`CommandMenu`** and **`CommandMenuItem`** draw a menu from command ids. **`useCommandContextMenu(ids, label)`** gives an element a right-click menu anchored to it (the strict CSP forbids positioning it at the pointer).
* A form's `onSubmit` may call `commands.execute(id)` so Enter in a field runs the same command.

## Keys

A scope runs a command when a key press inside it matches the command's `keys` and the command is enabled. Keys are left alone in text fields, selects, Monaco and open dialogs. Do not bind keys the workbench already owns: F1, Ctrl+Shift+P, Ctrl+S, Ctrl+Z and Ctrl+Y.

## Selections are not commands

Picking a row, a file, a tile or a cell is a selection, not an action. Mark such a control `data-editor-commands="exclude"`; the palette and the check both leave it alone. An action on one listed item, such as "Delete it anyway" for one file in a restore report, needs a command that takes its target. ADR 0038 leaves that shape to its first caller; until then such a control keeps its handler and stays on the allow-list.

## Hosts

* **Browser and PWA:** the workbench lists the focused scope's commands in the palette and the application menu. A focused panel outside the editor tabs, such as History, counts as focused.
* **VS Code:** buttons and keys work inside the webview through the same scope. The webview does not yet contribute its commands to VS Code's own palette; when it does, it uses the same ids (ADR 0038 decision 5).
* **Unconverted editors:** until each is converted, the palette still adapts their visible controls (#2936). Controls drawn from a command are skipped, so nothing is listed twice.

## The check

`pnpm editor-ui-toolchain:test` fails when a control in `packages/editor-ui/src` has its own `onClick` instead of a command, unless it is a marked selection. Files written before the toolkit are listed with their exact count in `tools/editor-ui-toolchain/command-check-allowlist.json`. That list is a logged rule exception whose way out is [#3748](https://github.com/tk-reawakened/rpgtoolkit-reawakened/issues/3748). It may only shrink: when you convert controls, lower the file's count in the same change, or remove its row at zero. `node tools/editor-ui-toolchain/command-check.mjs` prints the current counts. The same tests fail on a command id declared by two sets.
