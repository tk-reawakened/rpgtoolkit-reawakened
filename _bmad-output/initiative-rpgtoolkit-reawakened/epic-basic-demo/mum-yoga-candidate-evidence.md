# Mum yoga candidate: evidence note (not a BMad leaf)

[Missing mat pose](bug-mum-yoga-pose-art-is-missing.md) tracks #4602. The original opening reused the supplied idle animations.

The [adopted pose](../../../media/basic-demo/workbench/people-creatures/proof/candidate-mum-yoga/README.md) comes from
`source-v2.png` (session `01a246c9`), not the earlier pose that needed manual cleanup. `derive-frames.py` with
`--body-height 53 --cell 32x64` reproduces both the staged frame and the 4× preview byte for byte. The [comparison
plate](../../../media/basic-demo/workbench/people-creatures/proof/candidate-mum-yoga/plate.png) shows the separate
hands and outlined boot alongside the supplied south frame.

## Acceptance

A test asserts the item/battle-free pose reference resolves and the supplied Mum clips and frames remain byte-identical.
The opening wires the pose on the mat only and passes independent visual/provenance review. Candidate until then; no
ownership or clearance beyond the recorded evidence is claimed.

## Status and ownership

Tracked by GitHub issue #4602; do not create another issue. Unlisted BMad leaf: no entry in the shared `tickets.toml`.
Keep open until the candidate is independently reviewed, wired by the opening story, and merged. Supplied owner art is
never replaced or edited.
