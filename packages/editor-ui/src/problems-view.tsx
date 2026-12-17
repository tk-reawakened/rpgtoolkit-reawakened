import { defineCommands } from "@tk-reawakened/editor-model";
import type { ComponentChildren, JSX } from "preact";
import { useMemo, useState } from "preact/hooks";
import { CommandButton, CommandScope, useEditorCommands } from "./command-scope.tsx";
import type { ProblemsController, ProblemsFile, ProblemsState, ProjectBookmark, ProjectDiagnostic } from "./problems-controller.ts";
import { useDocumentSnapshot } from "./use-document.ts";

/**
 * The Problems and Bookmarks tabs of the bottom panel (docs/spec/engine/rpgcode-tooling.md#tool-13-panel), after VS Code's
 * Problems view: files with their counts, then each entry by line; choosing an entry opens the program there.
 */

interface ProblemLocationCommandContext {
  readonly locationAvailable: true | string;
  openLocation(): void;
}

function problemLocationCommand<Context extends ProblemLocationCommandContext>(label: string) {
  return {
    id: "problems.openLocation",
    label,
    description: "Open this problem or bookmark in its program. Nothing in the program is changed.",
    category: "Go" as const,
    enabled: (context: Context) => context.locationAvailable,
    run: (context: Context) => context.openLocation(),
  };
}

export interface ProblemsCommandContext extends ProblemLocationCommandContext {
  /** `true`, or why the project cannot be checked here. */
  readonly available: true | string;
  refresh(): void;
  readonly tasksOnly: boolean;
  toggleTasksOnly(): void;
}

export const PROBLEMS_COMMANDS = defineCommands<ProblemsCommandContext>([
  problemLocationCommand<ProblemsCommandContext>("Open focused problem or bookmark"),
  { id: "problems.refresh", label: "Check All Programs Again", description: "Checks every program of the game for errors and warnings, and lists its bookmarks, again. Open programs are checked as typed, the others as saved. Nothing is changed.", category: "View", icon: "refresh",
    enabled: (context) => context.available,
    run: (context) => context.refresh() },
  { id: "bookmarks.tasksOnly", label: "Show Only Tasks in Bookmarks", description: "Switches the Bookmarks list between every comment bookmark and only the TODO, FIXME, HACK and XXX notes. Nothing is changed in the programs.", category: "View",
    enabled: (context) => context.available,
    run: (context) => context.toggleTasksOnly() },
]);

function ProblemLocationButton({ controller, path, line, character, class: className, "aria-label": ariaLabel, "data-severity": severity, "data-task": task, children }: {
  readonly controller: ProblemsController;
  readonly path: string;
  readonly line: number;
  readonly character: number;
  readonly class: string;
  readonly "aria-label": string;
  readonly "data-severity"?: string;
  readonly "data-task"?: string;
  readonly children: ComponentChildren;
}) {
  const locationCommands = useMemo(() => defineCommands<ProblemLocationCommandContext>([
    problemLocationCommand<ProblemLocationCommandContext>(`Open: ${ariaLabel}`),
  ]), [ariaLabel]);
  const commands = useEditorCommands(locationCommands, {
    locationAvailable: true,
    openLocation: () => controller.open(path, line, character),
  });
  return <CommandScope commands={commands} as="span"><CommandButton command="problems.openLocation" class={className} aria-label={ariaLabel} {...(severity === undefined ? {} : { "data-severity": severity })} {...(task === undefined ? {} : { "data-task": task })}>{children}</CommandButton></CommandScope>;
}

export function useProblems(controller: ProblemsController): ProblemsState {
  return useDocumentSnapshot({ getSnapshot: () => controller.getSnapshot(), subscribe: (listener) => controller.subscribe(listener) });
}

const SEVERITY: Readonly<Record<number, { readonly word: string; readonly key: string }>> = {
  1: { word: "Error", key: "error" },
  2: { word: "Warning", key: "warning" },
  3: { word: "Information", key: "info" },
  4: { word: "Hint", key: "hint" },
};

const severityOf = (diagnostic: ProjectDiagnostic) => SEVERITY[diagnostic.severity ?? 1] ?? SEVERITY[1]!;

