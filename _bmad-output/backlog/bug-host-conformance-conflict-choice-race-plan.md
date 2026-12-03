---
title: "Host conformance returns before a disk-version choice finishes"
type: 'bugfix'
ticket: '73'
created: '2026-12-03'
status: 'built'
baseline_revision: 'f36f8d10d94a4210ae0c8a38abb4d81f50a8a444'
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

The failure path points to asynchronous conformance-driver completion: `MountedView.click` dispatches and returns while conflict resolution continues in a detached promise chain. The independent review confirmed that driver race and found no production blocker; keep production-vs-test attribution cautious until refreshed review and merge.

The deterministic regression holds the history write and proves the choice remains pending while the view shows `Mine`, the disk contains `Theirs`, and the local model remains dirty. After release, the view loads `Theirs` cleanly. A post-completion exact-byte assertion runs immediately before the next phase writes `Theirs again`.

The full 78-case host-conformance file and typecheck passed before the review follow-up. After the byte assertion, the targeted conflict case passed on all 3 host variants and typecheck passed. PR run 47207870553 passed 26 checks at the earlier remote head; the original CI run 47199345037 was inspected, not rerun. Fresh PR CI remains required after this renumbered head is pushed.

## Verification

**Commands:**
- `node --test tools/editor-vscode-test/test/host-conformance.test.ts` -- expected: every host conformance case passes, including a gated reload that cannot complete before history is released
- `pnpm --filter @tk-reawakened/editor-vscode-test run typecheck:tests` -- expected: test-driver types check successfully
