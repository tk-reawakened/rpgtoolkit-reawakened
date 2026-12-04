# Animation creation and recovery

Animation creation lets an author assemble images or 4×4 tile pictures into a saved animation and recover the files changed by a wizard. Both editor hosts use the same document and recovery services so a project can move between them.

## Creation

New animation explicitly asks for a project-relative `.anm` destination in the animation folder. It creates binary minor 3; opening an older text animation remains read-only. Choosing a name or cancelling does not create a file. Existing destinations require explicit overwrite consent before any target changes.

The image wizard stages a selection in normalized project-path order, shows the order and permits reordering before confirmation. Each frame keeps its image, transparency key and sound together. The first frame of a new animation supplies the canvas size and initial key. An existing animation keeps its canvas unless the author explicitly edits it.

The tile wizard stages one or more 4×4 compositions using the shared tileset browser. Each composition becomes a named `.tbm`; authors can reuse a composition as a template for another frame. The preview and names remain staged until confirmation. Confirmation validates every destination, including case-insensitive aliases and file-versus-directory collisions. Output follows displayed frame order, with the `.anm` written last so it never names files that have not yet been attempted.

## Persistent checkpoint groups

Before the first target write, the shared provider records all previous contents and explicitly records absent destinations. It stores whole byte contents deduplicated by SHA-256 under `.tkr-history/contents/<sha256>` and records a schema-versioned group manifest under `.tkr-history/groups/<id>.json` with project-relative paths, prior and intended content hashes, reason, time, name and identity. Schema 1 and 2 groups retain replacement semantics; schema 3 groups require `writeMode` to be `"replace"` or `"create-only"`, and older manifests decode as `"replace"`. Each write outcome is appended under `.tkr-history/progress/<id>/`; an interrupted or corrupt progress record never overwrites the original capture or earlier progress. Individual document timeline versions use a separate `.tkr-history/blobs/<sha256>` store. The stored group data must be sufficient to recover after closing and reopening the project. Missing or corrupt manifests or content stop the affected recovery operation before destructive writes. A history write failure stops the wizard before any target is written.

A failed target write stops the commit. The editor lists each written, failed, skipped or pending file, retains the staged remaining contents, and offers **Retry remaining** and **Leave as is**. Failure may have left partial bytes; it never proves durable success merely because a read returns the attempted contents. Generic replacement commits retain their existing retry rule: detect intervening changes and obtain fresh consent rather than overwrite them silently. Closing the view does not destroy the persistent group or recovery information.
Creation-only groups reject deletion targets and never request overwrite consent. They record every destination as absent, then check each destination again immediately before its write; any observed file or conflicting path is refused even when empty or byte-identical. A retry must again find the destination absent and never treats matching bytes as proof of a successful earlier write. The final absence check and write are not atomic: an external writer can create a destination between them, and that file may be replaced. These groups retain the request's source/project/cancellation guard through queueing, capture and each final write, use the project's serialized checkpoint queue, and stop at the first failure or interruption. `written` means the write and its appended receipt both succeeded; `writing` means the write may have been attempted but no successful receipt is recorded, so its result is uncertain; `pending` means unattempted. Recovery must not automatically delete an uncertain destination.

For a reviewed script batch ([TOOL-11](engine/rpgcode-tooling.md#tool-11-review)), a `before-script` group publishes all prior and intended bytes together and is restore-only. Recovery does not replay the rewrite without its live review. Restore reports `kept-changed` and offers no deletion when an existing destination no longer matches either reviewed version. An uncertain new copy remains `kept-uncertain`; automatic deletion requires its write receipt.

Restore uses exact path spelling, including when reversing a previous restore. If a destination was renamed, the report keeps that file unchanged and restores the other selected files without reading or writing the alias.

**Restore group** is one action with a separate result for every file: restored, already as wanted or failed. It reinstates the original bytes and removes only files recorded as created by that operation. Before restoring, it records a new `before-restore` group, including any file it will remove, so restoring the restore can reinstate those files. Every restore remains retryable and no cross-file atomic rollback is promised.

Recovery must coordinate with authoritative open documents. Existing content is restored through accepted edits and the normal save lifecycle, preserving unsaved work and conflicts. A file that cannot safely be replaced or removed while open is refused with instructions to resolve or close that document; recovery must never write underneath an unsaved document or redirect a deletion after a project switch.

A refusal is a per-file result in reviewed script recovery, not a reason to stop restoring eligible files. For example, a generated copy that is open cannot be removed; close it and retry that file from the original checkpoint. The reverse checkpoint records files that were not changed as no-ops, including refusals, files already as wanted, and files kept because they changed or were uncertain. Reversing must never write or delete such a file, even if it has since changed again. The dedicated animation wizard's native-document guard still refuses its operation outright.

Undo Restore reverses only entries with a durable `written` receipt, and only while the destination still matches that receipt. Pending, interrupted, failed and already-matching rows may have stored intent, but intent does not authorize reversing them. Report the files kept for this reason without touching their current bytes.

Group manifests and their referenced contents remain until the author explicitly deletes the group. This scoped provider does not select an autosave merge window, retention floor, capacity cap or thinning policy. The editor offers to ignore its history folder without silently changing ignore files. Distribution export excludes all history manifests and contents.

## References

- [Animation layout](formats/animation.md#layout).
- [Tile bitmap layout](formats/tiles.md#tile-bitmap-tbm).
- [Reserved history directory](formats/packaging-and-paths.md#distribution-package-this-projects-own).
- [Shared authoring contracts](../adr/0022-shared-editor-authoring-contracts.md), D2, D3, D4 and D12.
- Stories #1718 and #1828. General saved-version history, timelines and autosave retention remain separate work under #1828.
