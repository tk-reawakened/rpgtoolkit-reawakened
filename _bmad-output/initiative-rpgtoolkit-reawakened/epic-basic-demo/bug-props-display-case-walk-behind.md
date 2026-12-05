---
type: bug
title: "Display case walk-behind hides an actor in front"
parent: epic-basic-demo
tracker_id: "#4596"
remote: "https://github.com/tk-reawakened/rpgtoolkit-reawakened/issues/4596"
refined: false
hitl: false
risk: medium
severity: P2
---

# Display case walk-behind hides an actor in front

## Description

Case under polygon uses frame intersection and covers an actor south of it. Evidence: props-world.tkrpack:71-79; compose.ts:304-320. Acceptance: foot-based activation and visible actor test both sides.

## Reproduction / evidence

GitHub issue #4596; preflight `--check-stock` returned `not_found` with no plan mentions at the time of mapping. The issue body carries the file/line evidence and the reproduction used by the reviewer.

## Acceptance

The linked issue's acceptance applies. Keep the mapping open until the fix is verified and merged; this leaf is unlisted (not in `tickets.toml`) by instruction and must not be turned into a duplicate GitHub issue.

## References

- GitHub: https://github.com/tk-reawakened/rpgtoolkit-reawakened/issues/4596
- Parent epic: #4036 (Epic 33)
