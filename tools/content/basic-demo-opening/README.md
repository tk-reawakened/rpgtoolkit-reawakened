# BASIC DEMO opening author

Run `node tools/content/basic-demo-opening/author.mjs` to regenerate the pack, or add `--check` to compare without writing.

When a previous pack exists, regeneration keeps it in the sibling `.opening-stage-<unique>/previous` directory and prints the exact path. A failed run may also retain partially generated files in `.opening-stage-<unique>/generated` and print their path. These directories are ignored by Git and excluded from the generated content catalog.

**Backups are not removed automatically and can use substantial disk space.** With other writers stopped, inspect the printed directory and remove it manually only when you have confirmed that none of its contents are needed. A safe, bounded cleanup workflow is tracked in [#5484](https://github.com/tk-reawakened/rpgtoolkit-reawakened/issues/5484).
