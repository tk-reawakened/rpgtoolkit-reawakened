---
type: epic
title: "Input actions and accessibility across game hosts"
parent: initiative-rpgtoolkit-reawakened
covers: ["CAP-5", "CAP-6", "CAP-8", "CAP-10", "CAP-11", "CAP-12", "CAP-15", "CAP-18", "CAP-19"]
tracker_id: "#1097"
remote: "https://github.com/tk-reawakened/rpgtoolkit-reawakened/issues/1097"
risk: high
---

# Input actions and accessibility across game hosts

## Description

This is the existing input-actions/accessibility epic #1097, now mapped into the repository ticket store as Epic 34. It is not new scope or a replacement for the game launcher: the historical GitHub title reused 25, which the initiative already assigns to launcher #1347. All ten existing child issue identities are retained.

## Outcome

Keyboard, pointer and controller feed one configurable action vocabulary while legacy key behaviour remains intact; engine and author-drawn screens share navigation and accessible host presentation.

## Requirements

- **A1 (CAP-8, CAP-11):** Deterministic actions, independent legacy keys, saved/remappable bindings and the specified main-file input extension.
- **A2 (CAP-5, CAP-8):** Specified RPGCode action, remapping and accessibility queries, with exhaustive catalogue ownership and no second preference store.
- **A3 (CAP-6, CAP-10, CAP-12):** One cursor/tree contract across stock menus, dialogs, stock battle and custom screens, real host bridges, shared presentation-independent Settings actions, motion/focus/contrast/target-size preferences and truthful scenario accessibility reports.
- **A4 (CAP-15, CAP-18, CAP-19):** Shared editor/game controls and author guidance; the documentation website remains Epic 17's publication responsibility.

## Done when

1. Fresh-game defaults bind engine actions on keyboard and standard controllers; rebinding through supported input devices survives save/load and host changes.
2. Legacy wait/get/clearBuffer behaviours and existing game goldens remain unchanged.
3. Stock menus, dialogs, battle and script surfaces operate through one cursor with visible focus, pointer cancellation, complete labels and real host accessibility presentation. Authored Settings changes the existing preference owner without a second store or stock-screen visual detour.
4. Action-only harness play agrees with equivalent key input, and the report distinguishes visited, unlabelled and unreached surfaces without affecting gameplay.
5. The author guide's good/bad examples produce their documented results and accurately distinguish engine support from author responsibilities.

## Boundaries

Owns the #1097 action/accessibility follow-up set already approved in ADR 0017. Consumes existing input/render, menu/save, runner and shared-editor seams rather than replacing them. The starter game consumes shared preferences and UI surfaces; this epic does not own its art, phone layout or quests. No newly advertised native clip playback or pixel-publication feature is implied.

## References

- Existing parent and historical scope: https://github.com/tk-reawakened/rpgtoolkit-reawakened/issues/1097
- [ADR 0017](../../../docs/adr/0017-input-actions-devices-and-accessibility.md)
- [Accessibility rules](../../../docs/spec/engine/accessibility.md)
- [Input rules](../../../docs/spec/engine/display-input-audio.md)
- [Main-file contract](../../../docs/spec/formats/main-file.md)
- [RPGCode function catalogue](../../../docs/spec/engine/rpgcode-functions.md)
- [Parent capabilities](../spec-rpgtoolkit-reawakened/spec-rpgtoolkit-reawakened.md#capabilities)

## Notes

- Reconciliation, 2026-12-04: #1102 and #1104 had no repository ticket identity, preventing valid Epic 33 dependency pins. The existing parent #1097 and its ten children are mapped here; no duplicate issues are created. Numeric ID 34 was free in the initiative and GitHub title search.
- Existing completed spec #1098 and main-file block #1100 retain their completed state. All open children remain open; source presence is not acceptance proof.
- Provider handoff: 34.7/#1104 owns shared preferences, persistence, host controls and a docs-first presentation-independent Settings model/action surface, including authored-screen routing. 34.5/#1102 owns read-only RPGCode queries including a11yPref and waits on 34.7. This makes both read and user-activated write paths explicit without inventing a title-local setting.
- Shared-surface ordering: 34.4 migrates stock menu/dialog/cursor-map and stock battle navigation, consuming the actual 8.8/4.25/7.11 surfaces. Tree/host work follows it and pins the 9.16 live loop; controls and reports follow their shared providers. The already-required stock battle surface cannot disappear from closure just because a menu-only proof passes.
- This is a mapping of a pre-existing epic, not a fresh generic inception: its original ten children and acceptance are preserved rather than inventing new sweep/closure issues or reopening completed work.
