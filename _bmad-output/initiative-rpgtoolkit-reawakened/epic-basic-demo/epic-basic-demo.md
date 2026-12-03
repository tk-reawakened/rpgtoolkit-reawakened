---
type: epic
title: "BASIC DEMO and the reusable starter asset library"
parent: initiative-rpgtoolkit-reawakened
covers: ["CAP-15", "CAP-18", "CAP-19"]
assignee: ""
risk: medium
tracker_id: "#4036"
remote: "https://github.com/tk-reawakened/rpgtoolkit-reawakened/issues/4036"
---

# BASIC DEMO and the reusable starter asset library

## Description

Give a new creator a genuinely blank project or a small, complete, editable RPG with useful defaults already connected. **BASIC DEMO! — The Main MacGuffin Is Missin’!** is a working title: a sarcastic, PG-style modern-fantasy adventure about retrieving the local high school's stolen mascot. A deliberately extravagant rainbow/chiptune title screen introduces a modest adventure with quests, gathering, visible enemies, special moves and a boss.

Deliver a broad, polished, reusable CC0 asset library alongside a separate curated demo-theme set. The library serves creators making their own worlds, not just this story. The full creative source is the [starter-game concept](../starter-game-concept.md); its dialogue is working copy and its open decisions remain open.

This is a **backlog epic envelope**, not a story breakdown or authorization to start implementation. Inception must verify provider capabilities and record any missing normative rules before creating build-ready stories.

## Outcome

A creator can choose an empty starting point or play, inspect, edit, save and package a complete little RPG, then reuse clearly licensed assets and examples to make a different game.

## Requirements

These IDs describe this epic's creator-facing contribution to the parent capabilities, not ownership of the underlying battle, menu, runner or editor engines.

- **E1 (CAP-15, CAP-18): Blank or demo.** Across the shared editor hosts, project creation offers a truly blank project or optional demo content, with explicit contents and existing destination/cancellation/overwrite protections preserved. Blank does not quietly install the demo, its cast or the whole asset library.
- **E2 (CAP-15): Playable, editable starter.** Deliver the small modern-fantasy mascot-recovery adventure with the sarcastic software-engineer/fencer hero, Destiny's messages, yoga-warrior Mum, a companion selected during design, minor fights, a boss, gathering, usable items, equipment and special-move examples. Use the basic battle engine and visible enemies; no random encounters or replacement combat system.
- **E3 (CAP-15): Distinctive game presentation.** Build the editable, flashy keygen/demoscene-inspired title screen with a wavy rainbow background and original chiptune electronica. Present the in-game menu as a phone, covering real game actions rather than a decorative message viewer. Keep the interface readable and the humour PG-style.
- **E4 (CAP-15): Broad reusable content and a separate theme set.** Provide a varied, polished CC0 library of tiles, characters, props, icons, effects and audio, with compatible packs and clear names, plus a curated lush modern-fantasy demo set based on the Brookvale POC's visual style. The library is not limited to the demo's inventory. AI-generated, procedural and manual creation are all permitted, subject to provenance, source/tool terms and existing project licence rules.
- **E5 (CAP-15, CAP-18): Creator-owned examples.** Game content and presentation are ordinary editable project resources, not hidden editor-only fixtures. Creators can change the title, dialogue, map, item and encounter, then save, reopen and play the result. Asset selection is separate from copying the whole demo story.
- **E6 (CAP-19): Usable distribution and guidance.** Ship the chosen starter/library delivery path with CC0 and provenance records and short creator-facing guidance for starting blank, adding the demo, using packs without its story, editing examples and packaging a game. Guidance must match the delivered product and preserve the distinction from legacy test fixtures.

## Done when

1. In each shipped editor host, a real new-project walkthrough proves both Blank and Demo choices, explicit contents, safe destination handling and a successful first run; Blank contains no unselected demo material.
2. A complete playthrough proves the main quest, gathering/reward path, item use, equipment, visible-enemy battles, special moves, companion participation, boss and return/ending. Save/load preserves the relevant progress, and no random encounters appear.
3. The actual title screen, audio and phone menu match the approved creative direction and perform their real game actions. Keyboard/pointer and supported host input, readable presentation, volume and reduced-motion handling are checked on the shipped surfaces, not just screenshots or test doubles.
4. A creator edits representative title/dialogue/map/item/encounter content through the supported tools, reopens it, and plays and packages the changed game without special access to the engine repository.
5. The approved broad library and separate theme set are available and reusable independently of the story, pass their agreed pack-quality checks, and ship with verified CC0/provenance records under existing licence policy. The deliverable is not merely the handful of demo assets relabelled as a broad library.
6. Published guidance and distribution are exercised from a fresh creator setup; focused automated gameplay/save checks and appropriately paced host proofs cover the delivered experience. Closing child issues alone does not satisfy these checks.

## Boundaries

**Owns:** the starter game's creative/content production, its title/phone presentation, demo-specific configuration and scripts, reusable asset curation/production, theme pack, starter selection integration, distribution, beginner guidance and end-to-end acceptance.

**Consumes, does not replace:**

