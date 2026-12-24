# Paint a board

Paint tiles onto a board to make the ground and scenery your game will show.

1. Open a writable project in the browser or desktop workbench. For this example, create one with **Empty start board** and **Default tiles** checked under **Starter contents** in **New project**. **Create project** writes `Boards/start.brd` and `Tiles/starter.tst`. If you already have both files, use that project instead.
2. Open **Files**, expand **Boards**, and open `start.brd`. It starts empty, with 20 columns, 15 rows and two layers. Use **Layer** above the board to select the first layer. **Layer visibility** only shows or hides layers; it does not change which layer receives your paint.
3. Open the board mode menu (accessible name **Board mode: Tiles** when Tiles is active) and choose **Tiles**. Select **Draw** in **Board tools**. In **Tileset browser**, use **Source** to select `starter.tst`. If you need to bring the browser into focus, use **Choose brush**. Choose **starter.tst tile 1**, the green grass swatch. The toolbar shows the brush you selected; choosing it does not paint yet.
4. Click the first cell at the upper left of the board to place one tile. Drag across more cells to make a patch of grass. Each starter cell is 32 by 32 game pixels; the board counts columns and rows from 1. You can also focus a cell, move with the arrow keys and press Space to paint. The first painted cell is announced as **Column 1, row 1: starter.tst1**. To add a path, choose **starter.tst tile 2** and paint a row of cells across the grass.
5. With the board tab active, choose **Save** and wait for its unsaved marker to clear. Painting changes the open board; **Save** writes the placement to `Boards/start.brd`, not to `Tiles/starter.tst`. Close and reopen the board to check that the grass and path are still there.

[Board dimensions and tile storage](https://github.com/tk-reawakened/rpgtoolkit-reawakened/blob/main/docs/spec/formats/board.md#dimensions-and-tiles) and [board drawing order](https://github.com/tk-reawakened/rpgtoolkit-reawakened/blob/main/docs/spec/formats/board.md#drawing-order-and-effects).
