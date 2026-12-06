---
type: bug
title: "Candidate hero pose reads as a wind-up, not a forward thrust"
tracker_id: "#4637"
status: in-review
remote: "https://github.com/tk-reawakened/rpgtoolkit-reawakened/issues/4637"
---

# Candidate hero pose reads as a wind-up, not a forward thrust

## Symptom and evidence

`proof/candidate-hero-chunky2/fight-4x.png` shows the sword elbow bent with the blade near vertical; independent review (agent://CharacterVisualReview) confirmed. Superseded by the four-phase attack candidate (`proof/candidate-hero-attack4/`) with contact and recovery phases.

## Acceptance

A complete attack shows ready, wind-up, forward contact and recovery with the contact reading as a thrust at 1x. Candidate evidence: proof/candidate-hero-attack4 (contact bbox (2,12)-(61,63)) on PR #4558; keep this issue open until the fix is reviewed and merged.

## Status and ownership

Tracked by GitHub issue #4637 (see `remote`); do not create another issue for it. Unlisted BMad leaf: no entry in the shared `tickets.toml`. Keep this leaf and the issue open until the fix is independently verified and merged. Supplied owner art is not replaced or edited.
