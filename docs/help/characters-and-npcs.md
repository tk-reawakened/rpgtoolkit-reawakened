# Characters and townspeople

Create a player character, edit its identity, and place an item-based NPC on a board.

Use **New project…** in the browser for each starter below. For desktop, open the resulting project folder there. If it is in browser storage, use **File** → **Download Project ZIP** and extract the folder first.

1. In **New project**, check **Empty first character** and **Empty start board**. Check **Default tiles** if you also want to paint the board. Choose **Create project**. This writes `Chrs/start.tem` and `Boards/start.brd`. The new `start.tem` is named **Hero**, has starting health and level, and has no graphics. Do not expect a visible walking sprite until you assign appearance assets.
2. In **Files**, expand **Chrs** and open `start.tem`. In **Character sections**, choose **Overview**. Edit **Character name** (for example, change `Hero` to `Ada`) and, if useful, **Health (HP)**. Leave the field to record the change. Choose **Save** and wait for the tab's unsaved marker to clear. Close and reopen `start.tem` to confirm the name persisted.
3. An NPC on a board uses an item definition (`.itm`), not this character file. There is no standalone NPC creation shortcut in this workflow. To follow the placement example with a ready-made villager, create a project with the **BASIC DEMO! adventure** starter content. It supplies `Item/villager.itm` and a town board at `Boards/town.brd`; open that board. The basic empty project does not include this NPC asset, so add an item definition before following the placement steps there.
4. In `town.brd`, open the board mode menu and choose **Sprites**. Choose **Draw** in **Board tools**, then click the board where the villager should stand. Under **Shared definition**, choose **Choose item**, select `villager.itm`, then choose **Use villager.itm…** and **Use it**. Set **Position units** to **Tiles** and adjust **X tile**, **Y tile** and **Layer** if needed. The first tile is column 1, row 1. Pixel positions use the sprite's bottom-centre point.
5. Choose **Save** for the active board. This writes the NPC placement to `Boards/town.brd`; the shared `Item/villager.itm` definition is not changed. Close and reopen the board to confirm the placement remains.

[Character file layout](https://github.com/tk-reawakened/rpgtoolkit-reawakened/blob/main/docs/spec/formats/character.md#layout) and [board item placements](https://github.com/tk-reawakened/rpgtoolkit-reawakened/blob/main/docs/spec/formats/board.md#items-placed-on-the-board-sprites).
