# Outdoor terrain

Pack `terrain-outdoor` (release 1.0.0) of the BASIC DEMO starter library.

## Licence

Dedicated to the public domain under CC0 1.0 Universal by the TK Reawakened project, to the extent the project holds rights in it. Images made with an AI image service are included on the service's output terms (see each source); whether copyright subsists in machine-generated output depends on the jurisdiction.

Supplied to the project by Jensen for Epic 33. The Codex session of 2026-12-03 (01a23e8c-1b72-7253-9891-d80229060632) records these sheets arriving as clipboard-pasted images, and media/basic-demo/README.md records the buildings as supplied after the Gemini design exploration: the artwork was made outside the recorded sessions and its service terms are not in the repository. Recorded here rather than assumed: no separate licence grant is asserted, and the project's CC0 dedication covers these files only to the extent the project holds rights. Missing terms are not evidence of forbidden reuse; the owner directed that this art is used rather than replaced.

### terrain-outdoor-source

- Method: imported
- Tool: Python 3 with Pillow, NumPy and SciPy; build-materials.py and build-terrain.py in media/basic-demo/workbench/scenery
- Terms: Supplied samples and edge frames remain under the project-supplied NOASSERTION record. Generated terrain squares carry the OpenAI image-generation record and terms.
- Inputs: media/basic-demo/workbench/terrain-samples/terrain-samples.grid.json and atlas.png, media/basic-demo/workbench/house-ground/ground-samples.grid.json and atlas.png, media/basic-demo/workbench/combined/atlas.json and media/basic-demo/Bitmap/epic-33-combined-atlas.png (combined supplied edge samples, including water-near-grass), media/basic-demo/reference/scenery/terrain-materials.png (generated squares)
- Modifications: Supplied ground samples are source textures with 2-pixel wrap blends. Water bank and curb frames from the supplied sample grids are oriented and aligned to generated contours without changing source pixels; bank bends are translated to meet both corner crossings. Straight curb treatments keep a fixed source edge. The combined atlas also supplies unchanged standalone edge tiles, including water-near-grass. Generated outdoor materials use a half-size roll and 0.22 periodic blend, BOX reduction to 32x32 and a 64-color palette. Append-only grass and paving fill variants retain the corresponding tile interiors while adopting source-derived shared-edge profiles; existing tile IDs and slots remain unchanged. Exact-mode terrains (named `*-exact`, `blob-8-exact`, 256 situations each) are appended after the earlier tiles and slots: each tile is painted from its true eight-neighbour window, the pixels two touching cells share are one line derived from the six cells around it, and a neighbour outside the painted material keeps the surrounding material's edge profile. The reduced 47-state terrains and their tiles are unchanged and remain the default. Wood offsets belong to the interior atlas, not this one.

### documents

- Method: procedural
- Tool: media/basic-demo/workbench/scenery/build-library.py (Python 3, PyYAML)
- Terms: Repository tooling; no third-party terms apply to the documents it writes.
- Inputs: media/basic-demo/workbench/scenery/spec.py, media/basic-demo/workbench/scenery/sprites.json, media/basic-demo/workbench/scenery/terrain.json
- Modifications: Generated pack, tile and tileset documents and notices.

## Supplied artwork and its record

This pack uses the supplied Epic 33 terrain samples as ground textures and as source frames for shoreline and curb transitions. The original Codex session of 2026-12-03 (01a23e8c-1b72-7253-9891-d80229060632) records street-and-masonry.png and landscape-and-water.png arriving as clipboard-pasted images. The combined atlas also supplies standalone edge tiles, including water-near-grass. No generation prompt or service grant for those supplied sheets is in the repository, so no separate licence is asserted; the project's CC0 dedication applies only to the extent the project holds rights. The owner directed that this art is used, not replaced; see provenance.json for the evidence.
