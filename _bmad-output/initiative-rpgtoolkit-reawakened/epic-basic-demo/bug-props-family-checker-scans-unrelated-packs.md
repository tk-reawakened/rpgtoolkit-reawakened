---
type: bug
title: "Props family checker scans unrelated packs"
parent: epic-basic-demo
tracker_id: "#4582"
remote: "https://github.com/tk-reawakened/rpgtoolkit-reawakened/issues/4582"
refined: false
hitl: false
risk: medium
severity: P2
---

# Props family checker scans unrelated packs

## Description

The family checker discovers every content pack and applies 33.5 licence/path rules, so the 33.2 opening pack fails it. Evidence: check.py:31-33,59-84; preflight not_found. Acceptance: checker scopes the family manifests and uses the shared validator once landed; passes with unrelated packs present.

## Reproduction / evidence

GitHub issue #4582; preflight `--check-stock` returned `not_found` with no plan mentions at the time of mapping. The issue body carries the file/line evidence and the reproduction used by the reviewer.

## Acceptance

The linked issue's acceptance applies. Keep the mapping open until the fix is verified and merged; this leaf is unlisted (not in `tickets.toml`) by instruction and must not be turned into a duplicate GitHub issue.

## References

- GitHub: https://github.com/tk-reawakened/rpgtoolkit-reawakened/issues/4582
- Parent epic: #4036 (Epic 33)
