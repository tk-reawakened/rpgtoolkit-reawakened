# Starter Combat and Interaction Effects (combat-effects 1.0.0)

10 animated effects (attack, impact, lightning, heal, support, guard, special, pickup, escape, status) as frames and .anm clips.

## Licence

- **CC0-1.0** — Dedicated to the public domain under CC0 1.0 Universal by the TK Reawakened project, to the extent the project holds rights in it. No third-party artwork, sample or model-generated image was used as input.

## How it was made

- **drawing-script** (procedural; tool: Python 3 with Pillow 13.0.0; drawing scripts in media/basic-demo/workbench/props-icons-effects (written with AI assistance; the scripts contain all of the artwork)) — Each frame is drawn pixel by pixel from shape primitives with an explicit outline colour; there is no partial transparency.
  - Tool terms: Pillow is distributed under the MIT-CMU licence (https://github.com/python-pillow/Pillow/blob/main/LICENSE), which places no terms on images it writes.
  - Inputs: none
- **anm-writer** (procedural; tool: TK Reawakened animation writer (writeAnimation in packages/core, repository code licence) run by media/basic-demo/workbench/props-icons-effects/write-animations.mjs) — Frames sequenced into RPGTLKIT ANIM clips with a magenta colour key as the character clips use.
  - Tool terms: Repository code licence (MIT); the writer places no terms on the clips it writes.
  - Inputs: the frame PNGs in this pack
- **notice** (manual; tool: none) — Written by hand for this pack from the pack's own metadata.
  - Inputs: none

## Scale

Made for 64x64 frames (2x2 cells) played at 0.07 s per frame over a 32x64 actor; fully opaque pixels with a dark outline so they read on light and dark scenes.
