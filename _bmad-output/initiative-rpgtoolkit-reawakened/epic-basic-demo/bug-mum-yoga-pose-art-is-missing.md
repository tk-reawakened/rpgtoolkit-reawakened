---
type: bug
title: 'Missing Mum yoga-pose art for the opening'
ticket: bug-mum-yoga-pose-art-is-missing
tracker_id: "#4602"
remote: "https://github.com/tk-reawakened/rpgtoolkit-reawakened/issues/4602"
status: in-review
---

# Missing Mum yoga-pose art for the opening

## Symptom

The opening places Mum doing yoga, but no yoga-pose artwork exists; her supplied idle art is reused.

## Evidence and fix

Do not replace Mum's supplied design. Add reference-conditioned pose art with recorded input/service/rights and review it side-by-side at game scale.

## Acceptance

A pose reference resolves in the opening and Mum's existing clips remain byte-identical; art review remains the release gate.

Keep open until PR #4561 is merged; this unlisted leaf carries the existing tracker id.
