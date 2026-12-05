---
type: plan
title: "Active asset consumers can bypass visual-signoff dependency"
ticket: 42
status: in-review
---

# Active asset consumers can bypass visual-signoff dependency

Independent re-review found that the ticket reader treats in-review dependencies as satisfied and does not newly block an already-active consumer. Thus scheduling edges alone do not enforce the visual merge hold. Evidence: `_bmad/method/scripts/tickets.py` classification and issue #4614.

Require explicit independent approval of the exact corrected draft revisions under #4562 before merging the affected people/props family stories and integrating their assets into the catalog. Keep scheduling edges, and leave the actual visual correction open until the corrected drafts pass review. This plan fixes the handoff only, not the assets.
