# Cave terrain and dressing

Pack `terrain-cave` (release 1.0.0) of the BASIC DEMO starter library.

## Licence

Dedicated to the public domain under CC0 1.0 Universal by the TK Reawakened project, to the extent the project holds rights in it. Images made with an AI image service are included on the service's output terms (see each source); whether copyright subsists in machine-generated output depends on the jurisdiction.

## Sources

### terrain-supplied-and-generated

- Method: imported
- Tool: Python 3 with Pillow 13.0.0, NumPy 2.5.5 and SciPy 1.18.1; build-materials.py and build-terrain.py in media/basic-demo/workbench/scenery
- Terms: Supplied source tiles carry the project-supplied record (see project-supplied licence); generated material squares carry the OpenAI image-generation record and terms.
- Modifications: Supplied 32-pixel ground samples are used as source textures with 2-pixel wrap blends. For shoreline and curb transitions, supplied edge frames are oriented for each exposed side and shifted scanline-by-scanline onto that side of the generated signed-distance contour; only unchanged source pixels within a 4.5-pixel contour band are composited. Generated surfaces use OpenAI-generated reference-guided squares: a half-size roll and 0.22 blend make them periodic; wood variants use horizontal offsets of 0, one-third and two-thirds; BOX resampling preserves each square at 32x32 and a restrained 64-color palette is applied before a 2-pixel wrap blend.

### ai-sheets

- Method: ai-assisted
- Tool: OpenAI image generation through Codex CLI 0.166.0 (headless `codex exec`, image-generation tool); sheets then cut, scaled and packed with Python 3 Pillow 13.0.0, NumPy 2.5.5 and SciPy 1.18.1 (media/basic-demo/workbench/scenery/build-sprites.py)
- Terms: OpenAI Terms of Use (https://openai.com/policies/terms-of-use/), which assign the user the rights in the output the service holds, as between the user and OpenAI.
- Modifications: Each object was separated from the flat sheet background and scaled with alpha-aware Lanczos to its authored game size. Binary alpha is retained; visible color is quantized at game resolution to a 64-color palette without a secondary pixelation pass. Sprites are packed into an atlas with no hand retouching. Collision, walk-behind and entrance outlines were authored here.

### documents

- Method: procedural
- Tool: media/basic-demo/workbench/scenery/build-library.py (Python 3, PyYAML)
- Terms: Repository tooling; no third-party terms apply to the documents it writes.
- Modifications: Generated pack, tile and tileset documents and notices.

## Supplied artwork and its record

The terrain packs use supplied Epic 33 terrain samples as ground textures and as source frames for shoreline and curb transitions. The original Codex session of 2026-12-03 (01a23e8c-1b72-7253-9891-d80229060632) records street-and-masonry.png and landscape-and-water.png arriving as clipboard-pasted images, and media/basic-demo/README.md records the buildings as supplied after the Gemini design exploration. No generation prompt or service grant for those sheets is in the repository, so no separate licence is asserted: the project's CC0 dedication applies only to the extent the project holds rights. The owner directed that this art is used, not replaced; see provenance.json for the evidence. Additional material squares were generated with OpenAI image generation using supplied art as reference. Their recorded processing is described above: periodic seam blending, three horizontal wood offsets, 32x32 BOX resampling and a 64-color palette before the final 2-pixel wrap blend.
