---
id: 100
type: bug
title: "Props and icon builder deletes whole pack folders and publishes derived art without a reviewed digest"
parent: none
covers: []
after: []
assignee: ""
tracker_id: "#4804"
remote: "https://github.com/tk-reawakened/rpgtoolkit-reawakened/issues/4804"
refined: true
hitl: false
risk: low
severity: P2
---

# Props and icon builder deletes whole pack folders and publishes derived art without a reviewed digest

## Description

`build_icons_effects.py` removed each existing `content/library/<pack>` folder and the theme folder with
`shutil.rmtree` before writing, so any file the builder had not published itself was deleted silently.
Its only integrity check covered the raw generation receipts; the derived icon, effect-frame and prop-atlas
bytes were republished without comparison to any reviewed digest.

## Evidence

Base `d47ba5851`: `write_pack()` rmtree at `:87-117`, theme rmtree at `:372-374`, `.anm-scratch` rmtree at
`:225-227`. Editing a shipped 32x32 PNG left every receipt valid.

## Acceptance Criteria

1. **Unowned content survives**
   **Given** a pack folder holds an unpublished file, a symlink, or a file that differs from its `pack.json`
   **When** the builder runs
   **Then** it exits with a refusal naming the path and writes nothing.
2. **Every derivative is bound**
   **Given** a derived icon, effect frame or prop atlas differs from `candidates/derived-outputs.json`
   **When** the builder runs
   **Then** it refuses before any write.
3. **A genuine rebuild is a no-op**
   **Given** the published tree
   **When** the builder runs
   **Then** every published byte, including `clips.json` and the family manifest, is unchanged.

## Notes

Initially fixed by `5c06ecfef` and hardened by `51fe004df9f2ab13e0d167424e11474dfe3c3881` on
`fix/4750-safe-props-rebuild` with `publish_guard.py`, `candidates/derived-outputs.json`,
`candidates/published-outputs.json` and `test_publish_safety.py`. The second review's partial-backup,
handoff-preserving rollback, verified-snapshot and approval-boundary gaps were closed by
`550f0eb57382609a5f7724f2881d121ba43b1779`; the third review's rollback, producer-stage and
approval gaps were closed by `db5a78116e345b356e6f9806e21d4862132395eb` and `7b6f83d7bd624eea7046862e80cb2f19fb15fe9b` and `a0cf1e6d7af8a2e3cbc1e1d03e74c243fb4e7661`; tracked here so the issue has a ticket.
