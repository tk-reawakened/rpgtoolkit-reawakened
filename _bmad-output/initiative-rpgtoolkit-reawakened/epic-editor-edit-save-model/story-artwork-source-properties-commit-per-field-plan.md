---
title: 'Artwork source properties commit per field'
type: 'feature'
ticket: 5
created: '2026-12-23'
status: 'done'
baseline_revision: 'f6dc7b7e622deae4da5d1d7c81622666f22f4001'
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

**Problem:** Each layer, region and frame property had its own Apply, and Save was off while any text was unapplied.

**Approach:** One shared property-field helper: each property goes in when its box is left. A crop, a canvas size and a recipe stay proposals with their own Apply and Discard. Duplicate frame and the upgrade take text still being typed first.

## Verification

Unit tests, each shown failing by a mutation; the artwork, native clip, character and sprite browser specs. The VS Code browser proofs were updated and not run (CI does not run them).