const plural = (count: number, word: string): string => `${count} ${word}${count === 1 ? "" : "s"}`;

function fileName(path: string): { readonly name: string; readonly folder: string } {
  const slash = path.lastIndexOf("/");
  return slash < 0 ? { name: path, folder: "" } : { name: path.slice(slash + 1), folder: path.slice(0, slash) };
}

function Status({ state, noun }: { readonly state: ProblemsState; readonly noun: string }) {
  if (state.status === "checking") return <p class="tkr-problems-status" role="status">Checking every program…</p>;
  if (state.status === "unavailable") return <p class="tkr-problems-status" role="status" data-unavailable="true">{state.message ?? `${noun} are not available.`}</p>;
  if (!state.checked) return <p class="tkr-problems-status" role="status">Not checked yet.</p>;
  return null;
}

function Filter({ label, value, onInput }: { readonly label: string; readonly value: string; readonly onInput: (value: string) => void }) {
  return (
    <input
      class="tkr-problems-filter"
      type="search"
      placeholder="Filter (e.g. text, rule, path)"
      aria-label={label}
      value={value}
      onInput={(event) => onInput((event.currentTarget as HTMLInputElement).value)}
    />
  );
}

function FileHeading({ file, count }: { readonly file: ProblemsFile; readonly count: ComponentChildren }) {
  const { name, folder } = fileName(file.path);
  return (
    <summary class="tkr-problems-file">
      <span class="tkr-problems-file-name">{name}</span>
      {folder === "" ? null : <span class="tkr-problems-file-folder">{folder}</span>}
      <span class="tkr-problems-count">{count}</span>
    </summary>
  );
}

const matches = (needle: string, ...texts: readonly (string | number | undefined)[]): boolean =>
  needle === "" || texts.some((text) => text !== undefined && String(text).toLowerCase().includes(needle));

export function ProblemsView({ controller }: { readonly controller: ProblemsController }) {
  const state = useProblems(controller);
  const [filter, setFilter] = useState("");
  const needle = filter.trim().toLowerCase();
  const shown = state.files
    .map((file) => ({
      file,
      diagnostics: [...file.diagnostics]
        .filter((item) => matches(needle, item.message, item.code, file.path))
        .sort((left, right) => left.range.start.line - right.range.start.line || left.range.start.character - right.range.start.character),
    }))
    .filter((entry) => entry.diagnostics.length > 0);
  return (
    <section class="tkr-problems" aria-label="Problems">
      <div class="tkr-problems-bar">
        <Filter label="Filter problems" value={filter} onInput={setFilter} />
        <span class="tkr-problems-summary" aria-live="polite">
          {state.checked ? `${plural(state.errors, "error")}, ${plural(state.warnings, "warning")}` : ""}
        </span>
        <CommandButton command="problems.refresh" display="icon" />
      </div>
      <Status state={state} noun="Problems" />
      {state.checked && state.status !== "unavailable" && shown.length === 0
        ? <p class="tkr-problems-empty">{needle === "" ? `No problems have been found in ${plural(state.files.length, "program")}.` : "No problems match the filter."}</p>
        : null}
      <div class="tkr-problems-files">
        {shown.map(({ file, diagnostics }) => (
          <details key={file.uri} class="tkr-problems-group" open>
            <FileHeading file={file} count={diagnostics.length} />
            <ul class="tkr-problems-list" aria-label={`Problems in ${file.path}`}>
              {diagnostics.map((diagnostic, index) => {
                const severity = severityOf(diagnostic);
                const line = diagnostic.range.start.line + 1;
                const column = diagnostic.range.start.character + 1;
                return (
                  <li key={index}>
                    <ProblemLocationButton
                      controller={controller}
                      path={file.path}
                      line={diagnostic.range.start.line}
                      character={diagnostic.range.start.character}
                      class="tkr-problems-row"
                      data-severity={severity.key}
                      aria-label={`${severity.word}: ${diagnostic.message}${diagnostic.code === undefined ? "" : ` (${diagnostic.code})`}, ${file.path} line ${line}, column ${column}`}
                    >
                      <span class="tkr-problems-icon" aria-hidden="true" />
                      <span class="tkr-problems-message">{diagnostic.message}</span>
                      {diagnostic.code === undefined ? null : <span class="tkr-problems-code">{diagnostic.code}</span>}
                      <span class="tkr-problems-position">[{line}, {column}]</span>
                    </ProblemLocationButton>
                  </li>
                );
              })}
            </ul>
          </details>
        ))}
      </div>
    </section>
  );
}

