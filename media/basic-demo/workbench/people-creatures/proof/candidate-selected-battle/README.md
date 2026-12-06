# Selected-cast battle pose candidates (#4575)

**Not shipped, not wired, not reviewed for release.** The archive's previously reviewed battle cels were restored after
review found that the attempted procedural rebuild used the provisional archive figures instead of the selected cast.
This folder preserves the replacement attempt that starts from the selected designs, so it can be reviewed and derived
carefully rather than silently replacing Demo identities.

Each `source.png` is a five-pose sheet generated from the selected character art; `prompt.txt` is the exact prompt. The
sheets use the selected identities, not the rejected `reference/*/battle-source.png` sheets:

| Role | Selected input | Generated source SHA-256 | Session |
| --- | --- | --- | --- |
| Pip | `candidate-pip/pip-front-v2-32x64.png`, `candidate-pip/pip-west-32x64.png` | `c86a1189…` | `01a2489b-5294-71a0-8799-a470c7da49f0` |
| Destiny | `candidate-destiny/destiny-front-32x64.png`, `candidate-destiny/destiny-west-32x64.png` | `6035a154…` | `01a2489f-126a-73c3-9f82-0a36d31292d9` |
| Shopkeeper | `candidate-shopkeeper/shopkeeper-front-32x64.png`, `candidate-shopkeeper/shopkeeper-west-32x64.png` | `80c7deee…` | `01a248a0-63c7-7561-af7c-77bc3a3c8785` |
| Mum | supplied Mum atlas, `candidate-mum-yoga/mum-yoga-32x64.png` | `7b39424c…` | `01a248a1-dc6c-72c1-be48-a3fe27ad0b46` |

The image generation used the Codex CLI's built-in image tool, reported model `gpt-6.1-terra`, backend `gpt-image`
(exact version not exposed). Under the OpenAI Terms of Use (effective 2026-01-01), the user owns the output; no
clearance or CC0 dedication is claimed. The archive manifest is unchanged and still describes the previously reviewed
cels, not these candidates.

For the other selected cast roles:

- **Hero:** use `proof/candidate-hero-attack4/phase-*.png` for the foil fight sequence. The earlier
  `reference/hero/battle-source.png` has a genuinely drawn guard/special/fall but an unarmed fight, so its fight column
  must not replace the foil.
- **Courier:** the selected mustard/parcel battle set is already published at
  `content/library/people-creatures/files/Bitmap/battle/townsperson-courier/`; restore/use those bytes instead of the
  archive's provisional cels.

## Derived candidate cells

The five source figures per role are cropped on their own column runs, magenta-keyed, placed on row 62 and fitted inside
the 64×64 cell. `selected-battle-1x.png` is the 1× contact sheet; each `<role>-battle-64-N.png` has a 4× preview and
`derived-bounds.json` records the opaque bounds (all left ≥ 2, right ≤ 62, top ≥ 8, bottom = 63 exclusive).

The selected-input sequence sources in this folder were used to author the archive action rows for Pip, Destiny,
Shopkeeper, Mum and Hero; Courier uses the published selected set. The quiet rest rows, world art, yoga art and every
reviewed/published cel remain untouched. The source and sequence review is still the authority; `battle-action-real.json`
records the actual Fight/Special/Death dispatches and ordered frame matches.

The enabled sequence sources remain provenance records; independent visual acceptance of the finished action cells is
still pending. No rest or world cell was replaced. The selected sheets must be
reviewed for identity, margins, baseline, effects and the grounded fall before that happens.
