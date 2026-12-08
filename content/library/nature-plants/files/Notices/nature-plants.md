# Trees, shrubs, rocks and flowers

Pack `nature-plants` (release 1.0.1) of the BASIC DEMO starter library.

## Licence

Dedicated to the public domain under CC0 1.0 Universal by the TK Reawakened project, to the extent the project holds rights in it. Images made with an AI image service are included on the service's output terms (see each source); whether copyright subsists in machine-generated output depends on the jurisdiction.

Dedicated to the public domain under CC0 1.0 Universal by Jensen Chappell and the TK Reawakened project, to the extent the project holds rights. Supplied to the project by Jensen for Epic 33; the upstream generator and its service terms are not recorded in the repository. On 2026-12-07, asked how to treat the provisional NOASSERTION packs, the owner answered verbatim: “All the things we create should be CC0.” Provider terms remain recorded as background and are not waived; this dedication does not identify an unrecorded generating account and does not warrant that no other rights exist.

### ai-sheets

- Method: ai-assisted
- Tool: OpenAI image generation through Codex CLI 0.166.0 (headless `codex exec`, image-generation tool); sheets then cut, scaled and packed with Python 3 Pillow 13.0.0, NumPy 2.5.5 and SciPy 1.18.1 (media/basic-demo/workbench/scenery/build-sprites.py)
- Terms: OpenAI Terms of Use (https://openai.com/policies/terms-of-use/), which assign the user the rights in the output the service holds, as between the user and OpenAI.
- Inputs: media/basic-demo/reference/finished-buildings.png (supplied by Jensen after the Gemini exploration; style reference only, Google terms above), media/basic-demo/reference/scenery/*.png (the generated sheets, archived; prompts in media/basic-demo/workbench/scenery/prompts/ and session records in provenance.json)
- Modifications: Each object was separated from the flat sheet background and scaled with alpha-aware Lanczos to its authored game size. Binary alpha is retained; visible color is quantized at game resolution to a 64-color palette without a secondary pixelation pass. Sprites are packed into an atlas with no hand retouching. Collision, walk-behind and entrance outlines were authored here.

### documents

- Method: procedural
- Tool: media/basic-demo/workbench/scenery/build-library.py (Python 3, PyYAML)
- Terms: Repository tooling; no third-party terms apply to the documents it writes.
- Inputs: media/basic-demo/workbench/scenery/spec.py, media/basic-demo/workbench/scenery/sprites.json, media/basic-demo/workbench/scenery/terrain.json
- Modifications: Generated pack, tile and tileset documents and notices.

### supplied-archive

- Method: imported
- Tool: Byte copy of media/basic-demo/Bitmap/epic-33-combined-atlas.png (the supplied Epic 33 combined atlas) by media/basic-demo/workbench/scenery/build-library.py
- Terms: Supplied to the project by Jensen for Epic 33. The upstream generator and its terms are not recorded in the repository; on 2026-12-07 the owner directed that all content the project creates is CC0, so the project dedicates its own contribution under CC0 1.0 to the extent it holds rights. Provider terms are not waived.
- Inputs: media/basic-demo/Bitmap/epic-33-combined-atlas.png
- Modifications: Byte copy; no pixels changed.
