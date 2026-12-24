---
id: 193
type: bug
title: "Saved program text must survive connected game runs"
parent: none
covers: [CAP-15, CAP-18]
after: []
assignee: ""
tracker_id: "#3346"
remote: "https://github.com/tk-reawakened/rpgtoolkit-reawakened/issues/3346"
refined: true
hitl: false
risk: high
severity: P1
---

# Saved program text must survive connected game runs

In run 44962503763 the connected board test showed the new parallel program in Monaco and a clean tab, but the project folder held the old program. The original fixture installer wrote that old version from the player frame as well as from the editor page. #3688 guarded child frames; the fixture must not be replayed on a new document either.

## Acceptance

- Replace the parallel program while the board is running. Observe the dirty, undo, redo and saved revisions and check the exact saved bytes independently of the tab marker (ADR 0022 D3.3).
- The running board keeps its original program; a fresh run reads the saved program (ADR 0022 D8). Starting further runs and reloading the editor must not restore fixture bytes over any saved program.
- Demonstrate the stale file with a replaying fixture and verify the same path with a single initialization. Do not infer a missed Monaco notification from the tab marker alone.
