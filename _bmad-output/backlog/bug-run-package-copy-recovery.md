---
id: 132
type: bug
title: "Finish Run setup and Package game copy and recovery"
parent: none
covers: []
after: []
assignee: ""
tracker_id: "#5272"
remote: "https://github.com/tk-reawakened/rpgtoolkit-reawakened/issues/5272"
refined: false
hitl: false
risk: low
severity: P2
---

# Finish Run setup and Package game copy and recovery

Package Game's help says it saves open documents, but it refuses instead. Cancelling a pending setup save hides the saved setup.

## Acceptance

- [ ] Run setup and Package Game use short phrases, state their consequences up front (saved files only, exported as downloads), and leave the explanation to a Help page.
- [ ] Package help and the refusal agree: packaging saves nothing and names the unsaved documents. Proof: in BASIC DEMO, refuse, save, prepare again.
- [ ] A setup save or deletion that finishes after Cancel updates the setup list (`run-control.tsx`). Proof: a held write in BASIC DEMO.
