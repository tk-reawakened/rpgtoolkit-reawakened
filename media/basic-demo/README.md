# BASIC DEMO artwork

This is the project archive for the working artwork from [Epic 33](../../_bmad-output/initiative-rpgtoolkit-reawakened/epic-basic-demo/epic-basic-demo.md). Add each atlas here when it is made, together with its original art, editable source or crop recipes, and placement data where available. Keep the PNG and its corresponding metadata in the same change. Keep earlier studies and useful variants in `workbench/` so later art can build on them.

| Artwork | Saved files | Current use |
| --- | --- | --- |
| Combined terrain and scenery | [Atlas](Bitmap/epic-33-combined-atlas.png), [named rectangles](workbench/combined/atlas.json), [source crops](workbench/combined/sampling.json) | 135 terrain and scenery pieces. Terrain seams still need work before autotiling. |
| Architecture | [Atlas](Bitmap/epic-33-architecture-atlas.png), [named rectangles](workbench/architecture/atlas.json), [source crops](workbench/architecture/sampling.json), [TKR pack](packs/epic-33-architecture.tkrpack) | Six building and shelter stamps plus 34 modular pieces. Placement anchors are present. Collision, walk-behind and door links need authoring. |
| Vehicles | [Atlas](Bitmap/epic-33-vehicles-atlas.png), [named rectangles](workbench/vehicles/atlas.json), [source crops and palettes](workbench/vehicles/sampling.json), [TKR pack](packs/epic-33-vehicles.tkrpack) | Five original vehicles and seven color variants. Each has four parked views, including Mum’s original teal hatchback. |
| Street props | [Atlas](Bitmap/epic-33-street-props-atlas.png), [named rectangles](workbench/street-props/atlas.json), [source crops](workbench/street-props/sampling.json), [TKR pack](packs/epic-33-street-props.tkrpack) | Thirty props including solar benches, mailboxes, potion vending machines, recycling bins, posts, signs, and hydrants. |
| Lighting | [Atlas](Bitmap/epic-33-lighting-atlas.png), [named rectangles](workbench/lighting/atlas.json), [source crops](workbench/lighting/sampling.json), [TKR pack](packs/epic-33-lighting.tkrpack) | Twenty-two lamps, lanterns, signs, and fixtures. The transparent glow is baked into the sprites. |
| Mum’s house | [PNG](Bitmap/mums-house.png), [TKR pack](packs/mums-house.tkrpack) | Standalone building study with draft collision and walk-behind geometry. |
| Generic terrain prototype | [Atlas](workbench/generic-terrain/atlas.png), [render source](workbench/generic-terrain/render.mjs) | Procedural 32 px terrain and transition study. |
| House ground samples | [Atlas](workbench/house-ground/atlas.png), [editable grid](workbench/house-ground/ground-samples.grid.json), [crop recipes](workbench/house-ground/sampling/) | Ten material samples from the house scene. |
| Road and landscape samples | [Atlas](workbench/terrain-samples/atlas.png), [editable grid](workbench/terrain-samples/terrain-samples.grid.json), [crop recipes](workbench/terrain-samples/sampling/) | Twenty-four material, curb and bank samples from the supplied sheets. |

`Bitmap/` and `packs/` follow TKR’s project-relative paths. The atlases use a 32×32 pixel grid. Use the named rectangles to retain full multi-cell pieces and their anchors. The archived art is available for authoring and review. Starter selection and distribution are tracked in Epic 33.

## Sources and license

The project’s original artwork here is dedicated under [CC0 1.0](CC0-1.0.txt), to the extent the project holds rights in it. The procedural render script follows the repository’s [code license](../../LICENSE).

- [Mum’s house scene](reference/mums-house.png) was developed in the Epic 33 art chat with OpenAI image generation and supplied by Jensen for the terrain study. [The building cutout](reference/mums-house-cutout.png) was generated from that scene and reduced to the standalone house PNG. The house ground samples use direct crops from the scene. [OpenAI Terms of Use](https://openai.com/policies/terms-of-use/)
- Jensen supplied the [street and masonry](reference/street-and-masonry.png) and [landscape and water](reference/landscape-and-water.png) sheets for Epic 33. The sample and combined atlases use crops from those sheets. Generation details for the supplied sheets were unrecorded.
- Jensen supplied the [finished buildings](reference/finished-buildings.png) and [architecture pieces](reference/architecture-pieces.png) after the Gemini design exploration. The architecture atlas uses cropped and scaled artwork from those files. [Google Terms of Service](https://policies.google.com/terms?hl=en-US)
- Jensen supplied the [cars and SUV](reference/cars-and-suv.png), [shuttle, moped and bicycle](reference/shuttle-moped-bike.png), [two street-prop sheets](reference/street-props-a.png) ([second sheet](reference/street-props-b.png)), and [town lighting](reference/town-lighting.png). The atlases preserve the original vehicle colors alongside body-color variants with matching silhouettes and placement anchors. Shared props from the two street sheets use one crop, and the second sheet supplies the compact twin crystal lamp. The [atlas conversion source](workbench/street-atlas-source/build-atlases.py) rebuilds these three atlases from the source PNGs using Pillow and the local Pixel Art Studio scripts.
- The generic terrain prototype was drawn procedurally by its included render source.

Record the source image or creation method and reuse terms when adding artwork. Keep the original source image alongside the export when the source is available.
