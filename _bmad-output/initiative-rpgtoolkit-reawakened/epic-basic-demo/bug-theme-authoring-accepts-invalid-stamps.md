---
type: bug
title: "Theme authoring accepts invalid stamp docs and unsupported scenes"
ticket: bug-theme-authoring-accepts-invalid-stamps
tracker_id: "#4683"
remote: https://github.com/tk-reawakened/rpgtoolkit-reawakened/issues/4683
status: in-review
---

# Theme authoring accepts invalid stamp docs and unsupported scenes

A theme authoring map could select exporter-stripped `.tkrscn` or other unsupported files, and it did not parse selected `.tkrpack` documents or require their source atlas images in the final install set. A project could therefore receive an unusable prop stamp.

## Evidence

- Independent review of `9945e12e`.
- Provider fixes: authoring is now `.tkrpack`-only; native parse and source-image closure run on the verified immutable install bytes in `verifyContentInstall` and the catalog generator.

## Acceptance

- Authoring accepts only native `.tkrpack` stamp documents.
- Each selected stamp is parsed with the native asset-pack reader; every `sources[].file` must be installed.
- Tests cover a valid stamp with atlas, an unparseable stamp, a missing-atlas stamp, rejected `.tkrscn`, and ZIP omission of the stamp while the atlas remains.
- The generator checks authoring closure for every independently installable entry.
