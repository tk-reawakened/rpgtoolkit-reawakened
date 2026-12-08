---
type: bug
title: "Reuse proof draws a synthetic icon grid, not inventory"
parent: epic-basic-demo
tracker_id: "#4587"
remote: "https://github.com/tk-reawakened/rpgtoolkit-reawakened/issues/4587"
refined: false
hitl: false
risk: medium
severity: P2
---

# Reuse proof draws a synthetic icon grid, not inventory

## Description

proof.mjs draws hard-coded icon PNGs with no inventory state. Evidence: proof.mjs:146-154. Acceptance: real item stacks, icons from entries, a Use action changing displayed state.

## Reproduction / evidence

GitHub issue #4587; preflight `--check-stock` returned `not_found` with no plan mentions at the time of mapping. The issue body carries the file/line evidence and the reproduction used by the reviewer.

## Acceptance

The linked issue's acceptance applies. Keep the mapping open until the fix is verified and merged; this leaf is unlisted (not in `tickets.toml`) by instruction and must not be turned into a duplicate GitHub issue.

## References

- GitHub: https://github.com/tk-reawakened/rpgtoolkit-reawakened/issues/4587
- Parent epic: #4036 (Epic 33)
