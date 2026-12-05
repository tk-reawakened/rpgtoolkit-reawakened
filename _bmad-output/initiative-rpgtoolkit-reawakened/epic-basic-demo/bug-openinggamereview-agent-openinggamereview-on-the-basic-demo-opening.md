---
type: bug
title: "OpeningGameReview (agent://OpeningGameReview) on the BASIC DEMO opening."
ticket: bug-openinggamereview-agent-openinggamereview-on-the-basic-demo-opening
tracker_id: "#4602"
remote: "https://github.com/tk-reawakened/rpgtoolkit-reawakened/issues/4602"
status: in-review
---

# OpeningGameReview (agent://OpeningGameReview) on the BASIC DEMO opening.

## Symptom, evidence and acceptance

OpeningGameReview (agent://OpeningGameReview) on the BASIC DEMO opening.

**Symptom.** The opening says Mum is doing yoga, but no yoga-pose art exists; `Item/mum.itm` reuses the archived idle animations. Mum's existing art must not be replaced.

**Proves the fix.** Additional reference-conditioned yoga-pose frames (same character/design, recorded input/service/rights, side-by-side game-scale review), used on the mat only; a test asserts the item/battle-free pose reference resolves and the supplied Mum clips remain byte-identical.


## Acceptance gate

Keep this open until PR #4561 is reviewed and merged and the focused tests named above pass. This unlisted leaf carries the existing GitHub tracker id; it does not create another issue or edit the shared ticket index.
