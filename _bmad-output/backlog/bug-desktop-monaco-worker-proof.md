---
id: 164
type: bug
title: "Prove Monaco's worker in the desktop editor whatever the timing"
parent: none
covers: []
after: []
assignee: ""
tracker_id: "#5262"
remote: "https://github.com/tk-reawakened/rpgtoolkit-reawakened/issues/5262"
refined: false
hitl: false
risk: low
severity: P3
---

# Prove Monaco's worker in the desktop editor whatever the timing

Proof: `tools/desktop/editor-tracer.spec.ts`.

## Acceptance

- [ ] The proof completes a word that only Monaco's own worker can offer, in the first and the restarted window.
- [ ] It passes when the language server answers before the first completion request.
