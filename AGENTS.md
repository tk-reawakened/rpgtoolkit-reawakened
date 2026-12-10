# TK Reawakened — agent instructions

Clean-room, MIT/Apache rebuild of the RPG Toolkit 3 engine and editor in **TypeScript** ([ADR 0001](docs/adr/0001-typescript-core.md)).

**This is its own product, not RPG Toolkit v3.x or v4.** Its first release is v1.0. It plays and imports TK3 worlds, and is free to get its own native format (working name "TKR") if legacy limits a feature. See [ADR 0005](docs/adr/0005-independent-product-v1-and-native-format.md). Never describe it as a TK version.

## Non-negotiable: the guard-rails

Read and follow **[docs/guardrails.md](docs/guardrails.md)** (G1–G7) for every change. In short:

- **G1** The RPGCode VM is an explicit step machine. State is plain JSON data. No generators, async/await or Promises for script threads.
- **G2** `core` touches no DOM, Node, I/O or timers. `editor-ui` reaches the host only through platform-services. Dependencies flow `core ← synth ← runners/lsp/dap/editor-ui ← host-*`.
- **G3** No `Math.random`, `Date`, `performance.now` or `Intl` in `core`. Use the injected clock and seeded RNG, with a fixed time tick. Only the exact `Math` functions are allowed (`abs`, `ceil`, `floor`, `round`, `trunc`, `sign`, `min`, `max`, `fround`, `imul`, `clz32`, `sqrt`), and `**` is banned, because other maths can give different answers on different JavaScript engines; use `core/fmath` instead ([ADR 0002](docs/adr/0002-core-pixels-and-deterministic-maths.md)).
- **G4** Renderers only replay draw lists. Phaser and Pixi are never the loop and never hold state.
- **G5** The headless golden tests must pass. Change goldens only deliberately, and explain why.
- **G6** Direct production dependencies must be Blue Oak Bronze or better. Known transitive licences may be outside Blue Oak if they permit redistribution and use and are not copyleft or otherwise restricted; unknown/unlicensed terms remain blocked. Preserve all required notices.
- **G7** Clean-room: implement only from `docs/`. Never open, copy or translate the legacy GPL source (`../rpgtoolkit`) while writing code. If the docs are wrong or missing something, fix the doc first in its own commit, then the code.

If a task seems to need breaking a rule, stop and ask. Exceptions require an ADR.

Setup, choosing a ticket, the checks to run and the pull-request flow are in [CONTRIBUTING.md](CONTRIBUTING.md). People and AI agents follow the same rules.

## The editor is not the deterministic runtime

**Owner direction, 2026-11-13 ([ADR 0031](docs/adr/0031-owned-art-editor-with-permissive-reuse.md)): let browser capabilities drive the editor experience.** Build our own integrated art editor, but reuse suitable permissively licensed code, libraries and selective forks. Do not turn engine-only determinism or platform restrictions into a requirement to rebuild the browser's layout, native controls, focus/accessibility, pointer/pen/touch, canvas or UI scheduling. We need consistent document/edit/save outcomes, not 100% control or identical platform behavior across hosts. Host I/O still goes through platform-services, game-faithful previews still use the engine's composition rules, and existing licence, provenance, CSP and framework decisions remain binding. Owning the product does not mean owning every platform mechanism.

## What must be identical, and what need not be

**Owner direction, 2026-11-29: do not rebuild what the browser already does.** The game must *behave* like TK3 on every host: game logic, scripts, saves, timing in 60 Hz ticks, and the pixels the engine composes (G1, G3, G4, [ADR 0002](docs/adr/0002-core-pixels-and-deterministic-maths.md)). That goal does not extend to everything the platform produces.

- **Audio** must match in *when* and *what*: which sound, the tick it starts, stops, loops and fades, its volume, and its `lengthTicks`, which `core` reads from file headers. The decoded samples may differ slightly between hosts, so compressed formats use the host's decoder ([audio-import-policy](docs/spec/engine/audio-media.md#audio-import-policy)). WAV and MIDI keep their in-house path.
- **A runner that is not a browser** uses its platform's equivalents. It needs the same game behaviour, not a sample-for-sample or widget-for-widget replica of the web runner.
- **The editor** is covered by the ADR 0031 direction above.