export function BookmarksView({ controller, tasksOnly }: { readonly controller: ProblemsController; readonly tasksOnly: boolean }) {
  const state = useProblems(controller);
  const [filter, setFilter] = useState("");
  const needle = filter.trim().toLowerCase();
  const keep = (file: ProblemsFile, bookmark: ProjectBookmark): boolean =>
    (!tasksOnly || bookmark.task !== undefined) && matches(needle, bookmark.name, bookmark.task, file.path);
  const shown = state.files
    .map((file) => ({ file, bookmarks: file.bookmarks.filter((bookmark) => keep(file, bookmark)) }))
    .filter((entry) => entry.bookmarks.length > 0);
  const tasks = state.files.reduce((total, file) => total + file.bookmarks.filter((bookmark) => bookmark.task !== undefined).length, 0);
  return (
    <section class="tkr-problems tkr-bookmarks" aria-label="Bookmarks">
      <div class="tkr-problems-bar">
        <Filter label="Filter bookmarks" value={filter} onInput={setFilter} />
        <span class="tkr-problems-summary" aria-live="polite">{state.checked ? plural(tasks, "task") : ""}</span>
        <CommandButton command="bookmarks.tasksOnly" class="tkr-problems-toggle" aria-pressed={tasksOnly}>Tasks only</CommandButton>
        <CommandButton command="problems.refresh" display="icon" />
      </div>
      <Status state={state} noun="Bookmarks" />
      {state.checked && state.status !== "unavailable" && shown.length === 0
        ? <p class="tkr-problems-empty">{needle !== "" ? "No bookmarks match the filter." : tasksOnly ? "No TODO, FIXME, HACK or XXX notes were found." : "No comment bookmarks were found. A comment that starts a line is a bookmark."}</p>
        : null}
      <div class="tkr-problems-files">
        {shown.map(({ file, bookmarks }) => (
          <details key={file.uri} class="tkr-problems-group" open>
            <FileHeading file={file} count={bookmarks.length} />
            <ul class="tkr-problems-list" aria-label={`Bookmarks in ${file.path}`}>
              {bookmarks.map((bookmark, index) => (
                <li key={index}>
                    <ProblemLocationButton
                    controller={controller}
                    path={file.path}
                    line={bookmark.line}
                    character={bookmark.character}
                    class="tkr-problems-row"
                    {...(bookmark.task === undefined ? {} : { "data-task": bookmark.task })}
                    aria-label={`${bookmark.task === undefined ? "Bookmark" : `${bookmark.task} task`}: ${bookmark.name}, ${file.path} line ${bookmark.line + 1}`}
                  >
                    <span class="tkr-problems-icon" aria-hidden="true" />
                    {bookmark.task === undefined ? null : <span class="tkr-problems-task">{bookmark.task}</span>}
                    <span class="tkr-problems-message">{bookmark.name}</span>
                    <span class="tkr-problems-position">[{bookmark.line + 1}]</span>
                  </ProblemLocationButton>
                </li>
              ))}
            </ul>
          </details>
        ))}
      </div>
    </section>
  );
}

/** The workbench's error and warning counts; activating them shows Problems. Nothing shows until a check has run. */
export function ProblemsCounts({ controller }: { readonly controller: ProblemsController }) {
  const state = useProblems(controller);
  if (!state.checked) return null;
  return (
    <CommandButton command="view.show.problems" class="tkr-problems-counts" aria-label={`Problems: ${plural(state.errors, "error")}, ${plural(state.warnings, "warning")}`}>
      <span class="tkr-problems-counts-item" data-severity="error"><span class="tkr-problems-icon" aria-hidden="true" />{state.errors}</span>
      <span class="tkr-problems-counts-item" data-severity="warning"><span class="tkr-problems-icon" aria-hidden="true" />{state.warnings}</span>
    </CommandButton>
  );
}
