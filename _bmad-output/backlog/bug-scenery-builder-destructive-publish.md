---
id: 99
type: bug
title: "Scenery library builder wipes published pack subtrees and adopts unpublished handoff files"
parent: none
covers: []
after: []
assignee: ""
tracker_id: "#4803"
remote: "https://github.com/tk-reawakened/rpgtoolkit-reawakened/issues/4803"
refined: true
hitl: false
risk: low
severity: P2
---

# Scenery library builder wipes published pack subtrees and adopts unpublished handoff files

## Description

`build-library.py` removed `Tiles`, `Notices` and `Bitmap/library/packs` under every released scenery pack
with `shutil.rmtree(..., ignore_errors=True)` before writing, deleting any file it had not published. Then
`write_pack_json()` listed every file under `<pack>/files/` in `pack.json`, so an artist handoff dropped into
a pack was adopted as generated content with an inherited source instead of being refused.

## Evidence

Base `d47ba5851`: `main()` rmtree at `:473-480`; `write_pack_json()` directory scan at `:449-470`. The pack's
only ownership record is its own `pack.json`, which the builder did not trust.

## Acceptance Criteria

1. **Unowned content survives**
   **Given** a pack folder holds an unlisted file, an unexpected pack-root entry, or a symlink
   **When** the builder runs
   **Then** it exits with a refusal naming the path and writes nothing.
2. **Published drift refuses**
   **Given** a listed file differs from its `pack.json` digest
   **When** the builder runs
   **Then** it refuses before staging anything.
3. **A genuine rebuild is a no-op**
   **Given** the published five packs, `library.json` and `slots.json`
   **When** the builder runs
   **Then** every byte is unchanged.

## Notes

Initially fixed by `5c06ecfef` and hardened by `51fe004df9f2ab13e0d167424e11474dfe3c3881` on
`fix/4750-safe-props-rebuild` with `publish_guard.py`, staged producer atlases
(`TKR_SCENERY_PACK_ROOT` / `--atlas-stage`) and `scenery/test_publish_safety.py`. The second review's
partial-backup, handoff-preserving rollback, producer-staging and metadata-record gaps were closed by
`550f0eb57382609a5f7724f2881d121ba43b1779`; the third review's rollback, producer-stage and
approval gaps were closed by `db5a78116e345b356e6f9806e21d4862132395eb` and `7b6f83d7bd624eea7046862e80cb2f19fb15fe9b` and `a0cf1e6d7af8a2e3cbc1e1d03e74c243fb4e7661`; tracked here so the issue has a ticket.
