# Selected-cast battle pose candidates (#4575)

**Not shipped, not wired, not reviewed for release.** The archive's previously reviewed battle cels were restored after
review found that the attempted procedural rebuild used the provisional archive figures instead of the selected cast.
This folder preserves the replacement attempt that starts from the selected designs, so it can be reviewed and derived
carefully rather than silently replacing Demo identities.

Each `source.png` is a five-pose sheet generated from the selected character art; `prompt.txt` is the exact prompt. The
sheets use the selected identities, not the rejected `reference/*/battle-source.png` sheets:

| Role | Active sequence source | Source SHA-256 | Session |
| --- | --- | --- | --- |
| Pip | `pip/sequence-source.png` | `c678bb2e442f…` | `01a248b0-8431-78d3-8e8d-7e1eb13e06bf` |
| Destiny | `destiny/sequence-source.png` + corrected `destiny/special-source.png` | `d8af30c53dd5…` | `01a248b1-e1d1-7123-8834-a8ef436c407d` |
| Shopkeeper | `shopkeeper/sequence-source.png` | `3cde70f0f3be…` | `01a248b2-d48c-7911-b741-687aa63f7716` |
| Mum | `mum/sequence-source.png` | `d8633190823d…` | `01a248b3-c13e-7a21-b4e6-5e60713f5cc0` |
| Hero | `hero/sequence-source.png` + attack4 phases | `91ae2c342475…` | `01a248b4-c69d-7cf1-a543-b20cded2fdf4` |
| Courier | `courier/sequence-source.png` | `73c48dd9b8c4…` | `01a248c1-3079-7123-98aa-b5c3f8577130` |

The image generation used the Codex CLI's built-in image tool, reported model `gpt-6.1-terra`, backend `gpt-image`
(exact version not exposed). Under the OpenAI Terms of Use (effective 2026-01-01), the user owns the output; no
clearance or CC0 dedication is claimed. The active archive action/world/rest rows are recorded in the manifest with these
sources; the manifest remains provisional.

For the other selected cast roles:

- **Hero:** use `proof/candidate-hero-attack4/phase-*.png` for the foil fight sequence. The earlier
  `reference/hero/battle-source.png` has a genuinely drawn guard/special/fall but an unarmed fight, so its fight column
  must not replace the foil.
- **Courier:** the selected mustard/parcel action sequence is in `courier/sequence-source.png` (plus prompt); the
  published library rest cells remain the rest authority.

## Derived candidate cells

The five source figures per role are cropped on their own column runs, magenta-keyed, placed on row 62 and fitted inside
the 64×64 cell. `selected-battle-1x.png` is the 1× contact sheet; each `<role>-battle-64-N.png` has a 4× preview and
`derived-bounds.json` records the opaque bounds (all left ≥ 2, right ≤ 62, top ≥ 8, bottom = 63 exclusive).

The selected-input sequence sources in this folder were used to author the archive action rows for Pip, Destiny,
Shopkeeper, Mum, Hero and Courier. Active source and prompt hashes, sessions and per-frame output bounds/hashes are in
`sequence-provenance.json`; Destiny's special has an additional corrected `destiny/special-source.png` with exactly one phone and a readable message effect. Selected world walk/standing cels and battle rest
rows for Pip, Destiny, Shopkeeper and Courier now match those identities; the supplied Hero/Mum art, yoga art, reviewed
Darren/Villager art and published library bytes remain untouched. The source and sequence review is still the authority; `battle-action-real.json`
records the actual Fight/Special/Death dispatches and ordered frame matches. Its `specials` block dispatches the
shipped Pip, Destiny, Shopkeeper and Courier starter moves (`.tem` and `.spc`) through the real Special list, with the
stored SMP cost and damage checked; `battle-special-cast.png` is the four-row capture.

The enabled sequence sources remain provenance records; independent visual acceptance of the finished action/world
cells is still pending. No supplied Hero/Mum, yoga, Darren/Villager or published-library original was replaced. The selected sheets must be
reviewed for identity, margins, baseline, effects and the grounded fall before that happens.
