---
type: epic
title: "P0 asset editors: board, character, item, animation, tile bitmap, packaging"
parent: initiative-rpgtoolkit-reawakened
covers: ["CAP-15"]
assignee: ""
risk: medium
status: done
tracker_id: "#1358"
remote: "https://github.com/tk-reawakened/rpgtoolkit-reawakened/issues/1358"
---

# P0 asset editors: board, character, item, animation, tile bitmap, packaging

## Description

The board editor (tiles, layers, vectors, programs, sprites, images, properties), delivered character fields and shared character/item graphics, animation and tile bitmap editors, and packaging form the retained P0 authoring foundation in either host.

Owner update, 2026-11-16: full item/NPC behavior authoring moved from 12.6 to 29.7 (#1722). Completed 12.4/12.5 stay here. Finish Epics 12 and 13 before starting 29/30; this epic has no dependency back on Epic 29. See the [consolidation decision](../epic-character-authoring/discovery/authoring-family-consolidation.md).

## Outcome

A person can author and package a playable game using the retained tools from either host. Explicit authored fixture data supplies item behavior before its full editor lands in 29.7. CAP-15 remains allocated across this epic and 29.7/29.6; closing Epic 12 alone does not claim T-55 authoring complete.

## Done when

1. A new game is created with every retained Epic 12 editor and played in the web runner from VS Code and PWA. Item graphics/placement are edited through existing providers; required non-graphical item behavior is explicit authored fixture data. Full T-55 authoring acceptance transfers to 29.7/29.6.
2. The board editor covers all object modes, tools, undo and the coordinate-system aware snapping of T-20 to T-35 that P0 names.
3. Each retained editor reads and writes its supported legacy format so unchanged data round-trips. Shared item graphics must preserve all non-graphical item data even before the T-55 editor is delivered.
4. Packaging produces a single-file game that loads in the web runner.

## Boundaries

Retained P0 tools of editor-features section 11. Item behavior T-55 is owned by 29.7; its shared graphics T-52 remain founded on 12.4. P1/P2 tools and Epic 29 experience work are separate. No moved requirement is dropped from the capability spine.

## References

- spec - _bmad-output/initiative-rpgtoolkit-reawakened/spec-rpgtoolkit-reawakened/spec-rpgtoolkit-reawakened.md, section Capabilities
- reference - docs/editor-features.md, sections 3, 6, 7, 8 and 11
- spine - _bmad-output/initiative-rpgtoolkit-reawakened/architecture-rpgtoolkit-reawakened/architecture-rpgtoolkit-reawakened.md, AD-18, AD-19, AD-29
- constraint - docs/guardrails.md, section G2

## Notes

- Audit (2026-10-31): this envelope has no `tickets.toml` breakdown, so it has no `tracker_id` and no GitHub parent issue, contrary to the initiative's mirror rule. Recorded, not fixed: a parent issue needs a real breakdown, and inventing entries to satisfy the rule was rejected. Filed as issue #882; `epic-editor-foundation` is the one to break down first because Epic 22's 22.9 waits on its seams. See `DISCOVERY-envelope-audit.md`.


- Open question: where P0 draws the line inside T-20 to T-35 (editor-features names priority per tool, not per feature); settle at inception.
- Decision: epic set approved by the user, 2026-10-10.
- Waits on editor-foundation because: editor-ui and both hosts.
- Decision: envelope re-sliced against the architecture spine, 2026-10-10.
- Decision: Jensen, 2026-10-15: `docs/spec/` replaces `docs/format-spec.md` and `docs/engine-features.md` as the normative spec (ADR 0007, entry 1.13); the owner attests it is clean (extraction-log round 4).
- Evidence (R-60): docs/spec/formats/legacy/conversion.md specifies what the original editor generated when it converted legacy sprites (the `.tbm`/`.anm` names, sizes, delays and transparent white) and the Toolkit 2 folder-upgrade wizard: inputs for T-31 and the packaging tool. The editor writes `.gph` numbers the VB6 way (" 2 ").
- Handoff (owner direction, 2026-11-09): the proposed tile, asset and board architecture is [research flow 11](../research-editor-ux-for-beginners/flows/11-tile-asset-and-board-architecture.md). For this epic it proposes the unified Asset & Tileset Viewer (T-02, T-24), one-gesture `PlaceSceneAsset` that lowers a pack asset to layer images or tiles plus translated solid/under vectors, image-first boards and bake, and 2D boundary intelligence (click floor → wall the rest, walkable/solid brush, trace from tile roles). All of it lowers to records `core` already loads; no runtime change. Settle at inception; not yet part of the Done-when list.

- Reconciliation (2026-11-08): the 2026-10-31 audit above is historical; this epic now has parent #1358 and this inception supplies its breakdown, not evidence that any story is implemented.
- Source conflict: §11 puts undo/clipboard in P1 but T-28 and this envelope require board undo for P0. Basic multi-level undo/redo of P0 board edits is in 12.10–12.11; expanded clipboard operations and select-all belong to Epic 13. P1 also owns shading/lighting modes, autotile, image export and coordinate/legacy upgrade; P0 retains bitmap cell shading (T-62), ordinary ambient properties and the remaining board modes.
- Source conflict: Done when 1 names only VS Code and PWA, whereas CAP-15 says each editor host. The closing suite proves both named hosts here; the separate Epic 15 desktop host must run the same conformance and applicable creator proof once its adapters exist, not be misrepresented as already validated.
- Source conflict: Done when 3 cannot be assumed from a reader/writer existing; AD-18 requires same-version preservation and residue, so each editing story checks its actual supported formats and versions and blocks on a docs-first format/provider fix instead of silently upgrading or dropping data.
- T-ID mapping (CAP-15): 12.1 T-21/T-23/AD-29 tracer; 12.2 T-02/T-24; 12.3 T-27/T-29; 12.4 T-52; 12.5 T-50/T-51/T-53/T-54; 29.7 T-55 (moved from retired 12.6, #1722); 12.7 T-60/T-61; 12.8 T-62; 12.9 T-70/T-71/T-74; 12.10 T-20–T-24/T-28/T-33; 12.11 T-23/T-26/T-28/T-34/T-35; 12.12 connected visits, T-05/T-07; 12.13 cleanup; 12.14 retained P0 integration; 29.7/29.6 complete the moved T-55 coverage.
- Packaging is a TPK-compatible ZIP and separate install descriptor, not an EXE; 9.7 provides the existing package path, not the editor workflow. Setup ZIP is Epic 14; choosing an export path cannot imply a host has native installation or signing. Test-only fixtures/helpers must be excluded by an explicit auditable policy.
- Contract dependencies: 11.1 owns multi-file wizard recovery and package exclusion/destination decisions; the board and actor APIs retain version and residue, so representative edited round trips and compositor use are implementation checks, not generic owner-decision blockers.
- Connected authoring means one model per URI and synchronized authored views, not hot reload of a running game; local placement and shared definition remain distinct, unavailable uniqueness and untraceable dynamic references are disclosed.
- Decision (amended 2026-11-21): the scene editor edits `.tkrscn` and builds the `.brd` the game plays. Story 12.16 supplies explicit reviewed import, not a second writer. Previously shipped legacy board tools remain during the transition; the author can preview and play legacy boards without importing. See [ADR 0019](../../../docs/adr/0019-tkr-authoring-formats.md#native-scene-authoring).
- Waits on native-data-contracts because: 12.15 to 12.17 need the scene, tileset and asset-pack readers and writers (27.13, 27.14) and 12.16 needs the text-authority proof (27.6). No other story of this epic waits on epic 27.
- T-ID mapping, added 2026-11-11: 12.15 to 12.17 have no T-ID. They are not Toolkit 3 features; their sources are ADR 0019 and `docs/spec/formats/tkr-authoring.md`.

## Closure evidence

Audited at `cdc94a5b766e1028c37d1200d90f3563e0145b24`, with no open GitHub sub-issues.

| Done when | Evidence |
| --- | --- |
| Fresh game in both hosts | [#3333](https://github.com/tk-reawakened/rpgtoolkit-reawakened/pull/3333) and [#3775](https://github.com/tk-reawakened/rpgtoolkit-reawakened/pull/3775): independent Chromium and VS Code Web projects edit and reopen the retained assets, including bitmap stamps and reviewed native scene builds. Item behavior is explicit fixture data. |
| Board tools, object modes, undo and snapping | [#2538](https://github.com/tk-reawakened/rpgtoolkit-reawakened/pull/2538), [#3021](https://github.com/tk-reawakened/rpgtoolkit-reawakened/pull/3021), [#3085](https://github.com/tk-reawakened/rpgtoolkit-reawakened/pull/3085) and [#3774](https://github.com/tk-reawakened/rpgtoolkit-reawakened/pull/3774): shared board tools and real-host navigation, coordinate, undo and guide checks. |
| Retained formats round-trip | The closed asset-editor plans record their supported-format and reopen proofs. [#3775](https://github.com/tk-reawakened/rpgtoolkit-reawakened/pull/3775) exercises saved assets and unchanged same-version bytes in the two creator lanes; [#3766](https://github.com/tk-reawakened/rpgtoolkit-reawakened/pull/3766) independently verifies non-default item behavior and residue byte preservation. |
| Reviewed package plays | [#2318](https://github.com/tk-reawakened/rpgtoolkit-reawakened/pull/2318) delivers the archive and install descriptor. [#3775](https://github.com/tk-reawakened/rpgtoolkit-reawakened/pull/3775) verifies and plays the exact download in isolation with real input. |

This closes the retained P0 scope only. Full item behavior remains in Epic 29, Desktop editor-host acceptance in Epic 15, and the separate open generated-board view refresh issue is #3773. The closure removes the Epic 12 gate on 30.1 and 30.2, not the Epic 13 gate on the later Epic 30 stories.
