---
type: bug
title: "OpeningGameReview on the BASIC DEMO opening."
ticket: bug-openinggamereview-on-the-basic-demo-opening
tracker_id: "#4603"
remote: "https://github.com/tk-reawakened/rpgtoolkit-reawakened/issues/4603"
status: in-review
---

# OpeningGameReview on the BASIC DEMO opening.

## Symptom, evidence and acceptance

OpeningGameReview on the BASIC DEMO opening.

**Symptom.** The first-time Mum exchange can repeat (review observed repeated introductory dialogue), e.g. the `demo_lunch_given == 0` conversation runs again after it should have ended.

**Evidence.** `content/basic-demo/opening/files/Prg/mum.prg` first-time branch; `demo_lunch_given` set after `giveitem`.

**Proves the fix.** A focused test talks to Mum twice in one session and after save/load: first time gives exactly one Packed Lunch and the introductory exchange, later times give only banter and no lunch; the asked-again exchange is not replayed.


## Acceptance gate

Keep this open until PR #4561 is reviewed and merged and the focused tests named above pass. This unlisted leaf carries the existing GitHub tracker id; it does not create another issue or edit the shared ticket index.
