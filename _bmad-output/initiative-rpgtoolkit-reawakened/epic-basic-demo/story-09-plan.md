---
type: feature
title: "Build home town shop and the gathering quest"
ticket: 9
status: in-review
risk: medium
---

# Build home town shop and the gathering quest

## Goal

Complete the opening, linked home/town/shop and woodland gathering route, Destiny messages, Mum’s lunch, potion shop, three distinct herb pickups/exchange and one-time accessory chest as editable saved game content. Combat placement and progression follow in 33.10.

## Acceptance

A player can leave the opening promptly, shop and complete the optional objective once, and travel/save/load without duplicating lunch, herbs, chest contents or rewards.

The [production contract](../../../docs/design/basic-demo/starter-contract.md) is binding for this story's part of E1–E6. Do not reduce the manifest, substitute a fake screen, infer licence clearance, or bypass an unfinished provider to claim completion.

## Ownership and handoff

Own game world/objectives/dialogue/inventory definitions after the phone provider, extending 33.2's real saved records. Include the complete traversable woodland gathering route, pickups and chest here so the optional quest can pass independently of 33.10's fights. Title integration is owned by 33.11, not an implicit gate on this story.

## Prerequisites

The entry's exact `after` list is authoritative. Rebaseline providers before starting; an in-review prerequisite is not permission to merge its consumer ahead of the actual provider. The [inception proposal](discovery/inception-proposal.md) records provider evidence and conditional host checks.

## Verification approach

Use focused tests of the changed behaviour and callers, authored data from the contract, and paced real-host proofs for changed UI. Every new test stays under the one-second rule or records the required exception. For high-risk file/state changes, independent review and failure-path host proof are the additional gate.

## Delivered & status note

- Spec/contracts: [docs/design/basic-demo/adventure-contract.md](../../../docs/design/basic-demo/adventure-contract.md), [docs/design/basic-demo/release-manifest.md](../../../docs/design/basic-demo/release-manifest.md), [docs/spec/formats/packaging-and-paths.md](../../../docs/spec/formats/packaging-and-paths.md).
- Authored under `tools/content/basic-demo-opening/` (`author.mjs`, `compose.mjs`, `scenes.mjs`, `programs.mjs`, `battle-data.mjs`, `fs-safe.mjs`) and generated into `content/basic-demo/opening/files/` (`home.brd`, `town.brd`, `shop.brd`, `woodland.brd`, `clubhouse.brd`, `display-room.brd`, `home-interior.tst`, `demo-interiors.tst`, `demo-exteriors.tst`, Destiny/Villager/Shopkeeper dialogues, `CallShop`, 3 herb pickups + one-time exchange, Pendant chest).
- Verified end-to-end via `tools/editor-vscode-test/test/starter-adventure.test.ts` (including save/load and revisit anti-duplication) and `packages/editor-model/test/content-pack.test.ts`; fast-test exceptions logged under `#5133` in `tools/guardrails/exceptions.json`.
- The phone (#4386) shipped in #5449. Visual and listening sign-off remain with the owner (#4562, #4384); this story stays in review.

## Browser player walkthrough

At `792e1adb0`, Chromium 156 played the wizard's title-enabled export from `createTitleProject` and `exportTitleProject` in `tools/editor-vscode-test/title-project.ts`. Serve the archive and its sibling descriptor with the built browser player, then open `packages/runner-web/app/index.html?package=apps/browser/BASIC-DEMO.tpk&mode=whole` on a fresh origin. Archive SHA-256: `df7ba6c3f7b9d5355238a9b37068bf7cb393e86d01b718376e92893507c33f4c`.

1. From New Game, advance the opening, talk to Mum for one Packed Lunch, leave by the south door and speak to the villager and Destiny in town.
2. Accept the shopkeeper's request, buy one Health Potion for 20 GP and go east to Woodland. Collect Moonleaf, the pendant chest, Redcap and Sunbell. Each pickup shows its message over the map.
3. Return the three herbs for two potions. The phone's Items screen showed six Health Potions, one Packed Lunch, one pendant, no herbs and 30 gold.
4. Save as `herbs`, reload the page and choose Continue → herbs. The player returned to the shop. Activating the shopkeeper gave no second reward. Back in Woodland, moving onto each of the four pickup positions and pressing Space gave no new pickup. The phone showed the same counts and gold.

The walkthrough used keyboard movement and activation and pointer selection on the phone. `tools/editor-vscode-test/test/starter-adventure.test.ts:410` independently checks the inventory changes, the pendant's equipment slot and completion flag before saving. After loading, it checks the return to the shop, no second reward on reactivation and the absence of all four pickup sprites in Woodland.

## Design authority

Jensen authorized autonomous recommendations, design decisions, publication and reviewed merges during inception. No creative approval checkpoint is pending; unavailable credentials, reuse rights or genuinely unsupported provider contracts remain explicit blockers, not permission for a fallback.
