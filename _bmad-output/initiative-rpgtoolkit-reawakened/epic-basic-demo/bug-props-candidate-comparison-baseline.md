---
type: bug
title: "Candidate comparison sheet uses a different ground line"
parent: epic-basic-demo
tracker_id: "#4621"
remote: "https://github.com/tk-reawakened/rpgtoolkit-reawakened/issues/4621"
refined: false
hitl: false
risk: medium
severity: P2
---

# Candidate comparison sheet uses a different ground line

## Description

Stall composited 20*factor px below the reference props. Evidence: adopt.py:154-158; comparison images. Acceptance: one baseline for every sprite.

## Reproduction / evidence

GitHub issue #4621; preflight `--check-stock` returned `not_found` with no plan mentions at the time of mapping. The issue body carries the file/line evidence and the reproduction used by the reviewer.

## Acceptance

The linked issue's acceptance applies. Keep the mapping open until the fix is verified and merged; this leaf is unlisted (not in `tickets.toml`) by instruction and must not be turned into a duplicate GitHub issue.

## References

- GitHub: https://github.com/tk-reawakened/rpgtoolkit-reawakened/issues/4621
- Parent epic: #4036 (Epic 33)
