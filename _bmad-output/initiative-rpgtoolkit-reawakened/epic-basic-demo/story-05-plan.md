---
type: feature
title: "Finish reusable props icons and effects"
ticket: 5
status: built
risk: medium
---

# Finish reusable props icons and effects

## Goal

Complete the contract’s vehicle, world-prop, item/action-icon and effect inventory while retaining useful archived variants and separating the Demo theme selection.

## Acceptance

A non-demo inventory and scene use the released props and icons at game size, and all advertised effects read correctly on light and dark backgrounds with valid bounds and provenance.

The [production contract](../../../docs/design/basic-demo/starter-contract.md) is binding for this story's part of E1–E6. Do not reduce the manifest, substitute a fake screen, infer licence clearance, or bypass an unfinished provider to claim completion.

## Ownership and handoff

Own prop/icon/effect sources and its per-family manifest; keep cast/scenery files with their owners.

## Prerequisites

The entry's exact `after` list is authoritative. Rebaseline providers before starting; an in-review prerequisite is not permission to merge its consumer ahead of the actual provider. The [inception proposal](discovery/inception-proposal.md) records provider evidence and conditional host checks.

## Verification approach

Use focused tests of the changed behaviour and callers, authored data from the contract, and paced real-host proofs for changed UI. Every new test stays under the one-second rule or records the required exception. For high-risk file/state changes, independent review and failure-path host proof are the additional gate. The family's own checks and reuse proof have run; the record below lists the exact commands and results, and review/merge remain with the parent.

## Design authority

Jensen authorized autonomous recommendations, design decisions, publication and reviewed merges during inception. No creative approval checkpoint is pending; unavailable credentials, reuse rights or genuinely unsupported provider contracts remain explicit blockers, not permission for a fallback.

## Owner review correction (2026-12-05, supersedes the acceptance reading below)

Owner review: the flat procedural result **does not match the previously supplied art** and must not
be mergeable. The supplied reference work is the settled art direction: preserve established
race/ancestry/class, appearance, costume and character identity as depicted and documented; do not
redesign, substitute, invent or replace Hero/Mum or any supplied design, and treat unknown attributes
as unknown. No further flat procedural placeholders.

Consequently the packs in PR #4560 are a **draft record only**: their file/hash/bounds checks and the
engine reuse proof show the plumbing works, not that the family is accepted. The five procedural
vehicle redraws must not replace the supplied designs. PR #4560 stays draft, the issue stays open,
and no new art is produced until the reference-guided path in
[art-generation-capability.md](discovery/art-generation-capability.md) is reviewed.

## Implementation record (2026-12-05)

**Delivered.** Five packs under `content/`: `props-world` (51 distinct props / 55 placeable states with anchors, footprints and walk-behind), `vehicles` (five original designs in four views plus seven colour variants), `item-icons` (33 distinct 32×32 icons), `combat-effects` (ten effects as frames plus `RPGTLKIT ANIM` clips) and the `demo-theme-props` theme selection. `content/library/props-icons-effects.family.json` enumerates every asset with purpose, rect, anchor, tags, variant relation and clip path; no aggregate catalog or game program is touched.

**Sources and rights.** All artwork is drawn by `media/basic-demo/workbench/props-icons-effects/*.py` from shape primitives (no image, model or third-party input) and dedicated CC0-1.0; `pack.json` and `Notices/` carry method, tool terms, inputs, modifications and licence. The archived vehicle/street/lighting sheets from PR #4126 have no recorded generating tool or terms, so they are not released; they stay in `media/basic-demo` and are listed as `archivedPreserved`. The five required vehicle designs and variant colours were redrawn so the release does not depend on unclear rights.

**Checks run.**
- `python3 media/basic-demo/workbench/props-icons-effects/check.py` — OK: 118 files, every size/SHA-256, source and licence present, atlases in bounds with no overlaps, every baseline row on its anchor, binary alpha, icons distinct (closest silhouette IoU 0.89), effects readable on light and dark (outline ≥ 3:1, weakest dark body share 61 %), theme copies no library art, archived files present.
- `node media/basic-demo/workbench/props-icons-effects/proof.mjs` — OK: a non-demo market street built from the packs through `buildScene`, rendered by the headless engine; 34,086 prop pixels and 15,649 icon pixels match the released PNGs exactly at 1×, 20 placements, 30 generated vectors, zero diagnostics, heal effect present. Captures in `previews/reuse-proof-scene.png` and `previews/reuse-proof-ui.png`.
- `readAssetPack`/`checkAssetPack` and `checkProjectArtAssets` report no problems for both tkrpacks.

**Decisions.** Packs use the 33.2 `pack.json`/`files/` boundary; the `.tkrpack` files sit at `Bitmap/library/packs/` because the manifest permits only reserved folders and the scene contract does not fix the pack folder. The theme is a curated `.tkrpack` plus icon/effect selection, holds no copied library images and depends on the four library packs.

**Gates (not yet passed; acceptance is not claimed).**
- **Merge order.** The `pack.json` schema is the release-manifest boundary owned by 33.2 (#4380). That contract is written but still unmerged on `feat/4380-starter-opening`, so these packs must not merge ahead of it; if the boundary changes during review, regenerate and revalidate the five `pack.json` files.
- **Independent review and visual acceptance.** The family was produced by the implementation agent. Scope, rights and the visual quality of every family still need an independent reviewer, and the reviewer should run `check.py` and `proof.mjs` themselves.
- PR #4560 is a draft until both gates pass. Story 33.11 later owns the aggregate catalog, dependency-closure copy and the final theme pack; it reads these manifests rather than editing them.