Before adding a requirement that output be identical on every host, check that it is one of the items in the first paragraph. If it isn't, say so and ask rather than carrying it forward.

## Working notes

- The desktop player's diagnostics are hidden by default; press F3 to toggle their overlay. Errors appear automatically. The overlay must not shrink the game viewport.

- **Worktree cleanup:** Finish the task and commit what is needed. Confirm the work is in its destination branch (merged, or pushed and named in the handoff); never leave the worktree as the only copy. Never delete an unmerged branch or remove a dirty worktree: preserve changes first (commit, push, or archive), then remove the checkout with `git worktree remove <path>`. If it is a managed Codex worktree, also archive it through Codex so changes remain recoverable. Report the worktree path and cleanup result in the handoff; cleanup must never make a change disappear. Cleanup is part of the done definition, and the final report must list each worktree path and its outcome. Verify `pwd` and `git branch --show-current` before each git command so you never change the main checkout while working in a worktree.
- **Track every defect, at its real priority (Owner rule, amended 2026-12-06):** Do not lose a defect found by a person, a review perturbation, a test that passes when it should fail, or a flaky check. Record the symptom, evidence (file and line, transcript, log, or hashes) and what proves the fix. How you record it depends on where it lives:
  - **A finding on an open PR's own new code** goes in one checklist on that PR's issue, not one issue per finding. Fix the blockers (see *Good enough to merge* below) in the PR. Move what is left to a single follow-up issue, filed as a sub-issue of the story, when the PR merges.
  - **A defect in merged code** gets its own `bug` issue, filed as a **sub-issue of the story or epic it belongs to**, so the board picks it up and it counts towards that epic. Only a defect with no owning story is filed on its own.
  - Give each one a Priority on the board (P0–P3, below). Add `test-infra` when the product works and only a test, proof, fixture or CI lane is wrong, and add `post-v1-hardening` for robustness work deferred past v1.0.
- **Good enough to merge (Owner rule, 2026-12-06):** A pull request is blocked only by a **P0 or P1 problem that the PR itself introduces or makes worse**. Everything else is recorded, as above, and does not hold the merge. After two review rounds, anything still open that is not P0/P1 goes into the follow-up issue. Reviewers, human or agent, must give each finding a priority. A finding without one is treated as P2.
  - **P0, blocker:** loses or corrupts a user's saved project or game files; breaks a guard-rail (G1–G7) or a golden without a deliberate change; a security or CSP hole; the build, typecheck or required CI is red; a crash or hang on the main path.
  - **P1, high:** the feature this PR delivers cannot be reached or used on its main path in a shipped host; unsaved work is silently lost through an ordinary action (Save, Close, Undo, Revert); a creator-facing regression in something that worked on `main`.
  - **P2, normal:** a real defect off the main path, or one with a workaround; unclear or wrong messages; layout or accessibility polish that still lets the task be done.
  - **P3, low:** races that need an unusual combination (two windows, hot exit during a write, an external program writing mid-save), unless someone has reproduced them; a proof, fixture or CI-lane defect where the product is fine (`test-infra`); performance outside a budget test; platforms outside the current v1 focus.
  - A flaky check is P3 `test-infra` unless it hides a product defect. Quarantine or bound it; do not block unrelated PRs on it.
  - Priority follows the owner's current focus. **The v1 focus is the creator loop**: new project → paint a board → place characters and NPCs → events and dialogue → items and a visible-enemy battle → save → play → export, in a shipped editor host. A defect on that path is one level higher than the same defect elsewhere.
