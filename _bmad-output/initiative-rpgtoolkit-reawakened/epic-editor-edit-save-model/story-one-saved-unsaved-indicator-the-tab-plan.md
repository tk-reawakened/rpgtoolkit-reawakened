---
title: 'One saved/unsaved indicator: the tab'
type: 'feature'
ticket: 10
created: '2026-12-23'
status: 'done'
baseline_revision: '1874f81425d8bddb3111d799e78081ac028ac451'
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

**Problem:** Every editor wrote its own saved or unsaved line in its own words, beside a tab that already says it.

**Approach:** A host whose tab shows the marker mounts editors with tabShowsState; one shared hook then leaves out the saved and unsaved lines and keeps Saving, failures and conflicts. The web and desktop workbench does so; VS Code and standalone mounts keep the line. A refused-save message is cleared in every view when the text goes (#5375).

## Verification

Unit tests, each shown failing by a mutation; the editor-web specs read the tab instead of the lines.
