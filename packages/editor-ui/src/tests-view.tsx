import { defineCommands } from "@tk-reawakened/editor-model";
import { useState } from "preact/hooks";
import { CommandButton, CommandScope, useEditorCommands } from "./command-scope.tsx";
import type { CreatorTestsController } from "./creator-tests-controller.ts";
import { CreatorTestsView } from "./creator-tests-view.tsx";

interface TestsCommandContext {
  readonly collapsed: boolean;
  toggle(): void;
}

const TESTS_COMMANDS = defineCommands<TestsCommandContext>([
  { id: "tests.toggle", label: "Show or hide saved tests", description: "Fold the saved-tests section open or closed. Nothing else in the sidebar changes.", category: "View",
    run: (context) => context.toggle() },
]);

export interface TestsViewProps {
  readonly controller: CreatorTestsController;
}

/**
 * The Tests section of the left sidebar (TOOL-5; ADR 0022 D9): the project's saved tests, folded up until it is opened,
 * like Files and Game. Saved tests are their own launch, not a run setup (D8.7), so they live here rather than under the
 * Run button.
 */
export function TestsView({ controller }: TestsViewProps) {
  const [collapsed, setCollapsed] = useState(true);
  const commands = useEditorCommands(TESTS_COMMANDS, { collapsed, toggle: () => setCollapsed((previous) => !previous) });
  return (
    <CommandScope commands={commands} as="section" class="tkr-tests" aria-label="Tests" data-collapsed={collapsed ? "true" : "false"}>
      <h2 class="tkr-tests-heading">
        <CommandButton command="tests.toggle" class="tkr-accordion-toggle" aria-expanded={!collapsed}>
          Tests
        </CommandButton>
      </h2>
      <div class="tkr-tests-body" hidden={collapsed}><CreatorTestsView controller={controller} /></div>
    </CommandScope>
  );
}
