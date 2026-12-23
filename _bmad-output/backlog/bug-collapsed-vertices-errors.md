---
id: 131
type: bug
title: "Surface errors inside collapsed Vertices and shorten storage copy"
parent: none
covers: []
after: []
assignee: ""
tracker_id: "#5275"
remote: "https://github.com/tk-reawakened/rpgtoolkit-reawakened/issues/5275"
refined: false
hitl: false
risk: low
severity: P2
---

# Surface errors inside collapsed Vertices and shorten storage copy

An invalid vertex is refused, but the folded Vertices section does not show where the error is.

## Acceptance

- [ ] The folded heading names each point that needs correcting, and Apply opens the section and focuses the field (`board-objects-view.tsx`). Proof: from the keyboard, with the section folded, Apply reaches the invalid field and stores nothing.
- [ ] The slot removal dialog and its disabled reason use short phrases and still say that later slots renumber and that Undo reverses it.
