# Buildings and building parts

Pack `buildings` (release 1.0.0) of the BASIC DEMO starter library.

## Licence

Dedicated to the public domain under CC0 1.0 Universal by the TK Reawakened project, to the extent the project holds rights in it. Images made with an AI image service are included on the service's output terms (see each source); whether copyright subsists in machine-generated output depends on the jurisdiction.

## Sources

### ai-sheets

- Method: ai-assisted
- Tool: OpenAI image generation through Codex CLI 0.166.0 (headless `codex exec`, image-generation tool); sheets then cut, scaled and packed with Python 3 Pillow 13.0.0, NumPy 2.5.5 and SciPy 1.18.1 (media/basic-demo/workbench/scenery/build-sprites.py)
- Terms: OpenAI Terms of Use (https://openai.com/policies/terms-of-use/), which assign the user the rights in the output the service holds, as between the user and OpenAI.
- Modifications: Each object was separated from the flat sheet background, scaled with Lanczos to its game size (32-pixel cells), given binary transparency and packed into an atlas; no hand retouching. Collision, walk-behind and entrance outlines were authored here.

### archive-architecture

- Method: imported
- Tool: Google Gemini image generation (design exploration supplied by Jensen), cropped and scaled by the Epic 33 architecture atlas builder (PR #4126; media/basic-demo/workbench/street-atlas-source/build-atlases.py family)
- Terms: Google Terms of Service (https://policies.google.com/terms?hl=en-US).
- Modifications: Byte copy of the archived atlas. The original generation prompts were not archived; only the tool, service terms and supplier are recorded. Collision, walk-behind and entrance outlines were authored for this release.

### documents

- Method: procedural
- Tool: media/basic-demo/workbench/scenery/build-library.py (Python 3, PyYAML)
- Terms: Repository tooling; no third-party terms apply to the documents it writes.
- Modifications: Generated pack, tile and tileset documents and notices.

## Rights not fully recorded

Ground textures in this pack are taken from the supplied Epic 33 terrain samples (the archive's own 32-pixel tiles, unchanged apart from a two-pixel wrap blend). The generation tool, prompts and service terms for those supplied sheets were not recorded. Their rights are therefore NOASSERTION here: the project's CC0 dedication applies only to the extent the project holds rights, and this pack must not be described as rights-cleared until the owner confirms them. Materials with no supplied design (sand, wood floor, tile floor, cave floor, cave wall) were generated with OpenAI image generation, with the supplied art passed as reference images; those calls are recorded in media/basic-demo/workbench/scenery/materials.json and prompts/.
