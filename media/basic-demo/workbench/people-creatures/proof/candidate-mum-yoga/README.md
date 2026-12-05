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

## Call record (precise)

- Command: `codex exec --skip-git-repo-check -C /tmp/tkr-mum-yoga -i media/basic-demo/Bitmap/characters/mum/atlas.png -i media/basic-demo/Bitmap/characters/hero/atlas.png - < media/basic-demo/workbench/people-creatures/proof/candidate-mum-yoga/prompt.txt`
- Prompt: `prompt.txt`; inputs: Mum atlas and Hero atlas (both project art); output: `source.png`, 887×1774 RGB.
- Session: `01a246bf-69d7-77f0-9335-b288644eea94`
- Agent model `gpt-6.1-terra` (Codex CLI agent — not evidence of the image backend version); image backend reported as
  **gpt-image**, exact version not exposed by the CLI.
- Terms: OpenAI Terms of Use, effective 2026-01-01, "Ownership of content" (user owns Output; output may not be
  unique). No clearance or ownership beyond that evidence is claimed.

Attempts: the first pose (`prompt.txt`, `source.png`, session `01a246bf…`) merged the clasped hands and blended the
raised shoe at 1× (review #4657); a strict 8×8 logical-pixel-grid request (`prompt-chunky.txt`, `source-chunky.png`,
session `01a246c1…`) returned a small, soft figure; the adopted pose is `prompt-v2.txt` / `source-v2.png` / session
`01a246c9…`, which draws two hands with a dark seam and a brown raised boot outlined against the leg.

## Derivation and manual cleanup (allowed for new additions)

`derive-frames.py --body-height 53 --cell 32x64` (flood-keyed background, premultiplied Lanczos, binary alpha, baseline
62), then manual pixel cleanup on the 32×64 result:

- 26 isolated pure-white specks that were not in Mum's palette were replaced with the majority of their non-white
  neighbours (the white drawstring and eye highlights were kept).
- Pale pixels on the raised leg (a band the source added, not in the supplied costume) were recoloured to the local
  legging colour.
- Alpha was binarised; the frame is 32×64 with the figure on row 62.

The generated `source.png` is kept unchanged beside the derived frame; only the derived candidate cell was cleaned.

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
