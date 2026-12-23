import { listGame, type GameGroup, type ProjectLayout } from "@tk-reawakened/editor-model";
import type { FileSystemService } from "@tk-reawakened/platform-services";
import { useEffect, useLayoutEffect, useRef, useState } from "preact/hooks";
import { CommandButton } from "./command-scope.tsx";
import { IconGlyph } from "./icon-action.tsx";
import { navigatorKindForPath } from "./navigator-kind.ts";

let gamesMade = 0;

export interface GameViewProps {
  readonly fs: Pick<FileSystemService, "list">;
  readonly layout: ProjectLayout;
  /** Open the file; the host's tree does it, so a file reached here and from Files is one document. */
  readonly onOpen: (path: string) => void;
  /** A value that changes when the project's files may have, to read the groups again. */
  readonly version?: unknown;
  /** The document in front, which the list marks when it holds it. */
  readonly openPath?: string | null;
  /** Every group folds when this number changes. */
  readonly collapseRequests?: number;
  /** The last of those requests the list has answered. The owner keeps it, because the list is gone while its panel is hidden. */
  readonly collapseAnswered?: { current: number };
}

/**
 * The Game view (T-02): the project's files grouped by what they are. Each group is a labelled list; a file with no
 * editor yet is shown as unavailable rather than offered. One file is the tab stop, the open one if the list has it, and
 * the arrow keys move through every file of the open groups.
 */
export function GameView({ fs, layout, onOpen, version, openPath = null, collapseRequests = 0, collapseAnswered }: GameViewProps) {
  const [groups, setGroups] = useState<readonly GameGroup[] | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const [active, setActive] = useState<string | null>(null);
  const [collapsed, setCollapsed] = useState<ReadonlySet<string>>(() => new Set());
  const focus = useRef(false);
  const root = useRef<HTMLDivElement>(null);

  const toggleGroup = (kind: string): void => {
    setCollapsed((previous) => {
      const next = new Set(previous);
      if (next.has(kind)) next.delete(kind);
      else next.add(kind);
      return next;
    });
  };

  useEffect(() => {
    let current = true;
    void listGame(fs, layout).then((listed) => {
      if (!current) return;
      setGroups(listed.groups);
      setProblem(listed.failures.length === 0 ? null : `Could not read ${listed.failures.map((failure) => failure.path).join(", ")}: ${listed.failures[0]!.error.message}`);
    });
    return () => { current = false; };
  }, [fs, layout, version]);

  const ownAnswered = useRef(0);
  const answered = collapseAnswered ?? ownAnswered;
  useEffect(() => {
    if (groups === null || answered.current === collapseRequests) return; // nothing to fold until the first listing arrives
    answered.current = collapseRequests;
    setCollapsed(new Set(groups.map((group) => group.kind)));
  }, [collapseRequests, groups, answered]);

  // A file that is folded away cannot keep the keyboard; its group can.
  useLayoutEffect(() => {
    const folded = document.activeElement?.closest("ul[hidden]") ?? null;
    if (folded === null || root.current?.contains(folded) !== true) return;
    folded.parentElement?.querySelector<HTMLElement>(".tkr-game-group-toggle")?.focus();
  }, [collapsed]);

  useEffect(() => { if (openPath !== null) setActive(openPath); }, [openPath]);

  useEffect(() => {
    if (!focus.current) return;
    focus.current = false;
    root.current?.querySelector<HTMLElement>('[tabindex="0"]')?.focus();
  });

  const files = (groups ?? []).filter((group) => !collapsed.has(group.kind)).flatMap((group) => group.files);
  const current = files.find((file) => file.path === active) ?? files[0] ?? null;
  const move = (from: number, to: number): void => {
    const target = files[Math.max(0, Math.min(files.length - 1, to))];
    if (target === undefined || to === from) return;
    focus.current = true;
    setActive(target.path);
  };
  const [id] = useState(() => {
    gamesMade += 1;
    return `tkr-game-${gamesMade}`;
  });

  return (
    <section class="tkr-game" aria-label="Game">
      <CommandButton command="game.openSettings" class="tkr-game-file tkr-game-settings" focusableWhenDisabled>
        <IconGlyph icon="settings" />
        <span class="tkr-game-file-name">Game settings</span>
      </CommandButton>
      {groups === null ? <p class="tkr-game-state" role="status">Reading the project…</p> : null}
      {groups !== null && groups.length === 0 ? <p class="tkr-game-state" role="status">This project has no game files yet.</p> : null}
      {problem === null ? null : <p class="tkr-game-problem" role="alert">{problem}</p>}
      <div ref={root} class="tkr-game-groups">
        {(groups ?? []).map((group) => {
          const collapsedGroup = collapsed.has(group.kind);
          const listId = `${id}-${group.kind}`;
          return (
            <div
              key={group.kind}
              class="tkr-game-group"
              role="group"
              aria-label={group.label}
              data-collapsed={collapsedGroup ? "true" : "false"}
            >
              {/* Folding a group and picking a file are navigation, not actions (ADR 0038 decision 1). */}
              <h3>
                <button
                  type="button"
                  class="tkr-game-group-toggle"
                  data-editor-commands="exclude"
                  aria-expanded={!collapsedGroup}
                  aria-controls={listId}
                  onClick={() => toggleGroup(group.kind)}
                >
                  <span class="tkr-nav-chevron" aria-hidden="true"><IconGlyph icon="chevron" /></span>
                  <span class="tkr-game-group-label">{group.label}</span>
                  <span class="tkr-game-group-count">{group.files.length}</span>
                </button>
              </h3>
              <ul id={listId} hidden={collapsedGroup}>
                {group.files.map((file) => {
                  const index = files.indexOf(file);
                  const kind = navigatorKindForPath(file.path);
                  return (
                    <li key={file.path} class="tkr-game-row">
                      <button
                        type="button"
                        class="tkr-game-file"
                        data-editor-commands="exclude"
                        tabIndex={file.path === current?.path ? 0 : -1}
                        aria-current={file.path === openPath ? "true" : undefined}
                        aria-disabled={file.openable ? undefined : true}
                        aria-label={file.openable ? file.path : `${file.path}, no editor for this file yet`}
                        onClick={() => {
                          setActive(file.path);
                          if (file.openable) onOpen(file.path);
                        }}
                        onKeyDown={(event) => {
                          if (event.key === "ArrowDown") { event.preventDefault(); move(index, index + 1); }
                          else if (event.key === "ArrowUp") { event.preventDefault(); move(index, index - 1); }
                          else if (event.key === "Home") { event.preventDefault(); move(index, 0); }
                          else if (event.key === "End") { event.preventDefault(); move(index, files.length - 1); }
                        }}
                      >
                        <IconGlyph icon={kind.icon} />
                        <span class="tkr-game-file-name">{file.path.slice(group.folder.length + 1)}</span>
                        <span class="tkr-nav-kind" aria-hidden="true" data-kind={kind.label} />
                      </button>
                    </li>
                  );
                })}
              </ul>
            </div>
          );
        })}
      </div>
    </section>
  );
}
