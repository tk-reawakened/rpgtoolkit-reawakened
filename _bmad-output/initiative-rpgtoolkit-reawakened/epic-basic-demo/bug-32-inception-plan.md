---
type: plan
title: "Review-fix plans use a leaf type and lose their status"
ticket: 32
status: done
---

# Review-fix plans use a leaf type and lose their status

## Symptom and evidence

Commit `1cae0dcf08` gives review-fix plans 17–31 `type: bug` with a `ticket` key. The ticket reader treats that as a leaf type rather than a plan, so its status is ignored. The final closure assertion exposed `33.17` with `status: ""` and `state: "planned"` despite the plan's status. See `_bmad/method/scripts/tickets.py:24–29` for the plan/leaf contract.

## Correction and proof

Use `type: plan` for these plan documents; their ticket entries remain `type = "bug"`. Keep the established `ticket` linkage and all evidence. The focused ticket-status check must find the inception contract and every review correction done, while all future delivery stories remain draft. The first assertion failed on the bad metadata, demonstrating that this check can catch the defect.

This inception PR fixes the planning metadata only; it does not close unfinished game or provider features.
