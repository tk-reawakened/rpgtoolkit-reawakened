# Items, enemies and effects

## Files these editors use

A field that names another file accepts a typed name or one you choose from the project. **Open** shows the file in its own editor, which has its own Undo history. If you change a status effect there, every move that uses it changes.

Special moves, status effects and fight backgrounds report a missing file beside its field and keep what you typed. In these three editors, text that the file cannot store, such as `1.5` in a whole-number field, stays in the field with the reason, and the file is not saved until you correct it or choose **Discard unapplied text**.

In an item or an enemy, a number that cannot be stored shows an error beside its field and is not used. Saving keeps the last valid number.

## Critical hits

An enemy has two separate critical chances: one for hits it receives and one for hits it deals. When that chance succeeds, the hit ignores the target's defence.

- A number below 0 means never. The game does not roll for that side. This is true of every negative number, not only -1.
- 0 means every hit is critical.
- Any other number N gives about 1 chance in N+1. For example, 3 is 1 in 4.

## Enemies

- **Special move lists** hold special-move files (`.spc`). Removing a row moves the rows below it up one place. Empty rows are kept.
- **Running away:** one enemy that does not allow it stops the player from running for the whole fight. After an escape, the game runs one run-away program: the one on the last enemy in the fight that has one.
- **AI level.** Low picks a random target and mixes physical attacks with special moves, half and half. Medium uses special moves until its special-move power (SMP) runs out. High mixes attacks in the same way, but picks the weakest target. Very high picks the weakest target and uses special moves first.
- **Use custom AI** runs your program instead of the built-in level. The level is kept for when you turn custom AI off. While it is off, the AI program is kept but does not run.
- **Rewards** are given when the player wins the battle. The experience and gold of all its enemies are added together. One defeat program runs: the one on the last enemy in the fight that has one.

## Items

A use that is switched off in **Overview** keeps its values. Switch it on again to edit them.

- **Who may equip:** everyone, or only the characters you list. A character also needs the matching equipment slot. This limits equipping only; anyone can still use the item from the menu.
- **On a board:** the board program runs all the time while the item stands on the board. The activation program runs as the **Trigger** of each placed item says: when the player steps on it, or when the player touches it and presses the action key. The player must be on the same layer as the item. Only a program can put the item in the player's inventory; it is not picked up by itself. An item placed on a board can use its own programs instead of these two; changing the item here does not change those.
- **Menu and battle use:** a positive HP or SMP number restores points and a negative one takes them away. Menu use affects the character who uses the item. In battle, the battle rules choose the target.

## Special moves and status effects

- Negative damage heals. A negative SMP cost or drain gives points back.
- A round of a status effect is one turn of the fighter who has it. At the start of the turn it changes HP and SMP and runs its program, if those are switched on. After its number of **rounds** it ends. Numbers that are switched off are kept but not used.
- An effect with fewer than 1 round lasts until something removes it.
- A fighter with a **Disable** effect gets no turns, so its rounds do not count down. The effect lasts until something removes it.
- Every status effect ends with the battle.