- **Good enough to launch v1.0 (Owner rule, 2026-12-08):** v1.0 may ship with known bugs, but not with any that break the application, and the Tier 1 path must work well.
  - **Tier 1** is the creator loop above, plus installing and first launching each shipped host on a clean machine (no earlier settings, cache or projects), plus playing the exported game.
  - **Ship blockers:** every open P0, and every open P1 on Tier 1. Because a Tier 1 defect is raised one level, an ordinary P2-class defect on the happy path is a P1 there and blocks the launch. Ship blockers carry the `v1.0` milestone.
  - **Must fix, whatever the area:** loss or corruption of a user's project, game or save files, or changes that silently do not persist; a reproducible crash, hang or endless loading during normal use; a dead end in install or first launch; a security, privacy or CSP hole.
  - **Safe to defer:** bugs with an obvious workaround, rare edge cases (unusual resolutions, old OS versions, odd sequences of actions), cosmetic polish and wording that does not confuse, and performance that is slow but still completes. Each deferred bug that a creator could meet gets the `known-issue` label and is listed in the release notes. `test-infra` bugs are never ship blockers.
  - **Before release:** freeze features for the last 3–5 days and merge only fixes for ship blockers; walk Tier 1 end to end on a clean install of each shipped host; publish the known-issues list with the release.
