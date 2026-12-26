import { FILES_COMMANDS, isSoundBankAssetPath, type FilesCommandContext, type ProjectTree, type TreeOpenResult, type TreeRow } from "@tk-reawakened/editor-model";
import { useEffect, useLayoutEffect, useRef, useState } from "preact/hooks";
import { CommandButton, CommandScope, useCommandContextMenu, useEditorCommands } from "./command-scope.tsx";
import { IconGlyph } from "./icon-action.tsx";
import { FOLDER_KIND, navigatorKindForDocument, navigatorKindForPath } from "./navigator-kind.ts";
import { useDocumentSnapshot } from "./use-document.ts";

let viewsMade = 0;

export interface FilesViewProps {
  readonly tree: ProjectTree;
  /** Called after a file opens, so the host can show its editor (a Toolkit document) in a tab. */
  readonly onOpened?: (result: Extract<TreeOpenResult, { readonly ok: true }>, row: TreeRow) => void;
  /**
   * Import the selected `.brd` as its same-stem scene and open it. The host reviews and writes; this view only shows
   * the person-facing failure, or nothing when the import succeeded or was cancelled.
   */
  readonly onImportBoard?: (path: string) => Promise<string | null>;
  /**
   * Make the selected SoundFont the owning game's default. The host applies it through the game-settings document and
   * returns the sentence to show, or `null` for none. Absent where the host cannot reach that document.
   */
  readonly onUseAsGameSoundFont?: (path: string) => Promise<string | null>;
}

/** What opening a file does, in words for a person choosing: the row's own label and the toolbar's. */
function routeNote(row: TreeRow): string {
  if (row.kind === "directory") return row.expanded ? "folder, open" : "folder, closed";
  if (row.route === "document") return `${row.documentKind ?? "document"} editor`;
  if (row.route === "viewer") return "read-only image viewer";
  if (row.route === "audio") return isSoundBankAssetPath(row.path) ? "read-only SoundFont test" : "read-only audio player";
  if (row.route === "external") return "opens in another application";
  return "cannot be opened here";
}

/**
 * The project file tree (T-03). One tab stop (a roving tabindex) that moves with the arrow keys; Right and Left open and
 * close a folder. Opening, renaming, deleting and importing a board are the Files list's declared commands (story 11.30,
 * ADR 0038): Enter, F2 and Delete, the row's right-click menu and the command palette all run them. A refusal or a host
 * failure is shown in a live region; nothing is renamed or deleted without the tree's own checks and, for delete, the
 * user's confirmation. Creating files, refreshing and packaging are the navigator's and the File menu's commands.
 */
