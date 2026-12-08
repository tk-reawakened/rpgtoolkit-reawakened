# Supplied Hero and Mum artwork: source record

Status: **source and tool details missing**. Missing evidence is neither clearance nor proof that reuse is forbidden.
The artwork stays in use as the owner's established design (contract ruling, 2026-12-05); this record lists what is
known, what was searched, and what would close the gap. Machine-readable copy: `supplied-hero-mum.json`.

## Known

| Fact | Evidence |
| --- | --- |
| Added to the repository on 2026-12-03 by Jensen Chappell | `97539263a` "Archive Epic 33 character masters and chibi study … Part of #4036"; `f466896f7` "Use corrected Epic 33 chibi sprite sheets … Part of #4036" |
| Provenance stated in the media archive | `media/basic-demo/README.md`: the Hero/Mum 1× drafts, 2× masters and directional sheets were supplied by Jensen; OpenAI image generation produced the **Mum chibi study** from the supplied references; the corrected directional sheets were supplied later |
| Transforms applied in-repo | 1×/2× drafts → chibi study (`workbench/chibi-characters/build-chibi-study.py`); directional sheets → 32×64 cells (`workbench/character-walk/build-frames.py`, whose header records the north-frame 2 px/4 px alignment) |
| File metadata | PNG EXIF holds only an `ExifOffset` (orientation); no software, prompt, author or date tags; no C2PA/XMP/PNG text chunks naming a tool |
| Owner policy | Contract correction (2026-12-05): use the supplied artwork; record and investigate missing source/tool details without presenting missing evidence as clearance or as proof reuse is forbidden; do not replace chosen designs to bypass rights (#4562, #4566) |

## Unknown

- Tool/service and model for each supplied sheet (1× drafts, 2× masters, corrected directional sheets).
- Prompts, seeds and reference inputs, except the references the README names for the Mum study.
- The dates the sheets were generated (only repository dates are known).
- Terms under which the supplier published them, beyond the repository's "CC0 to the extent we hold rights" statement.

## Searches performed

`git log --follow` and commit bodies for every sheet; PNG EXIF/chunk scan; branches `docs/4562-approved-art` and
`docs/4036-demo-artwork`; `media/basic-demo/README.md`; `docs/design/basic-demo/starter-contract.md`; the chibi-study and
character-walk builders. Not available here: private chat/email/cloud sessions or the supplier's original generation
sessions.

## What would close it

Jensen supplies, per sheet: the tool and model (with version), the prompt or brief, the reference inputs, and the
applicable terms for release. Failing that, a replacement design decision by the owner. Until then the family remains
`provisional` and this is recorded, not relabelled.
