---
type: bug
title: "Candidate height claim included the foil, so chibi proportion was unproven"
tracker_id: "#4639"
status: in-review
remote: "https://github.com/tk-reawakened/rpgtoolkit-reawakened/issues/4639"
---

# Candidate height claim included the foil, so chibi proportion was unproven

## Symptom and evidence

The reported 57 vs 55 px was the bounding box including the raised foil. With the weapon excluded (topmost row at least 6 px wide), the earlier candidate body was 50 px against rest's 53. The pipeline now scales by body height and reports it: `proof/candidate-hero-attack4/README.md` shows 52/52/50/53 px.

## Acceptance

Every candidate reports body height and head/body fraction with the weapon excluded, and matches the supplied cel within a small tolerance before review.

## Status and ownership

Tracked by GitHub issue #4639 (see `remote`); do not create another issue for it. Unlisted BMad leaf: no entry in the shared `tickets.toml`. Keep this leaf and the issue open until the fix is independently verified and merged. Supplied owner art is not replaced or edited.
