import { defineCommands } from "@tk-reawakened/editor-model";
import type { ComponentChildren } from "preact";
import { useMemo, useState } from "preact/hooks";
import { CommandButton, CommandScope, useEditorCommands } from "./command-scope.tsx";

export interface EmptyExplorerRecentProject {
  readonly id: string;
  readonly name: string;
}

export interface EmptyExplorerViewProps {
  /** Heading at the top of the left explorer dock; defaults to "Explorer". */
  readonly title?: string;
  /** Collapsible section title; defaults to "No Game Opened". */
  readonly sectionTitle?: string;
  /** Help text shown when no project or .gam file is open yet. */
  readonly description?: string;
  /** Primary button label; defaults to "Open project folder". */
  readonly openProjectLabel?: string;
  /** Invoked when the user clicks the primary open-folder button. */
  readonly onOpenProject?: () => void;
  /** Secondary button/picker label for opening a single `.gam` session copy. */
  readonly openSessionLabel?: string;
  /** Invoked when the user chooses a `.gam` file for a session copy. */
  readonly onOpenSessionFile?: (file: File) => void;
  /** Recently opened projects offered for quick reopen. */
  readonly recentProjects?: readonly EmptyExplorerRecentProject[];
  /** Invoked when the user selects and reopens a recent project. */
  readonly onReopenProject?: (id: string) => void;
  /** Optional custom controls or stage content. */
  readonly children?: ComponentChildren;
}

interface EmptyExplorerCommandContext {
  readonly sectionExpanded: boolean;
  readonly hasProject: boolean;
  readonly hasRecent: boolean;
  toggleSection(): void;
  openProject(): void;
  reopenProject(): void;
}

const EMPTY_EXPLORER_COMMANDS = defineCommands<EmptyExplorerCommandContext>([
  { id: "emptyExplorer.toggleSection", label: "Show or hide the open actions", description: "Collapse or expand the actions under the heading. Nothing else changes.", category: "View",
    run: (context) => context.toggleSection() },
  { id: "emptyExplorer.openProject", label: "Open project folder", description: "Ask this computer for a project folder and open it for direct writes and package publication.", category: "File",
    enabled: (context) => context.hasProject ? true : "This host cannot open a project folder.", run: (context) => context.openProject() },
  { id: "emptyExplorer.reopenProject", label: "Reopen project", description: "Open the project chosen in the recent-project list.", category: "File",
    enabled: (context) => context.hasRecent ? true : "There is no recent project to reopen.", run: (context) => context.reopenProject() },
]);

/**
 * Shared IDE "No Game Opened" Explorer view (#2703): renders the left-dock Explorer empty state
 * with primary/secondary open actions and recent-project selector when no project is open yet.
 */
export function EmptyExplorerView({
  title = "Explorer",
  sectionTitle = "No Game Opened",
  description = "Looks like you don't have a game open yet. Open a project folder for direct writes and package publication, or open one game as a session copy.",
  openProjectLabel = "Open project folder",
  onOpenProject,
  openSessionLabel = "Open .gam session copy",
  onOpenSessionFile,
  recentProjects = [],
  onReopenProject,
  children,
}: EmptyExplorerViewProps) {
  const [collapsed, setCollapsed] = useState(false);
  const [selectedRecent, setSelectedRecent] = useState<string>(recentProjects[0]?.id ?? "");
  const commands = useEditorCommands(EMPTY_EXPLORER_COMMANDS, {
    sectionExpanded: !collapsed,
    hasProject: onOpenProject !== undefined,
    hasRecent: recentProjects.length > 0 && onReopenProject !== undefined,
    toggleSection: () => setCollapsed((previous) => !previous),
    openProject: () => onOpenProject?.(),
    reopenProject: () => onReopenProject?.(selectedRecent || recentProjects[0]!.id),
  });

  return (
    <CommandScope commands={commands} as="aside" class="tkr-web-project-bar tkr-empty-explorer" aria-label={title}>
      <div class="tkr-web-empty-explorer-header">
        <span class="tkr-web-empty-explorer-title">{title}</span>
        <CommandButton
          command="emptyExplorer.toggleSection"
          class="tkr-web-empty-explorer-section"
          aria-expanded={!collapsed}
        >
          {collapsed ? "▸" : "▾"} {sectionTitle}
        </CommandButton>
        {collapsed ? null : <p class="tkr-web-subtitle">{description}</p>}
      </div>
      {collapsed ? null : (
        <div class="tkr-web-project-controls">
          {onOpenProject === undefined ? null : (
            <CommandButton command="emptyExplorer.openProject" class="tkr-web-primary-open">
              {openProjectLabel}
            </CommandButton>
          )}
          {onOpenSessionFile === undefined ? null : (
            <div class="tkr-web-session-open">
              <label for="tkr-empty-open-session">{openSessionLabel}</label>
              <input
                id="tkr-empty-open-session"
                type="file"
                accept=".gam"
                onChange={(event) => {
                  const file = event.currentTarget.files?.[0];
                  if (file !== undefined) onOpenSessionFile(file);
                }}
              />
            </div>
          )}
          {recentProjects.length > 0 && onReopenProject !== undefined ? (
            <div class="tkr-web-recent-open">
              <label for="tkr-empty-recent-project">Recent project</label>
              <select
                id="tkr-empty-recent-project"
                value={selectedRecent || recentProjects[0]!.id}
                onChange={(event) => setSelectedRecent(event.currentTarget.value)}
              >
                {recentProjects.map((project) => (
                  <option key={project.id} value={project.id}>
                    {project.name}
                  </option>
                ))}
              </select>
              <CommandButton command="emptyExplorer.reopenProject">
                Reopen project
              </CommandButton>
            </div>
          ) : null}
          {children}
        </div>
      )}
    </CommandScope>
  );
}
