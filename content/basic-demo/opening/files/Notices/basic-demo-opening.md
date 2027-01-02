# BASIC DEMO adventure: licences and sources

This notice travels with the files of the `basic-demo-opening` pack. It is copied into your project so your game keeps it when you package it.

## Licences

- **CC0-1.0** (cc0-art): Artwork made for BASIC DEMO and dedicated to the public domain under CC0 1.0 to the extent the project holds rights in it (media/basic-demo/README.md).
- **MIT** (mit-content): Game data and programs written for this project, under the repository's MIT licence.
- **CC0-1.0** (project-dedication): Music and sound effects written for BASIC DEMO with Anthropic's Claude in coding sessions directed by Jensen Chappell, dedicated to the public domain under CC0 1.0 Universal only to the extent the project holds rights in them. Both Anthropic's Consumer Terms section 4 and Commercial Terms section B assign Anthropic's interest, if any, in outputs to the user or customer; which account's terms governed the sessions was not recorded, so the dedication is bounded to the extent held and is not a warranty that no other rights exist.

## Sources

- **library-scenery-composed** (procedural, licence cc0-art): Composed at 32-pixel scale with authored solid and walk-behind geometry, sliced into deduplicated 24-bit tilesets and two battle backdrops.
  - Tool: tools/content/basic-demo-opening/scenes.mjs composing verified CC0 packs (interiors, buildings, terrain-outdoor, nature-plants, world-props-additions)
  - Terms: All composed tiles and stamps are read and hash-verified from the CC0-1.0 library packs in content/library/.
  - Inputs: content/library/interiors/files/Bitmap/library/scenery/terrain-interior.png, content/library/interiors/files/Bitmap/library/scenery/furniture.png, content/library/buildings/files/Bitmap/library/scenery/buildings.png, content/library/buildings/files/Bitmap/library/scenery/architecture-archive.png, content/library/terrain-outdoor/files/Bitmap/library/scenery/terrain-outdoor.png, content/library/nature-plants/files/Bitmap/library/scenery/nature.png, content/library/world-props-additions/files/Bitmap/library/props/world-props-additions.png
- **hero-mum-archive** (imported, licence cc0-art): None. Only the clips and frames for Rowan and Mum world movement are included at their opening-contract paths.
  - Terms: Jensen confirmed the supplied Hero and Mum artwork is CC0 (media/basic-demo/README.md). The generating provider, account and applicable terms for the corrected sheets were not recorded. The separately documented Mum study used OpenAI image generation; that does not establish which tools produced the corrected sheets.
  - Inputs: media/basic-demo/Misc/characters/hero, media/basic-demo/Misc/characters/mum, media/basic-demo/Bitmap/characters
- **mum-mat-pose** (ai-assisted, licence cc0-art): Additional tree pose for the mat only. Reduced source-v2.png to a 53 px figure with premultiplied Lanczos and binary alpha. No changes to supplied artwork.
  - Tool: OpenAI image generation (gpt-image), derive-frames.py and candidate-mum-yoga.mjs
  - Terms: OpenAI Terms of Use (2026-01-01), Ownership of content: the user owns the output, which may not be unique. https://openai.com/policies/terms-of-use/
  - Inputs: media/basic-demo/Bitmap/characters/mum/atlas.png, media/basic-demo/Bitmap/characters/hero/atlas.png at 0e8e8f3ec96a9e4334fda203262c1dd7f53e5f35, media/basic-demo/workbench/people-creatures/proof/candidate-mum-yoga/provenance.json
- **cast-creature-art** (imported, licence cc0-art): Placed under demo/ namespaces with frame references updated so library packs never collide with the Demo.
  - Tool: Copied from media/basic-demo (CC0-1.0 project artwork; see media/basic-demo/workbench/people-creatures/README.md for per-asset generation records).
  - Terms: Dedicated CC0-1.0 to the extent the project holds rights in it, per owner direction (2026-12-06 / 2026-12-07).
  - Inputs: media/basic-demo/Misc/characters, media/basic-demo/Misc/creatures, media/basic-demo/Misc/battle, media/basic-demo/Bitmap
- **library-icons-effects** (imported, licence cc0-art): Placed under demo/ namespaces with pickup animations and a procedural display-case plaque marker.
  - Tool: Copied from verified CC0-1.0 packs content/library/item-icons and content/library/combat-effects.
  - Terms: CC0-1.0 per the source library packs' manifests.
  - Inputs: content/library/item-icons, content/library/combat-effects
- **authored-data** (procedural, licence mit-content): Layout, stats, collision, encounters, items, specials, and battle backgrounds written from the opening and adventure contracts.
  - Tool: tools/content/basic-demo-opening/author.mjs with the repository's board, character, item, enemy, special-move, and battle-background writers
- **authored-programs** (manual, licence mit-content): Supplied lines from starter-game-concept.md are preserved alongside authored adventure, battle, shop, and defeat scripts.
- **home-music** (procedural, licence project-dedication): Byte-for-byte copies of verified cues and sound effects from starter-audio under demo-prefixed filenames (plus home.mid).
  - Tool: tools/content/starter-audio/lib/cues.mjs and score.mjs (hand-entered note/beat strings and chord lists), run by Node.js
  - Terms: Anthropic Consumer Terms section 4, https://www.anthropic.com/legal/consumer-terms, and Commercial Terms section B, https://www.anthropic.com/legal/commercial-terms (both assign Anthropic's interest, if any, in Outputs to the user or customer; the governing account was not recorded). No generative audio model produced any note. The TK-16 SoundFont plays the MIDI and is not embedded.
  - Inputs: content/library/starter-audio/pack.json (verified CC0-1.0 music and SFX)

## Full MIT licence text (LICENSE, verbatim)

MIT License

Copyright (c) 2026 Jensen Chappell

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.

