# Reference-conditioned Combat and Interaction Effects (combat-effects 1.0.0)

8 animated 48x48 effects as frames and .anm clips, conditioned on the supplied street-prop designs.

## Licence

- **CC0-1.0** — Reference-conditioned artwork for the BASIC DEMO project, made with OpenAI's image tool and published as part of this project. Dedicated to the public domain under CC0 1.0 Universal only to the extent the project holds rights in it. Upstream model output and terms are recorded where known; no independent third-party clearance, copyright search or trademark review is claimed, and missing evidence is not presented as verified clearance.

## How it was made

- **generated-effects** (ai-assisted; tool: OpenAI image generation through Codex built-in image_gen.imagegen; agent model None; image backend gpt-image (exact version not exposed)) — Eight 6-frame strips; each effect records its own session below. Session None (2026-12-05) executed the prompt recorded in media/basic-demo/workbench/props-icons-effects/candidates/.../poison-recovery/effect.prompt.txt; raw output poison-recovery/effect.raw.png sha256 8bbf7e263e741721f82ea62035f9170c07a1f9cb8bd1244097c2329a84a51291. 6-cell split, background matte, BOX downscale, centring, 32-colour quantisation. The supplied designs were style references only; no supplied pixel is copied or redrawn.
  - Tool terms: OpenAI Terms of Use, https://openai.com/policies/terms-of-use/ (retrieved 2026-12-05)
  - Inputs: media/basic-demo/reference/street-props-a.png (sha256 698cbc073b2ca8f13c4c38aa6826cd9663ffa222f1fd4cb0e57782158980c846), media/basic-demo/Bitmap/epic-33-street-props-atlas.png (sha256 777cb6945aaeeee1c3636278bbab3a29921abf8b242540a899406150035379ef)
- **effect-split** (manual; tool: Pillow (see candidates/effects-1/adopt_effects.py)) — 6-cell split, background matte, BOX downscale to 48x48, centring, 32-colour quantisation.
  - Tool terms: MIT-CMU (Pillow)
  - Inputs: the eight raw strips
- **anm-writer** (procedural; tool: TK Reawakened writeAnimation through write-animations.mjs) — Frames sequenced into RPGTLKIT ANIM clips at 0.08 s per frame, transparent key magenta.
  - Tool terms: Repository code licence; the writer places no terms on the clips it writes.
  - Inputs: the effect frame PNGs in this pack
- **notice** (manual; tool: none) — Written by hand from this pack's recorded provenance.
  - Inputs: none

## Scale

48x48 frames played at 0.08 s per frame over or beside a 32x64 actor; alpha edges and a dark rim keep them legible on light and dark scenes.
