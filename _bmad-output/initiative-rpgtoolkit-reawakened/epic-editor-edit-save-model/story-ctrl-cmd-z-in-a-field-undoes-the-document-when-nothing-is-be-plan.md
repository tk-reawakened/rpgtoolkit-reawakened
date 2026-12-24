---
title: 'Ctrl/Cmd+Z in a field undoes the document when nothing is being typed'
type: 'feature'
ticket: 8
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

**Problem:** Undo and Redo keys in a field always ran the browser's text undo, so a form's last change was seldom undone from the keyboard.

**Approach:** One shared rule: a field with typed text the document has not taken keeps the key; any other document field gives it to the document. Search boxes, fields outside a document and the code editor keep it. VS Code pages run the text undo themselves while text is typed.

## Verification

Unit tests, each shown failing by a mutation; a browser journey with real keys. Not run in a real VS Code.
