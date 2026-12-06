---
id: 98
type: bug
title: "Guard icon notice claims the grid-split recipe although the published bytes are not reproduced"
parent: none
covers: []
after: []
assignee: ""
tracker_id: "#4805"
remote: "https://github.com/tk-reawakened/rpgtoolkit-reawakened/issues/4805"
refined: true
hitl: false
risk: low
severity: P2
---

# Guard icon notice claims the grid-split recipe although the published bytes are not reproduced

## Description

`content/library/item-icons` publishes 25 icons. Re-running the recorded recipes reproduces 23 grid
icons byte-for-byte and reproduces `chest-treasure` from `chest/chest.raw.png` with the single-cell
form of the same recipe. The remaining grid icon is Guard. `candidates/icons-1/icons/action-guard.png` is not reproduced: 577 pixels
differ, and the published file contains art in icon rows 1-3 that the current cell crop drops. The raw
sheet and the adopter logic are unchanged since introduction, so this is not an encoder difference.
The shipped notice and `pack.json` nevertheless attributed every icon, including this one, to the
`icon-split` 6x4 grid split.

## Resolution

The Guard icon is a library addition, is not selected by the Demo theme, and its existing bytes have
been unchanged since introduction. Preserve those bytes; do not invent an origin and do not change the
art. Correct the file-specific manifest and notice instead: `reviewed-icon` states that the published
bytes are reviewed and that the recorded recipe does not reproduce them.

## Evidence

`python3 media/basic-demo/workbench/props-icons-effects/derived_outputs.py --check` reports
`differs icons-1/icons/action-guard.png` and `reproduced` for the other 74 derivatives.
`candidates/derived-outputs.json` binds the published bytes as `lineage: reviewed-digest`, and the
builder refuses to publish if those bytes change.

## Acceptance Criteria

1. **No recipe claim for these bytes**
   **Given** the `item-icons` pack
   **When** its notice and `pack.json` are read
   **Then** the Guard icon is attributed to its reviewed bytes, not to the 6x4 grid split, with no
   claimed origin.
2. **Art preserved**
   **Given** the same build
   **When** the icon files are compared with `d47ba5851`
   **Then** every icon PNG is byte-identical.
3. **Bound bytes**
   **Given** a later edit changes `action-guard.png`
   **When** the builder runs
   **Then** it refuses until the change is recorded through a reviewed `derived_outputs.py --update`.

## Notes

Preserved and corrected by `51fe004df9f2ab13e0d167424e11474dfe3c3881` and
`550f0eb57382609a5f7724f2881d121ba43b1779` and `db5a78116e345b356e6f9806e21d4862132395eb` and `7b6f83d7bd624eea7046862e80cb2f19fb15fe9b` and `a0cf1e6d7af8a2e3cbc1e1d03e74c243fb4e7661` on
`fix/4750-safe-props-rebuild`: no icon PNG changed, and the notice names 23 grid-split icons plus the
separately generated chest. The catalog and embedded bundle still need regeneration in the combined
integrated revision (`node tools/content/generate.mjs`) because the corrected `item-icons` manifest is
now `bd0009e170fc9a88a7336d576572f92da99a21e7390993f070de476ac8d386ab`.
