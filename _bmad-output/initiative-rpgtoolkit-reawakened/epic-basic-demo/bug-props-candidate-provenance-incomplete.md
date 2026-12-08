---
type: bug
title: "Candidate provenance omits executed call, hashes and image backend"
parent: epic-basic-demo
tracker_id: "#4619"
remote: "https://github.com/tk-reawakened/rpgtoolkit-reawakened/issues/4619"
refined: false
hitl: false
risk: medium
severity: P2
---

# Candidate provenance omits executed call, hashes and image backend

## Description

provenance.json lacked executed call/params, attachment and raw hashes, backend version. Evidence: candidates/missing-props/provenance.json. Acceptance: complete executed-call record; no clearance claim.

## Reproduction / evidence

GitHub issue #4619; preflight `--check-stock` returned `not_found` with no plan mentions at the time of mapping. The issue body carries the file/line evidence and the reproduction used by the reviewer.

## Acceptance

The linked issue's acceptance applies. Keep the mapping open until the fix is verified and merged; this leaf is unlisted (not in `tickets.toml`) by instruction and must not be turned into a duplicate GitHub issue.

## References

- GitHub: https://github.com/tk-reawakened/rpgtoolkit-reawakened/issues/4619
- Parent epic: #4036 (Epic 33)
