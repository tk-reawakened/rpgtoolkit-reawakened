# Epic 33 inception — BASIC DEMO and the reusable starter library

## Authority and outcome

Jensen requested autonomous overnight inception, recommendations, design decisions and reviewed/merged PRs. The selected companion is an upbeat rival-school alumnus, embarrassed by Darren and joining before the boss with healing/support. The complete released library and Demo ship with the editor for offline use; larger editor downloads are acceptable, while projects receive only selected content. Additional original artwork, including AI-assisted production and Gemini if available, is permitted under the existing rights/provenance policy.

This inception preserves all six requirements in [Epic 33](../epic-basic-demo.md). It is not a reduced demo-only asset pack, a plan for the separate feature-length JRPG, or a claim that the starter already exists.

The [production contract](../../../../docs/design/basic-demo/starter-contract.md) records delegated design choices. The [provider audit](provider-audit.md) records implementation evidence and remaining providers. PR [#4126](https://github.com/tk-reawakened/rpgtoolkit-reawakened/pull/4126), merged at `1cf071f79addfb1657ea6d71099c15ae0b23f59c`, supplies production starting points, not an acceptance pass.

## Decisions now settled

- **Game:** a short, complete modern-fantasy school-mascot quest. Working names Rowan/Pip, with they/them pronouns; preserve the Hero/Mum art. Destiny really texts the hero. Mum is a yoga warrior. Darren is an overinvested rival alumnus. The PG mascot gag is chewing gum, and the ending refuses a sequel-shaped scope expansion.
- **Structure:** six small places, two ordinary visible encounters and one boss. Pip joins before the second fight and boss. Optional herbs, a shop, lunch/potions and a one-time accessory demonstrate real reusable systems. No random fights. Escape requires a fresh interaction; defeat uses an existing save or an explicit restart, not a newly invented checkpoint system.
- **Presentation:** 640×480 game composition, 32-pixel scenery and existing 32×64 actors. Preserve the approved extravagant title direction with stationary usable controls; game actions live inside a real phone presentation. Shared motion and input/accessibility providers are mandatory, not optional polish.
- **Library:** the explicit five-family production inventory in the contract is the minimum released breadth, not a recolour count or a list of demo-only props. Terrain/buildings, people/creatures, props/icons/effects and audio/title assets have separate production owners. The Demo theme is a curated selection over those reusable packs.
- **Rights and art:** preserve existing chosen artwork and the approved title/audio; create additional matching art where needed. The upper title rainbow remains exactly as created. CC0 applies only to material we can actually dedicate; verify source and tool terms, and hold unresolved uses rather than silently replacing the chosen work.
- **Delivery:** one versioned local catalog and content installer. Bundle all released packs with each shipped editor, verify the PWA offline cache, copy only selected content and dependencies, preview additions, refuse collisions and never silently overwrite an edited project or its startup program. Updates are explicit choices.
- **Authoring:** use delivered ordinary project formats and pack/scene build paths. Existing `.anm` remains valid. Do not force `.tkranm`, native-project discovery or managed-pixel publication into this epic without a demonstrated need and its real provider.

Working names and exact dialogue may still be polished during implementation without reopening the agreed cast, tone or plot. Balance values are tuned against the defined encounter/consumable branches rather than guessed into an immutable design table. No creative HITL gate remains; genuine rights, credentials and unsupported capability blockers remain visible.

## Story set

Sixteen stories are deliberate: four parallel production families, two distinct presentation surfaces, a portable opening slice, story progression, content delivery and creator acceptance are independent deliverables. Collapsing this into eight large tickets would hide asset breadth or mix provider implementation with proof. This is one epic because its final outcome is the coherent installed starter experience, not sixteen unrelated products.

| Entry | Observable delivery | Primary coverage |
| --- | --- | --- |
| 33.1 | Reviewed production/delivery contract and provider boundaries | E1–E6 |
| 33.2 | First complete portable opening through creation, edit, save and isolated export | E1/E2/E4/E5/E6 |
| 33.3 | Reusable terrain, buildings and interiors | E4 |
| 33.4 | Reusable people, creatures and combat poses | E2/E4 |
| 33.5 | Reusable props, vehicles, icons and effects | E3/E4 |
| 33.6 | Cleared music, sound and editable title elements | E3/E4 |
| 33.7 | Approved animated title with real actions and shared preferences | E3/E5 |
| 33.8 | Phone presentation of actual game operations | E2/E3/E5 |
| 33.9 | Home/town/shop, woodland gathering route, opening and optional quest | E2/E5 |
| 33.10 | Companion, visible battles, boss and complete ending | E2/E5 |
| 33.11 | Full offline catalog, selected imports and safe explicit updates | E1/E4/E5/E6 |
| 33.12 | Complete Blank/Demo delivery on installed editor hosts | E1/E4/E6 |
| 33.13 | Creator behaviour/data/script edits observed in exact exported bytes | E5 |
| 33.14 | Fresh-creator offline guide | E6 |
| 33.15 | Refactor sweep; no deferred missing features | E1–E6 |
| 33.16 | Full closing acceptance on shipped distributions | E1–E6 |

Entries 17–32 separately track defects found by independent inception reviews and final verification, as required by the repository's defect-tracking rule. They are corrections to this planning PR, not extra game features or deferred production tasks; 33.1 waits for their verified correction.

33.2 is a finished **opening scene**, not the claimed final Demo or a mock implementation: it proves creation-to-export with Mum, the Packed Lunch, the hero's ordinary fencing foil/jacket equipment, editable dialogue and one real Destiny message/main objective in documented saved script state. Those records let 33.8 prove equipment and phone restore before 33.9 extends the quest. Subsequent stories complete the same content and installer. The opening must not advertise unavailable battles, phone actions or title controls as working. Final release acceptance waits for the complete story set.

## Dependency and parallel execution lanes

The ticket store is authoritative for exact `after` edges. No new consumer waits for an unrelated whole epic merely because it owns a provider.

- **Contract first:** 33.1 records the docs-first decisions. It may be completed by the reviewed inception PR; dependent implementation merges only after that commit is on main.
- **Independent production:** after 33.1, 33.2 and asset families 33.3–33.6 can proceed in parallel. Family owners write only their source assets/provenance/manifest fragment, not the aggregate catalog. Existing source files are reused rather than regenerated for novelty.
- **Shared delivery owner:** 33.2 records the manifest boundary docs-first, implements the copy abstraction and supplies the real opening/message/objective records. 33.11 integrates the full catalog, independent theme import, dependency closure, safe existing-project additions, complete separate Demo activation and explicit version adoption. No second installer in host code.
- **Presentation lane:** title 33.7 consumes 33.6's title elements, not the unrelated whole props library; phone 33.8 consumes its icons and real saved records from 33.2. Both wait for shared action/accessibility providers, including 34.7's authored Settings action surface, and neither owns common project assembly.
- **Game-content lane:** 33.9 owns the linked woodland gathering route, pickups and chest along with home/town/shop, so its optional quest passes before combat work. 33.10 continues the same lane with encounters, companion and ending, using 7.11's stock UI and 34.4's battle input integration. There is no extra Defend command; supported attack/healing Specials supply the examples. Title completion is required before 33.11 integrates the final Demo.
- **Distribution and proof:** 33.11 → 33.12, then creator-edit proof 33.13 and guide 33.14 proceed independently. The guide uses a supported program edit through 11.7; it does not wait for unrelated acceptance evidence. Both join before 33.15 → 33.16. Item/enemy-definition providers gate 33.13, not unrelated art production.

Existing accessibility issues are reconciled under local **Epic 34**, reusing parent #1097 and its ten children. The historical GitHub label “Epic 25” conflicts with the existing launcher, not with a new requested product. Consumers pin 34.5/#1102, 34.7/#1104 and 34.8/#1113. The explicit preference/query handoff prevents a game-local reduced-motion store. Mapping does not claim those open providers have shipped.

## Host and provider gates

The audited shipped editor set is PWA and VS Code. Epic 15's desktop editor remains a conditional provider: closing acceptance records the release host matrix, and **if that editor ships in the release**, 15.10/#1767 must pass before claiming desktop completion. A desktop player is never substituted for an editor. If the provider joins the release while this work is in flight, update the consumer's exact dependency before implementation/closure; do not leave an implicit race.

The final creator proof waits for 29.7/#1722 and 29.8/#1734. It edits usable-item behaviour and enemy combat data separately from the encounter script. Existing graphics and program editors cannot stand in for the missing definition editors. #1198 is an open historical equipment issue whose stated failure path is contradicted by current source; it is not a proven blocker and is not closed by this inception.

New provider gaps found during implementation are recorded against the owning contract and resolved docs-first. Do not quietly shrink the phone, replace real actions with static panels, or turn a missing authoring surface into a hand-edited test fixture.

## Verification and release evidence

Each story supplies focused behaviour/caller checks and real UI proof for its changed surface. Preserve the under-one-second ordinary-test rule; pace browser/device operations and use bounded protocol retries. Do not add long wall-clock playthroughs to ordinary unit tests merely to prove a known tick boundary.

Closing evidence must include:

1. Installed, network-disabled Blank/Demo creation and explicit selected contents. Interrupt caching on a pack not used by the Demo, retain not-ready status, retry and verify the whole release, then import that pack offline. Separately activate an imported Demo's complete launch configuration and boot it from a previously Blank project.
2. One complete adventure plus representative optional/skip/escape/defeat/reload branches, one-time rewards, companion timing and explicit no-random configuration on every playable board.
3. Actual title and phone input, readable focus/labels, no-save and corrupt/incompatible-only Continue cases, audio unlock/volume and shared Settings actions/reduced-motion changes on the shipped players.
4. The full approved library inventory, verified rights and quality, and a non-demo scene/party proving reuse. Import the theme alone into Blank and prove its dependency closure excludes quest/startup content and unrelated families.
5. Creator edits to title/dialogue/map/item behaviour/enemy data/encounter script; save/reopen; observe each through normal editor Run, then repeat against the exact exported archive with source/repository access removed.
6. The packaged guide exercised by a fresh offline creator, using real labels, paths and included content.

Source inspection, CI status, pretty images, partial generation output and closed child issues are each insufficient alone. Any defect discovered by review or verification is tracked and resolved under the repository rules.

## Publication state

Independent contract and provider/dependency reviews passed after their corrections. The sixteen delivery stories are published as #4379–#4394 and sixteen planning defects as #4364–#4378 plus #4395, each with a native sub-issue link to #4036 and a ticket-store tracker. Existing accessibility issues are reused under #1097, reconciled as Epic 34; no duplicate providers were created. Unstarted production remains backlog/no sprint until scheduled; only inception and its review/verification corrections are current-sprint work. Parent #4036 remains open until all six outcomes and the closing proof are delivered.
