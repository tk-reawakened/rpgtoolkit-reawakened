# Epic 33 provider audit

## Evidence boundary

Research used code at `e4af1dd822b65c51f68b0279d431649ae6bf2e6b`, then incorporated PR [#4126](https://github.com/tk-reawakened/rpgtoolkit-reawakened/pull/4126) at merged revision `1cf071f79addfb1657ea6d71099c15ae0b23f59c`. That intervening change added art/reference material, not package code. This is a source and issue audit, **not a test run, screen-reader proof, licence clearance or acceptance closure**. Implementers must rebaseline their providers before starting.

## Delivered capabilities to reuse

| Capability | Narrow provider | Evidence and consequence |
| --- | --- | --- |
| Project creation and explicit starter contents | 11.10 / #1708 | `packages/editor-model/src/new-project.ts` already plans explicit starter files, protects destinations and writes the main file last. Existing creation does not supply this game, full catalog or safe existing-project additions. 33.2 establishes the shared content installer; 33.11–12 finish the catalog and distribution. |
| Project/program edit and launch | 11.7 / #1705; 11.8 / #1706 | Reuse normal saved-project editing and launch. A hidden developer fixture is not a creator-visible starter. |
| Stock combat and explicit visible fights | 7.5 / #508; 7.9 / #512; 7.11 / #514 | `packages/core/src/script/packs/battle.ts` exposes explicit battle operations. Stock actions are Fight, Special, Items and Run; Pip's restorative Special supplies the defensive example, not a new Defend action. 7.12/#515 demonstrates a replacement fight program and is not the stock UI provider. A visible enemy is an ordinary placed item/NPC with an activation program. |
| Disable random encounters | Existing encounter provider | `packages/core/src/sprites/encounters.ts` checks both global fighting-disabled and the board's allow-battles flag. Author both settings deliberately; an uneventful playthrough is not proof. |
| Party, inventory, equipment and shops | 8.3 / #584; 8.4 / #586; 8.5 / #589; 8.6; 8.7 / #588; 8.8 / #585 | The phone presents these existing operations and their state. The controller seam (8.7) and default screens (8.8) are separate providers. Do not create parallel inventory, actor, currency or equipment stores. |
| Save/load and objective progress | 8.9 / #591; 8.10 / #593 | `packages/core/src/save/snapshot.ts` preserves ordinary script globals. Use those for one-time gifts, quests, encounters and ending progress; no dedicated quest-engine API is required. |
| Continue candidate discovery | Existing `savelist` and normal Load | `packages/core/src/script/packs/menu.ts` lists filenames, not validated saves. Continue is disabled only when no candidate exists; corrupt/incompatible candidates are refused on activation through normal Load without mutating the live game. No read-only validity preflight is assumed. |
| Audio start and browser gesture | 9.5 / #930 | Live-session audio unlock is host-owned. The title must remain usable while audio is locked and start sound through the existing gesture path. |
| Normal game export | 9.7 / #932; 9.10 / #936 | Existing export/player routes can carry authored resources. The proof runs the exact exported archive away from the source project; a successful workspace preview is insufficient. |
| Artwork and pack placement | 12.4 / #1715; 12.9 / #1719; 12.14 / #1725; 12.16 / #1851; 12.17 / #1852 | Existing sprite/pack/scene build and placement contracts are usable. Reuse the normal editor and distribution seams, not an Epic-33-only renderer. |
| Installed browser editor | 11.24 / #3148 | PWA infrastructure exists. Fully offline starter/catalog delivery and explicit readiness remain new work in 33.12. |

## Real unfinished providers

| Consumer | Provider and remaining acceptance | Pin and boundary |
| --- | --- | --- |
| Shared reduced-motion title/phone behaviour | #1104 owns preference state, persistence, controls, host/tree integration and the docs-first authored Settings model/action surface; #1102 owns read-only `a11yPref` bindings. The current script/native menu facades have no preference-write operation, and the VM rejects unknown screen tokens. | Reconciled as 34.7 and 34.5; 34.5 waits for 34.7. Title and phone invoke the new documented presentation-independent owner surface rather than inventing a setter, a second store or an unrelated stock-screen detour. |
| Fully accessible custom title and phone controls | #1113 has `uiBegin`/`uiItem`/`uiEnd` and related code in `packages/core/src/script/packs/ui.ts` and `packages/core/src/render/ui.ts`, but its complete shared-navigation/tree acceptance is open. | 34.8, after the common cursor, preferences and query providers. Existing commands are useful evidence, not closure of the open parity issue. |
| Action input underpinning all stock surfaces | #1099 and #1101 remain open; stock battle still polls legacy keys. | 34.3 → 34.4 → 34.7, with 34.5/34.8 consumers. 34.4 explicitly owns the stock battle migration required by ADR 0017 and pins 7.11, 8.8 and 4.25 as well as controller/message providers. 34.7 pins 9.16's real live loop, not just 9.2's protocol schema. |
| Creator edits an item's usable behaviour | 29.7 / #1722 is not delivered merely because item graphics can be edited. | 33.13 waits for 29.7. Content production can author documented data beforehand; it cannot claim the editor acceptance. |
| Creator edits enemy combat data | 29.8 / #1734 remains open. Editing an encounter program through 11.7 is not editing the enemy definition. | 33.13 waits for both 29.8 and 11.7 and demonstrates the two edits separately. |
| Desktop editor acceptance, if released | 15.10 / #1767 remains open; the audited tree has no shipped `host-desktop` editor package. The desktop **player** is a different product surface. | Closing evidence records the actual shipped host matrix. If desktop editor delivery joins the release, pin/verify 15.10 before claiming desktop acceptance; otherwise record it as unshipped, not passed. No unconditional whole-Epic-15 wait delays current PWA/VS Code delivery. |

## Native-format and image-publication limits

The archived Hero/Mum movement uses ordinary `.anm` files, 32×64 canvases and bottom-centre foot anchors. Those files can be consumed through delivered paths. `.tkrpack`/scene authoring already has build/placement support.

Do **not** turn the starter into an implicit commitment to finish every native authoring format. `docs/design/native-authoring-format-set.md` explicitly excludes a universal builder/lowering pipeline from the existing contracts; 27.6/#1807 excluded native-clip runtime integration. The absence of `.tkranm` playback is therefore an intentional future boundary, not a newly discovered bug. Existing `.anm` is permitted; editing the starter must still use supported surfaces.

If a chosen later story actually requires native-project discovery/build, it must first pin 27.16/#3234 and 27.17/#3235 or the precisely missing provider. Do not add those whole workflows as speculative dependencies here. Likewise, #2322 concerns native artwork/regions and #3858 concerns **new managed PNG publication**, with #3742's VS Code pixel-save constraint. None may be represented as completed simply because a source grid or native document opens. E5's representative title/dialogue/map/item/enemy/script edits must remain within delivered tool capabilities, or the affected story adds the actual provider dependency before proceeding.

## Equipment issue correction

Issue [#1198](https://github.com/tk-reawakened/rpgtoolkit-reawakened/issues/1198) is open, but the original failure path is not supported by the current source: `inventory.ts` resolves an explicit handle via `stackByHandle` and immediately returns an action using that exact entry ID. Filename fallback occurs only when no handle matches; it does not silently choose the first same-source stack.

Accordingly, **#1198 is not an established current Epic 33 blocker**. Replacement/owner tests exist, but this audit did not run a direct two-same-source-stack script test or close the issue. Rebaseline and verify it separately before claiming closure. Do not confuse merged PR #1197 with a live prerequisite, or suppress the phone's equipment feature to avoid an unproven regression.

## PR #4126 production inputs

The archive supplies five `.tkrpack` files (architecture, vehicles, street props, lighting, Mum's house), scenery sheets, generation tools, five vehicle designs plus colour variants, and Hero/Mum movement clips. It does not yet supply a shippable general library:

- Terrain seams and mixed-sheet joins need qualification.
- Building collision, walk-behind, entrances and door links need authored placement metadata.
- Mum's-house geometry is a production draft.
- Lighting contains baked glows; it is not proof of dynamic light behaviour.
- Recorded CC0 intent does not fill missing source/tool terms or clear unrelated title media.

The title animation, approved still and MIDI are **reference material with separate rights**. Public posting permission is not a CC0 release. The production contract preserves the approved composition and feel while requiring cleared editable release elements and music; if those specific files cannot be cleared, create independently authored originals rather than relabel the references.

## Ticket-store identity reconciliation

#1102/#1104 were not resolvable BMad entries. Their existing parent #1097 historically used the GitHub title “Epic 25”, but initiative Epic 25 already belongs to launcher #1347. A checked-unused initiative ID **34** now maps #1097 and its ten existing children. No duplicate parent, child issues or second action implementation is introduced. Closed #1098 and #1100 stay closed; open/partial providers stay open. The issue bodies retain their original scope, with the shared preference/query handoff made explicit.
