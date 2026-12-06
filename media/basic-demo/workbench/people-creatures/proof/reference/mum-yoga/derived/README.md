# Candidate: Mum yoga tree pose (additional art for the opening's mat)

One additional yoga pose for **Mum**, generated from her supplied sheet and staged as a world animation for the mat in
the BASIC DEMO opening (GitHub #4602). It does **not** replace or edit any supplied Mum frame or clip. Candidate until
independent visual and provenance review; not wired into a project yet.

## Why this pose

The opening says Mum is doing yoga, but no yoga art exists and `Item/mum.itm` reuses her idle clips. This adds a
front-facing **tree pose**: standing on one leg, the other foot against the inner leg, hands together at the chest —
readable at 1× and free of weapons or battle cues, so it stays a mat pose.

## Identity and costume

Taken from the supplied sheet and preserved: blue skin, two curved horns, pointed ears, large reddish-brown curly
hair, maroon hooded top with white drawstring, dark leggings, dark boots, blue tail. No ancestry or class is asserted
or changed; the character is the same approved one. Chibi proportions and body height match the supplied mount
(53 px against her 55 px standing cel).

## Call record (precise, final)

- Command: `codex exec --skip-git-repo-check -C /tmp/tkr-mum-yoga3 -i media/basic-demo/Bitmap/characters/mum/atlas.png -i media/basic-demo/Bitmap/characters/hero/atlas.png - < media/basic-demo/workbench/people-creatures/proof/candidate-mum-yoga/prompt-v2.txt`
- Prompt: `prompt-v2.txt`; inputs: Mum atlas and Hero atlas (project art); output: `source-v2.png`.
- Session: `01a246c9-e20e-76b3-a28a-be7a626524c6`.
- Agent model `gpt-6.1-terra` (Codex CLI agent — not evidence of the image backend version); image backend reported as
  **gpt-image**, exact version not exposed by the CLI.
- Terms: OpenAI Terms of Use, effective 2026-01-01, "Ownership of content" (user owns Output; output may not be
  unique). No clearance or ownership beyond that evidence is claimed.

## Final derivation

`derive-frames.py --body-height 53 --cell 32x64` on `source-v2.png`: flood-keyed background, premultiplied Lanczos to a
**53 px body** (Mum stands at 55 px), binary alpha, baseline row 62. The pose itself draws **two hands with a dark seam**
and a **brown raised boot outlined** against the standing leg, so no hand/shoe repainting was needed; the derived cel
passed the speck check with **zero** stray pure-white pixels. `mum-yoga-32x64.json` records the cel's alpha set, bbox,
hash and this derivation; `mum-yoga-32x64-4x.png` is regenerated from the cel.

## Superseded attempts (evidence only, not the candidate)

- **v1** (`prompt.txt`, `source.png`, session `01a246bf…`): clasped hands merged and the raised shoe blended at 1×
  (#4657). Its derived frame needed 26 stray-white-speck removals and a pale leg-band recolour; those pre-cleanup
  artifacts are kept under `pre-cleanup/` and are not used.
- **strict grid** (`prompt-chunky.txt`, `source-chunky.png`, session `01a246c1…`): the service returned a small, soft
  figure; rejected.

## Proof

- `plate.png`: supplied Mum south frame and the pose side by side at **1×** and at 8× (nearest), from the final cel.
- `mum-yoga-32x64-4x.png` and `mum-yoga-32x64.json` are regenerated from the exact staged cel (binary alpha, 4× preview,
  Lanczos record). The earlier pre-cleanup preview/metadata are kept under `pre-cleanup/` and labelled stale (#4656).
- `mum-yoga-32x64.png` (+ `-4x`) is the derived cel; `mum-yoga-32x64.json` records its derivation.
- `project/Misc/characters/mum/yoga-tree.anm` and `project/Bitmap/characters/mum/yoga-tree-01.png` stage the pose at the
  paths a project would use.
- `packages/core/test/starter-mum-yoga.test.ts`: the clip resolves as a world animation, the frame is 32×64 on the
  baseline with 53 px body and binary alpha, the pose is battle-free and unreferenced by starter actors, and every
  supplied Mum file matches `supplied-mum-hashes.json` byte for byte.

## Wiring (not in this slice)

The opening story places the pose on the mat through its item and checks it in the home scene; this candidate supplies
the art, the clip and the guard test only.
