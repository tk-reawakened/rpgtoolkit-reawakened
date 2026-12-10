---
type: feature
title: "Author enemy combat behavior and rewards"
ticket: 8
status: done
risk: high
tracker_id: "#1734"
tracker_status: done
remote: "https://github.com/tk-reawakened/rpgtoolkit-reawakened/issues/1734"
---

# Author enemy combat behavior and rewards

## User outcome

An author defines how an enemy looks and fights, what happens on escape/defeat and what it awards, then connects it to the game's actual encounter settings.

## Ownership and dependencies

Moved from 13.9 on 2026-11-16, retaining GitHub #1734 and its history. The former slot is retired. CAP-16/CAP-18, T-56. Implementation waits for Epics 12 and 13, then 29.1/29.3, registration 13.1, actor formats 2.6, lifecycle/navigation/settings 11.3/11.4/11.6 and shared sprite foundation 12.4. Real move/status editors remain in 13.10, already delivered before this epic's gate opens.

## Acceptance criteria

1. Edit name, HP, SMP, FP and DP in the shared workspace, with identity and primary combat settings easy to discover. Preserve complete supported enemy data and same-version residue.
2. Integrate 29.3's real selected-stance/preview controls with enemy standard Rest/Attack/Defend/Special/Die and supported custom stances. Preserve spare/unknown animation slots and documented custom-stance encoding. Enemy data does not gain character/item directional walk/idle, movement timing or board polygons.
3. Present configured special moves, weaknesses and strengths as meaningful lists with real references, preserving sparse slots and unedited data. The original screenshots omit a strengths editor; the normative format and existing story scope still require that data's supported editing/preservation.
4. Edit documented AI levels or the custom AI program, can-run and run-away program, separately labeled critical chances on/by the enemy, XP/gold rewards and defeat program. Show units and explain behavior according to the chosen battle provider; do not infer unimplemented semantics from a field label.
5. Open actual linked animation, move and script providers with retained origin context. Add enemy to game opens the real main-file encounter-pool owner. No fake navigation or competing encounter list satisfies acceptance.
6. Use the shared registry, lifecycle and host services. Register every user-triggered action in CommandRegistry and the palette; controls call the same commands. Undo, cancel, failed picks/saves and view changes preserve accepted edits.
7. Prove same-version writing for every offered enemy version, including minor-0 text if editable. The existing binary writer alone cannot establish text preservation. Implement missing supported writing from normative docs or obtain an explicit docs-first owner ruling; never silently upgrade or claim preservation without evidence.
8. Save, close and reopen a representative nondefault enemy, visit it from an encounter and load the exact saved definition through the real battle provider. Verify fields, custom stances, residue and supported combat/reward behavior separately. Keyboard/theme/narrow-pane evidence and real-host results feed 29.6.

## Verification and sources

Use independently authored enemy fixtures, focused round-trip/command checks and real encounter/battle integration. Preserve the original story's version/unknown-data obligations; no runtime rule is changed merely to fit the form. Existing source mismatches become documented provider work, not guessed behavior.

Sources: docs/editor-features.md T-56; docs/spec/formats/enemy.md#layout and #the-custom-stance-mismatch; docs/spec/formats/legacy/text-formats.md#enemy; docs/spec/engine/plugins-and-battle.md#enemy-ai; docs/spec/formats/battle-data.md; AD-18/19/20/22/29; ADR 0022/0031. Write missing UX contracts under docs/ before implementation.

## Completion record

Delivered by PR #4975; #1734 is the sole issue. Remaining cross-host and battle-provider proof stays with 29.6 (#2967).

- **Versions offered.** Binary 2.1 (minor 1) is editable and written back byte for byte, including the spare stance slot and trailing residue. The Toolkit 2 text form (minor 0) opens read-only because there is no same-version text writer; the editor never upgrades a file to make an edit fit. The editor implements the format page's recommended custom-stance read (an `i32` count, `(animation, name)` pairs).
- **Persisted data.** Name, HP/SMP/FP/DP, both critical values, the three reference lists with sparse rows, the four AI levels, the custom-AI flag and program, can-run and the run-away program, experience, gold and the defeat program, plus the five battle stances and custom stances. The enemy snapshot carries no walk, idle, timing or polygon fields.
- **Checks executed.** `packages/editor-model/test/enemy-authoring.test.ts` (round-trip, version gate, validation, appearance subset), `packages/editor-ui/test/enemy-authoring-view.test.ts` (all five sections, commands, picker/open refusals, read-only text enemy), the kind-conformance enemy case, the model/UI full suites, `pnpm typecheck`, `pnpm lint`, `command-check` and the toolchain tests, `command-docs:check`, and `tools/browser/tests/editor-enemy-authoring.spec.ts` (author combat/moves/tactics/rewards/battle art, save, reopen, undo, add-to-game). Negative controls confirmed each new guard.
- **Battle-provider limits and remaining work.** Visiting the enemy from a real encounter and observing its combat behaviour through the battle provider, plus the VS Code host registration and cross-host evidence, remain with 29.6 (#2967). The browser host opens the real main file's encounter pool; no second encounter list exists.

## Merge record

Implemented and delivered by PR #4975 (merge `a55f44c0d`), 2026-12-10; issue #1734 closed as completed. All required checks green (`gate`, `unit (N)`, `browser (editor-web/player/closing)`, the rest). The enemy workspace authors stats, battle stances, moves, strengths and weaknesses, tactics, escape rules, critical chances and rewards with actual encounter links.
