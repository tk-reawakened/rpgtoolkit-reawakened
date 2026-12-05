---
type: bug
title: "Moped and bicycle east/west views reversed"
parent: epic-basic-demo
tracker_id: "#4595"
remote: "https://github.com/tk-reawakened/rpgtoolkit-reawakened/issues/4595"
refined: false
hitl: false
risk: medium
severity: P2
---

# Moped and bicycle east/west views reversed

## Description

vehicles.py draws east-facing art as west and mirrors to east. Evidence: vehicles.py:245-250,287-293,318-326. Acceptance: corrected orientation, regenerated atlas, IDs unchanged.

## Reproduction / evidence

GitHub issue #4595; preflight `--check-stock` returned `not_found` with no plan mentions at the time of mapping. The issue body carries the file/line evidence and the reproduction used by the reviewer.

## Acceptance

The linked issue's acceptance applies. Keep the mapping open until the fix is verified and merged; this leaf is unlisted (not in `tickets.toml`) by instruction and must not be turned into a duplicate GitHub issue.

## References

- GitHub: https://github.com/tk-reawakened/rpgtoolkit-reawakened/issues/4595
- Parent epic: #4036 (Epic 33)
