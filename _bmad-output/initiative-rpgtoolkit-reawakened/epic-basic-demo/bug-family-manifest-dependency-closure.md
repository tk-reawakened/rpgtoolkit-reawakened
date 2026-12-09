---
type: bug
title: "People-and-creatures manifest omits dependency closure and atlas frame maps"
tracker_id: "#4569"
tracker_status: done
status: done
remote: "https://github.com/tk-reawakened/rpgtoolkit-reawakened/issues/4569"
---

# People-and-creatures manifest omits dependency closure and atlas frame maps

## Symptom and evidence

The manifest listed files and hashes but no per-asset dependencies; the contract requires dependencies and variants. Atlas PNGs had no frame/pivot maps in the release list. Fixed on the draft branch by per-asset `dependsOn`/`atlases` and 28 map files plus a closure test (`starter-people-creatures.test.ts`).

## Acceptance

The manifest declares definition -> clips -> frames -> atlas/map dependencies, the closure test passes, and every dependency is a declared release file. Verified fix: commit f7b6d8e on PR #4558.

## Status and ownership

Tracked by GitHub issue #4569 (see `remote`); do not create another issue for it. Unlisted BMad leaf: no entry in the shared `tickets.toml`. Keep this leaf and the issue open until the fix is independently verified and merged. Supplied owner art is not replaced or edited.

## Verification

Delivered by PR #4750 (merge `72c6ea367f30cb36ed6b0ecf02e91fc2d13d0586`), re-verified on `origin/main` at `190f605d2`.

- `media/basic-demo/manifests/people-creatures.json` now gives each asset a `dependsOn` closure (definition -> stances -> clips -> frames -> notices) and a four-entry `atlases` map (`world`, `worldMap`, `battle`, `battleMap`); e.g. `hero` lists 17 dependencies including `workbench/people-creatures/atlases/hero-battle.json`.
- Covering test: `packages/core/test/starter-people-creatures.test.ts:173` ("every selectable asset declares its dependency closure...") asserts every declared dependency is a listed release file and that each `.anm` clip's frames are shipped.

## Merge record

Closed by PR #4750 at `72c6ea367f30cb36ed6b0ecf02e91fc2d13d0586` (2026-12-08); re-verified on `origin/main` at `190f605d2` (2026-12-09) and issue #4569 closed as completed.
