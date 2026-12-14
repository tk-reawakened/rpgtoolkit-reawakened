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

One-shot route: the requested work is a bounded chrome adjustment with a direct code map and explicit acceptance criteria. No legacy source is needed or consulted.

## Plan Change Log

## Review Triage Log

## Verification

**Commands (Node v26.13.1, pnpm 12.10.1):**
- `pnpm typecheck` -- pass.
- `pnpm lint` -- pass.
- `node --test packages/editor-ui/test/shell.test.ts` -- 35/35 pass.
- `node --test packages/editor-ui/test/board-view.test.ts` -- 31/31 pass.
- `TKR_BROWSER_SUITE=editor-web pnpm exec playwright test tools/browser/tests/editor-workbench-chrome.spec.ts` -- 1/1 pass.
- The standard `pnpm browser:test -- tools/browser/tests/editor-workbench-chrome.spec.ts` was attempted, but the default lane stops before the test because its package fixture `fixtures/packages/demo` is absent. The dedicated editor-web lane above passes.

**Browser screenshots (inspected after the final edit):**
- Desktop: `test-results/editor-workbench-chrome-br-0aaa6-nd-source-affordance-usable/browser-workbench-chrome-desktop.png`
- 320 CSS px: `test-results/editor-workbench-chrome-br-0aaa6-nd-source-affordance-usable/browser-workbench-chrome-320.png`

**Manual checks:**
- Opened a board in Chromium, checked the visible Source select's text/arrow inset, branded app menu, and grouped left/bottom toggles. Verified no toolbar control extends beyond a 320 CSS px viewport.
- Confirmed the native desktop host retains its existing panel-header toggles through the Shell unit test.
- Return-to-board applicability and split-editor availability remain separate issues #5113 and #5114.
