---
id: 78
type: bug
title: "Load() returns no success result, contradicting the save contract"
parent: none
covers: []
after: []
assignee: ""
tracker_id: "#4756"
remote: "https://github.com/tk-reawakened/rpgtoolkit-reawakened/issues/4756"
refined: true
hitl: false
risk: low
severity: P2
---

# Load() returns no success result, contradicting the save contract

## Description

The save contract and the command catalogue disagree about what `load(file)` returns. `docs/spec/formats/save-game.md#start-program-load-exception` records the owner ruling that a start program receives `1` from a successful `Load()` and `0` when the save is missing or invalid, while the files table in `docs/spec/engine/rpgcode-functions.md` still declares `void load(string file)`.

The engine already follows the owner ruling: `applyLoadedGame` pushes `1` onto the calling start program's operand stack on success, and the request wait pushes `0` on a refusal. `packages/core/test/save-program-continue.test.ts` observes both outcomes. The command catalogue therefore loses a documented result that scripts can and do branch on.

## Reproduction

1. Read `docs/spec/formats/save-game.md#start-program-load-exception`: step 6 and the closing paragraph promise `1` on success and `0` on failure.
2. Read the `load` row in `docs/spec/engine/rpgcode-functions.md#files-saves--os-15`: it declares `void load(string file)` and records no result.
3. Run the two cases in `packages/core/test/save-program-continue.test.ts`: `loadResult = load("slot1")` stores `1`, and `res = load("missing_slot")` stores `0`.
4. `tkr script docs` and the generated command catalogue show no return for `load`, so a creator reading the tool output cannot discover the branch value the owner ruling promises.

## Cause Hypothesis

The `load` specification row and builtin documentation were written as `void` before the start-program Load exception was ruled in #1177, and only the engine and the save-format page were updated.

## Acceptance Criteria

1. **One documented signature**
   **Given** the files/saves command table and the save-format contract
   **When** a reader compares the `load` result
   **Then** both say `int load(string file)` and describe `1` on success and `0` when the save is missing or invalid, linking the start-program exception.
2. **The catalogue carries the result**
   **Given** the `load` builtin documentation
   **When** the command documentation is generated
   **Then** it states the `1`/`0` result and names the start-program continuation rule, and the regenerated script-cli documentation baseline contains it.
3. **Both outcomes stay proven**
   **Given** the core save-program tests
   **When** `Load` succeeds and when it is refused
   **Then** the calling start program observes `1` and `0` respectively, and the refusal leaves live state unchanged.
4. **No runtime behaviour change**
   **Given** a game that ignores the result
   **When** it loads or refuses a save
   **Then** scripts, saves, goldens and closing hashes are unchanged.

## References

- issue — https://github.com/tk-reawakened/rpgtoolkit-reawakened/issues/4756
- owner ruling — `docs/spec/formats/save-game.md#start-program-load-exception` (#1177)
- command table — `docs/spec/engine/rpgcode-functions.md#files-saves--os-15`
- implementation — `packages/core/src/engine/engine.ts` (`applyLoadedGame`), `packages/core/src/script/vm.ts` (`runWaitsPhase`)
- proof — `packages/core/test/save-program-continue.test.ts`

## Notes

- Decision (2026-12-06): keep the owner-ruled `1`/`0` contract and correct the losing command documentation. Changing the save contract to `void` would withdraw a documented result creators already branch on and contradict the start-program ruling.
- The engine needs no behavioural change; this is a documentation and catalogue correction with the existing core proofs cited.
