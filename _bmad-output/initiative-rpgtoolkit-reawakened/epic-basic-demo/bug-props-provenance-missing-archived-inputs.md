---
type: bug
title: "Provenance omits archived inputs and AI-authored code"
parent: epic-basic-demo
tracker_id: "#4597"
remote: "https://github.com/tk-reawakened/rpgtoolkit-reawakened/issues/4597"
refined: false
hitl: false
risk: medium
severity: P2
---

# Provenance omits archived inputs and AI-authored code

## Description

Vehicle/prop pack sources omit archived reference inputs and AI-authored drawing code. Evidence: vehicles/pack.json:23-31; vehicles.py:1-7; starter-contract.md:55-59. Acceptance: full chain recorded, reference vs reuse distinguished.

## Reproduction / evidence

GitHub issue #4597; preflight `--check-stock` returned `not_found` with no plan mentions at the time of mapping. The issue body carries the file/line evidence and the reproduction used by the reviewer.

## Acceptance

The linked issue's acceptance applies. Keep the mapping open until the fix is verified and merged; this leaf is unlisted (not in `tickets.toml`) by instruction and must not be turned into a duplicate GitHub issue.

## References

- GitHub: https://github.com/tk-reawakened/rpgtoolkit-reawakened/issues/4597
- Parent epic: #4036 (Epic 33)
