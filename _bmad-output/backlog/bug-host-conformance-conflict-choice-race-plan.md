---
title: "Host conformance returns before a disk-version choice finishes"
type: 'bugfix'
ticket: '72'
created: '2026-12-03'
status: 'built'
baseline_revision: 'da94b0a8fb087109d5b3b7b749d73570340faf41'
route: 'oneshot'
route_source: 'auto'
risk: 'medium'
review: ''
review_source: ''
lenses_ran: []
review_loop_iteration: 0
context: ['AGENTS.md', 'docs/guardrails.md']
---

<frozen-after-approval reason="human-owned intent — do not modify unless human renegotiates">

## Intent

**Problem:** The conformance driver can check the browser editor's title before its asynchronous disk-version choice finishes preserving unsaved work in history. CI then reports the unchanged local title as a failed user choice, although the action is still pending.

**Approach:** Give the conformance filesystem a deterministic held history write, prove the choice remains pending with both versions unchanged, and make the test view wait for the conflict action to finish before returning. Preserve every existing assertion that protects disk contents, dirty state, and the selected title.

</frozen-after-approval>

## Implementation Notes

The root cause is asynchronous action completion in the conformance driver, not document-model conflict resolution: `MountedView.click` dispatches a DOM click and returns, while the view resolves conflicts in a detached promise chain. The choice remains disabled until the handler settles. No production save or conflict behavior was changed.

The deterministic regression holds the history write and proves the choice remains pending while the view shows `Mine`, the disk contains `Theirs`, and the local model remains dirty. After release, the view loads `Theirs` cleanly. Removing the test adapter's wait makes the regression fail at the pending-choice assertion; restoring it makes the focused suite pass.

Final isolated-worktree verification passed all 78 host-conformance tests and `typecheck:tests`. Existing CI was inspected but not rerun. Local independent review was unavailable; the requested draft PR will be the review handoff.

## Verification

**Commands:**
- `node --test tools/editor-vscode-test/test/host-conformance.test.ts` -- expected: every host conformance case passes, including a gated reload that cannot complete before history is released
- `pnpm --filter @tk-reawakened/editor-vscode-test run typecheck:tests` -- expected: test-driver types check successfully
