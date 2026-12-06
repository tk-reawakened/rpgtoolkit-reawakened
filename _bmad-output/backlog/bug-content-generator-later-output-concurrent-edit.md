---
id: 97
type: bug
title: "content:generate overwrites a concurrent edit or mode change to an output instead of refusing"
parent: none
covers: []
after: []
assignee: ""
tracker_id: "#4807"
remote: "https://github.com/tk-reawakened/rpgtoolkit-reawakened/issues/4807"
refined: true
hitl: false
risk: medium
severity: P2
---

# content:generate overwrites a concurrent edit or mode change to an output instead of refusing

## Description

Once the content generator has staged both outputs, it replaces them in order. An edit or permission change made in place to the later output after the first replacement can be overwritten, and generation reports success. During rollback, an output that another process has changed (bytes or mode) can be replaced too. Generation must refuse, preserve the concurrent change, and restore only what it installed unchanged.

## Reproduction

1. Create a temporary project root with both generated outputs present.
2. Raise the replacement of the later output: change its bytes, then separately its mode, after the first output is replaced.
3. Force the second replacement to fail after the first output is installed, then change the installed first output's bytes or mode.
4. Actual: generation overwrites the concurrent change (or rollback does). Expected: generation refuses, preserves the concurrent change, and rollback leaves the changed installed file untouched with its prior bytes still in the backup.

## Cause Hypothesis

The forward check compared device, inode and bytes but not mode; rollback compared inode and bytes but not device or mode, so a mode change or a same-inode file on another volume could be mistaken for what this run installed.

## Acceptance Criteria

1. **Forward verification refuses changed outputs**
   **Given** generation has replaced the first existing output
   **When** another process changes the later output's bytes or mode before replacement
   **Then** generation refuses, preserves the concurrent bytes and mode, and restores the first output.
2. **Rollback refuses changed installed outputs**
   **Given** the second replacement fails after the first was installed
   **When** another process changes the installed first output's bytes or mode
   **Then** rollback leaves it untouched and retains the backup of prior bytes.
3. **Rollback identity includes the filesystem**
   **Given** the installed file
   **When** rollback decides whether it may restore
   **Then** the decision compares device, inode, mode and bytes.
4. **Deterministic focused proofs**
   **Given** `node --test tools/content/test/generate-outputs.test.mjs`
   **When** it runs
   **Then** temporary-root tests cover the in-place byte edit, forward mode change, rollback mode change, an edit made before its backup is copied, a partial write failing after exclusive creation, a staged name swapped during its first write, a changed staged replacement, a staged name replaced by rename, a file created at a consumed staged name, a changed backup before rollback, and an output ancestor swapped for a symlink before replacement or rollback; POSIX mode, unwritable-directory and replace-under-an-open-file cases register only where the platform supports them, directory links use junctions, file-symlink tests register only where the platform can create one, no test is skipped, and normal regeneration plus `--check` still pass.
5. **The original digest binds the backup**
   **Given** the plan recorded an existing output's digest
   **When** the output is edited before its backup is copied
   **Then** staging refuses because the backup does not match the planned digest, and nothing is replaced.
6. **Every publish and restore source is re-verified**
   **Given** a staged replacement, a backup, or an installed output
   **When** it is about to be renamed into place or restored
   **Then** its device, inode, mode and digest are rechecked first; a changed backup is retained and named in the error instead of being restored.
7. **Every output ancestor is revalidated**
   **Given** generation has started
   **When** an output directory is replaced by a symlink before replacement, rollback or cleanup
   **Then** generation refuses rather than writing or deleting through the link, and reports any temporary file it could not remove safely.
8. **Cleanup deletes only what this run staged**
   **Given** a staged name whose file another writer replaced, or a name this run already consumed by rename
   **When** cleanup removes temporary files
   **Then** only a path that still names the device and inode this run created is unlinked; anything else is preserved and reported. Ownership is taken from the exclusive-creation descriptor before any bytes are written, so a swap made immediately after the write is never adopted, and a write that fails after the exclusive open can remove its own partial file.

## References

- issue — https://github.com/tk-reawakened/rpgtoolkit-reawakened/issues/4807
- pull request — https://github.com/tk-reawakened/rpgtoolkit-reawakened/pull/4750
- related defects fixed on the same branch — #4801 (leaf backlog/102) and #4806 (leaf backlog/103)

## Notes

- Found during independent review of the #4801 fix (symlink/preflight and bad second destination) and fixed on the same branch, so this issue names the transaction-verification defect.
- Generated catalog content, schema and the accepted asset set are unchanged.
- The checks are best-effort against a concurrent writer, not an atomic guarantee: a process able to rename a directory between a path check and the following system call can still race the path walk. Atomicity comes from exclusive temporary-file creation, same-directory renames, and the lock that serializes generator invocations.
