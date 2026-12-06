---
type: bug
title: "Theme pack cannot be installed as its advertised subset"
parent: epic-basic-demo
tracker_id: "#4593"
remote: "https://github.com/tk-reawakened/rpgtoolkit-reawakened/issues/4593"
refined: false
hitl: false
risk: medium
severity: P2
---

# Theme pack cannot be installed as its advertised subset

## Description

Theme depends on whole icon/effect packs; installer unions dependencies. Evidence: theme pack.json:9-18,28-31; content-pack.ts:281-295. Acceptance: supported subset mechanism and write-set verification.

## Reproduction / evidence

GitHub issue #4593; preflight `--check-stock` returned `not_found` with no plan mentions at the time of mapping. The issue body carries the file/line evidence and the reproduction used by the reviewer.

## Acceptance

The linked issue's acceptance applies. Keep the mapping open until the fix is verified and merged; this leaf is unlisted (not in `tickets.toml`) by instruction and must not be turned into a duplicate GitHub issue.

## References

- GitHub: https://github.com/tk-reawakened/rpgtoolkit-reawakened/issues/4593
- Parent epic: #4036 (Epic 33)
