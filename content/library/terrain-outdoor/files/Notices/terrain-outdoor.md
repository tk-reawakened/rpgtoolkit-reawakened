# Outdoor terrain

Pack `terrain-outdoor` (release 1.0.0) of the BASIC DEMO starter library.

## Licence

Dedicated to the public domain under CC0 1.0 Universal by the TK Reawakened project, to the extent the project holds rights in it. Images made with an AI image service are included on the service's output terms (see each source); whether copyright subsists in machine-generated output depends on the jurisdiction.

## Sources

### terrain-script

- Method: procedural
- Tool: Python 3 with Pillow 13.0.0, NumPy 2.5.5 and SciPy 1.18.1; terrain_art.py and build-terrain.py in media/basic-demo/workbench/scenery (written with AI assistance; the scripts contain all of the artwork)
- Terms: Pillow is distributed under the MIT-CMU licence (https://github.com/python-pillow/Pillow/blob/main/LICENSE), NumPy under the BSD-3-Clause licence and SciPy under the BSD-3-Clause licence; none places terms on images or data its users write.
- Modifications: Every material texture, 46-tile transition set and wall tile is drawn procedurally from seeded tileable noise and palettes chosen for this project; no third-party artwork was read or traced.

### documents

- Method: procedural
- Tool: media/basic-demo/workbench/scenery/build-library.py (Python 3, PyYAML)
- Terms: Repository tooling; no third-party terms apply to the documents it writes.
- Modifications: Generated pack, tile and tileset documents and notices.

## Rights not fully recorded

Ground textures in this pack are taken from the supplied Epic 33 terrain samples (the archive's own 32-pixel tiles, unchanged apart from a two-pixel wrap blend). The generation tool, prompts and service terms for those supplied sheets were not recorded. Their rights are therefore NOASSERTION here: the project's CC0 dedication applies only to the extent the project holds rights, and this pack must not be described as rights-cleared until the owner confirms them. Materials with no supplied design (sand, wood floor, tile floor, cave floor, cave wall) were generated with OpenAI image generation, with the supplied art passed as reference images; those calls are recorded in media/basic-demo/workbench/scenery/materials.json and prompts/.
