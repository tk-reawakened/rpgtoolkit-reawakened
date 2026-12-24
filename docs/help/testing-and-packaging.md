# Testing and packaging your game

## Run a test

The run setup starts your game from its beginning, or goes straight to the board or program you are working on. **Run once** saves nothing as a setup. Give the setup a name and choose **Save Run Setup** to keep it in the list beside **Run**.

- **Run game** starts the main file from its start-up.
- **Test board** starts fresh on the board you choose. Pick one to five characters in order; the first one leads. Column and row count tiles, and the first tile is 1. On a board that uses pixel coordinates they count pixels, and 0 is allowed. The layer starts at 1. The same seed gives the same random numbers each time.
- **Test program** runs one program by itself in a fresh scene, with the board, party, font and window picture you choose. Saved games cannot be used there.

Open documents with unsaved changes are saved before a run starts. If one cannot be saved, nothing starts.

**Cancel** closes the run setup. If a save or a deletion had already started, it still finishes, and the list then shows the result. If you cancel a **Save and run** while the setup is still being saved, the game does not start. If you cancel while the game is getting ready to start, it does not start either.

## Package a game

**Package Game** makes the files that you give to players. It works from the files saved in your project, so save your work first. It never saves for you: if an open editor holds unsaved changes, packaging stops and names the documents. Save them, then choose **Prepare package** again.

Preparing changes nothing in your project. It leaves out saved games, other main files, the editor's source files (scenes, tests, tile sources and packs), test-only programs, the editor's history, settings and saved run setups (the `.tkr` folder), and packages in the editor's export folder (`.tkr-exports`). A package file you keep anywhere else in the project is included. It lists every file it includes and leaves out. Check that list before you continue. In a browser, the editor cannot tell whether a folder entry is a link to somewhere else on your computer, so a package can include linked files from outside your project. Do not share a package that lists files that are not part of your game. The desktop editor refuses to package a link. If you change a file afterwards, prepare the package again.

The results are downloads. The editor does not write them into your project:

- The **game package** (`.tpk`) holds the game.
- The **install descriptor** (`.tpk.json`) records the package's name, size and SHA-256 hash, so a player can check the file is complete.
- The **setup ZIP** is optional. It holds both files and the instructions to install, play and remove the game. It is not signed, and it is not an installer: it contains nothing that runs.

The descriptor refers to the package by name. If your browser saved a file under a different name, for example with "(1)" added, rename it back before you share it.
