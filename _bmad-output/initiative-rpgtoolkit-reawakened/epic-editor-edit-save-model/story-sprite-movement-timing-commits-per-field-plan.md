---
title: 'Sprite movement timing commits per field'
type: 'feature'
ticket: 7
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

**Problem:** Speed and idle delay were a small form with Apply timing.

**Approach:** Two fields on the shared field helper. The view's own save and fields use one pending-edit registry, also when the host gives none.

## Verification

Unit tests, each shown failing by a mutation; the artwork, native clip, character and sprite browser specs. The VS Code browser proofs were updated and not run (CI does not run them).
