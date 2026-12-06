---
type: feature
title: "Finish reusable terrain buildings and interiors"
ticket: 3
status: draft
risk: medium
---

# Finish reusable terrain buildings and interiors

## Goal

Qualify the archived scenery and deliver the contract’s nature, terrain, building and interior inventory as independently usable packs with complete seams, anchors and placement metadata.

## Acceptance

The released packs build woodland, cave, modern-shop and non-demo cottage/inn samples with correct seams, collision, walk-behind and door placement and verified provenance.

The [production contract](../../../docs/design/basic-demo/starter-contract.md) is binding for this story's part of E1–E6. Do not reduce the manifest, substitute a fake screen, infer licence clearance, or bypass an unfinished provider to claim completion.

## Ownership and handoff

Own scenery production sources and its per-family manifest; do not edit the aggregate catalog or game programs.

## Prerequisites

The entry's exact `after` list is authoritative. Rebaseline providers before starting; an in-review prerequisite is not permission to merge its consumer ahead of the actual provider. The [inception proposal](discovery/inception-proposal.md) records provider evidence and conditional host checks.

## Verification approach

Use focused tests of the changed behaviour and callers, authored data from the contract, and paced real-host proofs for changed UI. Every new test stays under the one-second rule or records the required exception. For high-risk file/state changes, independent review and failure-path host proof are the additional gate. No test or host proof has run for this unimplemented story.

## Design authority

Jensen authorized autonomous recommendations, design decisions, publication and reviewed merges during inception. No creative approval checkpoint is pending; unavailable credentials, reuse rights or genuinely unsupported provider contracts remain explicit blockers, not permission for a fallback.

## Delivery record (draft)

Branch `feat/4381-starter-scenery`, worktree `/private/tmp/tkr-4381-scenery`, base `14fd5f8`.

- Released content under `content/library/{terrain-outdoor,terrain-cave,nature-plants,buildings,interiors}`:
  196 + 48 + 2 tiles across three tilesets (10 material families, five 47-situation transitions,
  interior floors), 18 plants/rocks, 9 cave pieces, 11 building assemblies, 46 building parts and
  36 furnishings. Every tile, tileset and pack document reads back with the project's readers
  (`readTile`/`readTileset`/`readAssetPack`): 254 documents, 0 problems.
- `seam-check.py`: every representable adjacency of the five transitions is pixel-exact against a
  single continuous painting (48 east + 48 south windows per transition, worst channel error 0).
- `verify-scenery.mjs`: six sample boards compile through the real scene build (woodland route,
  village green, cave room, shop interior, cottage bedroom, inn taproom); 122 checks pass, covering
  placement collision/walk-behind vectors, door trigger areas taken from the packs' recorded
  entrance rectangles, program files that `Send` to a built board, and reachable starts.
- Art direction: supplied archive art is used as supplied; additions carry their prompts, service
  and reference inputs. `proof/style-comparison.png` shows the remaining pixel-density/palette gap.
- Blocker: the supplied terrain sheets' generation details are unrecorded, so their rights are
  recorded as NOASSERTION and no pack claims clearance. Pending owner confirmation or replacement,
  delivery stays a draft; no merge or acceptance is claimed.