- **Log every rule exception (Owner rule, 2026-11-11):** Code or a test that breaks a rule (a guard-rail, the fast-test rule, or another owner rule) needs a logged exception that says why. If an enhancement would remove the break but cannot be part of the current change because it makes breaking changes, write an enhancement ticket and point the exception at it. Once that enhancement is resolved and the break is gone, remove the log entry. The log can only shrink when the work is done. The procedure is in [docs/guardrails.md](docs/guardrails.md#exceptions); the tooling is tracked in #1896.
- Specs: `docs/spec/` is the normative specification of what Toolkit 3.1 does ([ADR 0007](docs/adr/0007-docs-spec-is-the-normative-specification.md)); its engine pages carry the E-xx IDs as anchors. `docs/editor-features.md` (T-xx IDs) is not replaced. Cite `docs/spec/<path>#<anchor>` in commits and PRs.
- **Every editor action is a command (Owner rule, 2026-11-16; [ADR 0038](docs/adr/0038-every-editor-action-is-a-registered-command.md), accepted 2026-12-01):** anything a user can trigger in the editor is registered in the `CommandRegistry` so it appears in the command palette. Buttons, menus, right-click menus and shortcuts call the command and hold no action code of their own.
- Editor features land in `editor-ui` first. Host packages (`host-vscode`, `host-web`, `host-desktop`) contain only platform services and chrome. The VS Code extension is a primary host, not the only one.
- Legacy sample games are CI fixtures fetched at test time. Never commit whole games. G7 is about the GPL source, so small anonymised or authored fixtures under `packages/core/test/fixtures/` are fine.
- **Tests stay fast (Owner rule, 2026-10-28):** ordinary unit tests should finish in under 1 second individually. Run a new test by itself and inspect its reported duration. If it exceeds 1 second, profile and reduce setup, repeated rendering, or simulated ticks before keeping it. For deterministic behavior that is a pure function of inputs and tick, assert representative boundary ticks directly instead of replaying every intervening tick. Full-engine tests should cover only the smallest scenario needed to prove a cross-layer contract; any test that still takes over 1 second needs a short explanation of why a faster test would miss the behavior. Do not add wall-clock sleeps or timing-dependent assertions.
- **Performance budgets ([ADR 0036](docs/adr/0036-performance-budgets.md), proposed 2026-11-15, pending owner acceptance):**
  - CI checks work counts, never time. A budget test (`packages/*/test/perf-budget-*.test.ts`) asserts a deterministic count, such as bytes hashed (`fnv1a64ScannedBytes()`), bytes serialized or state size, against a named limit.
  - Raising a limit is deliberate, like changing a golden: explain why in the PR.
  - A live player's per-frame work grows with what changed, not with the size of the state. Hash, snapshot, serialize or post the whole state only on request, or at most every 250 ms (docs/spec/engine/runners.md#state-hash-cadence).
  - A PR that changes a hot path (the live loop, `advance`, hashing, canonicalization, draw-list replay) states the new work's cost per tick. It also includes before-and-after numbers from `pnpm perf:player` and updates the table in `tools/perf/README.md` with the machine used.
- **VS Code editor lanes are advisory (Owner ruling, 2026-12-09):** while the v1 focus is the browser editor, `browser`'s `editor-vscode` and `editor-vscode-creator` legs and the `vscode-web` job still run but do not block `gate`; the player, editor-web and closing legs stay required. Re-gate per #4930.
- **Prevent test and host overload (Owner rule, 2026-11-07):** Integration proofs and tests driving virtual devices, emulators, or real browsers (e.g. Android runner, Playwright, Electron) must pace asynchronous protocol operations and avoid saturating host resources. Never execute back-to-back heavy host operations without settling pacing delays. Asynchronous CDP or bridge calls subject to host or virtual device load must use bounded retry slices with backoff rather than a single monolithic timeout. Ensure background services and unnecessary OS daemons on emulators or virtual environments are disabled at boot to prevent CPU contention.
- Help text and user-facing command descriptions (the editor's help, the built-in's `docs/spec` row, the documentation site): first explain what it does in simple terms for someone writing a game, then describe the action technically and deterministically (units, ticks, order, whether the script waits) so a reader knows exactly how it will behave. Owner rule, 2026-10-17; the `earthquake` intensity text is the model.
- 3.1 is a compatibility layer, not the model ([ADR 0009](docs/adr/0009-compatibility-layer-not-the-model.md)): the core is built on objects and forward design, and legacy 3.1 names, commands and data shapes are aliases/adapters onto it. Owner rule, 2026-10-19; consistent with ADR 0005.
- **GitHub Project is the primary interface (Owner rule, 2026-10-19):** Planning happens via BMAD, but all epics, stories, and tasks must exist in the GitHub ecosystem.
  - Project Board: [RPG Toolkit Reawakened Roadmap & Tasks](https://github.com/orgs/tk-reawakened/projects/3).
  - Every BMAD ticket in `_bmad-output/` must have a corresponding GitHub issue with `tracker_id = "#<num>"` recorded in its `tickets.toml` (or leaf frontmatter).
  - If a GitHub issue has no BMAD ticket, create one linked to that existing issue rather than stop. Use `tkr-issue-preflight` first; resolve existing plan mentions and stop on duplicate or conflicting identities rather than creating a duplicate.
  - New Epics are created as GitHub Parent Issues (`[Epic <num>] <title>`) with their stories attached as native sub-issues (`addSubIssue`).
  - Active sprint tasks belong to the current sprint (`sprint:@current`); unstarted future epics sit in the Backlog (`no:sprint`).
  - Branches name the ticket/issue (`feat/<ticket>-<short-name>`), and pull requests must cite their issue (`Fixes #<num>`).

<!-- CODEGRAPH_START -->
## CodeGraph (TypeScript navigation)

The optional CodeGraph index is rooted at `packages/` and lives in
`packages/.codegraph/`. **Never initialize or index the repository root**: `docs/`
and `_bmad-output/` are outside its scope. The project-local Codex MCP configuration
passes `--path packages`; launch the agent from this repository root. For other
clients, pass the absolute path to this checkout's `packages/` directory.

When the index is available, use `codegraph_explore` for TypeScript navigation, or
`codegraph explore --path packages "<question or symbol>"` from the repository root.
Use targeted searches/reads when the graph is missing or insufficient. Initialize
with `codegraph init packages --yes`; refresh with `codegraph sync packages`.
The CLI is an external development tool, not a workspace dependency.

CodeGraph does not parse RPGCode (`.rnc`/`.prg`). Its TypeScript graph is not a
language specification. Any independent RPGCode grammar must derive from
`docs/spec/`, never from `packages/core/src/script/parse.ts` (G7).
<!-- CODEGRAPH_END -->
