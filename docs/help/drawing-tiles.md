# Drawing tiles

## One tile or the whole sheet

**Tile** shows one tile at a large size. **Sheet** shows every tile of the tileset together, so you can draw across the edges between them. Both change the same tileset.

A tileset is shared. When you save it, every board that uses a changed tile shows the new art. Until you save, the change is only in the editor and **Undo** takes it back. The editor cannot know every use: a program can also place a tile while the game runs.

## Drawing with the mouse or the keyboard

- **Pencil and eraser:** drag to draw. The stroke is finished when you let go, and one **Undo** removes all of it.
- **Lines, rectangles and ellipses with the mouse:** press where the shape starts, drag, and let go where it ends.
- **Lines, rectangles and ellipses with the keyboard:** move to the start with the arrow keys and press Enter or Space. Move to the end and press Enter or Space again. The first press changes nothing; the second draws the shape.
- **Fill, replace colour and the colour picker** work at once on the pixel you press.
- An arrow key moves one pixel.
- **Escape** drops a stroke or shape you have not finished. The tile stays as it was.

## Selecting and moving tiles in the sheet

Drag to select tiles, or move with the arrow keys and hold Shift to select more. Drag the selection to move it. Hold Alt when you let go to copy it instead. Alt and an arrow key moves the selection by one tile. Enter or a double-click opens the tile in **Tile**.

## Legacy autotiles

An autotile set lets the board editor choose the edge and corner tiles for you as you paint. A legacy set holds 52 tiles in a fixed order, and 47 of them are the shapes the editor picks from.

- A file whose name starts with `AUTOTILES_` is recognised by its name. Mark any other set with **Legacy slot order**. The mark lasts until you close the project. It does not change the tileset file, and it is not saved.
- If the set has fewer than 52 tiles, some shapes have no tile. The tileset browser then says how many are missing, and **Show missing** lists them by slot number and shape. To correct this, add the missing tiles to the set.
- The original toolkit drew a missing shape as a blank tile and gave no warning.
- The editor cannot tell whether the tiles are in the right order. Look at the shapes in the list: if the edges and corners do not line up, the set uses a different order.
