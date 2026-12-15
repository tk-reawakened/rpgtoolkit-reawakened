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
- Remaining upstream dependency: Story `33.8` (`#4386`, in-game phone menu UI) — existing `phone_msg_*` / `quest_main_*` variables are already populated ready for `33.8`.

## Design authority

Jensen authorized autonomous recommendations, design decisions, publication and reviewed merges during inception. No creative approval checkpoint is pending; unavailable credentials, reuse rights or genuinely unsupported provider contracts remain explicit blockers, not permission for a fallback.
