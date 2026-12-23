# Drawing tiles

## One tile or the whole sheet

**Tile** shows one tile at a large size. **Sheet** shows every tile of the tileset together, so you can draw across the edges between them. Both change the same tileset.

A tileset is shared. When you save it, every board that uses a changed tile shows the new art. Until you save, the change is only in the editor and **Undo** takes it back. The editor cannot know every use: a program can also place a tile while the game runs.

## Drawing with the mouse or the keyboard

- **Pencil and eraser:** drag to draw. The stroke is finished when you let go, and one **Undo** removes all of it.
- **Lines, rectangles and ellipses with the mouse:** press where the shape starts, drag, and let go where it ends.
- **Lines, rectangles and ellipses with the keyboard:** move to the start with the arrow keys and press Enter or Space. Move to the end and press Enter or Space again. The first press changes nothing; the second draws the shape.
- In **Tile**, you can also click where the shape starts and click again where it ends.
- **Flood Fill** recolours the joined area of one colour around the pixel you press. **Replace Color** recolours that colour everywhere in the tile, or in every selected tile of the sheet. **Eyedropper** takes the colour of the pixel.
- An arrow key moves one pixel.
- **Escape** drops a stroke or shape you have not finished. The tile stays as it was.

## Selecting and moving tiles in the sheet

With **Select cells** on, drag to select tiles, or move with the arrow keys and hold Shift to select more. Drag the selection to move it. Hold Alt when you let go to copy it instead. Alt and an arrow key moves the selection by one tile.

A move or a copy replaces the art of the tiles it lands on, and a move leaves the old places empty. Tile numbers do not change, so a board shows the new art in every cell that uses those tiles. **Undo** reverses it.

Enter or a double-click opens the tile in **Tile**.

## Legacy autotiles

An autotile set lets the board editor choose the edge and corner tiles for you as you paint. A legacy set holds 52 tiles in a fixed order, and 47 of them are the shapes the editor picks from.

- A file whose name starts with `AUTOTILES_` is recognised by its name. Mark any other set with **Legacy slot order**. The mark lasts until you close the project. It does not change the tileset file, and it is not saved.
- If the set has fewer than 52 tiles, some shapes have no tile. The tileset browser then says how many are missing, and **Show missing** lists them by slot number and shape. To correct this, add the missing tiles to the set.
- The original toolkit drew a missing shape as a blank tile and gave no warning.
- The editor cannot tell whether the tiles are in the right order. Look at the shapes in the list: if the edges and corners do not line up, the set uses a different order.

## Painting a board with autotiles

Turn on **Autotiling** in the board editor, then paint with a tile from an autotile set. It works with Draw and Erase, Fill and Rectangle, on this board only.

- Each edit reshapes the 3 × 3 cells around it on the current layer. On a stacked isometric board that is 5 rows by 3 columns. One **Undo** takes the whole edit back.
- Hold Shift to reshape only the set you are painting. While Shift is held, erasing or painting an ordinary tile reshapes nothing.
- **Not autotile set** means the chosen tileset's name does not start with `AUTOTILES_` and it is not marked. Draw paints an ordinary tile, and autotile sets beside it still reshape.
- **Square set · Isometric board**, or the other way round, means the edges were drawn for the other tile shape. Painting still works, but the edges will not line up.
- **Missing shapes** lists the shapes the set has no tile for. They are drawn as gaps.
