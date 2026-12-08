# Traditional Street Extras (traditional-extras 1.0.1)

Two less futuristic props (a stone well and a wooden cart) for creators who want a traditional look; they are not part of the BASIC DEMO theme.

## Licence

- **CC0-1.0** — Reference-conditioned artwork for the BASIC DEMO project, made with OpenAI's image tool and published as part of this project. Dedicated to the public domain under CC0 1.0 Universal only to the extent the project holds rights in it. Asked on 2026-12-07 how to treat the provisional NOASSERTION packs, the owner answered verbatim: “All the things we create should be CC0.” Upstream model output and terms are recorded where known; they are not waived by this dedication. No independent third-party clearance, copyright search or trademark review is claimed, and this record does not warrant that no other rights exist.

## How it was made

- **generated-world-props** (ai-assisted; tool: OpenAI image generation through Codex built-in image_gen.imagegen; agent model gpt-6.1-terra; image backend gpt-image (exact version not exposed)) — Two traditional props (a stone well and a wooden cart) kept from the twelve-prop 4x3 sheet; their pixels are copied unchanged into this pack's own atlas. Session 01a246d3-34e2-7150-aa54-6d36ae0f322b (2026-12-05) was launched with the prompt file media/basic-demo/workbench/props-icons-effects/candidates/world-props-1/props.prompt.txt; the image call it made is recorded in media/basic-demo/workbench/props-icons-effects/candidates/world-props-1/provenance.json; retained resized source image media/basic-demo/workbench/props-icons-effects/candidates/world-props-1/props.raw.png sha256 81532f0cdc6672f45eb5487a7b38d0f4f866d76dcb3cf769f98a7bc1749edd39 (not byte-identical to the session's output image; its lineage and hash link to the session output are unverified). 4x3 grid split, background matte, BOX downscale to game cells, bottom-centre anchoring, 32-colour quantisation. The supplied designs were style references only; no supplied pixel is copied or redrawn.
  - Tool terms: OpenAI Terms of Use, https://openai.com/policies/terms-of-use/ (citation only)
  - Inputs: media/basic-demo/reference/street-props-a.png (sha256 698cbc073b2ca8f13c4c38aa6826cd9663ffa222f1fd4cb0e57782158980c846), media/basic-demo/reference/street-props-b.png (sha256 c4a02ed070c9ce2bfb113c9132107f254d0de37c40521ea194afa8b298fde6ae), media/basic-demo/Bitmap/epic-33-street-props-atlas.png (sha256 777cb6945aaeeee1c3636278bbab3a29921abf8b242540a899406150035379ef)
- **extras-split** (manual; tool: Pillow (see candidates/world-props-1/adopt_props.py)) — The well and cart cells are cropped without recolouring or resampling into a new atlas; their collision footprints and walk-behind are unchanged.
  - Tool terms: MIT-CMU (Pillow)
  - Inputs: media/basic-demo/workbench/props-icons-effects/candidates/world-props-1/world-props-additions.png (the retained pre-split twelve-prop atlas, sha256 9300fa263f5faf4e3f9f04be8541a1579951680c428e33263f72aa68f7df06d4)
- **notice** (manual; tool: none) — Written by hand from this pack's recorded provenance.
  - Inputs: none

## Scale

32-pixel cells, 32x64 actors, 640x480 view; bottom-centre anchors. Put a tall prop and its under vector together on a tile-free objects layer above the ground-tile layer, with the actor on that layer (E-30). Optional extras, not selected by the BASIC DEMO theme.
