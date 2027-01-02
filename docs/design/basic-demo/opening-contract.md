# BASIC DEMO opening scene contract

Status: normative content boundary for story 33.2, written before the content under Jensen's delegated authority (2026-12-05). Names, jokes and numbers are working copy and stay ordinary editable game content; the file names, the persisted keys and the behaviour below are the contract other stories rely on.

## In plain words

The first playable piece of the Demo is the home interior. The player (Rowan, they/them) starts wearing a varsity jacket and carrying a fencing foil, both real items in the inventory and equipped. Mum is doing yoga on a mat. A message from Destiny arrives and the game records it, together with the main objective, in ordinary saved game state. Mum can be talked to for a joke and hands over exactly one Packed Lunch. Nothing here pretends to be later work: there is no door out, no battle, no title screen and no phone screen yet, and nothing in the scene says there is.

Why the content is this small: it is the first slice that has to travel the whole path (create a project, edit a line, save, reopen, export, play the exact exported bytes). The later stories add places and presentation to these same files instead of replacing them.

## The pack

The opening is part of `basic-demo-opening` (kind `demo`, version `2.1.2`) described by the [release manifest](release-manifest.md). Its home scene uses these project files:

| Path | What it is |
|---|---|
| `Boards/home.brd` | The home interior: 20×15 cells of 32 px (a 640×480 view), two tile layers, solid collision for walls and furniture, the start position, Mum's sprite, `home-enter.prg` as the enter program, and `music/home.mid` as the board music. Random battles are off on this board. |
| `Tiles/home-interior.tst` | The 32×32 interior tiles the board uses. |
| `Chrs/rowan.tem` | The first character: Rowan, using the archived Hero art (32×64 cells, bottom-centre anchor). |
| `Item/fencing-foil.itm`, `Item/varsity-jacket.itm` | Ordinary equipment definitions (below). |
| `Item/packed-lunch.itm` | A usable item that restores health from the menu and in battle. |
| `Item/mum.itm` | Mum as a board sprite; her activation program is `mum.prg`. |
| `Prg/home-enter.prg`, `Prg/mum.prg` | The opening and Mum's conversation, as plain editable programs. |
| `Media/music/home.mid` | The room's music: the starter library's quiet-interior cue (`Media/music/interior.mid` in the `starter-audio` pack), byte for byte. |
| `Misc/characters/hero/*.anm`, `Misc/characters/mum/*.anm`, `Bitmap/characters/**/*.png` | The supplied movement clips and frames for Hero and Mum stay byte-identical. |
| `Misc/characters/mum/yoga-tree.anm`, `Bitmap/characters/mum/yoga-tree-01.png` | Additional [tree pose](../../../media/basic-demo/workbench/people-creatures/proof/candidate-mum-yoga/README.md) for Mum on the mat only. Turning to speak does not change her pose. The “Warrior Two” joke stays as written. |
| `Notices/basic-demo-opening.md` | The licence and provenance notice that travels with the game. |

The main file the wizard writes sets `initBoard = home.brd`, `initChar = rowan.tem`, no start-up program, the built-in menu and battle, and the **global random-battle disable flag on**. The creator's own game name is kept as the game title.

## Starting equipment

- **Fencing Foil** is equippable in the right-hand slot and adds a small attack bonus. **Varsity Jacket** is equippable in the body slot and adds a small defence bonus. Both are ordinary `.itm` files with their equip data in the item, so the stock equipment screen, the phone and a creator's own edits work on them exactly like any other equipment.
- Rowan's `.tem` enables the hand and body slots.
- The first time the home board is entered, `home-enter.prg` gives both items and equips them with the ordinary `giveitem` and `equip` commands. Nothing is special-cased: the result is inventory and equipment state, which a save already stores and a load restores.

## The opening sequence

1. Entering the board for the first time (`demo_opening_done` is `0`): the gear is issued, Mum holds a yoga pose and announces she is a mighty warrior, the phone buzzes and Destiny's message appears. The game then records the message and the main objective (keys below), sets `demo_opening_done` to `1` and returns control to the player.
2. Free movement. Entering the board again, including after a load, does not repeat the sequence.
3. Talking to Mum (activation key, facing her) before she has given lunch: a short exchange, then one Packed Lunch is given and `demo_lunch_given` becomes `1`. Later conversations only give optional banter; no second lunch is ever given, however often she is talked to or the game is saved and loaded.

