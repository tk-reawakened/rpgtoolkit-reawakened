---
title: 'Native clip fields commit per field'
type: 'feature'
ticket: 6
created: '2026-12-23'
status: 'done'
baseline_revision: 'f6dc7b7e622deae4da5d1d7c81622666f22f4001'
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

**Problem:** Every clip field had a Set or Apply button, and a missing colour key needed three numbers and a button.

**Approach:** Use the shared property-field helper for every field. Add colour key adds a missing key as magenta; its three fields then change it.

## Verification

Unit tests, each shown failing by a mutation; the artwork, native clip, character and sprite browser specs. The VS Code browser proofs were updated and not run (CI does not run them).
