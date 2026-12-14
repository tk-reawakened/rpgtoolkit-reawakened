---
title: 'Browser workbench chrome'
type: 'feature'
ticket: 'story-browser-workbench-chrome'
created: '2026-12-13'
status: 'in-progress'
baseline_revision: '51296a45b8db583233d446d54f1206809cc3a67b'
route: 'oneshot'
route_source: 'pinned'
risk: 'low'
review: 'none'
review_source: 'pinned'
lenses_ran: []
review_loop_iteration: 0
context:
  - 'repo/docs/guardrails.md'
  - 'repo/docs/design/editor-design-language.md'
  - 'repo/docs/design/connected-editor/README.md'
---

## Intent

**Problem:** The browser workbench's menu does not identify the product, drawer toggles are separated from one another, and the tileset Source select arrow sits too close to the right edge.

**Approach:** Make a focused browser-only presentation change that retains the shared command actions, native select semantics and connected-editor visual language. Keep the desktop layout untouched. Split availability and Return-to-board applicability stay in their separate tracked issues (#5114 and #5113).

## Implementation Notes

One-shot route: the requested work is a bounded chrome adjustment with a direct code map and explicit acceptance criteria. No legacy source is needed or consulted. Preserve the desktop dock's existing Hide command while the browser header owns its equivalent toggle.

### Code Map
- `packages/editor-ui/src/shell.tsx` selects the right shelf and its toggle from the focused document, not from any visible board pane.
- `packages/host-web/src/workbench.ts` publishes the focused board to its inspector dock and configures whether dock chrome supplies its own Hide control.
- `packages/editor-ui/src/board-inspector-dock.tsx` provides the desktop dock Hide command; browser chrome owns that action in its header.
- `packages/editor-ui/test/board-inspector-dock.test.ts`, `tools/browser/tests/editor-workbench-chrome.spec.ts`, `tools/browser/tests/editor-board-objects.spec.ts`, and `tools/desktop/editor-tracer.spec.ts` cover shelf ownership, focus transitions, and collapse/reopen behavior.

## Plan Change Log
- 2026-12-14 — Re-review correction: route the browser right toggle and visible shelf from the focused pane, never show both the Board Inspector and generic Tileset shelf, and restore the existing desktop Hide control.

## Review Triage Log
- 2026-12-14 — Re-review of `057970d`: fixed the split-board/primary-settings mismatch with active-pane ownership and focus-transition coverage; restored desktop Board Inspector collapse/reopen through its existing dock command.

## Verification

**Toolchain:** Node v26.13.1, pnpm 12.10.1, Playwright 1.64.0.

**Checks (final working tree):**
- `pnpm typecheck` — pass.
- `pnpm lint` — pass.
- `node tools/no-skips/run.mjs packages/editor-ui/test/shell.test.ts packages/editor-ui/test/board-inspector-dock.test.ts` — 38/38 pass.
- `PLAYWRIGHT_PORT=4183 TKR_BROWSER_SUITE=editor-web pnpm exec playwright test --workers=1 tools/browser/tests/editor-workbench-chrome.spec.ts tools/browser/tests/editor-board-objects.spec.ts` — 5/5 pass.
- `pnpm editor:build && pnpm exec playwright test --config tools/desktop/editor-tracer.config.mjs tools/desktop/editor-tracer.spec.ts:118` — 1/1 pass.
- An initial browser attempt exposed that the split pane must be explicitly focused before opening its Board settings; the proof now exercises that focus transition. The final editor-web lane passes.
- The standard `pnpm browser:test` lane previously stopped before tests because `fixtures/packages/demo` is absent; the dedicated editor-web lane above ran and passed.

**Final browser and desktop screenshots, inspected:**
- Browser split board with primary Game settings and Board Inspector: `test-results/editor-workbench-chrome-br-0aaa6-nd-source-affordance-usable/browser-workbench-chrome-split-board.png`
- Browser layout at 320 CSS px: `test-results/editor-workbench-chrome-br-0aaa6-nd-source-affordance-usable/browser-workbench-chrome-320.png`
- Browser board-object inspector: `test-results/editor-board-objects-board-b8f17-ave-and-document-recreation/board-objects.png`
- Desktop inspector hide/reopen: `test-results/editor-workbench.png`

Return-to-board applicability and split-editor availability remain separate issues #5113 and #5114.
