# BASIC DEMO adventure contract

Status: normative content boundary for stories 33.9 (#4387) and 33.10 (#4388), extending the [opening scene contract](opening-contract.md) under Jensen's delegated authority. Names, jokes, and numbers remain ordinary editable game content; the file paths, persisted variable keys, board links, and encounter rules below are the contract tests and later stories rely on.

## In plain words

`basic-demo-opening` (version `2.0.0`) delivers the complete playable **BASIC DEMO! — The Main MacGuffin Is Missin'!** adventure across six small connected boards using released CC0 library scenery, props, icons, effects, audio, archived character/creature art, the stock battle engine (`tk3fight.dll`), and the stock menu/shop/save systems (`tk3menu.dll`). It preserves every file path, opening sequence, Mum dialogue, and persisted key from the [opening scene contract](opening-contract.md) so existing opening and save/load contracts remain intact.

## Main-file startup settings (`start`)

- `initBoard`: `"home.brd"`
- `initChar`: `"rowan.tem"`
- `startupPrg`: `""` (or `"title.prg"` when paired with `basic-demo-title`)
- `menuPlugin`: `"tk3menu.dll"`
- `fightPlugin`: `"tk3fight.dll"`
- `gameOverPrg`: `"game-over.prg"`
- `fightingDisabled`: `1` (global random encounters off)

## Boards and door links

All six boards use `coordType: 0` (32 px grid, 1-based tile coordinates for `send`), `allowBattles: 0` (board random encounters off), and `disableSaving: 0`. Doors land one tile clear of the return trigger.

| Board | Size (tiles / px) | Board music | Linked doors (`send` target, 1-based tiles) |
|---|---|---|---|
| `Boards/home.brd` | 20×15 (640×480) | `music/home.mid` | South exit → `town.brd` `(6, 10, 1)` |
| `Boards/town.brd` | 28×20 (896×640) | `music/demo-town.mid` | House → `home.brd` `(10, 13, 1)`; Shop → `shop.brd` `(10, 13, 1)`; High School → `display-room.brd` `(10, 13, 1)`; East trail → `woodland.brd` `(2, 11, 1)` |
| `Boards/shop.brd` | 20×15 (640×480) | `music/home.mid` | South exit → `town.brd` `(14, 10, 1)` |
| `Boards/woodland.brd` | 30×20 (960×640) | `music/demo-woodland.mid` | West exit → `town.brd` `(26, 12, 1)`; Clubhouse → `clubhouse.brd` `(10, 13, 1)` |
| `Boards/clubhouse.brd` | 20×15 (640×480) | `music/demo-clubhouse.mid` | South exit → `woodland.brd` `(26, 12, 1)` |
| `Boards/display-room.brd` | 20×15 (640×480) | `music/home.mid` | South exit → `town.brd` `(22, 10, 1)` |

`Tiles/home-interior.tst` holds the composed tiles for `home.brd` (preserving the opening contract's path); `Tiles/demo-interiors.tst` holds the deduplicated 32×32 tiles for `shop.brd`, `clubhouse.brd`, and `display-room.brd`; and `Tiles/demo-exteriors.tst` holds the deduplicated 32×32 tiles for `town.brd` and `woodland.brd`.

## Cast, items, and progression

- **Party:** `Chrs/rowan.tem` (Rowan, starts with Fencing Foil in `right-hand`, Varsity Jacket in `body`, 50 GP, and 3 Health Potions; Special Moves slot 1 `rowan-dramatic-slash.spc`, slot 2 `rowan-thunderstorm.spc`) and `Chrs/pip.tem` (Pip, joins via `addplayer("pip.tem")` in `woodland.brd`; Special Move slot 1 `pip-hotfix.spc`). Special move slot 0 stays empty per `#4824`.
- **Consumables & key items:** `Item/packed-lunch.itm` (Mum, once), `Item/health-potion.itm` (buy 20 GP / sell 10 GP), `Item/magic-tonic.itm` (buy 25 GP / sell 12 GP), `Item/herb-moonleaf.itm`, `Item/herb-redcap.itm`, `Item/herb-sunbell.itm`, `Item/pendant-potential.itm` (`neck` slot, +6 SMP / +1 DP), `Item/mascot-trophy.itm` (key item).
- **Shop (`Prg/shopkeeper.prg`):** greets on first visit, runs the one-time three-herb exchange for two free Health Potions, and opens `CallShop("health-potion.itm", "magic-tonic.itm")`.
- **Visible encounters (face-and-activate, no invisible triggers or chase):**
  1. `slime-patrol.itm` (`Prg/enc-woodland-1.prg`) → `FightEnemy("slime-scout.ene", "woodland-battle.bkg")`.
  2. `woodland-ambush.itm` (`Prg/enc-woodland-2.prg`) → `FightEnemy("slime-guard.ene", "bat-guard.ene", "woodland-battle.bkg")`.
  3. `darren-npc.itm` (`Prg/boss-darren.prg`) → `FightEnemy("darren.ene", "slime-attendant.ene", "boss-clubhouse.bkg")`. Darren's custom AI (`Prg/darren-ai.prg`) telegraphs his heavy Cape Slam one turn before delivering it.
- **Outcomes:** Escaping (`runPrg`) leaves the encounter visible on the board without auto-retriggering. Winning sets the encounter flag and erases the board sprite (`enterPrg` re-erases any already-cleared pickups, chest, Pip NPC, or encounters on revisit/load). Defeat runs `Prg/game-over.prg`, which plays `music/demo-game-over.mid` once (the library's `game-over.mid`, copied byte for byte), warning about unsaved progress and offering Load Save (`dirsav` + `load`) or Restart (`reset()`).
- **Ending (`Prg/display-case.prg`):** returning `mascot-trophy.itm` to `display-room.brd` plays `music/demo-victory.mid`, triggers the Scope Creep ending, sets `demo_ending_done = 1` and `quest_main_stage = 4`, and invites editing the game.

## Persisted state keys

Preserves all nine keys from `opening-contract.md` (`demo_opening_done`, `demo_lunch_given`, `demo_mum_chats`, `phone_msg_count`, `phone_msg_<n>_from$`, `phone_msg_<n>_text$`, `quest_main_stage`, `quest_main_title$`, `quest_main_objective$`) and adds:

| Key | Type | Meaning |
|---|---|---|
| `demo_destiny_briefed` | number | `1` once Destiny has delivered the town briefing (`quest_main_stage` ≥ 2). |
| `demo_shop_intro` | number | `1` once the shopkeeper's intro banter has played. |
| `demo_herb_quest_stage` | number | `0` unoffered, `1` offered, `2` three herbs exchanged for two potions. |
| `demo_herb_moonleaf` | number | `1` once Moonleaf herb has been picked up. |
| `demo_herb_redcap` | number | `1` once Redcap herb has been picked up. |
| `demo_herb_sunbell` | number | `1` once Sunbell herb has been picked up. |
| `demo_chest_pendant` | number | `1` once the Pendant of Slightly More Potential chest has been opened. |
| `demo_enc_woodland_1` | number | `1` once the first woodland slime encounter is defeated. |
| `demo_pip_recruited` | number | `1` once Pip has joined the party. |
| `demo_mum_pip_chat` | number | `1` once Mum's reaction to meeting Pip has played. |
| `demo_enc_woodland_2` | number | `1` once the woodland clubhouse-guard encounter is defeated. |
| `demo_boss_darren_cleared` | number | `1` once Darren's boss battle is won. |
| `demo_mascot_recovered` | number | `1` while the mascot trophy is carried, before returning it. |
| `demo_ending_done` | number | `1` once the mascot is restored and the Scope Creep ending has played. |
| `demo_darren_turn` | number | Turn counter for Darren's telegraphed boss AI. |
| `demo_darren_charged` | number | `1` when Darren telegraphed Cape Slam on his previous turn. |
