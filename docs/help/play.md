# Play your saved changes

Start the whole game in the browser or desktop workbench and check that a change you made actually appears in play.

1. Open a writable project with a configured first character and initial board, not a browser **Open .gam session copy**. For a quick check, use a disposable project created with **Start-up program**, **Empty start board**, and **Empty first character**.
2. In **Files**, expand `Prg` and open `start.prg`. In the program text, replace only `Welcome to your new game!` inside the quotation marks with a short message you can recognize, such as `Saved play check!`. Keep the quotation marks and leave the rest of the program unchanged.
3. With `start.prg` focused, choose **Save**. If you also changed the main file or any other documents, use **File** → **Save All** and resolve any reported failures. To check persistence before running, close the saved program and reopen it from **Files**; the new text should still be there.
4. Use **New run setup** beside **Run**, select **Run game**, confirm the intended main file, and choose **Run once**. This does not save a named setup. It does save outstanding document changes before launching; if any document cannot be saved, the game does not start. This runs the game’s start-up, not an isolated board or program test.
5. Wait for the game view and click the game screen if it is paused or does not take input. Confirm you see your new message, then press **Enter** to dismiss the starter message and let the initial board load. In a different project, look for the saved change at the point where the player should encounter it.
6. Choose **Stop** beside **Run** to return to editing. To check another edit, save it and start a new run rather than looking for it in the already running game.

[Game start-up order](https://github.com/tk-reawakened/rpgtoolkit-reawakened/blob/main/docs/spec/engine/main-loop-and-startup.md#e-02)
