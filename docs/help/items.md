# Make and use an item

Make a healing item, place a copy of its sprite on a board, and test what happens when a party member uses the item from inventory.

## Make a healing item

1. In the browser's **New project…** wizard, create a disposable **BASIC DEMO! adventure** project. For desktop, open the resulting folder there. If it is in browser storage, use **File** → **Download Project ZIP** and extract it first. This exercise temporarily changes how the game starts. In **Files**, expand `Item` and open `villager.itm` for its board sprite. Neither workbench creates blank item definitions from the **New** menu or board picker.
2. With the item tab active, choose **Save As…** from the **Application menu**. Enter a new project-relative path such as `Item/field-tonic.itm` and choose **Save**. This writes and opens the new definition without overwriting the original. Check that the active tab shows the new filename before editing it.
3. In **Overview**, set **Item name** to `Field Tonic` and **Description** to `Restores 10 HP`. In **Use contexts**, turn on **Menu-usable**. Leave **Board-usable** off for this example; a sprite on a board does not need a board program just to be placed.
4. In **Uses**, under **Menu use**, enter `10` for **Menu HP change** and `0` for **Menu SMP change**. Clear **Menu-use program** if the source item had one. These fields take whole points: positive values restore points, negative values subtract them, and zero does nothing. Leave each field to finish editing it. If a number is invalid, fix it before saving; otherwise the last valid number is kept. Choose **Save**, then reopen `field-tonic.itm` to check the name and the two values.

## Place the item on a board

1. In **Files**, open an editable `.brd`. In its **Board mode** menu choose **Sprites**, select **Draw**, and click a free spot on the board on the layer where you want the sprite. The inspector shows the new placement. Placing a sprite edits the board, not the `.itm` file.
2. Beside **Item definition**, choose **Choose item**, select `field-tonic.itm`, choose **Use field-tonic.itm…**, then **Use it**. Check that **Item definition** names the new file. The changed placement is recorded in the board editor; choose **Save** with the board tab active to write it. Reopen the board, switch to **Sprites**, and use **Select** to check that the sprite still points to `field-tonic.itm`.
3. A placed item is not carried, consumed, or picked up automatically. To make an interactive item, turn on **Board-usable** in its definition and assign an **Activation program** under **Board**, or set a program override on the placement. The placement's **Trigger** is **Step on** or **Key press**; the latter requires touching the item and pressing the action key. The player must be on the same layer. Use `giveitem("field-tonic.itm")` in an activation program to grant one unit. Granting an item does not remove the sprite or make the interaction one-shot; the project must provide that behavior separately. Do not put a one-time grant in the looping board program.

## Grant and use the item in a playtest

1. Choose **New** → **New Program…**. If asked to acknowledge the existing-path check, choose **OK**. Save the file as `Prg/test-field-tonic.prg`. In the program editor, enter these commands on separate lines: `hp("Rowan", 5)`, `giveitem("field-tonic.itm")`, `itemmenu()`, `gethp("Rowan", after)`, `mwin("HP after " + after)`, `wait()`. Do not type the separating commas between commands. Choose **Save** again. The program sets Rowan's health to 5, grants one tonic, then waits for the menu to close before displaying the result.
2. In the main `.gam` tab, choose **Startup**. Note the original settings. Set **Initial board** to `town.brd`, **Initial character** to `rowan.tem` and **Start program** to `test-field-tonic.prg`. Leave each field and choose **Save**. Select **Game start-up** beside **Run** and choose **Run**. Use the full game, not **Test program**: the isolated test does not start the game's menu provider. Wait for **Items** to show `Field Tonic x 1`.
3. Focus the game. Press Enter to select **Field Tonic**, confirm **Use**, then select Rowan. Successful use restores 10 HP up to the maximum and consumes one unit. Expect **Nothing carried**. Press Escape to close the menu and check for `HP after 15`. The message waits for a fresh key press. These changes affect only this run. Choose **Stop**, restore the original **Startup** settings and save them. **Menu-usable** enables this route only; battle use and equipment have separate settings.

[Item definitions and board versus inventory items](https://github.com/tk-reawakened/rpgtoolkit-reawakened/blob/main/docs/spec/formats/item.md#board-items-vs-inventory-items)

[Board sprite position and activation](https://github.com/tk-reawakened/rpgtoolkit-reawakened/blob/main/docs/spec/formats/board.md#items-placed-on-the-board-sprites)

[Stock Items menu](https://github.com/tk-reawakened/rpgtoolkit-reawakened/blob/main/docs/spec/engine/plugins-and-battle.md#e-80-stock-menu)

[Menu-use effects and consumption](https://github.com/tk-reawakened/rpgtoolkit-reawakened/blob/main/docs/spec/engine/plugins-and-battle.md#epic-85-item-action-proposal)
