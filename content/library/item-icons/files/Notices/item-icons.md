# Reference-conditioned Item and Action Icons (item-icons 1.0.0)

25 distinct 32x32 item, equipment, action and menu icons, conditioned on the supplied street-prop designs. The Treasure Chest icon's generation terms are unverified (NOASSERTION): its clearance is unresolved and this pack does not claim it is cleared for release.

## Licence

- **CC0-1.0** — Reference-conditioned artwork for the BASIC DEMO project, made with OpenAI's image tool and published as part of this project. Dedicated to the public domain under CC0 1.0 Universal only to the extent the project holds rights in it. Upstream model output and terms are recorded where known; no independent third-party clearance, copyright search or trademark review is claimed, and missing evidence is not presented as verified clearance.
- **NOASSERTION** (unresolved-terms) — The generation terms for this artwork are not recorded: the session of the call that produced it records no governing terms, and the OpenAI terms URL cited elsewhere is a reference only, not asserted to govern it. No licence grant is asserted and clearance is unresolved; this pack does not claim the artwork is cleared for release. The project's CC0 dedication covers it only to the extent the project holds rights.

## How it was made

- **generated-icons** (ai-assisted; tool: OpenAI image generation through Codex built-in image_gen.imagegen; agent model gpt-6.1-terra; image backend gpt-image (exact version not exposed)) — 24 icons in one sheet. Session 01a246c2-4d6f-7652-b2b1-5a167d05d449 (2026-12-05) was launched with the prompt file media/basic-demo/workbench/props-icons-effects/candidates/icons-1/icons.prompt.txt; the image call it made is recorded in media/basic-demo/workbench/props-icons-effects/candidates/icons-1/provenance.json; raw output media/basic-demo/workbench/props-icons-effects/candidates/icons-1/icons.raw.png sha256 c7adff2951a6555bf3a2250eaccb6d0c1fb5974ee79cf6534c781b9e7500eddc (byte-identical to the session's inline output image). grid split, background matte, BOX downscale to 32x32, centring, 32-colour quantisation. The supplied designs were style references only; no supplied pixel is copied or redrawn.
  - Tool terms: OpenAI Terms of Use, https://openai.com/policies/terms-of-use/ (citation only)
  - Inputs: media/basic-demo/reference/street-props-a.png (sha256 698cbc073b2ca8f13c4c38aa6826cd9663ffa222f1fd4cb0e57782158980c846), media/basic-demo/reference/street-props-b.png (sha256 c4a02ed070c9ce2bfb113c9132107f254d0de37c40521ea194afa8b298fde6ae), media/basic-demo/Bitmap/epic-33-street-props-atlas.png (sha256 777cb6945aaeeee1c3636278bbab3a29921abf8b242540a899406150035379ef)
- **generated-chest** (ai-assisted; tool: OpenAI image generation through Codex built-in image_gen.imagegen; agent model gpt-6.1-terra; image backend gpt-image (exact version not exposed)) — The treasure chest icon in a separate call. Session 01a246cb-ccfe-7732-b262-cae261930c4a (2026-12-05) was launched with the prompt file media/basic-demo/workbench/props-icons-effects/candidates/icons-1/chest/chest.prompt.txt; the image call it made is recorded in media/basic-demo/workbench/props-icons-effects/candidates/icons-1/provenance.json; retained resized source image media/basic-demo/workbench/props-icons-effects/candidates/icons-1/chest/chest.raw.png sha256 75cda773abae31abb8ee8b7d5f2c95a31d129653b151f6502490a6e7b7bd20df (not byte-identical to the session's output image; its lineage and hash link to the session output are unverified). background matte, BOX downscale to 32x32, centring, 32-colour quantisation. The supplied designs were style references only; no supplied pixel is copied or redrawn.
  - Tool terms: NOASSERTION (unverified): the session for this call records no governing terms. https://openai.com/policies/terms-of-use/ is a reference only and is not asserted to govern this output.
  - Inputs: media/basic-demo/reference/street-props-a.png (sha256 698cbc073b2ca8f13c4c38aa6826cd9663ffa222f1fd4cb0e57782158980c846), media/basic-demo/Bitmap/epic-33-street-props-atlas.png (sha256 777cb6945aaeeee1c3636278bbab3a29921abf8b242540a899406150035379ef)
- **icon-split** (manual; tool: Pillow (see candidates/icons-1/adopt_icons.py)) — 6x4 grid split, background matte, BOX downscale to 32x32, centring, 32-colour quantisation.
  - Tool terms: MIT-CMU (Pillow)
  - Inputs: the raw generated sheets
- **reviewed-icon** (manual; tool: none) — The Guard icon (action-guard.png) is published from its reviewed bytes: the recorded icon recipe does not reproduce them, so no derivation from the raw sheet is claimed and its origin is not established. The other 23 grid icons are the 6x4 grid split, and the treasure chest comes from its own recorded call.
  - Inputs: the published icon bytes recorded in candidates/derived-outputs.json
- **notice** (manual; tool: none) — Written by hand from this pack's recorded provenance.
  - Inputs: none

## Scale

32x32 icons for display at 32 pixels in a 640x480 view; they also read at whole-number 2x. Keep the dark outline when scaling.
