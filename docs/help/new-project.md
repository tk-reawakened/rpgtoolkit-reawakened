# Create a project

Make a fresh game in the browser editor without changing another project.

## Choose how to start

1. On the browser welcome screen, choose **New project…** for a new game. To work on an existing game instead, choose **Open project folder** and select its root folder, not the `Main` subfolder. If there is more than one game, choose **Game in project**, then **Open selected game**.
2. If the welcome screen says **Browser storage**, it uses this browser’s storage instead of opening local folders. **Import project ZIP…** copies an existing project into that storage. To return to a known project, select **Recent project** and choose **Reopen project**.
3. Use **Open .gam session copy** only to look at or try edits to the main file. Changes stay in memory; it does not open the full project or write back to the original file.

## Make a disposable starter project

1. In **New project**, enter a **Game name**, such as `Practice Quest`, and keep the suggested **Main file** name. Use a separate writable folder for the exercise so you can discard it without touching an existing game.
2. Under **Starter contents**, tick **Start-up program**, **Empty start board**, **Empty first character**, and **Default tiles**. These give you `Prg/start.prg`, an empty 20-by-15-tile board with two layers at `Boards/start.brd`, a graphics-free character at `Chrs/start.tem`, and three 32-by-32-pixel tiles at `Tiles/starter.tst`. They are ordinary project files you can edit or replace. The main file points to the program, board, and character. Leave all boxes unticked for a blank project with none of those files or starting references.
3. Choose **Choose folder…** and select the empty folder itself. If the wizard says **Browser storage**, there is no folder to choose. Nothing is written by selecting options or a destination.
4. Choose **Create project**. The wizard checks the destination, creates the folders, writes the selected starter files, and writes `Main/<name>.gam` last. It refuses detected name collisions rather than overwriting files. If a write fails partway through, use a fresh folder for your retry; files already written are not rolled back.
5. Wait for the wizard to close and confirm **Game title** shows your chosen name. For a browser-storage project, use **File** → **Download Project ZIP** after saving to keep a backup outside the browser.

The desktop workbench can open a project but has no new-project wizard. Create the project in the browser first. In the desktop workbench use **Open project folder · drop a folder or .gam** to select the project root. If you created it in browser storage, download its project ZIP and extract it to a local folder first.

[Project layout and starter-file rules](https://github.com/tk-reawakened/rpgtoolkit-reawakened/blob/main/docs/spec/formats/packaging-and-paths.md#new-project)
