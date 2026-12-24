---
title: 'Board object inspector commits per field'
type: 'feature'
ticket: 3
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

**Problem:** The board object inspector kept every change in a draft until Apply, unlike the other forms.

**Approach:** Use the shared field helper. A field goes on the board when it is left, for the object it was typed for; text the board cannot store or refuses stays with its reason and Discard unapplied text. A picked arrival stays a proposal with its own Apply. The board's own Save, import and conflict choice ask the fields first.

## Verification

Unit tests for the inspector and the board view, each shown failing by a mutation; the board, connected-acceptance and author-to-export browser specs. The VS Code browser proofs were updated and not run (CI does not run them).
