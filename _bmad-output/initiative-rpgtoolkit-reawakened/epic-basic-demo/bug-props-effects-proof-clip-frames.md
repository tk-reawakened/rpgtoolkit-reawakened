---
type: bug
title: "Effects proof plays five clips and never verifies clip frames"
parent: epic-basic-demo
tracker_id: "#4590"
remote: "https://github.com/tk-reawakened/rpgtoolkit-reawakened/issues/4590"
refined: false
hitl: false
risk: medium
severity: P2
---

# Effects proof plays five clips and never verifies clip frames

## Description

proof.mjs plays five clips on one background and asserts only heal; check.py checks the header only. Evidence: proof.mjs:155-161,263-270; check.py:290-297,327-342. Acceptance: decode all clips, compare frames/count/delay, render all on light and dark.

## Reproduction / evidence

GitHub issue #4590; preflight `--check-stock` returned `not_found` with no plan mentions at the time of mapping. The issue body carries the file/line evidence and the reproduction used by the reviewer.

## Acceptance

The linked issue's acceptance applies. Keep the mapping open until the fix is verified and merged; this leaf is unlisted (not in `tickets.toml`) by instruction and must not be turned into a duplicate GitHub issue.

## References

- GitHub: https://github.com/tk-reawakened/rpgtoolkit-reawakened/issues/4590
- Parent epic: #4036 (Epic 33)
