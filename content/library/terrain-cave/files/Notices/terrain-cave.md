# Cave terrain and dressing

Pack `terrain-cave` (release 1.0.0) of the BASIC DEMO starter library.

## Licence

Dedicated to the public domain under CC0 1.0 Universal by the TK Reawakened project, to the extent the project holds rights in it. Images made with an AI image service are included on the service's output terms (see each source); whether copyright subsists in machine-generated output depends on the jurisdiction.

## Sources

### terrain-script

- Method: procedural
- Tool: Python 3 with Pillow 13.0.0, NumPy 2.5.5 and SciPy 1.18.1; terrain_art.py and build-terrain.py in media/basic-demo/workbench/scenery (written with AI assistance; the scripts contain all of the artwork)
- Terms: Pillow is distributed under the MIT-CMU licence (https://github.com/python-pillow/Pillow/blob/main/LICENSE), NumPy under the BSD-3-Clause licence and SciPy under the BSD-3-Clause licence; none places terms on images or data its users write.
- Modifications: Every material texture, 46-tile transition set and wall tile is drawn procedurally from seeded tileable noise and palettes chosen for this project; no third-party artwork was read or traced.

### ai-sheets

- Method: ai-assisted
- Tool: OpenAI image generation through Codex CLI 0.166.0 (headless `codex exec`, image-generation tool); sheets then cut, scaled and packed with Python 3 Pillow 13.0.0, NumPy 2.5.5 and SciPy 1.18.1 (media/basic-demo/workbench/scenery/build-sprites.py)
- Terms: OpenAI Terms of Use (https://openai.com/policies/terms-of-use/), which assign the user the rights in the output the service holds, as between the user and OpenAI.
- Modifications: Each object was separated from the flat sheet background and scaled with Lanczos to its game size. Its color was reduced on premultiplied-alpha samples from nontransparent pixels to a 24-color palette on roughly three-pixel blocks; binary alpha was retained and the sprites packed into an atlas, with no hand retouching. Collision, walk-behind and entrance outlines were authored here.

### documents

- Method: procedural
- Tool: media/basic-demo/workbench/scenery/build-library.py (Python 3, PyYAML)
- Terms: Repository tooling; no third-party terms apply to the documents it writes.
- Modifications: Generated pack, tile and tileset documents and notices.

## Supplied artwork and its record

Ground textures in this pack are taken from the supplied Epic 33 terrain samples (the archive's own 32-pixel tiles, unchanged apart from a two-pixel wrap blend). The original Codex session of 2026-12-03 (01a23e8c-1b72-7253-9891-d80229060632) records street-and-masonry.png and landscape-and-water.png arriving as clipboard-pasted images, and media/basic-demo/README.md records the buildings as supplied after the Gemini design exploration. No generation prompt or service grant for those sheets is in the repository, so no separate licence is asserted: the project's CC0 dedication applies only to the extent the project holds rights. The owner directed that this art is used, not replaced; see provenance.json for the evidence. Materials with no supplied design (sand, wood floor, tile floor, cave floor, cave wall) were generated with OpenAI image generation, with the supplied art passed as reference images; those calls are recorded in media/basic-demo/workbench/scenery/materials.json and prompts/.
