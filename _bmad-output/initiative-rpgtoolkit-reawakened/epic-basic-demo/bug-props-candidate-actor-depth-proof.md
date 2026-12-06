---
type: bug
title: "Candidate proof lacks actor, depth and footprint behavior"
parent: epic-basic-demo
tracker_id: "#4622"
remote: "https://github.com/tk-reawakened/rpgtoolkit-reawakened/issues/4622"
refined: false
hitl: false
risk: medium
severity: P2
---

# Candidate proof lacks actor, depth and footprint behavior

## Description

Proof only compared opaque pixels; no visible actor/depth/collision. Evidence: scene-check.mjs:145-150. Acceptance: real actor, front/behind occlusion pixels, movement-phase footprint.

## Reproduction / evidence

GitHub issue #4622; preflight `--check-stock` returned `not_found` with no plan mentions at the time of mapping. The issue body carries the file/line evidence and the reproduction used by the reviewer.

## Acceptance

The linked issue's acceptance applies. Keep the mapping open until the fix is verified and merged; this leaf is unlisted (not in `tickets.toml`) by instruction and must not be turned into a duplicate GitHub issue.

## References

- GitHub: https://github.com/tk-reawakened/rpgtoolkit-reawakened/issues/4622
- Parent epic: #4036 (Epic 33)
