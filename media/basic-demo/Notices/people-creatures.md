# People and creatures: notice

This family holds eight human roles and six creatures: art, animation clips and starter character and opponent files.

## Licence

This family mixes recorded sources. Reviewed existing candidate/pack art (Darren and the wolf world cels) is imported; additional exact-identity Darren north/south walk cels are AI-assisted; wolf battle cells and other procedural archive cells are code-drawn. Supplied Hero/Mum sheets remain under their recorded rights gap. No third-party picture or sound was supplied.

## Not yet cleared

The Hero and Mum walking art was supplied by Jensen. Its generation tools were not recorded, and the Hero and Mum battle poses reuse that art. Their release rights are not established, so this family is provisional until the record is completed or the art is replaced.

## Sources

- **procedural-people** (procedural). Drawn from shape primitives and fixed palettes in code. No reference image, photograph, model image output or existing character art was an input. Licence: cc0-project.
- **procedural-creatures** (procedural). Six original designs drawn from shape primitives and fixed palettes. No reference image or existing creature art was an input; the designs are generic fantasy staples, not copies of any franchise's monsters. Licence: cc0-project.
- **procedural-battle-poses-new-people** (procedural). Whole-pixel shifts, row removal for crouching, a stepped lean, a 90 degree turn for the fall, and drawn arms, weapons and effects. Licence: cc0-project.
- **reviewed-villager-candidate** (imported). Reviewed bob/apron/produce-basket identity copied into the archive; east uses the reviewed A/C/B/D order, west is the exact mirror, all side feet planted on row 62. Battle rest/fight/defend/die use the reviewed cels. Licence: cc0-project.
- **generated-villager-special** (ai-assisted). Additional exact-identity special pose with olive hair tie, broad apron and produce basket, native 44 px height, replacing only our defective derived special cel while preserving the reviewed identity. Licence: cc0-project.
- **reviewed-darren-candidate** (imported). Copied into the starter archive; party battle cells are mirrored to face left, boss cells keep the reviewed source facing right. East and west world cels use the reviewed A/C/B/D order; north/south additional cels are attributed to generated-darren-ns-walk. Licence: cc0-project.
- **generated-darren-ns-walk** (ai-assisted). Additional exact-identity north/south walk cels generated from the reviewed burgundy cape candidate; keyed, equal-cell cropped, shared-scale placed on row 62. East/west remain the reviewed candidate set. Prompt, source and frame digests are in proof/reference/darren-ns/. Licence: cc0-project.
- **reviewed-wolf-pack** (imported). The reviewed quadruped world PNGs replace the old archive wolf world cels; archive wolf animation clips remain byte-identical to the approved set. Licence: cc0-project.
- **supplied-hero-mum** (imported). Sliced into 32x64 cells by workbench/character-walk/build-frames.py; the last north-facing frame of each is moved 2 px right and 4 px down. Not changed by this family. Licence: supplied-art-unrecorded. Gap: Jensen supplied the sheets. The README records that OpenAI image generation produced the Mum study from supplied references, but the generation details of the corrected walk sheets are not recorded.
- **derived-hero-mum-battle** (procedural). Shifts, row removal, a stepped lean and a 90 degree turn of the supplied standing frame, plus drawn arms, a foil and effects. The supplied frames are not edited; they are reused as the base of every pose. Licence: supplied-art-unrecorded. Gap: Inherits the supplied Hero and Mum art, so it cannot be cleared before that art is.
- **selected-world-art** (ai-assisted). Selected candidate world cels and selected-input missing-walk additions (Pip east/west/north and Shopkeeper four directions) copied into the archive; independent east/west/north art is retained where supplied, every direction keeps four frames on row 62. Standing idles for Pip south, Destiny east/west and Courier east/west come from the selected independent standing poses; Courier south uses the selected standing front cel and its west walk comes from the separately generated source-walk-side-v2 profile, not an east mirror. Shopkeeper's independently drawn east and west rows were swapped so filenames match facing. No reference-derived rejected sprites are active. Licence: ai-generated-output. Gap: OpenAI output ownership does not establish CC0 dedication or third-party clearance; visual/source review remains the authority.
- **selected-battle-actions** (ai-assisted). Two/three-frame fight, defend, special and die sequences for the selected Pip, Destiny, Shopkeeper and Courier; per-pose crops, magenta keying, row-62 planting, bounded margins. Selected rest cells are included. Courier fight/defend/special are uniformly rescaled from the retained action-source cels to match its 44px selected rest; the full reviewed fall cels are restored rather than forced to 33px. Rest matte and source lineage are in rest-provenance.json and world-provenance.json. Licence: ai-generated-output. Gap: OpenAI output ownership does not by itself establish CC0 dedication or third-party clearance; the source review is recorded in candidate-selected-battle/README.md.
- **selected-mum-battle** (ai-assisted). Fight, defend, special and die sequences retouched from the supplied Mum identity: slim profile, tight updo, two blue horns. Rest cell is not replaced. Licence: supplied-art-unrecorded. Gap: Inherits the supplied Mum art; its release rights remain unresolved.
- **selected-hero-battle** (ai-assisted). Fight uses selected attack4 phases 1, 3 and 4 (wind-up/contact/recovery) with the foil; defend/special/die use reviewed sequence frames. Rest cell is not replaced. Licence: supplied-art-unrecorded. Gap: Inherits the supplied Hero art; its release rights remain unresolved.
- **reviewed-courier-battle** (imported). Selected mustard/parcel rest frames copied into the archive; action frames come from the selected Courier sequence source. Licence: cc0-project.
- **clip-and-actor-writers** (procedural). Binary .anm clips, .tem characters and .ene enemies written from data; no art. Licence: cc0-project.

The full file list with sizes and hashes is `manifests/people-creatures.json`.
