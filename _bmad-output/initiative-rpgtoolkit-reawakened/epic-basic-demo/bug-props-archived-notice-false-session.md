---
type: bug
title: "Archived notice falsely attributes supplied sheets to a generation session"
parent: epic-basic-demo
tracker_id: "#4618"
remote: "https://github.com/tk-reawakened/rpgtoolkit-reawakened/issues/4618"
refined: false
hitl: false
risk: medium
severity: P2
---

# Archived notice falsely attributes supplied sheets to a generation session

## Description

Notice attributes owner-supplied sheets to Codex session 01a23e8c though the session records attachments. Evidence: archived-street-props notice lines 7-12; preflight not_found. Acceptance: owner-supplied/unverified wording across packs; re-review.

## Reproduction / evidence

GitHub issue #4618; preflight `--check-stock` returned `not_found` with no plan mentions at the time of mapping. The issue body carries the file/line evidence and the reproduction used by the reviewer.

## Acceptance

The linked issue's acceptance applies. Keep the mapping open until the fix is verified and merged; this leaf is unlisted (not in `tickets.toml`) by instruction and must not be turned into a duplicate GitHub issue.

## References

- GitHub: https://github.com/tk-reawakened/rpgtoolkit-reawakened/issues/4618
- Parent epic: #4036 (Epic 33)
