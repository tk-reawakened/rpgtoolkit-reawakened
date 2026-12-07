---
type: epic
title: "BASIC DEMO and the reusable starter asset library"
parent: initiative-rpgtoolkit-reawakened
covers: ["CAP-15", "CAP-18"]
assignee: ""
risk: medium
tracker_id: "#4036"
remote: "https://github.com/tk-reawakened/rpgtoolkit-reawakened/issues/4036"
---

# BASIC DEMO and the reusable starter asset library

## Description

Give a new creator a genuinely blank project or a small, complete, editable RPG with useful defaults already connected. **BASIC DEMO! — The Main MacGuffin Is Missin’!** is a working title: a sarcastic, PG-style modern-fantasy adventure about retrieving the local high school's stolen mascot. A deliberately extravagant rainbow/chiptune title screen introduces a modest adventure with quests, gathering, visible enemies, special moves and a boss.

Deliver a broad, polished, reusable CC0 asset library alongside a separate curated demo-theme set. The library serves creators making their own worlds, not just this story. The creative source is the [starter-game concept](../starter-game-concept.md); its dialogue is working copy. The [production contract](../../../docs/design/basic-demo/starter-contract.md) settles the delegated inception decisions.

The [inception proposal](discovery/inception-proposal.md) breaks this outcome into sixteen stories, with [audited provider handoffs](discovery/provider-audit.md) and exact dependency pins. This is not a claim that the game or unfinished provider features are already implemented.

## Outcome

A creator can choose an empty starting point or play, inspect, edit, save and package a complete little RPG, then reuse clearly licensed assets and examples to make a different game.

## Requirements

These IDs describe this epic's creator-facing contribution to the parent capabilities, not ownership of the underlying battle, menu, runner or editor engines.

- **E1 (CAP-15, CAP-18): Blank or demo.** Across the shared editor hosts, project creation offers a truly blank project or optional demo content, with explicit contents and existing destination/cancellation/overwrite protections preserved. Blank does not quietly install the demo, its cast or the whole asset library.
- **E2 (CAP-15): Playable, editable starter.** Deliver the small modern-fantasy adventure in which the rival town steals the school mascot. The sarcastic software-engineer/fencer hero lettered in Computer Science; Destiny is an actual school friend who sends messages; yoga-warrior Mum supplies a Packed Lunch. Include a companion selected during design, minor fights, a boss, gathering, usable items, equipment and special-move examples. Use the basic battle engine and visible enemies; no random encounters or replacement combat system.
- **E3 (CAP-15): Distinctive game presentation.** Build the editable, flashy keygen/demoscene-inspired title screen with a wavy rainbow background and original chiptune electronica. Present the in-game menu as a phone, covering real game actions rather than a decorative message viewer. Keep the interface readable and the humour PG-style.
- **E4 (CAP-15): Broad reusable content and a separate theme set.** Provide a varied, polished CC0 library of tiles, characters, props, icons, effects and audio, with compatible packs and clear names, plus a curated lush modern-fantasy demo set based on the Brookvale POC's visual style. The library is not limited to the demo's inventory. AI-generated, procedural and manual creation are all permitted, subject to provenance, source/tool terms and existing project licence rules.
- **E5 (CAP-15, CAP-18): Creator-owned examples.** Game content and presentation are ordinary editable project resources, not hidden editor-only fixtures. Creators can change the title, dialogue, map, item and encounter, then save, reopen and play the result. Asset selection is separate from copying the whole demo story.
- **E6 (CAP-15, CAP-18): Usable distribution and guidance.** Ship the chosen starter/library delivery path with CC0 and provenance records and a short creator-facing guide alongside the starter for starting blank, adding the demo, using packs without its story, editing examples and packaging a game. Guidance must match the delivered product and preserve the distinction from legacy test fixtures. Epic 17 retains CAP-19 and website publication; this epic supplies starter-specific material, not a second publishing platform.

## Done when

1. **E1:** In each shipped editor host, a real new-project walkthrough proves both Blank and Demo choices, explicit contents and safe destination handling. Blank opens in the editor with only the minimum valid project structure and no demo material; it need not launch a playable game. Demo boots and plays successfully.
2. **E2:** A complete playthrough proves the main quest, gathering/reward path, item use, equipment, visible-enemy battles, special moves, companion participation, boss and return/ending, including the settled story beats in E2. Save/load preserves the relevant progress. Verify that random encounter triggers are disabled across all playable demo boards, not merely absent by chance in one run, while visible-enemy fights still start.
3. **E3:** The actual title screen, audio and phone menu match the approved creative direction and perform their real game actions. Keyboard/pointer and supported host input, readable presentation, volume and reduced-motion handling are checked on the shipped surfaces, not just screenshots or test doubles. Script-drawn title effects consume the shared preference through the accessibility provider below; engine-effect handling alone is not proof.
4. **E5:** A creator edits representative title/dialogue/map content, an item's usable behaviour, an enemy's combat data and the enemies started by a visible-encounter script through the supported tools, then saves and reopens the game. Enemy data and the encounter script are distinct edits, using Epic 29's definition editors and Epic 11's program editor respectively. Package those edits and run the exact exported archive without access to the source project or engine repository, observing the item/enemy and visible-encounter changes in play rather than relying on the workspace preview.
5. **E4:** The approved broad library and separate theme set are available and reusable independently of the story, pass their agreed pack-quality checks, and ship with verified CC0/provenance records under existing licence policy. The deliverable is not merely the handful of demo assets relabelled as a broad library.
6. **E6:** The guide shipped with the starter and its distribution are exercised from a fresh creator setup; focused automated gameplay/save checks and appropriately paced host proofs cover the delivered experience. Closing child issues alone does not satisfy these checks.

