# Buildings and building parts

Pack `buildings` (release 1.0.0) of the BASIC DEMO starter library.

## Licence

Dedicated to the public domain under CC0 1.0 Universal by the TK Reawakened project, to the extent the project holds rights in it. Images made with an AI image service are included on the service's output terms (see each source); whether copyright subsists in machine-generated output depends on the jurisdiction.

### ai-sheets

- Method: ai-assisted
- Tool: OpenAI image generation through Codex CLI 0.166.0 (headless `codex exec`, image-generation tool); sheets then cut, scaled and packed with Python 3 Pillow 13.0.0, NumPy 2.5.5 and SciPy 1.18.1 (media/basic-demo/workbench/scenery/build-sprites.py)
- Terms: OpenAI Terms of Use (https://openai.com/policies/terms-of-use/), which assign the user the rights in the output the service holds, as between the user and OpenAI.
- Inputs: media/basic-demo/reference/finished-buildings.png (supplied by Jensen after the Gemini exploration; style reference only, Google terms above), media/basic-demo/reference/scenery/*.png (the generated sheets, archived; prompts in media/basic-demo/workbench/scenery/prompts/ and session records in provenance.json)
- Modifications: Each object was separated from the flat sheet background and scaled with alpha-aware Lanczos to its authored game size. Binary alpha is retained; visible color is quantized at game resolution to a 64-color palette without a secondary pixelation pass. Sprites are packed into an atlas with no hand retouching. Collision, walk-behind and entrance outlines were authored here.

### archive-architecture

- Method: imported
- Tool: Google Gemini image generation (design exploration supplied by Jensen), cropped and scaled by the Epic 33 architecture atlas builder (PR #4126; media/basic-demo/workbench/street-atlas-source/build-atlases.py family)
- Terms: Google Terms of Service (https://policies.google.com/terms?hl=en-US).
- Inputs: media/basic-demo/reference/finished-buildings.png, media/basic-demo/reference/architecture-pieces.png, media/basic-demo/Bitmap/epic-33-architecture-atlas.png (byte copy)
- Modifications: Byte copy of the archived atlas. The original generation prompts were not archived; only the tool, service terms and supplier are recorded. Collision, walk-behind and entrance outlines were authored for this release.

### documents

- Method: procedural
- Tool: media/basic-demo/workbench/scenery/build-library.py (Python 3, PyYAML)
- Terms: Repository tooling; no third-party terms apply to the documents it writes.
- Inputs: media/basic-demo/workbench/scenery/spec.py, media/basic-demo/workbench/scenery/sprites.json, media/basic-demo/workbench/scenery/terrain.json
- Modifications: Generated pack, tile and tileset documents and notices.