Only the Mum banter is optional. The entire dialogue bank is never forced before the player may move.

## Home music

The home has quiet music, so the first room is not silent after the title. The board names the song in its own [board music](../../spec/engine/display-input-audio.md) field, so a creator changes or removes it in the board's properties like any other board's music, and no program plays it.

- It starts when the player arrives on the board, before the opening's first line, loops while they stay and keeps playing under the opening's message windows. Arriving by New Game, by starting the game without the title or by loading a save made here all start it.
- The song is the starter library's quiet-interior cue, chosen by the owner on 2026-12-14. The pack carries its own copy under a different name, `home.mid`, because a project may install both this pack and the library and two packs must never write one path. The generator refuses to build when the library's file no longer matches the library manifest, and reads the song's licence and source wording from that manifest so it has one home.
- It is not the title music and does not replace it: the title keeps the owner's supplied audio.

## Persisted keys

These are ordinary global script variables, so a save stores them with the rest of the script state and a load restores them. Names are case-insensitive in RPGCode and are written here in lower case. The phone (33.8) reads the message and objective keys; later content (33.9 onward) advances `quest_main_stage`.

| Key | Type | Meaning |
|---|---|---|
| `demo_opening_done` | number | `0` before the opening has run, `1` once it has. |
| `demo_lunch_given` | number | `1` once Mum has handed over the Packed Lunch. |
| `demo_mum_chats` | number | How many optional banter lines Mum has said, so she does not repeat until the bank runs out. |
| `phone_msg_count` | number | How many phone messages exist; message `n` uses the next two keys. |
| `phone_msg_<n>_from` | string | The sender of message `n` (`Destiny` for message 1). |
| `phone_msg_<n>_text` | string | The text of message `n`. |
| `quest_main_stage` | number | `0` no objective yet, `1` the objective Destiny gives in the opening. Later stories use higher values. |
| `quest_main_title` | string | A short title for the main objective. |
| `quest_main_objective` | string | The next step in plain language, as the phone's Quests screen shows it. |

The same keys are listed in the pack's `state` field so tools can read them without parsing this page.

## What this story proves, and what it does not

- Proven here: creation through the ordinary new-project wizard, an edited line in the saved project, a reopen, an export through the ordinary packaging path, and the exact exported archive played with no access to the source project; gear and message/objective state surviving save and load; Blank staying empty.
- Not proven here, and not claimed: a way out of the house, the town, battles, the companion, the title screen, the phone screens, sound effects and any music beyond the home's. Those belong to later Epic 33 stories and must extend these files and keys.

## Title and audio are supplied owner decisions

The approved title screen and its music are already-chosen creative assets, not references to recreate and not options to replace. This pack contains no title file and no title audio, generates none and substitutes none; its one song is the [home music](#home-music). The title story must use the supplied assets through the documented runtime, keeping the upper rainbow section exactly as supplied and deriving only the minimal parts playability requires.

Story 33.7 supplies the title as a separate [released pack](../../../content/basic-demo/title/pack.json); see the [title contract](title-contract.md). A host that ships the title's deferred payload offers the Demo with the title, setting `startupPrg = title.prg` without changing this pack's board or character; a host without the payload offers the plain Demo. Its media is dedicated under CC0 on the owner's recorded confirmations, recorded in the title pack rather than in this library.

## References

- [Release manifest](release-manifest.md) — pack and installer contract.
- [Production contract](starter-contract.md) — settled direction, presentation, playable content and rights.
- [Item format](../../spec/formats/item.md) and [character format](../../spec/formats/character.md) — equipment and body-slot fields.
- [RPGCode functions](../../spec/engine/rpgcode-functions.md#items-inventory-shop--gold-28) — `giveitem` and `equip`.
- [Start-up sequence](../../spec/engine/main-loop-and-startup.md#e-02) — board enter program and first-board rules.
- Epic 33 story 33.2 (#4380); later consumers 33.8 (#4386) and 33.9 (#4387).
