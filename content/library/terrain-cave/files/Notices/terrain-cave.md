# Cave terrain and dressing

Pack `terrain-cave` (release 1.0.0) of the BASIC DEMO starter library.

## Licence

Dedicated to the public domain under CC0 1.0 Universal by the TK Reawakened project, to the extent the project holds rights in it. Images made with an AI image service are included on the service's output terms (see each source); whether copyright subsists in machine-generated output depends on the jurisdiction.

### terrain-cave-generated

- Method: ai-assisted
- Tool: Python 3 with Pillow, NumPy and SciPy; build-materials.py and build-terrain.py in media/basic-demo/workbench/scenery
- Terms: Generated material squares carry the OpenAI Terms of Use (https://openai.com/policies/terms-of-use/), which assign the user the rights in the output the service holds, as between the user and OpenAI.
- Inputs: media/basic-demo/reference/scenery/terrain-materials.png and wall-materials.png (generated squares)
- Modifications: Generated cave floor and wall materials use a half-size roll and 0.22 periodic blend, BOX reduction to 32x32 and a 64-color palette. The floor-to-wall transition uses the authored depth/shadow treatment; this atlas uses no supplied bank or curb frames. Exact-mode terrains (named `*-exact`, `blob-8-exact`, 256 situations each) are appended after the earlier tiles and slots: each tile is painted from its true eight-neighbour window, the pixels two touching cells share are one line derived from the six cells around it, and a neighbour outside the painted material keeps the surrounding material's edge profile. The reduced 47-state terrains and their tiles are unchanged and remain the default.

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
