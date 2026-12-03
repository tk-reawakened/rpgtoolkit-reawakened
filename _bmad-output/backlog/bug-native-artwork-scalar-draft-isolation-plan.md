---
title: Native artwork scalar draft isolation
type: bugfix
ticket: 70
created: 2026-12-02
status: in-progress
baseline_revision: a7d8a711cc283ddccac03c46b537302c8d9d16e7
route: full
route_source: auto
risk: medium
review: ''
review_source: ''
lenses_ran: []
review_loop_iteration: 0
context:
  - '{project-root}/docs/guardrails.md'
  - '{project-root}/docs/spec/formats/native-artwork-source.md'
---

<frozen-after-approval reason="human-owned intent — do not modify unless human renegotiates">

## Intent

**Problem:** Valid layer, frame and region IDs can be equal, but their name drafts currently share storage. Applying one can clear another record's input or apply the wrong draft.

**Approach:** Keep every scalar field's draft and acknowledgement revision attached to its full record identity. Retain the existing source editor, history, Save refusal and separate format namespaces. Deliver the bounded #3971 bug without claiming #2322 complete.

## Boundaries & Constraints

**Always:** Follow the existing separate-ID-namespace contract. Preserve accepted values, unrelated YAML, IDs, payload references and PNG bytes. Keep newer input across both snapshot/acknowledgement orderings. Use the existing pending-edit hub and source authority. Test the actual browser and packaged VS Code surfaces; keep the Connected Editor layout unchanged.

**Never:** Make IDs globally unique, rename records to avoid the bug, add a second draft system, change geometry semantics, publish PNGs, add pixel drawing, or switch VS Code away from TextDocument authority. Do not edit the user's primary worktree.

## I/O & Edge-Case Matrix

| Scenario | Input / State | Expected Output / Behavior | Error Handling |
|---|---|---|---|
| Same ID in three namespaces | Different layer, frame and region name drafts | Each control retains its own text; Apply changes only its record | No error |
| Delayed acknowledgement | Pending Apply; newer same-field input and another namespace's draft | Both survive the old response, with the accepted target value separate | Keep drafts |
| Snapshot arrives before response | Accepted document already changed while response is held | Same isolation as response-before-snapshot observation | Keep drafts |
| Partial application | One accepted edit; other fields unapplied | Save stays blocked; disk is unchanged | Existing refusal |
| Discard and history | Accepted edit plus unrelated drafts | Discard clears drafts only; Undo/Redo affects the accepted target | Existing behavior |
| Save and reopen | All intended values applied | Only deliberate scalar values differ; references and PNG bytes match | Existing save failure behavior |

</frozen-after-approval>

## Code Map

- `packages/editor-ui/src/artwork-source-view.tsx`: private `draftKey`, shared value lookup, `field`, and geometry draft callbacks. Namespace scalar keys by collection, ID and property; keep geometry in a distinct namespace. Compute a scalar key once per field render and reuse it for input and acknowledgement handling.
- `packages/editor-ui/test/artwork-source-view.test.ts`: existing mounted editor, memory filesystem, controlled before/after-apply gate and injected pending-edit hub. Add a valid same-ID source and independent-name regressions. Await the real hub, not guessed microtasks.
- `tools/browser/tests/editor-artwork.spec.ts`: existing native source fixture, project picker, byte readback, palette and Save helpers. Add a focused same-ID journey without changing unrelated fixture contracts.
- `tools/editor-vscode-test/native-artwork-source-proof.ts`: existing packaged native source and checkpoint-refusal modes. Exercise same-ID scalar isolation through the real webview; preserve exact-close, recovery and payload assertions.

## Tasks & Acceptance

**Execution:**
- [ ] `packages/editor-ui/src/artwork-source-view.tsx` — include the namespace in private draft/revision keys and update every local reader/writer together. Keep the existing acceptance revision guard and geometry draft identity guard.
- [ ] `packages/editor-ui/test/artwork-source-view.test.ts` — prove independent values, partial application and Save refusal, both acknowledgement orderings, newer input, discard and exact saved source. Demonstrate the regression fails without namespace isolation.
- [ ] `tools/browser/tests/editor-artwork.spec.ts` — exercise all three same-ID name fields, Apply, remaining drafts, Save refusal, discard/history and exact save/reopen with untouched payloads. Inspect the actual surface.
- [ ] `tools/editor-vscode-test/native-artwork-source-proof.ts` — prove the same-ID boundary through native TextDocument routing while retaining the existing recovery/refusal proof.
- [ ] Run the scoped static checks, focused unit files and both host proofs after the last code edit. Obtain independent review, use protected CI at the final head, merge and close #3971, and remove only the clean merged worktree.

**Acceptance Criteria:**
- Given the reproduction in the linked bug, when exercised in both real hosts, then each record retains its own draft and only the chosen name is applied.
- Given a disabled editing state or geometry draft, when the existing focused regressions run, then their behavior remains unchanged.

## Implementation Notes


## Plan Change Log


## Review Triage Log


## Verification

- Scoped builds for editor-ui, host-web, runner-web and host-vscode; UI/browser test typechecks; changed-file ESLint; command-control audit. No new action allowance.
- `node --test packages/editor-ui/test/artwork-source-view.test.ts packages/editor-ui/test/artwork-region-map.test.ts packages/editor-model/test/artwork-source-document.test.ts` — all pass; run each new unit case alone and keep it below one second.
- `TKR_BROWSER_SUITE=editor-web PLAYWRIGHT_PORT=4187 pnpm exec playwright test tools/browser/tests/editor-artwork.spec.ts --grep 'browser (native artwork|artwork saves checkpoint)' --workers=1` — same-ID behavior and existing native journeys pass.
- Build the packaged extension and run the native artwork source and checkpoint-refusal modes with the existing cached VS Code Web harness, sequentially.
- Validate the tracker store and unique #3971 mapping. The ticket's referenced contracts and design are present, its assumptions are marked, and its criteria cover the failure and preservation boundaries.
