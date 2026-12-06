---
id: 82
type: bug
title: "equip()/remove() silently do nothing when given a bare character filename"
parent: none
covers: []
after: []
assignee: ""
tracker_id: "#4546"
remote: "https://github.com/tk-reawakened/rpgtoolkit-reawakened/issues/4546"
refined: true
hitl: false
risk: low
severity: P2
---

# equip()/remove() silently do nothing when given a bare character filename

## Description

The `equip` and `remove` commands accept a party member handle or a character filename. `partyActor` compared the argument only with the actor's full `source` path (`chrs/rowan.tem`), so a bare `rowan.tem` matched no party member and both commands completed as silent no-ops.

## Reproduction

1. Give a party member the source `chrs/Rowan.tem` and the name `Rowan`.
2. Put `Potion` in the inventory and run `equip("Rowan.tem", 3, "Potion")`.
3. Before the fix the call changes nothing: no commit and no equip program. `equip("Rowan", ...)` and `equip("chrs/rowan.tem", ...)` work.
4. After the fix the bare filename selects the same member as the folder-qualified filename.

## Cause Hypothesis

`partyActor` compared `candidate.source.toLowerCase()` with the whole argument. Actors are stored with their type folder, so only a folder-qualified path matched.

## Acceptance Criteria

1. **Bare and qualified filenames agree**
   **Given** a party member whose source is `Chrs/Rowan.tem`
   **When** `equip` or `remove` names `Rowan.tem` or `Chrs/Rowan.tem`
   **Then** both forms select that member and run the same composed action.
2. **Handles and names still work**
   **Given** the same member
   **When** the command names the member handle or display name
   **Then** the existing resolution is unchanged.
3. **No match stays a no-op**
   **Given** an unknown member
   **When** the command runs
   **Then** it changes nothing, as the command's documented no-op behavior says.

## References

- issue — https://github.com/tk-reawakened/rpgtoolkit-reawakened/issues/4546
- specification — `docs/spec/engine/rpgcode-functions.md#items-inventory-shop--gold` (`handle` accepts a player handle or character filename)
- implementation — `packages/core/src/script/packs/inventory.ts` (`partyActor`)
- regression — `packages/core/test/item-action-vm.test.ts`

## Notes

- Decision (2026-12-06): make the code match the documented "character filename" contract by comparing the case-folded basename as well as the full source; do not require a folder-qualified path.
- Backslashes fold to `/` with the project's path rules. The test covers bare and folder-qualified names for equip, and the bare name for remove; both use the shared resolver.
