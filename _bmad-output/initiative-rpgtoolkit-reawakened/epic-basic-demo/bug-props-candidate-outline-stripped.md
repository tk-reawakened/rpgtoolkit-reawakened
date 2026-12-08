---
type: bug
title: "Candidate matte strips the dark outline"
parent: epic-basic-demo
tracker_id: "#4620"
remote: "https://github.com/tk-reawakened/rpgtoolkit-reawakened/issues/4620"
refined: false
hitl: false
risk: medium
severity: P2
---

# Candidate matte strips the dark outline

## Description

Shadow eraser removed outline pixels on awning/feet. Evidence: adopt.py:68-74; comparison-2x. Acceptance: outline-preserving cleanup and visual re-review.

## Reproduction / evidence

GitHub issue #4620; preflight `--check-stock` returned `not_found` with no plan mentions at the time of mapping. The issue body carries the file/line evidence and the reproduction used by the reviewer.

## Acceptance

The linked issue's acceptance applies. Keep the mapping open until the fix is verified and merged; this leaf is unlisted (not in `tickets.toml`) by instruction and must not be turned into a duplicate GitHub issue.

## References

- GitHub: https://github.com/tk-reawakened/rpgtoolkit-reawakened/issues/4620
- Parent epic: #4036 (Epic 33)
