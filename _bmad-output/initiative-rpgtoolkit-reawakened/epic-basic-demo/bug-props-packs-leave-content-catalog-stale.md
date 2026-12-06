---
type: bug
title: "Landing props packs leaves 33.2 catalog/bundle stale"
parent: epic-basic-demo
tracker_id: "#4585"
remote: "https://github.com/tk-reawakened/rpgtoolkit-reawakened/issues/4585"
refined: false
hitl: false
risk: medium
severity: P2
---

# Landing props packs leaves 33.2 catalog/bundle stale

## Description

The packs sit in the generator's discovery shape but the generated catalog and bundled-content module are not regenerated. Evidence: tools/content/generate.mjs:27-33,60-69,93-100 (33.2); preflight not_found. Acceptance: joint landing regenerates both or an explicit staging boundary is agreed.

## Reproduction / evidence

GitHub issue #4585; preflight `--check-stock` returned `not_found` with no plan mentions at the time of mapping. The issue body carries the file/line evidence and the reproduction used by the reviewer.

## Acceptance

The linked issue's acceptance applies. Keep the mapping open until the fix is verified and merged; this leaf is unlisted (not in `tickets.toml`) by instruction and must not be turned into a duplicate GitHub issue.

## References

- GitHub: https://github.com/tk-reawakened/rpgtoolkit-reawakened/issues/4585
- Parent epic: #4036 (Epic 33)
