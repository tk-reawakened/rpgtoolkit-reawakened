# Mum yoga candidate: evidence note (not a BMad leaf)

This note records the candidate supplied for #4602. It is **not** a ticket and carries no `tracker_id`; the canonical
BMad mapping for #4602 is StarterOpening's leaf
`_bmad-output/initiative-rpgtoolkit-reawakened/epic-basic-demo/bug-mum-yoga-pose-art-is-missing.md` (type bug,
tracker_id "#4602") on branch `feat/4380-starter-opening`. Keeping one carrier avoids a duplicate tracker identity when
the branches integrate.

# Opening says Mum is doing yoga but no yoga-pose art exists

## Symptom and evidence

The opening has Mum doing yoga, but no yoga-pose art exists; `Item/mum.itm` reuses the archived idle animations. Found by
OpeningGameReview (agent://OpeningGameReview) on the BASIC DEMO opening. Mum's supplied art must not be replaced.

Candidate fix on PR #4558: `media/basic-demo/workbench/people-creatures/proof/candidate-mum-yoga/` supplies a
reference-guided tree pose derived from her supplied sheet (indices: source `01a246bf`, Lanczos to 32×64 at 53 px body,
manual speck/leg-band cleanup, binary alpha), a staged `Misc/characters/mum/yoga-tree.anm` + frame, provenance with
input/output hashes and terms, and a 1×/8× side-by-side plate.

## Acceptance

A test asserts the item/battle-free pose reference resolves and the supplied Mum clips and frames remain byte-identical.
The opening wires the pose on the mat only and passes independent visual/provenance review. Candidate until then; no
ownership or clearance beyond the recorded evidence is claimed.

## Status and ownership

Tracked by GitHub issue #4602; do not create another issue. Unlisted BMad leaf: no entry in the shared `tickets.toml`.
Keep open until the candidate is independently reviewed, wired by the opening story, and merged. Supplied owner art is
never replaced or edited.
