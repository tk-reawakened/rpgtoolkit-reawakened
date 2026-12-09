# ADR 0048 — The browser editor keeps projects in browser storage when it cannot open a folder

* **Status:** Accepted (2026-12-08). The owner approved these defaults for [issue #4880](https://github.com/tk-reawakened/rpgtoolkit-reawakened/issues/4880).
* **Date:** 2026-12-08
* **Context documents:** [editor features, browser storage](../editor-features.md#browser-storage-projects), [0022](0022-shared-editor-authoring-contracts.md) (D2, project handles; D5, history), [0038](0038-every-editor-action-is-a-registered-command.md)
* **Does not reopen:** how a project folder is opened, saved or remembered in a browser that has a folder picker.

## In plain terms

Some browsers cannot let a web page open a folder on your computer. In those browsers the editor keeps your project inside the browser instead. You can close the page and come back to it, and you can download it as a ZIP file and bring that ZIP back later. The browser owns that storage and can delete it, so the editor says so and the ZIP is your backup.

## Context

* The browser editor works on a `FileSystemDirectoryHandle`. Only some browsers have `window.showDirectoryPicker`; without it, **New project…** and **Open project folder** did nothing, and a `.gam` session copy is lost when the page closes.
* `navigator.storage.getDirectory()` (the origin private file system) returns the same kind of handle, in the same browsers' own storage.
* That storage is not visible to the creator in their file manager. A browser may delete it when space runs low, when site data is cleared, or (Safari) after a period without visits.

## Decision

1. **Only where there is no folder picker.** A browser with a folder picker behaves as before.
2. **One project per game name.** The name typed in the new-project wizard names the stored project. A name already in use is refused; nothing is replaced.
3. **A stable project.** A stored project has a stable identity (ADR 0022 D2), appears under **Recent project** marked *browser storage*, and has the same writes, history and run support as a folder.
4. **Deletion is explicit.** Only the **Delete Browser Project…** command removes a stored project, after a confirmation that names it.
5. **The ZIP is the way out and back.** **Download Project ZIP** holds every project file except the editor's history and export folders (`.tkr-history`, `.tkr-exports`); empty folders are not kept. **Import Project ZIP…** makes a new stored project from such a file, under the package size and path limits ([packaging and paths](../spec/formats/packaging-and-paths.md)). Package Game is not a backup, because it leaves out authoring files.
6. **Ask the browser to keep it.** The editor asks for persistent storage when it makes a stored project, and says when the browser does not promise it.
7. **Cannot store, says so.** A browser that cannot write its own storage (for example some private windows) is told why, and nothing is half-made.

## What this ADR does not decide

* Syncing stored projects between browsers or devices.
* The launcher's game library ([#1341](https://github.com/tk-reawakened/rpgtoolkit-reawakened/issues/1341)), which has its own storage.
* Offering browser storage in browsers that can open folders.
