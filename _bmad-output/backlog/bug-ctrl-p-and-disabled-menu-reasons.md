---
id: 130
type: bug
title: "Repair Ctrl+P and shorten disabled menu reasons"
parent: none
covers: []
after: []
assignee: ""
tracker_id: "#5266"
remote: "https://github.com/tk-reawakened/rpgtoolkit-reawakened/issues/5266"
refined: false
hitl: false
risk: low
severity: P2
---

# Repair Ctrl+P and shorten disabled menu reasons

The application menu shows Ctrl+P beside Go to File, but nothing listens for it, so the browser's print dialog opens.

## Acceptance

- [ ] Ctrl+P (Cmd+P) runs Go to File from the workbench and closes it again (`command-palette.tsx`). Proof: the search opens with the project's files, the browser's own action is prevented, and focus returns.
- [ ] Disabled reasons in the application menu are short and still say what to do (`commands` definitions). Proof: with a board open, no menu reason is longer than six words.
