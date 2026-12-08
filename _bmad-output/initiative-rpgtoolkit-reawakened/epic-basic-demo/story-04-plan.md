---
type: feature
title: "Finish reusable people creatures and character poses"
ticket: 4
status: in-review
risk: medium
---

# Finish reusable people creatures and character poses

## Goal

Preserve Hero/Mum movement and complete the eight human roles, six creature designs and needed battle poses in the contract’s compatible character family.

## Acceptance

Every released actor has the advertised directional clips and baselines, actual fighters have readable battle poses, and a different generic party and encounter can be assembled without Demo scripts.

The [production contract](../../../docs/design/basic-demo/starter-contract.md) is binding for this story's part of E1–E6. Do not reduce the manifest, substitute a fake screen, infer licence clearance, or bypass an unfinished provider to claim completion.

## Ownership and handoff

Own actor/creature source art and its per-family manifest; do not rewrite existing Hero/Mum art unnecessarily or edit the aggregate catalog.

## Prerequisites

The entry's exact `after` list is authoritative. Rebaseline providers before starting; an in-review prerequisite is not permission to merge its consumer ahead of the actual provider. The [inception proposal](discovery/inception-proposal.md) records provider evidence and conditional host checks.

## Verification approach

Use focused tests of the changed behaviour and callers, authored data from the contract, and paced real-host proofs for changed UI. Every new test stays under the one-second rule or records the required exception. For high-risk file/state changes, independent review and failure-path host proof are the additional gate. No test or host proof has run for this unimplemented story.

## Design authority

Jensen authorized autonomous recommendations, design decisions, publication and reviewed merges during inception. No creative approval checkpoint is pending; unavailable credentials, reuse rights or genuinely unsupported provider contracts remain explicit blockers, not permission for a fallback.

## Build record (2026-12-05)

- **Worktree:** `/tmp/tkr-4382-characters`; branch `feat/4382-starter-characters`; started at `origin/main` `14fd5f8cc3db05eed45b47d9e3c634e08cd6b535`.
- **Delivered:** six new human roles (Destiny, Pip, Darren, three townspeople) and six creatures (slime, bat, beetle, wolf, wisp, small golem). Every person and creature has south/west/east/north walking clips (four frames) and idle clips on the supplied 32×64 cell and row-62 baseline. Every fighter has a five-stance 64×64 battle set (rest, fight, defend, special, die); Darren also has a mirrored opponent set. Hero and Mum art is untouched; their battle poses are derived from the supplied west standing frame. Starter `.tem`/`.ene` files, a per-family manifest with per-file hashes and provenance, a shipping notice, a rebuild pipeline, and proof pictures are in `media/basic-demo/workbench/people-creatures/`.
- **Proof:** `packages/core/test/starter-people-creatures.test.ts` — 8 tests, 8 pass. It checks the manifest against the committed bytes, every clip and frame against its advertised cell/baseline/alpha, exact east/west mirroring, pose distinctness and an unclipped fall, the `.tem`/`.ene` stance orders, and assembles a generic party (Shopkeeper, Villager, Courier) against a generic encounter (wolf, wisp, bat) through `fightenemy` and `fighteranimationfile` with no Demo content. A final test boots the real stock battle screen at 640×480 and matches the family's pixels in all seven slots and its fight stance while acting (logs the >1 s fast-test exception: the real VM and rasteriser are the proof).
- **Visual proof:** `media/basic-demo/workbench/people-creatures/proof/` — real battle screen, fight-stance strip, every stance at 2×, world art at shipped scale and 3×.
- **Focused checks run:** the family test; `battle-ui-screen` and `battle-ui-data` (the shared rig gained an additive `extraFiles` option); `pnpm --filter @tk-reawakened/core run typecheck:tests`; `eslint` on the changed tests; `node tools/provenance/scan.mjs` (0 violations); `catalogue:check`.
- **Blockers, recorded not hidden:** the supplied Hero and Mum sheets have no recorded generation detail, so the family is `releaseStatus: provisional` and names `supplied-hero-mum` and `derived-hero-mum-battle` as blockers; the automatic test fails if an incomplete source is marked complete. The new art is flat-shaded procedural work and is not claimed to match the supplied art's finish.
- **Defect found:** stock battle party-panel names longer than about seven characters are clipped by the HP bar — filed as #4557.
- **Reproducible:** rerunning `build.py`, both writers, `build_manifest.py`, `proof-images.mjs` and `review.py` leaves `git status` empty, so the committed bytes are exactly what the recipe produces.
- **Pull request:** [#4558](https://github.com/tk-reawakened/rpgtoolkit-reawakened/pull/4558), draft, for independent review and merge.
