---
title: 'Share the commit-on-leave field model and Discard the unapplied text'
type: 'feature'
ticket: 1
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

**Problem:** Game settings had its own copy of the rule for typed text, offered no way to throw away a value the file cannot store, and its Save wrote the file without asking the form.

**Approach:** One hook, `useFieldDrafts`, keeps the order of events for every ordinary form; the form supplies its rules. `DiscardText` is the one control beside a refused value. Owner ruling 2026-12-23: typed text goes in when its field is left (ADR 0022 amendment); the battle data forms keep D16.

## Verification

`packages/editor-ui/test/field-drafts.test.ts`, `game-settings-form.test.ts` and `settings-view.test.ts`; `tools/browser/tests/editor-field-drafts.spec.ts`.
