# Events and dialogue

Make a board greet the player when they enter it.

1. Open a playable project in the browser or desktop workbench. Use its starting board, preferably one with an empty **Enter program** field so you do not replace an existing event. If you are using the blank project starter, keep its start-up program, start board and first character.
2. Open **New** → **New Program…**. Acknowledge the existing-path warning with **OK**, then save the new file as `Prg/greeting.prg` inside the game folder. This writes the initial file and opens its program tab.
3. In the program tab, open **Visual events** and choose **Add Show message**. Replace **Message** with `Welcome to the clearing!` then press Enter or leave the box: the text goes into the program as one undo step. The program now runs `mwin("Welcome to the clearing!")`, `wait()`, then `mwincls()`, in that order. Choose **Save** with the program active and check that the tab no longer marks it as unsaved.
4. Open the starting board from **Files**. In its inspector, expand **Board settings** and find **Programs and data**. Set **Enter program** to `greeting.prg` (relative to `Prg`). Leave the field to record the change, then choose **Save** with the board active to write the board file.
5. In **Run setup**, select **Game start-up** and choose **Run**. Focus the game screen. If the project's start-up program shows a welcome message, dismiss that first. On entering the starting board, the player sees `Welcome to the clearing!` without walking onto a tile or pressing an interaction key. The entry program runs on each entry to this board, not just the first one.
6. Wait without typing: the message should stay up. Press and release Enter in the game screen. `wait()` pauses the event until a new unclaimed key press; it does not run on a timer or reuse a key buffered before the wait. The next instruction clears and hides the message window, then the entry event ends and normal play continues. Choose **Stop** to return to editing.

[Board entry order](https://github.com/tk-reawakened/rpgtoolkit-reawakened/blob/main/docs/spec/engine/main-loop-and-startup.md#reawakened-board-entry) and [message-window and key-wait commands](https://github.com/tk-reawakened/rpgtoolkit-reawakened/blob/main/docs/spec/engine/rpgcode-functions.md#message-window-text-and-fonts).