## Boundaries

**Owns:** the starter game's creative/content production, its title/phone presentation, demo-specific configuration and scripts, reusable asset curation/production, theme pack, starter selection integration, distribution, beginner guidance and end-to-end acceptance.

**Consumes, does not replace:**

- Epic 11's shared project-creation and platform-services contracts, including [11.10's explicit starter contents](../epic-editor-foundation/story-create-new-projects-with-explicit-starter-contents-plan.md) / [#1708](https://github.com/tk-reawakened/rpgtoolkit-reawakened/issues/1708). That existing story is not reopened to absorb this new game.
- Epic 7's basic/stock battle engine; this game configures encounters, moves and enemies rather than inventing a new combat model.
- Epic 8's menu actions, inventory, equipment, party and save contracts; the phone is a game presentation over those operations.
- Epic 9's game execution and packaging, Epic 12's editable artwork providers, and Epic 29's item-behaviour and enemy-definition editors (29.7/#1722 and 29.8/#1734) for the creator-edit proof. Existing actor, movement, rendering and audio providers remain owned by their runtime epics.
- Epic 15's standalone editor integration and desktop creator acceptance (15.10/#1767) whenever desktop is in the shipped host set; Epic 11's VS Code/PWA integration is not a substitute.
- Epic 34's reconciled shared accessibility preference and script-query providers (34.7/[#1104](https://github.com/tk-reawakened/rpgtoolkit-reawakened/issues/1104), 34.5/[#1102](https://github.com/tk-reawakened/rpgtoolkit-reawakened/issues/1102)) and complete custom UI surface (34.8/#1113); no second preference store or assumption that the engine suppresses script-drawn animation.
- Epic 17 retains the documentation website and CAP-19 publication. The starter ships its own short guide and supplies reusable examples to that owner; creative work and starter delivery do not wait for the whole website epic.

**Out of scope:** the separately planned feature-length JRPG in its own repository; rebuilding the basic battle engine; random encounters; a general smartphone simulator; a new asset marketplace; redistributing the legacy demo or its assets; copying reference franchises' characters, dialogue, branding or artwork. The game's CC0 asset decision does not change the repository's code licence.

## References

- Approved E3 title screen and music — [animation, still and editable MIDI](../../../docs/design/basic-demo-title/README.md).

- Creative source — [starter-game concept](../starter-game-concept.md), including settled direction and open decisions.
- Parent — [initiative](../initiative-rpgtoolkit-reawakened.md) and [CAP-15 and CAP-18](../spec-rpgtoolkit-reawakened/spec-rpgtoolkit-reawakened.md#capabilities).
- Existing creation contract — [Epic 11](../epic-editor-foundation/epic-editor-foundation.md) and its [starter-contents plan](../epic-editor-foundation/story-create-new-projects-with-explicit-starter-contents-plan.md).
- Runtime providers — [Epic 7](../epic-battle/epic-battle.md), [Epic 8](../epic-menu-party-save/epic-menu-party-save.md), [Epic 9](../epic-web-runner-packaging/epic-web-runner-packaging.md).
- Authoring providers — [Epic 12](../epic-editor-assets-p0/epic-editor-assets-p0.md) and [Epic 29](../epic-character-authoring/epic-character-authoring.md#requirements-and-ownership).
- Desktop provider — [Epic 15](../epic-desktop-shell/epic-desktop-shell.md) and its [creator acceptance](../epic-desktop-shell/tickets.toml).
- Accessibility contract — [A11Y-9](../../../docs/spec/engine/accessibility.md#a11y-9); preference and script-query providers are named above.
- Documentation ownership — this epic, since 2026-12-06. Creator-facing product documentation (the first-game guide, the editor reference and in-editor help for the creator loop, and the starter guide) is written here, next to the product, in entries 14 and 43–45. [Epic 17](../epic-documentation-website/epic-documentation-website.md) moved to [tk-reawakened/website](https://github.com/tk-reawakened/website), which publishes this content and owns hosting, search, versions and downloads.
- Visual reference — [connected editor mockup](../../../docs/design/connected-editor/README.md); Brookvale game artwork, not surrounding editor chrome or automatic permission to reuse its assets.
- Constraints — [G1–G7](../../../docs/guardrails.md), especially game-runtime ownership, deterministic state, licensing/provenance and docs-first implementation; [contributor workflow](../../../CONTRIBUTING.md).

## Notes

- Decision: Jensen, 2026-12-06: documentation is a key part of being able to use the editors, so creator-facing documentation moves into this epic (entries 43–45) now that Epic 17 lives in the website repository.
- Decision: Jensen, 2026-12-03, asked to create an epic if none already owned this work. This envelope captures the agreed concept without silently choosing unresolved details or inventing build-ready stories.
- Decision: Jensen, 2026-12-03: the game menu is a phone; use the basic battle engine with visible enemies and no random encounters; offer Blank or optional Demo content; own assets are CC0 under existing project licence rules; AI-generated assets are welcome.
- Decision: Jensen, 2026-12-03: use the lush Brookvale editor-POC art style, adapted to contemporary small-town fantasy; provide a wide reusable library plus a separate demo-theme set, not only the demo's own assets.
- Historical decision, Jensen, 2026-12-03: the companion was initially undecided. This was superseded by the rival-school healer/support selection below. Wednesday and her roommate remain a reference for contrasting energy, not characters to copy.
- Delegated design, 2026-12-04: the production contract chooses working names Rowan/Pip, complementary roles, phone sections, visible-enemy engagement and retry rules, six places and the short encounter route. Dialogue polish and balance tuning remain implementation work within those boundaries.
- Delegated design, 2026-12-04: use the archived 32-pixel scenery and 32×64 actors; the contract fixes the broad five-family inventory, independent reuse examples and pack-quality/provenance checks. Raw generated output is not release-ready by default.
- Delegated design, 2026-12-04: one versioned offline catalog and shared installer, explicit selective copying and updates, collision refusal and honest partial-write reporting. The separate repository remains the feature-length game's choice, not this starter's.
- Provider audit completed against the PR #4126 merge baseline: reuse delivered battle/save/artwork/export paths; accessibility/query/custom-UI and item/enemy-definition acceptance remain real providers. Native clip playback and native project discovery are not assumed delivered or made speculative gates.
- Capability handoffs: these are not whole-epic completion gates. The initiative entry records the owning epics; at inception, pin the exact delivered provider stories needed by each consumer. Creative work can start independently, and no reverse dependency on this starter is implied.
- Waits on Epic 11 because: project creation, explicit starter selection and shared host integration must be available for implementation and acceptance; creative work can start independently.
- Waits on Epic 7 because: configured visible encounters use its basic battle engine; this does not mean waiting for every unrelated parent closeout item.
- Waits on Epic 8 because: the phone calls real menu/inventory/party/save operations rather than storing a second game state.
- Waits on Epic 9 because: a creator must run and distribute the starter and edited games through the normal execution/packaging path.
- Waits on Epic 12 and Epic 29 because: artwork, item behaviour and enemy definitions must be editable and survive save/reopen through their actual authoring providers.
- Waits on Epic 15 for desktop acceptance when that host ships; the standalone player from Epic 9 does not supply an editor proof.
- Waits on 34.5/#1102, 34.7/#1104 and 34.8/#1113 for shared preferences, script queries and custom UI parity. These existing issues are mapped under their existing parent #1097, reconciled as Epic 34 rather than colliding with launcher Epic 25.
- Evidence: duplicate/ownership check used origin/main `bf38e59f31cebc40279aa9500578874f141da536` and live GitHub searches on 2026-12-03. Existing starter-creation work belongs to Epic 11, while no existing epic was found owning this authored game plus reusable library. Epic 33 was unused in the initiative and GitHub title search.
- Planning state: sixteen scoped stories are published with native GitHub links and tracker IDs; independent contract and provider/dependency reviews passed. The inception PR fixes its separately tracked planning-review defects. Unstarted production stays backlog/no sprint; #4036 remains open until the complete E1–E6 closing proof.
- Decision: Jensen, 2026-12-04, selected the upbeat rival-school alumnus as the companion, embarrassed by Darren and joining before the boss with healing/support.
- Decision: Jensen, 2026-12-04, selected bundling the whole library and Demo with the editor for offline use, accepting larger editor downloads; projects receive only explicitly selected content. The no-silent-update rule is a delegated safe-delivery design choice.
- Evidence: PR #4126 merged as `1cf071f79addfb1657ea6d71099c15ae0b23f59c` during inception. Its archived art, Hero/Mum movement sets and approved title reference are inputs to production, not proof of a playable starter or cleared title-media reuse.
- Authority: Jensen, 2026-12-04, asked for autonomous overnight work, recommendations/design decisions and reviewed/merged PRs, permitting further original matching artwork and AI tools. No creative approval pause is pending; genuine rights/tool/provider blockers must still be reported.
