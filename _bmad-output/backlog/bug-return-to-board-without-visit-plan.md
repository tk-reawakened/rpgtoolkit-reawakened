---
title: '#5113 Return to board only for a real visit'
type: 'bugfix'
ticket: 'bug-return-to-board-without-visit'
created: '2026-12-14'
status: 'in-progress'
baseline_revision: 'de2c3e9b9beb211ab02bd94b40d24e186b6f7d1a'
route: 'oneshot'
route_source: 'auto'
risk: 'low'
review: 'quick'
review_source: 'pinned'
lenses_ran: ['quick']
review_loop_iteration: 1
context: []
---

<frozen-after-approval reason="human-owned intent — do not modify unless human renegotiates">

## Intent

**Problem:** The Return to board control can be presented without a recorded visit, leaving a dead action in the editor. A return must use the captured origin and must not guess another board if that origin is gone.

**Approach:** Expose and register the control only while a real visit is returnable, while keeping visit-stack resolution and its safe missing-origin refusal as the source of truth.

</frozen-after-approval>

## Acceptance

- Given no visit is returnable, when the browser editor or expanded Board Settings is shown, the shell and Board Settings return buttons are absent; where the host exposes the command palette, `Return to board` is disabled with a precise “no linked-board visit” reason.
- Given a recorded linked-board visit, when Return to board is invoked from the command palette by keyboard, the captured origin view is restored and the shell and Board Settings controls disappear after success.
- Given the captured origin has been removed, when return is invoked, the editor reports that no change was made, does not guess another board, and consumes only that visit.
- Given two return activations overlap while reopening an origin, when both opens resolve, only the exact captured stack entry is consumed; older visits remain returnable.
- Given the browser chrome depends on #5124, implementation stays stacked on its reviewed head and is not merge-ready until #5124 is merged and this branch is rebased onto current `main`.

## Code Map

- `packages/editor-model/src/visits.ts`: consume the exact captured visit entry after asynchronous reopening.
- `packages/editor-model/test/navigation.test.ts`: deferred-reopen concurrency regression.
- `packages/editor-model/src/board-inspector-commands.ts`: precise disabled reason for unavailable Board Settings return.
- `packages/editor-ui/src/board-properties-view.tsx`: hide the local button and bind its command state to live visit availability.
- `packages/editor-ui/src/shell.tsx`: keep the shell palette command registered for supporting hosts, disabled when no visit exists; keep the header button hidden.
- `packages/host-web/src/workbench.ts`: propagate the subscribed visit snapshot into Board Settings navigation and restore primary-editor focus after a keyboard return.
- `packages/host-vscode/src/custom-editor.ts`, `board-inspector-wire.ts`, `board-inspector-host.ts`, and `board-inspector-webview.ts`: expose and subscribe to the project visit snapshot across the extension-host/webview boundary so VS Code Board Settings follows real visit availability.
- `tools/browser/tests/editor-board-objects.spec.ts`: verify no-visit state, positive board-to-board Settings availability, keyboard return, primary-editor focus, successful disappearance, and missing-origin refusal.
- `tools/browser/tests/editor-board-properties.spec.ts`: implement the shared proof host's local Settings return action, scoped to the visible Board Inspector.
- `tools/editor-vscode-test/test/navigation-browser.test.ts` and `navigation-vscode.test.ts`: cover a null-origin-key split-only return and an editor-open failure concurrent with a held return.
- `tools/editor-vscode-test/conformance/vscode-host.ts`: provide a deterministic workbench gate for an in-flight editor open.

## Verification

**Commands:**
- `pnpm typecheck` — expected: success.
- `pnpm lint` — expected: success.
- `node --test packages/editor-model/test/navigation.test.ts` — expected: model coverage proves concurrent delayed reopen consumes only the exact captured visit, preserving older visits.
- `node --test --test-name-pattern='a return without a captured origin view keeps the split-only origin focused|an editor-open failure during a pending return does not leave another visit' tools/editor-vscode-test/test/navigation-browser.test.ts tools/editor-vscode-test/test/navigation-vscode.test.ts` — expected: both new host-level regressions pass.
- `node --test tools/editor-vscode-test/test/navigation-browser.test.ts tools/editor-vscode-test/test/navigation-vscode.test.ts` — expected: all affected host navigation tests pass after the #5124 base regression is fixed.
- `TKR_BROWSER_SUITE=editor-web pnpm exec playwright test tools/browser/tests/editor-board-objects.spec.ts` — expected: the real browser shows no Return control in the shell or expanded Board Settings before a visit; after a related-board visit, keyboard activation through the command palette returns to the captured origin; success removes the control; and a missing origin is refused without guessing.
- Save and inspect a browser screenshot from the final rendered state; confirm the chrome remains usable at the narrow viewport already covered by the browser test.

## Implementation Notes

**Dependency:** #5113 is based on #5124 head `de2c3e9b9beb211ab02bd94b40d24e186b6f7d1a` so it can exercise the browser chrome. Keep this branch stacked; it is not merge-ready until #5124 is merged and the branch is rebased onto current `main`.

1. Feed the live `VisitSnapshot.canReturn` through each supported host's Board Inspector navigation context. `BoardPropertiesView` must hide its local Return button when false, while its command remains disabled with a specific “There is no linked-board visit to return from” reason. The browser and VS Code shelves must update when the project visit stack changes, not just when the board changes.
2. For hosts that support linked-board return, keep `shell.returnToBoard` in the command-palette registry even with an empty visit stack and mark it disabled with the same precise reason. The shell/header button remains absent until a visit is returnable. Hosts without return support need not register the global command.
3. `Visits.returnFromVisit` must allow only one reopen operation at a time. Publish `canReturn: false` while it is in flight, reject a second activation without opening or consuming another entry, then consume only the captured entry after the first outcome; older visits remain available after completion.
4. Keep VS Code host returns on the shared `Visits.returnFromVisit` path so all hosts use the same single-flight rule and missing-origin refusal.
5. After a successful keyboard return, focus the restored primary editor slot. Browser and host tests prove both document selection and `document.activeElement` focus restoration.
6. In the browser, test the empty-stack state in expanded Board Settings and the shell, then create a real board-to-board link and verify Return is available in target Board Settings. Invoke the registered command by keyboard, verify the captured origin is restored and focus returns to the primary editor, confirm the control disappears and the palette command is disabled after consumption, and retain the missing-origin refusal test.
7. The browser proof adapter implements `returnToBoardFromShelf` by locating the visible Board Inspector's own Settings panel and clicking its Return action, so the shared proof exercises the actual user-facing control rather than a shell substitute.
8. When a visit has no captured origin-view key but the origin survives only in the split pane, return to that split origin instead of opening or selecting a primary tab.
9. Hold a VS Code origin reopen at the workbench boundary, attempt and fail a second visit while return is pending, then prove the failed visit did not leave a second stack entry.
10. Do not include the generated quick-review artifact: it embeds local checkout and temporary-review paths.
11. The #5124 dependency is resolved: PR #5124 merged at `3826df297f46d572f1d0a08049eb6ebea35e703e`, and the standalone Tileset-shelf regression is fixed on main. The eight existing #5113 commits were replayed onto `origin/main` at `10c7c709cc174f4e9d3b1d28041e5324e3668b84` in a new branch; the original remote branch remains unchanged. Keep `baseline_revision` at the initial implementation baseline for this resumed workflow; it is not the current PR base. The ephemeral `plan-review-quick.md` artifact was removed before finalizing the branch.
@@@:end