- Epic 11's shared project-creation and platform-services contracts, including [11.10's explicit starter contents](../epic-editor-foundation/story-create-new-projects-with-explicit-starter-contents-plan.md) / [#1708](https://github.com/tk-reawakened/rpgtoolkit-reawakened/issues/1708). That existing story is not reopened to absorb this new game.
- Epic 7's basic/stock battle engine; this game configures encounters, moves and enemies rather than inventing a new combat model.
- Epic 8's menu actions, inventory, equipment, party and save contracts; the phone is a game presentation over those operations.
- Epic 9's game execution and packaging, and Epic 12's editable asset providers. Existing actor, movement, rendering and audio providers remain owned by their runtime epics.
- The existing docs/site publishing surface for beginner guidance; this epic does not replace the documentation website.

**Out of scope:** the separately planned feature-length JRPG in its own repository; rebuilding the basic battle engine; random encounters; a general smartphone simulator; a new asset marketplace; redistributing the legacy demo or its assets; copying reference franchises' characters, dialogue, branding or artwork. The game's CC0 asset decision does not change the repository's code licence.

## References

- Creative source — [starter-game concept](../starter-game-concept.md), including settled direction and open decisions.
- Parent — [initiative](../initiative-rpgtoolkit-reawakened.md) and [CAP-15, CAP-18 and CAP-19](../spec-rpgtoolkit-reawakened/spec-rpgtoolkit-reawakened.md#capabilities).
- Existing creation contract — [Epic 11](../epic-editor-foundation/epic-editor-foundation.md) and its [starter-contents plan](../epic-editor-foundation/story-create-new-projects-with-explicit-starter-contents-plan.md).
- Runtime providers — [Epic 7](../epic-battle/epic-battle.md), [Epic 8](../epic-menu-party-save/epic-menu-party-save.md), [Epic 9](../epic-web-runner-packaging/epic-web-runner-packaging.md).
- Authoring provider — [Epic 12](../epic-editor-assets-p0/epic-editor-assets-p0.md).
- Visual reference — [connected editor mockup](../../../docs/design/connected-editor/README.md); Brookvale game artwork, not surrounding editor chrome or automatic permission to reuse its assets.
- Constraints — [G1–G7](../../../docs/guardrails.md), especially game-runtime ownership, deterministic state, licensing/provenance and docs-first implementation; [contributor workflow](../../../CONTRIBUTING.md).

## Notes

- Decision: Jensen, 2026-12-03, asked to create an epic if none already owned this work. This envelope captures the agreed concept without silently choosing unresolved details or inventing build-ready stories.
- Decision: Jensen, 2026-12-03: the game menu is a phone; use the basic battle engine with visible enemies and no random encounters; offer Blank or optional Demo content; own assets are CC0 under existing project licence rules; AI-generated assets are welcome.
- Decision: Jensen, 2026-12-03: use the lush Brookvale editor-POC art style, adapted to contemporary small-town fantasy; provide a wide reusable library plus a separate demo-theme set, not only the demo's own assets.
- Decision: Jensen, 2026-12-03: companion identity remains undecided. The rival-school alumnus is a candidate; Wednesday and her roommate are a reference for contrasting energy, not characters to copy. Preserve the sarcastic lead, PG-style tone, chewing-gum mascot gag and Mum's yoga-warrior scene.
- Open question: final companion, names, exact dialogue selection, phone layout, enemy engagement/retry behaviour, stats and move balance. Resolve before the affected story becomes build-ready.
- Open question: concrete asset dimensions/palettes/animation conventions, production tool choices, pack compatibility, quality checks and the approved breadth/content manifest of the reusable library. Do not silently narrow the broad-library promise to a tiny demo bundle.
- Open question: asset/starter storage and distribution location, download/install/update behaviour and how existing projects add demo content safely. A separate repository was requested for the feature-length game only, not automatically for this starter.
- Unknown: current runtime/editor coverage and any missing interfaces have not been audited. Inception must inspect providers, supported formats, save paths and real-host verification before pinning child dependencies; missing rules go into docs first, never into a hidden fallback.
- Waits on Epic 11 because: project creation, explicit starter selection and shared host integration must be available for implementation and acceptance; creative work can start independently.
- Waits on Epic 7 because: configured visible encounters use its basic battle engine; this does not mean waiting for every unrelated parent closeout item.
- Waits on Epic 8 because: the phone calls real menu/inventory/party/save operations rather than storing a second game state.
- Waits on Epic 9 because: a creator must run and distribute the starter and edited games through the normal execution/packaging path.
- Waits on Epic 12 because: representative game assets must be editable and survive save/reopen through the normal authoring providers.
- Dependency policy: the initiative entry records capability-level handoffs for this envelope. At inception, pin the exact delivered provider stories needed by each consumer; do not create whole-epic completion gates or reverse dependencies on this starter.
- Evidence: duplicate/ownership check used origin/main `bf38e59f31cebc40279aa9500578874f141da536` and live GitHub searches on 2026-12-03. Existing starter-creation work belongs to Epic 11, while no existing epic was found owning this authored game plus reusable library. Epic 33 was unused in the initiative and GitHub title search.
- Planning state: backlog, no sprint, no child breakdown yet. The next step is epic inception and provider/design audit, not autonomous implementation.
