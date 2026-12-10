# Character progression preview

Story 29.5 ([#2966](https://github.com/tk-reawakened/rpgtoolkit-reawakened/issues/2966)) in Epic 29
([#2968](https://github.com/tk-reawakened/rpgtoolkit-reawakened/issues/2968)). The Progression section of the character
workspace ([definition-authoring-workspace.md](definition-authoring-workspace.md)) shows what the configured growth
produces. This page is the contract for that preview. It adds no rule, format field or hook precedence; the normative
rules stay in [progression-and-levels.md](../spec/engine/progression-and-levels.md) and
[character.md](../spec/formats/character.md#layout).

## What it projects

The preview reads only the open character file. There is no running game, no equipment and no project script:

| Input | Character field | Meaning |
| --- | --- | --- |
| Starting level | `stats.level` | The level the character begins at when it joins the party |
| Starting values | `stats.maxHp`, `stats.dp`, `stats.fp`, `stats.maxSmp` | Intrinsic values after leaving equipment out; a character file never stores equipment bonuses |
| First requirement | `firstLevelExp` (`levelType`) | Experience needed for the first level-up |
| Increase | `experienceIncrease` | Percentage or points added to each later requirement |
| Growth mode | `levelUpType` | `0` percentage, `1` fixed points; also selects the stat-growth mode |
| Maximum level | `maxLevel` | The highest level the character can reach |
| Stat growth | `levelIncreases` (HP, DP, FP, SMP) | Percentage or points added at each level |

For each level in the window it reports the total accumulated experience needed to reach that level, the additional
experience the next level needs, and the resulting maximum HP, DP, FP and maximum SMP. The two experience columns are
deliberately separate: one is a total, the other is the additional threshold for a single level.

## The calculation

The formulas are the compatibility contract in
[progression-and-levels.md](../spec/engine/progression-and-levels.md#threshold-and-level-up-behavior) and
[character.md](../spec/formats/character.md#layout):

```text
requirement(1) = firstLevelExp

levelUpType = 0: requirement(n + 1) = requirement(n) + truncate(requirement(n) * experienceIncrease / 100)
levelUpType = 1: requirement(n + 1) = requirement(n) + experienceIncrease

totalExperience(L) = sum of requirement(1) to requirement(L - 1)

levelUpType = 0: stat(n + 1) = stat(n) + truncate(stat(n) * configuredGrowth / 100)
levelUpType = 1: stat(n + 1) = stat(n) + configuredGrowth
```

Truncation happens after the multiplication and division, never on `experienceIncrease / 100` first. Percentage stat
growth starts from the intrinsic value, so no equipment bonus enters the base. The projection does not refill current
HP or current SMP; only the maximum values grow.

Every intermediate product and addition must be a safe integer. A percentage product that leaves the safe range, or a
result that does, is an error like any other invalid policy — not a rounded value and not a partial table.

The implementation is the pure `projectCharacterProgression` in `@tk-reawakened/editor-model`. It mirrors the
documented recurrence and is cross-checked against `core`'s actor advancement in the unit tests, so the view has no
formula of its own.

## Window and empty states

- The preview shows at most **10 levels**, starting at the character's starting level (inclusive) and never past
  `maxLevel`. It is a bounded window, not a walk to the configured maximum.
- Deriving the requirement for a starting level `N` needs at most `N` steps. To keep that loop checked, a starting
  level above **10,000** disables the preview with a located message instead of iterating an arbitrary value.
- `maxLevel = 0` disables advancement while awarded experience is still recorded. The preview says exactly that; it is
  never labelled "unlimited".
- A character whose starting level is already at or above a positive `maxLevel` does not advance, so it gets the same
  disabled explanation instead of an empty chart.
- When the window stops because it reached `maxLevel`, the last row has no "next level" value and the caption says the
  preview ends there. When it stops at 10 rows, the caption says more levels exist.

## Invalid policies

Negative, fractional, unsafe, unsupported (`levelUpType` outside `0` and `1`) or overflowed values produce one located
message that names the field, and no chart or table. The editor's own inputs already reject most of these before they
reach the model; the check exists for a loaded file and for arithmetic overflow.

## What is not simulated

The preview is the **configured default growth projection**. It never runs the level-up program, and it never executes
project scripts just because a character is selected or a field changes.

If `levelUpProgram` names a program, the preview says so beside the result: the program runs on level-up and may change
stats, messages, items or other state, so actual play can differ. This is a disclosure, not a claim that its effects
were simulated. Behaviour hooks and equipment bonuses likewise stay outside the projection.

## Presentation and accessibility

- A small chart plots total experience against level, with a text summary. It is `role="img"` with a label that names
  the window and the values.
- The numeric table is the equivalent accessible representation. It is always rendered with the chart, not hidden
  behind a toggle, and uses column and row headers.
- The range and its reason (10-level window or maximum level) are in the caption, so the boundary is documented on
  screen as well as here.
- The preview is read-only. Selecting the Progression section or rendering any of its states does not change the
  document or its dirty state; only the ordinary field edits do, and they remain undoable.

## Independent examples

The sample character (`Chrs/ada.tem`, minor 8) starts at level 1 with first requirement 50, 20 % growth, maximum level
20, max HP 30, DP 4, FP 6, max SMP 10 and increases 10/5/5/10 in percentage mode:

| Level | Total experience | Next level needs | Max HP | DP | FP | Max SMP |
| --- | --- | --- | --- | --- | --- | --- |
| 1 | 0 | 50 | 30 | 4 | 6 | 10 |
| 2 | 50 | 60 | 33 | 4 | 6 | 11 |
| 3 | 110 | 72 | 36 | 4 | 6 | 12 |
| 4 | 182 | 86 | 39 | 4 | 6 | 13 |
| 5 | 268 | 103 | 42 | 4 | 6 | 14 |

A fixed-point policy with first requirement 50 and increase 20 gives requirements 50, 70, 90, 110 and totals 0, 50,
120, 210, 320. A 33 % requirement growth truncates 3.3 to 3. A stat at 35 with 10 % growth becomes 38 (3.5 truncated),
which is the same "truncate after the full calculation" rule.

These examples are derived from the normative page, not from a live editor capture, and are asserted directly in the
unit tests.

## Sources

[docs/editor-features.md](../editor-features.md) T-54; [docs/spec/formats/character.md](../spec/formats/character.md#layout);
[docs/spec/engine/progression-and-levels.md](../spec/engine/progression-and-levels.md#threshold-and-level-up-behavior);
[docs/spec/engine/actors.md](../spec/engine/actors.md#progression); ADR 0022; ADR 0038; the 29.1 workspace contract
([definition-authoring-workspace.md](definition-authoring-workspace.md)).
