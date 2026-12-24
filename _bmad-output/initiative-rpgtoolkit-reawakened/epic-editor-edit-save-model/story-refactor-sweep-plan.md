---
title: 'Refactor sweep'
type: 'feature'
ticket: 11
created: '2026-12-23'
status: 'done'
baseline_revision: '1874f81425d8bddb3111d799e78081ac028ac451'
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

**Problem:** Leftovers of entries 1 to 10: four editors' own Save did not ask the other views first, a few names still said Save for other actions, and one unit test read Git's lock files while Git removed them.

**Approach:** The animation, font, native skin and native geometry Save uses the explicit settlement like every other editor and shows why it was refused. The run setup's button is Save Run Setup; the tile copy wording says Copy. The test repository turns off background maintenance.

## Verification

One parametrised unit test over the four editors, failing for each when the change is undone; the command-name table test.
