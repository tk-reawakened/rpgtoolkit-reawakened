---
title: 'Decide how tileset curation own undo fits the one edit model'
type: 'feature'
ticket: 9
created: '2026-12-23'
status: 'done'
baseline_revision: '9c12075008f74d09fd2b20c9d99c5437f7c1ffce'
route: 'full'
route_source: 'auto'
risk: 'low'
review: ''
review_source: ''
lenses_ran: []
review_loop_iteration: 0
context: ['docs/guardrails.md', 'docs/adr/0022-shared-editor-authoring-contracts.md']
---

## Intent

**Problem:** Tileset curation has an undo history beside the document's, under the same word.

**Approach:** Owner ruling 2026-12-23: it keeps its own history, because it is a reviewed proposal. The spec says so, and its buttons say Undo curation and Redo curation.

## Verification

`packages/editor-ui/test/tileset-curation-panel.test.ts`; `tools/browser/tests/editor-tileset-curation.spec.ts`.
