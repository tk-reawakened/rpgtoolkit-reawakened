---
type: bug
title: "Supplied packs ship no collision metadata"
parent: epic-basic-demo
tracker_id: "#4641"
remote: "https://github.com/tk-reawakened/rpgtoolkit-reawakened/issues/4641"
refined: false
hitl: false
risk: medium
severity: P2
---

# Supplied packs ship no collision metadata

## Description

All supplied packs had zero solid/under vectors. Evidence: archived-assets.audit.json; geometry-review.json. Acceptance: representative geometry review incl. intentional no-walk-behind; #4641 stays open until reviewed.

## Reproduction / evidence

GitHub issue #4641; preflight `--check-stock` returned `not_found` with no plan mentions at the time of mapping. The issue body carries the file/line evidence and the reproduction used by the reviewer.

## Acceptance

The linked issue's acceptance applies. Keep the mapping open until the fix is verified and merged; this leaf is unlisted (not in `tickets.toml`) by instruction and must not be turned into a duplicate GitHub issue.

## References

- GitHub: https://github.com/tk-reawakened/rpgtoolkit-reawakened/issues/4641
- Parent epic: #4036 (Epic 33)
