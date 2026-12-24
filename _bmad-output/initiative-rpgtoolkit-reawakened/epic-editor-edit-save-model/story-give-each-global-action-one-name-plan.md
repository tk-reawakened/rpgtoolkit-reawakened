---
title: 'Give each global action one name'
type: 'feature'
ticket: 2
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

**Problem:** The same global action had up to six names, and Save was also the word for exports and for edits to another file.

**Approach:** One name each, stated in the spec and used by the commands, header, menus, palette, dialogs and Help. An editor's own Save command is not listed beside the global one. Actions that write something else say what they do.

## Verification

`packages/editor-ui/test/editor-commands.test.ts` reads every command label; the editor browser suite clicks the new names.
