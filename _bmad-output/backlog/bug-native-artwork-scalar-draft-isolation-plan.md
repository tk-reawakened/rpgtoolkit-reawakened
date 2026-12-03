---
title: Native artwork scalar draft isolation
type: bugfix
ticket: 70
created: 2026-12-02
status: built
baseline_revision: a7d8a711cc283ddccac03c46b537302c8d9d16e7
route: full
route_source: auto
risk: medium
review: 'quick'
review_source: 'pinned'
lenses_ran: [quick, edge-cases]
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
- [x] `packages/editor-ui/src/artwork-source-view.tsx` — include the namespace in private draft/revision keys and update every local reader/writer together. Keep the existing acceptance revision guard and geometry draft identity guard.
- [x] `packages/editor-ui/test/artwork-source-view.test.ts` — prove independent values, partial application and Save refusal, both acknowledgement orderings, newer input, discard and exact saved source. Demonstrate the regression fails without namespace isolation.
- [x] `tools/browser/tests/editor-artwork.spec.ts` — exercise all three same-ID name fields, Apply, remaining drafts, Save refusal, discard/history and exact save/reopen with untouched payloads. Inspect the actual surface.
- [x] `tools/editor-vscode-test/native-artwork-source-proof.ts` — prove the same-ID boundary through native TextDocument routing while retaining the existing recovery/refusal proof.
- [x] Run the affected static checks, focused units and both host proofs after their last relevant code changes. Obtain independent review and re-review every fix.

**Delivery gate:** Require protected CI at the final reviewed head before merging and closing #3971. Record the merge and remove only the clean, merged worktree; GitHub remains the delivery-status authority.

**Acceptance Criteria:**
- Given the reproduction in the linked bug, when exercised in both real hosts, then each record retains its own draft and only the chosen name is applied.
- Given a disabled editing state or geometry draft, when the existing focused regressions run, then their behavior remains unchanged.

## Implementation Notes
- Scalar fields use collection, record ID and property for both draft values and acknowledgement revisions. Geometry retains its separate namespace and existing draft identity guards.
- Both real hosts retain the existing canvas/map and inspector layout. Native workbench authority is unchanged; the new native regression proves the view Save control remains disabled, not new workbench-shortcut refusal semantics.
- Before independent review, the proof fixture/navigation defects in #3983, invalid browser references and expected quoting in #3984, and unacknowledged keyboard-Save assertion in #3985 were corrected.


## Plan Change Log


## Review Triage Log
| Finding | Verdict | Evidence and disposition |
|---|---|---|
| #3983: interrupted native proof edit | medium | Source review found duplicate `inkLayer`, displaced navigation and malformed alternate-frame cels. Repaired before both packaged modes passed. |
| #3984: browser proof fixture and saved bytes | medium | Generated YAML was incorrectly treated as helper source text, leaving dangling references; expected name quoting also differed from the writer. Corrected all root references and exact saved bytes; the browser journey passed. |
| #3985: premature keyboard-Save disk assertion | low | Original bytes were already present before the asynchronous shortcut outcome. Removed that unsupported assertion path; retained the disabled view Save control and later accepted native shortcut Save proof. |
| Quick lens: browser reopen could reuse the live document (#3987) | medium | Omitting Close still passed. Added a zero-tab assertion before reopen; the omitted-Close probe then failed with one tab present, and restored Close passed. |
| Edge-case lens: same browser reopen gap (#3987) | medium | Independently traced `openFile` and workspace reuse. Grouped with the quick finding as one patch; the same failure-sensitive guard resolves it. |
| CI: native-clip reopen blocked by a modal (#3988) | medium, deferred | The unmodified clip journey failed in run 47047266356 while 119 other browser cases passed. Root cause remains unproven; recorded separately, without changing clip behavior or bypassing the gate. |

Both independent lenses approved code head `ef0315176d2491ca8d0b7ea11db77fdb2b8f3f28` after re-review. No implementation finding remains. The unrelated CI finding is not claimed fixed.


## Verification

- Scoped builds for editor-ui, host-web, runner-web and host-vscode; UI/browser test typechecks; changed-file ESLint; command-control audit. No new action allowance.
- `node --test packages/editor-ui/test/artwork-source-view.test.ts packages/editor-ui/test/artwork-region-map.test.ts packages/editor-model/test/artwork-source-document.test.ts` — all pass; run each new unit case alone and keep it below one second.
- `TKR_BROWSER_SUITE=editor-web PLAYWRIGHT_PORT=4187 pnpm exec playwright test tools/browser/tests/editor-artwork.spec.ts --grep 'browser (native artwork|artwork saves checkpoint)' --workers=1` — same-ID behavior and existing native journeys pass.
- Build the packaged extension and run the native artwork source and checkpoint-refusal modes with the existing cached VS Code Web harness, sequentially.
- Validate the tracker store and unique #3971 mapping. The ticket's referenced contracts and design are present, its assumptions are marked, and its criteria cover the failure and preservation boundaries.
- Observed at implementation revision `4d4f35315dc933c68114abb201a3c66c151808f9`: 31 focused units, seven Chromium journeys and both packaged native modes passed. The three new units also passed alone at 63.462 ms, 83.90225 ms and 81.963041 ms.
- Negative probes: removing the namespace failed all three new cases on cross-record values; weakening the exact revision guard failed both delayed-response cases on lost newer text. Both probes were restored before the positive run.
- The new real-browser journey took 1.3 seconds, then passed again at 1.5 seconds with its explicit 30-second bound. Its inline permanent fast-test exception names the real-host boundary. Browser typecheck, lint and tracker-store validation passed after that addition.
- After the #3987 close guard, the focused real-browser journey passed at 1.5 seconds, with browser test typecheck and ESLint passing. The guard's negative result was the exact saved tab remaining present, not an unrelated timeout.
