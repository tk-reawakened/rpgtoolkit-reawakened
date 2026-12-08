# Outdoor terrain

Pack `terrain-outdoor` (release 1.0.2) of the BASIC DEMO starter library.

## Licence

Dedicated to the public domain under CC0 1.0 Universal by the TK Reawakened project, to the extent the project holds rights in it. Images made with an AI image service are included on the service's output terms (see each source); whether copyright subsists in machine-generated output depends on the jurisdiction.

Dedicated to the public domain under CC0 1.0 Universal by Jensen Chappell and the TK Reawakened project, to the extent the project holds rights. Supplied to the project by Jensen for Epic 33; the source sheets were made outside the recorded sessions and their upstream generator and service terms are not in the repository. The Codex session of 2026-12-03 (01a23e8c-1b72-7253-9891-d80229060632) records the sheets arriving as clipboard-pasted images, and media/basic-demo/README.md records the buildings as supplied after the Gemini design exploration. On 2026-12-07, asked how to treat the provisional NOASSERTION packs, the owner answered verbatim: “All the things we create should be CC0.” Provider terms remain recorded as background and are not waived; this dedication does not identify an unrecorded generating account and does not warrant that no other rights exist.

### terrain-outdoor-source

- Method: imported
- Tool: Python 3 with Pillow, NumPy and SciPy; build-materials.py and build-terrain.py in media/basic-demo/workbench/scenery
- Terms: Supplied samples and edge frames carry the project's CC0 dedication for its own contribution to the extent it holds rights (owner direction, 2026-12-07); the upstream generator and service terms are not recorded and are not waived. Generated terrain squares carry the OpenAI image-generation record and terms.
- Inputs: media/basic-demo/workbench/terrain-samples/terrain-samples.grid.json and atlas.png, media/basic-demo/workbench/house-ground/ground-samples.grid.json and atlas.png, media/basic-demo/workbench/combined/atlas.json and media/basic-demo/Bitmap/epic-33-combined-atlas.png (combined supplied edge samples, including water-near-grass), media/basic-demo/reference/scenery/terrain-materials.png (generated squares)
- Modifications: Supplied ground samples are source textures with 2-pixel wrap blends. Water bank and curb frames from the supplied sample grids are oriented and aligned to generated contours without changing source pixels; bank bends are translated to meet both corner crossings. Straight curb treatments keep a fixed source edge. The combined atlas also supplies unchanged standalone edge tiles, including water-near-grass. Generated outdoor materials use a half-size roll and 0.22 periodic blend, BOX reduction to 32x32 and a 64-color palette. Append-only grass and paving fill variants retain the corresponding tile interiors while adopting source-derived shared-edge profiles; existing tile IDs and slots remain unchanged. Exact-mode terrains (named `*-exact`, `blob-8-exact`, 256 situations each) are appended after the earlier tiles and slots: each tile is painted from its true eight-neighbour window, the pixels two touching cells share are one line derived from the six cells around it, and a neighbour outside the painted material keeps the surrounding material's edge profile. The reduced 47-state terrains and their tiles are unchanged and remain the default. Wood offsets belong to the interior atlas, not this one.

### documents

- Method: procedural
- Tool: media/basic-demo/workbench/scenery/build-library.py (Python 3, PyYAML)
- Terms: Repository tooling; no third-party terms apply to the documents it writes.
- Inputs: media/basic-demo/workbench/scenery/spec.py, media/basic-demo/workbench/scenery/sprites.json, media/basic-demo/workbench/scenery/terrain.json
- Modifications: Generated pack, tile and tileset documents and notices.

## Supplied artwork and its record

This pack uses the supplied Epic 33 terrain samples as ground textures and as source frames for shoreline and curb transitions. The original Codex session of 2026-12-03 (01a23e8c-1b72-7253-9891-d80229060632) records street-and-masonry.png and landscape-and-water.png arriving as clipboard-pasted images. The combined atlas also supplies standalone edge tiles, including water-near-grass. No generation prompt or service grant for those supplied sheets is in the repository; on 2026-12-07 the owner directed that all content the project creates is CC0, so the project dedicates its own contribution under CC0 1.0 to the extent it holds rights. Provider terms remain recorded as background and are not waived; no independent clearance is claimed. The owner directed that this art is used, not replaced; see provenance.json for the evidence.
