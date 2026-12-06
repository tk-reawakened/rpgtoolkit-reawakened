---
type: bug
title: "People-and-creatures manifest omits dependency closure and atlas frame maps"
tracker_id: "#4569"
status: in-review
remote: "https://github.com/tk-reawakened/rpgtoolkit-reawakened/issues/4569"
---

# People-and-creatures manifest omits dependency closure and atlas frame maps

## Symptom and evidence

The manifest listed files and hashes but no per-asset dependencies; the contract requires dependencies and variants. Atlas PNGs had no frame/pivot maps in the release list. Fixed on the draft branch by per-asset `dependsOn`/`atlases` and 28 map files plus a closure test (`starter-people-creatures.test.ts`).

## Acceptance

The manifest declares definition -> clips -> frames -> atlas/map dependencies, the closure test passes, and every dependency is a declared release file. Verified fix: commit f7b6d8e on PR #4558.

## Status and ownership

Tracked by GitHub issue #4569 (see `remote`); do not create another issue for it. Unlisted BMad leaf: no entry in the shared `tickets.toml`. Keep this leaf and the issue open until the fix is independently verified and merged. Supplied owner art is not replaced or edited.
