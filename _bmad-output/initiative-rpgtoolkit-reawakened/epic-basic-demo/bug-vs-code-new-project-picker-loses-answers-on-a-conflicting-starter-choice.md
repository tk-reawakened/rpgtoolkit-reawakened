---
type: bug
title: "VS Code new-project picker loses answers on a conflicting starter choice"
ticket: bug-vs-code-new-project-picker-loses-answers-on-a-conflicting-starter-choice
tracker_id: "#4578"
remote: "https://github.com/tk-reawakened/rpgtoolkit-reawakened/issues/4578"
status: in-review
---

# VS Code new-project picker loses answers on a conflicting starter choice

## Symptom, evidence and acceptance

**Symptom.** `packages/editor-model/src/new-project.ts:270-275`: the standalone wizard disables conflicting choices, but VS Code's `showQuickPick` accepts Demo plus a plain start item; the model then refuses after the picker closes and the command exits, losing the creator's answers.

**Proves the fix.** Carry the exclusion into the VS Code selection step (or reopen it with prior answers and an explanation); add a command-path test selecting Demo, correcting the conflict, and completing without restarting.


## Acceptance gate

Keep this open until PR #4561 is reviewed and merged and the focused tests named above pass. This unlisted leaf carries the existing GitHub tracker id; it does not create another issue or edit the shared ticket index.
