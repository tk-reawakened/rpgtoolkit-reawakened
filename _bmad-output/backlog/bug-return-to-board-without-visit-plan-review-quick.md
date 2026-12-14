Read `/Users/jensen/projects/rpgtoolkit-reawakened.worktrees/plan-5113-return-to-board/_bmad-output/backlog/bug-return-to-board-without-visit-plan.md` — the plan holding the intent — and any files its frontmatter `context:` lists. Read the agent instruction files (`AGENTS.md`, `CLAUDE.md`, or equivalents) at the repository root and in the directories the diff touches (`_bmad-output/backlog`); those are the rules. Then read the unified diff at `/tmp/bug-return-to-board-plan-review.kvqIyj.diff` — the change under review.

The plan's intent is:

## Intent

**Problem:** The Return to board control can be presented without a recorded visit, leaving a dead action in the editor. A return must use the captured origin and must not guess another board if that origin is gone.

**Approach:** Expose and register the control only while a real visit is returnable, while keeping visit-stack resolution and its safe missing-origin refusal as the source of truth.

Report unmet intent or acceptance criteria, broken rules, and bugs. Each finding must state the location, what goes wrong, and evidence checked against the surrounding code. Output a Markdown list of findings only — no severity, priority, or ranking.

Do not invoke any skill, and do not spawn subagents of your own — you are the reviewer. Return your findings as text in your final message; do not route them through any findings-reporting tool the host may offer.