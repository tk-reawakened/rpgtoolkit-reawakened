---
type: bug
title: "Batch-1 well loses its dark inner wall and shaft"
parent: epic-basic-demo
tracker_id: "#4645"
remote: "https://github.com/tk-reawakened/rpgtoolkit-reawakened/issues/4645"
refined: false
hitl: false
risk: medium
severity: P2
---

# Batch-1 well loses its dark inner wall and shaft

## Description

The well shaft is transparent inside the stone rim. Evidence: batch-1 comparison/scene; raw preserves it. Acceptance: interior mask, opacity assertion, visual re-review.

## Reproduction / evidence

GitHub issue #4645; preflight `--check-stock` returned `not_found` with no plan mentions at the time of mapping. The issue body carries the file/line evidence and the reproduction used by the reviewer.

## Acceptance

The linked issue's acceptance applies. Keep the mapping open until the fix is verified and merged; this leaf is unlisted (not in `tickets.toml`) by instruction and must not be turned into a duplicate GitHub issue.

## References

- GitHub: https://github.com/tk-reawakened/rpgtoolkit-reawakened/issues/4645
- Parent epic: #4036 (Epic 33)
