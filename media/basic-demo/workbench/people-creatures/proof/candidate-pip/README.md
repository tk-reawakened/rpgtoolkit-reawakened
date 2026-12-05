# Candidate: Pip front design, v2 (proposal for review)

One front-facing design exploration for **Pip**, the companion, generated from the supplied Hero and Mum sheets for
style and proportion. A **proposal**, not an accepted or shipped design; nothing is wired into the family or a project.

## What is established and what is not

- **Established:** Pip is an upbeat rival-school alumnus who finds the theft embarrassing, knows Darren, joins before the
  boss with a healing/support role, and uses they/them dialogue.
- **Not established:** Pip's appearance, ancestry and class. The design asserts none of them: no horns, tail or
  emphasised pointed ears, no class robe or weapon. Role cues only: a warm orange rival-school jacket with a plain
  shield patch (no invented school name), cream sleeves, dark trousers, brown boots, and **one large potion bottle** with
  a strong outline and green liquid at the hip as the support/healing cue.

## Final call record (v2)

- Command: `codex exec --skip-git-repo-check -C /tmp/tkr-pip2 -i media/basic-demo/Bitmap/characters/hero/atlas.png -i media/basic-demo/Bitmap/characters/mum/atlas.png - < media/basic-demo/workbench/people-creatures/proof/candidate-pip/prompt-v2.txt`
- Prompt `prompt-v2.txt`; inputs Hero and Mum atlases; output `source-v2.png` 1210×1300 RGB.
- Session `01a246ce-a06d-7332-9add-134cde414816`.
- Agent model `gpt-6.1-terra` (Codex CLI agent — not evidence of the image backend version); image backend reported as
  **gpt-image**, exact version not exposed by the CLI.
- Terms: OpenAI Terms of Use, effective 2026-01-01, "Ownership of content" (user owns Output; output may not be unique).
  No ownership or clearance beyond that evidence is claimed.

## Final derivation

`derive-frames.py --body-height 55 --cell 32x64` on `source-v2.png`: flood-keyed background, premultiplied Lanczos to a
**55 px body** matching Hero and Mum, binary alpha, baseline row 62. Bbox `(4,8)-(27,63)`, margins 4 px left / 4 px
right, no stray pure-white pixels. Head is about one third of body height; legs are short, as in the cast.

`plate-v2.png` shows Hero, Mum and Pip at **1× and 8×**.

## Superseded v1 (evidence only)

`prompt.txt`, `source.png`, session `01a246be…`, derived at 53 px: the head read smaller, the legs longer and the
satchel/potion cluster collapsed into spots at 1× (#4660, #4661). Kept for comparison; not the candidate.

## Next (only after independent review)

Generate the four-direction standing/walk set and the healing/support poses from this front anchor, one reviewed slice at
a time; keep Hero and Mum untouched. No batch, no acceptance, no family or manifest wiring until then.
