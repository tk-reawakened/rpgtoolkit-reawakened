---
type: bug
title: "Save/load proof recreates identical state before loading"
ticket: bug-save-load-proof-recreates-identical-state-before-loading
tracker_id: "#4577"
remote: "https://github.com/tk-reawakened/rpgtoolkit-reawakened/issues/4577"
status: in-review
---

# Save/load proof recreates identical state before loading

## Symptom, evidence and acceptance

**Symptom.** `tools/editor-vscode-test/test/starter-opening.test.ts:268-274`: the fresh session plays the same opening before Load, recreating the exact gear/message/objective values later compared. A restore regression that leaves live fields untouched would pass while lunch restores normally.

**Proves the fix.** Make saved and pre-load state observably different, then assert the saved values return through the stock Load action; the test must fail if Load does nothing.


## Acceptance gate

Keep this open until PR #4561 is reviewed and merged and the focused tests named above pass. This unlisted leaf carries the existing GitHub tracker id; it does not create another issue or edit the shared ticket index.
