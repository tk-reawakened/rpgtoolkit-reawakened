# Export and check a game

Package the saved game in the browser or desktop workbench, then play that package without the source project.

1. Start with a writable project whose full game already runs. Keep one recognizable saved change, such as custom start-up text, that you can check in the exported game. Stop the preview and use **File** → **Save All**. Resolve any save failures before continuing; packaging does not save for you.
2. In the workbench application menu, choose **File** → **Package Game…**. Select **Main game file**, enter a **Release version** such as `1.0.0`, and choose **Prepare package**. Wait for **Ready to review**. If the panel reports unsaved documents, save them and prepare again.
3. Open **File inventory** and check **Included** and **Excluded**. Confirm the right main file and your runtime boards, programs, and assets are included, with no unrelated files. In particular, the browser may include files linked from outside the project; the desktop editor refuses links. Only then check **Files reviewed**.
4. Use the two **Download** buttons for the `.tpk` and `.tpk.json`. Put both together in a folder outside the source project and preserve the displayed filenames. For a desktop test through the player library, also choose **Build setup ZIP**, check **Setup reviewed**, and download the setup ZIP to that same separate location. Preparing and reviewing do not modify the project; the download buttons release the files. The setup ZIP contains data and instructions, not an executable installer.
5. Close the editor and open the separate desktop player with no default game configured so it opens its library. Choose **Install setup ZIP…**, select the downloaded ZIP, wait for the installation confirmation, then choose **Play** followed by your game’s title and version. The player checks the supplied package against its install descriptor. If you are using the two loose files instead, start the desktop player executable with `--game <path-to-package.tpk>` and keep the matching `.tpk.json` beside the package.
6. Start a new game rather than continuing an old save. Confirm the recognizable change, reach the expected first board, and try the first interaction that depends on your game files. An editor preview is not this check. If you export again, test the new artifact, not a previous download or library entry.

For a browser-only playback check, use a web player served over HTTP or HTTPS. Put the `.tpk` and its `.tpk.json` together on the server, apart from the project, and open the web player URL with `?package=<package-url>&mode=whole`, URL-encoding the package URL if needed. The browser editor does not install the setup ZIP. Without a separately served web player, use the desktop player to check the browser editor’s export.

[Install descriptor and file checks](https://github.com/tk-reawakened/rpgtoolkit-reawakened/blob/main/docs/spec/formats/packaging-and-paths.md#install-descriptor)

[Desktop player and package launch](https://github.com/tk-reawakened/rpgtoolkit-reawakened/blob/main/docs/spec/engine/runners.md#desktop-shell)
