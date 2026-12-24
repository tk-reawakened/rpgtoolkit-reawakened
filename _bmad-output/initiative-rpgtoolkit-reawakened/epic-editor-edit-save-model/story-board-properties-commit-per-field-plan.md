---
title: 'Board properties commit per field'
type: 'feature'
ticket: 4
created: '2026-12-23'
status: 'done'
baseline_revision: '9c12075008f74d09fd2b20c9d99c5437f7c1ffce'
route: 'full'
route_source: 'auto'
risk: 'medium'
review: ''
review_source: ''
lenses_ran: []
review_loop_iteration: 0
context: ['docs/guardrails.md', 'docs/adr/0022-shared-editor-authoring-contracts.md']
---

## Intent

**Problem:** Board settings kept every change in one draft until Apply, and the player start had an Apply of its own.

**Approach:** Use the shared field helper for every setting, link, list and the player start. The appearance still previews on the canvas while it is typed. Text the board cannot store stays in its field with its reason and Discard unapplied text, and holds nothing else back. Apply, Apply player start and the set-start host action are removed.

## Verification

Unit tests for the settings view, each shown failing by a mutation; the board, connected-acceptance, author-to-export and web-host browser specs. The VS Code browser proofs were updated and not run (CI does not run them).