export function FilesView({ tree, onOpened, onImportBoard, onUseAsGameSoundFont }: FilesViewProps) {
  const snapshot = useDocumentSnapshot(tree);
  const [ids] = useState(() => {
    viewsMade += 1;
    return `tkr-files-${viewsMade}`;
  });
  const [selected, setSelected] = useState<string | null>(null);
  const [renaming, setRenaming] = useState<string | null>(null);
  const [draft, setDraft] = useState("");
  const [busy, setBusy] = useState(false);
  const [importMessage, setImportMessage] = useState("");
  const [statusMessage, setStatusMessage] = useState("");
  const focusRow = useRef(false);
  const list = useRef<HTMLDivElement>(null);
  const rows = snapshot.rows;
  const current = rows.find((row) => row.path === selected) ?? null;
  /** After a delete, the rows that take over from the deleted one, nearest first: those below it, then those above. */
  const heirs = useRef<readonly string[]>([]);
  const heir = (listed: readonly TreeRow[]): TreeRow | null => {
    for (const path of heirs.current) {
      const row = listed.find((candidate) => candidate.path === path);
      if (row !== undefined) return row;
    }
    return null;
  };
  const active = current ?? heir(rows) ?? rows[0] ?? null;

  useEffect(() => {
    void tree.refresh();
  }, [tree]);

  // Before paint: an effect left over from the last render would otherwise use up the request on the row still current then.
  useLayoutEffect(() => {
    if (!focusRow.current) return;
    focusRow.current = false;
    list.current?.querySelector<HTMLElement>('[tabindex="0"]')?.focus();
  });

  // Folding a folder removes its rows. When the row with the keyboard goes, the list's current row takes it over.
  const focused = useRef<Element | null>(null);
  useLayoutEffect(() => {
    if (focused.current === null || focused.current.isConnected) return;
    focused.current = null;
    if (document.activeElement === null || document.activeElement === document.body) {
      list.current?.querySelector<HTMLElement>('[tabindex="0"]')?.focus();
    }
  }, [rows]);

  const select = (path: string): void => {
    // Selecting the same row draws nothing, so the keyboard moves to it now (#5373). A request left for the next render
    // would wait, and take the keyboard from a menu opened next (#5371).
    focusRow.current = path !== selected;
    if (!focusRow.current) list.current?.querySelector<HTMLElement>('[tabindex="0"]')?.focus();
    setSelected(path);
  };
  const run = (action: () => Promise<unknown>): void => {
    setBusy(true);
    void action().finally(() => setBusy(false));
  };
  const open = (row: TreeRow): void => {
    if (row.kind === "directory") {
      run(() => tree.toggle(row.path));
      return;
    }
    run(async () => {
      const result = await tree.open(row.path);
      if (result.ok) onOpened?.(result, row);
    });
  };
  const remove = (row: TreeRow): void => {
    const at = rows.findIndex((candidate) => candidate.path === row.path);
    const next = [...rows.slice(at + 1), ...rows.slice(0, at).reverse()].map((candidate) => candidate.path);
    setSelected(row.path);
    run(async () => {
      // Set before the list changes, so the keyboard goes straight to the neighbour (#5357).
      heirs.current = next;
      const result = await tree.remove(row.path);
      const neighbour = result.ok ? heir(tree.getSnapshot().rows) : null;
      if (neighbour !== null) setSelected((chosen) => chosen === row.path ? neighbour.path : chosen);
      heirs.current = [];
    });
  };
  const startRename = (row: TreeRow): void => {
    setRenaming(row.path);
    setDraft(row.name);
  };
  const commitRename = (): void => {
    if (renaming === null) return;
    const path = renaming;
    run(async () => {
      const result = await tree.rename(path, draft);
      if (result.ok) setRenaming(null);
    });
  };
  const importBoard = (path: string): void => {
    if (onImportBoard === undefined) return;
    setImportMessage("");
    run(async () => {
      try {
        const message = await onImportBoard(path);
        if (message !== null) setImportMessage(message);
      } catch (error) {
        setImportMessage(`Could not import ${path} as a scene: ${error instanceof Error ? error.message : String(error)}`);
      }
    });
  };

  // The commands act on the row a key was pressed on, otherwise on the selected row, or on the first row before anything
  // is selected. With the roving tab stop the focused row is the selected one; the key's own row is used regardless.
  const pressed = useRef<TreeRow | null>(null);
  const target = (): TreeRow | null => {
    const row = pressed.current ?? active;
    pressed.current = null;
    return row;
  };
  const commands = useEditorCommands<FilesCommandContext>(FILES_COMMANDS, {
    selection: active === null ? null : { path: active.path, kind: active.kind, expanded: active.kind === "directory" && active.expanded },
    busy,
    renaming: renaming !== null,
    canImportBoard: onImportBoard !== undefined,
    open: () => { const row = target(); if (row !== null) open(row); },
    rename: () => { const row = target(); if (row !== null) startRename(row); },
    remove: () => { const row = target(); if (row !== null) remove(row); },
    importBoardAsScene: () => { const row = target(); if (row !== null) importBoard(row.path); },
    canUseAsGameSoundFont: onUseAsGameSoundFont === undefined
      ? "This editor cannot change the game's SoundFont here"
      : active === null
        ? "Select a SoundFont (.sf2 or .sf3) in the Files list first"
        : active.kind !== "file" || !isSoundBankAssetPath(active.path)
          ? "Select a SoundFont (.sf2 or .sf3) in the Files list first"
          : busy ? "The Files list is still working" : true,
    useAsGameSoundFont: () => {
      const row = target();
      if (row === null || onUseAsGameSoundFont === undefined) return;
      setStatusMessage("");
      void onUseAsGameSoundFont(row.path).then((message) => {
        if (message !== null) setStatusMessage(message);
      }).catch((error: unknown) => {
        setStatusMessage(`The game's SoundFont could not be changed: ${error instanceof Error ? error.message : String(error)}`);
      });
    },
    confirmRename: commitRename,
    cancelRename: () => setRenaming(null),
  });
  const contextMenu = useCommandContextMenu(["files.open", "files.rename", "files.delete", "files.importBoardAsScene", "files.useAsGameSoundFont"], "File actions");

  const onKeyDown = (event: KeyboardEvent, row: TreeRow, index: number): void => {
    if (event.key === "Enter" || event.key === " " || event.key === "F2" || event.key === "Delete") {
      // The command runs as the key bubbles to the scope; it acts on this row, which becomes the selection.
      pressed.current = row;
      queueMicrotask(() => { pressed.current = null; });
      if (row.path !== active?.path) setSelected(row.path);
    }
    const move = (to: number): void => {
      event.preventDefault();
      const target = rows[Math.max(0, Math.min(rows.length - 1, to))];
      if (target !== undefined) select(target.path);
    };
    if (event.key === "ArrowDown") move(index + 1);
    else if (event.key === "ArrowUp") move(index - 1);
    else if (event.key === "Home") move(0);
    else if (event.key === "End") move(rows.length - 1);
    else if (event.key === "ArrowRight") {
      event.preventDefault();
      if (row.kind === "directory" && !row.expanded) open(row);
      else if (row.kind === "directory") move(index + 1);
    } else if (event.key === "ArrowLeft") {
      event.preventDefault();
      if (row.kind === "directory" && row.expanded) open(row);
      else {
        const parent = rows.slice(0, index).reverse().find((candidate) => candidate.kind === "directory" && candidate.depth === row.depth - 1);
        if (parent !== undefined) select(parent.path);
      }
    } else if (event.key === " ") {
      // Space opens like Enter; Enter, F2 and Delete reach the scope's commands by their key bindings.
      event.preventDefault();
      commands.execute("files.open");
    }
  };

  return (
    <CommandScope commands={commands} as="section" class="tkr-files" aria-label="Files"
      onKeyDown={(event) => event.target instanceof Node && list.current?.contains(event.target) ? undefined : false}>
      {importMessage.length === 0 ? null : <p class="tkr-files-import-status" role="alert">{importMessage}</p>}
      {statusMessage.length === 0 ? null : <p class="tkr-files-status" role="status">{statusMessage}</p>}
      {renaming === null ? null : (
        <div class="tkr-files-rename-row" role="group" aria-label={`Rename ${renaming}`}>
          <label for={`${ids}-name`}>New name for {renaming}</label>
          <input
            id={`${ids}-name`}
            type="text"
            value={draft}
            onInput={(event) => setDraft(event.currentTarget.value)}
            onKeyDown={(event) => {
              if (event.key === "Enter") commands.execute("files.confirmRename");
              else if (event.key === "Escape") commands.execute("files.cancelRename");
            }}
          />
          <CommandButton command="files.confirmRename" class="tkr-files-rename-ok">Rename</CommandButton>
          <CommandButton command="files.cancelRename" class="tkr-files-rename-cancel">Cancel</CommandButton>
        </div>
      )}
      <div class="tkr-files-tree-wrap">
        <div ref={list} class="tkr-files-tree" role="tree" aria-label="Project files" onFocusIn={(event) => { focused.current = event.target as Element; }}
          onFocusOut={(event) => {
            // The user moved on from a row that is still listed; only a row that was removed under the keyboard hands it over.
            // Switching to another window also sends this event, but the row is then still the active element.
            const left = event.target as Element;
            queueMicrotask(() => { if (left.isConnected && document.activeElement !== left && focused.current === left) focused.current = null; });
          }}>
          {rows.map((row, index) => {
            const kind = row.kind === "directory"
              ? FOLDER_KIND
              : navigatorKindForDocument(row.documentKind) ?? navigatorKindForPath(row.path);
            return (
              <div
                key={row.path}
                role="treeitem"
                data-editor-commands="exclude"
                class={row.path === active?.path ? "tkr-files-row tkr-files-row-selected" : "tkr-files-row"}
                tabIndex={row.path === active?.path ? 0 : -1}
                aria-level={row.depth + 1}
                aria-selected={row.path === active?.path}
                aria-expanded={row.kind === "directory" ? row.expanded : undefined}
                aria-label={`${row.name}, ${routeNote(row)}${row.open ? ", open" : ""}`}
                onClick={() => setSelected(row.path)}
                onDblClick={() => open(row)}
                onContextMenu={(event) => { setSelected(row.path); contextMenu.onContextMenu(event); }}
                onKeyDown={(event) => onKeyDown(event, row, index)}
              >
                <span class="tkr-nav-chevron tkr-files-chevron" aria-hidden="true">{row.kind === "directory" ? <IconGlyph icon="chevron" /> : null}</span>
                <IconGlyph icon={kind.icon} />
                <span class="tkr-files-name">{row.name}</span>
                <span class="tkr-nav-kind" aria-hidden="true" data-kind={kind.label} />
              </div>
            );
          })}
        </div>
        {contextMenu.menu === null ? null : <div class="tkr-files-context">{contextMenu.menu}</div>}
      </div>
      {rows.length === 0 ? <p class="tkr-files-empty" role="status">This project has no files.</p> : null}
      {snapshot.failures.length === 0 ? null : (
        <ul class="tkr-files-failures" aria-label="Folders that could not be read">
          {snapshot.failures.map((failure) => <li key={failure.path}>{failure.path === "" ? "The project folder" : failure.path}: {failure.error.message}</li>)}
        </ul>
      )}
      {snapshot.message === null ? null : <p class="tkr-files-message" role="alert">{snapshot.message}</p>}
    </CommandScope>
  );
}
