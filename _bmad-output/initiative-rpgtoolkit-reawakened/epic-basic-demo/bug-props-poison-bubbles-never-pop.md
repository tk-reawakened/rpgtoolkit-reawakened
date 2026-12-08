---
type: bug
title: "Poison-bubbles clip never shows a pop"
parent: epic-basic-demo
tracker_id: "#4598"
remote: "https://github.com/tk-reawakened/rpgtoolkit-reawakened/issues/4598"
refined: false
hitl: false
risk: medium
severity: P2
---

# Poison-bubbles clip never shows a pop

## Description

Bubbles jump from rise to burst or wrap without popping. Evidence: effects.py:262-273. Acceptance: rise-pop-respawn sequence and rendered proof.

## Reproduction / evidence

GitHub issue #4598; preflight `--check-stock` returned `not_found` with no plan mentions at the time of mapping. The issue body carries the file/line evidence and the reproduction used by the reviewer.

## Acceptance

The linked issue's acceptance applies. Keep the mapping open until the fix is verified and merged; this leaf is unlisted (not in `tickets.toml`) by instruction and must not be turned into a duplicate GitHub issue.

## References

- GitHub: https://github.com/tk-reawakened/rpgtoolkit-reawakened/issues/4598
- Parent epic: #4036 (Epic 33)
