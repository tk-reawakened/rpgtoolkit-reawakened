# Saving and external file changes

## Your changes and your files

Each open editor holds its own copy of its file. When you change something, the change goes into that copy straight away: a choice the moment you make it, and typed text when you leave the field. The editors for special moves, status effects and fight backgrounds take typed text as you type it. The tab shows it has unsaved changes, and **Undo** takes changes back one at a time. **Ctrl+Z** (**Cmd+Z** on macOS) does the same, also when the cursor is in a field. While you are part-way through typing in a field, it takes back your typing first. Nothing is written to your project's files until you save. There is no separate Apply step.

A value the file cannot hold (a number out of range, say) stays in its field with the reason beside it. It is not part of the copy. In Game settings, the board inspector, artwork, clips and movement timing, saving refuses until you correct it, and **Discard unapplied text**, beside the reason, puts the last good value back.

Use **Save** or **Ctrl+S** (**Cmd+S** on macOS) to save the editor you are working in. **Save All** saves all open documents with unsaved changes. The editor shows save failures and conflicts where you can resolve them.

## Changes made by another program

Some hosts can watch project files and report changes while you work. When file watching is unavailable, external changes are checked when you save instead.

Before writing, the editor compares the file with the version it last read or saved. If it finds a change, it stops the save and shows a conflict. Your edits remain available while you choose how to resolve it. The choices depend on the host: keeping your edits and reloading the disk version are offered when supported.

The comparison and write are separate operations. A change another program makes after the comparison but before the write can still be replaced. This is a [known save limitation](https://github.com/tk-reawakened/rpgtoolkit-reawakened/issues/2207), not a guarantee that simultaneous writes are safe.
